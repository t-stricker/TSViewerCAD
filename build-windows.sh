#!/bin/bash
# Baut die Windows-11-Version per Docker (auf macOS, Linux oder Windows/WSL).
# Ergebnis: build/TSViewerCAD-<Version>-windows-setup.exe und build/TSViewerCAD-<Version>-windows-portable.zip
set -euo pipefail
cd "$(dirname "$0")"
IMAGE=tsviewercad-winbuild
docker build -q -t "$IMAGE" windows >/dev/null
mkdir -p build
# Gebaut wird im Wegwerf-Container; im Projektordner landen nur die beiden fertigen Dateien.
docker run --rm -v "$PWD":/src:ro -v "$PWD/build":/out -v tsviewercad-nuget:/root/.nuget "$IMAGE" bash -euc '
  mkdir -p /work /dist/TSViewerCAD
  cd /src && cp -R windows Resources LICENSE THIRD_PARTY_NOTICES.md /work/
  cd /work/windows
  V=$(sed -n "s:.*<Version>\(.*\)</Version>.*:\1:p" TSViewerCAD.csproj)
  echo "▸ Kompiliere C# …"
  dotnet build TSViewerCAD.csproj -c Release -o /work/bin -v quiet
  cd /work/bin
  cp -R TSViewerCAD.exe TSViewerCAD.exe.config Microsoft.Web.WebView2.Core.dll Microsoft.Web.WebView2.WinForms.dll \
        runtimes web LICENSE.txt LICENSE.WebView2.txt THIRD_PARTY_NOTICES.txt /dist/TSViewerCAD/
  echo "▸ Portable ZIP …"
  cd /dist && zip -qr portable.zip TSViewerCAD
  cp portable.zip "/out/TSViewerCAD-$V-windows-portable.zip"
  echo "▸ Installer …"
  cd /work/windows
  makensis -V2 -DVERSION=$V -DSRC=/dist/TSViewerCAD -DOUT=/dist/TSViewerCAD-setup.exe installer.nsi
  cp /dist/TSViewerCAD-setup.exe "/out/TSViewerCAD-$V-windows-setup.exe"
'
ls -lh build/TSViewerCAD-*-windows-*
