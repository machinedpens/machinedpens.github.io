import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSigner, publicJwks, signRequest, DIRECTORY_URL, WBA_DIRECTORY_CONTENT_TYPE } from "../push-worker/src/wba.mjs";

async function makeKey() {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const secret = { kty: "OKP", crv: "Ed25519", d: privateJwk.d, x: privateJwk.x };
  return { pair, privateJwk, secret, secretJson: JSON.stringify(secret) };
}

async function expectedThumbprint(x) {
  const json = `{"crv":"Ed25519","kty":"OKP","x":"${x}"}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return Buffer.from(digest).toString("base64url");
}

test("constants", () => {
  assert.equal(DIRECTORY_URL, "https://machinedpens.github.io/.well-known/http-message-signatures-directory");
  assert.equal(WBA_DIRECTORY_CONTENT_TYPE, "application/http-message-signatures-directory+json");
});

test("loadSigner returns null for garbage", async () => {
  const short = Buffer.from([1, 2, 3]).toString("base64url");
  const bads = [
    null,
    undefined,
    "",
    "   ",
    "not json",
    "{}",
    "[]",
    "null",
    123,
    {},
    JSON.stringify({ kty: "RSA", crv: "Ed25519", d: "x", x: "y" }),
    JSON.stringify({ kty: "OKP", crv: "X25519", d: "abc", x: "abc" }),
    JSON.stringify({ kty: "OKP", crv: "Ed25519", x: "abc" }),
    JSON.stringify({ kty: "OKP", crv: "Ed25519", d: "abc" }),
    JSON.stringify({ kty: "OKP", crv: "Ed25519", d: short, x: short })
  ];
  for (const bad of bads) {
    assert.equal(await loadSigner(bad), null, String(bad));
  }
});

test("keyid equals RFC 7638 thumbprint computed independently", async () => {
  const { secret, secretJson } = await makeKey();
  const signer = await loadSigner(secretJson);
  assert.ok(signer);
  assert.equal(signer.keyid, await expectedThumbprint(secret.x));
  assert.equal(typeof signer.sign, "function");
});

test("signRequest verifies over independently rebuilt signature base", async () => {
  const { pair, secretJson } = await makeKey();
  const signer = await loadSigner(secretJson);
  assert.ok(signer);
  const now = 1735689600;
  const url = "https://www.autmog.com/collections/currently-available/products.json?limit=250";
  const headers = await signRequest(signer, { method: "GET", url, now });
  assert.equal(headers["Signature-Agent"], `"${DIRECTORY_URL}"`);
  assert.ok(headers["Signature-Input"].startsWith('sig1=("@authority" "signature-agent")'));
  assert.ok(headers["Signature-Input"].includes(`created=${now}`));
  assert.ok(headers["Signature-Input"].includes(`expires=${now + 60}`));
  assert.ok(headers["Signature-Input"].includes(`keyid="${signer.keyid}"`));
  assert.ok(headers["Signature-Input"].includes(`alg="ed25519"`));
  assert.ok(headers["Signature-Input"].includes(`tag="web-bot-auth"`));
  const nonceMatch = headers["Signature-Input"].match(/nonce="([^"]+)"/);
  assert.ok(nonceMatch && nonceMatch[1]);
  const params = headers["Signature-Input"].slice("sig1=".length);
  const host = new URL(url).host;
  const base = `"@authority": ${host}\n"signature-agent": "${DIRECTORY_URL}"\n"@signature-params": ${params}`;
  const sigMatch = headers.Signature.match(/^sig1=:([^:]+):$/);
  assert.ok(sigMatch);
  const sigBytes = Buffer.from(sigMatch[1], "base64");
  const ok = await crypto.subtle.verify({ name: "Ed25519" }, pair.publicKey, sigBytes, new TextEncoder().encode(base));
  assert.equal(ok, true);
});

test("signRequest honours ttl, tag and directoryUrl", async () => {
  const { pair, secretJson } = await makeKey();
  const signer = await loadSigner(secretJson);
  const now = 1735689600;
  const directoryUrl = "https://example.com/.well-known/http-message-signatures-directory";
  const url = "https://www.autmog.com/robots.txt";
  const headers = await signRequest(signer, { method: "GET", url, now, ttl: 120, tag: "custom-tag", directoryUrl });
  assert.equal(headers["Signature-Agent"], `"${directoryUrl}"`);
  assert.ok(headers["Signature-Input"].includes(`created=${now}`));
  assert.ok(headers["Signature-Input"].includes(`expires=${now + 120}`));
  assert.ok(headers["Signature-Input"].includes(`tag="custom-tag"`));
  const params = headers["Signature-Input"].slice("sig1=".length);
  const base = `"@authority": ${new URL(url).host}\n"signature-agent": "${directoryUrl}"\n"@signature-params": ${params}`;
  const sigBytes = Buffer.from(headers.Signature.match(/^sig1=:([^:]+):$/)[1], "base64");
  assert.equal(await crypto.subtle.verify({ name: "Ed25519" }, pair.publicKey, sigBytes, new TextEncoder().encode(base)), true);
});

test("two calls produce different nonces", async () => {
  const { secretJson } = await makeKey();
  const signer = await loadSigner(secretJson);
  const url = "https://www.autmog.com/collections/currently-available/products.json?limit=250";
  const now = 1735689600;
  const h1 = await signRequest(signer, { method: "GET", url, now });
  const h2 = await signRequest(signer, { method: "GET", url, now });
  const n1 = h1["Signature-Input"].match(/nonce="([^"]+)"/)[1];
  const n2 = h2["Signature-Input"].match(/nonce="([^"]+)"/)[1];
  assert.ok(n1 && n2);
  assert.notEqual(n1, n2);
  assert.notEqual(h1.Signature, h2.Signature);
});

test("publicJwks contains no d", async () => {
  const { secret, secretJson } = await makeKey();
  const signer = await loadSigner(secretJson);
  const jwks = await publicJwks(secretJson);
  assert.equal(jwks.keys.length, 1);
  const k = jwks.keys[0];
  assert.equal(k.kty, "OKP");
  assert.equal(k.crv, "Ed25519");
  assert.equal(k.x, secret.x);
  assert.equal(k.kid, signer.keyid);
  assert.equal(k.kid, await expectedThumbprint(secret.x));
  assert.ok(!("d" in k));
  assert.ok(!JSON.stringify(jwks).includes('"d"'));
  assert.ok(!JSON.stringify(jwks).includes(secret.d));
});
