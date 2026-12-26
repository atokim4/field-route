#!/usr/bin/env bash
# Builds the app for the iOS simulator and tests it there. Needs a Mac with Xcode 26, Node 22.18+, CocoaPods and JDK 17.
# No Apple account and no signing. usage: ios-test/run.sh. Set APP=path/to/FieldRoute.app to skip building the app.
# Everything it finds out is in ios-test/out. Ends with 0 only if every test passed and the planted fault was noticed.
set -euo pipefail
cd "$(dirname "$0")/.."
out=$PWD/ios-test/out
rm -rf "$out" && mkdir -p "$out/results"
exec > >(tee "$out/run.log") 2>&1
step() { echo; echo "== $(date +%T) $*"; }
# xcodebuild that hangs would eat the build minutes. A Mac has no `timeout`.
within() { perl -e 'alarm shift; exec @ARGV or die $!' "$@"; }

step "the office"
json=$out/json-20231013.jar
curl -fsSL --retry 3 -o "$json" https://repo1.maven.org/maven2/org/json/json/20231013/json-20231013.jar
echo "0f18192df289114e17aa1a0d0a7f8372cc9f5c7e4f7e39adcf8906fe714fa7d3  $json" | shasum -a 256 -c -
javac -d "$out/office" -cp "$json" ios-test/server/Control.java phone-test/server/src/main/java/dev/fieldroute/standin/*.java

step "the tests" # before the app: a mistake here shows after a minute, not after fifteen
tests=(-project ios-test/FieldRouteTests.xcodeproj -scheme FieldRouteTests -derivedDataPath "$out/tests-build")
within 600 xcodebuild build-for-testing "${tests[@]}" -destination 'generic/platform=iOS Simulator' -quiet

step "a new simulator" # starts while the app is being built
udid=$(xcrun simctl create field-route-test "${DEVICE:-iPhone 17}")
office=
tidy() {
  if [ -n "$office" ]; then kill "$office" 2>/dev/null || true; fi
  xcrun simctl shutdown "$udid" 2>/dev/null || true
  xcrun simctl delete "$udid" || true
}
trap tidy EXIT
xcrun simctl boot "$udid"

if [ -z "${APP:-}" ]; then
  step "the app"
  export CI=1 EXPO_NO_TELEMETRY=1
  npm ci --no-audit --no-fund
  (cd apps/mobile && npx expo prebuild -p ios --no-install --clean && cd ios && pod install)
  within 2100 xcodebuild build -workspace apps/mobile/ios/FieldRoute.xcworkspace -scheme FieldRoute -configuration Release \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$out/app-build" ARCHS=arm64 COMPILER_INDEX_STORE_ENABLE=NO -quiet
  APP=$out/app-build/Build/Products/Release-iphonesimulator/FieldRoute.app
fi
[ -f "$APP/main.jsbundle" ] || { echo "no JavaScript in $APP, this is not a release build"; exit 1; }

step "ready"
within 600 xcrun simctl bootstatus "$udid" -b
xcrun simctl spawn "$udid" defaults write com.apple.keyboard.preferences DidShowContinuousPathIntroduction -bool true
xcrun simctl spawn "$udid" defaults write com.apple.WebUI AutoFillPasswords -bool false # no "Save Password?" over the app
{
  echo "commit $(git rev-parse --short HEAD)"
  xcodebuild -version | tr '\n' ' '; echo
  xcrun simctl list devices | grep "$udid" | sed 's/ *(.*//' || true
  xcrun simctl getenv "$udid" SIMULATOR_RUNTIME_VERSION | sed 's/^/iOS /' || true
} | tee "$out/SUMMARY.txt"

# usage: office folder [forgets]
office() {
  if [ -n "$office" ]; then kill "$office"; wait "$office" 2>/dev/null || true; fi
  mkdir -p "$1"
  java -cp "$out/office:$json" Control "$udid" "$APP" "$@" > "$1/office.log" 2>&1 &
  office=$!
  for _ in $(seq 50); do grep -q "control ready" "$1/office.log" && return; sleep 0.2; done
  cat "$1/office.log"; exit 1
}
# usage: run name seconds [xcodebuild option]...
run() {
  local name=$1 limit=$2; shift 2
  within "$limit" xcodebuild test-without-building "${tests[@]}" -destination "platform=iOS Simulator,id=$udid" \
    -parallel-testing-enabled NO -resultBundlePath "$out/results/$name.xcresult" "$@" > "$out/results/$name.log" 2>&1
}
said() { grep -E "^Test Case .* (passed|failed)|error: -\[" "$out/results/$1.log" | sort -u || true; }

step "the tests run"
office "$out/results"
passed=0; run tests 1500 && passed=1
said tests | tee -a "$out/SUMMARY.txt"

step "the same main test with an office that takes a repeated record as a new one: it has to fail"
office "$out/results/planted" forgets
noticed=0
if run planted 600 -only-testing:FieldRouteTests/OfflineRouteTest/testFinishedOffline_killedWhileSending_everythingArrivesOnce; then
  echo "it passed, so the test above proves nothing"
elif grep -q "every record arrived once and in order" "$out/results/planted.log"; then
  noticed=1
else
  echo "it failed, but not because of the repeated record"
fi
said planted

{
  [ $passed = 1 ] && echo "TESTS: passed" || echo "TESTS: FAILED"
  [ $noticed = 1 ] && echo "PLANTED FAULT: noticed" || echo "PLANTED FAULT: NOT NOTICED"
} | tee -a "$out/SUMMARY.txt"
[ $passed = 1 ] && [ $noticed = 1 ]
