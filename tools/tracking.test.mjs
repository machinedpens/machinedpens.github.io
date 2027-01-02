import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function readSource(rel) {
  return readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
}

test("track.js exists, defines window.MPTrack, uses STILL guard, and calls goatcounter with event: true", () => {
  const src = readSource("track.js");
  assert.ok(src.includes("window.MPTrack"), "track.js defines window.MPTrack");
  assert.ok(src.includes("/[?&]still=1\\b/"), "track.js uses the STILL guard");
  assert.ok(src.includes("event: true"), "track.js calls goatcounter with event: true");
});

test("slug() extracted from track.js behaves as expected", () => {
  const trackSrc = readSource("track.js");
  const marker = "function slug(text) {";
  const start = trackSrc.indexOf(marker);
  assert.notEqual(start, -1, "track.js defines function slug(text) {");

  const open = trackSrc.indexOf("{", start);
  let depth = 0;
  let end = -1;
  for (let i = open; i < trackSrc.length; i++) {
    if (trackSrc[i] === "{") depth++;
    else if (trackSrc[i] === "}") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  assert.notEqual(end, -1, "slug() has a matching closing brace");

  const src = trackSrc.slice(start, end + 1);
  const slug = new Function(src + "; return slug;")();

  assert.equal(slug("Hello World!"), "hello-world");
  assert.equal(slug("Café"), "cafe");
  assert.ok(
    slug("Clickshift™ \"Skelly Helix\" - Custom Titanium Pen").startsWith("clickshift-skelly-helix"),
    "slug() handles trademark, quotes, and dashes"
  );
  assert.equal(slug("---"), "item");
  assert.equal(slug(""), "item");
  assert.ok(slug("x".repeat(100)).length <= 60, "slug() cuts to 60 characters");
});

test("sw.js notificationclick adds src=push for same-origin targets", () => {
  const src = readSource("sw.js");
  assert.ok(src.includes("target.searchParams.set('src', 'push')"), "sw.js sets src=push");
  assert.ok(src.includes("maker-"), "sw.js handles maker- tag");
  assert.ok(
    src.includes("target.origin === self.location.origin"),
    "sw.js guards src=push by same-origin check"
  );
});

test("track.js handles src=push", () => {
  const src = readSource("track.js");
  assert.ok(src.includes('params.get("src") === "push"'), "track.js checks src=push");
  assert.ok(src.includes('"push-open/"'), "track.js tracks push-open");
  assert.ok(src.includes("history.replaceState"), "track.js strips push params via history.replaceState");
});

test("every GoatCounter page (except drops-restocks) also loads track.js", () => {
  const pages = [
    "index.html",
    "map/index.html",
    "stock-watch/index.html",
    "changelog/index.html",
    "mogswipe/index.html",
    "makers/ajoto/index.html",
    "retailers/asc/index.html",
  ];
  for (const page of pages) {
    const html = readSource(page);
    assert.ok(html.includes("data-goatcounter"), `${page} loads GoatCounter`);
    assert.ok(html.includes("/track.js?v="), `${page} loads track.js`);
  }
});

test("drops-restocks/index.html loads GoatCounter", () => {
  const html = readSource("drops-restocks/index.html");
  assert.ok(html.includes("data-goatcounter"), "drops-restocks/index.html loads GoatCounter");
});

test("restocks.js contains Stock Watch tracking events", () => {
  const src = readSource("restocks.js");
  assert.ok(src.includes("stock-search"), "restocks.js contains stock-search");
  assert.ok(src.includes("stock-refresh"), "restocks.js contains stock-refresh");
  assert.ok(src.includes("stock-fav/on"), "restocks.js contains stock-fav/on");
  assert.ok(src.includes("stock-fav/off"), "restocks.js contains stock-fav/off");
  assert.ok(src.includes("data-shop="), "restocks.js contains data-shop=");
});

test("push-ui.js contains push tracking events", () => {
  const src = readSource("push-ui.js");
  assert.ok(src.includes('"push-on"'), 'push-ui.js contains "push-on"');
  assert.ok(src.includes('"push-off"'), 'push-ui.js contains "push-off"');
  assert.ok(src.includes('"push-bad-code"'), 'push-ui.js contains "push-bad-code"');
  assert.ok(src.includes('"push-save/"'), 'push-ui.js contains "push-save/"');
});

test("mogswipe/mogswipe.js contains wall-share tracking", () => {
  const src = readSource("mogswipe/mogswipe.js");
  assert.ok(src.includes("mogswipe/wall-share"), "mogswipe.js contains mogswipe/wall-share");
});
