#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
export TMPDIR="$PWD/tmp" CLANG_MODULE_CACHE_PATH="$PWD/cache"
mkdir -p "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
compile() { xcrun clang -Wall -Wextra -Werror -Wno-unused-function -fobjc-arc -fmodules -O2 -framework Cocoa -framework ApplicationServices -framework Security "$1.m" -o "$1"; }
compile T3WindowHelper
compile fixture
compile check
