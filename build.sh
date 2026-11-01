#!/bin/bash
# Baut TSViewer STP.app  —  ./build.sh           (nur bauen nach ./build)
#                           ./build.sh install   (bauen, nach /Applications kopieren, als Standard für .stp/.step setzen)
set -euo pipefail
cd "$(dirname "$0")"

NAME="TSViewer STP"
APP="build/$NAME.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources" build/obj

echo "▸ Kompiliere Swift (universal arm64 + x86_64) …"
swiftc -O -target arm64-apple-macos13.0  Sources/main.swift -o build/obj/TSViewerSTP-arm64
swiftc -O -target x86_64-apple-macos13.0 Sources/main.swift -o build/obj/TSViewerSTP-x86_64
lipo -create build/obj/TSViewerSTP-arm64 build/obj/TSViewerSTP-x86_64 -output "$APP/Contents/MacOS/TSViewerSTP"

echo "▸ Ressourcen …"
cp Info.plist "$APP/Contents/Info.plist"
cp -R Resources/web "$APP/Contents/Resources/web"

if [ ! -f build/AppIcon.icns ] || [ tools/make_icon.swift -nt build/AppIcon.icns ]; then
  echo "▸ Icon …"
  rm -rf build/AppIcon.iconset
  swift tools/make_icon.swift build/AppIcon.iconset
  iconutil -c icns build/AppIcon.iconset -o build/AppIcon.icns
fi
cp build/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"

echo "▸ Signiere (ad-hoc) …"
codesign --force --deep --sign - "$APP"

if [ "${1:-}" = "install" ]; then
  DEST="/Applications/$NAME.app"
  echo "▸ Installiere nach $DEST …"
  pkill -x TSViewerSTP 2>/dev/null || true
  rm -rf "$DEST"
  cp -R "$APP" "$DEST"
  LSREG=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
  "$LSREG" -f "$DEST"
  echo "▸ Setze Standard-App für .stp / .step …"
  swift tools/set_default.swift "$DEST" || echo "  (Konnte Standard nicht setzen – in der App: Menü › Als Standard-App festlegen)"
fi
echo "✓ Fertig: $APP"
