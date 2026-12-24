#!/usr/bin/env bash
# What a store or a phone would refuse: signature, target API, 16 KB pages (in the zip and in every library).
set -euo pipefail
[ -n "${JAVA_HOME:-}" ] && export PATH="$JAVA_HOME/bin:$PATH"
apk=${1:?usage: check-apk.sh app.apk}
tools=$(ls -d "$ANDROID_HOME"/build-tools/*/ | sort -V | tail -1)
readelf=$(ls "$ANDROID_HOME"/ndk/*/toolchains/llvm/prebuilt/*/bin/llvm-readelf | sort -V | tail -1)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

"$tools/aapt2" dump badging "$apk" | grep -E "^(package|minSdk|targetSdk|native-code)|uses-permission" 
"$tools/apksigner" verify --verbose --print-certs "$apk" | grep -E "^Verifies|scheme.*true|certificate DN"
"$tools/zipalign" -c -P 16 4 "$apk" && echo "zip: libraries start on 16 KB pages"

unzip -q "$apk" 'lib/*' -d "$work"
bad=0; n=0
while read -r so; do
  n=$((n + 1))
  # Every LOAD segment needs an alignment of at least 0x4000.
  while read -r align; do
    if (( align < 0x4000 )); then echo "not 16 KB: ${so#"$work"/} ($align)"; bad=1; fi
  done < <("$readelf" -lW "$so" | awk '$1 == "LOAD" { print $NF }')
done < <(find "$work" -name '*.so')
(( n > 0 && bad == 0 )) && echo "elf: all $n libraries are built for 16 KB pages"
ls -l "$apk" | awk '{ printf "size: %.1f MB\n", $5 / 1e6 }'
exit $bad
