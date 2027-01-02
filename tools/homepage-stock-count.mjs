// Counts the pens shown by the Stock Watch "In stock" tab, using the same grouping code.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

export async function stockCount() {
  const src = await readFile(join(ROOT, "restocks.js"), "utf8");
  const cut = (a, b) => {
    const i = src.indexOf(a), j = src.indexOf(b, i);
    if (i < 0 || j < 0) throw new Error("homepage-stock-count: restocks.js layout changed near " + a);
    return src.slice(i, j);
  };
  const code = [
    cut("  var MODEL_GROUP_MAKERS", "  // Round 1"),
    cut("  function groupByProduct(items)", "  // Round 1"),
    cut("  function groupRetailerModels(groups, isRetailer)", "  function groupByProduct(items)"),
  ].join("\n");
  const fns = new Function("var itemPreorder = function(){ return false; };\n" + code + "\nreturn { groupByProduct, groupRetailerModels };")();
  const MF = require(join(ROOT, "maker-filter.js"));
  const j = async (p) => JSON.parse(await readFile(join(ROOT, p), "utf8"));
  const f = MF.create(await j("makers.json"), await j("data/retailer-brand-aliases.json"));
  const d = f.filterData(await j("data/restocks.json"));
  const makers = {};
  for (const w of d.watch || []) {
    const snap = (d.stock_now || {})[w.id] || {};
    const items = Array.isArray(snap.items) ? snap.items : [];
    const isRetailer = !!(w.retailer || !w.maker_slug);
    const groups = fns.groupRetailerModels(fns.groupByProduct(items), isRetailer);
    for (const g of groups) {
      const slug = g.maker || w.maker_slug || g.brand || "other";
      (makers[slug] ||= []).push(g);
    }
  }
  return Object.values(makers).reduce((n, g) => n + g.length, 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await stockCount());
