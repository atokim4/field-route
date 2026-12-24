#!/usr/bin/env bash
# Builds the test APK and checks what a phone or a device lab would refuse. Build the app APK first:
# its Gradle wrapper and its debug key are used here too.
# Needs JAVA_HOME (JDK 17) and ANDROID_HOME. usage: build.sh [app.apk]
set -euo pipefail
app=${1:+$(realpath "$1")}
cd "$(dirname "$0")"
export PATH="$JAVA_HOME/bin:$PATH" # apksigner asks for java
android=../apps/mobile/android
app=${app:-$android/app/build/outputs/apk/release/app-release.apk}
"$android/gradlew" -p . --no-daemon -q :server:forComputer :app:assembleDebug
test=app/build/outputs/apk/debug/app-debug.apk
tools=$(ls -d "$ANDROID_HOME"/build-tools/*/ | sort -V | tail -1)

"$tools/aapt2" dump badging "$test" | grep -E "^(package|minSdk|targetSdk)"
target=$("$tools/aapt2" dump xmltree --file AndroidManifest.xml "$test" | grep -A6 "E: instrumentation" | grep -oE 'targetPackage[^=]*="[^"]+"' | cut -d'"' -f2)
[ "$target" = dev.fieldroute.phonetest ] || { echo "instruments $target, not itself: it would die with the app"; exit 1; }
echo "instruments itself: $target"
signer() { "$tools/apksigner" verify --print-certs "$1" | grep -m1 "SHA-256 digest" | awk '{ print $NF }'; }
[ -n "$(signer "$test")" ] && [ "$(signer "$test")" = "$(signer "$app")" ] || { echo "the two APKs have different signers"; exit 1; }
echo "same signer as the app: $(signer "$test")"
ls -l "$test" | awk '{ printf "size: %.1f MB\n", $5 / 1e6 }'
