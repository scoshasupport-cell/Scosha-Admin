#!/usr/bin/env bash
# Fix Face-scan "Analysis failed" (slow Gemini fallbacks + nginx timeout + capture UX)
set -euo pipefail

APP="${APP:-/var/www/scosha}"
ZIP="${ZIP:-/tmp/scosha-face-analyze-fix.zip}"
NGINX_SITE="${NGINX_SITE:-/etc/nginx/sites-enabled/scosha}"

if [[ ! -f "$ZIP" ]]; then
  echo "Missing zip: $ZIP"
  exit 1
fi

echo "==> Extracting $ZIP into $APP"
mkdir -p "$APP"
unzip -o "$ZIP" -d "$APP"

echo "==> Point GEMINI at reliable lite model"
ENV_FILE="$APP/backend/.env"
if [[ -f "$ENV_FILE" ]]; then
  if grep -q '^GEMINI_MODEL=' "$ENV_FILE"; then
    sed -i 's/^GEMINI_MODEL=.*/GEMINI_MODEL=gemini-3.5-flash-lite/' "$ENV_FILE"
  else
    echo 'GEMINI_MODEL=gemini-3.5-flash-lite' >> "$ENV_FILE"
  fi
  if grep -q '^GEMINI_FALLBACK_MODELS=' "$ENV_FILE"; then
    sed -i 's/^GEMINI_FALLBACK_MODELS=.*/GEMINI_FALLBACK_MODELS=gemini-flash-lite-latest,gemini-flash-latest/' "$ENV_FILE"
  else
    echo 'GEMINI_FALLBACK_MODELS=gemini-flash-lite-latest,gemini-flash-latest' >> "$ENV_FILE"
  fi
  grep -E '^GEMINI_MODEL=|^GEMINI_FALLBACK_MODELS=' "$ENV_FILE"
fi

echo "==> Raise nginx API proxy timeouts (default 60s was cutting off analyze)"
if [[ -f "$NGINX_SITE" ]] && ! grep -q 'proxy_read_timeout' "$NGINX_SITE"; then
  python3 - <<'PY'
from pathlib import Path
p = Path("/etc/nginx/sites-enabled/scosha")
text = p.read_text()
needle = """    location / {
        proxy_pass http://127.0.0.1:5000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }"""
repl = """    location / {
        proxy_pass http://127.0.0.1:5000;
        proxy_http_version 1.1;
        proxy_connect_timeout 90s;
        proxy_send_timeout 90s;
        proxy_read_timeout 90s;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }"""
if needle not in text:
    raise SystemExit("Could not find api.scosha.shop location block to patch")
p.write_text(text.replace(needle, repl, 1))
print("nginx timeouts patched")
PY
  nginx -t
  systemctl reload nginx
else
  echo "nginx already has proxy_read_timeout or site missing — skipping"
fi

echo "==> Restart API"
systemctl restart scosha-api
systemctl is-active scosha-api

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
