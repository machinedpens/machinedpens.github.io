# Stock Watch push notifications: handover and plan

This doc hands off the **per-maker Web Push** work for [Stock Watch](https://machinedpens.github.io/stock-watch/) to another coding agent. It covers the goal, how the system is built, where it stands today, the exact go-live steps, free-tier limits, known decisions, and the rules for working in this repo alongside another AI.

**Status in one line:** the Worker is deployed at `https://stock-watch-push.machinedpens.workers.dev`, and `PUSH_WORKER_URL` in `push-ui.js` points there. New sign-ups and maker-list updates require the shared `ACCESS_CODE` secret (`npx wrangler secret put ACCESS_CODE`). Until that secret is set, `POST /subscribe` fails closed and nobody new can sign up. Subscriptions already stored in KV keep receiving alerts either way. GitHub Actions still cannot send alerts until the secrets `PUSH_NOTIFY_URL` (that same base URL, no `/notify`) and `PUSH_NOTIFY_SECRET` (the Worker's `NOTIFY_SECRET`) are set. Real push delivery to a real device has **not** been tested.

This doc contains no secret values. Never put any in the repo.

---

## 1. Goal and UX

- **Goal:** a visitor with the shared access code can pick their favourite makers and get a push notification when a new pen from one of those makers drops or restocks. That includes pens from the maker's own shop and retailer drops of that maker. There are no accounts, no email and no per-person login. The access code is one shared password, and running costs must stay at **$0/month**.
- **Where:** `/stock-watch/`. A **🔔 bell button** sits in the page header, next to the theme picker. It is deliberately **not** in the sticky mobile toolbar, which is already about 151px tall.
- **iOS:** Web Push on iPhone/iPad only works for a site **added to the Home Screen** and opened from there (iOS 16.4 or later). In iOS Safari *outside* the Home Screen app, the bell opens a 2-step guide: "Tap the Share button in Safari, then Add to Home Screen" → "Open Stock Watch from your Home Screen and tap the bell to turn on alerts."
- **Inside the Home Screen app, and on Android/desktop:**
  - Searchable checklist of all 62 Maker Map makers. It is pre-checked from the site's existing favourites (`localStorage["machinedpens-maker-map-favorites"]`). Makers that are only sold through retailers carry a "via retailers" hint.
  - "Notify me on retailer drops too" checkbox, **on by default**.
  - An **Access code** password field, with the note "Alerts are for subscribers — enter the access code." It sits above **Turn on alerts**. After a successful sign-up the code is saved in `localStorage` (`machinedpens-push-access-code`) so later maker changes are not asked again. A wrong code shows "That access code isn't right" and drops the browser push subscription that the server refused. If the server later rejects a saved code (the secret was rotated), the site forgets it and shows the field again. The existing browser subscription is kept in that case, because the Worker still has the old maker list.
  - **"Turn on alerts"** button. It asks for notification permission from the tap itself, which browsers require. The access code is read before that prompt.
  - Once subscribed: **Save**, **Send test alert** and **Turn off alerts**. Saving also syncs the picks back to the favourites list (see §6 for the 5-favourite cap). Save sends the stored access code.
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
  manifest.json, sw.js, icons/, push-ui.js  ──► Worker: /vapid-public-key, /subscribe, /unsubscribe, /test
```

### 2a. Static PWA on GitHub Pages

| File | Role |
|---|---|
| `manifest.json` | `name` "Maker Map – Stock Watch", `short_name` "Stock Watch", `start_url` `/stock-watch/`, `scope` `/`, `display` `standalone`, theme/background `#f5ecdc`, icons incl. maskable. |
| `sw.js` (site root) | Service worker that handles **only** `push` (always shows a notification, as iOS requires) and `notificationclick`. A same-origin target navigates/focuses an existing tab; an external product URL opens a new window. **No `fetch` handler and no caching**, so the site's `?v=` cache-busting keeps working. |
| `icons/` | `icon-192.png`, `icon-512.png`, `icon-192-maskable.png`, `apple-touch-icon.png` (180×180). |
| `push-ui.js` | Bell, sheet and subscribe flow. `PUSH_WORKER_URL` is the single top-level constant at the top of the file (`https://stock-watch-push.machinedpens.workers.dev`). Stores `machinedpens-push-prefs` = `{makers, retailers, synced}` and `machinedpens-push-access-code` (the shared code, after the Worker accepts it). Re-syncs its subscription with the Worker at most once a day, and skips that call when no code is saved. A `bad_access_code` response clears the saved code. |
| `stock-watch/index.html` | Adds the manifest and apple-touch-icon links, the PWA meta tags, the header bell (`#alerts-toggle`) and `<script src="/push-ui.js?v=20261214a">`. |
| `restocks.css` | Styles for the bell (`.alerts-toggle`) and sheet (`.alerts-*`). |

`restocks.js` already supports the `#<watch_id>` and `#<retailer>/<maker>` deep links that notifications open.

### 2b. Cloudflare Worker + KV (`push-worker/`)

Files: `push-worker/src/index.js`, `wrangler.toml` (name `stock-watch-push`, KV binding `SUBS`, vars `ALLOWED_ORIGINS` and `CHUNK_SIZE` = 30), `package.json` (dependency `@block65/webcrypto-web-push` for VAPID ES256 + RFC 8291 aes128gcm), `README.md`. Worker secrets: `VAPID_PUBLIC`, `VAPID_PRIVATE`, `VAPID_SUBJECT`, `NOTIFY_SECRET`, `ACCESS_CODE`.

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /vapid-public-key` | none | Returns the public VAPID key for `pushManager.subscribe`. |
| `POST /subscribe` | JSON `accessCode`, compared in constant time with the `ACCESS_CODE` secret | Body `{subscription, makers[], retailers, accessCode}`. Creates or updates the subscription and its maker indexes. Writes nothing if nothing changed. The access code is not stored on the record. Missing or empty `ACCESS_CODE` → `503` `{error:"access_code_not_configured"}`. Wrong code → `403` `{error:"bad_access_code"}`. After 10 failed attempts from one `CF-Connecting-IP` in an hour → `429` `{error:"too_many_attempts"}` (KV key `fail:<hash>`, TTL through the rest of that hour). |
| `POST /unsubscribe` | none | Body `{endpoint}`. Deletes the record and its index entries (idempotent). Does not require the access code. |
| `POST /test` | none | Body `{endpoint}`. Sends one test push; 30 s cooldown per subscription; prunes on 404/410. Does not require the access code. |
| `POST /notify` | `Authorization: Bearer <NOTIFY_SECRET>` | Server-to-server, called by GitHub Actions. Body `{batches[], cursor}`. Sends one chunk and returns `{ok, sent, failed, pruned, remaining, next_cursor, total}`. Does not require the access code, so rotating `ACCESS_CODE` does not stop alerts to people who already subscribed. |

- **KV layout:**
  - `sub:<id>` → `{id, endpoint, keys{p256dh, auth}, makers[], retailers, created, updated, last_test}`, where `id` is the first 22 characters of base64url(SHA-256(endpoint)).
  - `idx:<maker>` → JSON array of `[id, r]`, where `r` = 1 if that subscriber wants retailer drops. `/notify` reads one index per maker and only loads the `sub:` records it actually sends to.
  - `fail:<hash>` → `{count, exp}` for wrong access codes from one IP. These are not subscriptions. The key's TTL is the rest of that hour. Rotating `ACCESS_CODE` does not touch `sub:` or `idx:` records.
- **Matching:** a batch has `source` `"direct"` or `"retailer"` plus `has_direct_shop`.
  - `direct` batches go to every subscriber following that maker.
  - `retailer` batches go to subscribers with `retailers: true`. If the maker has **no** direct shop (`has_direct_shop: false`, e.g. Blackside Customs, Dmitry Streltsov, Hidetoshi Nakayama, Maverick Customs, Sergey Rogovets, Hypercut MFG), everyone following the maker gets them, whatever the toggle says.
  - If a subscriber matches both a direct and a retailer batch for the **same maker** in the same call, the retailer one is dropped.
- **Cursor chunking:** Workers Free allows only **50 outgoing subrequests per invocation**, and each push is one. `/notify` therefore sends at most `CHUNK_SIZE` (30, clamped to 1–40) pushes per call. A 429/5xx is retried once, but retries stop after **45 fetches** in that invocation so a chunk of failures cannot blow the cap. The delivery list is sorted by batch index and id, and `next_cursor` is the position of the last delivery sent. `tools/notify-push.mjs` loops while `remaining > 0`. Because the cursor is a position in a sorted list, pruning dead subscriptions does not shift later deliveries.
- **Pruning:** push-service responses 404/410, or a stored subscription whose keys fail to encrypt, delete `sub:<id>` and its index entries. 429/5xx/network errors are retried once and then counted as failed.
- **CORS and validation:**
  - Browser endpoints only allow the origin `https://machinedpens.github.io` (a POST with a different Origin gets 403).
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

## 3. Current status

- **Commit `d521908`** shipped the PWA, bell, Worker, and Actions hook. A later pass closed the gaps below. The bell and sheet are on `/stock-watch/`, but nobody can subscribe until §4 is done.
- **Gaps closed in code (still no live Worker):**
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
   npx wrangler secret put ACCESS_CODE      # shared password for POST /subscribe
   ```
   `ACCESS_CODE` has to be set or every sign-up is rejected. To rotate it later, run `npx wrangler secret put ACCESS_CODE` again. That does not delete KV subscriptions and does not stop `/notify`. Subscribers are asked for the new code the next time they change their makers. A deploy is not required for the new secret to take effect.
6. Done. Worker URL: `https://stock-watch-push.machinedpens.workers.dev`.
   - Check: `curl https://stock-watch-push.machinedpens.workers.dev/vapid-public-key` returns a key.
   - Check: `curl -X POST https://stock-watch-push.machinedpens.workers.dev/notify` without the secret returns 401.
7. **Still required.** In GitHub, go to the repo's **Settings → Secrets and variables → Actions** and add:
   - `PUSH_NOTIFY_URL` = `https://stock-watch-push.machinedpens.workers.dev` (the **base** URL, no `/notify`). The script appends `/notify` itself. A value that already ends in `/notify` also works.
   - `PUSH_NOTIFY_SECRET` = the same value as the Worker's `NOTIFY_SECRET`. Do not commit this value.
8. Done. `PUSH_WORKER_URL` is set, and the script tag is `push-ui.js?v=20261214a`.
9. **iPhone test:** on Teja's iPhone, open `/stock-watch/` in Safari → Share → Add to Home Screen → open from the Home Screen → tap 🔔 → pick a maker → **Turn on alerts** (allow) → **Send test alert**. Repeat on desktop Chrome/Android if possible. Try a retailer toggle change and **Turn off alerts** too.
10. **First Actions run** after the secrets exist: the "Push alerts" step only creates the baseline (`data/push-state.json`) and sends nothing. Its log says `Baseline: marked N existing events as announced; nothing sent.` Alerts start with the **next** run that finds new `new`/`restock` events. Watch that run's log for `Push: N batches, sent …`.

> ⚠️ **Never rotate the VAPID keys.** Every existing subscription is tied to the public key, so rotating them silently breaks all subscribers and forces everyone to re-subscribe. Rotating `ACCESS_CODE` is safe: existing subscribers keep receiving alerts, and the site asks for the new code the next time a saved code is rejected.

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

- **Favourites cap:** the homepage map allows at most **5 favourites** (`machinedpens-maker-map-favorites`). The push list can be longer and is stored in `machinedpens-push-prefs`. When saving, the UI keeps existing favourites that are still ticked, then adds newly ticked makers in tick order, up to 5.
- **Failed access-code attempts are limited.** `POST /subscribe` allows 10 wrong codes per `CF-Connecting-IP` per hour, then returns 429. Each wrong code is one KV write (`fail:<hash>`, TTL of the rest of that hour). A correct subscribe does not write a failure key. A general rate limit on successful subscribes, and a per-subscriber hourly push limit, are still not implemented, because those counters would burn the 1,000 KV writes/day on normal use. Validation, body-size limits, the origin check, and this failure cap are the abuse controls.
- **`/test` cooldown:** one test alert per subscription per 30 seconds; more returns 429.
- **Latency:** "instant" means within the ~15-minute restock check interval.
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
