# MogSwipe — spec

A mobile-first, dating-app style swipe page for Autmog pens, served at
https://machinedpens.github.io/mogswipe/. It is a pure taste game: no buying,
no stock, no prices shown. Swipes and results live only in the visitor's
browser (localStorage). No database, no sign-up.

Fan-made by Machined Pens. Do not use Autmog's logo and do not make the page
look official.

## 1. Data: tools/build-mogswipe.mjs

- Plain Node 20, built-in fetch, no dependencies.
- Source: Shopify JSON
  https://www.autmog.com/collections/currently-available/products.json?limit=250&page=N
  (page through N = 1, 2, ... until a page returns an empty products array).
  Browsers cannot fetch it (CORS), so the data is built ahead of time.
- Writes mogswipe/data.json: { "generated": <ISO time>, "products": [ ... ] }
  where each product is:
  {
    "id": 123456789,
    "title": "48 Clipless Click Pen - 6Al-4V Titanium - Triple Bevel Nose - EnerGel",
    "name": "48 Clipless Click Pen",
    "url": "https://www.autmog.com/products/<handle>",
    "price": "290.00",
    "images": ["https://cdn.shopify.com/...jpg?v=...&width=600"],
    "traits": [ { "label": "Click", "category": "mechanism" } ]
  }
  - price = first variant's price (kept in data only; never shown on the page).
  - images = up to 6 image.src URLs, with Shopify's width=600 added
    ("&width=600" if the URL already has a "?", else "?width=600").
  - Skip products with no images. Skip accessories whose title contains
    "Pen Tray" or equals "Pen Clips".
- Traits: split the title on " - ".
  - First segment = the short name (name). Remove any "*PRE-ORDER*" /
    "Pre Order" text from it. From it take style traits: "Clipless" or "Clip"
    (clipped; also when the segment says "With Clip"); "Click", "Twist" or
    "Bolt" (category mechanism); and a leading number such as 48 becomes the
    trait "Size 48" (category size).
  - Each later segment is one trait, trimmed; "Pre Order"/"Pre-Order"
    segments are dropped.
  - Category by keyword (case-insensitive), checked in this order:
    1. refill: refill, energel, zento, ohto, sarasa, sxr, parker, g2,
       needlepoint, gel, schmidt, acro, signo, rollerball
    2. nose: nose, bevel, conical, cone, round, tip, stepped
    3. mechanism: mechanism, button, click, twist, bolt, action
    4. material: titanium, 6al-4v, zirconium, zirc, damascus, copper, brass,
       bronze, aluminum, timascus, anodized, mokuti
    5. body: recessed, body, smooth, grip, groove, rings
    6. other: everything else
    So "C360 Brass Button" is mechanism, "Aluminum Round Nose" is nose,
    "6061 Aluminum Mechanism" is mechanism. A later segment that is only
    about a clip ("Brass Clip") is category other.
  - Trait labels: collapse whitespace, keep original wording.
- Only write mogswipe/data.json when the product list changed (compare
  everything except generated), so the scheduled job makes no empty commits.
- Never download images; they are hotlinked from Autmog's CDN.

## 2. Page: mogswipe/index.html, mogswipe/mogswipe.js, mogswipe/mogswipe.css

Mobile first: designed for a 390px-wide phone, uses 100dvh and safe-area
insets; on desktop it stays centered at max-width 480px. Neutral, clean look:
dark text on light background, using the site's palette from ../style.css
(cream --bg #f5ecdc, paper #fbf5ea, ink #1b1612, accent #c2410c) and the
system font stack. No framework, no build step.

### Layout
- Small top bar: "MogSwipe" on the left, a back link "← Maker Map" to / on
  the right, plus a small "Results" button.
- Full-height card stack below it.
- Footer (small, muted): "Fan-made by Machined Pens · not affiliated with
  Autmog · photos © Autmog".

### Cards
- The top card shows a big photo (object-fit: contain on the paper background
  so pens are not cropped). Tapping the left third of the photo shows the
  previous image, the right third the next image; dots at the top of the
  photo show which image (hide dots if only one image). Tapping must not
  count as a swipe if the pointer moved more than ~10px.
- Below the photo: the short name (name) and 3–4 trait chips.
- Up to 2 cards rendered behind the top one.
- Card order is shuffled once per deck (Fisher–Yates) and saved, so a reload
  continues the same order.
- Preload only the next card's first image (new Image()).
- Progress like "12 / 154" under the buttons.

### Swiping
- Touch/mouse drag with pointer events (setPointerCapture). While dragging,
  the card follows the finger and rotates slightly (about ±15° max). Past a
  threshold (~90px or a fast flick) it flies out and fades; otherwise it snaps
  back.
- A "LIKE" stamp (green) shows on the card when dragging right, "NOPE" (red)
  when dragging left, opacity proportional to drag distance.
- Big round buttons under the stack: ✕ (nope), ↶ (undo), ♥ (like). Undo
  reverts the last swipe and brings the card back. Disable undo when there is
  nothing to undo.
- Horizontal swipes must not scroll the page (touch-action on the card).

### Results
- After 20 swipes show the results automatically once (don't nag again if the
  visitor chose "Keep swiping"); also reachable any time from the "Results"
  button. Shown as a full-screen panel/overlay.
- Scoring: for each trait, score = (#liked pens with trait) − (#noped pens
  with trait). Only traits that appeared on at least 2 swiped pens count.
- Per category (mechanism, material, nose, refill, body, size; skip other),
  take the top-scoring trait with score > 0; if the runner-up in that category
  has a lower score, phrase it as "X over Y" (e.g. "Click over Twist"). Write
  one line: "You like: Click over Twist, Titanium, Triple Bevel Nose, EnerGel
  refill". If nothing qualifies yet: "Swipe a few more to find your Mog taste."
- Your top 5 liked pens (most recent likes first) as thumbnails (first image)
  linking to their Autmog page in a new tab — just to view them, no buying or
  stock language.
- Buttons: "Keep swiping", "Share my Mog taste", "Start over".
- When the deck is finished: show results with "You've seen every Autmog".

### Share
- "Share my Mog taste" draws a 1080x1920 canvas image: title "My Mog taste",
  the taste lines, up to 3 liked-pen thumbnails, and the text
  "MogSwipe · machinedpens.github.io/mogswipe" at the bottom. Cream
  background, dark text, accent highlights.
- Use navigator.share({ files: [png] }) when navigator.canShare({ files }) is
  true; otherwise download the PNG.
- Cross-origin images can taint the canvas. Load thumbnails with
  crossOrigin = "anonymous"; if loading or toBlob fails (SecurityError), fall
  back to a text-only card (no thumbnails).

### Persistence
- localStorage key "mogswipe-v1": { order: [ids], swipes: [{id, dir}],
  resultsShown: bool }. Restored on load. "Start over" clears it (with a
  confirm) and reshuffles.

## 3. Refresh

Add a step to .github/workflows/restocks.yml after "Discord alerts" and before
the commit step:

      - name: Build MogSwipe data
        continue-on-error: true
        run: node tools/build-mogswipe.mjs

The existing commit step commits only when files changed.

## 4. Out of scope

- Don't touch any other Maker Map pages.
