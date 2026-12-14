# Stock Watch fixes — spec

Repo: machinedpens/machinedpens.github.io. Scope: the "Just landed" / "Just sold out" feeds rendered by
restocks.js (homepage sheet, /stock-watch/ page, maker/retailer pages). Plain ES5 browser JS (use var,
function, no arrow functions, no let/const, no modules) — match the existing style in restocks.js.

Files in scope (edit ONLY these):
- restocks.js            (all logic + rendering)
- restocks.css           (styles)
- tools/test-stock-watch.mjs  (NEW node:test file)
- push-ui.js  (issue 7 only)
- index.html, stock-watch/index.html, tools/build-maker-pages.mjs, and any HTML referencing push-ui.js  (cache-bust version strings only)

Do NOT touch data/, tools/check-restocks.mjs, or any generated makers/ or retailers/ pages.

## Data shapes (data/restocks.json)

data.restocks: array of events, newest first:
  { id, type: 'new'|'restock'|'sold_out', maker_slug (maker watch) or null, maker (retailer watch: maker slug) ,
    watch_id, product_name ("Title – Variant"), product (title), product_url, detected_at (ISO),
    price: {amount, currency}, source_url, fast?: true, listed_at?, sold_out_in_ms?: number }
  Events are per VARIANT; several events share one product_url.
data.stock_now[watchId].items: in-stock variants now: { name, url, price, product, product_url, maker?, qty? }
data.watch: [{ id, label, maker_slug?, retailer? }]

## 0. Refactor for testability (do this first)

0.1 Rename the body of recentGroups() into a pure function
    computeRecentGroups(d, nowMs) that reads only its arguments (d = the restocks.json object, nowMs = Date.now()
    replacement) and returns { landed: [...], sold: [...] }. Keep recentGroups() as a 1-line wrapper:
    function recentGroups() { return computeRecentGroups(data, Date.now()); }
0.2 Test hook. Near the top of the IIFE, right after the constant declarations (after var openState = {};), add:

    if (typeof module === 'object' && module && module.exports) {
      module.exports = {
        computeRecentGroups: computeRecentGroups,
        modelKey: modelKey,
        modelDisplayTitle: modelDisplayTitle,
        groupSerialized: groupSerialized,
        rowHtml: rowHtml,
        groupedListHtml: groupedListHtml,
        _setState: function (d, mm) { data = d; makersMap = mm || {}; }
      };
      return;
    }

    (Function declarations are hoisted, so this works before they appear. The early return means nothing touches
    document/window under node.) tools/test-stock-watch.mjs loads it with
    createRequire(import.meta.url)('../restocks.js').
0.3 Add constant  var BLIP_MS = 90 * 60000;  next to RECENT_DAYS.

## Issue 1 — maker is not obvious

Problem: the maker is small gray text after the badge; "Titanium Wallet" by Modern Fuel took a minute to parse.
Change rowHtml(g, opts):
- When !opts.hideMaker, emit a maker label line ABOVE the title, inside the <li>, before the .sw-name link:
    <a class="sw-maker-label" href="/makers/<slug>/">Modern Fuel</a>
  Name = makersMap[slug] || makerDisplayName(slug). For a retailer row with no maker, use the retailer label and
  href /retailers/<id>/. If neither exists, omit the line.
- Remove the maker name link from the meta line (keep the "@ Retailer" chip for retailer rows that have a maker,
  and keep the "Retailer" marker text for retailer-only rows on the label line).
- CSS: .sw-maker-label { position: relative; z-index: 1; display: inline-block; margin: 0 0 1px; font-size: 11.5px;
  font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--ink); text-decoration: none; }
  .sw-maker-label:hover { text-decoration: underline; }  (z-index 1 keeps it clickable above the .sw-name::after
  overlay.) Should look clearly stronger than the old gray link but weaker than the title.
Acceptance: rowHtml for a Modern Fuel row contains 'class="sw-maker-label"' with text "Modern Fuel" before
'class="sw-name"'; with {hideMaker:true} no sw-maker-label is emitted.

## Issue 2 — brand-new items shown as "Back in stock" (root cause: one-poll availability blips)

Root cause (investigated): Fellhoelter TiBolt Pen - Brass Tumbled ISO has been in the Monkey Edge catalog since
that retailer watch was baselined (2026-12-12 13:42Z). On 2026-12-13 it read unavailable for ONE poll
(sold_out 20:15:58Z) and available again on the next (restock 20:45:58Z). The UI then labels the latest event
"Back in stock" and puts it at the top of Just Landed, although nothing landed. Same pattern: Blackside Customs Click
Tank (eknives, sold_out 06:01Z → restock 06:46Z). The checker already labels truly never-seen products 'new'; the
bug is that blips are treated as real activity.

Change in computeRecentGroups, before the window filter / grouping:
- Blip suppression: for each 'sold_out' event S, if there is a 'restock' event R with the SAME product_url AND the same
  product_name (same variant) and 0 < R.time - S.time <= BLIP_MS, drop BOTH S and R. Each restock can cancel at most
  one sold_out (pair the closest). Do this over all of d.restocks (not only the window).
- Classification stays: kind 'new' if ANY remaining event of the product in the window is type 'new'; otherwise 'back'.
Acceptance (unit tests with synthetic data AND with the fixture, nowMs = Date.parse('2026-12-14T18:10:00Z')):
- A product whose only events are sold_out t0 and restock t0+30min appears in neither list.
- A sold_out followed by a restock 3h later is still kind 'back'.
- A product with a 'new' event in the window is kind 'new' even if later restock events exist.
- Against the fixture tools/fixtures/stock-watch-2026-12-14.json: no landed or sold entry has title "Fellhoelter TiBolt Pen - Brass Tumbled ISO".

## Issue 3 — partly sold out products shown as "Sold out"

Problem: Sideswipe Slim EDC Pen - Titanium had ONE variant sell out (Stonewashed / Energel / Ultem) while other
variants are still in stock (data.stock_now has items with the same product_url). It shows a "Sold out" badge + "some
options left".
Decision: a product with any variant in stock is NOT sold out, so it is removed from the Just sold out list. If the product
is in Just landed, that landed row gets a partial note instead. Reason: the column titles and counts then mean exactly
what they say, and the product still shows as available in the in-stock section.
Change in computeRecentGroups:
- inStock(url) = some d.stock_now[*].items[i].product_url === url.
- A product whose latest event is sold_out but inStock(url) is true → NOT pushed to sold.
- For landed entries: g.partialSold = number of distinct product_name values whose latest event in the window is
  sold_out, when inStock(url) is still true (0 otherwise).
- rowHtml for kind new/back with g.partialSold > 0 adds meta '<span class="sw-partial">' + n + (n === 1 ? ' option' : ' options') + ' sold out</span>'.
- Remove the old 'some options left' text path.
- CSS .sw-partial { color: #b45309; font-weight: 600; }  :root[data-mode="dark"] .sw-partial { color: #fbbf24; }
Acceptance: against the fixture, no sold entry has url https://focusworksedc.com/products/sideswipe-slim-edc-pen-titanium;
synthetic: product with 2 variants restocked in window, one later sold_out, stock_now lists the other → landed entry
has partialSold === 1 and no sold entry.

## Issue 4 — sold-out column is all gray

Change tagHtml + CSS (keep existing pill shape .sw-tag):
- Sold out (normal): text '\u2715 Sold out', class 'sw-tag sw-tag-sold'. New CSS (replace the later override at
  .sw-tag-sold): background: rgba(220,38,38,.10); border-color: rgba(220,38,38,.45); color: #b91c1c;
  dark: color #fca5a5; border-color rgba(252,165,165,.45); background rgba(252,165,165,.10).
- Sold out fast: text '\u26a1 Sold out fast', class 'sw-tag sw-tag-sold sw-tag-fast': solid background #b91c1c,
  border #b91c1c, color #fff (dark: background #dc2626, border #dc2626, color #fff).
- Sell-through time: in rowHtml for kind 'sold', when typeof g.sold_out_in_ms === 'number' and < 24h, emit
  '<span class="sw-sellfast">Sold out in ' + formatDuration(ms) + '</span>' (CSS: color #b91c1c; font-weight 600;
  dark #fca5a5); when >= 24h keep the plain 'Sold out in X' text.
- Keep .sw-row.is-sold .sw-name gray (title de-emphasised, badge carries the colour).
Acceptance: rowHtml of a sold row contains 'sw-tag-sold'; a fast one contains 'sw-tag-fast'; a sold row with
sold_out_in_ms = 3*3600000 contains 'sw-sellfast'.

## Issue 5 — Just landed must keep items that landed then sold out

Problem: a product that landed (new/restock in window) and then sold out leaves Just landed, so users never see the drop.
Change computeRecentGroups:
- A product (after blip suppression) goes to LANDED if it has at least one 'new' or 'restock' event in the window.
  The landed entry uses the LATEST new/restock event for detected_at, price, title; kind = 'new' if any 'new' in window else 'back'.
- If its latest event is sold_out and it is NOT inStock(url): set g.soldAfter = true, g.sold_at = that sold_out
  detected_at, g.sold_after_ms = sold_at - landed detected_at (>= 0). (Partial case handled by issue 3.)
- The same product ALSO goes to SOLD (as today) when its latest event is sold_out and not inStock(url).
- rowHtml for landed entries with soldAfter: badge gets extra class 'sw-tag-dim' (CSS: opacity .55; text-decoration:
  line-through), and right after the badge emit '<span class="sw-tag sw-tag-sold">\u2715 Sold out in ' +
  formatDuration(g.sold_after_ms) + '</span>'; the <li> gets class 'is-gone' (CSS: .sw-row.is-gone .sw-name { color:
  var(--ink-2); }).
- renderMakerMode: when concatenating landed + sold, skip a sold entry if a landed entry with the same url and
  soldAfter exists (no duplicates on maker pages).
Acceptance (synthetic): product with 'new' at T and sold_out at T+3h, not in stock_now → landed has it with kind 'new',
soldAfter true, sold_after_ms === 3*3600000; sold also has it. rowHtml contains 'sw-tag-dim' and 'Sold out in 3h'
(use whatever formatDuration returns for 3h — test against formatDuration's output style).

## Issue 6 — group uniquely serialised listings of one model

Problem: Magnus Pens lists each serialised pen separately ("PL-742-X: Clickshift™ "Mort"", "PL-743-X: ...", 12+).
Add pure functions:
- modelKey(makerSlug, title) → string. Steps on title:
  1. s = String(title).normalize('NFKC'); remove ™ ® ©; replace curly quotes with straight ones.
  2. Remove a LEADING SKU code: /^\s*[A-Za-z]{1,4}-\d{2,6}(?:-[A-Za-z0-9]{1,3})?\s*[:\-\u2013]?\s*/
  3. Remove serial patterns anywhere (case-insensitive): /#\s*\d+/g, /\bno\.?\s*\d+\b/gi, /\bs\/?n\s*:?\s*\d+/gi,
     /\bserial\s*(?:no\.?|number|#)?\s*:?\s*\d+/gi, /\b\d+\s*(?:of|\/)\s*\d+\b/gi
  4. Remove bare tokens of 4+ digits that are not years: /\b\d{4,}\b/g but keep 19xx/20xx (4 digits starting 19 or 20).
  5. Remove blem markers: /\*?\bblem(?:ish|ished)?\b\*?/gi
  6. Lowercase, replace every run of non [a-z0-9] chars with one space, trim.
  7. If the result is shorter than 3 chars, use step-6 normalisation of the ORIGINAL title instead (no stripping).
  Return (makerSlug || '') + '|' + s.
- modelDisplayTitle(title): steps 1–5 applied to the original-case title, then collapse whitespace, strip leading/trailing
  punctuation and stray quotes so 'PL-713-W: "Clickshift™ "Viking"' → 'Clickshift "Viking"' (balanced quotes; if the
  result has an odd number of '"' remove a leading lone '"'). Fall back to the original title if < 3 chars.
- groupSerialized(list) → new list. Bucket entries by kind + '|' + modelKey(makersOf(g) ||
  g.watch_id, g.title). Buckets with 1 entry pass through unchanged. Buckets with >= 2 become ONE entry:
  { serialGroup: true, items: [members sorted newest first], count: n, kind, soldAfter: every member soldAfter, goneCount: number of members with soldAfter, title: modelDisplayTitle(first.title),
    url: first.url, maker_slug, maker, watch_id, detected_at: newest member's, min_price: min of member prices
    (price.amount or min_price), max_price: max, fast: every member fast }.
  Keep the overall order = position of each bucket's newest member. Batch entries (g.batch) pass through untouched.
- Rendering: groupedListHtml(groups, cap) calls groupSerialized(groups) FIRST, then does its maker bucketing as now.
  rowHtml for a serialGroup entry: same row structure (maker label, title link to url), meta shows the tag, price
  'from $X' (or '$X' if min === max) + ' \u00b7 ' + count + ' listings' (plus ' \u00b7 <span class="sw-partial">' + goneCount + ' sold out</span>' when 0 < goneCount < count), time ago of newest. Directly after that <li>, emit
  '<li class="sw-more-li"><details class="sw-maker-more sw-serial"><summary>' + count + ' listings</summary><ul class="sw-list">'
  + member rows via rowHtml(member, { hideMaker: true }) + '</ul></details></li>'.
  This must also work inside the "+ N more from Maker" details (a serialGroup counts as one).
- Counts: page chips [data-sw-count="landed"/"sold"] and the homepage subtitle "N landed · M sold out" count
  groupSerialized(...) lengths (rows the user sees). forMaker and renderMakerMode stay ungrouped.
Acceptance:
- modelKey('magnus-pens','PL-742-X: Clickshift™ "Mort"') === modelKey('magnus-pens','PL-756-X: Clickshift™ "Mort" *BLEM*')
- modelKey('magnus-pens','PL-742-X: Clickshift™ "Mort"') !== modelKey('magnus-pens','PL-738-W : Clickshift™ "Shard"')
- modelKey('machinewise','ROTA 0484 - Pencil') === modelKey('machinewise','ROTA 0505 - Pencil') and !== ROTA 0502 - Twist
- Must NOT merge: 'LeadStream / Aluminum - 0.3mm' vs '... - 0.5mm' (spoke-design); 'Icon / Black (customize)' vs
  'Icon / Red (customize)'; 'Nottingham Tactical TiButton 360 ...' vs other TiButton titles; same title, different makers.
- modelDisplayTitle('PL-742-X: Clickshift™ "Mort"') === 'Clickshift "Mort"'.
- groupSerialized on 3 Mort entries + 1 Shard entry (same maker, same kind) → 2 entries, first has serialGroup true, count 3.
- Real-data check in test: over all distinct (maker, title) pairs in the fixture, the only multi-title groups are
  Magnus Pens (by model name) and MachineWise ROTA (Pencil / Twist). Print them in the test via t.diagnostic.

## Issue 7 — wrong access code shows no message (push-ui.js)

Symptom: in the Stock Watch alerts sheet, entering a wrong access code and tapping "Turn on alerts" (or "Save") looks
silent, although the Worker answers 403 {"error":"bad_access_code"} with proper CORS headers.
Root cause: the only place the message goes is statusP (p.alerts-status), which buildSheet() puts at the TOP of the
sheet, above the long maker list. The access-code field is at the BOTTOM. promptForAccessCode() re-renders the body,
sets statusP and then focuses the code input, which scrolls the (overflow-y:auto) sheet down to the field, so the message
is out of view. In addition every re-render path clears statusP (decideAndRender sets statusP.textContent = "" in the
picker path, and the async "Loading makers..." path re-renders later), so a message set before an async re-render is wiped.

Files: push-ui.js, restocks.css (alerts styles live there). ES5 style as in the file.
Changes:
7.1 Add module state next to accessCodeInput:  var accessCodeError = "";  var accessCodeErrorEl = null;  var rejectedCode = "";
7.2 renderPicker(): where the code field is built (inside if (!loadAccessCode())), after codeNote append
    <p class="alerts-code-error" id="alerts-code-error" role="alert"> whose textContent = accessCodeError and which is
    hidden (el.hidden = true) when accessCodeError is empty. Store it in accessCodeErrorEl (set accessCodeErrorEl = null
    at the same place accessCodeInput = null is set). Input gets aria-describedby "alerts-code-note alerts-code-error" and
    aria-invalid="true" while there is an error. If rejectedCode is non-empty, prefill accessCodeInput.value = rejectedCode.
    In the existing accessCodeInput "input" listener also clear the error: accessCodeError = ""; rejectedCode = "";
    hide accessCodeErrorEl; remove aria-invalid.
7.3 New function showAccessError(statusP, message): accessCodeError = message; statusP.textContent = message;
    if (accessCodeErrorEl && accessCodeErrorEl.isConnected) { textContent = message; hidden = false;
    accessCodeInput && accessCodeInput.setAttribute('aria-invalid','true');
    if (accessCodeErrorEl.scrollIntoView) accessCodeErrorEl.scrollIntoView({ block: 'nearest' }); }
7.4 promptForAccessCode(statusP, message, typedCode): clearAccessCode(); accessCodeError = message; rejectedCode = typedCode || "";
    re-render (as now), then showAccessError(statusP, message); focus the input and select() its text. The wrong code
    must NOT be written to localStorage (saveAccessCode stays only on result.ok). selectedMakers / retailersEnabled are
    module state and must not be reset, so the maker picks survive the re-render.
    Pass the typed code from doTurnOn and doSave (the local var code).
7.5 subscribeRequest(): a rejected fetch (network/CORS failure) resolves to { ok: false, status: 0, error: "network" }
    instead of rejecting. accessFailureMessage("network") returns
    "Couldn't reach the alerts server. Check your connection and try again."
7.6 doTurnOn catch and doSave: for too_many_attempts, access_code_not_configured and network, call
    showAccessError(statusP, friendly) (no re-render, no clearing of a saved code). In doTurnOn, for "network" also
    unsubscribe a fresh browser subscription like the bad_access_code path does (so the bell is not left on), i.e. treat
    err.dropped the same way. Other unexpected errors keep the existing statusP text.
7.7 Successful subscribe/save: accessCodeError = ""; rejectedCode = "".
7.8 Resync path (around "A rotated code must be cleared"): use accessCodeError = msg before decideAndRender and
    showAccessError(statusP, msg) after it, instead of only statusP.textContent.
7.9 CSS in restocks.css: .alerts-code-error { margin: 4px 0 0; font-size: 13px; font-weight: 600; color: #b91c1c; }
    :root[data-mode="dark"] .alerts-code-error { color: #fca5a5; }  .alerts-code-error[hidden] { display: none; }
Acceptance (verified with a jsdom harness outside the repo): mock fetch → 403 bad_access_code; after tapping Turn on with
code "wrong": .alerts-code-error is visible with "That access code isn't right. Check it and try again.", directly after the
code field; localStorage has no access code; the previously selected makers are still checked; typing in the field
hides the error. Same element shows the 429 / 503 / network messages.
Cache bust: push-ui.js ?v= to 20261214b wherever it is referenced (grep for "push-ui.js?v=").

## Cache busting
Bump restocks.js and restocks.css ?v= values to 20261214b in index.html and stock-watch/index.html, and
STOCK_ASSET_V in tools/build-maker-pages.mjs to "20261214b".

## Tests: tools/test-stock-watch.mjs
node:test + node:assert/strict, loads restocks.js via createRequire. Covers every acceptance bullet above (synthetic
fixtures built inline; real-data checks read tools/fixtures/stock-watch-2026-12-14.json (a frozen copy of data/restocks.json; same shape) with fs and nowMs = Date.parse('2026-12-14T18:10:00Z')).
Run: node --test tools/test-stock-watch.mjs tools/catalog-shrink.test.mjs
