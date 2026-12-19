# MogSwipe: "Tried it?" mode spec

A second mode on the existing page. It shows every mog newest to oldest, the visitor marks each one Tried or Not tried, and at the end sees one scrolling wall: green for tried, red for not tried. Same rules as the base spec: no buying, no prices, no accounts, localStorage only.

## 1. Entry and mode switch
- Top bar gets a two-option segmented toggle under the title: **Taste** (existing swipe mode) | **Tried it?**.
- The mode is saved in `mogswipe.mode` and restored on load. `?mode=tried` also selects it.
- Each mode keeps its own state, so switching never loses progress.
- The first time a visitor opens Tried it?, show a one-line hint: "Swipe right if you've tried it, left if not."

## 2. Data
- Needs a new field per product: `"published": "<ISO date>"`, taken from Shopify `published_at`. Fall back to `created_at` if it is missing.
- `build-mogswipe.mjs` sorts `products` by `published` descending (newest first) and writes the field. This sort applies only to the Tried it? deck; Taste mode still shuffles its own copy.
- The change-detection rule is unchanged: compare everything except `generated`.
- The page reads `data.json` as before. No new files.

## 3. Card and controls
- Reuse the existing card (photo gallery with tap zones and dots, name, trait chips). Under the name, add a small muted line "Released Mar 2024" (month and year from `published`).
- Stamps: **TRIED** (green) on right drag, **NOT YET** (red) on left drag. This reuses the LIKE/NOPE stamp component with new labels and colors.
- Buttons under the stack: ✕ **Not tried**, ↶ undo, ✓ **Tried**. Keep the round buttons and add a small text label under each.
- The deck is not shuffled. Order is fixed, newest first.

## 4. Gestures
- Identical to the base spec: pointer-event drag, ~90px or flick threshold, ±15° rotation, snap back, and a tap that moves over 10px does not count as a swipe.
- Right means tried. Left means not tried.
- Keyboard on desktop: → tried, ← not tried, Backspace or Z undoes.

## 5. Progress and undo
- Progress reads "12 / 154" under the buttons, and a thin bar sits under the top bar.
- Undo reverts the last answer, restores the card, and can be used repeatedly back to the start.
- There is no "skip". Every card needs an answer, but the "Wall" button (see §7) is available at any time.

## 6. Storage
- Key `mogswipe.tried.v1`: `{ "answers": { "<id>": true|false }, "order": [ids], "done": bool }`.
- `order` is the history stack used for undo.
- New products added after a visitor starts appear in the deck at their date position if unanswered. Products that were removed are ignored.
- "Start over" clears only this mode's key, after a confirm.

## 7. The wall
- It opens automatically after the last card and is reachable any time from the **Wall** button, which replaces "Results" while in this mode. Unanswered mogs show as grey.
- Layout: a full-screen panel with a single vertical scroll.
  - A sticky header shows "**You've tried 37 of 154**" with a small progress bar.
  - Below it is a grid of 3 columns on a 390px phone and 4 columns on desktop, still newest first.
  - Each tile is the first image on a paper background with a 3px border and tint: **green** (#2e7d32) for tried and **red** (#c62828) for not tried, with a ✓ or ✕ corner badge, so color is not the only signal.
- Tap a tile to toggle its state. The header count updates instantly and the change is saved.
- Long-press or a small link icon opens the Autmog page in a new tab.
- Footer buttons: "Keep going" (if unanswered cards remain), "Share", "Start over".
- **Share:** render a canvas image of the wall (tiles only, with a title "My Mog wall, 37/154" and "machinedpens.github.io/mogswipe"). Use `navigator.share` with the file where supported, otherwise download the PNG. Only the first image per mog is drawn, loaded with `crossOrigin="anonymous"`. If the canvas is blocked by CORS, fall back to sharing text and the link: "I've tried 37 of 154 mogs".

## 8. Mobile-first layout
- Designed for 390px using 100dvh and safe-area insets, centered at a max-width of 480px, with the existing palette and fonts.
- The wall panel scrolls inside the panel (`overflow-y:auto`) and the body does not scroll behind it.
- Tap targets are at least 44px.

## 9. Out of scope
- Accounts, sync across devices, or server storage.
- Prices, stock, or buy links beyond the plain "view" link.
- Filtering or sorting the wall.
- Ratings beyond tried and not tried.
- Merging Taste and Tried data or scoring.
- Collections other than "currently-available".
- Downloading or caching images.

## 10. Decisions (Teja, Dec 10)
- Deck: currently-available collection only (default; past releases not included).
- Order: Shopify `published_at` (automatic), newest first.
- Sharing: a **compare link** instead of an image. The wall's Share button builds a URL like `/mogswipe/?mode=tried&w=<code>`, where `<code>` is a compact base64url bitset of tried product ids in data.json date order, with product ids listed in a `v` param fallback if the order changed. Opening the link shows the friend's wall read-only on top ("Friend tried 37 of 154"), and if the viewer has their own answers, each tile shows both (left half friend, right half you) plus a "You both tried N" count. Use navigator.share with the URL, or copy to clipboard. No image rendering.
