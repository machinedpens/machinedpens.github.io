// Pattern Forge recipe validator and local prompt engine.
// Run: node --test tools/pattern-forge.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateRecipe as workerValidate, extractJson as workerExtract } from "../pattern-worker/src/recipe.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const R = createRequire(import.meta.url)(path.join(ROOT, "pattern-forge", "recipe.js"));

test("validateRecipe clamps wild numbers and unknown families", () => {
  const rec = R.validateRecipe({
    family: "laser-etched-unicorn",
    depth: 9,
    spacing: -2,
    twist: 4,
    scale: 0.01,
    finish: "neon",
    voltage: 400,
    twoTone: "true",
    accentVoltage: -10,
    model: "A".repeat(80),
    note: "n".repeat(200),
    seed: 42
  });
  assert.equal(R.FAMILIES.includes(rec.family), true);
  assert.equal(rec.depth, 1);
  assert.equal(rec.spacing, 0.18);
  assert.equal(rec.twist, 1);
  assert.equal(rec.scale, 0.45);
  assert.equal(rec.voltage, 110);
  assert.equal(rec.twoTone, true);
  assert.equal(rec.accentVoltage, 0);
  assert.ok(rec.model.length <= 36);
  assert.ok(rec.note.length <= 160);
  assert.ok(rec.price.length > 0);
  assert.ok(rec.drop.length > 0);
});

test("local engine maps inspiration chips onto the matching families", () => {
  assert.equal(R.localRecipeFromPrompt("dragon scales").family, "dragon");
  assert.equal(R.localRecipeFromPrompt("Japanese waves").family, "wave");
  assert.equal(R.localRecipeFromPrompt("topographic canyon").family, "topo");
  assert.equal(R.localRecipeFromPrompt("circuit board").family, "circuit");
  assert.equal(R.localRecipeFromPrompt("honeycomb stealth").family, "cellular");
  assert.equal(R.localRecipeFromPrompt("meteorite craters").family, "craters");
  assert.equal(R.localRecipeFromPrompt("art deco flutes").family, "guilloche");
  assert.equal(R.localRecipeFromPrompt("hybrid crystal lattice").family, "voronoi");
  assert.equal(R.localRecipeFromPrompt("sine twist helix").family, "wave");
  assert.equal(R.localRecipeFromPrompt("extreme hedgehog knurl").family, "cellular");
  assert.equal(R.localRecipeFromPrompt("tactical cheese grater").family, "cellular");
  assert.equal(R.localRecipeFromPrompt("grandma's doily in Grade 5 Ti").family, "voronoi");
});

test("silly prompts still return boutique drop copy", () => {
  const rec = R.localRecipeFromPrompt("overpriced $377 AI hype pattern");
  assert.match(rec.price, /377|tariff|drop|Sold/i);
  assert.ok(rec.stamp.length > 3);
  assert.ok(rec.note.length > 10);
});

test("local engine reads finish words and stays deterministic", () => {
  const a = R.localRecipeFromPrompt("dragon scales in cobalt");
  const b = R.localRecipeFromPrompt("dragon scales in cobalt");
  assert.equal(a.finish, "cobalt");
  assert.deepEqual(a, b);
  assert.equal(R.localRecipeFromPrompt("raw titanium honeycomb").finish, "raw");
});

test("extractJson pulls an object out of noisy model text", () => {
  const obj = R.extractJson("sure\n```json\n{\"family\":\"wave\",\"depth\":0.4}\n```");
  assert.equal(obj.family, "wave");
  assert.equal(workerExtract("nope"), null);
});

test("worker validator matches the browser schema bounds", () => {
  const rec = workerValidate({ family: "craters", depth: 0.7, finish: "gold", twoTone: true });
  assert.equal(rec.family, "craters");
  assert.equal(rec.finish, "gold");
  assert.equal(rec.voltage, 56);
  assert.equal(rec.twoTone, true);
});

test("commission scoring rewards a matching brief", () => {
  const brief = R.COMMISSIONS.find((c) => c.id === "myth");
  assert.ok(R.COMMISSIONS.some((c) => c.id === "chaos"));
  const good = R.validateRecipe({ family: "dragon", finish: "purple", depth: 0.8, spacing: 0.3, voltage: 28 });
  const bad = R.validateRecipe({ family: "guilloche", finish: "gold", depth: 0.2, spacing: 0.9, voltage: 56 });
  const hi = R.scoreCommission(good, brief);
  const lo = R.scoreCommission(bad, brief);
  assert.ok(hi.total > lo.total);
  assert.ok(hi.feedback.length > 10);
});
