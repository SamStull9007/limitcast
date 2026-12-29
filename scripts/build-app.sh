#!/bin/zsh
# Build Limitcast.app and install it to ~/Applications and /Applications, as Verbatim does. It does not launch it.
# The app runs the limitcast command for everything it shows or changes. Built from a git checkout it is bound to
# that checkout (LimitcastRepo in Info.plist). Every build also records the CLI and Node that built it
# (LimitcastCLI, LimitcastNode), and falls back to installed copies on PATH and in the common Node managers.
# `limitcast app` runs this script with LIMITCAST_APP_BUILD_DIR, LIMITCAST_VERSION, LIMITCAST_APP_DEST,
# LIMITCAST_APP_CLI and LIMITCAST_APP_NODE set.
set -euo pipefail
ROOT="${0:A:h:h}"
cd "$ROOT"
VERSION="${LIMITCAST_VERSION:-$(/usr/bin/python3 -c 'import json;print(json.load(open("package.json"))["version"])')}"
BUILD="$(date +%y%m%d%H%M)"
DIST="${LIMITCAST_APP_BUILD_DIR:-$ROOT/dist}"
APP="$DIST/Limitcast.app"
mkdir -p "$DIST"

swiftc=(xcrun swiftc -O -swift-version 5 -warnings-as-errors -target "$(uname -m)-apple-macosx14.0")
"${swiftc[@]}" -o "$DIST/Limitcast" "$ROOT"/app/*.swift
CLI="${LIMITCAST_APP_CLI:-$ROOT/bin/limitcast.mjs}"
NODE="${LIMITCAST_APP_NODE:-${commands[node]:-}}"
LIMITCAST_APP_NODE="$NODE" LIMITCAST_SELFTEST_CLI="$ROOT/bin/limitcast.mjs" "$DIST/Limitcast" --selftest

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$DIST/Limitcast" "$APP/Contents/MacOS/Limitcast"
cp "$ROOT/app/Info.plist" "$APP/Contents/Info.plist"
echo -n "APPL????" > "$APP/Contents/PkgInfo"
plist=/usr/libexec/PlistBuddy
"$plist" -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"
"$plist" -c "Set :CFBundleVersion $BUILD" "$APP/Contents/Info.plist"
[[ -d "$ROOT/.git" ]] && "$plist" -c "Set :LimitcastRepo $ROOT" "$APP/Contents/Info.plist"
/usr/bin/plutil -replace LimitcastCLI -string "$CLI" "$APP/Contents/Info.plist"
/usr/bin/plutil -replace LimitcastNode -string "$NODE" "$APP/Contents/Info.plist"

swift "$ROOT/scripts/make-icon.swift" "$DIST/icon-1024.png"
ICONSET="$DIST/AppIcon.iconset"
rm -rf "$ICONSET"
mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$DIST/icon-1024.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$DIST/icon-1024.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"

codesign --force --sign - --identifier dev.limitcast.app "$APP"
codesign --verify --strict "$APP"

for dest in ${(s/:/)${LIMITCAST_APP_DEST:-$HOME/Applications:/Applications}}; do
  mkdir -p "$dest"
  # Copy beside it first, so a failed copy never leaves you without the app that was there.
  new="$dest/.Limitcast.app.new"
  if rm -rf "$new" 2>/dev/null && cp -R "$APP" "$new" 2>/dev/null && rm -rf "$dest/Limitcast.app" 2>/dev/null && mv "$new" "$dest/Limitcast.app"; then
    echo "Installed $dest/Limitcast.app (v$VERSION build $BUILD)"
  else
    rm -rf "$new" 2>/dev/null || true
    echo "Could not update $dest/Limitcast.app"
  fi
done
