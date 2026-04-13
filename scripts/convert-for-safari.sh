#!/usr/bin/env bash
# 使用 Xcode 自带的工具将本目录打包为可在 Safari 中安装的 macOS 应用（内含 Web Extension）。
# 需要：已安装 Xcode（含 safari-web-extension-converter）。
#
# 用法：
#   chmod +x scripts/convert-for-safari.sh
#   ./scripts/convert-for-safari.sh
#
# 生成项目后，用 Xcode 打开 .xcodeproj，选择开发团队签名，运行一次；再在 Safari → 设置 → 扩展 中启用 BookmarkVault。

set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="${APP_NAME:-BookmarkVault}"
BUNDLE_ID="${BUNDLE_ID:-com.bookmarkvault.extension}"
DEST="${DEST:-$ROOT/..}"

if ! xcrun --find safari-web-extension-converter &>/dev/null; then
  echo "未找到 safari-web-extension-converter。请安装 Xcode，并执行: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer"
  exit 1
fi

xcrun safari-web-extension-converter "$ROOT" \
  --swift \
  --app-name "$APP_NAME" \
  --bundle-identifier "$BUNDLE_ID" \
  --copy-resources \
  --project-location "$DEST" \
  --force

echo ""
echo "已在「$DEST」生成 Xcode 工程。用 Xcode 打开、签名并运行后，在 Safari 扩展设置中启用即可。"
