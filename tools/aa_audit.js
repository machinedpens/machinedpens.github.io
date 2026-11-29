#!/usr/bin/env node
/* WCAG AA contrast audit for the Maker Map themes.
 *
 *   node tools/aa_audit.js                # coffee light + dark
 *   node tools/aa_audit.js coffee-dark terminal-dark
 *   node tools/aa_audit.js --all          # every theme in both modes
 *
 * Serves the folder, opens tools/aa_audit.html in headless Chrome per mode, and checks every
 * element that owns text against its first opaque ancestor background, in three states:
 * page, card open, Filters drawer open. Text counts as large at >=18.66px, or >=14px bold,
 * where WCAG allows 3:1 instead of 4.5:1.
 *
 * Exit 0 = all pass, 1 = at least one failure, 2 = the harness could not run.
 * Needs Node 18+ and Chrome (CHROME=/path/to/chrome overrides the usual locations).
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
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8", ".txt": "text/plain; charset=utf-8"
};
const MODES = {
  all: ["default-light", "default-dark", "terminal-light", "terminal-dark",
        "notebook-light", "notebook-dark", "coffee", "coffee-dark"]
};

function findChrome() {
  const candidates = [
    process.env.CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"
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
    if (!file.startsWith(ROOT)) return res.writeHead(403).end("nope");
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404).end("not found"); }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1",
    () => resolve({ server, port: server.address().port })));
}

function runChrome(chrome, url, profile, budget) {
  const args = [
    "--headless=new", "--disable-gpu", "--no-sandbox", "--disable-dev-shm-usage",
    "--hide-scrollbars", "--window-size=1280,1000",
    `--user-data-dir=${profile}`, `--virtual-time-budget=${budget}`, "--dump-dom", url
  ];
  return new Promise((resolve, reject) => {
    execFile(chrome, args, { maxBuffer: 64 * 1024 * 1024, timeout: 120000 }, (err, stdout) => {
      if (err && !stdout) return reject(new Error(err.message.split("\n")[0]));
      resolve(stdout);
    });
  });
}

function payloadOf(dom) {
  const m = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
  if (!m) return null;
  let text = m[1];
  const ents = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
  text = text.replace(/&(?:amp|lt|gt|quot|#39);/g, (k) => ents[k]);
  try { return JSON.parse(text); } catch { return null; }
}

const argv = process.argv.slice(2);
let modes;
if (argv.includes("--all")) modes = MODES.all;
else if (argv.length) modes = argv.filter((a) => !a.startsWith("-"));
else modes = ["coffee", "coffee-dark"];

const chrome = findChrome();
const { server, port } = await serve();
const profile = mkdtempSync(join(tmpdir(), "aa-audit-"));
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

let totalFailures = 0;
let totalChecked = 0;
const report = [];

try {
  for (const mode of modes) {
    const url = `http://127.0.0.1:${port}/tools/aa_audit.html?mode=${encodeURIComponent(mode)}`;
    let payload = null;
    for (const budget of [30000, 60000]) {
      payload = payloadOf(await runChrome(chrome, url, profile, budget));
      if (payload?.done) break;
    }
    if (!payload?.done) {
      console.error(red(`\n${mode}: harness did not finish`));
      process.exitCode = 2;
      continue;
    }
    if (payload.error) {
      console.error(red(`\n${mode}: ${payload.error}`));
      process.exitCode = 2;
      continue;
    }
    const fails = payload.states.reduce((n, s) => n + s.failures, 0);
    const checked = payload.states.reduce((n, s) => n + s.checked, 0);
    totalFailures += fails;
    totalChecked += checked;
    console.log(`\n${mode}  ${checked} text elements checked — ` +
      (fails ? red(`${fails} below AA`) : green("all pass")));
    for (const st of payload.states) {
      if (!st.failures) continue;
      console.log(`  ${st.state}: ${st.failures} of ${st.checked}`);
      for (const w of st.worst) {
        console.log(`    ${red("✗")} ${dim(`${w.ratio}:1 (needs ${w.need})`)} ${w.el} ${dim(`"${w.text}"`)} ` +
          dim(`${w.size}px/${w.weight}`));
      }
    }
    report.push({ mode, checked, fails });
  }
} finally {
  server.close();
  rmSync(profile, { recursive: true, force: true });
}

if (totalFailures === 0 && !process.exitCode) {
  console.log(`\n${green(`WCAG AA: all ${totalChecked} text elements pass across ${modes.length} mode(s).`)}\n`);
  process.exit(0);
}
if (!process.exitCode) {
  console.log(`\n${red(`${totalFailures} contrast failure(s) across ${modes.length} mode(s).`)}\n`);
  process.exit(1);
}
process.exit(process.exitCode);
