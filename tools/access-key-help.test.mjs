import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../stock-watch/index.html", import.meta.url), "utf8");
const script = html.match(/<script id="access-key-link">([\s\S]*?)<\/script>/);

function run(query) {
  assert.ok(script, "access-key-link script exists");
  const url = new URL("https://machinedpens.github.io/stock-watch/" + query);
  const state = { page: "stock-watch" };
  const replacements = [];
  const location = { pathname: url.pathname, search: url.search, hash: url.hash, href: url.href };
  const window = {};
  const context = {
    window, location, URL, URLSearchParams,
    history: {
      state,
      replaceState(s, title, next) {
        replacements.push({ s, next });
        const updated = new URL(next, url);
        Object.assign(location, { pathname: updated.pathname, search: updated.search, hash: updated.hash, href: updated.href });
      }
    }
  };
  vm.runInNewContext(script[1], context);
  return { window, location, replacements, state };
}

test("captures and strips the access key, preserving other params and hash", () => {
  const r = run("?pen=https%3A%2F%2Fexample.com%2Fp&key=abc%2B123&src=push&mode=terminal#autmog");
  assert.equal(r.window.MPKeyLink, "abc+123");
  const params = new URLSearchParams(r.location.search);
  assert.equal(params.has("key"), false);
  assert.equal(params.get("pen"), "https://example.com/p");
  assert.equal(params.get("src"), "push");
  assert.equal(params.get("mode"), "terminal");
  assert.equal(r.location.hash, "#autmog");
  assert.equal(r.replacements.length, 1);
  assert.equal(r.replacements[0].s, r.state);
});

test("strips empty and duplicate key params", () => {
  assert.equal(run("?key=").location.href, "https://machinedpens.github.io/stock-watch/");
  const r = run("?key=%20demo%20&key=other#in-stock");
  assert.equal(r.window.MPKeyLink, "demo");
  assert.equal(r.location.href, "https://machinedpens.github.io/stock-watch/#in-stock");
});

test("leaves URLs without a key untouched", () => {
  const r = run("?pen=abc&monkey=1#autmog");
  assert.equal(r.window.MPKeyLink, undefined);
  assert.equal(r.replacements.length, 0);
  assert.equal(r.location.search, "?pen=abc&monkey=1");
});

test("key is captured before analytics scripts load", () => {
  assert.ok(html.indexOf('id="access-key-link"') < html.indexOf('/behavior.js'));
});
