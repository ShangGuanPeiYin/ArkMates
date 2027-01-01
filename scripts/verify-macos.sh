#!/bin/bash
set -euo pipefail

version=$(node -p 'require("./package.json").version')
work=$(mktemp -d)
mount="$work/dmg"
trap 'if mount | grep -Fq " on $mount "; then hdiutil detach "$mount"; fi; rm -rf "$work"' EXIT

verify_app() {
  local app="$1/ArkMates.app"
  local arch="$2"
  codesign --verify --deep --strict --verbose=2 "$app"
  lipo "$app/Contents/MacOS/ArkMates" -verify_arch "$arch"
  test "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version"
  test -f "$app/Contents/Resources/runtime-manifest.json"
  if [[ "$arch" == "$(uname -m)" ]]; then
    ELECTRON_RUN_AS_NODE=1 "$app/Contents/MacOS/ArkMates" -p 'process.versions.electron'
  fi
}

for arch in arm64 x64; do
  package="dist/ArkMates-$version-mac-$arch"
  cpu="${arch/x64/x86_64}"
  ditto -x -k "$package.zip" "$work/$arch"
  verify_app "$work/$arch" "$cpu"
  hdiutil attach -readonly -nobrowse -mountpoint "$mount" "$package.dmg"
  verify_app "$mount" "$cpu"
  hdiutil detach "$mount"
done
