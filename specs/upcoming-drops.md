# Upcoming Drops

Implementation spec for other agents. Docs only. Do not add `data/drops.json`, do not edit `makers.json`, `map.js`, `index.html`, or `style.css` while implementing this document itself.

The four drops in [Seed examples](#seed-examples-spec-only) are examples of the schema. They are not approved data. Do not copy them into a data file.

## How the site works today

The map is a static GitHub Pages site. Files sit at the repository root. An empty `.nojekyll` is required so Pages serves the files as-is. There is no server and no database.

| Path | Role |
| --- | --- |
| `index.html` | One document for the whole map. Header theme picker, discovery bar, map, maker card, timeline, favorites, Filters drawer, GoatCounter loader. |
| `map.js` | All map behavior. One IIFE. Loads JSON with `d3.json`, draws the map, list, card, filters, favorites, and deep links. |
| `style.css` | Layout and every theme. Tokens live on `:root` and `[data-theme="…"]`. |
| `makers.json` | Maker records plus curated `lists`. This file is at the **repo root**, not under `data/`. `map.js` loads `makers.json?v=…`. |
| `data/us-canada.topo.json`, `data/world-110m.topo.json` | Map geometry only. |
| `vendor/` | Vendored D3, topojson-client, Fuse, qrcode-generator, and theme fonts, each with a license. |
| `tools/derive_attrs.py` | Offline catalog pass that fills `mechanisms` and `materials`. |
| `tools/smoke-test.mjs`, `tools/smoke.html` | Headless functional check. Run before a publish. |
| `tools/aa_audit.js`, `tools/aa_audit.html` | Contrast check. |

Cache bust: every asset URL ends in `?v=` (styles, scripts, fonts, and the three JSON URLs inside `map.js`). As of this spec the live value is `20261128m`. Any later change that ships JSON or UI must bump **every** `?v=` in `index.html` and `map.js` together. This spec does not bump it.

### Themes and URL params

The header picker has two controls, Theme and Mode. Saved keys:

- `localStorage["maker-map-theme"]` = `default` | `terminal` | `notebook` | `coffee`
- `localStorage["maker-map-mode"]` = `light` | `dark` (missing means Auto)

Auto follows `prefers-color-scheme`. The inline head script in `index.html` sets attributes before first paint:

- `data-theme`: `light` or `dark` for Default, otherwise `terminal` | `notebook` | `coffee`
- `data-family`: theme id
- `data-mode`: `light` | `dark`
- `data-fun`: set for Terminal, Notebook, and Coffee

`?mode=` overrides the saved choice for that load and is not written back. Forms: `light`, `dark`, `terminal`, `notebook`, `coffee`, `default`, and pairs such as `notebook-dark`. `?still=1` and `?print=1` force Default light and hide chrome (`body.still` / `body.print`). `?theme=` is only the seasonal switch (`thanksgiving` or `off`). Do not reuse `?theme=` for drops.

`prefers-reduced-motion: reduce` already skips the Coffee pour-over animation. New motion must do the same.

### Favorites and the maker card

Favorites are local only: `localStorage["machinedpens-maker-map-favorites"]`, max 5 slugs. A shared view uses `#fav=<slug>,<slug>`. Stars on the card (`#card-star`) and list rows (`.maker-star`) call `toggleFavorite`. Do not store drops in that key.

`openCard` fills `#card-meta` with `addLine` (location, shop founded, price, first pen, mechanism/material tags, previously, list credits) and `#card-note` from `status_note`. A drop line belongs next to those lines, not instead of them.

### Deep link `?maker=`

`applyDeepLink` in `map.js` runs after the first render, and only when not `still` or `print`. `?maker=<slug>` matches `makers.json` `slug` (via `slugify`) and calls `focusMaker`, which opens the card. The address bar is kept in sync with `history.replaceState` (`deepUrlNow`). Other query keys already in `DEEP_GROUPS`: `price`, `type`/`pen`, `mech`/`mechanism`, `mat`/`material`, `country`/`in`, `list`, plus `q`/`search`, `sort`, `year`.

A new drops filter must be added the same way, so a shared URL restores it and an unknown value is ignored.

Clicking a pin still opens the card. Do not replace that with a navigation. The new maker page is an additional link.

### Maker record (relevant fields)

Each object in `makers.json` → `makers[]` has at least: `name`, `slug`, `website`, `city`, `region`, `region_name`, `country` (alpha-2), `est_year`, `shop_founded`, `priceLow`, `priceHigh`, `in_maker_index`, `maker_index_url`, `lat`, `lon`, `pen_types`, `mechanisms`, `materials`. Optional: `first_pen`, `previously`, `status`, `status_label`, `status_note`. `maker_index_url` is the Substack Maker Index post when `in_maker_index` is true.

Slugs already on the map for the examples below: `modern-fuel`, `focusworks`, `billetspin`, `q3d`.

## 1. Goal

Show upcoming pen drops on the Maker Map so a reader can come back, and put the full write-up on a per-maker page.

A drop is a release, restock, preorder, or Kickstarter. Only pen drops go on the map: pens, pencils, and refills that belong to a pen. No watches, knives, or other gear. Rumors stay in the review queue until Teja approves them, and even then they are labeled unconfirmed or tentative.

The map stays a static site. Approved drops are a JSON file the page fetches. Nothing is computed on a server at request time.

## 2. Sources

Primary source: public posts and comments in `r/machinedpens`.

Reddit's own JSON and RSS (`https://www.reddit.com/r/machinedpens/.json` and `.rss`) returned 403, 404, or 429 from this environment. Do not depend on them. Do not send Reddit cookies, OAuth tokens, or an `Authorization` header.

Use the public Arctic Shift archive as the reader:

- Posts: `GET https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=machinedpens&limit=100&sort=desc`
- Comments: `GET https://arctic-shift.photon-reddit.com/api/comments/search?subreddit=machinedpens&limit=100&sort=desc`

Confirm parameter names against the Arctic Shift README before coding (`after` / `before` for the time window, `link_id` when comments of one post are needed). Page until the window is covered or the API returns no more rows. A window of about 14 days is enough for a twice-a-day job; keep a cursor in the workflow log, not in `drops.json`.

Also fetch the maker's own shop or announcement URL when a candidate already has an `official_url` or the post links to `makers.json` → `website`. Use a normal browser `User-Agent`. Record HTTP status. A shop page can upgrade `status` to `confirmed` only when the page itself states the drop (product name and a date or an open/closed cart). If an `official_url` fetch returns 403, 404, 429, or times out (for example due to Cloudflare or bot protection), log the status and leave `status` unchanged—do **not** fail the job. Only Arctic Shift failures fail the job.

Later, not in the first build: Instagram and email newsletters. See [Out of scope](#9-out-of-scope--later).

**Hard rule.** The job is read-only. It must never post, comment, vote, send a DM, follow, or sign in on Reddit or any other network. No Reddit account, no password, no refresh token. If an API requires a login, skip that API.

## 3. Pipeline

A scheduled job, about twice a day. Prefer `.github/workflows/drops-scan.yml` on a cron (for example `0 13,1 * * *`). An external agent routine is allowed if it obeys the same rules. The job maintains a single rolling pull request (for example on branch `drops-scan`). It does not push to `main`.

Steps:

1. Load `makers.json` and index by `slug` and by normalized `name` (lowercase, punctuation stripped).
2. Fetch posts, then comments, from Arctic Shift. On any non-200, non-JSON, or rate-limit response from Arctic Shift, stop. Leave `data/drops-pending.json` and `data/drops.json` unchanged and fail the job with a clear log line. An empty `data` array for a valid 200 is "nothing new", not downtime.
3. Keep items whose title, selftext, or body matches a drop keyword (case-insensitive), for example: drop, dropping, restock, preorder, pre-order, kickstarter, live now, goes live, on sale, cart open, release. Skip obvious non-drop noise (such as WTB/WTS listings or "just received / NPHD" mail-day posts). A keyword hit is a candidate, not a fact.
4. Match a maker. Prefer an exact slug or name mention. If several makers match, do not guess: queue the candidate with `maker_slug: null` and `match_notes` listing the candidates. If none match, same treatment with the raw name the post used. Do not edit `makers.json` and do not invent a slug.
5. Extract only what the text or the official page supports. Fields are listed in the schema below. Never invent a clock time. If the maker says "early 2027" or "Sunday night", store that phrase in `date_text` and leave the matching datetime `null`.
6. Generate a deterministic `id` and deduplicate. Compute `id` as `drop-` plus the first 10 lowercase hex characters of `sha256` over `(maker_slug || normalized_raw_maker) + "|" + normalized_product_name + "|" + drop_type`. Once an `id` is assigned (or approved in `drops.json`), never recompute or change it even if `maker_slug` is later filled in. Match existing candidates or approved drops first by `source_url` or `id`, and secondarily by `maker_slug + drop_type + normalized product_name` within 30 days of `first_seen`. The same drop from a post and a later comment updates `last_checked` and may fill null fields; it does not create a second row.
7. Write the candidate into `data/drops-pending.json` on the rolling PR branch (`drops-scan`). Before writing, merge `main` into `drops-scan`; if the open PR branch already contains human commits (in-progress review edits by Teja), skip overwriting `data/drops-pending.json` and exit cleanly with a log note so human edits are never clobbered. If a matched `id` is already in `data/drops.json`, do not re-queue it; only refresh `last_checked` in the pending file when new text adds a field Teja has not approved yet, and say so in the PR.

Timezone: store `starts_at` and `ends_at` as ISO 8601 with a numeric offset (`2026-11-28T12:00:00-06:00`), plus `timezone` as an IANA name (`America/Chicago`) when the source names one. Display both the local clock time and the zone abbreviation. Do not convert the stored value to UTC-only; the offset has to survive.

## 4. Review queue

`data/drops-pending.json` is the queue. `data/drops.json` is the only file the site reads. The scanner never writes `data/drops.json`. Teja approves by editing the PR (move the object from `pending` to `drops`, or delete it). Merging that PR is the publish. Nothing auto-publishes.

Both files are JSON objects, UTF-8, two-space indent.

### `data/drops.json`

```json
{
  "updated": "2026-12-03",
  "drops": []
}
```

`updated` is the calendar date of the last human edit (`YYYY-MM-DD`).

Each drop:

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `id` | string | yes | Stable deterministic id, `drop-` plus 10 lowercase hex (`sha256` prefix). Do not change it once approved. |
| `maker_slug` | string | yes | Must equal a `slug` in `makers.json`. |
| `product_name` | string | yes | As the maker wrote it, lightly trimmed. |
| `drop_type` | string | yes | `release` \| `restock` \| `preorder` \| `kickstarter` |
| `status` | string | yes | `confirmed` \| `unconfirmed` \| `tentative`. `confirmed` only when the maker said it or the maker's site says it. |
| `lifecycle` | string | yes | `upcoming` \| `past` \| `cancelled` \| `postponed`. The scanner may set `upcoming`. Only a human sets the others. |
| `starts_at` | string or null | yes | ISO 8601 with offset, or null. |
| `ends_at` | string or null | yes | ISO 8601 with offset, or null. |
| `timezone` | string or null | yes | IANA name, or null if unknown. |
| `date_text` | string or null | yes | Maker's exact words when the date is vague or incomplete. Null when the datetimes are complete. |
| `prices` | array | yes | May be empty. Objects below. |
| `price_note` | string or null | yes | Extra price words that are not a single number ("regular $499"). |
| `source_url` | string | yes | Permalink of the Reddit post or comment (`https://www.reddit.com/r/machinedpens/comments/…`). |
| `official_url` | string or null | yes | Maker's shop or Kickstarter URL, or null. |
| `first_seen` | string | yes | `YYYY-MM-DD` when the scanner first queued it. |
| `last_checked` | string | yes | `YYYY-MM-DD` of the last successful read of the source. |
| `approved_at` | string or null | recommended | `YYYY-MM-DD` Teja approved it. Absent in the pending file; consumers (`map.js`, `build-maker-pages.mjs`) must tolerate it being omitted or null if forgotten during a manual PR edit. |

Price object: `{ "amount": 319, "currency": "USD", "label": "first hour" }`. `amount` is a number of major units. `label` is `string or null` (use `null` when there is a single standard price). Do not invent a conversion. If the source is not USD, keep the original currency and do not guess USD.

### `data/drops-pending.json`

Same drop objects, plus:

| Field | Type | Required | Rule |
| --- | --- | --- | --- |
| `maker_slug` | string or null | yes | Null when unmatched. |
| `raw_maker` | string or null | yes | Name as written, when slug is null. |
| `match_notes` | string or null | yes | Why matching failed, or which slugs were ambiguous. |
| `excerpt` | string | yes | Short quote that justified the candidate. Not a full post. |
| `approved_at` | — | no | Omit until approval. |

Top level:

```json
{
  "updated": "2026-12-03",
  "candidates": []
}
```

### Unmatched makers

If `maker_slug` is null, the candidate stays in `data/drops-pending.json` and is listed in the PR body under "Not on the map". Do not add a maker to `makers.json`. Teja decides whether that shop belongs on the map at all.

## 5. Map UI

Phase 3 only, after `data/drops.json` exists and `map.js` loads it with the other JSON (`d3.json("data/drops.json?v=…")`). If the file is missing or invalid, the map still loads and simply shows no drops. That failure is a `console.error`, not a broken map.

Load is skipped for nothing except a failed fetch: `?still=1` still loads the file so a still image can include badges if Teja wants them later, but the panel and the filter chrome stay hidden with the rest of the chrome (`body.still` already hides `.discover-bar`, `.card` text chrome, and the filters). Do not animate under `prefers-reduced-motion: reduce`. No pulsing badge.

Visual rules, all eight combinations (Default, Terminal, Notebook, Coffee × Light and Dark):

- Use existing tokens (`--pin`, `--ink`, `--paper`, `--accent`, `--line`, `--chip`, `--hl`). Do not add a new palette.
- Terminal already forces square corners and bracket labels. A new chip has to live with `border-radius: 0` and the `[` `]` pseudo-elements, or be opted into that same rule.
- Notebook and Coffee use their display fonts on titles. Body text of a drop stays on `var(--font)` unless the theme already styles `.card-meta`.
- Contrast at least WCAG AA (4.5:1 for text, 3:1 for the badge against the pin and the map). Extend `tools/aa_audit.js` rather than a one-off screenshot guess.

UI pieces:

1. **Pin badge.** A small text or icon badge on `g.pin` when that slug has at least one active upcoming drop (`lifecycle: "upcoming"` and not expired by `ends_at < Date.now()`). One badge even if there are many drops. `aria-label` on the pin gains ", upcoming drop". The badge is a link to `/makers/<slug>/` (`<a href>`, not a second click handler that only opens the card). The rest of the pin still opens the card, as it does now.
2. **Upcoming drops panel.** A region after `#discover-bar` inside `.map-panel` (before `.map-wrap`), id `drops-panel`, heading "Upcoming drops". Rows sorted by `starts_at` ascending, null datetimes after dated ones, then by `product_name`. Each row: maker name, product, drop type, status label (`Confirmed`, `Unconfirmed`, `Tentative`), timing text (a countdown to `starts_at` when that instant is in the future like `"Starts in 2 days"`, `"Open now"` when `starts_at` is past and `ends_at` is null or in the future, or `date_text` when `starts_at` is null), and a link `"Details"` to `/makers/<slug>/`. Include a secondary/collapsible `"Past"` subsection inside `#drops-panel` for expired drops (see Time passing below). Hide the entire `#drops-panel` only when both the upcoming list and the past subsection are empty. Hidden on `?still=1` and `?print=1`.
3. **Filter.** A chip "Has a drop soon" in the discover chip row and as its own group in `#filter-panel` (same `.fg` / `.fg-chips` pattern). `"Has a drop soon"` matches any maker with at least one active upcoming drop (matching the pin badge, regardless of how far out `starts_at` or `date_text` is). State: `state.dropFilters` containing `"soon"` or empty. Deep link key `drop` (`?drop=soon`), registered in `DEEP_GROUPS`. OR within the group, AND with price, type, mechanism, material, country, and list, matching `matchesFilters`.
4. **Card note.** In `openCard`, if the maker has an upcoming drop, add a line "Drop" via `addLine("drop", …, "Drop")` with the product name and the status, plus a "Maker page" link in `#card-links` to `/makers/<slug>/`. The existing Website and Maker Index links stay.
5. **Time passing.** On each page load, a drop with `lifecycle: "upcoming"` and a non-null `ends_at` that is before `Date.now()`—as well as any drop with `lifecycle: "past"` whose `ends_at` (or `last_checked`) is within the last 14 days—is shown in `#drops-panel`'s `"Past"` subsection, not as upcoming. Do not rewrite `drops.json` from the browser. Vague `date_text` with null `ends_at` stays upcoming until a human changes `lifecycle`. Cancelled and postponed drops are not upcoming and not in the past subsection; the maker page explains them.

Countdown text is computed in the visitor's locale from the stored offset, and the row also shows the source zone ("12:00 PM CT") when `starts_at` is present.

## 6. Per-maker pages

Phase 2. Static HTML, generated, never hand-edited.

`tools/build-maker-pages.mjs` (Node, no new dependencies, same style as `tools/smoke-test.mjs`):

- Reads `makers.json` and `data/drops.json` (missing drops file means zero drops, still write the pages).
- Writes `makers/<slug>/index.html` for every maker slug.
- Writes `sitemap.xml` at the repo root with the map URL and every maker URL.
- Deletes a generated page whose slug is no longer in `makers.json`.
- Fails if two makers share a slug or a drop points at an unknown slug.
- Add a lightweight workflow (for example `.github/workflows/build-maker-pages.yml` triggered on pushes to `main` touching `makers.json` or `data/drops.json`) or run `node tools/build-maker-pages.mjs` in CI so merging an approval PR in the GitHub UI does not leave static maker pages stale.

URL: `https://machinedpens.github.io/makers/<slug>/`. GitHub Pages serves `makers/<slug>/index.html`. Keep `.nojekyll` so the new folders are copied as-is. Because links to `/makers/<slug>/` are root-relative to the domain root, local verification (`tools/smoke-test.mjs`) must serve from the repository root over HTTP rather than `file://` or a subpath.

Page contents, in order:

- Name (`h1`), location line (same wording as the card's `locationLine`: city and region when present).
- Upcoming drops, full fields: product, type, status, lifecycle, start, end, zone, `date_text`, each price, price note, official link, source permalink.
- Past drops (same fields, no countdown).
- Mechanisms, materials, pen types, price range (`priceLow`–`priceHigh`), shop founded.
- Links: `website`, and `maker_index_url` labeled "Read my Maker Index post" when `in_maker_index` is true.
- A link back to `/?maker=<slug>` so the map card still opens.

Head:

- `<title>`: `{Name} · Machined Pens Maker Map`
- meta description: one sentence with name, place, and "upcoming drop" only if one exists.
- `link rel=canonical` to `https://machinedpens.github.io/makers/<slug>/`
- `og:title`, `og:description`, `og:url` (the maker URL), `og:image` (the existing `maker-map-still.png`), `og:type=article`
- The same theme head script as `index.html`, so `?mode=` and the saved theme work. Shared CSS is `../../style.css?v=…` using the same version as the map. Do not fork a second stylesheet.
- No GoatCounter on these pages in Phase 2 (the map loader is the one that skips `?still=1`). A later change can add the same loader.

The map pin badge, the drops panel, and the card's maker-page link (all added in Phase 3) use this URL. `?maker=<slug>` on `/` keeps opening the card.

## 7. Edge cases

| Case | Behavior |
| --- | --- |
| Several upcoming drops for one maker | One badge. Panel and maker page list all of them, soonest first. |
| Rumor | Queue as `tentative` or `unconfirmed`. It appears on the map only after Teja moves it to `drops.json`. The status label stays visible. |
| Cancelled | Human sets `lifecycle: "cancelled"`. Hidden on the map. Maker page says cancelled and keeps the source link. |
| Postponed | Human sets `lifecycle: "postponed"` and replaces datetimes only with a new sourced value; otherwise keep the old datetime and put the new wording in `date_text`. |
| Time zones | Store offset plus IANA name. "Sunday night" is `date_text`, `ends_at: null`. Do not pick 23:59. |
| Maker not on the map | Pending row with `maker_slug: null`. PR section "Not on the map". No new `makers.json` entry. |
| Arctic Shift down or 429 | Job fails. Files on `main` stay as they were. Next run tries again. Do not delete pending rows because a fetch failed. |
| Official page 403/404/timeout | Leave `official_url` and `status` unchanged; log HTTP status and note in pending if needed. Do not flip `confirmed` to `unconfirmed` automatically and do not fail the job. |
| Duplicate permalink | Update `last_checked` only. |

## 8. Acceptance criteria and test plan

Phase 1 is done when:

- The workflow or routine is read-only (no Reddit credentials anywhere in the repo or action secrets).
- A fixture post produces one pending object with the deterministic hex `id` schema above, and a second run (or a follow-up comment on the same drop) does not duplicate it.
- Vague dates stay in `date_text` with null datetimes.
- An unknown shop is queued, and `makers.json` is byte-for-byte unchanged.
- A failed Arctic Shift fetch exits non-zero and does not change JSON on `main`, while an `official_url` 403/404 does not fail the job.

Phase 2 is done when:

- `node tools/build-maker-pages.mjs` writes one page per slug and a sitemap.
- `/makers/modern-fuel/` (once real data is approved) returns the maker name, location, and only approved drops.
- Canonical and `og:url` are the maker URL, not the map root.
- Re-running the script is stable (no diff when inputs are unchanged).

Phase 3 is done when:

- With a fixture `drops.json` containing one upcoming drop, the badge, panel, filter, and card line/link appear, and `?drop=soon` restores the filter.
- After `ends_at`, that drop is in the past subsection only.
- `?still=1` shows no drops panel and no filter chrome.
- `prefers-reduced-motion: reduce` shows the badge with no animation.
- `?maker=autmog` still opens the Autmog card.
- Favorites still cap at 5 and still use `machinedpens-maker-map-favorites`.
- `node tools/smoke-test.mjs` passes (served from repo root over HTTP), including new checks for the badge, the empty state (no drops file), and `?drop=soon`.
- Theme regression: screenshot the home map at 1280×900 for all eight theme/mode pairs before the UI change and after it, with no drops fixture on the "before" set and an empty drops file on the "after" set. Diffs must be empty except the new panel's reserved slot if the spec's CSS reserves one. Then a second "after" set with one fixture drop may differ only by the badge, the panel, and the card line.
- AA audit still passes for the new text and badge.

## 9. Out of scope / later

- Push, email, or SMS notifications.
- A weekly "drops this week" Substack Note or Story export.
- Instagram or newsletter ingestion.
- Accounts, comments, or voting on the map.
- Auto-adding makers.
- Writing `data/drops.json` from the scanner.

## 10. Seed examples (spec only)

These four came from a scan dated 2026-12-03. They illustrate the schema. **Do not** create `data/drops.json` or `data/drops-pending.json` from this section. Do not treat them as approved.

### Modern Fuel zirconium side-click pre-order

Confirmed on the maker's site. Slug `modern-fuel`.

```json
{
  "id": "drop-a1b2c3d4e5",
  "maker_slug": "modern-fuel",
  "product_name": "Zirconium side-click pen",
  "drop_type": "preorder",
  "status": "confirmed",
  "lifecycle": "upcoming",
  "starts_at": "2026-11-28T12:00:00-06:00",
  "ends_at": null,
  "timezone": "America/Chicago",
  "date_text": "closes Sunday night Dec 6",
  "prices": [
    { "amount": 319, "currency": "USD", "label": "first hour" },
    { "amount": 399, "currency": "USD", "label": "after the first hour" }
  ],
  "price_note": "regular $499",
  "source_url": "[https://www.reddit.com/r/machinedpens/](https://www.reddit.com/r/machinedpens/)",
  "official_url": "[https://modernfuel.com/products/zirconium-side-click-pen-pre-order](https://modernfuel.com/products/zirconium-side-click-pen-pre-order)",
  "first_seen": "2026-12-03",
  "last_checked": "2026-12-03"
}
```

`source_url` above is only a placeholder for the shape. A real row needs the comment or post permalink from the scan, not the subreddit root. The open time is 12:00 PM CT on 28 Nov 2026. The close is "Sunday night" on 6 Dec 2026 with no clock time, so `ends_at` stays null.

### FocusWorks Sideswipe Slim

Unconfirmed. Slug `focusworks`. `date_text`: "late November early December". `starts_at` and `ends_at` null. `drop_type`: `release`. `status`: `unconfirmed`. No price in this example.

### Billetspin ringed zirc Fusion

Tentative. Slug `billetspin`. Product "ringed zirc Fusion". `status`: `tentative`. `date_text`: "Probably December". Datetimes null. `drop_type`: `release`.

### Q3D redesigned Swift Click

Unconfirmed. Slug `q3d`. Product "redesigned Swift Click". `status`: `unconfirmed`. `date_text`: "early 2027". Datetimes null. `drop_type`: `release`.

## Shipped: ongoing, upcoming, and the time left

The panel splits active drops into **Ongoing now** (`starts_at` has passed and `ends_at` has not) and **Upcoming** (not started, or no start time). A group with no rows hides its heading. Ongoing rows are tagged Ongoing. Upcoming rows are tagged Upcoming. Tentative and unconfirmed stay muted italics.

An ongoing drop shows a live time-left line in the panel row, on the maker card, and on the maker page beside the close date. More than 48 hours left is whole days (`3 days left`). From 24 through 48 hours it reads `1 day left`. Under 24 hours it reads hours (`18 hrs left`). Under one hour it reads minutes (`45 min left`). After `ends_at` it reads `Closed`. The clock updates in the browser. An upcoming drop with a start time shows `Opens in …` in the same units instead.

Ongoing markers use a warm yellow-green (`--drop-live`). Upcoming markers use a cool blue-teal (`--drop-soon`). Default light is `#3f6b12` and `#0c6e86`. Terminal, Notebook, and Coffee each set a light and a dark pair so the two stay distinct and meet WCAG AA (4.5:1 for the tag and timer, 3:1 for the pin dot against paper and land). The maker pin, name, and logo keep the theme's maker color.

## Milestones

**Phase 1. Data and review queue.** Schema files with empty arrays may land only when Teja asks for the pipeline. Scanner, deterministic `id` and dedupe, unmatched list, rolling PR-only writes. No map changes. No seed examples in the JSON.

**Phase 2. Maker pages.** `tools/build-maker-pages.mjs`, `makers/<slug>/index.html`, `sitemap.xml`, and auto-rebuild workflow on `main`. Pages work with zero drops. No `map.js` or `?v=` changes.

**Phase 3. Map UI.** Badge, panel (including past subsection), filter, card line and maker-page link, deep link, still-image and reduced-motion behavior, smoke and AA extensions, theme screenshots, and `?v=` bump.

Ship one phase per approved change. Bump `?v=` only on the phase that changes assets the browser loads.

## Files this spec expects later (not now)

| File | When |
| --- | --- |
| `.github/workflows/drops-scan.yml` | Phase 1 |
| `data/drops-pending.json` | Phase 1, first real scan |
| `data/drops.json` | Phase 1, first approval |
| `tools/build-maker-pages.mjs`, `.github/workflows/build-maker-pages.yml` | Phase 2 |
| `makers/<slug>/index.html`, `sitemap.xml` | Phase 2, generated |
| `map.js`, `index.html`, `style.css` | Phase 3 |
