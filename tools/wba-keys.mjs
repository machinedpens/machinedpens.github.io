import { writeFileSync } from "node:fs";
import { publicJwks } from "../push-worker/src/wba.mjs";

const USAGE = "usage: node tools/wba-keys.mjs generate [--public] | directory [--out <path>]";

async function generatePrivateJwk() {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  return crypto.subtle.exportKey("jwk", pair.privateKey);
}

export async function run(argv, env, io) {
  const stdout = io && typeof io.stdout === "function" ? io.stdout : (s) => process.stdout.write(s);
  const stderr = io && typeof io.stderr === "function" ? io.stderr : (s) => process.stderr.write(s);
  if (!Array.isArray(argv) || argv.length === 0) {
    stderr(USAGE + "\n");
    return 1;
  }
  const cmd = argv[0];
  if (cmd === "generate") {
    const privateJwk = await generatePrivateJwk();
    const secret = { kty: "OKP", crv: "Ed25519", d: privateJwk.d, x: privateJwk.x };
    stderr("warning: this private JWK goes into `wrangler secret put WEB_BOT_AUTH_PRIVATE_KEY` and a GitHub secret of the same name.\n");
    stdout(JSON.stringify(secret) + "\n");
    if (argv.includes("--public")) {
      const jwks = await publicJwks(JSON.stringify(secret));
      stdout(JSON.stringify(jwks) + "\n");
    }
    return 0;
  }
  if (cmd === "directory") {
    const secretJson = env && env.WEB_BOT_AUTH_PRIVATE_KEY;
    if (!secretJson) {
      stderr("error: WEB_BOT_AUTH_PRIVATE_KEY is not set\n");
      return 1;
    }
    const jwks = await publicJwks(secretJson);
    if (argv.includes("--out")) {
      const idx = argv.indexOf("--out");
      const file = argv[idx + 1];
      if (!file) {
        stderr("error: --out requires a path\n");
        return 1;
      }
      writeFileSync(file, JSON.stringify(jwks, null, 2) + "\n");
    } else {
      stdout(JSON.stringify(jwks) + "\n");
    }
    return 0;
  }
  stderr(USAGE + "\n");
  return 1;
}

const invokedDirectly = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (invokedDirectly) {
  run(process.argv.slice(2), process.env).catch(() => {});
}
