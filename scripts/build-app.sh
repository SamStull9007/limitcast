#!/bin/zsh
# Build Limitcast.app and install it to ~/Applications and /Applications, as Verbatim does. It does not launch it.
# The app runs the limitcast command for everything it shows or changes. It is bound to this checkout
# (LimitcastRepo in Info.plist) until a release installs the command on your PATH.
set -euo pipefail
ROOT="${0:A:h:h}"
cd "$ROOT"
VERSION="$(/usr/bin/python3 -c 'import json;print(json.load(open("package.json"))["version"])')"
BUILD="$(date +%y%m%d%H%M)"
DIST="$ROOT/dist"
APP="$DIST/Limitcast.app"
mkdir -p "$DIST"

swiftc=(xcrun swiftc -O -swift-version 5 -warnings-as-errors -target "$(uname -m)-apple-macosx14.0")
"${swiftc[@]}" -o "$DIST/Limitcast" "$ROOT"/app/*.swift
"$DIST/Limitcast" --selftest

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$DIST/Limitcast" "$APP/Contents/MacOS/Limitcast"
cp "$ROOT/app/Info.plist" "$APP/Contents/Info.plist"
echo -n "APPL????" > "$APP/Contents/PkgInfo"
plist=/usr/libexec/PlistBuddy
"$plist" -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"
"$plist" -c "Set :CFBundleVersion $BUILD" "$APP/Contents/Info.plist"
"$plist" -c "Set :LimitcastRepo $ROOT" "$APP/Contents/Info.plist"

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

for dest in "$HOME/Applications" /Applications; do
  mkdir -p "$dest"
  if rm -rf "$dest/Limitcast.app" 2>/dev/null && cp -R "$APP" "$dest/Limitcast.app"; then
    echo "Installed $dest/Limitcast.app (v$VERSION build $BUILD)"
  else
    echo "Could not update $dest/Limitcast.app"
  fi
done
