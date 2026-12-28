#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXT_SRC_DIR="$ROOT_DIR/macos/quicklook-preview"
DIST_DIR="$EXT_SRC_DIR/dist"
WEB_DIST_DIR="$DIST_DIR/web"
APPEX_DIR="$DIST_DIR/GLTFQuickLookPreview.appex"
ARCH="${QL_ARCH:-$(uname -m)}"

APP_VERSION="$(node -p "require('$ROOT_DIR/src-tauri/tauri.conf.json').version")"
SDK_PATH="$(xcrun --show-sdk-path --sdk macosx)"

echo "==> Building Quick Look web bundle..."
node "$ROOT_DIR/scripts/build-quicklook-web.mjs"

echo "==> Compiling GLTFQuickLookPreview.appex (version: $APP_VERSION, arch: $ARCH)..."
rm -rf "$APPEX_DIR"
mkdir -p "$APPEX_DIR/Contents/MacOS" "$APPEX_DIR/Contents/Resources"

compile_arch() {
  local target_arch="$1"
  local output_bin="$2"
  xcrun swiftc \
    -parse-as-library \
    -application-extension \
    -O \
    -module-name GLTFQuickLookPreview \
    -target "${target_arch}-apple-macos12.0" \
    -sdk "$SDK_PATH" \
    -framework Cocoa \
    -framework QuickLookUI \
    -framework WebKit \
    -framework Foundation \
    -Xlinker -e -Xlinker _NSExtensionMain \
    "$EXT_SRC_DIR/PreviewViewController.swift" \
    -o "$output_bin"
}

if [[ "$ARCH" == "universal" ]]; then
  TMP_ARM="$DIST_DIR/GLTFQuickLookPreview-arm64"
  TMP_X64="$DIST_DIR/GLTFQuickLookPreview-x86_64"
  compile_arch "arm64" "$TMP_ARM"
  compile_arch "x86_64" "$TMP_X64"
  lipo -create -output "$APPEX_DIR/Contents/MacOS/GLTFQuickLookPreview" "$TMP_ARM" "$TMP_X64"
  rm -f "$TMP_ARM" "$TMP_X64"
else
  compile_arch "$ARCH" "$APPEX_DIR/Contents/MacOS/GLTFQuickLookPreview"
fi

sed "s/__APP_VERSION__/$APP_VERSION/g" "$EXT_SRC_DIR/Info.plist" > "$APPEX_DIR/Contents/Info.plist"
cp -R "$WEB_DIST_DIR" "$APPEX_DIR/Contents/Resources/web"

echo "==> Built $APPEX_DIR"
