#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
export TMPDIR="$PWD/tmp" CLANG_MODULE_CACHE_PATH="$PWD/cache"
[[ $# == 1 && "$1" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 64
build="$1"
bash build.sh
sw_vers
csrutil status
plutil -lint local.t3-window-helper.plist.in Info.plist
shasum -a 256 -c "$build/sources.sha256"
(cd "$build"; shasum -a 256 -c bundle.sha256)
stage="stage-$(uuidgen)"
manifest=$(shasum -a 256 "$build/bundle.sha256" | awk '{print $1}')
echo "manifest_sha256=$manifest"
python3 -I -B deploy.py "$build" "$manifest" --stage "$stage"
python3 -I -B deploy.py "$build" "$manifest" --stage "$stage"
if python3 -I -B deploy.py "$build" invalid --stage "$stage" 2>/dev/null; then exit 1; fi
echo 'PASS rejected unapproved manifest'
copy="$TMPDIR/$stage/Library/Application Support/T3WindowHelper/T3WindowHelper.app"
codesign --verify --strict -R="$(cat "$build/requirement.txt")" "$copy"
"$copy/Contents/MacOS/T3WindowHelper" --doctor
for round in 1 2 3; do
    echo "Round $round"
    ./check
done
shasum -a 256 Spaces.h WindowCore.h T3WindowHelper.m fixture.m check.m build.sh verify.sh local.t3-window-helper.plist.in
