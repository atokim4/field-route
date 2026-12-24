#!/usr/bin/env bash
# Release APK for arm64 phones, or for an emulator with ABI=x86_64. Needs JAVA_HOME (JDK 17) and ANDROID_HOME.
# Signed with the debug key that `expo prebuild` generates: fine for testing, not for a store.
set -euo pipefail
cd "$(dirname "$0")/.."
export CI=1 EXPO_NO_TELEMETRY=1 NODE_ENV=production GRADLE_OPTS="${GRADLE_OPTS:--Xmx256m}"
npx expo prebuild --platform android --clean --no-install
cd android
./gradlew --no-daemon --max-workers="${WORKERS:-1}" -Dorg.gradle.parallel=false \
  "-Dorg.gradle.jvmargs=-Xmx${HEAP:-2304m} -XX:MaxMetaspaceSize=640m" \
  -Pkotlin.compiler.execution.strategy=in-process \
  :app:assembleRelease -PreactNativeArchitectures="${ABI:-arm64-v8a}"
