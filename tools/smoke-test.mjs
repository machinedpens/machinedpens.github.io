#!/usr/bin/env node
/* Smoke test for the Maker Map.
 *
 * Serves this folder over HTTP, runs tools/smoke.html in headless Chrome, and checks
 * the observations against what the site is supposed to do. No dependencies: it needs
 * Node 18+ and a Chrome/Chromium binary (set CHROME=/path/to/chrome to override).
 *
 *   node tools/smoke-test.mjs
 *
 * Exit code 0 means every check passed. Run this before every publish.
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = normalize(join(dirname(fileURLToPath(import.meta.url)), ".."));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

function findChrome() {
  const candidates = [
    process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser"
  ].filter(Boolean);
  const hit = candidates.find((p) => existsSync(p));
  if (!hit) {
    console.error("No Chrome found. Set CHROME=/path/to/chrome and re-run.");
    process.exit(2);
  }
  return hit;
}

function serve() {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = normalize(join(ROOT, path === "/" ? "/index.html" : path));
    if (!file.startsWith(ROOT)) { res.writeHead(403).end("nope"); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function runChrome(chrome, url, profile, budget) {
  const args = [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
    "--hide-scrollbars", "--mute-audio", "--window-size=1280,1000",
    `--user-data-dir=${profile}`, `--virtual-time-budget=${budget}`, "--dump-dom", url
  ];
  return new Promise((resolve, reject) => {
    execFile(chrome, args, { maxBuffer: 64 * 1024 * 1024, timeout: 180000 }, (err, stdout, stderr) => {
      if (err && !stdout) return reject(new Error(err.message.split("\n")[0]));
      resolve({ stdout, stderr });
    });
  });
}

function extractPayload(dom) {
  const m = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
  if (!m) return null;
  let text = m[1];
  const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
  text = text.replace(/&(?:amp|lt|gt|quot|#39);/g, (k) => entities[k]);
  try { return JSON.parse(text); } catch { return null; }
}

const has = (haystack, needle) => String(haystack || "").includes(needle);
const is = (a, b) => String(a) === String(b);

/* Each check: [description, boolean, optional detail] */
function checks(byName) {
  const checks = [];
  const add = (scenario, desc, ok, detail) => checks.push({ scenario, desc, ok: !!ok, detail });
  const badge = (n) => { const s = byName[n]; return s && s.obs ? s.obs.badge : undefined; };
  const count = (n) => { const s = byName[n]; return s && s.obs ? s.obs.drawerCount : undefined; };
  const chips = (n) => { const s = byName[n]; return s && s.obs ? s.obs.activeChips : []; };

  const base = byName["baseline"];
  add("baseline", "page reaches init (data-ready=1)", base?.obs?.ready === "1");
  add("baseline", "map SVG renders", base?.obs?.mapRendered);
  add("baseline", "drawer reports all 53 makers", base?.obs?.drawerCount === "53 of 53 makers", base?.obs?.drawerCount);
  add("baseline", "no filter badge", is(badge("baseline"), "0"), badge("baseline"));
  add("baseline", "no card open on load", base?.obs?.cardOpen === false);
  add("baseline", "list panel visible", base?.obs?.listVisible === true);
  add("baseline", "discover bar visible", base?.obs?.discoverVisible === true);
  add("baseline", "unfiltered URL stays clean", base?.obs?.search === "", base?.obs?.search);

  // ---- upcoming drops (6 pen drops, all ongoing; the watch was removed) ----
  const drops = (n) => (byName[n] && byName[n].obs ? byName[n].obs.drops : {}) || {};
  add("baseline", "drops panel shows the committed drops", drops("baseline").panelHidden === false && drops("baseline").ongoingRows === 6 && drops("baseline").upcomingRows === 0, JSON.stringify(drops("baseline")));
  add("baseline", "pin badges for the US and Canada drops", drops("baseline").badges === 4, drops("baseline").badges);
  add("baseline", "ongoing rows use a dot instead of an Ongoing label", drops("baseline").ongoingRows === 6 && drops("baseline").ongoingMarks === 6 && drops("baseline").ongoingTag === "");
  add("baseline", "Drops filter chip is present", drops("baseline").dropChipPresent === true);
  add("drops-soon", "?drop=soon registers the drop filter", drops("drops-soon").dropChipOn === true, JSON.stringify(drops("drops-soon")));
  add("drops-soon", "?drop=soon keeps the makers with a drop", count("drops-soon") === "6 of 53 makers", count("drops-soon"));
  add("drops-bad", "?drop=zzz is ignored", drops("drops-bad").dropChipOn === false, JSON.stringify(drops("drops-bad")));
  add("drops-bad", "?drop=zzz keeps all makers", count("drops-bad") === "53 of 53 makers", count("drops-bad"));
  add("baseline", "pins carry no links (the drop dot is decorative)", drops("baseline").badgeLinks === 0, drops("baseline").badgeLinks);
  add("card-default", "card always links to its maker page", drops("card-default").makerPageLink === true, JSON.stringify(drops("card-default")));
  add("default-ticket-hidden", "maker page link says Maker page with no drop", drops("default-ticket-hidden").makerPageLinkText === "Maker page", drops("default-ticket-hidden").makerPageLinkText);
  add("card-coffee", "Coffee card links to its maker page", drops("card-coffee").makerPageLink === true);
  add("default-ticket-hidden", "no Drop line on a card with no drops", drops("default-ticket-hidden").cardDropLine === false);

  add("deep-mech", "one chip ticked", is(badge("deep-mech"), "1"), badge("deep-mech"));
  add("deep-mech", "side-click chip is on", chips("deep-mech").includes("side-click"), chips("deep-mech").join(","));
  add("deep-mech", "count narrows to 6 of 53", count("deep-mech") === "6 of 53 makers", count("deep-mech"));

  add("deep-mech", "drawer chip numbers agree (side-click = 6)", (byName["deep-mech"]?.obs?.chipNumbers || {})["side-click"] === "6", (byName["deep-mech"]?.obs?.chipNumbers || {})["side-click"]);
  add("deep-combo", "three params -> 4 chips", is(badge("deep-combo"), "4"), badge("deep-combo"));
  add("deep-combo", "combo count is 6 of 53", count("deep-combo") === "6 of 53 makers", count("deep-combo"));
  add("deep-combo", "material chip count agrees (titanium = 6)", (byName["deep-combo"]?.obs?.chipNumbers || {})["titanium"] === "6", (byName["deep-combo"]?.obs?.chipNumbers || {})["titanium"]);

  add("deep-price-composite", "under-250 expands to 2 tiers", is(badge("deep-price-composite"), "2"), badge("deep-price-composite"));

  add("deep-maker-us", "card opens", byName["deep-maker-us"]?.obs?.cardOpen === true);
  add("deep-maker-us", "card is Autmog", has(byName["deep-maker-us"]?.obs?.cardName, "Autmog"), byName["deep-maker-us"]?.obs?.cardName);
  add("deep-maker-us", "US maker stays on home view", byName["deep-maker-us"]?.obs?.view === "home", byName["deep-maker-us"]?.obs?.view);
  add("deep-maker-us", "URL keeps the maker param", has(byName["deep-maker-us"]?.obs?.search, "maker=autmog"), byName["deep-maker-us"]?.obs?.search);

  add("deep-maker-jp", "Japan maker zooms to country view", byName["deep-maker-jp"]?.obs?.view === "country", byName["deep-maker-jp"]?.obs?.view);
  add("deep-maker-jp", "card opens for Araki", has(byName["deep-maker-jp"]?.obs?.cardName, "Araki"), byName["deep-maker-jp"]?.obs?.cardName);

  add("deep-maker-bad", "unknown maker opens no card", byName["deep-maker-bad"]?.obs?.cardOpen === false);
  add("deep-maker-bad", "unknown maker leaves filters alone", is(badge("deep-maker-bad"), "0"));

  add("deep-values-bad", "junk values are ignored", is(badge("deep-values-bad"), "0"), badge("deep-values-bad"));
  add("deep-values-bad", "junk values do not empty the map", count("deep-values-bad") === "53 of 53 makers", count("deep-values-bad"));

  add("deep-alias-keys", "alias keys mechanism=/material= work", is(badge("deep-alias-keys"), "2"), badge("deep-alias-keys"));
  add("deep-forgiving", "spaces/case normalise", is(badge("deep-forgiving"), "1"), badge("deep-forgiving"));

  add("deep-query", "?q= ticks chips", is(badge("deep-query"), "2"), badge("deep-query"));
  add("deep-query", "?q= narrows to 7 of 53", count("deep-query") === "7 of 53 makers", count("deep-query"));
  add("deep-query-ambiguous", "ambiguous list query ticks nothing", is(badge("deep-query-ambiguous"), "0"), badge("deep-query-ambiguous"));
  add("deep-query-ambiguous", "ambiguous list query stays in the URL", has(byName["deep-query-ambiguous"]?.obs?.search, "q="), byName["deep-query-ambiguous"]?.obs?.search);

  add("deep-query-mech", "search ticks mechanism + material", is(badge("deep-query-mech"), "2"), badge("deep-query-mech"));
  add("deep-query-material-synonym", "single synonym ticks one chip", is(badge("deep-query-material-synonym"), "1"), badge("deep-query-material-synonym"));
  add("deep-query-typo", "typo still ticks Fountain + Over $250", is(badge("deep-query-typo"), "2"), badge("deep-query-typo"));

  // ---- country facet ----
  add("baseline", "list panel no longer has a country select", base?.obs?.listSelectGone === true);
  add("baseline", "all 9 country chips render", base?.obs?.countryChips === 9, base?.obs?.countryChips);
  add("deep-country-jp", "?country=JP ticks one chip", is(badge("deep-country-jp"), "1"), badge("deep-country-jp"));
  add("deep-country-jp", "?country=JP narrows to 1 of 53", count("deep-country-jp") === "1 of 53 makers", count("deep-country-jp"));
  add("deep-country-jp", "?country=JP zooms to Japan", byName["deep-country-jp"]?.obs?.view === "country", byName["deep-country-jp"]?.obs?.view);
  add("deep-country-eu", "?country=EU covers UK+PL", count("deep-country-eu") === "4 of 53 makers", count("deep-country-eu"));
  add("deep-country-eu", "Europe chip count is 4", (byName["deep-country-eu"]?.obs?.chipNumbers || {})["EU"] === "4", (byName["deep-country-eu"]?.obs?.chipNumbers || {})["EU"]);
  add("deep-country-us", "?country=US narrows to 38 of 53", count("deep-country-us") === "38 of 53 makers", count("deep-country-us"));
  add("deep-country-multi", "two countries OR together", count("deep-country-multi") === "2 of 53 makers", count("deep-country-multi"));
  add("deep-country-multi", "two countries use the World view", byName["deep-country-multi"]?.obs?.view === "world", byName["deep-country-multi"]?.obs?.view);
  add("deep-country-and", "country ANDs with type", count("deep-country-and") === "1 of 53 makers", count("deep-country-and"));
  add("deep-country-label", "?country=japan accepted as a label", is(badge("deep-country-label"), "1"), badge("deep-country-label"));
  add("deep-country-alias", "?in= is an alias for country", is(badge("deep-country-alias"), "1"), badge("deep-country-alias"));
  add("q-country", "typing japan now narrows (was dead)", count("q-country") === "1 of 53 makers", count("q-country"));
  add("q-country", "typing japan ticks the JP chip", is(badge("q-country"), "1"), badge("q-country"));
  add("q-country-europe", "typing europe narrows to 4 (was dead)", count("q-country-europe") === "4 of 53 makers", count("q-country-europe"));
  add("q-country-and", "fountain europe combines", count("q-country-and") === "1 of 53 makers", count("q-country-and"));
  add("q-country-price", "japan under 250 combines", count("q-country-price") === "1 of 53 makers", count("q-country-price"));
  add("q-country-price", "japan under 250 ticks 3 chips", is(badge("q-country-price"), "3"), badge("q-country-price"));

  add("deep-year", "year param moves the timeline", byName["deep-year"]?.obs?.year === "2015", byName["deep-year"]?.obs?.year);
  add("deep-sort", "price sort is active", (byName["deep-sort"]?.obs?.sortPressed || []).includes("price"), (byName["deep-sort"]?.obs?.sortPressed || []).join(","));
  add("deep-sort", "list reorders vs baseline", JSON.stringify(byName["deep-sort"]?.obs?.firstRows) !== JSON.stringify(base?.obs?.firstRows), JSON.stringify(byName["deep-sort"]?.obs?.firstRows));

  add("shared-favorites", "shared-favorites banner shows", byName["shared-favorites"]?.obs?.favBanner === true);
  add("shared-favorites", "hash survives", has(byName["shared-favorites"]?.obs?.hash, "fav=autmog"), byName["shared-favorites"]?.obs?.hash);
  add("shared-favorites-plus-filter", "hash survives alongside a deep link", has(byName["shared-favorites-plus-filter"]?.obs?.hash, "fav=autmog"), byName["shared-favorites-plus-filter"]?.obs?.hash);
  add("shared-favorites-plus-filter", "deep link still applies", is(badge("shared-favorites-plus-filter"), "1"), badge("shared-favorites-plus-filter"));

  add("still", "body is marked still", has(byName["still"]?.obs?.bodyClass, "still"), byName["still"]?.obs?.bodyClass);
  add("still", "chrome is hidden", byName["still"]?.obs?.discoverVisible === false);
  add("still", "list is hidden", byName["still"]?.obs?.listVisible === false);
  add("still", "map still draws", byName["still"]?.obs?.mapRendered === true);
  add("still-ignores-deep-link", "deep links ignored in still mode", is(badge("still-ignores-deep-link"), "0"), badge("still-ignores-deep-link"));

  add("print", "body is marked print", has(byName["print"]?.obs?.bodyClass, "print"), byName["print"]?.obs?.bodyClass);
  add("print", "list is hidden in print view", byName["print"]?.obs?.listVisible === false);

  add("theme-terminal", "Terminal theme applies", byName["theme-terminal"]?.obs?.themeFamily === "terminal", byName["theme-terminal"]?.obs?.themeFamily);
  add("theme-notebook-dark", "Notebook dark applies", byName["theme-notebook-dark"]?.obs?.themeFamily === "notebook" && byName["theme-notebook-dark"]?.obs?.themeMode === "dark", byName["theme-notebook-dark"]?.obs?.themeFamily + "/" + byName["theme-notebook-dark"]?.obs?.themeMode);
  add("theme-coffee", "Coffee theme applies", byName["theme-coffee"]?.obs?.themeFamily === "coffee", byName["theme-coffee"]?.obs?.themeFamily);

  // ---- Coffee brew-in reveal ----
  add("coffee-ticket", "map brews in on first paint", byName["coffee-ticket"]?.obs?.brew === true);
  add("coffee-stamp-closed", "brew marker set in dark too", byName["coffee-stamp-closed"]?.obs?.brew === true);
  add("default-ticket-hidden", "no brew reveal outside Coffee", byName["default-ticket-hidden"]?.obs?.brew === false);
  add("still", "no brew reveal in still mode", byName["still"]?.obs?.brew === false);
  add("print", "no brew reveal in the print view", byName["print"]?.obs?.brew === false);

  // ---- Coffee chalkboard drawer (dark) ----
  const board = byName["coffee-chalkboard"]?.obs || {};
  add("coffee-chalkboard", "drawer opens", board.trayVisible === true);
  const panelBg = rgb(board.panelBg);
  add("coffee-chalkboard", "drawer is a dark board, not cream", !!panelBg && lum(panelBg) < 0.06, board.panelBg);
  add("coffee-chalkboard", "chips are drawn in chalk (dashed)", board.chipEdge === "dashed", board.chipEdge);
  add("coffee-chalkboard", "group rules are chalk lines", board.groupRule === "dashed", board.groupRule);
  const chipRatio = contrast(board.chipInk, board.chipBg, board.panelBg);
  add("coffee-chalkboard", "chip text passes AA (4.5:1)", chipRatio >= 4.5, `${chipRatio}:1`);
  const pressRatio = contrast(board.pressedInk, board.pressedBg, board.panelBg);
  add("coffee-chalkboard", "selected chip passes AA (4.5:1)", pressRatio >= 4.5, `${pressRatio}:1`);
  add("coffee-chalkboard", "a chip really is selected", board.pressedCount >= 1, board.pressedCount);

  // ---- footer provenance (version + deploy time + data date) ----
  const prov = base?.obs?.provenance || {};
  const stampMatch = INDEX_HTML.match(/style\.css\?v=([0-9a-z]+)/);
  const builtVersion = stampMatch ? `v${stampMatch[1]}` : null;
  add("baseline", "footer shows the deployed version", prov.version === builtVersion, `${prov.version} vs ${builtVersion}`);
  add("baseline", "footer shows when the page was last modified", /\d/.test(prov.updated || ""), prov.updated);
  add("baseline", "that timestamp is machine-readable", !!prov.datetime && !isNaN(Date.parse(prov.datetime)), prov.datetime);
  add("baseline", "that timestamp names its time zone", /(?:[A-Z]{2,5}|GMT[+-]\d{1,2}|UTC)$/.test(prov.updated || ""), prov.updated);
  add("baseline", "footer shows the maker-data date", /maker data \w{3} \d{1,2}, \d{4}/.test(prov.data || ""), prov.data);
  add("still", "no provenance line in the still export", byName["still"]?.obs?.provenance?.visible !== true);

  // ---- Coffee craft motion (ripple, steam, hopper, wipe, notes) ----
  const craft = byName["coffee-ticket"]?.obs?.craft || {};
  add("coffee-ticket", "(1) every pin carries a crema ring", craft.cremaRings > 40, craft.cremaRings);
  add("coffee-ticket", "(1) two steam wisps per pin", craft.steamWisps === craft.cremaRings * 2, `${craft.steamWisps} vs ${craft.cremaRings * 2}`);
  add("coffee-ticket", "(1) the open card's pin has the ring", craft.activeCrema === 1, craft.activeCrema);
  add("coffee-ticket", "(1) the active pin steams", craft.activeSteam === "steam-rise", craft.activeSteam);
  const plainCraft = byName["default-ticket-hidden"]?.obs?.craft || {};
  add("default-ticket-hidden", "(1) rings/steam hidden outside Coffee", plainCraft.cremaOnDefault === "none", plainCraft.cremaOnDefault);


  // ---- Coffee order ticket ----
  const tactileIndex = MAKERS.findIndex((m) => m.slug === "tactile-turn") + 1;
  const padded = (tactileIndex < 10 ? "00" : tactileIndex < 100 ? "0" : "") + tactileIndex;
  const ticket = byName["coffee-ticket"]?.obs?.ticket || {};
  add("coffee-ticket", "order line is visible in Coffee", ticket.orderVisible === true);
  add("coffee-ticket", "order number matches the maker's place in the data", ticket.orderText === `\u2116 ${padded}`, `${ticket.orderText} vs \u2116 ${padded}`);
  const stamp = byName["coffee-stamp-closed"]?.obs?.ticket || {};
  add("coffee-stamp-closed", "closed maker gets a stamp", stamp.stampVisible === true);
  add("coffee-stamp-closed", "stamp carries the status text", /closed/i.test(stamp.stampText || ""), stamp.stampText);
  add("coffee-stamp-closed", "the status pill is hidden where the stamp is used", stamp.tagVisible === false);
  const plain = byName["default-ticket-hidden"]?.obs?.ticket || {};
  add("default-ticket-hidden", "order line and stamp stay out of other themes", plain.orderVisible === false && plain.stampVisible === false, `${plain.orderVisible}/${plain.stampVisible}`);

  // ---- subscribe CTA ----
  const cta = base?.obs?.subscribe || {};
  add("baseline", "subscribe CTA exists", cta.exists === true);
  add("baseline", "subscribe CTA is visible while browsing", cta.visible === true);
  add("baseline", "subscribe CTA sits after the list", cta.afterList === true);
  add("baseline", "subscribe CTA asks for a subscribe", /subscribe/i.test(cta.text || ""), cta.text);
  add("baseline", "subscribe CTA points at Substack /subscribe", /substack\.com\/subscribe/.test(cta.href || ""), cta.href);
  add("baseline", "subscribe CTA carries a campaign source", /utm_source=maker-map/.test(cta.href || ""), cta.href);
  ["theme-terminal", "theme-notebook-dark", "theme-coffee"].forEach(function (sc) {
    add(sc, "subscribe CTA survives the theme", byName[sc]?.obs?.subscribe?.visible === true);
  });
  add("still", "subscribe CTA hidden in still mode", byName["still"]?.obs?.subscribe?.visible !== true);
  add("print", "subscribe CTA hidden in the print view", byName["print"]?.obs?.subscribe?.visible !== true);

  // ---- card attribute rows: the label must fit and must not run under the tags ----
  // Regression: .attr-k had a fixed 66px width while "Mechanism" renders 76px wide, so the
  // word slid underneath the "Bolt action" chip. Checked in every theme that restyles it.
  ["card-default", "card-coffee", "card-terminal", "card-notebook"].forEach(function (sc) {
    const rows = byName[sc]?.obs?.attrRows || [];
    add(sc, "card shows a Mechanism row", rows.some((r) => r.label === "Mechanism"), rows.map((r) => r.label).join(","));
    rows.forEach(function (r) {
      add(sc, `"${r.label}" label text fits its box`, !r.overflowsBox, `${r.textW}px text in ${r.boxW}px box`);
      add(sc, `"${r.label}" label clears the tags`, !r.coversTag, `label ends ${r.textRight}, first tag starts ${r.tagLeft}`);
    });
  });

  // ---- motion ----
  const mo = byName["motion"]?.obs || {};
  add("motion", "(10) the year pops when it changes", mo.yearTickClass === true && mo.yearTickAnims > 0, `${mo.yearTickClass}/${mo.yearTickAnims}`);
  add("motion", "(6) only changed counts bump", mo.chipBump >= 1, mo.chipBump);
  add("motion", "(7) active pills animate in", mo.pillAnims > 0, mo.pillAnims);
  add("motion", "(8) the Filters badge nudges", mo.badgeBumpClass === true && mo.badgeAnims > 0, `${mo.badgeBumpClass}/${mo.badgeAnims}`);
  add("motion", "(3) a view change fades through", mo.viewClass === true && mo.viewAnims > 0, `${mo.viewClass}/${mo.viewAnims}`);
  add("motion", "(12) card lines stagger in", mo.metaAnims > 0, mo.metaAnims);
  add("motion", "(4) starring settles that pin", mo.justFavPins >= 1, mo.justFavPins);
  add("motion", "(11) play/pause cross-fades in place", mo.playingClass === true);
  add("motion", "(9) the theme menu animates open", mo.menuAnims > 0, mo.menuAnims);
  add("motion", "(2) reappearing pins get the hopper drop", mo.hops >= 1, mo.hops);
  add("motion", "(6) the list wipes when it re-renders", mo.listWipe === true, mo.listWipe);
  add("motion", "(13) empty states fade in", mo.emptyVisible === true && mo.emptyAnims > 0, `${mo.emptyVisible}/${mo.emptyAnims}`);
  add("motion", "(14) the subscribe prompt reveals on scroll", mo.ctaIn === true, JSON.stringify(mo.ctaDebug));
  const mt = byName["motion-themes"]?.obs || {};
  add("motion-themes", "(16) Terminal chips catch on tick", mt.terminalCatch === "t-catch", mt.terminalCatch);
  add("motion-themes", "(15) Notebook underline draws", mt.notebookDraw === "nb-draw", mt.notebookDraw);
  add("motion-themes", "(17) Coffee steam over the card name", mt.coffeeSteam === "cf-card-steam", mt.coffeeSteam);
  add("motion-themes", "(17) and stays out of other themes", mt.defaultHasSteam === "none", mt.defaultHasSteam);
  add("motion-themes", "(4) card notes land after the pour", mt.notesAfterPour === true);
  add("motion-themes", "(4) the card stays visible once the pour ends", mt.cardSettled?.opacity === "1", JSON.stringify(mt.cardSettled));
  add("motion-themes", "(4) the pour class is cleared", mt.cardSettled?.pour === false);
  add("motion-themes", "(4) tasting-note rows carry the note animation", mt.cardSettled?.rows && mt.cardSettled.rows.split(",").every((n) => n === "note-in"), mt.cardSettled?.rows);
  add("motion-themes", "(5) playing sets the shimmer state", mt.isPlaying === true);
  add("motion-themes", "(5) the year glows while playing", mt.yearGlow === "year-glow", mt.yearGlow);
  add("motion-themes", "(5) the track shimmers while playing", mt.trackShimmer === "track-shimmer", mt.trackShimmer);
  add("motion-themes", "(3) entering Coffee warms the map in", mt.warming === true, mt.warming);

  const act = byName["interactive-url-sync"];
  const st = act?.steps || {};
  add("interactive", "URL starts with the deep link", has(st.afterLoad, "mech=side-click"), st.afterLoad);
  add("interactive", "clicking a chip writes to the URL", has(st.afterChip, "price="), st.afterChip);
  add("interactive", "chip click keeps the original chip", has(st.afterChip, "mech=side-click"), st.afterChip);
  add("interactive", "opening a card writes maker=", has(st.afterMakerClick, "maker="), st.afterMakerClick);
  add("interactive", "card really opened", st.cardOpen === true);
  add("interactive", "closing the card removes maker=", !has(st.afterClose, "maker="), st.afterClose);
  add("interactive", "country chip writes ?country=", has(st.afterCountryChip, "country=JP"), st.afterCountryChip);
  add("interactive", "country chip moves the map", st.viewAfterCountryChip === "country", st.viewAfterCountryChip);
  add("interactive", "country chip narrows the count", st.countryAfterChip === "1 of 53 makers", st.countryAfterChip);
  add("interactive", "turning it off drops the param", has(st.afterCountryChip, "country=JP") && !has(st.afterCountryOff, "country="), st.afterCountryOff);
  add("interactive", "turning it off returns home", st.viewAfterCountryOff === "home", st.viewAfterCountryOff);
  add("interactive", "year slider still moves the timeline", st.yearAfterDrag === "2015", st.yearAfterDrag);
  add("interactive", "year slider still writes ?year=", has(st.yearParamAfterDrag, "year=2015"), st.yearParamAfterDrag);
  add("interactive", "CTA hidden when the list has no matches", st.ctaHiddenOnEmptyList === true, st.ctaHiddenOnEmptyList);
  add("interactive", "CTA returns when the filter clears", st.ctaBackAfterClear === true, st.ctaBackAfterClear);
  add("interactive", "Reset clears the URL", st.afterReset === "" || st.afterReset === "?", st.afterReset);
  add("interactive", "Reset clears the badge", is(st.badgeAfterReset, "0"), st.badgeAfterReset);
  add("interactive", "Reset restores 53 of 53", st.countAfterReset === "53 of 53 makers", st.countAfterReset);

  return checks;
}

const ROOT_URL = "https://machinedpens.github.io/";

/* Files crawlers read before any JavaScript runs: they cannot be checked in the iframe
   harness, so they are checked over HTTP here. */
async function staticChecks(port) {
  const base = `http://127.0.0.1:${port}`;
  const out = [];
  const add = (desc, ok, detail) => out.push({ scenario: "static", desc, ok: !!ok, detail });
  async function get(path) {
    const res = await fetch(base + path);
    return { status: res.status, body: await res.text(), type: res.headers.get("content-type") || "" };
  }
  const robots = await get("/robots.txt");
  add("robots.txt is served", robots.status === 200, robots.status);
  add("robots.txt allows crawling", /^\s*User-agent:\s*\*/im.test(robots.body) && /^\s*Allow:\s*\//im.test(robots.body));
  add("robots.txt points at the sitemap", robots.body.includes(`${ROOT_URL}sitemap.xml`));
  add("robots.txt has no blanket disallow", !/^\s*Disallow:\s*\/?\s*$/im.test(robots.body));

  const sitemap = await get("/sitemap.xml");
  add("sitemap.xml is served", sitemap.status === 200, sitemap.status);
  add("sitemap.xml is XML", /xml/.test(sitemap.type), sitemap.type);
  add("sitemap.xml is well formed", /^<\?xml/.test(sitemap.body.trim()) && sitemap.body.includes("</urlset>"));
  add("sitemap.xml lists the site root", sitemap.body.includes(`<loc>${ROOT_URL}</loc>`));
  const locs = [...sitemap.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  add("sitemap.xml lists only canonical URLs", locs.every((u) => !u.includes("?")), locs.join(" "));
  const makersUpdated = JSON.parse(await readFile(join(ROOT, "makers.json"), "utf8")).updated;
  const lastmod = (sitemap.body.match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1];
  add("sitemap lastmod matches makers.json updated", lastmod === makersUpdated, `${lastmod} vs ${makersUpdated}`);

  const index = await get("/");
  add("no noindex directive", !/name=["']robots["'][^>]*noindex/i.test(index.body));
  add("canonical points at the site root", index.body.includes(`<link rel="canonical" href="${ROOT_URL}">`));
  add("og:url matches the canonical", index.body.includes(`<meta property="og:url" content="${ROOT_URL}">`));
  add("twitter card is declared", /name="twitter:card"/.test(index.body));
  const jsonld = (index.body.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1];
  let parsed = null;
  try { parsed = JSON.parse(jsonld); } catch { /* left null */ }
  add("JSON-LD is valid JSON", !!parsed);
  add("JSON-LD describes the site", parsed?.["@type"] === "WebSite" && parsed?.url === ROOT_URL, parsed?.["@type"]);

  const missing = await fetch(`${base}/definitely-not-a-page`);
  add("unknown paths 404 rather than soft-200", missing.status === 404, missing.status);
  return out;
}

const { server, port } = await serve();
const chrome = findChrome();
const profile = mkdtempSync(join(tmpdir(), "map-smoke-"));
const url = `http://127.0.0.1:${port}/tools/smoke.html`;

let staticChecksCached = [];
try { staticChecksCached = await staticChecks(port); } catch (e) {
  staticChecksCached = [{ scenario: "static", desc: "static file checks ran", ok: false, detail: e.message }];
}
let payload = null;
try {
  // Retry with a longer budget before giving up; 40+ scenarios reload the page repeatedly.
  for (const budget of [90000, 150000]) {
    const { stdout, stderr } = await runChrome(chrome, url, profile, budget);
    payload = extractPayload(stdout);
    if (payload?.done) break;
    // Only report page-level failures; Chrome's crashpad/compositor noise is not ours.
    const pageError = (stderr || "").split("\n").find((l) => /Uncaught|SyntaxError|ReferenceError|TypeError/.test(l));
    if (pageError) console.error("page error:", pageError.trim().slice(0, 240));
  }
} finally {
  server.close();
  rmSync(profile, { recursive: true, force: true });
}

if (!payload) {
  console.error("\nHarness produced no output. Serve the folder and open tools/smoke.html to debug.\n");
  process.exit(2);
}
if (!payload.done) {
  // Report what did complete rather than throwing the run away: a partial result still
  // says which scenarios broke.
  console.error(`\nHarness stopped early: ${payload.results.length} scenarios completed.\n`);
}

/* WCAG contrast from computed colours. A transparent background falls back to its parent. */
function rgb(str) {
  const m = String(str || "").match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const parts = m[1].split(",").map((n) => parseFloat(n));
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
}
function lum(c) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrast(fgStr, bgStr, fallbackBg) {
  let fg = rgb(fgStr), bg = rgb(bgStr);
  if (!bg || bg.a === 0) bg = rgb(fallbackBg);
  if (!fg || !bg) return null;
  const a = lum(fg), b = lum(bg);
  const hi = Math.max(a, b), lo = Math.min(a, b);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

const INDEX_HTML = await readFile(join(ROOT, "index.html"), "utf8");
const MAKERS = JSON.parse(await readFile(join(ROOT, "makers.json"), "utf8")).makers;
const byName = Object.fromEntries(payload.results.map((r) => [r.name, r]));
const failures = payload.results.filter((r) => !r.ok);
if (!payload.done) failures.push({ name: "harness", error: "did not finish every scenario under the time budget" });
const results = checks(byName).concat(await staticChecksCached);
const failed = results.filter((c) => !c.ok);

const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

console.log(`\nMaker Map smoke test — ${payload.results.length} scenarios, ${results.length} checks\n`);
let lastScenario = null;
for (const c of results) {
  if (c.scenario !== lastScenario) { console.log(`  ${c.scenario}`); lastScenario = c.scenario; }
  const mark = c.ok ? green("PASS") : red("FAIL");
  const detail = !c.ok && c.detail !== undefined ? dim(`  got: ${JSON.stringify(c.detail)}`) : "";
  console.log(`    ${mark}  ${c.desc}${detail}`);
}
for (const f of failures) console.log(`    ${red("FAIL")}  scenario crashed: ${f.name} — ${f.error}`);

const total = results.length + failures.length;
const bad = failed.length + failures.length;
if (bad === 0) {
  console.log(`\n${green(`All ${total} checks passed.`)}\n`);
  process.exit(0);
}
console.log(`\n${red(`${bad} of ${total} checks failed.`)}\n`);
process.exit(1);
