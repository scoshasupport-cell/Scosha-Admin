#!/usr/bin/env bash
# Fix product create Validation failed (brand/category id + admin form)
set -euo pipefail

APP="${APP:-/var/www/scosha}"
ZIP="${ZIP:-/tmp/scosha-product-create-fix.zip}"

if [[ ! -f "$ZIP" ]]; then
  echo "Missing zip: $ZIP"
  exit 1
fi

echo "==> Extracting $ZIP into $APP"
mkdir -p "$APP"
unzip -o "$ZIP" -d "$APP" || true

echo "==> Restart API + web"
systemctl restart scosha-api
systemctl restart scosha-web
systemctl is-active scosha-api
systemctl is-active scosha-web

echo "==> Done. Hard-refresh admin (Ctrl+Shift+R) then create a product."
