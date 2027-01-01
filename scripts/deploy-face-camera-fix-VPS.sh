#!/usr/bin/env bash
# Fix Shopping Assistant black camera preview (attach stream after <video> mounts)
set -euo pipefail

APP="${APP:-/var/www/scosha}"
ZIP="${ZIP:-/tmp/scosha-face-camera-fix.zip}"

if [[ ! -f "$ZIP" ]]; then
  echo "Missing zip: $ZIP"
  exit 1
fi

echo "==> Extracting $ZIP into $APP"
mkdir -p "$APP"
unzip -o "$ZIP" -d "$APP" || true

echo "==> Rebuild storefront"
cd "$APP"
if [[ -f .env.production ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env.production
  set +a
fi
export NEXT_PUBLIC_META_PIXEL_ID="${NEXT_PUBLIC_META_PIXEL_ID:-1403797428236318}"
npm run build

echo "==> Restart web"
systemctl restart scosha-web
systemctl is-active scosha-web

echo "==> Done. Hard-refresh scosha.shop and retry Face scan → Camera."
