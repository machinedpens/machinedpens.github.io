# Machined Pens Maker Map

A directory of machined pen makers, shown as a map and a list. It is not a comprehensive catalog — it covers makers Teja follows and ones that come up most in the community. Some are featured in [The Maker Index](https://machinedpens.substack.com/p/the-maker-index-all-makers); many are not.

- Live site: https://machinedpenshq.com (old links at https://machinedpens.github.io forward here)
- Repo: [machinedpens/machinedpens.github.io](https://github.com/machinedpens/machinedpens.github.io)
- Static site (D3 v7 + topojson-client, vendored) on GitHub Pages
- Keep the empty `.nojekyll` file in the repo root so Pages does not run Jekyll

The published site is this folder: HTML, CSS, JS, `makers.json`, map data, and the still image. There is no build step and no server-side code.

## File map

| File | Role |
| --- | --- |
| `index.html` | Page shell, nav pills, Filters drawer, timeline, list, GoatCounter loader, cache-busted asset tags |
| `map.js` | Map, list, cards, filters, favorites, country grouping |
| `style.css` | Layout and themes (CSS custom properties). Default light look is cream, black text, and burnt-orange pins; dark mode is near-black with orange accents; the Terminal fun theme is monospace orange-on-black and the Notebook fun theme is blue ink on notebook paper, with a handwriting and paper choice (see Themes) |
| `makers.json` | All maker records (`updated`, `attrs_source`, optional `lists`, and a `makers` array) |
| `tools/aa_audit.js` | WCAG AA contrast audit (see Contrast audit). Loads `tools/aa_audit.html` per mode |
| `tools/smoke-test.mjs` | Behavioural smoke suite; runs `tools/smoke.html` in headless Chrome |
| `pattern-forge/` | Prompt-to-pattern 3D pen game (vendored Three.js). Local engine on Pages; optional Workers AI via `pattern-worker/` |
| `pattern-worker/` | Isolated Cloudflare Worker for Pattern Forge recipes. Does not share `push-worker/` |
| `tools/derive_attrs.py` | Rerunnable script that fills each maker’s `mechanisms` and `materials` from a product catalog (see Mechanism and material data). Not loaded by the site |
| `maker-map-still.png` | Home-map still, also used as `og:image` |
| `data/us-canada.topo.json` | Detailed US + Canada land for the home map (object `usca`) |
| `data/world-110m.topo.json` | World land for the World view and regional zooms |
| `vendor/` | `d3.min.js`, `topojson-client.min.js`, `qrcode-generator.js`, `fuse.min.js`, the self-hosted font files used only by Terminal and Notebook (IBM Plex Mono for Terminal, `ibm-plex-mono-latin-*.woff2`; Architects Daughter for Notebook, `architects-daughter-latin-400-normal.woff2`; Fraunces for Coffee, `fraunces-latin-600-normal.woff2` and `fraunces-latin-400-italic.woff2`), and their licenses (SIL OFL 1.1 for the fonts) |
| `robots.txt` | Allows every crawler and points at `sitemap.xml` |
| `sitemap.xml` | The one canonical URL. Deliberately a single entry: every `?maker=` and `?country=` view is the same document rendered from `makers.json`, so query variants would only add duplicates. Keep `<lastmod>` equal to `updated` in `makers.json` (the smoke test fails if they drift) |
| `.nojekyll` | Empty. Required on GitHub Pages |
| `README.md` | This handoff guide |

The site currently has **59 makers**. Recent additions: Gravitas (Rădăuți, Romania, not the UK), Namisu (Kirkcaldy, Scotland), Kyuseido (Kuramae, Tokyo), Conid (Antwerp, Belgium), Thorn Mill (İznik, Turkey; its own country pin, not part of the Europe map), The SJV Workshop (West Yorkshire, England; region pin, no city confirmed), Blackside Customs (Oceanside, NY), Makar Tools (Olsztyn, Poland), and Kasama (Philippines, country-level pin). Ensso already existed (Los Angeles) and now has `fountain` as well as `regular` in `pen_types`. The owner’s list (`lyfls-favs`) has 10 unranked favs, in this order: Matthew Martin Makes, Autmog, MaxMadCo, Melrose Machine Works, Hungoblin, SPP, MachineWise, Karas Pen Co, Spoke Design, and The Right Choice Painting Company (TRCPC).

Themes (light, dark, and the fun themes Terminal and Notebook) are described under Themes and Release process (`?mode=`, not `?theme=`). `?print=1` is a print view for favorites. Do not confuse it with `?still=1`.

## `makers.json` schema

Top level: `{ "updated": "YYYY-MM-DD", "attrs_source": "catalog YYYY-MM-DD", "lists": [ ... ], "makers": [ ... ] }`. `lists` is optional and may be omitted or `[]`. There is no `id` field on a maker; `map.js` assigns one at load. Slugs are lowercase, punctuation stripped, spaces to hyphens (see `slugify` in `map.js`).

Typical fields on a current entry:

| Field | Type | Notes |
| --- | --- | --- |
| `name` | string | Display name |
| `slug` | string | Stable key for favorites and issue links |
| `website` | string | Official site or the URL that was supplied |
| `city` | string or `null` | City when known; `null` for a state/region pin |
| `region` | string | State/province code (e.g. `NC`, `AZ`) or a region name (e.g. `England`) |
| `region_name` | string | Full region name (`North Carolina`, `Arizona`, `Łódzkie`) |
| `country` | string | Alpha-2 code used in data: `US`, `CA`, `UK`, `JP`, `ZA`, `PL`, and other European codes listed in `EUROPE_COUNTRIES` in `map.js`. `UK` is used in the data (not `GB`), though both are treated as Europe |
| `est_year` | number | Numeric year for the timeline slider |
| `shop_founded` | string | What the card shows (`2016`, sometimes `by 2020` or `2014–2015`) |
| `priceLow`, `priceHigh` | number or `null` | USD integers after rounding. Omit both (`null`) when there is no price |
| `pen_types` | array of strings | One or more of `regular`, `fountain`, `multi-pen`, `marker`. `regular` is a standard ballpoint/rollerball/gel pen (bolt, click, twist, or capped). A maker can have several types. If the field is missing, the map treats the maker as `regular` only |
| `mechanisms` | array of strings | Derived, not hand-edited (see below). Any of `bolt-action`, `side-click`, `top-click`, `twist`, `capped`, `magnetic`, `unique`, in that fixed order (see the owner rules below). Makers tagged `unique` also have `unique_mechanisms` (array of names, e.g. FocusWorks: `["Sideswipe"]`), shown on the card as “Unique: Sideswipe”. Empty = not yet tagged |
| `materials` | array of strings | Derived. Lowercase-hyphen ids such as `titanium`, `stainless-steel`, `steel-damascus`, ordered by how many of the maker’s pens use each (so the first three are its “main” materials, shown on the card). Empty = not yet tagged |
| `attrs_source` | string | Where `mechanisms` / `materials` came from, e.g. `catalog 2026-11-27` |
| `first_pen` | string, optional | First-pen year when known |
| `in_maker_index` | boolean | `true` gets the Maker Index ring on the pin |
| `maker_index_url` | string or `null` | Set only when `in_maker_index` is true |
| `lat`, `lon` | number | Pin coordinates, usually 4 decimal places |
| `location_precision` | string | `city`, `state`, `region`, or `country` |
| `geocode_source` | string | e.g. `Nominatim (OSM) city centroid` |

Optional, only when they apply: `status` (`inactive` or `closed`), `status_label`, `status_note`, `city_unconfirmed`, `previously`, `shop_founded_short`.

### Mechanism and material data

`mechanisms` and `materials` are generated from a product catalog (one row per product, with `maker_slug`, `pen_type`, `mechanism`, `materials`, `checked_date`, among other fields). Do not edit them in `makers.json` by hand: re-run the script so they stay reproducible. The current data comes from the catalog snapshot **2026-11-27** (2,712 products, 44 of 53 makers covered).

**Refresh from a new catalog:**

```
python3 tools/derive_attrs.py /path/to/catalog.json            # rewrites makers.json in place
python3 tools/derive_attrs.py /path/to/catalog.json --dry-run  # summary only, writes nothing
python3 tools/derive_attrs.py /path/to/catalog.json --in-stock-only
```

Then update the top-level `updated` date if you like, bump the cache version, and check the Filters drawer. The script overwrites only `mechanisms`, `materials`, and `attrs_source` (per maker, plus the top-level `attrs_source`, which is set to `catalog <latest checked_date>`). It prints the makers per mechanism and material, makers with no pens in the catalog, makers with no tags, and any material or mechanism it could not map. A slug in the catalog that is not in `makers.json` is ignored, so add new makers to `makers.json` first. The `makers.json` slugs must match the catalog’s `maker_slug`.

**Rules:**

- Only pen products count. Rows with `pen_type: "accessory"` are skipped; `regular`, `fountain`, `multi`, and `marker` rows count.
- A maker gets a value only if at least one of its pen products lists it. The catalog is built from each shop’s live product feed, so every row counts as a current product, including sold-out pens still listed. `--in-stock-only` counts only rows where `in_stock` is true (this drops many makers, because small-batch shops sell out).
- Makers with no pen rows in the catalog (currently MaxMadCo, SPP, Maverick Customs, Koenig, Hypercut MFG, Araki F Machine, That Dutch Pen Guy, Hungoblin, Kasama) keep empty arrays unless an owner rule sets them (Hungoblin via `MATERIAL_ADD`, Kasama via `MATERIALS_FIXED`). Makers that are in the catalog but whose products never state a mechanism get an empty `mechanisms` (7 makers today).
- A maker is tagged from any single product. One brass clip or stainless refill makes a maker count as Brass or Stainless Steel, so the Stainless Steel and Brass counts are generous.

**Normalization** (the alias tables are `MECH_ALIASES` and `MATERIAL_ALIASES` in the script; add a row there when a new spelling shows up):

- Mechanisms: `bolt action`/`bolt` → `bolt-action`; `side click` → `side-click`; `top click`/`click` → `top-click`; `twist` → `twist`; `capped`/`cap` → `capped`; `magnetic` → `magnetic`; `knock` → `top-click` (there is no Knock mechanism; removed 2026-11-27 at the owner's request). Any other value (`post`, `other`) has no chip and is dropped. **Owner rules (2026-11-27), applied after the catalog and winning over it:** Side click is only for Nottingham Tactical, Autmog, Tactile Turn, Big Idea Design, Q3D and Prometheus Writes (`SIDE_CLICK_ONLY`); Magnetic is only for CW&T, Spoke Design and Studio Neat (`MAGNETIC_ONLY`); Ensso, Autmog, Magnus Pens and CW&T never get Top click (`NO_TOP_CLICK`); Nottingham Tactical and Billetspin never get Twist (`NO_TWIST`); Unique is FocusWorks (Sideswipe), Magnus Pens (ClickShift) and Billetspin (`UNIQUE_MECHS`; Billetspin's mechanism name is not set yet, so its card just says Unique); fixed lists (`MECH_FIXED`): Spoke Design = Bolt action, Top click, Capped, Magnetic; Prometheus Writes = Side click; CW&T = Magnetic (no click pens); Everyday Karas (Karas Kustoms' Everyday Carry line) = Bolt action. Materials (`MATERIAL_REMOVE`): Studio Neat never gets Copper; Seguin, FocusWorks and MIG Shed never get Aluminum; Prometheus Writes never gets Zirconium or Mokume; OZ Machine Company is Titanium only and Matthew Martin Makes has every material tag except Aluminum, Tungsten, Delrin and Ultem, Q3D has every tag except Delrin and PEEK, Kasama is exactly Aluminum, Titanium, Mokume, Titanium Damascus and Ultem, and Makar Tools is exactly Titanium, Mokume, Titanium Damascus, Ultem, Zirconium Damascus and Carbon fiber (`MATERIALS_FIXED`); Delrin is only for the two Karas entries, Karas Pen Co and Everyday Karas (`DELRIN_ONLY`); Tungsten is only for Tactile Turn and Q3D (`TUNGSTEN_ONLY`); Aerocrafted and FocusWorks never get Ultem; Arno Bernard Pens never gets Titanium Damascus; CW&T never gets PEEK. Hungoblin always has Titanium, Heavy metals, Mokume and Titanium Damascus, added if missing while keeping anything else it has (`MATERIAL_ADD`). Brass, Copper and Bronze are merged into one tag, `heavy-metals` (“Heavy metals”), after the removals. Stainless Steel is only for Inventery, Pencestry, AJOTO, Wingback, Honey Badger Arsenal, Baronfig, CW&T, Studio Neat, Modern Fuel, Machine Era, Matthew Martin Makes and Q3D (`STEEL_ONLY`; added for them, removed for everyone else).
- Titanium: Ti, Titanium, 6Al-4V, Ti-6Al-4V, Grade 5, Ti64. Brass: Brass, C360, C260. Copper: Copper, C110, C101, OFHC. Bronze: Bronze, C932, C954, silicon, aluminum, and phosphor bronze. Aluminum: Aluminum, Aluminium, Al, 6061, 7075. Stainless Steel: Stainless Steel, Stainless, SS, 304, 316, 316L, 17-4, 303, 440C. Zirconium: Zirc, Zirconium, Zr, Zr702. Carbon Fiber: carbon fibre/fiber. Delrin: Delrin, acetal, POM. Tungsten: tungsten, tungsten carbide.
- **No “Exotic” bucket.** Steel Damascus (renamed from Damascus; “damascus” finds it), Titanium Damascus (renamed from Timascus; “timascus” finds it), Mokume (Mokume-gane), Zirconium Damascus (renamed from Zircuti; “zircuti” finds it), Micarta, PEEK, and Ultem keep their own names, because collectors search for them by name and lumping them hides what they are. Values that contain several materials (`Titanium / Brass`) are split on `/ , ; + & and`. A value that cannot be mapped is ignored and listed in the script output.

### Lists

Curated filter lists live in the top-level `lists` array (not on each maker). Each list is one chip in a **Lists** group in the Filters drawer. More lists can be added later without changing the schema.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Stable chip id, e.g. `pp-top-10-budget-2026` or `lyfls-favs` |
| `label` | string | Chip label, e.g. `PP Top 10 Budget 2026` or `lyfl's favs` |
| `short_label` | string, optional | Short chip label on phones, e.g. `PP Budget`. If omitted, the full `label` is used. |
| `credit` | string, optional | Shown on a maker card with the rank or tag, e.g. `Pocket Priorities` or `lyfl` |
| `rank_prefix` | string, optional | Rank or tag prefix. Ranked lists use this as `PP Budget #1`. Unranked lists use it as the card tag with no number, e.g. `lyfl's fav`. |
| `icon` | string, optional | Icon on the Lists chip in the Filters panel: `list` (default) or `heart`. The owner’s list uses `heart`. |
| `url` | string, optional | Credit link (the source video or article). Omit when there is no source; the card then shows the tag as plain text. |
| `search_terms` | array of strings, optional | Phrases that tick this chip in the Filters search, e.g. `pp top 10`, `pocket priorities`, `lyfl`, `favs`. The list `label` and `credit` are also recognized. |
| `makers` | array | `{ "slug": "...", "rank": 1 }` entries, best-first. `rank` is optional. Unranked lists list slugs in the intended order, with no `rank` field. |

The owner’s list (`lyfls-favs`) is first in this array so it leads the **Lists** group in the Filters panel. It is unranked and currently lists 10 slugs: `matthew-martin-makes`, `autmog`, `maxmadco`, `melrose-machine-works`, `hungoblin`, `spp`, `machinewise`, `karas-pen-co`, `spoke-design`, and `the-right-choice-painting-company`. Those chips stay black with an orange icon (a heart on the owner’s list, a list icon on the others), and turn orange when on. Curated lists are not shown on the homepage discovery bar. The bar keeps Search, a row of light quick-filter chips (Fountain, Under $100, $100–250, and Over $250, each with a count; chips with no matches are hidden), and the Filters button. Those chips use the same Price and Pen type facets as the Filters panel (OR within a group, AND across groups) and turn orange when on. An active list still appears as a removable chip in the status line.

When one list chip is on, a matching maker’s card shows that list’s rank or tag and a credit, for example `PP Budget #1 · Pocket Priorities` or `lyfl's fav · lyfl`. When more than one list chip is on, tags are combined on one line, for example `lyfl's fav · PP New #6`. Ranked tags link to their source video when `url` is set.

Example (Hypercut MFG, as stored):

```json
{
  "name": "Hypercut MFG",
  "slug": "hypercut-mfg",
  "website": "https://hypercutmfg.com",
  "city": "Hendersonville",
  "region": "NC",
  "region_name": "North Carolina",
  "country": "US",
  "est_year": 2020,
  "shop_founded": "2020",
  "priceLow": 160,
  "priceHigh": 250,
  "pen_types": ["regular"],
  "first_pen": "2026",
  "in_maker_index": false,
  "maker_index_url": null,
  "lat": 35.3187,
  "lon": -82.461,
  "location_precision": "city",
  "geocode_source": "Nominatim (OSM) city centroid"
}
```

## How to add a maker

Never invent data. If a field is unverified, leave it off or `null`. If the owner supplies values, use them as given (and note the source as per the owner). Official sites, about/contact pages, Kickstarter, and reputable press are the usual sources when research is requested; do not research when the owner says not to.

1. **Check for a duplicate.** If the maker is already in `makers.json`, do not add a second entry. Report the differences and only change existing fields when asked.
2. **Fill the fields above.** `est_year` is the start year as a number. `shop_founded` is the string shown on the card. Set `first_pen` only when you have a value; if the owner says to set it equal to the start year, do that and nothing else. `in_maker_index` is `false` unless they are actually featured.
3. **Geocode.** Look up coordinates for the given city (Nominatim city centroid is the usual method). Round to about 4 decimals. Set `location_precision` to `city` and `geocode_source` to `Nominatim (OSM) city centroid`. If there is no city, a state- or region-level pin is allowed: `city` is `null`, `location_precision` is `state` or `region`, and the pin sits at a state/region centroid (see Tuff Writer in Arizona and Q3D in Illinois). If only the country is known, use a country-level pin: `city`, `region`, and `region_name` are `null`, `location_precision` is `country`, and the pin sits at a Nominatim country centroid (current examples: Hungoblin in Hungary, Kasama in the Philippines). Never use a street address; the site shows cities when known, never addresses.
4. **Country and grouping.** Use the country alpha-2 code. Every maker whose `country` is in `EUROPE_COUNTRIES` in `map.js` automatically joins the single Europe unit: the World-view “Europe” count pin, the Europe zoom map, the Europe list group, and the Europe country filter. Rows and cards still show that maker’s own country and city. Japan (`JP`), the Philippines (`PH`), South Africa (`ZA`), Australia (`AU`), New Zealand (`NZ`), Hungary (`HU`), and Turkey (`TR`) stay their own groups, each with a World-view count pin and a country zoom. Turkey is not folded into Europe; the Europe zoom leaves it out on purpose. US and Canada stay on the home map. You should not need to edit grouping code for a new European maker; if you add a European country code that is not already in `EUROPE_COUNTRIES` / `COUNTRY_NAMES`, add it there so it is included.
5. **Prices, in USD.** Convert any foreign price to USD first, then round the USD amounts:
   - Low = cheapest regular pen, rounded **down**
   - High = highest seen regular pen, rounded **up**
   - $10 steps under $200, $50 steps from $200 through $1,000, $500 steps above $1,000
   - If low and high are equal after rounding, store the same number in both (the card shows a single price)
   - No price if the maker is discontinued — leave `priceLow` and `priceHigh` null (current examples: MaxMadCo, inactive; SPP, closed)
   - If the owner gives a range, use it (after applying this rounding, unless they give an already-final range and tell you to use it exactly)

   The Filters drawer has five groups: Price, Pen type, Mechanism, Material, and Lists. Picks inside a group are combined with **or**, picks across groups with **and**. Nothing selected in a group means “any”. Chips show a live count of how many makers you would see if you selected that chip, given the other groups. A Price or Lists chip with a count of 0 is greyed but still tappable; Pen type, Mechanism, and Material chips with a count of 0 are hidden. Makers that do not match are hidden on the map and in the list, not faded.

   Price chips are **Under $100**, **$100–250**, and **Over $250**. A maker appears under every chip its range touches, as implemented in `matchesPriceTier`:

   - Under $100: `priceLow < 100`
   - $100–250: `priceLow <= 250` and `priceHigh >= 100`
   - Over $250: `priceHigh > 250`

   Makers with no price appear in none of the price chips. Pen type chips are **Regular**, **Fountain**, **Multi pen**, and **Marker**, from the maker’s `pen_types` array; Mechanism and Material chips come from `mechanisms` and `materials`. List chips come from the top-level `lists` array; a maker is on a list when their slug appears in that list’s `makers`.
6. **Append** the new object to the `makers` array (do not rewrite or reorder existing entries). Update the top-level `updated` date if you are changing data.
7. **Bump the cache version** (see Release process) and recapture `maker-map-still.png` if the home map (US + Canada pins) changed.

## Design rules

Preserve these. Keep the site simple. Brand colors are orange and black. The default **light** look is cream (`#f5ecdc`), burnt-orange pins (`#c2410c`), and black text and rings. **Dark** mode (see Release process) uses near-black backgrounds, orange pins and accents (`#ff7a1a`), and light text. A small theme picker in the header (Light, Dark, Terminal, Notebook, Auto) switches looks; while Notebook is on, the same menu also shows its Handwriting and Paper choices; see Themes.

- **Home** is the detailed US + Canada map, including the Hawaii inset. It is not the world map.
- A **World** pill sits at the top-right of the home map. It opens the world view (country count pins).
- A **US & Canada** pill, same style, sits in that same top-right spot on the world view and on regional zooms. It returns to home. It is hidden on home.
- **← World** sits at the top-left on regional zooms (Europe, Hungary, Japan, the Philippines, South Africa, Australia, New Zealand) and returns to the world view.
- Tapping US or Canada (pin or land) from the world view also returns home. Tapping the Europe pin (or any European country with visible makers) zooms to the Europe map, which shows every visible European maker.
- **Favorites** are a local star list, max 5, stored in `localStorage` under `machinedpens-maker-map-favorites`. Favorite pins are orange stars, about pin-sized, with a star-shaped border (the circle/ring is hidden). Do not change that shape.
- **Subscribe** has exactly one prompt, at the end of the maker list (`.subscribe` in `index.html`): a kicker, one line on what the Substack is, and one primary button to `https://machinedpens.substack.com/subscribe` carrying `utm_source=maker-map&utm_medium=cta&utm_campaign=list_end`. It reuses the card's `.card-links a.primary` button, so every theme styles it (Terminal renders it as `[ subscribe for new makers & reviews ]`). It sits inside the list panel, so `?still=1` and the print view hide it, and it hides itself while the list reads "No makers match". Clicks count as the `subscribe-cta` GoatCounter event. Do not add a modal, pop-up, sticky bar, or a second prompt, and do not put one in the header, the maker card, or over the map: the map panel must keep its size.
- **Timeline** is the only map view. The year slider (through `MAX_YEAR` in `map.js`, currently 2026) and play button stay. There is no Price mode and no price-colored pins; every pin uses the standard orange.
- **Filters** opens a side drawer on desktop and a bottom sheet on a phone. A search box sits at the top of that drawer/sheet, above the Price, Pen type, Mechanism, Material, and Lists chip groups (it is not a map overlay). A count such as “12 of 44 makers”, a Reset button, and removable chips under the slider show what is active. The `.map-panel` size must stay the same when the drawer opens or filters are applied (the chips row under the slider is a reserved slot; search lives inside the overlay, so it must not grow the panel).

### Search in the Filters drawer

The drawer search is a small parser plus [Fuse.js](https://fusejs.io) fuzzy matching. There is no AI. Typing ticks matching chips live; tapping chips by hand edits the same `priceFilters` / `typeFilters` / `mechFilters` / `materialFilters` / `listFilters` state. Clearing the box drops chips the search turned on and leaves chips you picked by hand. **Reset** clears the box, the “Showing:” line, suggestions, and every chip.

How a query is read:

0. Mechanism and material words are synonyms too: `bolt`, `bolt action`, `click` (ticks Side click and Top click), `twist`, `capped`, `titanium`, `ti`, `zirc`, `brass`, `steel`, `damascus`, and so on. Materials in the “More” row are added to the synonyms automatically from the data. `bolt` and `click` used to tick Regular; they now tick the mechanism chips instead.
1. Price number patterns are pulled out first. “Under N” / “below N” / “less than N” ticks every price chip whose bucket overlaps `[0, N)`. “Over N” / “above N” / “more than N” / “N+” ticks chips overlapping `(N, ∞)`. “Between A and B” (or “A–B”, “A to B”) ticks chips overlapping `[A, B]`. Examples: `under 250` → Under $100 and $100–250; `over 250` → Over $250; `between 100 and 250` → $100–250.
2. Remaining words are matched to synonyms (exact whole words or phrases, then Fuse.js fuzzy match for tokens of 4+ characters). Stopwords such as `pen`, `pens`, `the`, `and`, `maker` are ignored. A typo like `fountian pens over 250` ticks Fountain and Over $250.
3. Country words tick the Country chip for that place: `japan`, `europe`/`eu`, `canada`, `us`/`usa`/`america`, `hungary`, `philippines`, `south africa`, `australia`, `new zealand`. Country words used to be dead input (`japan` ticked nothing, `europe` ticked nothing at all). A place with no Country chip of its own — `uk`, `poland`, `germany` — is deliberately left as a maker suggestion rather than ticked as Europe, because the chip covers all of Europe.
4. Leftover tokens are matched against makers for the suggestion list (up to five hits). A query that matches the **start of the maker name**, or the **start of any word in the name**, always counts and is listed first (for example `Makar` → Makar Tools, `Black` → Blackside Customs, `Kasa` → Kasama, `Karas` → Karas Pen Co and Everyday Karas). Fuse.js still adds typo and location hits (`name`, `city`, `region`, `region_name`, and country code or the display name in `COUNTRY_NAMES`). Picking a suggestion closes the drawer and zooms/highlights that pin (`focusMaker`). Location hits are suggestions only — there is no hidden location filter.

   Fuzzy chip/synonym matching (step 2) does not swallow a token that already prefixes a maker name. This avoids a clash such as `Makar` being treated as a typo for the Marker chip (`marker` / `markers`) and never suggesting Makar Tools. Exact chip terms such as `marker` still tick Marker, and typo queries such as `fountian` still tick Fountain.

A short “Showing: …” line under the box lists the chips parsed from the current query (not chips the user ticked only by hand). If nothing matches, it reads “No matching filters”.

The list panel’s “Find a maker” box is unchanged: it is a simple substring search on name, city, region name, and country. It does not use this parser or Fuse.js. The list panel no longer has its own country dropdown: the Country chips in the drawer are the one country control, and they narrow the map, the list and any `?country=` link together.

**Mechanism and Material chips.** Mechanism chips are Bolt action, Side click, Top click, Twist, Capped, Magnetic and Unique (`MECH_CHIPS`). Unique holds one-of-a-kind actions (today: FocusWorks' Sideswipe, Magnus Pens' ClickShift, and Billetspin); searching “sideswipe”, “clickshift” or “unique” selects it, and searching “knock” selects Top click. Material chips are Titanium, Heavy metals (brass, copper or bronze; searching any of those three words selects it), Zirconium, Aluminum and Stainless Steel (`MATERIAL_MAIN`), followed by a “More” row built from the data: every other material used by at least `MORE_MIN_MAKERS` (3) makers, most common first. Same logic as the other groups: **or** inside a group, **and** across groups; counts are live given the other groups. Pen type, Mechanism, and Material chips with a count of 0 are hidden (so Multi pen and Marker disappear until a maker has them), unless the chip is on. While any Mechanism or Material chip is on, a small “N makers not yet tagged” note appears under the count in the drawer and above the list. It counts makers that pass all other filters and are hidden only because they have no mechanism (or material) data. Maker cards show Mechanism tags and up to three Material tags (the maker’s three most common).

**Adding a synonym.** In `map.js`, edit the `SEARCH_SYNONYMS` array. Each entry has `group` (`price`, `type`, `mech`, `material`, or `list`), `value` (a chip id from `PRICE_CHIPS`, `TYPE_CHIPS`, `MECH_CHIPS`, `MATERIAL_CHIPS`, or `LIST_CHIPS`, e.g. `fountain`, `under-100`, `bolt-action`, `titanium`, or `pp-top-10-budget-2026`; or `values: [...]` to tick several chips of one group, as `click` does for Side click and Top click), and `terms` (the words or phrases to recognize). List search terms can also be stored on the list in `makers.json` as `search_terms`. Unique terms such as `pp new`, `pp top 10 budget`, `lyfl`, or `favs` tick that one list. Shared phrases such as `pp top 10` or `pocket priorities` do not auto-select a list when more than one list matches; the drawer suggests the matching lists instead so the user can pick one or both. Restart is not needed beyond a refresh; bump the cache version if the file will be published. Do not add a CDN copy of Fuse.js — the local `vendor/fuse.min.js` and `vendor/LICENSE-fuse.txt` are the ones to keep.
- **Do not add Share link or Share image buttons.** They were removed from the UI. Incoming shared-favorite links can still open a “Viewing shared favorites” banner; leave that as is unless asked to change it.
- Featured Maker Index pins keep the ring. Inactive/closed pins stay hollow. Cards show location, shop founded, price (when present), first pen (when present), mechanism and material tags (when tagged), website, and “Update this entry” (opens a GitHub issue). When a Lists chip is on, a matching maker’s card also shows that list’s rank or unranked tag and credit (for example `PP Budget #1 · Pocket Priorities`, or `lyfl's fav · lyfl`). When two list chips are on, a maker on both shows both tags (for example `lyfl's fav · PP New #6`).

## Deep links

A filtered view is a URL, so the address bar can answer a question in a thread. `?mech=side-click&mat=titanium&price=under-250` opens "titanium side-click makers under $250" with the chips already ticked; `?maker=autmog` opens that maker's card.

| Parameter | Values | Example |
| --- | --- | --- |
| `maker` | a maker slug (`name` lowercased, punctuation stripped, spaces to hyphens) | `?maker=autmog` |
| `mech` (alias `mechanism`) | mechanism chip ids: `bolt-action`, `side-click`, `top-click`, `twist`, `capped`, `magnetic`, `unique` | `?mech=side-click,top-click` |
| `mat` (alias `material`) | material ids: `titanium`, `heavy-metals`, `zirconium`, `aluminum`, `stainless-steel`, or any other id in the data | `?mat=titanium` |
| `type` (alias `pen`) | `regular`, `fountain`, `multi-pen`, `marker` | `?type=fountain` |
| `price` | `under-100`, `100-250`, `over-250`, plus the composites `under-250` (both cheaper tiers) and `over-100` (the two dearer ones) | `?price=under-250` |
| `list` | a list id from `makers.json`, e.g. `lyfls-favs`, `pp-top-10-new-2026` | `?list=lyfls-favs` |
| `q` (alias `search`) | free text, run through the drawer parser exactly as if typed | `?q=fountain%20under%20100` |
| `sort` | `state` (default), `az`, `newest`, `price` | `?sort=price` |
| `country` (alias `in`) | `US`, `CA`, `EU`, `HU`, `JP`, `PH`, `ZA`, `AU`, `NZ` — the Country chips; Europe covers every code in `EUROPE_COUNTRIES` | `?country=JP,PH` |
| `year` | a founded-by year for the timeline slider | `?year=2015` |

Rules:

- **Commas are OR inside a group; groups are AND**, which is what the chips do. `?mech=side-click,top-click` means either action; adding `?mat=titanium` narrows to titanium.
- Values are matched ignoring case, spaces and punctuation, so `?mech=Side%20Click` and `?mech=side-click` are the same thing. Unknown values are dropped silently, so a stale link still lands on a working page rather than an empty map.
- `?maker=` outranks facets that would hide it. If the maker does not match the facet parameters in the same link, the facet parameters are dropped so the card's pin is actually on the map. A coherent link such as `?mech=side-click&maker=autmog` keeps both.
- **Country is also a view.** One country chip on zooms the map to it (US and Canada go to the landing map), several go to the World view, none returns to the landing map. That is deliberate: a filter for "Japan" that leaves the US + Canada map on screen looks broken. The zoom only re-runs when the country chips change, so navigating the map by hand afterwards is not undone by editing an unrelated filter.
- Deep links are ignored on `?still=1` and the print view, which are fixed exports.

**The address bar follows the view.** Every chip, drawer search, list sort, timeline year and open card is written back with `history.replaceState` (debounced 200 ms), so any state reached by clicking can be copied and shared and the back button still works. The `#fav=` hash is never touched, so shared-favorites links keep working alongside. `?mode=` and other unrelated parameters are preserved.

The parser lives in the "Deep links" block of `map.js` (`DEEP_GROUPS`, `DEEP_COMPOSITE`, `readDeepLink`, `applyDeepLink`, `deepUrlNow`). To expose a new facet in links, add its chip id list to `deepChipsFor` and a `DEEP_GROUPS` entry; adding a maker or a material needs no change because both are derived from the data.

## Themes

There are exactly **four themes, Default, Terminal, Notebook and Coffee, and each has a Light and a Dark mode** (eight looks). The header picker has two controls: **Theme** (Default / Terminal / Notebook / Coffee) and **Mode** (Auto / Light / Dark; Auto follows the device's `prefers-color-scheme` and switches live if the device changes).

| Theme | Light | Dark |
| --- | --- | --- |
| Default | the cream light look (`:root`, `[data-theme="light"]`) | the near-black look (`[data-theme="dark"]`) |
| Terminal | a paper teletype: amber-brown `#a84300` on cream `#f5efdf`, darker green/blue/yellow/pink | the original Terminal: orange `#ff8a1f` on charcoal `#141414` |
| Notebook | blue pen on cream dot-grid paper | black paper, dim dot grid, fluorescent marker colors |
| Coffee | a morning cafe: oat and cream paper with grain, espresso ink, burnt orange, coffee-bean pins | an espresso bar at night: brown-black, crema gold, warm glow on what is active |

**Attributes on `<html>`** (set by the inline head script before first paint, so there is no flash): `data-theme` is the palette CSS keys on (`light` or `dark` for Default, otherwise `terminal` or `notebook`), `data-family` is the theme id (`default`, `terminal`, `notebook`), `data-mode` is `light` or `dark`, and `data-fun="1"` is set for Terminal and Notebook. Keeping `data-theme="light"`/`"dark"` for Default means the Default CSS and the Thanksgiving block did not have to change. A theme's other mode is a variable override scoped to `:root[data-theme="<id>"][data-mode="light|dark"]` placed after its base block.

**Saved choices.** `localStorage` `maker-map-theme` = `default` | `terminal` | `notebook` | `coffee`, and `maker-map-mode` = `light` | `dark` (absent = Auto). Old saved values are migrated once on load: `light` → Default + Light, `dark` → Default + Dark, `terminal` → Terminal + Dark, `notebook` → Notebook + Light (the mode each always had, so returning visitors see no change; they can switch to Auto in the picker). A flag `maker-map-mode-migrated` stops this from re-running. The retired Notebook keys `maker-map-nb-font`, `maker-map-nb-paper` and `maker-map-nb-margin` are deleted.

**URL override** (for screenshots and links; never saved): `?mode=light` / `?mode=dark` (Default in that mode), `?mode=terminal` / `?mode=notebook` / `?mode=coffee` / `?mode=default` (that theme, mode from saved or device), or both at once: `?mode=terminal-light`, `?mode=notebook-dark`, `?mode=default-dark`, etc. Picking anything in the picker saves it and drops `?mode=` (a mode that only came from the URL is saved along with the theme, so the look does not jump). `?theme=` is reserved for the seasonal theme (`?theme=off` turns it off). `?still=1` and the print view always use Default Light.

**Picker.** The header button (`#theme-toggle`) opens `#theme-menu`: a "Theme" group with four 48 px rows (each with a swatch drawn in the current mode and a check on the chosen one) and a "Mode" group with three Auto / Light / Dark buttons. All six are `menuitemradio` with `aria-checked`. The menu stays open after a choice so a theme and a mode can be picked in one go; arrow keys move through all six, Home/End jump, Escape closes and returns focus to the button, Tab or an outside tap closes it. It is generated from the `THEMES` and `MODES` lists in the head script of `index.html`. The button keeps the moon (Default Light), sun (Default Dark), `>_` (Terminal) and palette (Notebook) icons.

**Terminal.** A text-only terminal look inspired by musicforprogramming.net, rebuilt in Machined Pens orange and black (no assets, text, or name copied). Self-hosted IBM Plex Mono (SIL OFL, loaded only when Terminal is on), dashed rules, bracketed `[chips]` that invert to a solid block on hover or when selected, a `>` prompt and blinking cursor, ASCII separators, `//` comment labels, a dotted halftone land fill, a green ring for Maker Index pins. Blue is for links, green for primary actions, yellow for favorites. **Dark** is the original (charcoal `#141414`, orange `#ff8a1f`, soft orange glow). **Light** keeps every bit of that idiom on cream paper with ink `#2b2419`, accent `#a84300`, green `#0b6e46`, blue `#0a5c9c`, yellow `#7d5f00`, pink `#a8206f` and no glow. Every hard-coded "on-accent" or background color in the Terminal rules now goes through `--on-ink`, `--paper`, `--t-scroll`, `--t-track`, `--t-pin-glow`, `--t-focus`, `--t-scrim`, so the light mode is a variable block only. The blink respects `prefers-reduced-motion`.

**Notebook.** Always dot-grid paper and the **Architect** hand: Architects Daughter (OFL; `vendor/architects-daughter-latin-400-normal.woff2` + `LICENSE-architects-daughter.txt`), set in capitals with `size-adjust: 80%`, declared `font-weight: 400 700` so the browser never fakes bold, loaded only when Notebook is on. It is used for headings, labels, chips, names, the legend and the map's small labels; body text, meta lines and form text stay in the system sans-serif. (The earlier Pen & paper panel, its Casual/Italic fonts, Ruled/Graph/Plain paper and the `?nbfont=`, `?paper=`, `?margin=` parameters were removed in 20261127b, along with the Caveat and Carattere files.) Pen, accent and highlighter colors are variables (`--nb-pen`, `--nb-pen-rgb`, `--nb-acc-rgb`, `--nb-hl-rgb`, `--nb-on-hl`, `--nb-tape`, `--nb-glow`) so both modes share the same rules.
- **Light:** blue ink `#1b2352` on cream (`#fbf9f1` panels over `#f1ecdd`), highlighter yellow for selected chips and rows, wavy links in `#2540c8`, wobbly borders, a tilted "my pen makers notebook" note, hatched land, ink pins with a red ring for Maker Index. `--ink-3` `#59638a`.
- **Dark:** black paper (`#0a0a0a` page, `#111111` panels) with a dim dot grid. Body text is chalky off-white `#f1efe4` so lists stay easy to read; the fluorescent marker colors are kept for headings and accents: neon orange `#ff8f3a` (title with a faint glow, pins, primary buttons), yellow `#f4ff52` (country names, card names, selected chips as a solid swipe with black text), cyan `#4fe9ff` (subtitle, region names, map borders), green `#5cff9d` (filter group labels), pink `#ff6ccb` (the header note, Maker Index rings, tape). Active rows use a faint yellow wash with a yellow edge rather than translucent yellow under white text.

Source templates live in the working folder, not the site: `tools/terminal.css.tpl` (built by `tools/build_css.py`) and `tools/themes/notebook.css.tpl` + `_generic.css.tpl` (built by `tools/build_themes.py <site> notebook`). Run `build_css.py` first (it rewrites from the Terminal marker to the end), then `build_themes.py`.

**Coffee** (added 20261127c, pushed further the same day: "roaster label"). Styled like a specialty roaster's bag: kraft and cream paper with a faint grain (a 220 px SVG noise tile as a data URI, no image files), one serif voice (Fraunces 600, Fraunces italic for the subtitle; SIL OFL, `vendor/fraunces-latin-600-normal.woff2`, `vendor/fraunces-latin-400-italic.woff2`, `LICENSE-fraunces.txt`, loaded only when Coffee is on, with the 600 weight preloaded by the head script) and small tracked capitals for every label.
- **Wordmark:** an overline label ("Single-origin pen makers", CSS text that screen readers skip), a 52 px letterpress title with a small cup and a slow 6.5 s steam wisp (static under `prefers-reduced-motion`; fixed box, so no layout shift), and on screens 1100 px and wider a stamped round roaster seal to the right.
- **Map:** roasted land, a radial gradient `#cf-roast` (in `index.html`'s `theme-defs`; `fitRoast()` in `map.js` sizes it to each view) that is light in the middle and darker at the edges, with Canada and the other non-focus land left as a cream solid. Pins are **coffee beans** (a tilted oval with a center crease; `map.js` adds a `.bean-g` to every pin, and it is hidden in every other theme), and Maker Index makers get a crema-filled caramel (Light) or gold (Dark) ring. The legend and list markers use the same beans. One faint coffee ring sits on the map's lower-right ocean corner, behind the map art.
- **Card as a bag label:** a stamped "Maker's notes" band on top, a double hairline frame, tasting-notes rows (Origin / Shop founded / Price / First pen as a label column with dotted rules; `map.js` wraps the key in `<span class="k">`, so the text is unchanged), and chips as sticker labels (mechanisms filled with the accent, materials kraft).
- **Light, a morning cafe:** oat page `#efe5d3`, cream panels `#fbf5ea`, kraft chips `#ead9bb`, espresso ink `#22150d`, burnt-orange accent `#a3420c`, espresso beans `#3b2113` with a crema crease.
- **Dark, an espresso bar at night:** brown-black `#0e0907` / `#19110c`, steamed-milk ink `#f4e6d0`, crema-gold accent `#e9a857`, gold rings `#f2c66d`, crema beans, a warm lamp glow from the top, and a soft glow on what is active (pressed chips, primary buttons, the open pin).
- The header button shows a cup icon, and the picker's Coffee swatch is a bean on kraft. Source: `tools/themes/src/coffee_gen.py` generates `tools/themes/coffee.css.tpl` (run it, then `tools/build_themes.py <site> notebook coffee`).
- **Pour-over card open (20261127d):** each time a card opens in Coffee, the label fills top to bottom behind a soft travelling wave (an animated `clip-path` polygon, 420 ms, linear with the ease baked into the stops), with a faint "wet" coffee edge (`@property --cf-y` drives a gradient) and one drop falling from the "Maker's notes" band. `map.js` `pourCard()` adds `.cf-pour` on every open (only when Coffee is on and reduced motion is off) and removes it after 700 ms; nothing is blocked while it runs (another pin can be opened mid-pour). The phone bottom sheet keeps its slide-up and pours at the same time. Under `prefers-reduced-motion` the card simply appears.
- **Cafe menu list (20261127d):** the "All makers" list becomes a menu. Light is a printed menu card (cream stock, double hairline frame, a "Menu" overline); Dark is a chalkboard in a wooden frame (the board resets the ink colors for everything inside it). Countries are centered italic section heads between rules, states are tracked small capitals, and each row is the maker name in Fraunces, a dotted leader, and the price range on the right like a menu price (an em dash when the price is unknown), with a small line under it for place and mechanisms. Maker Index makers get a small ring mark after the name. Sort, search, the country filter, favorites and click-to-open are unchanged. The extra row parts (`.m-lead`, `.m-price`, `.m-sub`, and the `is-indexed` class) are written for every theme but only shown by Coffee.
- **Cup mode switch (20261127d):** in the picker, Auto / Light / Dark are drawn as a half-and-half cup, a latte (with a latte-art heart) and an espresso with crema; picking one sends up a small steam puff (`index.html` adds `.is-puff` for 1.2 s; no puff under reduced motion). The buttons keep their text labels, `menuitemradio` role and arrow-key / Enter use, and Auto still clears the saved mode. `.mode-cup` exists in every theme's menu but is only shown by Coffee.
- **Signature set (20261128g, extended 20261128h).** Coffee-only, appended to `style.css` as one marked block after `/* ==== End Coffee ==== */`:
  - *Roast-profile timeline.* The year slider's track is a roast ramp — green bean (#97a05e) at the left to espresso (#3b2113) at the right — with the un-swept part veiled in paper, so dragging right roasts the track. The thumb is a bean (`--cf-bean-thumb`, a data URI, dark mode gets the crema-gold bean). The base theme's `--fill` is reused, so `setYear()` is untouched.
  - *Order-ticket card.* `#card-order` prints `ORDER ... № 012` above a dashed tear line, where the number is the maker's place in `makers.json` (set in `openCard`). Closed and inactive makers get `#card-stamp`, the `status_label` as a rotated rubber stamp, and the pill (`#card-tag`) is hidden in Coffee because the stamp carries the same words. Both elements exist in every theme's DOM and are `display: none` outside Coffee.
  - *Beans that settle.* The pin's bean rotates −9° and thickens its crease on hover and on `:focus-visible`; the café menu's dotted leader warms to the accent on row hover. Both are off under `prefers-reduced-motion`.
  - Under 380px the card keeps working (stamp is in flow, not absolutely positioned, after an early version overlapped the order line).
  - *Brew-in reveal (20261128h).* On first paint the map fills from the top like a pour-over (`clip-path` inset, 850 ms, ease-out). `map.js` sets `body[data-brew]` once — the durable marker that also stops it re-running when the theme is toggled — and adds `.cf-brew` for the animation only; the class is removed after 1.1 s regardless, so a paused or interrupted animation can never leave the map clipped. Off in `?still=1`, the print view, and under `prefers-reduced-motion`.
  - *Chalkboard Filters drawer (20261128h).* In dark mode the drawer is the same slate board as the "All makers" list: the list board's token reset mirrored onto `.filter-panel`, chalk-dust gradients, dashed chalk chips and rules, gold group labels. The frame is inset-only because the drawer sits 12px from the right edge. The smoke test measures the actual contrast instead of trusting the palette — chips and the selected state both stay at or above 4.5:1.
  - *List bean markers (20261128h).* The café menu's per-row bean leans on row hover and on keyboard focus, matching what the map pins do.
  - *Coffee craft motion (20261128l), from the animation spec.* (1) Every pin carries a `.crema-ring` that ripples out when the pin is selected (`scale(.8)→2.2`, `opacity .6→0`, 520 ms `cubic-bezier(.16,1,.3,1)`) and a fainter one on hover, plus two `.pin-steam-wisp` paths that rise on the active or a favourited pin (2.8 s, staggered 1.3 s). Both are `display:none` outside Coffee. (2) Pins that *reappear* after a filter, timeline step or view change get a 200 ms drop-and-settle with a 10 ms stagger capped at 240 ms — `applyYear()` tracks which pins were hidden so a plain re-render animates nothing. (3) Entering Coffee sets the mug down: the ocean-corner ring animates in (500 ms) and the `#cf-roast` gradient's stops bloom via `stop-opacity`; a `MutationObserver` on the root attributes drives it, so the theme picker is untouched. (4) 400 ms into the card pour, the "Maker's notes" band takes a 180 ms ink-stamp press and the meta rows stagger in at 35 ms each (`.cf-notes`); pointer events stay free, so another pin can be clicked mid-pour. (5) Coffee draws roast ticks under the timeline (`repeats 12.5%`), and while `#play` runs `body.is-playing` adds a crema shimmer sweeping `.slider-wrap::after` plus a soft year glow. (6) The café menu's dotted leaders wipe left-to-right (220 ms `clip-path`) whenever the list re-renders. All of it is off under `prefers-reduced-motion`.
  - **`animation` on the card is a trap (20261128m).** `.card` carries the base `pop` entrance. Changing the element's animation list — adding `.cf-pour`, *then removing it* — restarts `pop` from its 0% frame, so the card poured in, went fully transparent at ~700 ms, and popped back. Coffee now sets `.card { animation: none }` and lets the pour be the entrance, and `.card.cf-pour .card-meta > * { opacity: 0 }` keeps the tasting notes from being visible during the pour and then re-fading (a second flicker). Measured over real time with CDP: rows 0 during the pour, `.99/.90/.75/.56/.33` at 760 ms, card `opacity: 1` from 900 ms on. The suite asserts the settled opacity, so this cannot regress quietly.
  - **Observing animation in real time.** `tools/smoke-test.mjs` runs Chrome with `--virtual-time-budget`, which fast-forwards timers while the animation clock stays real — animations report `running` at `currentTime: 0`. To watch motion for real, drive Chrome over CDP instead (Node 22+ has a global `WebSocket`): launch with `--remote-debugging-port`, `Page.navigate`, then `Page.captureScreenshot` on real timers. That is how the card blink above was found; a screenshot harness alone would never show it.
  - **Why the shimmer is an author pseudo-element:** `getComputedStyle` cannot report animations on `::-webkit-slider-runnable-track`, so an effect built on the slider's UA track pseudo would be unverifiable. It sweeps `.slider-wrap::after` instead, which the suite can read.
  - **If you ever regenerate the Coffee CSS** from `tools/themes/src/coffee_gen.py` (not in this repo), port this whole block — the `v20261128g` pieces and the `v20261128h` ones — into the template first, or regeneration will drop them.

**Contrast.** All eight looks (four themes × two modes) pass WCAG AA for text (4.5:1, or 3:1 for large text) on the home view, the open picker, the Filters drawer with a chip pressed and an open card (`tools/aa_audit.js <port> <theme-mode>`; disabled controls are exempt). In 20261127b, Default Light's `--ink-3` went from `#94857a` to `#6f6358`, its pressed chips use `#a8390c` text, and Default Dark's filter badge number is `#111` on orange.

**Add another theme.** Add an entry to `THEMES` in the head script (`id`, `label`, `fun: true`, and a `light` and `dark` object, each with the browser `color` and the menu swatch `sw`), add a `:root[data-theme="<id>"]` variable block plus its other mode as `:root[data-theme="<id>"][data-mode="…"]`, self-host any font in `vendor/` with its license, check all views at 390 px and desktop, run the AA audit for both modes, and bump the `?v=` letter everywhere. Default Light and Dark are never restyled by another theme.

## Motion

Subtle motion only: `transform` and `opacity` (never layout properties), 120–220 ms for
feedback, one-shot over looping, and **every rule has a `prefers-reduced-motion` off-switch**
in the same block it is defined in (the `v20261128i` block at the end of `style.css`). Default
stays the calm theme; ambient loops are Coffee/Notebook/Terminal only.

| # | Where | What moves |
| --- | --- | --- |
| 1 | pins, on filter change | Already existed: `.pin .body` transitions opacity + scale and `.pin.hidden` drives it |
| 2 | pin hover | 1.5px lift on top of the existing dot-radius growth |
| 3 | map view change | 200 ms fade-through (`#map.view-in`, added by `fadeMapIn()` in `showHome`/`showWorld`/`showCountry`) |
| 4 | starring a maker | the pin's star pops once (`settleFavPin()`, class `just-fav`) |
| 5 | pins, during timeline play | Already existed (same `.pin.hidden` transition as 1) |
| 6 | filter chips | only a count that moved bumps (`.chip-bump`, tracked in `lastChipCounts`) |
| 7 | active-filter pills | 160 ms fade + 3px rise on render |
| 8 | Filters badge | nudges when its number changes |
| 9 | theme menu | 140 ms scale/fade from the button's corner |
| 10 | year readout | 160 ms scale-pop when the year changes |
| 11 | play button | play/pause cross-fade in place (both icons absolutely stacked) |
| 12 | card lines | 25 ms stagger, capped at 125 ms; `:not(.cf-pour)` so Coffee's pour is not fighting it |
| 13 | empty states | 180 ms fade in |
| 14 | subscribe prompt | rises once, the first time it is scrolled into view |
| 15 | Notebook | section-head underline draws itself once |
| 16 | Terminal | a ticked chip's brackets catch, like typing |
| 17 | Coffee | a faint steam wisp over the card's name only |

Notes for whoever touches this next:

- **`?still=1`, the print view and `prefers-reduced-motion` are the guard rails.** `fadeMapIn`, `settleFavPin`, the brew reveal and the CTA reveal all return early in still/print; the CSS block ends with one media query that disables the lot (verified: every animation reports `none` and the map is unclipped under forced reduced motion).
- **Motion cannot be observed *progressing* in this harness, only attached.** Headless Chrome advances the harness's virtual-time waits instantly while the animation clock stays real-time, so an animation reads `playState: running` with `currentTime: 0` and shows its 0% frame. The suite therefore asserts that the right animation is running on the right element (`getAnimations()`, `getComputedStyle(…).animationName`) rather than sampling intermediate opacity. Judge the *feel* in a real browser.

**The CTA reveal is a self-removing scroll check, not an `IntersectionObserver`.** An IO callback never fires under headless virtual time, so the reveal could not be verified; the scroll check removes its own listeners after firing and is measurable.
- **Tests assert that animations actually run**, not just that CSS exists: `element.getAnimations()` after each interaction (year, chip, badge, view change, card open, star, menu), and `getComputedStyle(el, "::after").animationName` for the CSS-only theme pieces. If you add motion, add it to the `motion` block in `tools/smoke.html` the same way.

## Which build is live

The footer carries one line: `v20261128j · site updated Nov 29, 2026, 9:14 AM · maker data Nov 26, 2026`. Nothing in it is typed by hand:

- **`v2026…`** is read from the `map.js?v=` stamp in `index.html` (`showBuildInfo()` in `map.js`), so it is always the build you are looking at. Bump the stamps and the footer follows.
- **`site updated …`** shows the reader's own time zone by name (`… 9:15 AM EST`, `… 3:15 PM GMT+1`), because the value is formatted with explicit `timeZoneName` fields — Chrome throws `Invalid option` if you combine `dateStyle`/`timeStyle` with `timeZoneName`, so those must not be used together. The `<time datetime>` attribute carries the unambiguous ISO/UTC value. It is `document.lastModified`, i.e. GitHub Pages' `Last-Modified` for `index.html`, which is the deploy time. No build step needs to stamp anything. (Locally it is the file's mtime, and if a host sends no `Last-Modified` the browser reports the current time, so treat it as "when this copy was served".)
- **`maker data …`** is the `updated` field in `makers.json`, parsed as a calendar date (not UTC midnight), so it tracks edits to the maker records rather than to the code.

It is hidden with the rest of the footer in `?still=1` and the print view. Verified across reader zones: `America/Chicago → CST`, `America/New_York → EST`, `Europe/Berlin → GMT+1`, `Asia/Tokyo → GMT+9`, all with the same `datetime="…T14:14:56.000Z"`. The smoke suite asserts the displayed version equals the stamp in `index.html`, that the timestamp is machine-readable (`<time datetime>`), and that the data line matches the `makers.json` date — so a missed version bump fails the suite instead of shipping quietly.

## Contrast audit

`node tools/aa_audit.js` checks Coffee in both modes; `--all` walks all eight looks. It opens `tools/aa_audit.html` in headless Chrome per mode and, in three states (page, card open, Filters drawer open), measures every element that owns text against its first opaque ancestor background, compositing any translucent foreground colour. Text counts as large at ≥18.66 px, or ≥14 px bold, where AA allows 3:1 instead of 4.5:1. Exit 0 = pass, 1 = failures listed with the element and the shortfall, 2 = the harness could not run.

Current state: **all 5,754 text elements pass across all eight looks**. It earned its place immediately — the first run caught the subscribe kicker at **4.3:1 in Default light** (an element added in 20261128e), now darkened with `color-mix(in oklab, var(--accent) 84%, var(--ink) 16%)` and passing, with the plain `var(--ink-2)` declaration as the fallback for browsers without `color-mix()`.

## Search engines

The crawl metadata is in place: `robots.txt` allows everything, `sitemap.xml` lists the root, and the head carries `<link rel="canonical">`, `og:url`/`og:type`/`og:site_name`, Twitter card tags and a `WebSite` JSON-LD block naming Machined Pens as the publisher. Every `?maker=`/`?country=` view is the same document, so the canonical points at the root for all of them.

Do not expect the sitemap to do much on its own, and do not "fix" indexing by adding more SEO files. Two structural facts matter more:

- **The map is one URL with client-rendered content.** Everything a searcher wants is in `makers.json`, fetched by `map.js`. Google renders JavaScript, so the page is indexable, but there is nothing to rank for a query such as "machined pen makers in Texas" because no page is about Texas. Ranking per maker or per city needs real pages (a static page per maker generated from `makers.json`), which is a build step this repo does not have yet.
- **Nothing links here.** Crawlers discover sites through links, so a new GitHub Pages subdomain with no inbound links is expected to sit unindexed. The strongest single action is linking the map from the Substack posts (The Maker Index especially) and any forum or Reddit answer where it is the useful answer.

Use Google Search Console and Bing Webmaster Tools for the real status. `site:` is not a reliable diagnostic, so treat an empty result as a hint rather than a verdict.

## Release process

Owner approval is required before any push. Show preview screenshots first and wait. Do not publish, force-push, or go live unasked.

**Cache bust.** Every asset URL is versioned with `?v=YYYYMMDD` plus a letter. Current version in this folder: `20261209a`. Do not publish until the owner asks. Live remains whatever was last published until then. Same calendar day: increment the letter. New day: start at `a` (e.g. `20261127a`). Update **every** `?v=` reference in `index.html` and `map.js` together:

- `style.css` (this also covers the `url("vendor/…woff2?v=")` font references inside it: four IBM Plex Mono, one Architects Daughter and two Fraunces; the Fraunces preload URL in the `THEMES` list in `index.html` must match), `vendor/d3.min.js`, `vendor/topojson-client.min.js`, `vendor/qrcode-generator.js`, `vendor/fuse.min.js`, `map.js` (in `index.html`)
- `makers.json`, `data/drops.json`, `data/us-canada.topo.json`, `data/world-110m.topo.json` (in `map.js`)

**Smoke test.** `node tools/smoke-test.mjs` serves this folder, loads `tools/smoke.html` in headless Chrome, and checks 191 behaviours end to end: every deep-link parameter including the forgiving and invalid cases, the address bar following chip clicks and card opens, shared-favorites links (`#fav=`) with and without a deep link, `?still=1` and the print view, the four themes, the drawer search parser (`?q=`, including a typo query), the Country chips (`?country=JP` zooms and narrows, `?country=JP,PH` covers two, `?country=japan` accepts a label, `?q=japan` and `?q=europe` now narrow), the list sort, the card layout (the Mechanism and Material labels must fit their column and clear the chips, checked in all four themes), the subscribe prompt (present, after the list, pointing at Substack `/subscribe`, hidden in `?still=1` and the print view, hidden under "No makers match", and visible in every theme), and the crawler files over HTTP (`robots.txt` allows crawling and names the sitemap; `sitemap.xml` is well-formed XML with only canonical URLs and a `lastmod` that still matches `makers.json`; canonical and `og:url` agree; the JSON-LD parses; unknown paths 404 rather than soft-200). No install step; it needs Node 18+ and Chrome or Chromium (set `CHROME=/path/to/chrome` if yours is elsewhere). Exit code 0 means all passed, 1 means a check failed, 2 means the harness itself did not finish. Run it before every publish and after adding a maker — the count assertions (`6 of 53`, `7 of 53`) are data-anchored on purpose, so adding a maker that changes a filtered count means updating the expected numbers in the check list.

**`?still=1`.** Opens a chrome-free home map (no header, list, timeline, mode bar, nav pills, cards, or stars; labels are drawn on the map). Used to recapture `maker-map-still.png` and as the Open Graph image. Recapture it whenever US + Canada pins change (the still is the home view, 1600×1000 in the current file). Confirm the still page actually renders, with no UI chrome.

**Seasonal theme (Thanksgiving 2026).** A small, removable holiday treatment in three marked blocks: two in `index.html` (a head script, plus a slim banner and leaf marks in the body) and one at the end of `style.css`. It turns on by itself in `America/New_York` from Nov 25, 2026 00:00 through Nov 27, 2026 23:59, and stays off any other time. Preview with `?theme=thanksgiving`; force it off with `?theme=off`. (`?theme=` is reserved for this seasonal switch — light/dark mode uses `?mode=` instead.) When it is on, a dismissible “Happy Thanksgiving from Machined Pens” banner appears above the header, a small cranberry maple leaf sits beside the title, a few falling leaves drift in the header area on larger screens only (not across the map, and not on small screens or when `prefers-reduced-motion` is set), and the page and land fill pick up a slight amber tint (a darker warm tint in dark mode, with a readable cream-on-brown banner). Brand orange pins, panel sizes, and features are unchanged. Dismissing the banner is stored in `localStorage` as `maker-map-thanks-2026`. The theme does not run on `?still=1` or the print view. To remove it later, delete the three “Seasonal: Thanksgiving 2026” blocks.

**Light and dark mode.** Every theme has both; see Themes for the picker, the saved keys, the `?mode=` combos and the pre-paint script. With nothing saved, a visitor gets Default in the device's mode. Colors are CSS custom properties, and the map is a D3/SVG drawing, so land, water, borders and labels follow them. Native form controls use `color-scheme`.

**Test locally.** Serve this folder over HTTP (so `makers.json` and the topo files load), then check home, World (including Australia, New Zealand, Hungary, and Philippines pins; New Zealand must sit comfortably in the frame), a Europe zoom, Japan, the Philippines, South Africa, Australia or New Zealand, a new maker’s card, the Filters drawer (search at the top, Price, Pen type, Mechanism, Material, Country, and Lists, plus searches such as `bolt titanium` and `zirc`, including a typo query such as `fountian pens over 250`, a unique list query such as `pp new` or `lyfl`, and an ambiguous list query such as `pp top 10` or `pocket priorities` (which should suggest both PP lists, not the owner’s list), a maker-name suggestion such as `shon`, a no-match query, and a zero-count chip), the list “Find a maker” box, the timeline with filters on, light, dark, Terminal, and Notebook (`?mode=light`, `?mode=dark`, `?mode=terminal`, `?mode=notebook`, the Notebook handwriting and paper choices (all 3 × 4 combinations, `?nbfont=italic&paper=ruled`, no horizontal overflow from 320 to 430 px), the header picker, that the choice persists across a reload, and that Auto returns to the device setting), a start-of-word name query such as `Makar` or `Kasa`, `?still=1`, and the deep links (`?maker=autmog` opens that card; `?mech=side-click` ticks the chip; `?mat=titanium&mech=side-click&price=under-250`; `?q=pp top 10`; `?sort=price`; `?year=2015`; `?country=JP` zooms to Japan and narrows to 1 of 53; `?country=JP,PH` goes to World with 2; typing `japan` and `europe` ticks the Country chip; a bad value such as `?mech=zzz` is ignored; then click a chip and confirm the address bar updates). Confirm the map panel does not change size when Filters opens, search suggestions appear, or a filter is applied.

**Publish**, only after the owner approves the previews: commit to `main` in `machinedpens/machinedpens.github.io`, keep `.nojekyll` and this `README.md`, and verify the live site at https://machinedpens.github.io (hard-refresh so the new `?v=` assets load).

## Ideas backlog

Unbuilt ideas — do not start these unless the owner asks:

- Where to buy
- Read my review
- Most starred badge
- Tags
- Compare

## Restocks (20261209b)

Stock Watch (20261210c, page at /stock-watch/; the old /drops-restocks/ URL redirects there). A sibling of Drops. `data/restocks.json` has a `watch` list (shops to check), a top-level `tracking_since`, a `stock_now` snapshot per shop (with `baselined_at`) and an `events` list called `restocks` (kept for 14 days). Event types: `new` (a product never seen before in a shop that was already baselined), `restock` (shown as Back in stock) and `sold_out`. Items found on a shop`s first pass are marked `baseline` in `data/restock-state.json` (each product also has `first_seen`) and never create events or count as New. `restocks.js` (one 3-day window constant, RECENT_DAYS) draws the Stock Watch page (Upcoming drops, Just landed, Just sold out, In stock now per shop, one row per product, the latest state wins, lists capped at 10 with Show N more), the homepage row and sheet (`Stock Watch · N landed · N sold out · 3d`), the Stock line on map cards, and the Recent block on maker pages; `restocks.css` has the tags. `node tools/check-restocks.mjs` fetches each watched shop, compares to `data/restock-state.json` and writes events. No LLM. Billetspin is checked through its Squarespace store JSON (`/fusion-pen?format=json`): a product is in stock when any variant has `qtyInStock > 0`. After a run, rebuild maker pages with `node tools/build-maker-pages.mjs` (the Stock section) and commit the data files.

### Discord alerts (inactive until webhook set)

The scheduled restock check can also post Discord alerts: each new product ("🆕 New: ...") and each back-in-stock ("🔔 Back in stock: ...") and each upcoming drop starting within the next 75 minutes ("⏰ Drop in ~N min: ..."). It stays inactive (exits quietly, posts nothing, writes nothing) until the repo secret DISCORD_WEBHOOK_URL exists. Announced ids are kept in `data/discord-state.json` so nothing posts twice; on its first run it marks existing restocks as announced without posting. Preview with `node tools/notify-discord.mjs --dry`.

To turn it on: in Discord, open Channel settings > Integrations > Webhooks > New Webhook > Copy URL, then in GitHub open the repo's Settings > Secrets and variables > Actions > New repository secret, name it `DISCORD_WEBHOOK_URL`, and paste the URL.

### Stock Watch push alerts

The bell on `/stock-watch/` turns on Web Push for the makers you pick. The visitor guide is [`/stock-watch/how-to/`](stock-watch/how-to/index.html). It says alerts stay free (no ads, no paywall, no selling of data), it lists what is stored, and it does not describe operator checks or key-gated sources.

The sheet label is **Access key**. The newsletter key follows up to 5 makers. After a key is accepted, a Tier line shows that limit and either an expiry date or "no expiry", with a **Change key** link beside it. Change key opens an empty field. Save keeps the same browser subscription and the makers already picked. A refused new key leaves the saved key in place.

Shared keys and the default maker limits, from `push-worker/src/tiers.js`: public 5, friend 10, admin 70. Key state is `GET /admin/keys`. Rotate a tier with `POST /admin/keys/rotate` and set one with `POST /admin/keys/set` (`Authorization: Bearer` the `ADMIN_SECRET`). Operator notes are in [`docs/push-notifications.md`](docs/push-notifications.md), [`push-worker/README.md`](push-worker/README.md) and [`tools/fast-checker/README.md`](tools/fast-checker/README.md).

Some retailer sources are stored only in the push Worker's KV and shown only to a key whose tier that source lists. Do not name those sources, their URLs, or their platforms anywhere in this repo. The alert picker labels that group "Restricted retailers (your key only)". Matching rows in In stock now, Just landed and Just sold out are labeled "Restricted retailer" and are not sent to analytics. Following one does not count toward the maker limit.

## Changelog page

- The public "What's new" page lives at /changelog/ (changelog/index.html, changelog.js, changelog.css).
- Its entries are stored in data/changelog.json, newest day first.
- To add an update: if the day already exists in "days", append an object { "title": "...", "text": "..." } to that day's "entries"; otherwise add a new day object { "date": "YYYY-MM-DD", "entries": [ ... ] } at the top of "days". "text" may be empty.
- Optional "milestone": "Label" on an entry shows a trophy chip. Current milestone labels: Map launched, World view, First drops, Stock Watch launched, First retailer, Alerts launched.
- A link can be written as [label](https://...) in a title or text.
- The stats strip (updates shipped, makers on the map, shops on Stock Watch, days since launch), the shipping streak and the "New since your last visit" badges are computed automatically; nothing else needs updating.
