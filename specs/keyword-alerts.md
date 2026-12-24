# Keyword alerts per maker (preview + server plan)

Status: the bell-sheet UI is a local preview on branch `keyword-alerts`. The server side is planned here and not built.
Nothing in this preview sends keywords to the server (`KW_SEND_TO_SERVER = false` in `push-ui.js`).

## What the preview does

- A chosen maker gets one compact row under its name: **All pens** and **Add keywords**. Makers that aren't chosen look exactly as before.
- **Add keywords** opens a small editor: a text field with **Add** (Enter also adds), up to 5 suggestion chips and a live match line.
- A word becomes a removable chip. Matching ignores capitals, spaces and hyphens, so `energel` = `Ener-Gel` = `EnerGel`. Any word matches.
- Limits: 2 to 30 characters, at most 5 keywords per maker. Duplicates (after ignoring capitals, spaces and hyphens), too-short and too-long words get a short note.
- Live match line, from the public stock history (`data/maker-history-archive.json` plus `data/restocks.json`): "6 of Billetspin's last 12 alerts would match." It also previews the word being typed. If nothing matches: "None of Billetspin's last 12 alerts would match. Check the spelling, or try another word."
- Suggestions come from that maker's own pen names (in stock now plus history), ranked by how often they appear in the maker's latest alerts. Maker-name words, filler words, numbers and product codes are dropped, as are words that appear in almost every name.
- Removing the last chip goes back to **All pens**, with the note "No keywords left, so you'll get alerts for all Billetspin pens again."
- The maker row shows a small summary on the right, e.g. "Energel, zirc" (more than two: "Energel, zirc +2").
- Keywords are kept on the device in `localStorage` `machinedpens-push-prefs` under `keywords: { slug: [words] }`. Unticking a maker hides its keywords; ticking it again brings them back. Only chosen makers' keywords count.
- Code: `keyword-match.js` (pure helper, also used by tests), `push-ui.js` (sheet), `restocks.css` (styles).

## Server plan (checked against the current code)

### Record shape

Today (`push-worker/src/index.js`, header comment and `/subscribe`):
`sub:<id>` = `{endpoint, keys, makers, retailers, retailerSources?, tier, kver, created, updated, last_test}`.

Add one optional field:
`keywords?: { [makerSlug]: string[] }`, e.g. `{ "billetspin": ["Energel", "zirc"] }`.
Missing field, empty object, or a maker missing from it = all pens for that maker. Store only non-empty lists, cleaned with the same rules as the helper (trim, dedupe, 2..30 chars, max 5 per maker, only slugs in `makers`).

Indexes (`idx:<maker>`) stay as they are. Keywords live only on the `sub:` record, which `/notify` already reads once per delivery (`readSub`), so filtering adds **no extra KV reads or writes per recipient**.

### /subscribe semantics

`/subscribe` rebuilds the record from the request (`newRecord = {...}`), so anything not carried over is lost. Rules:

| Request | Result |
| --- | --- |
| no `keywords` field (old cached client, or the daily `backgroundResync`) | keep `existing.keywords`, minus makers no longer chosen |
| `keywords: {}` (new client, no filters) | clear all keywords |
| `keywords: { slug: [] }` | clear that maker |
| `keywords: { slug: [..] }` | replace that maker's list |
| `keywords` not an object | 400 `invalid keywords` (or ignore; decide before building) |

The "unchanged" check before writing (`changed: false`) must also compare keywords, otherwise a keywords-only change would be treated as unchanged and not saved.

Client rules that go with this:
- The new client always sends `keywords` (the full map for chosen makers, `{}` when there are none), from Save, Turn on, and `backgroundResync`. `backgroundResync` re-saves from stored prefs, so it must include the stored `keywords`.
- In the preview, `savePrefs` keeps stored `keywords` when a caller doesn't pass them, so Save / Turn off / resync can't wipe them locally. Keep that when wiring the server.

### Old cached clients

- Old `push-ui.js` never sends `keywords`, so its saves and daily resyncs leave keywords unchanged.
- Old clients can't show keywords. If someone set keywords on a new client and later opens an old cached page, the filter still applies on the server. That's acceptable; the service worker doesn't cache assets, so pages pick up new scripts quickly.

### Per-pen names in batches

`tools/notify-push.mjs` groups events by maker and source and builds `title`, `body`, `url`, `tag`, optional `variants`. The body lists at most 3 names ("+N more"), so it can't be used for matching.
Add `items: [{ name, variant? }]` to each batch (all distinct pens, capped e.g. at 50). `validateNotifyBody` currently ignores unknown fields, so older Workers accept batches with `items`.

Delivery rules in `/notify`, per recipient (record already loaded):
1. Recipient has no keywords for `batch.maker`: send as today.
2. Recipient has keywords and the batch has `items`: keep pens whose name matches any keyword.
   - none match: skip this recipient (count as skipped, not failed).
   - some match: send a payload naming only the matching pens (title count and body rebuilt from the matching names, same wording rules as notify-push).
3. Recipient has keywords but the batch has **no** `items` (older notify script, or a batch built elsewhere): **send the full alert**. Never drop an alert because names are missing.

Doing the per-recipient text means building the payload inside the delivery loop; it costs no KV.

### Autmog fast path

`push-worker/src/fast.js` (`sendFastAlert`) builds one payload per chunk with `buildFastPayload(watch, toAlert)` and sends it to each recipient. For keyword filtering it needs the same per-recipient step: the variant names are available (`variantName(v)`), so filter `toAlert` per recipient, skip if none match, otherwise build the payload from the matching variants.
Dedup with the regular run (`shouldSkipSubscriber`, `delivered`) needs care: if the fast path skips a recipient because no fast item matched their keywords, the regular batch must still be allowed to deliver a later matching pen. Simplest: record fast delivery per recipient only for items actually sent to them, which is already per variant id (`delivered[vid].ids`).
If variant names are missing (fast items given as bare ids), send the full alert.

### Retailer alerts

Retailer batches carry the same maker slug and product names, so the maker's keywords apply to them too, with the same rules. The "retailer drops too" switch is unchanged. Nothing about retailer sources changes.

### Tier limits

Unchanged. Keywords don't count toward `maxMakers`; the limit still counts makers only.

### Rollout and rollback (server first)

1. Deploy the Worker that understands `keywords` on `/subscribe` and `items` on `/notify`. With no client sending keywords, behaviour is identical to today.
2. Deploy `notify-push.mjs` (and the fast path) sending `items`. Still no filtering until someone sets keywords.
3. Deploy the site with the keyword UI and `KW_SEND_TO_SERVER = true`.
4. Rollback: roll back the site first, so clients stop sending keywords. Keywords already stored on the server keep filtering until the Worker is rolled back too, or until the stored keywords are cleared. Rolling back the Worker while new clients still send keywords is safe for saving (the unknown field is ignored), but a later save that rebuilds the record drops the stored keywords. Order: site, then Worker.
