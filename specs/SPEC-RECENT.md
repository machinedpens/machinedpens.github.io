# Restock UI: recent changes vs. inventory (spec, not built)

Status: spec only. Nothing has been built.
Source: one OpenRouter call to anthropic/claude-sonnet-5.5 (reasoning effort low, max_tokens 3000), Dec 10, 2026.
Note: the reply hit the 3000-token limit, so the last checklist line is cut off mid-sentence. No second call was made.

Screenshots given to Claude (mobile 390x844 unless noted), saved on the box in /workspace/restock-ui-shots/:
- home-restocks-collapsed.png: homepage, Drops and Restocks rows collapsed
- home-restocks-open.png: homepage, Restocks bottom sheet open (one line per shop)
- drops-restocks-mobile-top.png: Drops & Restocks page, top (Upcoming drops)
- dr-chunk-1.png: Drops & Restocks page, Restocks part grouped by shop (In stock now + Last 24 hours)
- maker-tactile-turn-mobile.png: Tactile Turn maker page, Restocks section
- drops-restocks-desktop.png: Drops & Restocks page, desktop 1280px

---

# Spec: Stock Activity UI (Drops & Restocks page)

## 1. Naming

Teja's point: "Restocks" currently means "everything in stock". The names below separate *activity* from *inventory*.

| Option | Page title | Homepage row | Notes |
|---|---|---|---|
| A | **Stock Watch** | Stock Watch | Short and neutral. Covers new, back and sold. Fits the "watched shops" idea. |
| B | **Drops & Stock** | Drops · Stock | Keeps the familiar "Drops" and fixes the wrong word. |
| C | **Stock Tracker** | Stock Tracker | Clear but more generic. |

**Pick A: "Stock Watch".** The page is the drops list plus the stock activity, so the page title is **Stock Watch** with the subtitle "Drops and stock changes at 9 watched shops." Keep "Upcoming drops" as the first section. The homepage keeps two rows: **Drops** and **Stock Watch**. Retire the word "Restocks" everywhere except as a label on individual items.

## 2. Page structure (single column, mobile first)

1. **Upcoming drops** (unchanged, including Past drops).
2. **Just landed** · last 3 days: a cross-shop list of "New" and "Back in stock" events, newest first.
3. **Just sold out** · last 3 days: a cross-shop list of sold-out events, newest first.
4. **In stock now**: inventory grouped by shop. Each shop is a collapsed `<details>` with the summary "Tactile Turn · 20 in stock". Open the first shop by default or none. The FocusWorks summary reads "FocusWorks · 3 on preorder".

**Cross-shop timeline vs. grouping by shop:** use a cross-shop timeline for recent changes, because the question is "what happened lately?" and not "what did this shop do?". Each row shows the shop name. Keep grouping by shop only for inventory, where it makes sense.

Row layout (mobile):
```
[● New]  Billetspin · Fusion Zirc Bullet Nose
         $300 · 3h ago
```
- Product name links to the product URL.
- The shop name is a muted prefix.
- The price and time-ago go on the second line.
- Add a small day sub-header ("Today", "Yesterday", "Dec 9") only if the list exceeds about 15 rows. Otherwise use time-ago alone.
- Show the first 10 rows of each list, then a "Show N more" button.

## 3. Time-ago and visual language

**Time-ago rules:**
- Under 1 minute: "just now"
- Under 60 minutes: "41m ago"
- Under 24 hours: "3h ago"
- 24 to 48 hours: "yesterday"
- Beyond that: "2d ago", up to "3d ago"
- Put the full timestamp in `<time datetime="…" title="Dec 10, 3:51 PM">` so assistive tech and hover get exact values.

**Labels.** Each label is text plus an icon, and colour is only reinforcement:
- **NEW**: "✦ New", green fill with white text.
- **BACK**: "↺ Back in stock", green outline with green text.
- **SOLD**: "✕ Sold out", grey text. Muted rows get a strikethrough on the product name only if contrast stays at or above 4.5:1. Otherwise don't strike.
- Icons carry `aria-hidden`, because the word already says it.
- Check contrast against both light and dark themes.
- Make the lists real `<ul>` elements and put section counts in the headings, e.g. "Just landed (6)".

**Wording rule:** "In stock" always means current inventory. "Landed" always means an event.

## 4. Homepage row and sheet

**Collapsed row:** badge + label.
- Badge = number of landed events in the last 3 days (New + Back). Show nothing, or a neutral grey "0", if there are none.
- Row text: **Stock Watch** with a muted suffix, "6 landed · 3 sold out · 3d".
- The old badge, 116 total in stock, is dropped from the badge and moved into the sheet footer.

**Sheet** (title "Stock Watch"):
1. "Just landed · 3 days" shows the 5 most recent rows (label, shop, product, time-ago).
2. "Just sold out · 3 days" shows the 3 most recent rows.
3. Footer line: "116 pens in stock across 9 shops."
4. The link reads "See all stock activity →".
- Drop per-shop "changes today" lines. They mixed event types and were short-name cryptic.
- If shop short names (BS, TRCPC, FW) are still needed, show the full shop name instead.

## 5. Maker page section

Rename "Restocks" to **Stock**. Layout:
1. **Recent (3 days)**: this shop's events in the same row style as the page, with labels and time-ago. Hide the block if empty, and show "No changes in the last 3 days." only when the shop is tracked.
2. **In stock now (20)**: collapsed `<details>`. Show the first 5 items and "Show all 20".
3. Link: "See all stock activity →".

Shops that are not tracked show no Stock section at all.

## 6. Empty states

- Just landed, empty: "Nothing new in the last 3 days. Checked every 15 minutes." Add "Last checked 6m ago" if the job writes `generated_at`.
- Just sold out, empty: "No sell-outs in the last 3 days."
- Both lists are empty: show both messages, keep In stock now visible, and make no mention of errors.
- Early-tracking period (fewer than 3 days of data): add a note "Tracking began Dec 9, so this list may be incomplete." Remove it when `tracking_since` is older than 3 days.
- Inventory empty for a shop (e.g. TRCPC): "Nothing in stock right now."

## 7. Data changes

**Is there enough history?** Not yet. Tracking is about 1 day old and has 7 events. A 3-day window will fill in by itself. Keep events for at least 14 days (prune beyond that) so the window works and the file stays small. Add a top-level `tracking_since`, and for each shop its `baselined_at`, so the UI can show the early-tracking note.

**New vs. back in stock:** distinguish them.
- Add event type `"new"`, as in `"new"` / `"restock"` / `"sold_out"`. The poller emits `new` when a variant ID is not in restock-state.json for a shop that already has a baseline. It emits `restock` only for a false → true transition.
- Add `first_seen` per variant in restock-state.json, set when the variant is first recorded.
- Existing events cannot be told apart reliably. Treat the old "restock" events as "back in stock". Optionally backfill: if the event's product has `first_seen` equal to the event's `detected_at`, relabel it as `new`.
- Group variants into one event per product. Show "Back in stock" once per product, with an options count in the row ("3 options"), to avoid duplicate rows.

**Baselines for new shops:**
- A shop's first run records no events. Keep that, because otherwise every product would appear as "New".
- Set `first_seen` to the baseline time for everything in that first pass, and mark those entries `baseline: true` so they are never labelled "New".
- Optionally suppress any "New" event within the first run's window, for example for one hour after `baselined_at`.
- Don't reuse the shop's products in the Just landed list until a genuine event happens.

**Other:**
- Compute "landed" and "sold out" counts in the browser from the events list and `now − 3d`, or precompute them in the JSON. Keep the 3 days as one constant (`RECENT_DAYS = 3`).
- Sold-out noise: if a variant goes out and back within the window, show only the latest state (net status per product). A product that sold out and then returned appears in Just landed and not in Just sold out.
- FocusWorks preorder: use "On preorder" wording in its rows ("New on preorder").

## Implementation checklist

- [ ] Rename page and nav to "Stock Watch"; update the homepage row, sheet title and maker-page heading.
- [ ] Add `new` event type, `first_seen` and `baseline` flags to the poller; add `tracking_since`.
- [ ] Prune events at 14 days.
- [ ] Build one shared `renderEventRow()` and `timeAgo()` helper with `<time>` tags.
- [ ] Page: Just landed, Just sold out (3-day window, "Show more"), In stock now (per-shop `<details>`).
- [ ] Homepage row badge and sheet text per section 4.
- [ ] Maker page: Recent + collapsed In stock now.
- [ ] Empty and early-tracking messages.
- [ ] Check contrast in both themes, test at 390px and 1280px,

---

*End of Claude reply (cut off by the token limit).*
