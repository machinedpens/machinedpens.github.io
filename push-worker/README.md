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
# bootstraps the public tier. Subscribe fails closed only when this is unset and no tier key is stored in KV.
npx wrangler deploy
```

## Post-Deploy

1. Set `PUSH_WORKER_URL` at the top of `../push-ui.js` to the worker **base** URL (no trailing slash), and bump the `?v=` on that script in `stock-watch/index.html`.
2. Add GitHub Actions secrets:
   - `PUSH_NOTIFY_URL` = the worker **base** URL, with no `/notify`. `tools/notify-push.mjs` appends `/notify` itself. A value that already ends in `/notify` is also accepted.
   - `PUSH_NOTIFY_SECRET` = same value as `NOTIFY_SECRET` above.

Local `wrangler dev` reads secrets from `.dev.vars` (see `.dev.vars.example`). The production Worker only allows the origin `https://machinedpens.github.io`. For a local page, add that page's origin to `ALLOWED_ORIGINS` in `wrangler.toml` while you test, and do not leave extra origins in the deployed config.

## Access key

`POST /subscribe` requires a JSON field `accessCode`. The sheet label is "Access key". The Worker checks the admin key, then the friend key, then the public key, and still runs the later comparisons after a hit. The first hit in that order wins. Unsubscribe, `GET /vapid-public-key`, `POST /test`, and `POST /notify` do not use it.

While the public record is still `src:"env"`, the public comparison is the `ACCESS_CODE` secret. After that tier is rotated or set, `ACCESS_CODE` is no longer the public key. A wrong, unknown or expired key is the same `403` `{error:"bad_access_code"}`. A key over its maker limit is `403` `{error:"too_many_makers", access}` and does not count as a failed guess. Success includes `access`: `{tier, maxMakers, expires}`.

Set it with:

```bash
npx wrangler secret put ACCESS_CODE
```

Wrangler prompts for the value and uploads it. A new deploy is not required after a later change. If `ACCESS_CODE` is missing or empty and no tier key is stored in KV, every subscribe is rejected with `503` and `{error:"access_code_not_configured"}`. A wrong or expired key is `403` and `{error:"bad_access_code"}`. Ten failed subscribe attempts from one IP in an hour (`CF-Connecting-IP`) then get `429` and `{error:"too_many_attempts"}`. Those counters live in KV under `fail:` keys and expire after the hour. `POST /private/sources` does not write them.

### Rotating the public bootstrap secret

Run `npx wrangler secret put ACCESS_CODE` again and enter the new value. That changes what a new public sign-up must type only while the public record is still `src:"env"`. It does **not** delete stored subscriptions, it does **not** bump the public key version, and it does **not** stop `/notify`. It is not a revoke. To revoke a tier, use `key-rotate` or `key-set` below. The website forgets a saved key when the Worker returns `bad_access_code`, except while Change key is open: a refused replacement keeps the key already saved. Do not rotate the VAPID keys to change an access key.

## Tiers and access keys

The Worker supports three tiers: `public`, `friend`, and `admin`. Each tier has one shared access key. The tiers differ in the maker limit, in who receives the fast checks, and in which restricted retailer sources list that tier. A restricted source is not automatic for friend or admin: the source names the tiers whose key may see it.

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
- `POST /admin/keys/extend` — extend a tier key's expiry without changing the key. Body `{tier, days}` (days 1–365). Adds `days` to the current expiry, or to now if the key has already expired. Only `expires` changes; version, source, hash and salt stay the same, so existing subscriptions keep receiving alerts. Works for the public tier while it is `src:"env"`.
- `GET /admin/stats` — subscription stats.
- `POST /admin/test-push` — send a test push.
- `GET /admin/fast` — fast path state.
- `GET /admin/fast/state?watch=autmog` — read-only alert bookkeeping for one fast watch: `alerted`, `delivered` (per variant: time, id count and subscriber ids), `pending` summary and `alertHistory`. Subscriber ids only, never endpoints or keys.
- `POST /admin/fast/resume` — resume a paused fast watch. Body `{id}`.
- `GET /admin/private-sources` — each configured restricted source plus check state (last status, refusal count, pause, robots, item counts). The body includes the configured URLs. Do not paste it into the repo, chat or a public page.
- `PUT /admin/private-sources` or `POST /admin/private-sources` — replace the whole list. Body is an array, or `{sources: [...]}`. At most 20. Each source needs a unique slug (`^[a-z0-9-]{1,60}$`), a display name (defaults to the slug, cut at 80 characters), https `url` and `feed`, a `format` id from `FORMATS` in `src/private.js`, a non-empty `tiers` list drawn from `public`, `friend` and `admin`, and an `interval` in seconds. A missing interval is stored as 300. A number below 120 is raised to 120. `enabled` defaults to true and is false only when set to false.
- `POST /admin/private-sources/resume` — body `{slug}`. Clears disabled, the refusal count, the pause and the robots check. Unknown slug is `404` `{error:"unknown source"}`.

`node tools/push-admin.mjs` calls the key, config and fast routes. It reads `PUSH_ADMIN_URL` and `PUSH_ADMIN_SECRET` from the environment only. `key-rotate <tier> [days]` prints the new key once. `key-set <tier> [days]` reads the key from a prompt or from `NEW_TIER_KEY` and does not print it. `key-extend <tier> <days>` pushes a tier key's expiry out by `days` without changing the key or its version, so existing subscriptions stay live (unlike `key-set`/`key-rotate`, which bump the version). The CLI does not take a key as an argument.

### Restricted retailer sources

The list lives only in KV (`psrc:list`). Do not add a source name, URL or platform to docs or commits. Browsers learn about sources from `POST /private/sources` with `{accessCode}`. A live key gets `{ok:true, sources}` for tiers that source lists: slug, display name, page URL, latest items and recent stock changes. A missing, wrong, expired, rate-limited or unconfigured key gets `{ok:true, sources:[]}` and does not increment the per-IP failure counter.

The alerts sheet shows those rows under "Restricted retailers (your key only)", each with a "restricted" hint. Checked slugs are saved as `retailerSources` on the subscription. They are indexed under `idx:<slug>` like makers, they do not count toward `maxMakers`, and slugs the tier cannot see are dropped on subscribe. In stock now, Just landed and Just sold out merge the same rows and label them "Restricted retailer". Those rows are not sent to analytics. **Change key**, next to the Tier line, opens an empty Access key field. Save re-posts the existing browser subscription and the current picks, then reloads the tier, the maker limit and the sources that key unlocks. A refused new key keeps the saved one.

The Worker cron never fetches these sources. Only the checker posts `POST /fast/private/due` and `POST /fast/private/ingest` with `Authorization: Bearer` the `FAST_INGEST_SECRET`. `wrangler.toml` sets `FAST_SOURCE` to `remote`, and `scheduled` returns immediately in that mode, so the cron does not fetch the public fast watches either. Due rows are enabled sources that are not disabled, not paused, and whose last check is older than the interval minus 15 seconds. Each due row names the feed, the interval, and whether `robots.txt` should be fetched (at most once every 24 hours). Unchanged polls do not write KV: `lastCheck`, search `cursor`, and item `lastSeen` stay in memory on the checker, and the Worker persists state on stock changes, alerts, refusals, robots updates, the first baseline, and an hourly heartbeat. Deploy the checker update before or with the Worker so a stale KV `lastCheck` cannot make a source due on the next one-minute tick.

Politeness, enforced by the Worker when the report comes back:

- Requests use the checker's fixed User-Agent and, when the signing key loads, Web Bot Auth. Signing identifies the bot. It is not a way around a block.
- If the returned `robots.txt` disallows the feed path, the source is disabled until resume.
- A refusal is HTTP 401, 403 or 429, a `cf-mitigated` header, or a 200 that is not an item list. The source pauses for the larger of `Retry-After` and a backoff that starts at 15 minutes and doubles, capped at 6 hours. After 3 refusals it stays disabled until `POST /admin/private-sources/resume`.
- Any other non-200 status is recorded as an error and does not add to the refusal count. A network failure is not reported; the checker tries again on a later minute.
- The first successful item list is a baseline: stock is stored and no alert is sent. A later change into stock alerts subscribers who follow that source, whose tier is listed on it, and whose key version is still live. Sold-out changes are kept for 3 days (at most 150) for Just sold out, and are not pushed. This path does not prune dead push subscriptions.

State for each source is `psrc:state:<slug>`. Item rows kept for the page are capped at 200, and remembered ids at 2000. Unchanged polls skip that write; `/admin/private-sources` still shows last check and last OK from the hourly heartbeat. Search-item retention keeps the configured `retainSec` window plus two heartbeat intervals so skipped `lastSeen` writes cannot drop a still-listed item early. Do not copy a source list, a due response or an admin GET body into the repo.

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
- CORS is enforced on browser endpoints (`/vapid-public-key`, `/subscribe`, `/unsubscribe`, `/test`, `/private/sources`) against `ALLOWED_ORIGINS`.
- `/notify` is server-to-server only, authenticated via `Authorization: Bearer <NOTIFY_SECRET>` (constant-time compare). Subscriptions whose tier key was rotated, replaced or has expired are skipped.
- `POST /subscribe` requires `accessCode` and resolves it to a tier key. While the public record is `src:"env"`, that tier still compares with `ACCESS_CODE`. Changing that secret does not rewrite existing subscriptions, so they keep receiving alerts until the public tier is rotated or set.
- Each push is one Worker subrequest, and a 429/5xx is retried once. `/notify` stops retrying once 45 fetches have been used, so a chunk of failures stays under the Free plan's 50-subrequest cap.
