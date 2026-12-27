#!/bin/bash
# Build once. Deployment never compiles or re-signs the approved bundle.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
export TMPDIR="$PWD/tmp" CLANG_MODULE_CACHE_PATH="$PWD/cache"
mkdir -p "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
: "${SIGN_IDENTITY:?Set SIGN_IDENTITY to the selected signing identity fingerprint}"
[[ "$SIGN_IDENTITY" =~ ^[0-9a-fA-F]{40}$ ]] || exit 64
[[ $# == 1 && "$1" =~ ^[a-zA-Z0-9_-]+$ ]] || exit 64
dest="$1"
target="/Applications/T3 Code (Beta).app"
bundle="$dest/T3WindowHelper.app"
mkdir "$dest"
mkdir -p "$bundle/Contents/MacOS"
codesign --verify --strict -R='identifier "com.t3tools.t3code"' "$target"
codesign -d --extract-certificates="$dest/leaf-" "$target"
leaf=$(shasum -a 1 "$dest/leaf-0" | awk '{print $1}')
[[ "$leaf" =~ ^[0-9a-f]{40}$ ]] || exit 65
codesign --verify --strict -R="identifier \"com.t3tools.t3code\" and certificate leaf = H\"$leaf\"" "$target"
cp Info.plist "$bundle/Contents/Info.plist"
plutil -insert TargetLeaf -string "$leaf" "$bundle/Contents/Info.plist"
xcrun clang -Wall -Wextra -Werror -Wno-unused-function -fobjc-arc -fmodules -O2 \
    -framework Cocoa -framework ApplicationServices -framework Security \
    T3WindowHelper.m -o "$bundle/Contents/MacOS/T3WindowHelper"
codesign --force --sign "$SIGN_IDENTITY" --timestamp=none --options runtime "$bundle"
codesign --verify --strict -R="identifier \"local.t3-window-helper\" and certificate leaf = H\"$SIGN_IDENTITY\"" "$bundle"
codesign -dr - "$bundle" 2>&1 | sed -n 's/^designated => //p' > "$dest/requirement.txt"
test -s "$dest/requirement.txt"
(cd "$dest"; find T3WindowHelper.app -type f | LC_ALL=C sort | while read -r f; do shasum -a 256 "$f"; done) > "$dest/bundle.sha256"
shasum -a 256 Info.plist T3WindowHelper.m WindowCore.h Spaces.h package.sh deploy.py local.t3-window-helper.plist.in > "$dest/sources.sha256"
echo "Verified signed helper in $dest"
