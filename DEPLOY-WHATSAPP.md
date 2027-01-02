# Deploy WhatsApp order alerts

A small Node service on the same VPS as `scosha-api` posts each new order into a WhatsApp group. It talks to WhatsApp as a **linked device** on a spare personal account (Baileys, no Chromium). The HTTP API listens on **127.0.0.1 only**, so nginx does not need a new site or public port.

Phone numbers are stored in the database and edited in Admin → Settings. Do not put them in git, env files committed to the repo, or this document.

## What to install

On the VPS, from the store repo:

```bash
cd /opt/scosha/whatsapp-notifier   # or the path that matches this checkout
npm ci --omit=dev
sudo mkdir -p /var/lib/scosha-whatsapp
sudo chown scosha:scosha /var/lib/scosha-whatsapp
sudo chmod 700 /var/lib/scosha-whatsapp
```

Node 20+ is required (Baileys 7). The API already runs on Node 22.

## Environment

Create `/etc/scosha/whatsapp-notifier.env` (mode 600):

```bash
WHATSAPP_NOTIFIER_SECRET=   # long random string, 16+ characters
WHATSAPP_NOTIFIER_PORT=5055
WHATSAPP_SESSION_DIR=/var/lib/scosha-whatsapp
WHATSAPP_LOG_LEVEL=info
```

Add the **same** secret to the API env (`backend/.env` or the `scosha-api` unit):

```bash
WHATSAPP_NOTIFIER_URL=http://127.0.0.1:5055
WHATSAPP_NOTIFIER_SECRET=   # same value as above
```

Restart is not enough until the secret is on both processes.

## systemd

Copy `whatsapp-notifier/systemd/scosha-whatsapp.service` to `/etc/systemd/system/`. Adjust `User`, `WorkingDirectory`, and `EnvironmentFile` if this server does not use `/opt/scosha`.

```bash
sudo cp whatsapp-notifier/systemd/scosha-whatsapp.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now scosha-whatsapp
sudo systemctl status scosha-whatsapp
```

Confirm it is bound to localhost only:

```bash
ss -lntp | grep 5055
# expect 127.0.0.1:5055
```

## Database and admin

```bash
cd backend
npx prisma migrate deploy    # applies 20270102000000_whatsapp_alerts
```

Then rebuild and publish the admin SPA (`npm run build:admin` from the repo root) and restart the API:

```bash
sudo systemctl restart scosha-api
sudo systemctl restart scosha-whatsapp
```

No storefront rebuild is required for this feature.

## Link the spare phone

1. Open https://scosha.shop/admin → Settings → WhatsApp alerts.
2. Enter the spare sender number and the receiving numbers (international format).
3. Save, then **Link phone**.
4. On the spare phone: WhatsApp → Settings → Linked devices → Link a device → Link with phone number instead → enter the 8-character code.
5. **Create/Update group**, then **Send test message**.
6. Turn the alerts switch on.

To change the spare number: **Unlink phone**, save the new number, link again.

## Memory and disk

- RAM: about 80–150 MB RSS while connected (cap the unit at 256 MB).
- Disk: `npm ci` is roughly 40–80 MB; the session directory stays well under 20 MB.
- nginx: no change. The notifier is localhost-only and authenticated with `X-Notifier-Secret`.

## Checks

```bash
curl -sS -H "X-Notifier-Secret: $WHATSAPP_NOTIFIER_SECRET" http://127.0.0.1:5055/status
journalctl -u scosha-whatsapp -n 50 --no-pager
```

If the notifier is down, checkout still succeeds; the API logs a warning and the order is kept.
