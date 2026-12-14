# Spec: Tiered access with shared tier keys, fast alerts, and Web Bot Auth for Stock Watch push

Repo: `machinedpens/machinedpens.github.io`. Base commit: `main` @ `fa89905`. Suggested branch: `push-tiers`.

Everything below is decided except the two assumptions in §14. Implement with those assumptions and do not wait.

This revision replaces per-person invite codes with **one shared key per tier**. The old per-person machinery is removed: `/admin/codes`, revoke, purge, labels, `code:<id>` records, the `rev` list and code ids. It also adds Web Bot Auth signing (Part D).

---

## 0. Ground rules for the implementer

1. **Secrets and keys.**
   - Never write a secret or an access key into any file, test, commit message, log line or doc.
   - Refer to secrets by name: `ACCESS_CODE`, `ADMIN_SECRET`, `NOTIFY_SECRET`, `WEB_BOT_AUTH_PRIVATE_KEY`.
   - Tests use obvious dummy strings. The user's real shared code must not appear anywhere.
   - Plain tier keys are never stored in KV and never logged. Only salted hashes are stored.
2. **No deploys.** You do not deploy the Worker, set secrets, generate real keys or register anything. Those are operator steps (§13).
3. **Languages.**
   - `push-ui.js` is plain ES5: `var`, `function`, no arrow functions, no `let`/`const`, no template literals, no modules.
   - `push-worker/src/*.js` and `push-worker/src/*.mjs` are ES modules.
   - `tools/*.mjs` are Node 20+ with no dependencies.
4. **Aider discipline.** Work one step at a time. Touch only the files listed for that step. Read each file before editing. Use small diffs.
5. **Current state of main (already merged, do not redo).**
   - The Stock Watch fixes PR (#6) and the retailers PR (#7) are on `main`.
   - `stock-watch/index.html` currently loads `push-ui.js?v=20261214b` (Step 9 bumps it to `20261215a`).
   - The issue-7 fix is on `main`: the access-code error stays visible next to the field after a re-render. **Preserve it.**
   - Before UI steps, read how `push-ui.js` does it. Reuse that mechanism, or if none exists, use `rerenderPicker` from Step 8.
   - Every status message this spec adds must be set **after** any `decideAndRender` call, never before.
6. **Tests.** Run `cd push-worker && npm install` once. Then from the repo root run:
   `node --test tools/test-push.mjs tools/test-tiers.mjs tools/test-fast.mjs tools/test-wba.mjs`
   (list only the files that exist so far). The 14 existing tests in `tools/test-push.mjs` must keep passing with unchanged bodies.
7. **Never touch** `restocks.js`, `restocks.css`, `sw.js`, or the `/unsubscribe`, `/test` and `/vapid-public-key` contracts. Exceptions, each limited to what its step says:
   - `tools/check-restocks.mjs` (Step 20 only: import and use the signing helper, and nothing else).
   - `.github/workflows/restocks.yml` (Step 21 only: one `env` entry on the checker step).
   - `tools/notify-push.mjs` (Step 14 only).
   - The `/notify` contract changes only as Step 14 says.
8. **KV Free budget** (the Free plan; treat deletes like writes when budgeting):

   | Resource | Limit |
   |---|---|
   | KV writes | 1,000/day, and 1 write/sec to the same key |
   | KV reads | 100,000/day |
   | KV list operations | 1,000/day |
   | Worker requests | 100,000/day |
   | CPU per invocation | 10 ms |
   | Subrequests per invocation | 50 (treat every `fetch` and every KV operation as one) |
   | Cron triggers per account | 5 (this spec uses 1) |

   Each step states its KV cost. Do not add KV writes beyond those stated. Existing consumers of the same 1,000 writes/day are `/subscribe`, the `/notify` pruning, and the per-IP `fail:` counters.
9. **Subrequest caution.** The existing `/notify` already does one KV read per recipient plus one fetch per push, near the 50 limit at `CHUNK_SIZE` 30. Do not add per-recipient KV operations to any send path. Operator tip: on Free, set the `CHUNK_SIZE` var to 15 or lower.

---

## 1. Design summary

### 1.1 Tiers and shared keys

There are no restricted makers and no hidden lists. Every tier can follow every maker. Tiers differ in two things only: the **maker limit** and the **check frequency**.

| Tier | Key | Max makers | Check frequency |
|---|---|---|---|
| `public` | One shared key. Initially the existing `ACCESS_CODE` secret, given to Substack subscribers. | 5 | Normal GitHub Actions run (nominally every 15 min, often 30–45 min apart) |
| `friend` | One shared key, unset until the admin sets or rotates it | 10 | Normal run, plus the **fast path** (about 1 min) for fast makers (Autmog to start) |
| `admin` | One shared key, unset until the admin sets or rotates it | 70 (the existing hard cap `MAX_MAKERS`) | Same as friend |

- Each tier key has an **expiry**. The default is 30 days per tier, configurable per tier. 0 means never expires.
- The admin sets a tier's key to a chosen value, or rotates it to a generated one. There is no per-person key and no per-person revoke. **Rotating or expiring a key is the revoke.**
- Setting or rotating restarts that tier's expiry clock: `expires = now + days*86400`, or 0 when the days value is 0.
- No separate "extend" operation exists. To extend a tier you rotate or set its key, which also bumps its version, so everyone re-enters the key. This is intended.
- Rotating or setting one tier never touches the other tiers' records.

Retailer drops are a plain per-subscription option exactly as today. They are not tier-limited.

### 1.2 Config in KV (`cfg`)

One KV key, `cfg`, in the `SUBS` namespace. It is editable at runtime through `/admin/config`. If the key is missing, corrupt or invalid, built-in defaults apply.

```json
{
  "v": 2,
  "tiers": {
    "public": { "maxMakers": 5 },
    "friend": { "maxMakers": 10 },
    "admin":  { "maxMakers": 70 }
  },
  "keyTtlDays": { "public": 30, "friend": 30, "admin": 30 },
  "fast": { "enabled": false, "watches": ["autmog"] }
}
```

- `keyTtlDays`: integer 0 to 365 per tier (0 means never expires). It is applied when a key is created, rotated or set. Changing it never alters an existing key's expiry.
- `fast.enabled` ships as **false**. The owner turns it on after reading §1.8 (operator steps).
- `fast.watches`: ids of fast watches to poll, at most 3. Definitions live in code (`FAST_REGISTRY` in `fast.js`), never in KV, so an admin API call can never make the Worker fetch an arbitrary URL.

### 1.3 Tier key store (`keys`)

One KV key, `keys`, holds the record for all three tiers. It is read **once per request or invocation** that needs it.

```json
{
  "v": 1,
  "tiers": {
    "public": { "src": "env", "version": 1, "setAt": 1735689600, "expires": 1738281600 },
    "friend": { "src": "kv", "hash": "<b64url>", "salt": "<b64url>", "version": 3, "setAt": 1735689600, "expires": 1738281600 },
    "admin":  null
  }
}
```

- `null` means the tier has no key (unset). Friends and admins cannot subscribe until their key is set.
- `version` is an integer. It increments by 1 on every rotate or set of that tier, starting from 1 for the first key.
- `expires` is a unix time in seconds. 0 means never.
- `src: "kv"` means the key is stored as `hash` + `salt`. `src: "env"` is only ever the public tier before its first rotate or set. It means "the key is whatever `ACCESS_CODE` currently holds", and no hash is stored.
- **No plain key is ever stored, returned (except once by `rotate`), or logged.**

**Bootstrap of the public key from `ACCESS_CODE`** (nothing secret is written):
- `ensureKeys(env, config, now)` reads `keys`. If the value is missing (`null`, not merely corrupt), it creates and writes:
  - `public: {src:"env", version:1, setAt:now, expires: ttl===0 ? 0 : now + ttl*86400}`, where `ttl = config.keyTtlDays.public`;
  - `friend: null` and `admin: null`.
- It runs from `/subscribe` and from every `/admin/keys*` endpoint (including GET). It never runs from send paths.
- This is a one-time write (1 KV write ever).
- A rare race (a stale edge still sees "missing" within about 60 s of the first write) could overwrite `setAt` with a slightly later time. Accept this. No other effect is possible, because versions are still 1.
- The 30-day public clock therefore starts at the first `/subscribe` or first `GET /admin/keys` after deploy. The operator runs `keys` right after deploying (§13), so the start time is deterministic.

**What happens if `ACCESS_CODE` is rotated in Cloudflare afterwards:**
- While the public record is `src:"env"`, the Worker compares input to the *current* `ACCESS_CODE` value. New saves need the new value.
- The public key's version and expiry do **not** change, so old public subscriptions stay live. A Cloudflare rotation is not a revoke.
- To revoke the public tier, use `key-rotate public` or `key-set public`. This converts the record to `src:"kv"` with version 2. From then on `ACCESS_CODE` is ignored for tier matching.
- `ACCESS_CODE` stays required to be *configured* only while no tier has `src:"kv"` (see `noKeyUsable` in Step 4).

**Existing subscribers (no tier fields).**
- A `sub:` record without `tier` or `kver` is treated as `tier: "public"`, `kver: 1`.
- Public version 1 is the initial `ACCESS_CODE` key. So these subscribers are live while the public record has `version === 1` and `expires` is 0 or in the future.
- Their expiry is therefore the initial public key's expiry (bootstrap time + 30 days by default).
- If the keys record does not exist yet, the clock has not started and legacy subscribers are live (send paths treat a missing `keys` as "everything live").
- If the public key is rotated or set (version 2), or it expires, legacy subscribers stop receiving alerts until they enter the current public key and Save.
- Index entries without a tier marker are treated as public.

### 1.4 Hashing and key rules

- **Hash.** `hash = base64url(SHA-256("tierkey:" + tier + ":" + salt + ":" + canonKey))`. The salt is 16 random bytes, base64url, generated per set or rotate. Compare with `constantTimeEquals`.
- **Why plain salted SHA-256.**
  - Workers Free allows 10 ms CPU, and an iterated KDF such as PBKDF2 with a meaningful iteration count would exceed it.
  - Online guessing is limited by the per-IP limit (10 failures/hour).
  - Offline guessing needs read access to the KV store, which is behind the Cloudflare account.
  - The risk is documented, and the minimum-entropy rules below compensate.
- **Generated keys** (`rotate`): 20 characters from the alphabet `abcdefghijkmnpqrstuvwxyz23456789` (32 characters, no `l o 0 1`), which is 100 bits. Each character is `byte & 31` of `crypto.getRandomValues`. Displayed as `xxxxx-xxxxx-xxxxx-xxxxx`.
- **Chosen keys** (`set`) must match `/^[\x21-\x7e]{12,64}$/` (printable ASCII, no whitespace, 12 to 64 characters) and contain at least 6 distinct characters. Otherwise 400 `invalid key`.
- **Canonical form** `canonKey(s)`:
  - `t = s.trim()`; `lower = t.toLowerCase().replace(/[\s-]/g, "")`.
  - If `lower` matches `/^[a-km-np-z2-9]{20}$/`, return `lower`. Otherwise return `t` (case-sensitive).
  - Generated keys can be typed in any case, with or without hyphens. Chosen keys are exact.
  - The `src:"env"` public key is compared exactly as today: `constantTimeEquals(provided, env.ACCESS_CODE)`.
- **Uniqueness.** A key may not equal another tier's current key (including `ACCESS_CODE` for an `env` public record). Otherwise 409 `key in use`. This keeps tier resolution unambiguous.
- `ADMIN_SECRET` is only for the admin API and is never typed into the website.

### 1.5 Key versions and send-time liveness

Each `sub:` record stores the tier and the key version it was made with: `tier` and `kver`.

`isLive(rec, keys, now)`, a pure function:
1. If `keys` is `null` (record missing or unreadable), return `true`.
2. `tier = rec.tier || "public"`, `ver = rec.kver || 1`, `t = keys.tiers[tier]`.
3. Return `false` if `!t`, or `t.version !== ver`, or `(t.expires > 0 && t.expires <= now)`.
4. Otherwise return `true`.

- Liveness needs **one** read of `keys` per send invocation (`/notify`, `/admin/test-push`, each fast tick). There are no per-recipient reads and no writes.
- A dead subscription is skipped and is **not** deleted. Its browser push subscription is untouched. When the person enters the current key and presses Save, the record is re-written with the new `kver` and becomes live again.
- Revocation by rotation takes up to about 60 s to reach every edge (KV eventual consistency).
- `/unsubscribe` and `/test` do not check tiers or keys.
- Dead-tier records stay in KV until their owner re-keys or unsubscribes, or the push service reports 404/410 (which `/notify` prunes). There is no purge. This is accepted.

### 1.6 Existing subscribers over a limit: do nothing

Existing `sub:` records are never forced to trim. They keep their stored list and keep getting alerts (while their key is live).
- **Save rule.** A request whose `makers.length` exceeds the tier's `maxMakers` is accepted **only if** a record already exists for that subscription and every requested maker is already in `existing.makers` (no additions). Otherwise it is rejected with `403 too_many_makers`.
- So the daily re-sync of an unchanged over-limit list is accepted, and a person can untick makers and Save. They cannot add makers while over the limit. A brand-new subscription over the limit is rejected.

### 1.7 Security rules (apply in every step)

- Compare secrets with the existing `constantTimeEquals`. Evaluate all three tiers' keys without early exit.
- A wrong, unknown, rotated-away or **expired** key always returns the identical `403 {"error":"bad_access_code"}` and counts toward the per-IP limit (`ACCESS_FAIL_MAX` = 10 per hour). Tier-limit errors do not count as failures.
- Admin auth: `ADMIN_SECRET` missing or shorter than 32 characters means 503 (not configured). There is no failure counter for admin auth.
- `ADMIN_SECRET` must differ from `NOTIFY_SECRET`. GitHub Actions holds `NOTIFY_SECRET` and must not gain admin rights.
- The client bundle holds no keys. It stores only what the user typed and the `access` object the server returned.
- The CLI never accepts a key or secret as an argument and never prints a set key.

### 1.8 Politeness and legality of the fast path

Autmog's `robots.txt` (`User-agent: *`, `Allow: /`) does not disallow `/collections/.../products.json`. It disallows `/admin`, `/cart/`, `/checkout`, `/account`, `/services` and some query traps. Its header comments and `agents.md` ask agents to identify themselves, and say: "Server-to-server requests and hosted or remote browsers must use Web Bot Auth".

The fast path therefore follows these rules:

- **Honest identity.** One fixed User-Agent for all fast requests:
  `FAST_USER_AGENT = "MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)"`.
  - Never spoof a browser UA.
  - Never rotate identity.
  - Send no cookies.
  - Use no proxies.
- **Web Bot Auth (Part D).** When `WEB_BOT_AUTH_PRIVATE_KEY` is configured as a Worker secret, the feed and robots requests are also signed. If it is not configured, they go out unsigned exactly as in Part C. Signing is identification, never a way around a block.
- **Minimal load.**
  - One request per minute, a conditional GET (`If-None-Match`). A `304` has an empty body.
  - No parallel requests and no retries within a tick.
  - Only page 1 (`limit=250`) is fetched.
  - Timeout 5 s.
- **robots.txt.** The Worker re-reads `/robots.txt` at most once per 24 h.
  - It disables the watch if the feed path is disallowed for `MachinedPensStockWatch` or `*`.
  - It also disables the watch if `Crawl-delay` is greater than 60.
- **Refusals.** On 401, 403, 429, a `cf-mitigated` header, or a 200 that is not JSON (a challenge page): back off, never work around it. Signing does not change this.
  - Honour `Retry-After`.
  - Pause with exponential backoff (15 min, 30 min, 1 h, … capped at 6 h).
  - After 5 consecutive refusals, set `disabled` until the owner runs `fast-resume`.
- `fast.enabled` ships false. The operator should enable signing first (§13 order).

### 1.9 KV write budget for the new features

| Source | Writes/day |
|---|---|
| `/subscribe` (existing writes) | unchanged; no key-usage writes any more |
| `keys` bootstrap | 1, once ever |
| Fast path, hourly heartbeat | at most 24 |
| Fast path, availability transitions, alerts, pauses | typically under 40 |
| Daily robots check | 1 |
| Admin actions (rotate, set, config, resume) | occasional, 1 write each |

The ETag is kept **in isolate memory only** (§19), so a changing feed does not cost writes.

---

## 2. KV data model

| Key | Value |
|---|---|
| `cfg` | §1.2 |
| `keys` | §1.3 |
| `sub:<id>` | Existing fields plus `tier` (`"public"`, `"friend"` or `"admin"`) and `kver` (integer key version used). Absent means `tier:"public"`, `kver:1`. |
| `idx:<maker>` | Array of `[id, r, t]`, where `t` is `"p"`, `"f"` or `"a"`. A missing `t` means `"p"`. Old Worker code that destructures `[id, r]` still works. |
| `fast:<watchId>` | §16.1 |
| `fail:<hash>` | Unchanged |

Removed from the previous design and **not** to be built: `code:<id>`, `rev`, labels, code ids, purge. The sub fields `code` and `exp` do not exist.

---

## 3. API contracts

### 3.1 `POST /subscribe` (changed)

The request body is unchanged: `{subscription, makers, retailers, accessCode}`.

Checks run in this order. The first failure wins.

1. Existing checks, unchanged: 413 `body too large`, 400 `invalid json`, 400 `invalid body`.
2. `readKeys`, then `noKeyUsable` → 503 `{error:"access_code_not_configured"}` with 0 writes (§4 Step 4). A corrupt `keys` value gives 503 `{error:"keys_unavailable"}`.
3. Existing per-IP check: 429 `too_many_attempts`.
4. `ensureKeys` (writes only if `keys` was missing), `loadConfig`, then `resolveTier`. A `null` result runs `recordAccessFailure` and returns 403 `{error:"bad_access_code"}`.
5. Existing `validateSubscriptionBody`, returning 400 with its existing strings.
6. Compute `id`, then `readSub`. Apply the limit rule from §1.6. On rejection return 403 `{error:"too_many_makers", access}` and write nothing.
7. Success: 200 `{ok:true, id, changed, access}`.

The `access` object is `{ "tier":"friend", "maxMakers":10, "expires":1735689600 }`. `expires` is the tier key's expiry (0 means never). It has no `hidden` or `retailers` fields.

### 3.2 `POST /notify` (changed in Step 14 only)

Each batch may carry an optional `variants`: an array of at most 100 strings, each matching `/^\d{1,20}$/`. Anything else gives 400 `{error:"invalid variants"}`. The response shape is unchanged.

### 3.3 Admin endpoints

Shared rules:

- No CORS headers.
- Auth runs before routing: 503 `{error:"not configured"}`, 401 `{error:"unauthorized"}`, or pass.
- An unknown `/admin/*` path or method returns 404 `{error:"not found"}` after auth.
- POST bodies are limited to `MAX_BODY_CHARS`: 413 `body too large`, 400 `invalid json`.

| Endpoint | Request | Success 200 | Errors | KV cost |
|---|---|---|---|---|
| `GET /admin/config` | none | `{ok, config, source:"kv"\|"default"}` | none | 1 read |
| `POST /admin/config` | full config object | `{ok, config}` (normalised) | 400 `invalid config` | 1 write |
| `GET /admin/keys` | none | `{ok, tiers:{public:K, friend:K, admin:K}}` | 500 `keys corrupt` | 1 read, plus the one-time bootstrap write |
| `POST /admin/keys/rotate` | `{tier, days?}` | `{ok, tier, key, version, expires}` | 400 `invalid tier`, `invalid days`, 500 `keys corrupt` | 1 read, 1 write |
| `POST /admin/keys/set` | `{tier, key, days?}` | `{ok, tier, version, expires}` (no key) | 400 `invalid tier`, `invalid key`, `invalid days`, 409 `key in use`, 500 `keys corrupt` | 1 read, 1 write |
| `GET /admin/stats?cursor=` | none | `{ok, makers:[{maker,subscribers,retailers,byTier:{public,friend,admin}}], next_cursor, total_subscriptions}` | none | 1 list, up to 40 reads, plus `sub:` lists on the first page |
| `POST /admin/test-push` | `{maker, title?, body?, cursor?, dryRun?}` | `{ok, sent, failed, skipped, pruned, remaining, next_cursor, total}` | 400 `invalid maker`, `invalid message`, `invalid cursor` | 2 reads, plus 1 per recipient |
| `GET /admin/fast` | none | `{ok, config:{enabled,watches}, sign:{enabled}, watches:[{id, known, state\|null}]}` | none | 1 read per watch |
| `POST /admin/fast/resume` | `{id}` | `{ok, id}` | 400 `invalid id`, 404 `unknown watch` | 1 read, 1 write |

Details:

- `K` = `{set:boolean, state:"active"|"expired"|"unset", version:number|null, source:"env"|"kv"|null, setAt:number|null, expires:number|null}`. It never contains `hash`, `salt` or a key.
- `days` is an optional integer 0 to 365 and overrides `cfg.keyTtlDays[tier]` for that call. 0 means never. If omitted, `expires = now + cfg.keyTtlDays[tier]*86400`, or 0 when that value is 0.
- `tier` must be one of `public`, `friend`, `admin`.
- `rotate` and `set` write the whole `keys` record with that tier replaced: `version = (previous.version || 0) + 1`, `setAt = now`, `src:"kv"`, a fresh salt and the hash. The other tiers are copied unchanged.
- `rotate` returns the formatted key once. It is never stored or logged.
- `set` stores the hash of `canonKey(key)` and never echoes the key.
- `/admin/stats` returns counts only. It must never return ids, endpoints, keys or hashes. `total_subscriptions` is a number on the first page and `null` on later pages.
- `GET /admin/fast` returns, as `state`, only `{rev, availCount, lastOk, pause, robots, disabled, recentEvents}`: no endpoints, ids or `alerted`. `sign.enabled` is a boolean: whether `WEB_BOT_AUTH_PRIVATE_KEY` parses to a usable signer.

---

# PART A: Worker, tiers and shared keys

### Step 1. Harness extraction and the pure tier module

**Files:** new `tools/test-harness.mjs`; edit `tools/test-push.mjs` (imports only); new `push-worker/src/tiers.js`; new `tools/test-tiers.mjs`.

1. Move `createKv`, `makeEnv`, `serve` and any fetch-stub helper they depend on from `tools/test-push.mjs` into `tools/test-harness.mjs` and export them. `test-push.mjs` imports them back. **No test body changes.**
2. Harness additions:
   - `createKv()` gains `deletes` (counter) and `async list({prefix, limit, cursor})`. It returns `{keys:[{name}], list_complete, cursor}` over the sorted keys that start with `prefix`. The cursor is a decimal offset string, and the default `limit` is 1000.
   - `makeEnv` adds `ADMIN_SECRET: 'test-admin-secret-0123456789abcdef'`.
   - Export `const ADMIN = 'Bearer test-admin-secret-0123456789abcdef'`.
   - Export `useClock(startSec)`, which replaces `Date.now` and returns `{set(sec), advance(sec), restore()}`. Tests must call `restore()` in `after`.
3. `tiers.js` exports pure functions. None of them touch KV:
   - `DEFAULT_CONFIG`: the §1.2 object.
   - `TIER_NAMES = ["public","friend","admin"]`.
   - `validateConfig(input)` returns `{config}` or `{error:"invalid config"}`.
     - `input` is a plain object with `v === 2`.
     - `tiers` has exactly the keys `public`, `friend`, `admin`. Each value has an integer `maxMakers` from 1 to 70.
     - `keyTtlDays` has exactly `public`, `friend` and `admin`, each an integer from 0 to 365.
     - `fast.enabled` is boolean. `fast.watches` is an array of at most 3 unique strings, each matching `/^[a-z0-9-]{1,40}$/`.
     - The returned `config` holds only these fields.
   - `buildAccess(config, tier, expires)` returns `{tier, maxMakers, expires}`.
   - `canonKey(str)`, `formatKey(norm)` (a `-` after every 5 characters), `generateKey()` (§1.4, returns the formatted key) and `validateKeyInput(str)` (boolean).
   - `async keyHash(tier, salt, canon)` (§1.4) and `generateSalt()`.
   - `isLive(rec, keys, now)` (§1.5).
   - `tierLetter(tier)` returns `"p"`, `"f"` or `"a"`. `letterTier(letter)` is the inverse, and `undefined` maps to `"public"`.
   - `keyState(t, now)` returns `"unset"` when `t` is null, `"expired"` when `t.expires > 0 && t.expires <= now`, otherwise `"active"`.

**Tests (`tools/test-tiers.mjs`):**
- `validateConfig(DEFAULT_CONFIG)` is accepted.
- Rejected:
  - `maxMakers` of 0, 71 and 1.5;
  - a missing tier and an extra tier;
  - `v: 1`;
  - `keyTtlDays` of -1 and 366, or a missing tier in it;
  - 4 watches, a duplicate watch, and a watch with a bad slug;
  - `fast.enabled` not boolean.
- `canonKey("ABCDE-fghjk mnpqr-stuvw")` gives the 20-character lower-case form. A non-generated string such as `"My Own Key 99"` keeps its case and is only trimmed.
- `generateKey()` matches `/^([a-km-np-z2-9]{5}-){3}[a-km-np-z2-9]{5}$/`, and two calls differ.
- `validateKeyInput`: accepts a 12-character key with at least 6 distinct characters. Rejects 11 characters, 65 characters, a key with a space, `"aaaaaaaaaaaa"` and non-ASCII.
- `keyHash` is stable for the same inputs and differs when the tier or the salt differs.
- `buildAccess` returns exactly `{tier,maxMakers,expires}`.
- `isLive`:
  - `null` keys gives true.
  - A legacy rec (no fields) against public version 1 gives true, and against version 2 gives false.
  - A matching version with `expires` in the past gives false. `expires: 0` gives true.
  - An unset tier (`null`) gives false.
- `letterTier(undefined) === "public"`.

**Acceptance:** the 14 existing tests plus the new ones pass.

### Step 2. Config loading, admin auth, config endpoints

**Files:** `push-worker/src/index.js`; `tools/test-tiers.mjs`.

- `loadConfig(env)` reads `cfg`, parses it and runs `validateConfig`. It returns `{config, source:"kv"}`, or `{config: DEFAULT_CONFIG, source:"default"}` when the key is missing, not JSON, or invalid. There is no in-memory cache.
- `requireAdmin(request, env)` returns `null` when authorised, otherwise a `Response`:
  - `ADMIN_SECRET` not a string of 32 or more characters: 503 `{error:"not configured"}`.
  - Missing or non-`Bearer` header, or `constantTimeEquals` fails: 401 `{error:"unauthorized"}`.
- Inside the existing `try`, before the final `not found`, add a `path.startsWith("/admin/")` branch. It runs `requireAdmin` first, then dispatches, using `json(...)` without `cors`.
- Implement `GET /admin/config` and `POST /admin/config` per §3.3. The POST stores `JSON.stringify(config)` under `cfg`.

**Tests:**
- No auth gives 401. A wrong bearer gives 401. The `NOTIFY_SECRET` value as bearer gives 401.
- `ADMIN_SECRET` unset gives 503. `'short'` gives 503.
- An unknown admin path gives 404 with auth and 401 without.
- Admin responses have no `access-control-allow-origin` header.
- GET returns `source:"default"`. A valid POST then GET returns `source:"kv"`, and the POST costs exactly 1 put.
- An invalid POST gives 400 `invalid config` with 0 puts.
- A corrupt `cfg` falls back to defaults.

### Step 3. Key store and admin key endpoints

**Files:** `push-worker/src/index.js`; `tools/test-tiers.mjs`.

- `readKeys(env)` returns `{keys, raw}` where:
  - `keys = null` when the value is missing;
  - `keys = false` when the value is corrupt (not JSON, `v !== 1`, or a tier value that is neither `null` nor an object with integer `version`, integer `expires` and `src` of `"env"` or `"kv"`);
  - otherwise the parsed object.
- `loadKeys(env)` returns the parsed object, or `null` for both the missing and corrupt cases. This is the send-path loader, which fails open to "all live".
- `ensureKeys(env, config, now)`:
  - Calls `readKeys`. When the value is missing, writes the §1.3 bootstrap record (1 write) and returns it.
  - Otherwise returns it unchanged.
  - When corrupt, returns `false`. It never overwrites a corrupt value.
- `GET /admin/keys`: `ensureKeys`; a `false` result gives 500 `{error:"keys corrupt"}`. Respond with `K` objects per §3.3.
- `POST /admin/keys/rotate` and `POST /admin/keys/set`: validate, then `ensureKeys`, then replace that tier as described in §3.3. For `set`, check uniqueness against the other tiers:
  - for each other tier with `src:"kv"`, compare `keyHash(other, t.salt, canon)` with `t.hash`;
  - for the public tier with `src:"env"`, compare with `ACCESS_CODE` using `constantTimeEquals`.
  - On a match, return 409 `key in use`.
  - `rotate` repeats generation up to 3 times if the generated key collides (practically never).
- Validation order: `tier`, then `days`, then `key` (set only).

**Tests:**
- A first `GET /admin/keys` writes the bootstrap (exactly 1 put). The public state is `active`, `version:1`, `source:"env"`, and `expires === setAt + 2592000`. Friend and admin are `unset`. A second GET writes nothing.
- The response and `kv.dump()` never contain `ACCESS_CODE`, a hash, a salt or a plain key.
- `rotate friend` returns a key matching the formatted regex and costs 1 put (after bootstrap). `version` is 1 and `expires === now + 2592000`. A second rotate gives `version` 2, and the first key no longer matches (checked in Step 4's tests). The plain key does not appear in `kv.dump()`.
- `set admin` with a valid key returns no `key` field and a `version`. 11-character, space and low-variety keys give 400 `invalid key`.
- `days: 0` gives `expires === 0`. `days: 7` gives `now + 604800`. `days: 366` and `days: 1.5` give 400 `invalid days`. With `keyTtlDays.friend` set to 0 in `cfg`, a rotate without `days` gives `expires === 0`.
- The clock restarts on rotate: advance the clock by 10 days, rotate, and `expires` is relative to the new time.
- Rotating `friend` leaves the `public` and `admin` records byte-identical.
- `set friend` with the key already used by admin gives 409 `key in use` with 0 puts. The same applies for the `ACCESS_CODE` value against friend while public is `env`.
- Rotating public converts the record to `src:"kv"` with `version:2`.
- A bad tier gives 400 `invalid tier`. All the routes require auth.
- A corrupt `keys` value gives 500 `keys corrupt` and is not overwritten (0 puts).

### Step 4. Tier resolution and limits in `/subscribe`

**Files:** `push-worker/src/index.js`; `tools/test-tiers.mjs`.

`noKeyUsable(env, keys)` is true when `ACCESS_CODE` is not configured **and** no tier in `keys` has `src:"kv"` (including when `keys` is `null`).

`resolveTier(env, keys, provided, now)` returns `{tier, version, expires}` or `null`:
1. `provided === ""` returns `null`.
2. `c = canonKey(provided)`.
3. For **each** tier in `["admin","friend","public"]` with a non-null record `t`, compute `matched` **without early exit**:
   - `src:"env"`: `accessCodeConfigured(env) && await constantTimeEquals(provided, env.ACCESS_CODE)`;
   - `src:"kv"`: `await constantTimeEquals(await keyHash(tier, t.salt, c), t.hash)`.
4. Pick the first match. If `t.expires > 0 && t.expires <= now`, return `null`. Otherwise return `{tier, version: t.version, expires: t.expires}`.
5. No match returns `null`.

`/subscribe` changes:

- Replace the single `constantTimeEquals` check per §3.1 (items 2 to 4). Order: `readKeys` and `noKeyUsable` first (503 with 0 writes), then the per-IP check, then `ensureKeys`, `loadConfig` and `resolveTier`.
- Add `tier` and `kver: version` to `newRecord`.
- Move `readSub` before the limit check, and apply the §1.6 rule.
- Extend the "unchanged" condition with `(existing.tier || "public") === tier` and `(existing.kver || 1) === version`.
- **Index updates.** Index entries become `[id, r, t]`. `makeIndexEntry(id, r, t)` and `parseIndexEntry` handle the third element (`t` defaults to `"p"`).
  - Besides the existing add and remove cases, **rewrite the entry of every retained maker** when the tier changed (`oldTier !== tier`). Cost: one put per maker.
  - A new key version for the same tier needs no index writes.
  - A legacy record re-subscribing with the public key (`oldTier === "public" === tier`) needs **no** index writes, only the 1 sub write. Its `kver` becomes the current public version.
- Both success responses include `access: buildAccess(config, tier, expires)`.

KV cost per subscribe: +1 read (`keys`) and +1 read (`cfg`). The only possible extra write is the one-time bootstrap.

**Tests:**
- Public (`ACCESS_CODE`, `env` source) gives 200 with `access` equal to `{tier:"public", maxMakers:5, expires:<bootstrap expiry>}`. The record has `tier:"public"`, `kver:1` and no `accessCode` field.
- Public: 5 makers gives 200 and 6 gives 403 `too_many_makers` with `access`, 0 puts and no `fail:` key.
- Friend key (after `rotate friend`): 10 makers gives 200 and 11 gives 403. Admin key: 11 makers gives 200 with `maxMakers` 70. A friend key typed upper-case without hyphens is accepted. A key set with `set` must be typed exactly.
- **Expiry.** Advance the clock past the tier's `expires`, and that tier's key gives 403 `bad_access_code` and writes a `fail:` key. Other tiers still work.
- **Rotation.** After `rotate friend` the old friend key gives 403. The new one works. A friend subscribe stores `kver` equal to the version.
- After `set public` (converted to `src:"kv"`), the old `ACCESS_CODE` value gives 403.
- A rotated-away key, an unknown well-formed key and a malformed key all give a response deep-equal to `{error:"bad_access_code"}`.
- `ACCESS_CODE` unset and fresh KV gives 503 `access_code_not_configured` with 0 puts.
- **Existing-subscriber limit rule.** An existing public record with 7 makers re-saving the same list gives 200. Re-saving with an added maker gives 403 `too_many_makers`. Re-saving with makers removed gives 200.
- **Tier change.** A record that moves from `public` to `friend` rewrites the index entry of each retained maker with `t:"f"` (one put per maker). A same-tier re-key with a new `kver` writes only the sub record.
- **Legacy.** A pre-existing `sub:` without `tier` or `kver` re-saved with the public key writes only the sub record (1 put).

### Step 5. `/admin/stats`

**Files:** `push-worker/src/index.js`; `tools/test-tiers.mjs`.

- `GET /admin/stats?cursor=` lists `idx:` keys with `list({prefix:"idx:", limit:40, cursor})` and reads each. `next_cursor` is the KV list cursor (null when complete). Each maker's `byTier` is computed from the `t` marker of its index entries (`p`/`f`/`a`; missing means public).
- On the first page only, count `sub:` keys with `list` for `total_subscriptions`. Later pages return `null`.
- No ids, endpoints, keys or hashes in the output.

**Tests:** counts per tier are correct for a mix of three subscriptions, legacy index entries count as public, the response string contains none of the subscription ids or endpoints, and the route requires auth.

### Step 6. Send-path liveness in `/notify` and `/admin/test-push`

**Files:** `push-worker/src/index.js`; `tools/test-tiers.mjs`.

- At the start of each send invocation call `loadKeys(env)` once (1 read). For each recipient, skip it when `!isLive(rec, keys, now)` and count it in `skipped`. The response gains `skipped` (a number, 0 when none). Do not delete skipped records.
- `/notify` keeps its shape otherwise, with `skipped` added.
- `POST /admin/test-push`: same recipient selection and chunking as `/notify`. It takes `{maker, title?, body?, cursor?, dryRun?}`. `title` is at most 100 characters and `body` at most 300, otherwise 400 `invalid message`. Do not refactor `/notify` or change its limits. Recipients are all subscribers of the one maker across all tiers (every `idx:<maker>` entry), skipping non-live ones. Defaults: title `Stock Watch test`, body `Admin test push`. `dryRun: true` counts recipients without fetching anything. A malformed cursor gives 400 `invalid cursor`. It reuses the existing send helper and pruning.

**Tests:**
- A legacy subscription is live before and after bootstrap.
- After `rotate public`, legacy and old-`kver` records are skipped (`skipped` counts them, push stub not called for them) and re-keyed records are sent.
- An expired friend tier skips friends but not public.
- `keys` missing means everything is sent.
- Exactly one `keys` read happens per invocation.
- `dryRun` makes 0 push fetches.
- Skipped records remain in KV.

### Step 7. Worker README and docs

**Files:** `push-worker/README.md` only.

Document: tiers table, shared keys and expiry, rotate and set as the revoke, the `ACCESS_CODE` bootstrap and its caveat (Cloudflare rotation is not a revoke), the admin endpoints with example `curl` using `$ADMIN_SECRET`, and the KV budget table. No real secrets.

---

# PART B: CLI and UI

### Step 8. Admin CLI

**Files:** new `tools/push-admin.mjs`; new `tools/test-admin.mjs`.

Node 20, no dependencies. Environment: `PUSH_ADMIN_URL` and `PUSH_ADMIN_SECRET` (read from env only). Missing either prints a usage error and exits 2. Never accept a key or secret as an argument and never print a set key.

| Command | Action |
|---|---|
| `keys` | `GET /admin/keys`, print a table: tier, state, version, source, expires date and **days left** (`never` when 0, `expired` when past) |
| `key-rotate <tier> [days]` | POST rotate. Print the generated key once, with a warning to store it safely |
| `key-set <tier> [days]` | Read the key from the prompt (stdin, no echo if a TTY) or from env `NEW_TIER_KEY`. POST set. Print only the version and expiry |
| `config` / `config-set <file.json>` | GET / POST config |
| `stats` | Follow `next_cursor` and print totals |
| `test-push <maker> [--dry]` | Follow `next_cursor` until done |
| `fast` | `GET /admin/fast` |
| `fast-on` / `fast-off` | GET config, set `fast.enabled` true/false, POST config |
| `fast-resume <id>` | POST resume |

Export a testable `run(argv, env, fetchImpl, io)`. Exit code is 0 on success and 1 on an API error (print the status and `error`).

**Tests** (stub `fetchImpl`): the bearer header is sent, `key-rotate` prints the key once, `key-set` output does not contain the key, `keys` shows days left, `fast-on` posts a config with `enabled:true` and other fields unchanged, a missing env var gives exit 2, an unknown command prints usage.

### Step 9. UI: key field and access display

**Files:** `push-ui.js`; `stock-watch/index.html` (bump the cache-bust query to `?v=20261215a`).

- Read `push-ui.js` first. Keep the issue-7 mechanism for showing the access-code error beside the field.
- Rename visible text from "access code" to "access key" (the stored localStorage name stays unchanged for compatibility).
- Store the server's `access` object from each successful save under the existing storage namespace, key `access`.
- Show a line such as `Tier: Friend, up to 10 makers, key expires 2026-01-14`, or `no expiry` when `expires === 0`.
- The maker picker enforces `maxMakers` client-side: further ticks are disabled at the limit, with a short message. When already over the limit (a legacy list), do not remove anything, but block additions.
- On `403 too_many_makers` show `This key allows up to N makers.`.
- On `403 bad_access_code` show `That key isn't valid or has expired.` beside the field. Set status messages **after** `decideAndRender` calls.
- No keys in the bundle.

**Acceptance (manual and a small jsdom-free logic test if the file is structured for it):** limit enforcement works, the error remains visible after re-render, and a legacy over-limit list is preserved.

### Step 10. UI: expiry nudge

**Files:** `push-ui.js` only.

On load, if stored `access.expires > 0` and is within 3 days, or has passed, show `Your access key expires soon. Enter the new key and press Save.` (or `has expired`). No network call. The daily re-sync keeps using the stored key, and a rejected key shows the Step 9 message.

---

# PART C: Fast path

### Step 11. Fast registry and pure helpers

**Files:** new `push-worker/src/fast.js`; new `tools/test-fast.mjs`.

Exports (pure, no KV, no network):
- `FAST_USER_AGENT` (§1.8).
- `FAST_REGISTRY`: `{ autmog: { maker:"autmog", feed:"https://www.autmog.com/collections/currently-available/products.json?limit=250", origin:"https://www.autmog.com", pageUrlBase:"https://www.autmog.com", exclude:["pen tray","pen clips"] } }`. The exclusions must match `tools/check-restocks.mjs` (read only). Items are **variants** keyed by variant id; name = product title, or `"title – variant title"` when the product has several variants, as the checker does.
- `parseFeed(text)` returns `{products:[{id, handle, title, variants:[{id, title, available}]}]}` or `null` if invalid. It ignores unknown fields.
- `availableSet(products, exclude)` returns a sorted array of variant ids (strings) with `available === true`, skipping excluded products (case-insensitive title match).
- `diffRestocks(prevAvail, nowAvail)` returns ids in `nowAvail` not in `prevAvail`.
- `parseRobots(text, uaToken)` returns `{disallow:[paths], crawlDelay:number|null}` for the token's group, else `*`.
- `robotsAllows(parsed, path)`: longest-prefix match, `Allow` beats `Disallow` on equal length.
- `backoffSeconds(n)`: 900 for n=1, doubling, capped at 21600.

**Tests:** feed parsing (valid, invalid, HTML); exclusions; the diff; robots cases and crawl-delay; backoff 900, 1800, 3600, 7200, 14400, 21600, 21600.

### Step 12. Fast state and the tick function

**Files:** `push-worker/src/fast.js`; `tools/test-fast.mjs`.

State at `fast:<id>`:
```json
{"rev":0,"avail":[],"lastOk":0,"lastHeartbeat":0,"pause":{"until":0,"n":0},
 "robots":{"checked":0,"ok":true},"disabled":false,"alerted":{},"events":[]}
```
`events` keeps the last 10 `{t, kind}` entries.

`async fastTick(env, now, deps)` (`deps = {fetch, signer}` is injectable):
1. `loadConfig`. If `!fast.enabled`, return `{skipped:"disabled"}` with no KV or network use beyond the config read.
2. For each id in `fast.watches` that exists in `FAST_REGISTRY`: read `fast:<id>`, then:
   - skip if `disabled` or `now < pause.until`;
   - if `now - robots.checked >= 86400`, fetch `/robots.txt` with the same identity headers, apply `parseRobots`, and if the feed path is disallowed or `crawlDelay > 60`, set `disabled` with an event, write, and skip. Write `robots.checked` (1 write per day);
   - fetch the feed once with `FAST_USER_AGENT`, `Accept: application/json`, `If-None-Match` from the **in-isolate** ETag map (module-level `Map`), and `AbortSignal.timeout(5000)`. No retries, no cookies;
   - `304` → success with no change;
   - 401, 403, 429, a `cf-mitigated` header, or a 200 that fails `parseFeed` → refusal: `n++`, `until = now + max(Retry-After, backoffSeconds(n))`, event, write. At `n >= 5` set `disabled`;
   - other network errors or 5xx → set a short pause (`until = now + 120`) without incrementing `n`; do not write more than once per 10 minutes for this case;
   - success → `pause.n = 0`, compute `nowAvail` and `restocks = diffRestocks(prev.avail, nowAvail)`;
   - if restocks is empty, write only when `avail` changed (a sold-out transition must be saved) or the hourly heartbeat is due; otherwise no write;
   - if restocks exist, call `sendFastAlert` (Step 13), then write the new state.
3. Never throw out of the tick. Catch per watch and record an event.

**Tests** (stubbed fetch and KV): disabled config does 0 fetches; a first run with an empty `avail` stores state and does not alert (baseline: when `prev.rev === 0`, never alert); a 304 does 0 writes; a restock produces a diff; a 403 sets backoff 900 s and the next tick within it does no fetch; a 5th refusal sets `disabled`; the robots disallow disables the watch; at most 1 fetch per watch per tick; the request headers include the fixed User-Agent and no `cookie`.

### Step 13. Alert fan-out from the fast path

**Files:** `push-worker/src/fast.js`; `push-worker/src/index.js` (export the existing send helpers and index reader only, no behaviour change); `tools/test-fast.mjs`.

`sendFastAlert(env, watch, restockVariants, now, state, deps)`:
- Recipients are the **friend and admin** subscribers of `watch.maker`: read `idx:<maker>` and keep entries with `t` of `"f"` or `"a"`. Public subscribers are served by the normal run.
- Read `keys` once and apply `isLive`. Use the existing chunking: `CHUNK_SIZE` recipients per tick maximum. If more remain, store `state.pending = {variants, cursor}` and continue next tick (at most 3 ticks per alert, then drop).
- **Dedupe.** `state.alerted[variantId] = now` for every variant alerted. Do not alert a variant alerted in the last 6 hours. Prune entries older than 24 h on each write.
- The payload uses the same shape as the normal `/notify` push (title, body, url from `pageUrlBase + handle`) and respects each subscriber's `retailers` flag as the existing code does.
- Sender errors: the fast path **never prunes** subscriptions (saves writes); 404/410 are counted and left for the normal `/notify` run to prune.
- **Lost-alert safety.** If any friend/admin push failed (not 404/410), do NOT set `alerted` for those variants, so the 15-minute path still delivers to friends (a duplicate is acceptable, a lost alert is not). A pending delivery dropped after its limit must not be marked alerted.
- **Baseline.** The first run (`rev === 0`) and a run after a long gap (`now - lastOk > 3600`) or after a pause set `avail` silently with no alert.
- **Pending dedupe race.** Variants in an in-progress `state.pending` count as covered for friend/admin recipients in Step 14 (treated like `alerted`). Public and retailer-source batches are unaffected by dedupe.
- **Conditional GET.** The ETag is kept in isolate memory; a 304 does nothing.
- **Budget.** One tick (config 1 read, state 1 read, keys 1 read, index 1 read, feed fetch, pushes, state write) must stay within 50 subrequests; cap recipients per tick so the total is at most 45.

**Tests:** public entries are not sent to; non-live friends are skipped; a repeat restock within 6 h sends nothing; a legacy index entry (no `t`) is treated as public; the subrequest count in one tick stays at or below 45 with `CHUNK_SIZE` 15.

### Step 14. Normal-run dedupe via `variants` in `/notify`

**Files:** `push-worker/src/index.js`; `tools/notify-push.mjs`; `tools/test-fast.mjs`.

- `/notify` accepts the optional `variants` (§3.2). For friend and admin recipients on a maker whose fast watch is enabled, the Worker drops variant ids that already have `alerted` within the last 6 hours in `fast:<id>` (one read of that key per request, only when `variants` is present). If every variant of the batch was already alerted, friend and admin recipients are skipped (counted in `skipped`). Public recipients always get the alert.
- `notify-push.mjs` adds `variants` to the batch when it has them. Otherwise the contract is unchanged. The 14 existing tests stay green.

**Tests:** a batch with `variants` already alerted skips friends and still sends to public; an invalid `variants` gives 400 `invalid variants`; a request without `variants` behaves as before.

### Step 15. Cron trigger and admin fast endpoints

**Files:** `push-worker/src/index.js`; `push-worker/wrangler.toml`; `tools/test-fast.mjs`.

- Add `scheduled(event, env, ctx)` to the default export: `ctx.waitUntil(fastTick(env, nowSec(), {fetch, signer}))`.
- `wrangler.toml`: `[triggers] crons = ["* * * * *"]` (the one cron used).
- `GET /admin/fast` and `POST /admin/fast/resume` per §3.3. Resume clears `disabled`, `pause` and `robots.checked`, and appends an event.

**Tests:** `scheduled` calls the tick; `GET /admin/fast` shows no endpoints, ids or `alerted`; `resume` of an unknown id gives 404 `unknown watch`, a malformed id gives 400 `invalid id`, and a valid resume costs 1 write.

---

# PART D: Web Bot Auth

Goal: sign the fast-path requests (and the checker's requests to the same origin, Step 20) with HTTP Message Signatures (RFC 9421) using an Ed25519 key, so Autmog can verify who we are. This identifies the bot and never circumvents a block.

### Step 16. Signing module

**Files:** new `push-worker/src/wba.mjs`; new `tools/test-wba.mjs`.

The module is an ES module that runs in both Workers and Node 20 (WebCrypto only).

- `async loadSigner(secretJson)` parses `WEB_BOT_AUTH_PRIVATE_KEY`, a JSON Web Key string (Ed25519 private JWK with `kty:"OKP"`, `crv:"Ed25519"`, `d`, `x`). It returns `null` for anything missing or invalid (never throws). Otherwise it returns `{keyid, sign}` where `keyid` is the RFC 7638 JWK thumbprint (base64url SHA-256 of `{"crv":"Ed25519","kty":"OKP","x":"..."}`).
- `async publicJwks(secretJson)` returns `{keys:[{kty,crv,x,kid}]}` (public part only), used by the CLI for the directory file.
- `async signRequest(signer, {method, url, now, ttl=60, tag="web-bot-auth", directoryUrl})` returns the headers to add:
  - `Signature-Agent: "<directoryUrl>"` (sf-string in quotes);
  - `Signature-Input: sig1=("@authority" "signature-agent");created=<now>;expires=<now+ttl>;keyid="<keyid>";alg="ed25519";nonce="<random b64url>";tag="web-bot-auth"`;
  - `Signature: sig1=:<base64 Ed25519 signature>:`.
- The signature base is, per RFC 9421, lines `"@authority": <host>` and `"signature-agent": "<directoryUrl>"`, then `"@signature-params": <the params after sig1=>`, joined with `\n` and no trailing newline.
- Do not sign more components than these, to keep headers stable.
- `DIRECTORY_URL` constant: `https://machinedpens.github.io/.well-known/http-message-signatures-directory`.
- Export `WBA_DIRECTORY_CONTENT_TYPE = "application/http-message-signatures-directory+json"`.

**Tests:** generate a fresh Ed25519 key inside the test (never a stored key). Verify that `loadSigner` returns null for garbage, `keyid` equals the thumbprint computed independently in the test, the signature verifies with `crypto.subtle.verify` over the independently rebuilt signature base, `created`/`expires` are `now`/`now+60`, two calls produce different nonces, and `publicJwks` contains no `d`.

### Step 17. Use the signer in the fast path

**Files:** `push-worker/src/fast.js`; `push-worker/src/index.js`; `tools/test-fast.mjs`.

- In `scheduled`, build `signer = await loadSigner(env.WEB_BOT_AUTH_PRIVATE_KEY)`. It is `null` when unset or invalid.
- In `fastTick`, when `deps.signer` is non-null, add `signRequest(...)` headers to both the feed and robots requests (the `@authority` is the feed host). Sign fresh for every request.
- A signing failure falls back to an unsigned request and records an event (`sign_error`).
- The signer never changes backoff, refusal or robots behaviour.
- `GET /admin/fast` reports `sign:{enabled}`.

**Tests:** with a signer, the request has the three headers and the signature verifies; without one, none of them are present; a 403 with signing still backs off identically; the secret never appears in events or `GET /admin/fast`.

### Step 18. Key generation and directory CLI

**Files:** new `tools/wba-keys.mjs`; `tools/test-wba.mjs`.

Commands (Node 20, no dependencies):
- `generate`: creates an Ed25519 key pair. Prints the **private JWK JSON to stdout only**, once, with a warning that it goes into `wrangler secret put WEB_BOT_AUTH_PRIVATE_KEY` and a GitHub secret of the same name. It writes no file. Public directory JSON is printed only with `--public` (or via `directory`).
- `directory [--out <path>]`: reads the private JWK from env `WEB_BOT_AUTH_PRIVATE_KEY`, prints the public JWKS to stdout, or writes it to `--out` only when given. No private material is ever printed.

**Tests:** `generate` output parses as a private JWK and writes no file; `directory` output contains only public fields and the matching `kid`; `directory` fails clearly when the env var is missing; a published RFC 9421 / Web Bot Auth test vector, if the implementer can obtain one from the spec text, is verified against `signRequest` with a fixed key, time and nonce (otherwise skip, and note it).

### Step 19. Publish the key directory

**Files:** new `.well-known/http-message-signatures-directory` (public JWKS only, created by the operator via Step 18 `directory --out` and committed).

- The repo has `.nojekyll`, so no `_config.yml` is needed. GitHub Pages serves `.well-known` files.
- **Limitation:** Pages cannot set the `application/http-message-signatures-directory+json` Content-Type, and the directory response cannot carry `Signature`/`Signature-Input` headers that Cloudflare's registration asks for. Verifiers needing those will not accept this file; a Worker-hosted directory is a follow-up. Document in the README and §13.
- **Signature-Agent format.** Cloudflare docs use the quoted string form (`Signature-Agent: "https://..."`), the IETF draft-05 uses the dictionary form (`sig1="https://..."`). Default is the string form. The operator verifies against Cloudflare's crawltest or by checking whether Autmog responses change, and switches if needed.
- Commit only the public file.

**Acceptance:** the file parses as JSON with a `keys` array whose entries have no `d`.

### Step 20. Sign the checker's Shopify requests

**Files:** `tools/check-restocks.mjs` only.

- Import `loadSigner` and `signRequest` from `../push-worker/src/wba.mjs`.
- Decision: sign requests to a fixed host list `WBA_HOSTS = ["www.autmog.com","autmog.com","www.urbanedc.com","urbanedc.com"]` (both Shopify sites whose `agents.md` ask for Web Bot Auth; add other Shopify watch hosts here as needed; confirm real hosts by reading the script).
- When `process.env.WEB_BOT_AUTH_PRIVATE_KEY` is non-empty and the request host is in `WBA_HOSTS`, add signed headers and an honest `User-Agent` equal to `FAST_USER_AGENT`-style text (`MachinedPensStockWatch/1.0 (+https://machinedpens.github.io/stock-watch/; stock-availability notifier)`) instead of the browser-style UA. Other hosts and the unset case are unchanged.
- Failure to sign falls back to the unsigned request with the existing UA.

**Acceptance:** with the variable unset the script behaves exactly as before. Existing tests pass.

### Step 21. Workflow secret

**Files:** `.github/workflows/restocks.yml` only.

Add one `env` entry on the checker step: `WEB_BOT_AUTH_PRIVATE_KEY: ${{ secrets.WEB_BOT_AUTH_PRIVATE_KEY }}`. Change nothing else. An unset secret expands to an empty string, which `loadSigner` treats as unset (return `null` for an empty string).

---

## 13. Operator steps (the owner does these, not the implementer)

1. Merge the branch. Set secrets: `ADMIN_SECRET` (32 or more characters, different from `NOTIFY_SECRET`) with `wrangler secret put`. Lower `CHUNK_SIZE` to 15 on Free.
2. Deploy the Worker. Immediately run `node tools/push-admin.mjs keys` to start the 30-day public clock deterministically.
3. Choose the friend and admin keys: `key-rotate friend` and `key-rotate admin` (store the printed keys safely), or `key-set`.
4. Run `node tools/wba-keys.mjs generate`. Put the private JWK into the Worker secret `WEB_BOT_AUTH_PRIVATE_KEY` and the GitHub Actions secret of the same name. Commit the public directory file and let Pages publish it. Check that the URL returns the JSON.
5. Contact Autmog (or the site owner) to register the bot and the directory URL, if they require it.
6. Review `GET /admin/fast`: `sign.enabled` should be true. Then enable the fast path with `config-set` (`fast.enabled: true`). Watch the events for a day, and use `fast-resume autmog` if it was paused.
7. Give the friend key to friends. To revoke or extend, rotate the tier key and share the new one.

## 14. Open questions (implemented with these assumptions meanwhile)

1. **Old-key subscriptions.** Assumed: subscriptions made with an old tier key stop receiving alerts when that tier key expires or is rotated (§1.5). Owner to confirm.
2. **Expiry warnings.** Assumed: not built beyond the UI nudge (Step 10) and `days left` in the CLI `keys` output (Step 8). Owner to say whether more is wanted (e.g. a note in the alerts sheet before a key expires).

The GitHub Pages directory limitation is not a question. It is documented in Part D and §13.

## 15. Definition of done

- All steps 1 to 21 are complete on branch `push-tiers`, and `node --test tools/test-push.mjs tools/test-tiers.mjs tools/test-admin.mjs tools/test-fast.mjs tools/test-wba.mjs` passes, with the 14 original tests unchanged.
- All commits are authored as `machinedpens <ttt1920ttt@gmail.com>`.
- No secret, plain tier key, private JWK or real access code appears anywhere in the repo, tests, logs or docs (grep for `ACCESS_CODE` values, `"d":` and `BEGIN`).
- `restocks.js`, `restocks.css` and `sw.js` are untouched, and `/unsubscribe`, `/test` and `/vapid-public-key` are unchanged.
- KV writes per feature match §1.9, no send path performs per-recipient KV operations beyond the existing one read, and one fast tick stays within 45 subrequests.
- Legacy subscribers keep working until the public key is rotated, set or expires, and the over-limit save rule of §1.6 holds.
- The issue-7 error display is preserved and all UI status messages are set after `decideAndRender`.
- The README documents the tiers, shared keys, admin API, the fast path rules and Web Bot Auth (including the Pages limitation), and the operator steps are listed there without any secrets.
