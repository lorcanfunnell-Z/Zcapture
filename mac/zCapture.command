#!/bin/zsh
# zCapture: double-click after AirDropping scans to the Mac.
# 1. files the scans from Downloads into the NACROL folders, 2. builds each new 3D model, 3. brings each new model into Blender
# (its own file in the scan folder: Lorcan's open Blender window is never touched).
cd "$(dirname "$0")"
NACROL="${ZC_NACROL:-$HOME/3D Nacrol Application}"
BLENDER="${ZC_BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
IMPORT="$NACROL/02 Blender World/scripts/zcapture_import.py"

echo "zCapture · filing new scans from Downloads"
python3 zc_file.py || { echo "Filing stopped."; read; exit 1; }

if [ ! -x ./zc_build ] || [ zc_build.swift -nt ./zc_build ]; then
  echo "\nPreparing the 3D builder (first time only, about a minute)"
  xcrun swiftc -O zc_build.swift -o zc_build || {
    echo "Could not prepare the 3D builder. Install Apple's free command line tools (Terminal: xcode-select --install), then try again."
    read; exit 1; }
fi

echo "\nBuilding 3D models (a few minutes per scan)"
./zc_build --all "$NACROL"

if [ -x "$BLENDER" ] && [ -f "$IMPORT" ]; then
  echo "\nBringing new models into Blender (in their own files)"
  find "$NACROL" -path '*/_to_delete' -prune -o -type d -name model -path '*/scans/*' -print | while read -r m; do
    scan="$(dirname "$m")"
    if ls "$m"/*.usdz >/dev/null 2>&1 && [ ! -d "$scan/blender" ]; then
      "$BLENDER" -b --factory-startup --python "$IMPORT" -- "$scan" 2>&1 | grep '^zc:'
    fi
  done
else
  echo "\nBlender not found at $BLENDER: the Blender step is skipped."
fi
echo "\nDone. Press Return to close."
read
