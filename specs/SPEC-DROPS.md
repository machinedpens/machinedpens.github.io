# Drops vs. in stock: naming (spec, not built)

Status: spec only. Nothing has been built or changed on the site.
Source: one OpenRouter call to anthropic/claude-sonnet-5.5 (reasoning effort low, max_tokens 2000), Dec 10, 2026. Cost: $0.0208. The reply finished normally (not cut off).
Teja's question: "Drops and instock are confusing. How about we use drops only for upcoming drops? Ask Claude"

Screenshots given to Claude (phone 390x844, downscaled to 390x844 JPEG), saved on the box in /workspace/drops-shots/:
- home-rows-collapsed.png: homepage, the "6 Drops" and "2 Stock Watch · 2 landed · 5 sold out · 3d" rows
- home-drops-sheet.png: homepage Drops sheet: "Live now" with 6 drops; five of them have the blue status "In stock"
- home-stockwatch-sheet.png: homepage Stock Watch sheet: Just landed / Just sold out
- stockwatch-top.png: Stock Watch page, top: "Upcoming drops" section with "Live now" and "In stock" status lines
- maker-machine-era.png: Machine Era maker page: "Drops" section (empty) then "Stock" section

Inventory note sent to Claude: the blue status line under an open drop is printed by dropStockNote() in map.js and drops-restocks.js: "Pre-order open" for pre-orders, "New release" for unconfirmed, otherwise "In stock". So the word "in stock" appears inside the Drops lists. The Stock Watch page's first section is headed "Upcoming drops" but its only group is "Live now". Maker pages use the heading "Drops" when there is no announced drop and "Upcoming drop(s)" when there is one.

---

**Short answer:** Yes. Keep "Drops" for scheduled releases only. Keep "Stock Watch" for what the checker sees in shops. Remove "In stock" and "Live now" from the Drops list, because they use the checker's vocabulary for something Teja curated by hand.

**Q1.** A drop that has started should stay in Drops until it ends or Teja removes it, since he curates it. Don't call it "In stock" (the checker may not confirm that) and don't call it "Live now" (the map's "Live" dot already uses that word). Use:
- Group names: "Open now" and "Coming up".
- Status line: "Pre-order open" for pre-orders, "On sale now" for other open drops, and "Unconfirmed" for unconfirmed ones.
- Restocks announced by a maker stay in Drops. Change "(restock)" to a small "Restock" tag.

**Q2. Proposed names**

| Where | Now | Proposed |
|---|---|---|
| Home row 1 and sheet | Drops | **Drops** (unchanged) |
| Home row 2 and sheet | Stock Watch | **Stock Watch** (unchanged) |
| Sheet link | See all drops → | See all drops → (goes to the Drops section) |
| Page title | Stock Watch | **Stock Watch** (unchanged) |
| Page section 1 | Upcoming drops / Live now / Past drops | **Drops**, with groups "Open now", "Coming up" and "Past drops" |
| Page section 2 | Just landed · last 3 days | **New and back in stock** · last 3 days |
| Page section 3 | Just sold out · last 3 days | **Sold out** · last 3 days |
| Page section 4 | In stock now | **Shop inventory** (per shop: "20 in stock") |
| Maker section 1 | Drops / Upcoming drop(s) | **Drops** (always the same heading) |
| Maker section 2 | Stock | **Stock Watch** (with "Last 3 days" and "In stock now (5)") |
| Filter chip | Drops section, "Drops" chip | Section "Drops", chip "Has a drop" |
| Map legend | Live | "Drop" |

**Q3. Separation**
- Homepage: keep two separate rows, Drops first and Stock Watch second. This is the clearest split.
- Stock Watch page: I would keep Drops at the top as the first section. The old /drops-restocks/ URL already lands there. Putting it first, with a clear "Drops" heading and different wording from the stock sections, is enough to keep the two apart. If it still confuses people, move it to its own page later.
- Maker pages: keep "Drops" and "Stock Watch" as two sections, with Drops first.

**Q4. Change list**
1. Rename the group "Live now" to "Open now". Add "Coming up" for drops that haven't started.
2. Change the status text "In stock" to "On sale now" in all Drops lists.
3. Change "New release · unconfirmed" to "Unconfirmed".
4. Change the "(restock)" text in the product name to a "Restock" tag.
5. On the Stock Watch page, rename "Upcoming drops" to "Drops".
6. Rename "Just landed" to "New and back in stock", and "Just sold out" to "Sold out".
7. Rename "In stock now" to "Shop inventory" on the page. Keep "In stock now (5)" on maker pages.
8. On maker pages, use "Drops" as the heading, and rename "Stock" to "Stock Watch".
9. Change the filter chip to "Has a drop", and the map legend "Live" to "Drop".
10. Update the page meta description and the redirect fallback text to say "Drops and stock activity". Remove "Drops & Restocks is now Stock Watch".
