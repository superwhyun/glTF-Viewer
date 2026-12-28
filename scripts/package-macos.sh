#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXT_SRC_DIR="$ROOT_DIR/macos/quicklook-preview"
APPEX_SRC="$EXT_SRC_DIR/dist/GLTFQuickLookPreview.appex"
ENTITLEMENTS="$EXT_SRC_DIR/GLTFQuickLookPreview.entitlements"

APP_VERSION="$(node -p "require('$ROOT_DIR/src-tauri/tauri.conf.json').version")"
PRODUCT_NAME="$(node -p "require('$ROOT_DIR/src-tauri/tauri.conf.json').productName")"
TAURI_TARGET="${TAURI_TARGET:-}"
SIGN_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
SKIP_TAURI_BUILD="${SKIP_TAURI_BUILD:-0}"

# Map TAURI_TARGET to Quick Look extension arch if not explicitly set
if [[ -z "${QL_ARCH:-}" ]]; then
  case "$TAURI_TARGET" in
    aarch64-apple-darwin) export QL_ARCH="arm64" ;;
    x86_64-apple-darwin) export QL_ARCH="x86_64" ;;
    universal-apple-darwin) export QL_ARCH="universal" ;;
    *) export QL_ARCH="$(uname -m)" ;;
  esac
fi

bash "$ROOT_DIR/scripts/build-quicklook-ext.sh"

if [[ "$SKIP_TAURI_BUILD" != "1" ]]; then
  echo "==> Building Tauri macOS .app bundle..."
  if [[ -n "$TAURI_TARGET" ]]; then
    (cd "$ROOT_DIR" && npx tauri build --bundles app --target "$TAURI_TARGET")
  else
    (cd "$ROOT_DIR" && npx tauri build --bundles app)
  fi
fi

if [[ -n "$TAURI_TARGET" ]]; then
  BUNDLE_DIR="$ROOT_DIR/src-tauri/target/$TAURI_TARGET/release/bundle"
  ARCH_SUFFIX="$TAURI_TARGET"
else
  BUNDLE_DIR="$ROOT_DIR/src-tauri/target/release/bundle"
  ARCH_SUFFIX="$(uname -m)"
fi

APP_BUNDLE="$BUNDLE_DIR/macos/${PRODUCT_NAME}.app"
if [[ ! -d "$APP_BUNDLE" ]]; then
  echo "Error: Built app bundle not found at $APP_BUNDLE" >&2
  exit 1
fi

echo "==> Embedding Quick Look extension into $APP_BUNDLE..."
PLUGINS_DIR="$APP_BUNDLE/Contents/PlugIns"
APPEX_DEST="$PLUGINS_DIR/GLTFQuickLookPreview.appex"
mkdir -p "$PLUGINS_DIR"
rm -rf "$APPEX_DEST"
cp -R "$APPEX_SRC" "$APPEX_DEST"

echo "==> Signing bundle inside-out (identity: $SIGN_IDENTITY)..."
if [[ "$SIGN_IDENTITY" == "-" ]]; then
  codesign --force --sign - --entitlements "$ENTITLEMENTS" "$APPEX_DEST"
  codesign --force --sign - "$APP_BUNDLE"
else
  codesign --force --sign "$SIGN_IDENTITY" --options runtime --timestamp --entitlements "$ENTITLEMENTS" "$APPEX_DEST"
  codesign --force --sign "$SIGN_IDENTITY" --options runtime --timestamp "$APP_BUNDLE"
fi

echo "==> Verifying code signatures..."
codesign --verify --strict --verbose=2 "$APPEX_DEST"
codesign --verify --strict --verbose=2 "$APP_BUNDLE"

DMG_DIR="$BUNDLE_DIR/dmg"
mkdir -p "$DMG_DIR"
case "$ARCH_SUFFIX" in
  arm64|aarch64-apple-darwin) DMG_ARCH="aarch64" ;;
  x86_64|x86_64-apple-darwin) DMG_ARCH="x64" ;;
  universal-apple-darwin) DMG_ARCH="universal" ;;
  *) DMG_ARCH="$ARCH_SUFFIX" ;;
esac
DMG_PATH="$DMG_DIR/${PRODUCT_NAME}_${APP_VERSION}_${DMG_ARCH}.dmg"

echo "==> Creating DMG installer at $DMG_PATH..."
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "$STAGE_DIR"' EXIT
cp -R "$APP_BUNDLE" "$STAGE_DIR/"
ln -s /Applications "$STAGE_DIR/Applications"

rm -f "$DMG_PATH"
hdiutil create \
  -volname "$PRODUCT_NAME" \
  -srcfolder "$STAGE_DIR" \
  -ov \
  -format UDZO \
  "$DMG_PATH"

if [[ "$SIGN_IDENTITY" != "-" ]]; then
  codesign --force --sign "$SIGN_IDENTITY" --timestamp "$DMG_PATH"
fi

if [[ -n "${APPLE_NOTARY_PROFILE:-}" ]]; then
  echo "==> Submitting DMG for notarization (profile: $APPLE_NOTARY_PROFILE)..."
  xcrun notarytool submit "$DMG_PATH" --keychain-profile "$APPLE_NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG_PATH"
elif [[ -n "${APPLE_ID:-}" && -n "${APPLE_PASSWORD:-}" && -n "${APPLE_TEAM_ID:-}" ]]; then
  echo "==> Submitting DMG for notarization (Apple ID)..."
  xcrun notarytool submit "$DMG_PATH" \
    --apple-id "$APPLE_ID" \
    --password "$APPLE_PASSWORD" \
    --team-id "$APPLE_TEAM_ID" \
    --wait
  xcrun stapler staple "$DMG_PATH"
fi

echo "==> Done!"
echo "    App: $APP_BUNDLE"
echo "    DMG: $DMG_PATH"
