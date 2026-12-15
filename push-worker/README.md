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

## Tiers and access keys

The Worker supports three tiers: `public`, `friend`, and `admin`. Each tier has a shared access key. The tiers differ in two things only: the maker limit and the check frequency.

| Tier | Key | Max makers | Check frequency |
|---|---|---|---|
| `public` | One shared key. Initially the existing `ACCESS_CODE` secret, given to Substack subscribers. | 5 | Normal GitHub Actions run (nominally every 15 min, often 30–45 min apart) |
| `friend` | One shared key, unset until the admin sets or rotates it | 10 | Normal run, plus the fast path (about 1 min) for fast makers (Autmog to start) |
| `admin` | One shared key, unset until the admin sets or rotates it | 70 (the existing hard cap `MAX_MAKERS`) | Same as friend |

Each tier key has an expiry. The default is 30 days per tier, configurable per tier. `0` means never expires. Setting or rotating a key restarts its expiry clock.

Rotating or setting a tier key is the revoke: existing subscriptions for that tier stop receiving alerts until they enter the current key and Save. The old key is rejected.

The `public` tier is bootstrapped from the `ACCESS_CODE` secret: the first `/subscribe` or first `GET /admin/keys` writes the bootstrap record. While the public record is `src:"env"`, the Worker compares input to the current `ACCESS_CODE` value. Rotating `ACCESS_CODE` in Cloudflare afterwards does **not** revoke the public tier: the record's version and expiry do not change, so old public subscriptions stay live. To revoke the public tier, use `key-rotate public` or `key-set public`.

### Admin endpoints

All admin endpoints require an `Authorization: Bearer $ADMIN_SECRET` header. Example:

```bash
curl -H "Authorization: Bearer $ADMIN_SECRET" https://worker.example.com/admin/keys
```

Available admin endpoints:

- `GET /admin/config` — read the config.
- `POST /admin/config` — set the config.
- `GET /admin/keys` — list tier key states.
- `POST /admin/keys/rotate` — rotate a tier key.
- `POST /admin/keys/set` — set a tier key.
- `GET /admin/stats` — subscription stats.
- `POST /admin/test-push` — send a test push.
- `GET /admin/fast` — fast path state.
- `POST /admin/fast/resume` — resume a paused fast watch.

### KV budget

| Resource | Limit |
|---|---|
| KV writes | 1,000/day, and 1 write/sec to the same key |
| KV reads | 100,000/day |
| KV list operations | 1,000/day |
| Worker requests | 100,000/day |
| CPU per invocation | 10 ms |
| Subrequests per invocation | 50 (treat every `fetch` and every KV operation as one) |
| Cron triggers per account | 5 (this spec uses 1) |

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
