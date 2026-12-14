# Stock Watch fixes: final spec

Repo: `machinedpens/machinedpens.github.io`. This is a static site on GitHub Pages with no build step.

**Scope**
- The "Just landed" and "Just sold out" feeds rendered by `restocks.js`. They appear in three places:
  - the homepage sheet
  - the `/stock-watch/` page
  - the generated maker and retailer pages
- The alerts sheet in `push-ui.js` (Issue 7 only).

**Code style**
- Plain ES5 browser JS: `var`, `function`, no arrow functions, no `let`/`const`, no template literals, no modules.
- Match the style of the file you edit.
- `Set` and `String.prototype.normalize` are already used in `restocks.js` and are allowed.

**Files the implementer may edit (each round lists its subset)**
- `restocks.js`: all feed logic and rendering.
- `restocks.css`: feed styles and alerts styles.
- `push-ui.js`: Issue 7 only.
- `tools/test-stock-watch.mjs`: new `node:test` file.
- Cache-bust version strings only, in:
  - `index.html`
  - `stock-watch/index.html`
  - `tools/build-maker-pages.mjs`
  - any other hand-written HTML that references `push-ui.js?v=`

**Do NOT touch**
- `data/`
- `tools/check-restocks.mjs`
- `tools/fixtures/`
- generated `makers/` or `retailers/` pages

---

## Data shapes (`data/restocks.json`)

**`data.restocks`**: array of events, newest first. Events are per VARIANT, so several events can share one `product_url`.

```
{ id, type: 'new'|'restock'|'sold_out',
  maker_slug,          // maker watch: maker slug; retailer watch: null
  maker,               // retailer watch: maker slug (may be missing)
  watch_id,
  product_name,        // "Title – Variant" (en dash U+2013)
  product,             // title
  product_url, detected_at (ISO), price: {amount, currency}, source_url,
  fast?: true, listed_at?, sold_out_in_ms?: number }
```

**`data.stock_now[watchId].items`**: the variants in stock now.

```
{ name, url, price, product, product_url, maker?, qty? }
```

**`data.watch`**: `[{ id, label, maker_slug?, retailer?, stock_label? }]`

**Internal "group" object.** `computeRecentGroups` returns one group object per product (keyed by `product_url || product_name`). The fields below are used by rendering. Fields added by this spec are marked NEW.

```
{ kind: 'new'|'back'|'sold', title, url, maker_slug, maker, watch_id, price, min_price,
  detected_at, options, wasNew, fast, listed_at, source_url, sold_out_in_ms,
  partialSold (NEW, landed only), soldAfter (NEW, landed only), sold_at (NEW), sold_after_ms (NEW),
  batch?, batchCount?, batchUrls? (NEW, batch only),
  serialGroup?, items?, count?, max_price?, goneCount? (NEW, Issue 6 only) }
```

---

## Changes vs. already-implemented work (branch diff, `restocks.js`)

The branch already has a first pass of §0, Issue 2, Issue 3, Issue 5 logic, part of the Issue 5 row rendering, and the Issue 3 partial note. Most of it is sound and stays. Fix these items, in the round given:

**Round 1**
- **C1. Hook placement is unsafe.**
  - Problem: the `module.exports` hook currently sits right after `var openState = {};`. Any top-level `var X = value` declared below it is never initialised under node (except `data` and `makersMap`, which `_setState` sets).
  - Fix: move the hook to immediately before the `// UI elements` comment, i.e. just before `var panel = document.getElementById('restocks-panel');`.
  - Before moving, check that no top-level statement above that point touches `document`, `window`, or `localStorage`. If one does, move that statement below the hook.
  - See §0.2.
- **C2. `escapeHtml` uses `document.createElement`.**
  - Under node this throws, so `rowHtml` cannot be tested.
  - It also does not escape quotes, although its output is used inside `href="..."` and `title="..."` attributes.
  - Replace it with the pure version in §0.3.
- **C3. Shadowed variable in the `events` filter callback.**
  - Inside the `d.restocks.filter(function (e) { var d = Date.parse(...) ... })` callback, `var d` shadows the data parameter `d`.
  - Rename the local to `t` (`var t = Date.parse(e.detected_at); if (isNaN(t) || t < cutoff) ...; suppressedKeys.has(key + '|' + t)`).
- **C4. Stub functions at the end of the file.**
  - `modelKey`, `modelDisplayTitle` and `groupSerialized` are stubs placed after `init()`.
  - Delete them. The real implementations (Issue 6, round 4) go directly below `productTitle()`.
  - Until round 4, keep the stubs, but move them directly below `productTitle()`.
- **C5. Add exports** `formatDuration`, `escapeHtml` and `tagHtml` to `module.exports` (tests need them).

**Round 2**
- **C6. `inStock(url)` rescans all of `stock_now` for every product.**
  - Build a lookup object once per `computeRecentGroups` call. See §3.
- **C7. `options` counts events, not variants.**
  - A variant restocked twice is counted twice.
  - Landed: `options` = number of DISTINCT `product_name` values among the land events.
  - Sold: `options` = number of DISTINCT `product_name` values among the sold events.
- **C8. Batch entries need member URLs.**
  - The batch collapse must record `batchUrls`, the member urls. `renderMakerMode` needs them to drop duplicates. See §5.
- **C9. `forMaker` must exclude `soldAfter` entries.**
  - The map page treats `forMaker` results as "currently available". See §5.

**Round 3**
- **C10. Do not strike through the dimmed badge.**
  - Keep the `tag.replace('class="', 'class="sw-tag-dim ')` approach, but `.sw-tag-dim` must NOT use `line-through`.
  - Reason: a struck-through "New" reads as "not new", which is wrong. The item was new and is now gone.
- **C11. `groupedListHtml` must NOT call `groupSerialized`.**
  - The draft said it should. Instead, the callers group first, so the counts and the rows match.
  - Also, `groupSerialized` must pass through entries that are already grouped. See §6.

Everything else in the diff stays as is:
- blip suppression
- the landed/sold split
- `partialSold`
- `soldAfter`, `sold_at`, `sold_after_ms`
- the `is-gone` row class
- the `sw-partial` meta
- removal of the "some options left" text
- the `renderMakerMode` URL dedupe

---

## 0. Testability refactor (round 1)

**0.1 Pure feed function.**
- `computeRecentGroups(d, nowMs)` reads only its arguments and returns `{ landed: [...], sold: [...] }`.
  - `d` is the restocks.json object.
  - `nowMs` replaces `Date.now()`.
- Keep the wrapper: `function recentGroups() { return computeRecentGroups(data, Date.now()); }`
- This is already done; keep it.

**0.2 Test hook.** Place this immediately before `// UI elements` (see C1):

```js
if (typeof module === 'object' && module && module.exports) {
  module.exports = {
    computeRecentGroups: computeRecentGroups,
    modelKey: modelKey,
    modelDisplayTitle: modelDisplayTitle,
    groupSerialized: groupSerialized,
    rowHtml: rowHtml,
    tagHtml: tagHtml,
    groupedListHtml: groupedListHtml,
    formatDuration: formatDuration,
    escapeHtml: escapeHtml,
    _setState: function (d, mm) { data = d; makersMap = mm || {}; }
  };
  return;
}
```

- Function declarations are hoisted, so the hook works even though they appear later.
- The early `return` keeps node away from the DOM code.
- Check that every helper reachable from `rowHtml` and `groupedListHtml` is DOM-free. That includes `timeAgo`, `isPreorder`, `makersOf`, `retailerWatch`, `priceText` and `makerDisplayName`. If one touches `document` or `window`, make it pure.
- Tests load the file with `createRequire(import.meta.url)('../restocks.js')`. There is no root `package.json`, so `.js` loads as CommonJS.

**0.3 Pure `escapeHtml`** (replaces the DOM version):

```js
function escapeHtml(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
```

**0.4 Constant.** `var BLIP_MS = 90 * 60000;` goes next to `RECENT_DAYS`. Already done.

**Acceptance**
- `node -e "require('./restocks.js')"` exits 0.
- `escapeHtml('a"<b>')` returns `'a&quot;&lt;b&gt;'`.
- The site still loads in a browser with no console errors.

---

## Issue 1: the maker is not obvious (round 3)

**Problem.** The maker appears as small gray text after the badge. In the "Titanium Wallet" row, the maker "Modern Fuel" took the user a minute to find.

**Decision.** Put a strong, uppercase maker label on its own line above the title. This is the familiar shop-card "brand over product name" pattern.

**Exact changes in `rowHtml(g, opts)`**

1. Build `labelHtml`. It is emitted only when `!opts.hideMaker`. Let `mk = makersOf(g)` and `rw = !g.maker_slug ? retailerWatch(g.watch_id) : null`.
   - If `mk` exists:
     `<a class="sw-maker-label" href="/makers/' + escapeHtml(mk.toLowerCase()) + '/">' + escapeHtml(makerDisplayName(mk)) + '</a>'`
   - Else if `rw` exists:
     `<a class="sw-maker-label" href="/retailers/' + escapeHtml(rw.id) + '/">' + escapeHtml(rw.label) + '</a> <span class="sw-retailer">Retailer</span>'`
   - Else: emit no label (empty string).
2. The `<li>` content order becomes:
   `labelHtml` + `<a class="sw-name" ...>` + `<p class="sw-meta">` + chevron.
3. Remove all four `sw-maker` / plain-name pushes from `parts` (the whole `if (!opts.hideMaker && rw && mk) ... else if ...` chain).
4. Keep the `@ Retailer` chip (`sw-at`) for rows where `rw && mk`. Keep it even when `hideMaker` is true.

**CSS** (`restocks.css`, add after the `.sw-name` rules):

```css
.sw-maker-label { position: relative; z-index: 1; display: inline-block; margin: 0 0 1px; font-size: 11.5px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--ink); text-decoration: none; }
.sw-maker-label:hover { text-decoration: underline; }
```

`z-index: 1` keeps the label clickable above the `.sw-name::after` full-row overlay. Leave the `.sw-maker` CSS in place, since other pages may use it.

**Acceptance**
- `rowHtml` for a `modern-fuel` row (makersMap `{ 'modern-fuel': 'Modern Fuel' }`):
  - contains `class="sw-maker-label"` with text `Modern Fuel`
  - the index of `sw-maker-label` is before the index of `class="sw-name"`
  - the output does not contain `class="sw-maker"` (followed by a quote)
- With `{ hideMaker: true }`: the output contains no `sw-maker-label`.
- Retailer row with maker (`maker_slug: null`, `maker: 'fellhoelter'`, `watch_id: 'monkey-edge'`, retailer watch in `data.watch`):
  - the label links to `/makers/fellhoelter/`
  - the meta contains `@ Monkey Edge`
- Retailer row without maker: the label links to `/retailers/<id>/` and the row contains `sw-retailer`.
- Visually, the label is clearly stronger than the old gray link and weaker than the title.

---

## Issue 2: existing items shown as "Back in stock" (round 2, logic already implemented)

**Problem.** "Fellhoelter TiBolt Pen - Brass Tumbled ISO" at Monkey Edge shows as "Back in stock" at the top of Just landed.

**Root cause (verified).**
- The item has been in the Monkey Edge catalog, available, since that watch was baselined on 2026-12-12T13:42Z. Because it was present at baseline, no `new` event exists.
- On 2026-12-13 it read unavailable for exactly one poll (`sold_out` at 20:15:58Z) and available again at the next poll (`restock` at 20:45:58Z).
- Blackside Customs Click Tank (eknives) shows the same pattern: `sold_out` 06:01Z, then `restock` 06:46Z.
- The checker already emits `new` for products it has never seen. The bug is that a one-poll availability blip is treated as real activity.

**Decision.**
- Drop a `sold_out` and `restock` pair of the same variant when they are at most 90 minutes apart.
- Polls run every 15 minutes, but GitHub cron often lands 30–45 minutes apart, so 90 minutes covers one missed or slow poll.
- Trade-off: a genuine sell-out that the maker restocks within 90 minutes is hidden. That is acceptable.

**Exact behaviour (keep the implemented code, apply C3)**
- Runs over ALL of `d.restocks`, before the window filter.
- For each `sold_out` event S, processed in ascending time order: find the earliest unused `restock` event R that has the same `product_url` AND the same `product_name`, with `0 < time(R) - time(S) <= BLIP_MS`. If found, mark R used and drop both S and R.
- Each restock cancels at most one sold_out.
- `new` events are never dropped.
- Classification is unchanged: a landed entry has kind `new` if any remaining in-window event of the product is `new`, otherwise `back`.

**Acceptance (unit tests)**
- **Synthetic:**
  - Only events are `sold_out` at t0 and `restock` at t0+30min → the product is in neither list.
  - `sold_out` at t0, then `restock` at t0+3h → landed entry with kind `back`.
  - `new` in window plus a later `restock` → kind `new`.
- **Fixture** (`tools/fixtures/stock-watch-2026-12-14.json`, `nowMs = Date.parse('2026-12-14T18:10:00Z')`):
  - no landed or sold entry has title `Fellhoelter TiBolt Pen - Brass Tumbled ISO`
  - no landed entry has a title containing `Click Tank` with kind `back`

---

## Issue 3: partly sold-out product shown as "Sold out" (round 2, logic mostly implemented)

**Problem.**
- "Sideswipe Slim EDC Pen - Titanium" had ONE variant sell out (Stonewashed / Energel / Ultem, 2026-12-14T13:45Z).
- Other variants are still in `data.stock_now`.
- It was shown with a "Sold out" badge plus "some options left".

**Decision.**
- A product with any variant in stock is NOT sold out, so it never appears in Just sold out.
- If the product is in Just landed, that row gets an amber "N option(s) sold out" note.
- If the product has no landing in the window, it shows only in the in-stock section.
- Reason: the column titles and counts then mean exactly what they say.

**Exact changes in `computeRecentGroups`**
- Build the lookup once, before the per-product loop (C6):
  ```js
  var inStockUrls = {};
  Object.keys(d.stock_now || {}).forEach(function (wid) {
    var snap = d.stock_now[wid];
    (snap && Array.isArray(snap.items) ? snap.items : []).forEach(function (it) {
      if (it.product_url) inStockUrls[it.product_url] = true;
    });
  });
  ```
  Then `stock = !!(url && inStockUrls[url])`. Delete the old `inStock()` function.
- If the latest event is `sold_out` and `stock` is true, the product is NOT pushed to `sold`. Already implemented.
- `partialSold` on a landed entry:
  - When `stock` is true: the number of distinct `product_name` values whose latest in-window event is `sold_out`. Already implemented.
  - Otherwise: 0.
- `rowHtml`: for kind `new`/`back` with `g.partialSold > 0`, push into `parts`, after the price:
  `'<span class="sw-partial">' + n + (n === 1 ? ' option' : ' options') + ' sold out</span>'`. Already implemented.
- The old "some options left" path stays removed.

**CSS**

```css
.sw-partial { color: #b45309; font-weight: 600; }
:root[data-mode="dark"] .sw-partial { color: #fbbf24; }
```

**Acceptance**
- Fixture: no sold entry has url `https://focusworksedc.com/products/sideswipe-slim-edc-pen-titanium`.
- Synthetic setup:
  - one product with variants A and B, both `restock` in window
  - A later `sold_out`
  - `stock_now` lists B
  
  Expected:
  - the landed entry has `partialSold === 1` and `soldAfter === false`
  - there is no sold entry
  - `rowHtml` contains `1 option sold out`
- Synthetic: same product, but A was restocked twice → landed `options === 2` (distinct variants, C7).

---

## Issue 4: the sold-out column is all gray (round 3)

**Problem.** Every Just sold out badge is a gray outline, so you cannot tell at a glance what happened.

**Decision.**
- Use red for sold out: a tinted pill for normal sell-outs and a solid red pill for "sold out fast".
- Highlight sell-through times under 24 hours.
- The title stays gray, and the badge carries the colour.
- Keep the `✕` glyph in both badges. Do not use emoji, because they render inconsistently on solid backgrounds.

**`tagHtml`**
- Text and classes are unchanged (`'\u2715 Sold out'` → `sw-tag sw-tag-sold`; `'\u2715 Sold out fast'` → `sw-tag sw-tag-sold sw-tag-fast`).
- Only the CSS changes.

**CSS**
- Delete these existing rules:
  - the early `.sw-tag-sold { background: var(--line); color: var(--ink-2); }`
  - the later `.sw-tag-sold { background: transparent; ... }`
  - `.sw-tag-fast { ... }`
  - `:root[data-mode="dark"] .sw-tag-fast { ... }`
- In the "2) Badges by urgency" block, add these in this order:

```css
.sw-tag-sold { background: rgba(220,38,38,.10); border-color: rgba(220,38,38,.45); color: #b91c1c; }
:root[data-mode="dark"] .sw-tag-sold { background: rgba(252,165,165,.10); border-color: rgba(252,165,165,.45); color: #fca5a5; }
.sw-tag-sold.sw-tag-fast { background: #b91c1c; border-color: #b91c1c; color: #fff; }
:root[data-mode="dark"] .sw-tag-sold.sw-tag-fast { background: #dc2626; border-color: #dc2626; color: #fff; }
.sw-sellfast { color: #b91c1c; font-weight: 600; }
:root[data-mode="dark"] .sw-sellfast { color: #fca5a5; }
```

Keep `.sw-row.is-sold .sw-name { color: var(--ink-2); font-weight: 500; }`.

**`rowHtml`: sell-through text.** For kind `sold`, `!g.fast`, and a finite `g.sold_out_in_ms >= 0`:
- If `< 86400000`: push `'<span class="sw-sellfast">Sold out in ' + formatDuration(ms) + '</span>'`.
- Otherwise: push the plain text `'Sold out in ' + formatDuration(ms)` (as today).

**Acceptance**
- A sold row contains `sw-tag-sold`.
- A fast sold row contains `sw-tag-fast`.
- A sold row with `sold_out_in_ms = 3 * 3600000` contains `sw-sellfast` and `'Sold out in ' + formatDuration(3 * 3600000)`.
- A sold row with `sold_out_in_ms = 2 * 86400000` contains `Sold out in 2d` and no `sw-sellfast`.

---

## Issue 5: Just landed must keep items that landed and then sold out (round 2 logic, round 3 rendering)

**Problem.**
- A product that landed in the window and then sold out left Just landed.
- Example: 11 Magnus "Mort" listings were `new` and sold about 1.5 hours later. Users never saw the drop.

**Decision.**
- Just landed lists every product that landed in the window, whether or not it is still available.
- Landed-then-gone rows keep their badge, dimmed, and add a red "Sold out in X" pill.
- The same product also appears in Just sold out, which keeps that column complete.
- The order stays chronological by landing time.
- Out of scope: fast sold-outs that have no `new` or `restock` event (listed and gone between two polls) stay only in Just sold out.

**Logic (already implemented, keep)**
- A product goes to LANDED if, after blip suppression, it has at least one `new` or `restock` event in the window.
  - The entry uses the latest land event for `title`, `url`, `price`, `detected_at`, `fast`, `listed_at` and `source_url`.
  - `min_price` is the minimum over the land events.
  - `kind` is `new` if any in-window event is `new`, else `back`.
- The product ALSO goes to SOLD when its latest event is `sold_out` and `!stock`. In that case the landed entry gets:
  - `soldAfter = true`
  - `sold_at = latest.detected_at`
  - `sold_after_ms = max(0, sold_at - landed.detected_at)`

**Rendering (`rowHtml`) for kind `new`/`back` with `g.soldAfter`**
- Already implemented:
  - `tag = tag.replace('class="', 'class="sw-tag-dim ')`
  - then `tag += ' <span class="sw-tag sw-tag-sold">\u2715 Sold out in ' + formatDuration(g.sold_after_ms) + '</span>'`
  - the `<li>` gets class `is-gone`
- For `serialGroup` entries this text differs; see §6.

**CSS**

```css
.sw-tag-dim { opacity: .55; }
.sw-row.is-gone .sw-name { color: var(--ink-2); }
```

**`renderMakerMode`**
- Keep the implemented dedupe: drop a sold entry whose `url` matches a landed entry with `soldAfter`.
- Also drop a sold BATCH entry when every url in its `batchUrls` matches a landed `soldAfter` entry.
- In the batch collapse in `computeRecentGroups`, add `batchUrls: batch.map(function (g) { return g.url; })` to the batch object (C8).
- The rest of `renderMakerMode` changes in §6.

**`forMaker`** (C9)
- Filter `groups.landed` with `g.maker_slug === slug && !g.soldAfter`.
- Everything else is unchanged.

**Acceptance (synthetic)**
- Product with `new` at T and `sold_out` at T+3h, not in `stock_now`. Then:
  - landed has it with `kind === 'new'`, `soldAfter === true`, `sold_after_ms === 3 * 3600000`
  - sold also has it
  - its `rowHtml` contains `sw-tag-dim`, `is-gone`, and `'Sold out in ' + formatDuration(3 * 3600000)`
- `forMaker` excludes `soldAfter` entries. Test this by inspection or by a small refactor; a manual check is acceptable.
- Fixture: at least one landed entry with `maker_slug === 'magnus-pens'` has `soldAfter === true`.

---

## Issue 6: group uniquely serialised listings of one model (round 4)

**Problem.**
- Magnus Pens lists each serialised pen separately: `PL-742-X: Clickshift™ "Mort"`, `PL-743-X: …`, and so on. That makes 12+ rows for one model.
- MachineWise does the same: `ROTA 0484 - Pencil`, `ROTA 0505 - Pencil`, …

**Decision.**
- Derive a model key by stripping SKU prefixes, serial numbers and BLEM markers.
- Merge rows only when at least 2 entries share the same kind, watch, maker and model key.
- The rules are deliberately narrow, because a wrong merge hides products. The fixture test guards them.

**Placement.** Put `modelKey`, `modelDisplayTitle` and `groupSerialized` directly below `productTitle()`.

### `modelKey(makerSlug, title)`

Apply these steps to the title, in this order:

1. `s = String(title || '')`.
   - Remove `™ ® ©` (`/[\u2122\u00ae\u00a9]/g`) FIRST, because NFKC would turn `™` into "TM".
   - Replace curly quotes with straight ones (`/[\u201c\u201d\u201e\u2033]/g` → `"`, `/[\u2018\u2019]/g` → `'`).
   - Then apply `s = s.normalize('NFKC')` inside try/catch.
2. Remove a LEADING SKU code. The regex is case-sensitive (uppercase only), so a word like "Bolt-25" is not affected:
   `s = s.replace(/^\s*[A-Z]{1,4}-\d{2,6}(?:-[A-Za-z0-9]{1,3})?\s*[:\-\u2013]?\s*/, '');`
3. Remove serial patterns anywhere:
   `/#\s*\d+/g`, `/\bno\.?\s*\d+\b/gi`, `/\bs\/?n\s*:?\s*\d+/gi`, `/\bserial\s*(?:no\.?|number|#)?\s*:?\s*\d+/gi`, `/\b\d+\s*(?:of|\/)\s*\d+\b/gi`
4. Remove bare serial numbers:
   - `/\b0\d{3,}\b/g`: 4+ digits with a leading zero, e.g. `0484`.
   - `/\b\d{5,}\b/g`: 5+ digits.
   - Do NOT remove other 4-digit numbers. Alloys such as `6061` and `7075` and years must stay distinct.
5. Remove BLEM markers: `/\*?\bblem(?:ish|ished)?\b\*?/gi`.
6. Lowercase, replace every run of characters outside `[a-z0-9]` with one space, then trim.
7. If the result is shorter than 3 characters, use step 6 applied to the ORIGINAL title instead (no stripping).

Return `(makerSlug || '') + '|' + s`.

### `modelDisplayTitle(title)`

1. Apply steps 1–5 to the original-case title. Skip the NFKC part of step 1.
2. Collapse whitespace runs to one space.
3. Trim leading and trailing characters in the set `[\s:\-\u2013,]`.
4. If the number of `"` characters is odd:
   - if the string starts with `"`, remove that first character;
   - otherwise, remove all `"` characters.
5. Trim again.
6. If the result is shorter than 3 characters, return the original title.

Examples:
- `'PL-742-X: Clickshift™ "Mort"'` → `'Clickshift "Mort"'`
- `'PL-747-X: Clickshift™ "Mort" *BLEM*'` → `'Clickshift "Mort"'`
- `'PL-713-W: "Clickshift™ "Viking"'` → `'Clickshift "Viking"'`
- `'ROTA 0484 - Pencil'` → `'ROTA - Pencil'`

### `groupSerialized(list)`

Returns a NEW array and does not mutate its input.

1. Entries with `g.batch` or `g.serialGroup` pass through unchanged. This makes the function idempotent.
2. Every other entry is bucketed by:
   `g.kind + '|' + (g.watch_id || '') + '|' + modelKey(makersOf(g) || g.watch_id, g.title)`
3. A bucket with 1 entry passes through unchanged.
4. A bucket with 2 or more entries becomes ONE entry. Members are sorted newest first; `first` is the newest member.

   ```
   { serialGroup: true, kind: first.kind, items: members, count: n,
     title: modelDisplayTitle(first.title),
     url: first.source_url || first.url, source_url: first.source_url || null,
     maker_slug: first.maker_slug, maker: first.maker || null, watch_id: first.watch_id,
     detected_at: first.detected_at, price: null, options: n,
     min_price, max_price,          // over member prices: typeof m.min_price === 'number' ? m.min_price : (m.price && m.price.amount); ignore non-numbers and <= 0; null if none
     wasNew: some member wasNew, fast: every member fast,
     soldAfter: every member soldAfter, goneCount: number of members with soldAfter,
     sold_out_in_ms: min of numeric member sold_out_in_ms, else null,
     listed_at: null, partialSold: 0 }
   ```

5. Output order: each output item (a passthrough entry or a group) is placed at the position of its newest member in the input. The input is sorted newest first, so this is first-occurrence order.

### Rendering a `serialGroup` in `rowHtml(g, opts)`

The row structure is the same as a normal row: label (unless `hideMaker`), `.sw-name` link to `g.url`, meta, chevron. The meta parts, in order:

1. **Tag.**
   - Use the normal `tagHtml(g, preorder)`.
   - If `g.soldAfter` (all members gone) and kind is `new`/`back`: dim the tag as in Issue 5, then add `' <span class="sw-tag sw-tag-sold">\u2715 All sold out</span>'`. Do NOT use `sold_after_ms` for groups.
2. **Price.**
   - Start with `'<span class="sw-price">'`.
   - Then add, if `min_price` exists: `'from ' + priceText({amount: min_price})`, or just `priceText({amount: min_price})` when `min_price === max_price`. Follow it with `' \u00b7 '`.
   - Then add `count + ' listings</span>'`.
3. **Gone count.** If `0 < goneCount < count`: `'<span class="sw-partial">' + goneCount + ' sold out</span>'`.
4. **`@ Retailer` chip**, same rule as normal rows.
5. **Sell-through.** For kind `sold`, apply the Issue 4 "Sold out in" rule using `g.sold_out_in_ms`.
6. **Time.** The `<time>` of `g.detected_at`.

The row class is `sw-row` plus `is-sold` / `is-gone` by the same rules as a normal row.

Immediately after that `</li>`, `rowHtml` appends a disclosure row. So `rowHtml` returns TWO `<li>` elements for groups.

```
'<li class="sw-more-li"><details class="sw-maker-more sw-serial"><summary>All ' + count + ' listings</summary><ul class="sw-list">'
+ each member: rowHtml(member, { hideMaker: true })
+ '</ul></details></li>'
```

This works unchanged inside the "+ N more from Maker" details, where a group counts as one entry.

### Wiring (C11)

**`groupedListHtml`**
- Does NOT call `groupSerialized`.

**`renderPageMode`**
- After the favourites and search filters:
  - `landed = groupSerialized(landed); sold = groupSerialized(sold);`
- Then render with `groupedListHtml`.
- The chip counts `[data-sw-count="landed"]` and `[data-sw-count="sold"]` use these grouped lengths.

**`renderHomepageMode`**
- After `byFav`: `landed = groupSerialized(landed); sold = groupSerialized(sold);`
- The count badge and the subtitle `N landed · M sold out · 3d` use the grouped lengths.

**`renderMakerMode`**
- After the dedupe and the sort, apply `all = groupSerialized(all)` before `listHtml`.

**`forMaker`**
- Stays ungrouped.

**CSS**

```css
.sw-serial > summary { margin-top: 2px; }
```

The existing `.sw-maker-more` styles cover the rest.

### Acceptance

**`modelKey` merges**
- `modelKey('magnus-pens','PL-742-X: Clickshift™ "Mort"') === modelKey('magnus-pens','PL-747-X: Clickshift™ "Mort" *BLEM*')`
- `modelKey('magnus-pens','PL-742-X: Clickshift™ "Mort"') !== modelKey('magnus-pens','PL-738-W : Clickshift™ "Shard"')`
- `modelKey('magnus-pens','PL-743-W :  Clickshift™ "Double Hex"') !== modelKey('magnus-pens','PL-755-V:  Clickshift™ "Small Frag"')`
- `modelKey('machinewise','ROTA 0484 - Pencil') === modelKey('machinewise','ROTA 0505 - Pencil')`
- `modelKey('machinewise','ROTA 0484 - Pencil') !== modelKey('machinewise','ROTA 0502 - Twist')`

**Must NOT merge (spoke-design)**
- `LeadStream / Aluminum - 0.3mm` vs `LeadStream / Aluminum - 0.5mm`
- `Icon / Black (customize)` vs `Icon / Red (customize)`
- `Axle / Aluminum (select color)` vs `Axle S / Aluminum (select color)`

**Must NOT merge (other makers)**
- `Widget - 6061 Aluminum` vs `Widget - 7075 Aluminum`
- The same title under two different maker slugs.

**`modelDisplayTitle`**
- Produces all four examples above exactly.

**`groupSerialized`**
- Input: 3 Mort entries + 1 Shard entry, same maker, watch and kind.
  - Output: 2 entries.
  - The first has `serialGroup === true` and `count === 3`.
  - The input array is unchanged.
- `groupSerialized(groupSerialized(x))` has the same length as `groupSerialized(x)`.
- Batch entries pass through.

**`rowHtml` of a group**
- Contains `sw-serial`, `All 3 listings`, and `3 listings`.
- Contains exactly 3 `rowHtml` member rows inside the details.
- When every member has `soldAfter`, contains `All sold out`.

**Fixture check**
- Over all distinct `(makersOf(g) || watch_id, title)` pairs in the landed and sold entries of the fixture, find model keys shared by 2 or more distinct titles.
- The set of maker slugs involved must be a subset of `{'magnus-pens','machinewise'}`.
- Print every such group via `t.diagnostic`, so a human can review it.
- Check the two tactile-turn Roswell titles and the nottingham-tactical TiButton titles if they are present.

---

## Issue 7: a wrong alerts access code shows no message (round 5, `push-ui.js` + `restocks.css`)

**Symptom.**
- The user enters a wrong access code and taps "Turn on alerts" or "Save". The page looks silent.
- The Worker answers 403 `{"error":"bad_access_code"}`, and the CORS headers are present.
- The same happens for:
  - 429 `too_many_attempts`
  - 503 `access_code_not_configured`
  - network failures

**Root cause.**
- All messages go to `statusP` (`p.alerts-status`). `buildSheet()` places it at the TOP of the scrollable sheet, above the long maker list.
- The access-code field and the action buttons are at the BOTTOM.
- `promptForAccessCode()` re-renders the body, sets `statusP`, and then focuses the input. Focusing scrolls the sheet down, so the message is off-screen.
- Every picker re-render also clears `statusP` (`decideAndRender` sets it to `""`), so a message set before a re-render is lost.

**Decision.**
- Add a persistent inline error element directly above the action buttons. When the access-code field is shown, that is directly under the field.
- Keep the error text in module state, so `renderPicker()` redraws it after any re-render.
- Every failure from `doTurnOn` or `doSave` goes there, so the message appears next to the button the user just tapped.

### Exact changes

**7.1 Module state.** Add these next to `var accessCodeInput = null;`:

```js
var formError = "";        // message shown in the inline error
var formErrorEl = null;    // current <p class="alerts-form-error">
var rejectedCode = "";     // last refused code, to prefill the field
```

**7.2 `renderPicker()` changes**
- **Reset.** Where `accessCodeInput = null;` is set, also set `formErrorEl = null;`.
- **Prefill.** When the code field is built and `rejectedCode` is non-empty, set `accessCodeInput.value = rejectedCode`.
- **Create the error element.** Just before the `actions` div is appended to `body` (after `codeNote` when the field is shown), create:
  `formErrorEl = <p class="alerts-form-error" id="alerts-form-error" role="alert">`
  - Set `textContent = formError` and `hidden = !formError`.
  - Append it.
- **Input ARIA.** When the field exists:
  - `accessCodeInput.setAttribute("aria-describedby", "alerts-code-note alerts-form-error")`
  - if `formError` is set: `accessCodeInput.setAttribute("aria-invalid", "true")`
- **Typing clears the error.** In the existing `accessCodeInput` `"input"` listener, before `updateActions()`, call `clearFormError()`.

**7.3 New helpers**

```js
function clearFormError() {
  formError = ""; rejectedCode = "";
  if (formErrorEl) { formErrorEl.textContent = ""; formErrorEl.hidden = true; }
  if (accessCodeInput) accessCodeInput.removeAttribute("aria-invalid");
}
function showFormError(statusP, message, isCodeProblem) {
  formError = message;
  if (formErrorEl && formErrorEl.isConnected) {
    statusP.textContent = "";               // no stale/duplicate message at the top
    formErrorEl.textContent = message;
    formErrorEl.hidden = false;
    if (isCodeProblem && accessCodeInput) accessCodeInput.setAttribute("aria-invalid", "true");
    if (formErrorEl.scrollIntoView) formErrorEl.scrollIntoView({ block: "nearest" });
  } else {
    statusP.textContent = message;
    if (statusP.scrollIntoView) statusP.scrollIntoView({ block: "nearest" });
  }
}
```

**7.4 `promptForAccessCode(statusP, message, typedCode)`**
1. `clearAccessCode();`
2. `formError = message;`
3. `rejectedCode = typedCode || "";`
4. Re-render as now with `decideAndRender`. The field is now shown, because no code is saved.
5. If `accessCodeInput` exists: `accessCodeInput.focus(); accessCodeInput.select();`
6. `showFormError(statusP, message, true)`.

Steps 5 and 6 must run in that order, so the final scroll shows the error.

Constraints:
- The wrong code is NEVER saved. `saveAccessCode` is still called only on `result.ok`.
- `selectedMakers` and `retailersEnabled` are module state and must not be reset. The maker picks survive the re-render. Do not call `applyInitialSelection` here.
- `doTurnOn` and `doSave` pass their local `code` as `typedCode`.

**7.5 `subscribeRequest()`**
- Append `.catch(function () { return { ok: false, status: 0, error: "network" }; })` to the fetch chain, so a network or CORS failure resolves instead of rejecting.
- `accessFailureMessage("network")` returns `"Couldn't reach the alerts server. Check your connection and try again."`.

**7.6 `doTurnOn`**
- At the start of an attempt, after the empty-code check, call `clearFormError()` but keep the typed value. So `clearFormError` must not clear the input's value. It doesn't: it only resets state and the element.
- The empty-code message `"Enter the access code."` uses `showFormError(statusP, msg, true)`.
- **Any non-ok subscribe result.** Unsubscribe `got.sub`, ignoring errors, and throw with `err.accessError = result.error || ""` and `err.dropped = true`.
  - This applies to all error types, not only `bad_access_code`.
  - Reason: the server did not store the subscription, so leaving the browser subscription would make the bell look on at the next visit.
- **In `.catch(err)`:**
  - If `err.dropped`: `currentSubscription = null; isSubscribed = false; updateBell();`.
  - `bad_access_code` → `promptForAccessCode(statusP, accessFailureMessage("bad_access_code"), code); return;`
  - Otherwise, determine `friendly`:
    - `accessFailureMessage(err.accessError)`, or
    - if `err.name === "TypeError"` and `/fetch|network|load failed/i.test(err.message)`, use `accessFailureMessage("network")`.
  - If `friendly` is set: `showFormError(statusP, friendly, err.accessError === "too_many_attempts"); return;`
  - Permission messages (`"Alerts are blocked for this site…"` and `"Alerts were not allowed."`) also go through `showFormError(statusP, msg, false)` instead of `statusP.textContent`.
  - Other errors (not `"Permission not granted"`): `showFormError(statusP, "Couldn't turn on alerts: " + err.message, false)`.
- **On success:** set `formError = ""; rejectedCode = "";` BEFORE the re-render.

**7.7 `doSave`**
- Call `clearFormError()` at the start of an attempt.
- `"Enter the access code."` uses `showFormError(statusP, msg, true)`.
- Non-ok results:
  - `bad_access_code` → `promptForAccessCode(statusP, msg, code)`. Keep the browser subscription, as now.
  - `too_many_attempts`, `access_code_not_configured` or `network` → `showFormError(statusP, friendly, false)`. Do not re-render and do not clear a saved code.
- The `.catch` uses `showFormError(statusP, "Couldn't save: " + err.message, false)`.
- On success: set `formError = ""; rejectedCode = "";` before any re-render.

**7.8 Background resync path** (the "A rotated code must be cleared…" block)
- After `clearAccessCode()`, set `formError = accessFailureMessage("bad_access_code")`.
- Call `decideAndRender(statusP, body)`.
- Then call `showFormError(statusP, formError, true)`.
- This replaces `statusP.textContent = …`.

**7.9 Reset on close.** In `closeSheet()`, set `formError = ""; rejectedCode = ""; formErrorEl = null;`.

**7.10 CSS** (`restocks.css`, alerts block):

```css
.alerts-form-error { margin: 8px 0 0; font-size: 14px; font-weight: 600; color: #b91c1c; }
:root[data-mode="dark"] .alerts-form-error { color: #fca5a5; }
.alerts-form-error[hidden] { display: none; }
.alerts-code-input[aria-invalid="true"] { border-color: #b91c1c; }
:root[data-mode="dark"] .alerts-code-input[aria-invalid="true"] { border-color: #fca5a5; }
```

### Acceptance

Verified by the coordinator with a jsdom harness outside the repo, using a mocked `fetch`, `Notification`, `serviceWorker` and `pushManager`.

1. **403 on Turn on.**
   - Setup: pick 2 makers, type `wrong`, tap Turn on; the mocked fetch returns 403 `bad_access_code`.
   - `.alerts-form-error` is visible (not `hidden`) with the text `That access code isn't right. Check it and try again.`
   - Its `previousElementSibling` is `#alerts-code-note`.
   - The input has ``aria-invalid="true"` and the value `wrong`.
   - `localStorage.getItem("machinedpens-push-access-code")` is `null`.
   - The same 2 makers are still checked.
   - `statusP` (`.alerts-status`) is empty.
2. **Typing clears the error.** Typing one character into the field:
   - hides `.alerts-form-error`
   - removes `aria-invalid`
3. **429 on Turn on.** Fetch returns 429 `too_many_attempts`.
   - The same element shows `Too many tries from this network. Wait about an hour and try again.`
   - The browser subscription mock had `unsubscribe()` called.
   - The bell is not `is-on`.
4. **503 on Turn on.** Fetch returns 503 `access_code_not_configured`. The element shows `Alerts aren't accepting sign-ups right now.`
5. **Network failure on Turn on.** Fetch rejects with `TypeError("Failed to fetch")`.
   - The element shows `Couldn't reach the alerts server. Check your connection and try again.`
   - No text starts with `Couldn't turn on alerts: Failed to fetch`.
6. **Save while subscribed.**
   - Setup: a saved code exists, the user is subscribed, and Save gets 403. Then:
     - the saved code is removed
     - the field appears
     - the error is shown under it
     - `currentSubscription` is kept, so the bell stays on
   - When Save gets 429 instead:
     - the error is shown above the buttons
     - the saved code is kept
     - the field does not appear
7. **Success after a failure.**
   - After a failure, a correct code with fetch 200 hides the error.
   - `statusP` shows `Alerts are on for 2 makers.`
   - The code is saved.
8. **Close and reopen.** Closing and reopening the sheet shows no stale error.

---

## Cache busting (last round)

Use version string `20261214b` everywhere below. Change only the version strings, nothing else in these files.

- `index.html`: the `restocks.js?v=…` and `restocks.css?v=…` values.
- `stock-watch/index.html`: the same two values.
- `tools/build-maker-pages.mjs`: `STOCK_ASSET_V = "20261214b"`.
  - Do NOT regenerate `makers/` or `retailers/` pages. The deploy workflow does that.
- `push-ui.js?v=`: run `grep -rn "push-ui.js?v=" --include=*.html --include=*.mjs .` (excluding `makers/` and `retailers/`) and update each hit in a hand-written file.
  - If `tools/build-maker-pages.mjs` emits the `push-ui.js` tag through a separate constant, update that constant too.

**Acceptance**
- `grep -rn "20261214b"` finds all the edits above.
- No old version string remains in the edited lines.

---

## Tests: `tools/test-stock-watch.mjs` (written incrementally: rounds 1–4)

**Setup**
- Use `node:test` and `node:assert/strict`.
- Load the module with `const sw = createRequire(import.meta.url)('../restocks.js');`.
- Read the fixture with `fs.readFileSync(new URL('./fixtures/stock-watch-2026-12-14.json', import.meta.url))`.
- Set `NOW = Date.parse('2026-12-14T18:10:00Z')`.

**Helpers (in the test file)**
- `ev(type, url, variant, iso, extra)` builds an event:
  - `product = 'P ' + url`
  - `product_name = product + ' \u2013 ' + variant`
  - `maker_slug = 'mk'`, `watch_id = 'mk'`
  - `price = {amount: 100, currency: 'USD'}`
  - then merges in `extra`
- `dataset(events, stockNow)` returns `{ restocks: events sorted newest first, stock_now: stockNow || {}, watch: [{id:'mk', label:'MK', maker_slug:'mk'}] }`.
- Call `sw._setState(d, makersMap)` before any `rowHtml` or `groupedListHtml` call.

**Required test cases** (one `test()` each, named after the issue):
1. **§0**
   - The module loads.
   - `escapeHtml` escapes quotes.
   - `computeRecentGroups({}, NOW)` returns empty lists.
2. **Issue 1**: all acceptance bullets.
3. **Issue 2**: 3 synthetic cases, plus the fixture TiBolt and Click Tank checks.
4. **Issue 3**: the fixture Sideswipe check, plus the synthetic partial and distinct-options cases.
5. **Issue 4**: all 4 bullets.
6. **Issue 5**: the synthetic landed-then-sold case and the fixture Magnus `soldAfter` check.
7. **Issue 6**: every `modelKey` / `modelDisplayTitle` / `groupSerialized` / `rowHtml` bullet, plus the fixture model-key check with `t.diagnostic`.
8. **Regression (fixture)**
   - `computeRecentGroups(fixture, NOW)` returns arrays.
   - Every entry has a `kind` in `{new, back, sold}`, a `title` string, and a parseable `detected_at`.
   - Both lists are sorted newest first.
   - No url appears twice in `landed`.

**Run**
```
node --test tools/test-stock-watch.mjs tools/catalog-shrink.test.mjs
```
All tests must pass on Node 24. Issue 7 is verified by the coordinator, not in this file.

---

## Implementation order

Each round is one Aider session. Edit ONLY the listed files. Run the test command at the end of every round from round 1 on.

| Round | Sections | Files allowed |
|---|---|---|
| 1 | §0 plus C1–C5 (hook move, pure `escapeHtml`, `t` rename, stubs moved below `productTitle`, exports); create the test file with §0 tests | `restocks.js`, `tools/test-stock-watch.mjs` |
| 2 | Issues 2, 3, 5 logic plus C6–C9 (in-stock lookup, distinct options, `batchUrls`, maker-page batch dedupe, `forMaker` filter); tests for Issues 2, 3, 5 (logic parts) and the regression test | `restocks.js`, `tools/test-stock-watch.mjs` |
| 3 | Issue 1 (maker label), Issue 4 (red sold badges, `sw-sellfast`), Issue 5 rendering plus C10 (`.sw-tag-dim` without line-through, `is-gone` CSS), Issue 3 `.sw-partial` CSS; tests for Issues 1, 4, 5 (`rowHtml` parts) | `restocks.js`, `restocks.css`, `tools/test-stock-watch.mjs` |
| 4 | Issue 6: real `modelKey`, `modelDisplayTitle`, `groupSerialized`, serial-group rendering, wiring in page, homepage and maker modes plus C11; `.sw-serial` CSS; Issue 6 tests | `restocks.js`, `restocks.css`, `tools/test-stock-watch.mjs` |
| 5 | Issue 7 (7.1–7.10) | `push-ui.js`, `restocks.css` |
| 6 | Cache busting | `index.html`, `stock-watch/index.html`, `tools/build-maker-pages.mjs`, other hand-written HTML found by the grep |

After round 6, the coordinator does three checks:
- runs the full test command
- runs the jsdom Issue 7 harness
- loads `/`, `/stock-watch/` and one maker page in a browser, checking for no console errors and that the counts in the homepage subtitle match the rows shown