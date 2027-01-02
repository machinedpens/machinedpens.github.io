// Machining attribute: makers.json values, map filter wiring, and maker-page rendering.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFile(join(ROOT, p), "utf8");
const makers = JSON.parse(await read("makers.json")).makers;
const ALLOWED = ["in-house", "contract", "hybrid", "unconfirmed"];
const PILL = { "in-house": "In-house", contract: "Contract machined", hybrid: "Hybrid", unconfirmed: "Unconfirmed" };
const ROW = { "in-house": "Machined in-house", contract: "Contract machined", hybrid: "Hybrid", unconfirmed: "Unconfirmed" };

// Same rule the map uses: only a known value counts; anything else shows nothing.
const machiningValue = (m) => (m && ALLOWED.includes(m.machining) ? m.machining : "");
const filterBy = (list, values) => (values.length ? list.filter((m) => values.includes(machiningValue(m))) : list.slice());
const slugsWith = (v) => makers.filter((m) => m.machining === v).map((m) => m.slug).sort();

test("makers.json: 70 makers, 51 in-house, 11 contract, 3 hybrid, 5 unconfirmed, none missing", () => {
  assert.equal(makers.length, 70);
  const counts = { "in-house": 0, contract: 0, hybrid: 0, unconfirmed: 0 };
  for (const m of makers) {
    assert.ok("machining" in m, `${m.slug} has no machining value`);
    assert.ok(ALLOWED.includes(m.machining), `${m.slug} has unexpected machining value ${JSON.stringify(m.machining)}`);
    counts[m.machining]++;
  }
  assert.deepEqual(counts, { "in-house": 51, contract: 11, hybrid: 3, unconfirmed: 5 });
  assert.equal(51 + 11 + 3 + 5, makers.length);
});

test("makers.json: Teja's confirmed classifications", () => {
  for (const s of ["blank-forces", "ensso", "koenig", "maxmadco", "og-brad", "umburry", "hungoblin", "pawel-pilnik-pilecki"]) {
    assert.equal(makers.find((m) => m.slug === s)?.machining, "in-house", s);
  }
  for (const s of ["baronfig", "blackside-customs", "everyman", "studio-neat", "that-dutch-pen-guy"]) {
    assert.equal(makers.find((m) => m.slug === s)?.machining, "contract", s);
  }
  assert.deepEqual(slugsWith("unconfirmed"), ["gravitas", "kyuseido", "namisu", "sakura-craft-lab", "travelers-company"]);
  assert.deepEqual(slugsWith("hybrid"), ["big-idea-design", "mig-shed", "modern-fuel"]);
});

test("makers.json: no maker stores an unverified/unknown machining value", () => {
  for (const m of makers) assert.ok(!/unverified|unknown/i.test(String(m.machining)), m.slug);
});

test("filter: All shows every maker; a value shows only makers with that value", () => {
  assert.equal(filterBy(makers, []).length, 70);
  assert.equal(filterBy(makers, ["in-house"]).length, 51);
  assert.equal(filterBy(makers, ["contract"]).length, 11);
  assert.equal(filterBy(makers, ["hybrid"]).length, 3);
  assert.equal(filterBy(makers, ["unconfirmed"]).length, 5);
  assert.equal(filterBy(makers, ["in-house", "hybrid"]).length, 54);
  assert.deepEqual(filterBy(makers, ["unconfirmed"]).map((m) => m.slug).sort(), ["gravitas", "kyuseido", "namisu", "sakura-craft-lab", "travelers-company"]);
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
    '{ value: "unconfirmed", label: "Unconfirmed" }',
    '"unconfirmed": "Unconfirmed"',
  ]) assert.ok(js.includes(needle), "map.js missing: " + needle);
  assert.equal((js.match(/state\.machiningFilters = \[\];/g) || []).length >= 2, true, "reset clears machining");
  assert.ok(!/Unverified/.test(js), "map.js must not display Unverified");
  // Deep links accept every drawer chip id, so ?machining=unconfirmed works.
  assert.ok(/if \(group === "machining"\) return MACHINING_CHIPS;/.test(js), "deep links use MACHINING_CHIPS");
  // Quick-filter row keeps only the In-house chip.
  const quick = js.slice(js.indexOf("function quickChipsData"), js.indexOf("function chipLabelHtml"));
  assert.ok(quick.includes('group: "machining", value: "in-house"'));
  assert.ok(!quick.includes("unconfirmed"));
  const html = await read("map/index.html");
  assert.ok(html.includes('id="machining-chips"'), "drawer has machining chips");
});

test("map card: machining row uses the neutral label, including Unconfirmed", async () => {
  const js = await read("map.js");
  assert.ok(js.includes('if (machining) row("machining", "Machining", [machining]);'));
  assert.ok(js.includes('li.textContent = kind === "machining" ? id : attrLabel(id);'));
  const css = await read("style.css");
  assert.ok(css.includes(".attr-machining .attr-tag"));
});

test("maker pages: every maker shows its machining pill and About row, Unconfirmed included", async () => {
  const shown = { "in-house": 0, contract: 0, hybrid: 0, unconfirmed: 0 };
  for (const m of makers) {
    const html = await read(`makers/${m.slug}/index.html`);
    const v = machiningValue(m);
    assert.ok(v, `${m.slug} should have a machining value`);
    shown[v]++;
    assert.ok(html.includes(`<span class="maker-machining-pill">${PILL[v]}</span>`), `${m.slug} header pill`);
    assert.ok(html.includes(`<dt>Machining</dt><dd>${ROW[v]}</dd>`), `${m.slug} About row`);
    assert.ok(!/Unverified/.test(html) || m.slug === "confounded-machine", `${m.slug} shows Unverified`);
  }
  assert.deepEqual(shown, { "in-house": 51, contract: 11, hybrid: 3, unconfirmed: 5 });
  for (const s of ["gravitas", "kyuseido", "namisu", "sakura-craft-lab", "travelers-company"]) {
    const html = await read(`makers/${s}/index.html`);
    assert.ok(html.includes('<span class="maker-machining-pill">Unconfirmed</span>'), s);
    assert.ok(html.includes("<dt>Machining</dt><dd>Unconfirmed</dd>"), s);
  }
});
