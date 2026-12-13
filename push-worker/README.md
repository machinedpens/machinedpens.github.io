# Stock Watch Push Worker

Cloudflare Worker for Web Push notifications (Maker Map Stock Watch). Runs on the **Workers Free** + **KV Free** tiers.

## Prerequisites

- Free Cloudflare account
- Node.js 18+ (for `wrangler` and `web-push`)

## Deploy Steps

```bash
cd push-worker
npm install
npx wrangler login
npx wrangler kv namespace create SUBS
# Copy the printed namespace ID into wrangler.toml (replace REPLACE_WITH_KV_NAMESPACE_ID)
npx web-push generate-vapid-keys --json
# Save the publicKey and privateKey from the output
npx wrangler secret put VAPID_PUBLIC
# paste publicKey
npx wrangler secret put VAPID_PRIVATE
# paste privateKey
npx wrangler secret put VAPID_SUBJECT
# e.g. mailto:you@example.com
npx wrangler secret put NOTIFY_SECRET
# generate a strong random string (e.g. openssl rand -base64 32)
npx wrangler deploy
```

## Post-Deploy

1. Set `PUSH_WORKER_URL` in `../push-ui.js` to your deployed worker URL (e.g. `https://stock-watch-push.your-subdomain.workers.dev`).
2. Add GitHub Actions secrets:
   - `PUSH_NOTIFY_URL` = worker URL + `/notify` (e.g. `https://stock-watch-push.your-subdomain.workers.dev/notify`)
   - `PUSH_NOTIFY_SECRET` = same value as `NOTIFY_SECRET` above.

## Important Notes

- **Never rotate VAPID keys** — existing subscriptions will become invalid.
- `node_modules/` is not committed (see `.gitignore`).
- The worker uses `@block65/webcrypto-web-push` for VAPID signing and payload encryption (Web Crypto API, no Node.js deps).
- KV namespace `SUBS` stores subscriptions and per-maker indexes.
- All endpoints return JSON with `Cache-Control: no-store`.
- CORS is enforced on browser endpoints (`/vapid-public-key`, `/subscribe`, `/unsubscribe`, `/test`) against `ALLOWED_ORIGINS`.
- `/notify` is server-to-server only, authenticated via `Authorization: Bearer <NOTIFY_SECRET>` (constant-time compare).
