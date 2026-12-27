// Pattern Forge recipe validator and local prompt engine.
// Run: node --test tools/pattern-forge.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateRecipe as workerValidate, extractJson as workerExtract } from "../pattern-worker/src/recipe.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const R = createRequire(import.meta.url)(path.join(ROOT, "pattern-forge", "recipe.js"));
const Maps = createRequire(import.meta.url)(path.join(ROOT, "pattern-forge", "maps.js"));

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

test("3D height field keeps lands high and pockets deep", () => {
  const rec = R.localRecipeFromPrompt("honeycomb stealth, raw titanium");
  let min = 1, max = 0;
  for (let i = 0; i < 40; i++) {
    const h = Maps.heightAt((i % 10) / 10, Math.floor(i / 10) / 4, rec);
    assert.ok(h >= 0 && h <= 1);
    if (h < min) min = h;
    if (h > max) max = h;
  }
  assert.ok(max > 0.7, "lands stay high");
  assert.ok(min < 0.35, "pockets cut deep");
});

test("PBR bake writes albedo, normals, roughness, metalness, AO, and displacement", () => {
  const rec = R.localRecipeFromPrompt("dragon scales in cobalt");
  const bake = Maps.bakeMaps(rec, { width: 64, height: 32, mill: 1, prompt: "dragon scales in cobalt" });
  assert.equal(bake.width, 64);
  assert.equal(bake.height, 32);
  assert.equal(bake.albedo.length, 64 * 32 * 4);
  assert.equal(bake.normal.length, bake.albedo.length);
  assert.equal(bake.displacement.length, bake.albedo.length);
  assert.equal(bake.heightField.length, 64 * 32);
  const blank = Maps.bakeMaps(rec, { width: 64, height: 32, mill: 0 });
  const mid = Maps.compositeMill(bake, blank, 0.5);
  assert.equal(mid.width, 64);
  assert.equal(mid.albedo.length, bake.albedo.length);
  assert.equal(bake.ao.length, bake.albedo.length);
  assert.ok(bake.material.metalness > 0.8);
  const raw = Maps.materialFromRecipe(R.localRecipeFromPrompt("raw titanium honeycomb"), "raw titanium");
  assert.match(raw.name, /titanium/i);
  const zr = Maps.materialFromRecipe(rec, "black zirconium dragon scales");
  assert.equal(zr.name, "zirconium");
});

test("Pattern Forge page vendors Three.js and exposes 3D camera presets", () => {
  const html = readFileSync(path.join(ROOT, "pattern-forge", "index.html"), "utf8");
  const render = readFileSync(path.join(ROOT, "pattern-forge", "render.js"), "utf8");
  assert.match(html, /type="importmap"/);
  assert.match(html, /vendor\/three\/build\/three\.module\.js/);
  assert.match(html, /data-preset="hero"/);
  assert.match(html, /data-preset="macro"/);
  assert.match(html, /data-preset="turntable"/);
  assert.match(render, /WebGLRenderer/);
  assert.match(render, /OrbitControls/);
  assert.match(render, /displacementMap/);
  assert.match(render, /PMREMGenerator/);
  assert.equal(existsSync(path.join(ROOT, "pattern-forge", "vendor", "three", "build", "three.module.js")), true);
  assert.equal(existsSync(path.join(ROOT, "pattern-forge", "vendor", "three", "build", "three.core.js")), true);
  assert.equal(existsSync(path.join(ROOT, "pattern-forge", "vendor", "three", "addons", "controls", "OrbitControls.js")), true);
});
