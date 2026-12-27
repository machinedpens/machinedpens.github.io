# Keyword alerts per maker (v2 screen + sending)

Status: v2 screen approved (Dec 24, 2:26 PM ET). The sending side is built on branch keyword-alerts:
the page sends the words, /subscribe stores them, and /notify and the Autmog fast path filter per person.
Not live yet: the Worker is deployed with Wrangler, and the box has no Cloudflare login or API token.

## Preview v2 (after "Rethink ux" and the request for negative keywords)

### Maker list
- The list stays simple: no editor, chips or boxes inside it.
- A ticked maker shows one tappable line under its name, with a chevron: "All pens", "Energel, not Parker",
  "All pens, not Parker", or "Energel, zirc +1, not Parker" when there are more than two words in a row. Long lines are cut with an ellipsis.
- The checkbox only ticks or unticks the maker. The line opens that maker's screen.
- Unticking a maker hides its line but keeps its words on the device; ticking it again brings them back.

### Maker screen
- Replaces the sheet's content in the same sheet: back arrow, the maker's name as the title, and **Done**.
- Back arrow, Done, Escape and the phone/browser back button all return to the list. The list keeps its scroll position,
  its search text and any ticks not yet saved with the main Save. Focus goes to the maker's line in the list.
- Row **Only alert me for**: chips, "Any pen" when empty, one **+ Add word** button.
- Row **Skip**: chips shown with a minus sign ("− Parker") and a dashed outline, "Nothing skipped" when empty, one **+ Add word** button.
- **+ Add word** turns into one text field with Add, Cancel and up to 5 suggestions. Enter or Add adds the word. Only one input is open at a time.
- Below, **Recent Billetspin pens**: one count line ("You'd get 6 of the last 12") and the maker's latest alerts, newest first.
  Pens that would alert have a small bell; the others are faded. Skipped pens say why ("Skipped: Parker").
  The list updates as words are added or removed, and while a word is being typed.
- Makers with no alert history: "No recent Schon DSGN alerts yet. Showing pens in stock now: you'd get 12 of 12."
  With neither history nor stock: "No recent … pens to show yet."

### Rules
- No "only" words: every pen. Any "only" word matches. Skip always wins. Skip can be used alone.
- Capitals, spaces and hyphens are ignored.
- Up to 5 words per row, 2 to 30 characters each.
- The same word can't be in both rows: adding it to one moves it from the other, with a note
  ("Parker" moved from Skip to Only alert me for.").
- Words apply to that maker's pens wherever they are sold, including retailers.

### Saving
- Words are kept on the device as soon as you leave the maker screen, whichever way you leave it
  (Done, back arrow, Escape, phone back, or closing the sheet). A word typed but not added yet is added too.
- Nothing is discarded, so no words are lost silently. To undo, remove the word with its ×.
- The main **Save** still saves which makers are ticked, as before.
- For someone already getting alerts, leaving the maker screen also saves the words to the server straight away.
  If that save fails, a red note at the top of the sheet says the words are saved on this phone but not for alerts, and to tap Save to try again.
- Words of an unticked maker stay on the phone; the server drops words for makers not chosen, and they are sent again when the maker is ticked.

## Server plan (checked against the current code)

### Record shape
Today \`sub:<id>\` = \`{endpoint, keys, makers, retailers, retailerSources?, tier, kver, created, updated, last_test}\`.

Add:
\`keywords?: { [slug]: { only: string[], skip: string[] } }\`, e.g. \`{ "billetspin": { "only": ["Energel"], "skip": ["Thunderstorm"] } }\`.
- Missing field, missing slug, or both lists empty = all pens for that maker.
- Also read the older plain-list shape \`{ [slug]: string[] }\` (first preview) as \`only\` words, so nothing breaks if any device saved it.
- Store only cleaned lists: trimmed, deduped, 2..30 chars, max 5 per list, only chosen makers, and no word in both lists (skip wins).

Indexes (\`idx:<maker>\`) don't change. Keywords sit on the \`sub:\` record that \`/notify\` already reads once per delivery, so there are **no extra KV operations per recipient**.

### /subscribe semantics
\`/subscribe\` rebuilds the record from the request, so fields not carried over are lost.

| Request | Result |
| --- | --- |
| no \`keywords\` field (older clients, daily \`backgroundResync\` from an older page) | keep stored keywords, minus makers no longer chosen |
| \`keywords: {}\` | clear all |
| \`keywords: { slug: { only: [], skip: [] } }\` | clear that maker |
| \`keywords: { slug: { only: [...], skip: [...] } }\` | replace that maker's rule |
| \`keywords: { slug: [...] }\` (old preview shape) | treat as \`only\` |

The "unchanged" check (\`changed: false\`) must compare keywords too.

New client: always sends the full \`keywords\` map ({} when none), from Save, Turn on and \`backgroundResync\`.
Locally, \`savePrefs\` already keeps stored keywords when a caller doesn't pass them.

### Grouped alerts and per-pen names
\`tools/notify-push.mjs\` builds one batch per maker and source; its body lists at most 3 names, so matching needs
\`items: [{ name, variant? }]\` on each batch (all distinct pens, capped). \`validateNotifyBody\` ignores unknown fields, so older Workers accept it.

Per recipient in \`/notify\`:
1. No rule for the maker: send as today.
2. Rule and \`items\` present: keep pens that pass (any "only" word or no "only" words, and no "skip" word).
   - None pass: skip this recipient (counted as skipped).
   - Some pass: send the alert naming only those pens, with the count and wording rebuilt from them.
3. Rule but **no** \`items\` (older sender): **deliver the full alert**, even when the recipient has skip words. Never drop an alert because names are missing.

### Autmog fast path
\`sendFastAlert\` in \`push-worker/src/fast.js\` builds one payload per chunk. Apply the same per-recipient filter using \`variantName(v)\`.
If variant names are missing, send the full alert. Keep the fast/regular duplicate tracking per recipient and per variant, so a pen skipped by keywords on the fast path doesn't block a later matching pen.

### Retailer alerts
Same maker slug and product names, so the maker's only/skip words apply to retailer batches too. The "retailer drops too" switch is unchanged.

### Tier limits
Unchanged; words don't count toward the maker limit.

### Rollout and rollback (server first)
1. Deploy the Worker that reads \`keywords\` (both shapes) and \`items\`. Nothing changes while no client sends keywords.
2. Deploy \`notify-push.mjs\` and the fast path sending per-pen names.
3. Deploy the site with the maker screen and \`KW_SEND_TO_SERVER = true\`.
4. Rollback: site first, then Worker. Stored words keep filtering until the Worker is rolled back or the words are cleared.

## Built (sending side)
- `push-worker/src/keywords.js`: server copy of the matching rule (same as `keyword-match.js`; a test compares them), strict validation.
- `push-worker/src/kwfilter.js`: filters a batch's `items` and rebuilds title, body and link with the notify-push wording; `items` with any missing name count as no per-pen names.
- `tools/notify-push.mjs`: adds `items` (name, type, price, url, watch id, variant, preorder), `maker_name` and `where`. More than 50 pens: no `items`, so people with words get the full alert.
- Fast path: each of the three send loops filters per recipient; delivered is recorded only for the pens actually sent to that person.
- Tests: `tools/keyword-alerts.test.mjs` (in-memory KV, mocked push service, decrypts payloads to compare with the code before this change).
