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
npx wrangler secret put ACCESS_CODE
# the shared password visitors type to turn alerts on. Subscribe fails closed if this is unset.
npx wrangler deploy
```

## Post-Deploy

1. Set `PUSH_WORKER_URL` at the top of `../push-ui.js` to the worker **base** URL (no trailing slash), and bump the `?v=` on that script in `stock-watch/index.html`.
2. Add GitHub Actions secrets:
   - `PUSH_NOTIFY_URL` = the worker **base** URL, with no `/notify`. `tools/notify-push.mjs` appends `/notify` itself. A value that already ends in `/notify` is also accepted.
   - `PUSH_NOTIFY_SECRET` = same value as `NOTIFY_SECRET` above.

Local `wrangler dev` reads secrets from `.dev.vars` (see `.dev.vars.example`). The production Worker only allows the origin `https://machinedpens.github.io`. For a local page, add that page's origin to `ALLOWED_ORIGINS` in `wrangler.toml` while you test, and do not leave extra origins in the deployed config.

## Access code

`POST /subscribe` requires a JSON field `accessCode`. The Worker compares it in constant time with the `ACCESS_CODE` secret. Unsubscribe, `GET /vapid-public-key`, `POST /test`, and `POST /notify` do not use it.

Set it with:

```bash
npx wrangler secret put ACCESS_CODE
```

Wrangler prompts for the value and uploads it. A new deploy is not required after a later change. If `ACCESS_CODE` is missing or empty, every subscribe is rejected with `503` and `{error:"access_code_not_configured"}`. A wrong code is `403` and `{error:"bad_access_code"}`. Ten failed attempts from one IP in an hour (`CF-Connecting-IP`) then get `429` and `{error:"too_many_attempts"}`. Those counters live in KV under `fail:` keys and expire after the hour.

### Rotating the access code

Run `npx wrangler secret put ACCESS_CODE` again and enter the new code. Rotation does **not** delete stored subscriptions, so people who already signed up keep receiving alerts. The new code is checked only when someone subscribes or updates their maker list. The website forgets a code it had saved when the Worker returns `bad_access_code`, and asks for the current one. Do not rotate the VAPID keys to change the access code.

## Important Notes

- **Never rotate VAPID keys** — existing subscriptions will become invalid. Rotating `ACCESS_CODE` does not do that.
- `node_modules/` is not committed (see `.gitignore`).
- The worker uses `@block65/webcrypto-web-push` for VAPID signing and payload encryption (Web Crypto API, no Node.js deps).
- KV namespace `SUBS` stores subscriptions and per-maker indexes.
- All endpoints return JSON with `Cache-Control: no-store`.
- CORS is enforced on browser endpoints (`/vapid-public-key`, `/subscribe`, `/unsubscribe`, `/test`) against `ALLOWED_ORIGINS`.
- `/notify` is server-to-server only, authenticated via `Authorization: Bearer <NOTIFY_SECRET>` (constant-time compare).
- `POST /subscribe` also requires `accessCode`, compared in constant time with the `ACCESS_CODE` secret. Existing subscriptions are not rewritten when that secret changes, so they keep receiving alerts.
- Each push is one Worker subrequest, and a 429/5xx is retried once. `/notify` stops retrying once 45 fetches have been used, so a chunk of failures stays under the Free plan's 50-subrequest cap.
