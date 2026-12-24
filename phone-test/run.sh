#!/usr/bin/env bash
# Installs both APKs on the phone or emulator that adb sees and runs the tests. The app's data on it is deleted.
# usage: [CAMERA=own] run.sh app.apk [test method]. Ends with 1 if a test failed or none passed.
set -euo pipefail
adb=${ADB:-$ANDROID_HOME/platform-tools/adb}
# Copy first, then install: `adb install` in one step hung on a slow emulator.
put() { "$adb" push "$1" /data/local/tmp/put.apk && "$adb" shell pm install -r /data/local/tmp/put.apk; }
class=dev.fieldroute.phonetest.OfflineRouteTest
put "${1:?usage: run.sh app.apk [test method]}"
put "$(dirname "$0")/app/build/outputs/apk/debug/app-debug.apk"
# -r, because the short form says OK for a skipped test too, and `am instrument` itself always ends with 0
"$adb" shell am instrument -r -w ${CAMERA:+-e camera $CAMERA} -e class "$class${2:+#$2}" dev.fieldroute.phonetest/androidx.test.runner.AndroidJUnitRunner | tr -d '\r' | awk '
  /^INSTRUMENTATION_STATUS: test=/ { sub(/.*test=/, ""); name = $0 }
  /^INSTRUMENTATION_STATUS: stack=/ { sub(/.*stack=/, ""); why = $0 }
  /^INSTRUMENTATION_STATUS_CODE: / {
    if ($2 == 1) { why = ""; next }
    said = $2 == 0 ? "passed " : $2 == -3 || $2 == -4 ? "skipped" : "FAILED "
    print said, name (why == "" ? "" : "\n          " why); fflush()
    count[said]++
  }
  END { ran = count["passed "] + 0; exit ran == 0 || count["FAILED "] > 0 }'
