# Stock Watch push notifications: handover and plan

This doc hands off the **per-maker Web Push** work for [Stock Watch](https://machinedpens.github.io/stock-watch/) to another coding agent. It covers the goal, how the system is built, where it stands today, the exact go-live steps, free-tier limits, known decisions, and the rules for working in this repo alongside another AI.

**Status in one line:** the Worker is deployed at `https://stock-watch-push.machinedpens.workers.dev`, and `PUSH_WORKER_URL` in `push-ui.js` points there. Sign-ups and maker-list saves send an access key (JSON field `accessCode`). The Worker matches it to one shared key per tier (`public`, `friend`, `admin`). The public tier is bootstrapped from the `ACCESS_CODE` secret. Until a usable key exists, `POST /subscribe` fails closed. Subscriptions already in KV keep receiving alerts while their tier and key version are still live. The normal restock run posts to `/notify` when the GitHub Actions secrets `PUSH_NOTIFY_URL` (that same base URL, no `/notify`) and `PUSH_NOTIFY_SECRET` (the Worker's `NOTIFY_SECRET`) are set. Faster checks, and retailer sources that are not in the repo, are fetched by the fast checker and reported to the Worker. See `push-worker/README.md` and `tools/fast-checker/README.md`. Real push delivery to a real device has **not** been tested.

This doc contains no secret values. Never put any in the repo.

---

## 1. Goal and UX

- **Goal:** a visitor with an access key can pick makers and get a push notification when a new pen from one of those makers drops or restocks. That includes pens from the maker's own shop and retailer drops of that maker. There are no accounts, no email and no per-person login. Each tier has one shared key. Default maker limits are public 5, friend 10 and admin 70 (`push-worker/src/tiers.js`). Running costs must stay at **$0/month**.
- **Where:** `/stock-watch/`. A **🔔 bell button** sits in the page header, next to the theme picker. It is deliberately **not** in the sticky mobile toolbar, which is already about 151px tall.
- **iOS:** Web Push on iPhone/iPad only works for a site **added to the Home Screen** and opened from there (iOS 16.4 or later). In iOS Safari *outside* the Home Screen app, the bell opens a 2-step guide: "Tap the Share button in Safari, then Add to Home Screen" → "Open Stock Watch from your Home Screen and tap the bell to turn on alerts."
- **Inside the Home Screen app, and on Android/desktop:**
  - Searchable checklist of all 62 Maker Map makers. It is pre-checked from the site's existing favourites (`localStorage["machinedpens-maker-map-favorites"]`). Makers that are only sold through retailers carry a "via retailers" hint.
  - "Notify me on retailer drops too" checkbox, **on by default**.
  - An **Access key** password field, with the note "Alerts are for subscribers — enter the access key." It sits above **Turn on alerts** until a key has been accepted. After a successful sign-up the key is saved in `localStorage` under `machinedpens-push-access-code` (the storage name is unchanged) so later maker changes are not asked again. A wrong or expired key shows "That key isn't valid or has expired." The first turn-on drops the browser push subscription the server refused. A later Save keeps that browser subscription. While **Change key** is open, a refused new key also keeps the key already saved on the device.
  - After a successful save the sheet shows a Tier line, such as "Tier: Public, up to 5 makers, key expires YYYY-MM-DD", or "no expiry" when the key does not expire. The labels are Public, Friend and Admin. **Change key** is a link on that line. It opens an empty Access key field. Save sends the existing browser subscription and the current maker selection with the typed key, then refreshes the Tier line, the maker limit and any sources that key unlocks.
  - New maker ticks stop at the key's limit. The count line then says "this key allows up to N". A save the server rejects as `too_many_makers` says "This key allows up to N makers." A list that is already over the limit can be saved unchanged or trimmed. It cannot gain makers. If the stored expiry is within 3 days, or already past, the sheet asks you to enter the new key and press Save. That note is computed on the device and does not call the server.
  - **"Turn on alerts"** button. It asks for notification permission from the tap itself, which browsers require. The access key is read before that prompt.
  - Once subscribed: **Save**, **Send test alert** and **Turn off alerts**. Saving also syncs the picks back to the favourites list (see §6 for the 5-favourite cap). Save sends the stored access key.
  - When the saved key unlocks restricted retailer sources, the sheet adds a group headed **Restricted retailers (your key only)**. Each row is that source's display name plus a "restricted" hint. Ticking a row follows that source, and those picks do not count toward the maker limit. The same response is merged into In stock now, Just landed and Just sold out, labeled "Restricted retailer". Those rows are not sent to analytics. The source list is not in this repo. Do not add names, URLs or platforms here.
  - If notifications are blocked, a clear message says so.
- **When the push server isn't deployed yet** (`PUSH_WORKER_URL` empty): the picker still works and picks are saved locally. Tapping "Turn on alerts" shows "Push server deploying soon…" instead of crashing.

## 2. Architecture

```
GitHub Actions restocks.yml (every ~15 min)
  check-restocks → notify-discord → notify-push.mjs
                                       │ POST <PUSH_NOTIFY_URL>/notify  (Bearer PUSH_NOTIFY_SECRET)
                                       ▼
                        Cloudflare Worker (push-worker/) + KV "SUBS"
                                       │ VAPID + aes128gcm Web Push
                                       ▼
                    Browser push services (Apple / FCM / Mozilla / Windows)
                                       ▼
                         sw.js shows the notification; tap → opens URL

Browser on machinedpens.github.io/stock-watch/:
  manifest.json, sw.js, icons/, push-ui.js  ──► Worker: /vapid-public-key, /subscribe, /unsubscribe, /test, /private/sources
```

### 2a. Static PWA on GitHub Pages

| File | Role |
|---|---|
| `manifest.json` | `name` "Maker Map – Stock Watch", `short_name` "Stock Watch", `start_url` `/stock-watch/`, `scope` `/`, `display` `standalone`, theme/background `#f5ecdc`, icons incl. maskable. |
| `sw.js` (site root) | Service worker that handles **only** `push` (always shows a notification, as iOS requires) and `notificationclick`. A same-origin target navigates/focuses an existing tab; an external product URL opens a new window. **No `fetch` handler and no caching**, so the site's `?v=` cache-busting keeps working. |
| `icons/` | `icon-192.png`, `icon-512.png`, `icon-192-maskable.png`, `apple-touch-icon.png` (180×180). |
| `push-ui.js` | Bell, sheet and subscribe flow. `PUSH_WORKER_URL` is the single top-level constant at the top of the file (`https://stock-watch-push.machinedpens.workers.dev`). Stores `machinedpens-push-prefs` = `{makers, retailers, retailerSources, synced, access}` and `machinedpens-push-access-code` (the key text, after the Worker accepts it). `access` is `{tier, maxMakers, expires}` from the last successful save. Re-syncs its subscription with the Worker at most once a day, and skips that call when no key is saved. A `bad_access_code` response clears the saved key, except while Change key is open. On load, a saved key is posted to `POST /private/sources`. |
| `stock-watch/index.html` | Adds the manifest and apple-touch-icon links, the PWA meta tags, the header bell (`#alerts-toggle`) and `<script src="/push-ui.js?v=20261214a">`. |
| `restocks.css` | Styles for the bell (`.alerts-toggle`) and sheet (`.alerts-*`). |

`restocks.js` already supports the `#<watch_id>` and `#<retailer>/<maker>` deep links that notifications open.

### 2b. Cloudflare Worker + KV (`push-worker/`)

Files: `push-worker/src/index.js`, `tiers.js`, `fast.js`, `private.js`, `wba.mjs`, `wrangler.toml` (name `stock-watch-push`, KV binding `SUBS`, vars `ALLOWED_ORIGINS`, `CHUNK_SIZE` = 30 and `FAST_SOURCE` = `remote`), `package.json` (dependency `@block65/webcrypto-web-push` for VAPID ES256 + RFC 8291 aes128gcm), `README.md`. Worker secrets: `VAPID_PUBLIC`, `VAPID_PRIVATE`, `VAPID_SUBJECT`, `NOTIFY_SECRET`, `ACCESS_CODE`, `ADMIN_SECRET`, `FAST_INGEST_SECRET`, `WEB_BOT_AUTH_PRIVATE_KEY`.

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /vapid-public-key` | none | Returns the public VAPID key for `pushManager.subscribe`. |
| `POST /subscribe` | JSON `accessCode`, matched to a tier key (constant time, no early exit across tiers) | Body `{subscription, makers[], retailers, retailerSources[], accessCode}`. Creates or updates the subscription, its tier and key version, and its indexes. Writes nothing if nothing changed. The key text is not stored. No usable key → `503` `{error:"access_code_not_configured"}`. Corrupt keys record → `503` `{error:"keys_unavailable"}`. Wrong, unknown or expired key → `403` `{error:"bad_access_code"}`. Over the tier's maker limit (unless the same list is already stored) → `403` `{error:"too_many_makers", access}`. After 10 failed attempts from one `CF-Connecting-IP` in an hour → `429` `{error:"too_many_attempts"}` (KV key `fail:<hash>`, TTL through the rest of that hour). Success includes `access`: `{tier, maxMakers, expires}`. `retailerSources` do not count toward the maker limit, and slugs the tier cannot see are dropped. |
| `POST /unsubscribe` | none | Body `{endpoint}`. Deletes the record and its index entries (idempotent). Does not require the access key. |
| `POST /test` | none | Body `{endpoint}`. Sends one test push; 30 s cooldown per subscription; prunes on 404/410. Does not require the access key. |
| `POST /notify` | `Authorization: Bearer <NOTIFY_SECRET>` | Server-to-server, called by GitHub Actions. Body `{batches[], cursor}`. Sends one chunk and returns `{ok, sent, failed, skipped, pruned, remaining, next_cursor, total}`. Skips subscriptions whose tier key was rotated, replaced or has expired. Does not require the access key. |
| `POST /private/sources` | JSON `accessCode` in the body | Browser. `{ok:true, sources:[...]}` for sources the matched tier may see. A missing, wrong, expired, rate-limited or unconfigured key gets `{ok:true, sources:[]}` and does **not** increment the failure counter, because the page calls this on load with the saved key. |
| `POST /fast/ingest` | `Authorization: Bearer <FAST_INGEST_SECRET>` | Public fast-watch probe and feed report from the checker VM. |
| `POST /fast/private/due` | `Authorization: Bearer <FAST_INGEST_SECRET>` | Sources the checker should fetch now. The list lives in KV only. |
| `POST /fast/private/ingest` | `Authorization: Bearer <FAST_INGEST_SECRET>` | One fetch report for a source the due call named. |
| `GET /admin/keys` | `Authorization: Bearer <ADMIN_SECRET>` | Tier key state only: set or not, `active` / `expired` / `unset`, version, source (`env` or `kv`), set time, expiry. Never a key, hash or salt. |
| `POST /admin/keys/rotate` | same | Body `{tier, days?}`. `tier` is `public`, `friend` or `admin`. Returns the new key once. That return is the only time a tier key leaves the Worker. |
| `POST /admin/keys/set` | same | Body `{tier, key, days?}`. Stores a hash. The response has version and expiry and does not echo the key. |
| `GET /admin/private-sources`, `PUT` or `POST` same path | same | Read or replace the KV source list. The GET body includes the configured URLs. Do not paste it into the repo, chat or a public page. |
| `POST /admin/private-sources/resume` | same | Body `{slug}`. Clears a disabled source so checking can start again. Unknown slug → `404`. |

- **KV layout:**
  - `sub:<id>` → `{id, endpoint, keys{p256dh, auth}, makers[], retailers, retailerSources?, tier, kver, created, updated, last_test}`, where `id` is the first 22 characters of base64url(SHA-256(endpoint)). A record with no `tier` or `kver` is treated as public version 1. The key text is not stored.
  - `idx:<maker>` → JSON array of `[id, r, t]`, where `r` = 1 if that subscriber wants retailer drops and `t` is `p`, `f` or `a`. A missing `t` means public. A restricted source is indexed under its slug the same way. `/notify` reads one index per maker and only loads the `sub:` records it actually sends to.
  - `keys` → the three tier records (hash and salt, or `src:"env"` for the public bootstrap). `cfg` → maker limits, key lifetimes and the public fast-watch switch.
  - `psrc:list` and `psrc:state:<slug>` → the restricted source list and each source's check state. Not in the repo.
  - `fail:<hash>` → `{count, exp}` for wrong access keys from one IP on `POST /subscribe`. These are not subscriptions. The key's TTL is the rest of that hour. `POST /private/sources` does not write these.
- **Matching:** a batch has `source` `"direct"` or `"retailer"` plus `has_direct_shop`.
  - `direct` batches go to every subscriber following that maker.
  - `retailer` batches go to subscribers with `retailers: true`. If the maker has **no** direct shop (`has_direct_shop: false`, e.g. Blackside Customs, Dmitry Streltsov, Hidetoshi Nakayama, Maverick Customs, Sergey Rogovets, Hypercut MFG), everyone following the maker gets them, whatever the toggle says.
  - If a subscriber matches both a direct and a retailer batch for the **same maker** in the same call, the retailer one is dropped.
- **Cursor chunking:** Workers Free allows only **50 outgoing subrequests per invocation**, and each push is one. `/notify` therefore sends at most `CHUNK_SIZE` (30, clamped to 1–40) pushes per call. A 429/5xx is retried once, but retries stop after **45 fetches** in that invocation so a chunk of failures cannot blow the cap. The delivery list is sorted by batch index and id, and `next_cursor` is the position of the last delivery sent. `tools/notify-push.mjs` loops while `remaining > 0`. Because the cursor is a position in a sorted list, pruning dead subscriptions does not shift later deliveries.
- **Pruning:** push-service responses 404/410, or a stored subscription whose keys fail to encrypt, delete `sub:<id>` and its index entries. 429/5xx/network errors are retried once and then counted as failed.
- **CORS and validation:**
  - Browser endpoints (`/vapid-public-key`, `/subscribe`, `/unsubscribe`, `/test`, `/private/sources`) only allow the origin `https://machinedpens.github.io` (a POST with a different Origin gets 403).
  - Push endpoints must be `https` on Google, Apple, Mozilla or Windows push hosts, which prevents SSRF.
  - Maker slugs must match `^[a-z0-9-]{1,60}$`, at most 70 per subscription. Bodies are size-limited.
  - `/notify` compares the secret in constant time.

### 2c. GitHub Actions hook

- `tools/notify-push.mjs` runs in `.github/workflows/restocks.yml` in a **"Push alerts"** step placed right after "Discord alerts". The step has `continue-on-error: true`, so a push failure can never break the restock check or commit.
- **Quiet without secrets:** if `PUSH_NOTIFY_URL` or `PUSH_NOTIFY_SECRET` is missing, it logs "Push alerts inactive" and exits 0 without touching any file.
- **URL:** `PUSH_NOTIFY_URL` is the Worker **base** URL. The script appends `/notify`. A value that already ends in `/notify` is accepted and not doubled.
- **Baseline:** the first live run with no `data/push-state.json` marks all existing `new`/`restock` events as announced, writes `{announced:[ids]}` (keeping the **newest** 500 by `detected_at`) and sends nothing. It logs `Baseline: marked N existing events as announced; nothing sent.` The workflow's existing commit step commits `data/push-state.json` along with the restock data.
- **Silent skips are saved.** Unmapped brands and events older than 2 hours are marked announced even when that run has nothing to send, so they are not reconsidered every 15 minutes. A dry run still writes nothing.
- **One bad event cannot fail the post.** A maker slug that is not `^[a-z0-9-]{1,60}$` is treated as unmapped. A batch with no product name still gets a non-empty body. A product URL that is not a root-relative path or `https://` opens `/stock-watch/#landed` instead.
- **Dry run:** `PUSH_DRY_RUN=1 node tools/notify-push.mjs` (or `--dry`) prints the batches it would send and writes nothing. `PUSH_NOW` (ISO time) and `PUSH_MAX_AGE_MIN` (default 120) are test overrides.
- **Grouping rules:**
  - Only `type` `new` or `restock`; **never** `sold_out`.
  - The maker is `maker_slug || maker`. Direct events set `maker_slug`. Retailer events have `maker_slug: null` and put the Maker Map slug in `maker`, or leave it empty if the brand isn't on the map.
  - Unmapped brands (maker empty) and events older than 2 hours are marked announced silently.
  - **One notification per maker per source** (direct / retailer) per run, so a burst like 29 Magnus pens becomes one alert.
  - Titles look like "Billetspin: 3 new pens in stock", "…: back in stock" or "… at DLT Trading".
  - Tap target: a single item opens its `product_url`. Several from a direct shop open `/stock-watch/#<watch_id>`. Several from one retailer open `/stock-watch/#<retailer>/<maker>`. Mixed shops open `/stock-watch/#landed`.
  - `tag` = `maker-<slug>`, so a newer alert from the same maker replaces the older one.
- **Failure handling:** event ids are marked announced only after the Worker fully succeeds. After a failure they stay pending and are retried on the next 15-minute run, until they pass the 2-hour age limit.

### 2d. Tiers, admin keys, and restricted sources

Default maker limits are public 5, friend 10, admin 70. `POST /admin/config` can set each `maxMakers` from 1 to 70 and each `keyTtlDays` from 0 to 365 (`0` means the next key never expires). Changing `keyTtlDays` does not change a key that already exists. Setting or rotating a key starts its expiry clock again.

`ADMIN_SECRET` must be at least 32 characters and must differ from `NOTIFY_SECRET`. A missing or short secret is `503` `{error:"not configured"}`. A bad bearer is `401` `{error:"unauthorized"}`. There is no failure counter on the admin routes. `node tools/push-admin.mjs` calls these routes. It reads `PUSH_ADMIN_URL` and `PUSH_ADMIN_SECRET` from the environment only, and it never takes a key as an argument. `key-rotate <tier> [days]` prints the new key once. `key-set <tier> [days]` reads the key from a prompt or from `NEW_TIER_KEY` and does not print it.

The public tier starts as `src:"env"`: the Worker compares input with the current `ACCESS_CODE` value, and that comparison does not change the stored version. Rotating `ACCESS_CODE` in Cloudflare therefore does **not** stop alerts to people who already subscribed. To revoke a tier, `POST /admin/keys/rotate` or `POST /admin/keys/set` for that tier. The old key then fails `POST /subscribe`, those subscriptions are skipped at send time, and they stay in KV until the person saves the new key or unsubscribes. Send paths read `keys` once per invocation.

Friend and admin also receive the fast checks for watches listed in config (Autmog is the built-in watch). Public subscribers stay on the GitHub Actions run. `wrangler.toml` sets `FAST_SOURCE` to `remote`, so the Worker cron does not fetch those sites itself. The VM in `tools/fast-checker/` does, and reports to `POST /fast/ingest`.

Restricted retailer sources are a separate list in KV (`psrc:list`), at most 20. The Worker cron never fetches them. Each entry has a slug, a display name, https page and feed URLs, a format id the Worker already accepts (`FORMATS` in `push-worker/src/private.js`), a non-empty list of tiers, an interval of at least 120 seconds, and an enabled flag. A missing interval is stored as 300 seconds. A smaller number is raised to 120. The checker asks `POST /fast/private/due` about once a minute and fetches only what that call returns, then applies its own per-source poll clock so an unchanged report that skipped a KV write cannot retrigger the same source on the next minute. The Worker re-reads `robots.txt` at most once every 24 hours and disables the source if the feed path is disallowed. A refusal (401, 403, 429, a `cf-mitigated` header, or a 200 that is not an item list) pauses the source. The pause is the larger of `Retry-After` and a backoff that starts at 15 minutes and doubles, capped at 6 hours. After 3 refusals the source stays disabled until `POST /admin/private-sources/resume`. Other HTTP errors are recorded and do not count as refusals. The first successful item list is a baseline and sends no alert. Later transitions into stock alert subscribers who follow that source, whose tier is listed on it, and whose key version is still live. Sold-out transitions are kept for the Just sold out list (3 days) and are not pushed. The fast path does not prune dead subscriptions. Do not put source names, URLs or platforms in this repo.

## 3. Current status

The behavior in §1, §2 and §2d is what the code on `main` does. The bullets below are the original build log. Sign-up depends on a usable tier key (§2d), not on this log still being unfinished.

- **Commit `d521908`** shipped the PWA, bell, Worker, and Actions hook. A later pass closed the gaps below. The bell and sheet are on `/stock-watch/`.
- **Gaps closed in that pass:**
  - "Turn on alerts" calls `Notification.requestPermission()` before any await. The service worker (`updateViaCache: "none"`) and the VAPID public key are prefetched on load once `PUSH_WORKER_URL` is set, which is what Safari needs in order to show the prompt. A stored subscription whose application server key does not match is replaced.
  - "Turn off alerts" waits for the Worker's `/unsubscribe` before dropping the browser subscription. A failed server call still turns alerts off on the device.
  - `/notify` caps push fetches at 45 per invocation, including retries.
  - `tools/notify-push.mjs` persists silent skips, accepts a `PUSH_NOTIFY_URL` with or without `/notify`, keeps the newest 500 ids, and will not send an empty body or a non-https product URL. `push-worker/README.md` now matches that.
- **Regression check:** from the repo root, after `cd push-worker && npm install`, run `node --test tools/test-push.mjs`. That covers Worker CORS, validation, no-op re-subscribe, `/notify` auth, cursor chunking, direct/retailer/`has_direct_shop` matching, same-maker de-duplication, 410 pruning, unsubscribe, the test cooldown, the 45-fetch cap, and the Actions script (inactive without secrets, dry-run baseline, live baseline, grouping, chunked loop, retry after a failed POST, stale-only save). This pass also re-opened the sheet in headless Chrome at 390px and 1280px: 62 makers, search, favourites pre-check, the 5-favourite cap, the retailer toggle, the iOS Home Screen guide, the blocked-permission message, and the "Push server deploying soon" save. `wrangler deploy --dry-run` still bundles. A real device push is still not possible from here.
- **What was verified at build time (original `d521908` pass):**
  - `node --check` on `sw.js`, `push-ui.js`, `tools/notify-push.mjs` and `push-worker/src/index.js`.
  - `wrangler deploy --dry-run` bundles the Worker.
  - Worker logic test with a mock KV and a mock push service (18 checks): CORS, endpoint/slug validation, no-op re-subscribe, `/notify` auth, cursor chunking, direct/retailer/`has_direct_shop` matching, same-maker de-duplication, 410 pruning and unsubscribe.
  - `notify-push.mjs` in a temp copy of the repo: inactive without secrets; dry-run baseline; live baseline writes state and sends nothing; sold-out, unmapped and stale events skipped; one batch per maker per source; chunked loop against a mock Worker; rerun sends nothing; a failed POST leaves events retryable.
  - Headless Chrome at 390px and 1280px, locally and against the live site (83 checks): all PWA assets load with 200; the bell renders cleanly in the header; the sheet lists all 62 makers and is searchable; favourites pre-check; retailer toggle on by default; "Push server deploying soon" with no crash; iOS guide; blocked-permission message; full subscribe/save/test/turn-off flow with a mocked Worker; 0 JS console errors.
  - Live HTTP 200 on `/stock-watch/`, `/manifest.json`, `/sw.js` and `/icons/*`.
- **What was NOT verified:**
  - **A real push reaching a real device** (iPhone Home Screen app, Android, desktop). Headless Chrome can't receive push.
  - A real Cloudflare deploy, KV behaviour in production, and real Apple/FCM/Mozilla push-service responses.
  - The first live Actions baseline run with the secrets set.

## 4. Go-live checklist

Teja needs a free Cloudflare account. **`wrangler login` opens a browser, so Teja must do that step himself.** Never print, commit or paste secret values into chat logs, docs or code.

1. `cd push-worker && npm install`
2. `npx wrangler login` (Teja, in a browser)
3. Done. KV namespace `SUBS` id `c9d7eb7c148346cf9459cb19c375c86e` is in `push-worker/wrangler.toml`. The id is not a secret.
4. `npx web-push generate-vapid-keys --json` → `publicKey` and `privateKey`. Keep them out of the repo.
5. Set the Worker secrets (each prompts for the value):
   ```
   npx wrangler secret put VAPID_PUBLIC     # publicKey
   npx wrangler secret put VAPID_PRIVATE    # privateKey
   npx wrangler secret put VAPID_SUBJECT    # mailto:<contact email>
   npx wrangler secret put NOTIFY_SECRET    # long random string, e.g. openssl rand -base64 32
   npx wrangler secret put ACCESS_CODE      # bootstraps the public tier key
   npx wrangler secret put ADMIN_SECRET     # 32+ characters, different from NOTIFY_SECRET
   npx wrangler secret put FAST_INGEST_SECRET
   ```
   `ACCESS_CODE` bootstraps the public tier. Friend and admin stay unset until `key-rotate` or `key-set` (§2d). While the public record is still `src:"env"`, running `npx wrangler secret put ACCESS_CODE` again changes what a new public sign-up must type. It does not delete KV subscriptions, it does not stop `/notify`, and it does not revoke people who already subscribed. A deploy is not required for a new secret to take effect.
6. Done. Worker URL: `https://stock-watch-push.machinedpens.workers.dev`.
   - Check: `curl https://stock-watch-push.machinedpens.workers.dev/vapid-public-key` returns a key.
   - Check: `curl -X POST https://stock-watch-push.machinedpens.workers.dev/notify` without the secret returns 401.
7. **Still required.** In GitHub, go to the repo's **Settings → Secrets and variables → Actions** and add:
   - `PUSH_NOTIFY_URL` = `https://stock-watch-push.machinedpens.workers.dev` (the **base** URL, no `/notify`). The script appends `/notify` itself. A value that already ends in `/notify` also works.
   - `PUSH_NOTIFY_SECRET` = the same value as the Worker's `NOTIFY_SECRET`. Do not commit this value.
8. Done. `PUSH_WORKER_URL` is set. `stock-watch/index.html` loads `push-ui.js?v=20261215m`.
9. **iPhone test:** on Teja's iPhone, open `/stock-watch/` in Safari → Share → Add to Home Screen → open from the Home Screen → tap 🔔 → pick a maker → **Turn on alerts** (allow) → **Send test alert**. Repeat on desktop Chrome/Android if possible. Try a retailer toggle change and **Turn off alerts** too.
10. **First Actions run** after the secrets exist: the "Push alerts" step only creates the baseline (`data/push-state.json`) and sends nothing. Its log says `Baseline: marked N existing events as announced; nothing sent.` Alerts start with the **next** run that finds new `new`/`restock` events. Watch that run's log for `Push: N batches, sent …`.

> ⚠️ **Never rotate the VAPID keys.** Every existing subscription is tied to the public key, so rotating them silently breaks all subscribers and forces everyone to re-subscribe. Rotating the `ACCESS_CODE` secret, while the public record is still `src:"env"`, changes what a new public sign-up must type and does **not** stop alerts to people who already subscribed. To revoke a tier, rotate or set that tier's key (`POST /admin/keys/rotate` or `POST /admin/keys/set`). The site then asks for the current key the next time a save is rejected with `bad_access_code`. While Change key is open, a refused key does not clear the one already saved.

## 5. Free-tier limits

| Resource (free) | Limit |
|---|---|
| Worker requests | 100,000 / day |
| KV reads | 100,000 / day |
| KV writes | **1,000 / day** |
| KV storage | 1 GB |
| Subrequests per invocation | 50 (handled by chunking, §2b) |

- **The write limit is the real constraint.** One subscribe or change costs about **1 write + 1 index write per maker followed**. Following 10 makers is about 11 writes, so roughly **90 such sign-ups or changes per day**. An unchanged re-sync costs nothing. Deletes count against the write budget too.
- KV daily limits **reset at midnight UTC** (7 PM ET).
- If the limit is ever hit, writes fail until the reset. Existing subscriptions keep receiving pushes, but new sign-ups or edits fail.
- **Escape hatches:** move storage to **D1** (much higher free write allowance), or upgrade to **Workers Paid ($5/month)**. Only with Teja's OK.

## 6. Known decisions and limitations

- **Favourites cap:** the homepage map allows at most **5 favourites** (`machinedpens-maker-map-favorites`). The push list can be longer, up to the tier limit, and is stored in `machinedpens-push-prefs`. When saving, the UI keeps existing favourites that are still ticked, then adds newly ticked makers in tick order, up to 5. The favourite cap and the tier maker limit are separate.
- **Failed access-key attempts are limited.** `POST /subscribe` allows 10 wrong keys per `CF-Connecting-IP` per hour, then returns 429. Each wrong key is one KV write (`fail:<hash>`, TTL of the rest of that hour). A correct subscribe does not write a failure key. `POST /private/sources` never writes one: a bad key gets an empty source list. A general rate limit on successful subscribes, and a per-subscriber hourly push limit, are still not implemented, because those counters would burn the 1,000 KV writes/day on normal use. Validation, body-size limits, the origin check, and this failure cap are the abuse controls.
- **Restricted sources stay out of the repo and out of the public how-to.** They are configured with `PUT /admin/private-sources`, checked politely by the fast checker, and shown only to a browser that posts a key whose tier the source lists. The public page at `/stock-watch/how-to/` does not mention them, does not mention friend keys, and does not mention the fast checks.
- **`/test` cooldown:** one test alert per subscription per 30 seconds; more returns 429.
- **Latency:** the public run is the restock check, nominally every 15 minutes and often 30–45 minutes apart. Friend and admin also get the fast checker, about once a minute, for watches that are turned on. Restricted sources use the interval configured for that source, which is at least 2 minutes.
- **No offline mode:** `sw.js` intentionally caches nothing.
- **No accounts:** the push endpoint is the credential. Clearing site data or reinstalling the Home Screen app means subscribing again.
- **Discord alerts** (`tools/notify-discord.mjs`) stay **off** until Teja provides a Discord webhook. They are independent of push.

## 7. Rules for working in this repo alongside another AI

1. **Always `git pull --rebase` before editing and again right before pushing.** GitHub Actions commits restock data every ~15 minutes, and another agent pushes too. Resolve conflicts carefully and never overwrite data files with stale copies.
2. **Bump the `?v=` cache-buster** on any changed CSS/JS reference in the HTML (e.g. `push-ui.js?v=…`, `restocks.css?v=…`), or browsers will keep serving the old file.
3. **Don't run `tools/smoke-test.mjs`.**
4. **Never commit secrets**, `.aider*` files, `node_modules/`, `.wrangler/` or `.dev.vars`. They are gitignored; check `git status` before committing.
5. **Discord alerts stay off** until a webhook is given.
6. **Keep changes minimal and $0-cost.** If coding through an assistant, prefer free models; don't spend paid credits without Teja's OK.
7. **Spec first:** for any new feature or UI change, write a short spec and **get Teja's OK before building**.
8. Commit as **Teja Tummalapalli <teja.tummalapalli@gmail.com>**.
