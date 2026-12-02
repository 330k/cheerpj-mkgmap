#!/usr/bin/env bash
# Update the bundled mkgmap / splitter jars from the official download site.
# Usage: scripts/update-tools.sh <mkgmap-revision> <splitter-revision>
#   e.g. scripts/update-tools.sh 4924 654
set -euo pipefail
MK=${1:?mkgmap revision (e.g. 4924)}
SP=${2:?splitter revision (e.g. 654)}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "$TMP/mkgmap.zip" "https://www.mkgmap.org.uk/download/mkgmap-r$MK.zip"
curl -fsSL -o "$TMP/splitter.zip" "https://www.mkgmap.org.uk/download/splitter-r$SP.zip"
(cd "$TMP" && unzip -q mkgmap.zip && unzip -q splitter.zip)
rm -rf "$ROOT/tools" && mkdir -p "$ROOT/tools/lib"
cp "$TMP/mkgmap-r$MK/mkgmap.jar" "$TMP/splitter-r$SP/splitter.jar" "$ROOT/tools/"
cp "$TMP/mkgmap-r$MK/lib/"*.jar "$TMP/splitter-r$SP/lib/"*.jar "$ROOT/tools/lib/"
cp "$TMP/mkgmap-r$MK/LICENCE" "$ROOT/tools/LICENCE-mkgmap.txt"
cp "$TMP/splitter-r$SP/doc/"LICENSE-*.txt "$ROOT/tools/"
cp "$TMP/mkgmap-r$MK/examples/typ-files/mapnik.txt" "$ROOT/typ/mapnik.txt"
echo "mkgmap r$MK / splitter r$SP" > "$ROOT/tools/VERSION.txt"
ls -l "$ROOT/tools" "$ROOT/tools/lib"
echo "Library jar names are listed in js/runner.js (LIBS); update them if they changed."
