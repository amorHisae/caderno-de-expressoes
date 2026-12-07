#!/bin/bash
set -euo pipefail

source_dir=$(cd "$(dirname "$0")" && pwd)
destination=${1:?Specify a build directory}
mkdir -p "$destination"
destination=$(cd "$destination" && pwd)
app="$destination/Caderno Audio.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
for architecture in arm64 x86_64; do
  xcrun swiftc -swift-version 5 -O -target "$architecture-apple-macos12.0" \
    "$source_dir/CadernoAudio.swift" -o "$destination/CadernoAudio-$architecture"
done
xcrun lipo -create "$destination/CadernoAudio-arm64" "$destination/CadernoAudio-x86_64" \
  -output "$app/Contents/MacOS/CadernoAudio"
cp "$source_dir/../generate_audio_pack.py" "$app/Contents/Resources/"
cp "$source_dir/Info.plist" "$app/Contents/"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
ditto -c -k --keepParent "$app" "$destination/Caderno-Audio-macOS.zip"
