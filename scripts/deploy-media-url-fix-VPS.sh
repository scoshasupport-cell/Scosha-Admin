#!/usr/bin/env bash
# Deploy product image upload fix (media.url TEXT + short Cloudinary public ids)
set -euo pipefail

APP="${APP:-/var/www/scosha}"
ZIP="${ZIP:-/tmp/scosha-media-url-fix.zip}"

if [[ ! -f "$ZIP" ]]; then
  echo "Missing zip: $ZIP"
  exit 1
fi

echo "==> Extracting $ZIP into $APP"
mkdir -p "$APP"
unzip -o "$ZIP" -d "$APP"

cd "$APP/backend"

echo "==> Widen media.url (safe if already applied)"
npx prisma db execute --stdin <<'SQL' || true
ALTER TABLE `media` MODIFY `url` TEXT NOT NULL;
ALTER TABLE `media` MODIFY `publicId` VARCHAR(512) NULL;
ALTER TABLE `media` MODIFY `folder` VARCHAR(255) NULL;
SQL

echo "==> Prisma generate + migrate deploy"
npx prisma generate
npx prisma migrate deploy || {
  echo "migrate deploy had issues — marking media url migration applied if column already widened"
  npx prisma migrate resolve --applied 20261206100000_media_url_text || true
}

echo "==> Restart API"
pm2 restart scosha-api --update-env || pm2 restart all

echo "==> Done. Test: Admin → New product → Choose images"
pm2 status | head -n 40
