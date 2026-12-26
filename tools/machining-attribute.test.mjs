// Machining attribute: makers.json values, map filter wiring, and maker-page rendering.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFile(join(ROOT, p), "utf8");
const makers = JSON.parse(await read("makers.json")).makers;
const ALLOWED = ["in-house", "contract", "hybrid"];
const PILL = { "in-house": "In-house", contract: "Contract machined", hybrid: "Hybrid" };
const ROW = { "in-house": "Machined in-house", contract: "Contract machined", hybrid: "Hybrid" };

// Same rule the map uses: only a verified value counts; anything else shows nothing.
const machiningValue = (m) => (m && ALLOWED.includes(m.machining) ? m.machining : "");
const filterBy = (list, values) => (values.length ? list.filter((m) => values.includes(machiningValue(m))) : list.slice());

test("makers.json: 67 makers, 43 in-house, 5 contract, 3 hybrid, 16 without the field", () => {
  assert.equal(makers.length, 67);
  const counts = { "in-house": 0, contract: 0, hybrid: 0, omitted: 0 };
  for (const m of makers) {
    if (!("machining" in m)) { counts.omitted++; continue; }
    assert.ok(ALLOWED.includes(m.machining), `${m.slug} has unexpected machining value ${JSON.stringify(m.machining)}`);
    counts[m.machining]++;
  }
  assert.deepEqual(counts, { "in-house": 43, contract: 5, hybrid: 3, omitted: 16 });
});

test("makers.json: no maker stores an unverified/unknown machining value", () => {
  for (const m of makers) {
    if ("machining" in m) assert.ok(!/unverified|unknown/i.test(String(m.machining)), m.slug);
  }
});

test("filter: All shows every maker; a value shows only makers with that verified value", () => {
  assert.equal(filterBy(makers, []).length, 67);
  assert.equal(filterBy(makers, ["in-house"]).length, 43);
  assert.equal(filterBy(makers, ["contract"]).length, 5);
  assert.equal(filterBy(makers, ["hybrid"]).length, 3);
  assert.equal(filterBy(makers, ["in-house", "hybrid"]).length, 46);
  const unverified = makers.filter((m) => !("machining" in m));
  for (const v of ALLOWED) {
    const got = new Set(filterBy(makers, [v]).map((m) => m.slug));
    for (const u of unverified) assert.ok(!got.has(u.slug), `${u.slug} should not match ${v}`);
  }
});

test("map.js: machining filter is wired into state, matching, drawer, active chips, reset and deep links", async () => {
  const js = await read("map.js");
  for (const needle of [
    "machiningFilters: []",
    'if (group === "machining") return state.machiningFilters;',
    "state.machiningFilters.some(function (v) { return matchesMachining(m, v); })",
    'section("machining-filter"',
    'group: "machining", key: "machining"',
    'row("machining", "Machining", [machining])',
  ]) assert.ok(js.includes(needle), "map.js missing: " + needle);
  assert.equal((js.match(/state\.machiningFilters = \[\];/g) || []).length >= 2, true, "reset clears machining");
  assert.ok(!/Unverified/.test(js), "map.js must not display Unverified");
  const html = await read("index.html");
  assert.ok(html.includes('id="machining-chips"'), "drawer has machining chips");
});

test("maker pages: verified makers show the attribute; makers without a value show nothing", async () => {
  let shown = 0;
  for (const m of makers) {
    const html = await read(`makers/${m.slug}/index.html`);
    const v = machiningValue(m);
    if (v) {
      shown++;
      assert.ok(html.includes(`<span class="maker-machining-pill">${PILL[v]}</span>`), `${m.slug} header pill`);
      assert.ok(html.includes(`<dt>Machining</dt><dd>${ROW[v]}</dd>`), `${m.slug} About row`);
    } else {
      assert.ok(!html.includes("maker-machining"), `${m.slug} should have no machining pill`);
      assert.ok(!html.includes("<dt>Machining</dt>"), `${m.slug} should have no Machining row`);
    }
    assert.ok(!/contract machined[^<]*(bad|warning)/i.test(html));
  }
  assert.equal(shown, 51);
});
