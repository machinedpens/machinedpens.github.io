export const DIRECTORY_URL = "https://machinedpens.github.io/.well-known/http-message-signatures-directory";
export const WBA_DIRECTORY_CONTENT_TYPE = "application/http-message-signatures-directory+json";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const encoder = new TextEncoder();

function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64[(triple >> 18) & 63];
    out += B64[(triple >> 12) & 63];
    out += hasB ? B64[(triple >> 6) & 63] : "=";
    out += hasC ? B64[triple & 63] : "=";
  }
  return out;
}

function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64ToBytes(str) {
  const clean = String(str).replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "");
  if (!clean) throw new Error("invalid base64");
  const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
  const bytes = [];
  for (let i = 0; i < padded.length; i += 4) {
    const aChar = padded[i];
    const bChar = padded[i + 1];
    const cChar = padded[i + 2];
    const dChar = padded[i + 3];
    const a = B64.indexOf(aChar);
    const b = B64.indexOf(bChar);
    const c = cChar === "=" ? 0 : B64.indexOf(cChar);
    const d = dChar === "=" ? 0 : B64.indexOf(dChar);
    if (a < 0 || b < 0 || c < 0 || d < 0) throw new Error("invalid base64");
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    bytes.push((triple >> 16) & 255);
    if (cChar !== "=") bytes.push((triple >> 8) & 255);
    if (dChar !== "=") bytes.push(triple & 255);
  }
  return new Uint8Array(bytes);
}

function parseSecret(secretJson) {
  try {
    if (!secretJson) return null;
    let obj;
    if (typeof secretJson === "string") {
      const trimmed = secretJson.trim();
      if (!trimmed) return null;
      obj = JSON.parse(trimmed);
    } else if (typeof secretJson === "object") {
      obj = secretJson;
    } else {
      return null;
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    if (obj.kty !== "OKP" || obj.crv !== "Ed25519") return null;
    if (typeof obj.x !== "string" || !obj.x) return null;
    return obj;
  } catch {
    return null;
  }
}

async function thumbprint(x) {
  const json = `{"crv":"Ed25519","kty":"OKP","x":"${x}"}`;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(json));
  return bytesToBase64Url(new Uint8Array(digest));
}

export async function loadSigner(secretJson) {
  try {
    const obj = parseSecret(secretJson);
    if (!obj) return null;
    if (typeof obj.d !== "string" || !obj.d) return null;
    let xBytes;
    let dBytes;
    try {
      xBytes = base64ToBytes(obj.x);
      dBytes = base64ToBytes(obj.d);
    } catch {
      return null;
    }
    if (xBytes.length !== 32 || dBytes.length !== 32) return null;
    const privateKey = await globalThis.crypto.subtle.importKey(
      "jwk",
      { kty: "OKP", crv: "Ed25519", d: obj.d, x: obj.x },
      { name: "Ed25519" },
      false,
      ["sign"]
    );
    let publicKey = null;
    try {
      publicKey = await globalThis.crypto.subtle.importKey(
        "jwk",
        { kty: "OKP", crv: "Ed25519", x: obj.x },
        { name: "Ed25519" },
        false,
        ["verify"]
      );
    } catch {
      publicKey = null;
    }
    const keyid = await thumbprint(obj.x);
    const sign = async (data) => {
      const bytes = typeof data === "string" ? encoder.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
      const sig = await globalThis.crypto.subtle.sign({ name: "Ed25519" }, privateKey, bytes);
      return new Uint8Array(sig);
    };
    const signer = { keyid, sign };
    Object.defineProperties(signer, {
      kid: { value: keyid },
      privateKey: { value: privateKey },
      key: { value: privateKey },
      _key: { value: privateKey },
      publicKey: { value: publicKey },
      signRequest: { value: (opts) => signRequest(signer, opts) }
    });
    return signer;
  } catch {
    return null;
  }
}

export async function publicJwks(secretJson) {
  try {
    const obj = parseSecret(secretJson);
    if (!obj) return { keys: [] };
    let xBytes;
    try {
      xBytes = base64ToBytes(obj.x);
    } catch {
      return { keys: [] };
    }
    if (xBytes.length !== 32) return { keys: [] };
    const kid = await thumbprint(obj.x);
    return { keys: [{ kty: "OKP", crv: "Ed25519", x: obj.x, kid }] };
  } catch {
    return { keys: [] };
  }
}

async function signBytes(signer, bytes) {
  if (typeof signer.sign === "function") {
    const out = await signer.sign(bytes);
    if (typeof out === "string") return base64ToBytes(out);
    return out instanceof Uint8Array ? out : new Uint8Array(out);
  }
  const key = signer.sign || signer.privateKey || signer.key || signer._key || (signer.type === "private" ? signer : null);
  if (key && typeof key === "object") {
    const sig = await globalThis.crypto.subtle.sign({ name: "Ed25519" }, key, bytes);
    return new Uint8Array(sig);
  }
  throw new TypeError("signer cannot sign");
}

export async function signRequest(signer, options = {}) {
  if (!signer) throw new TypeError("signer required");
  const opts = options || {};
  const directoryUrl = opts.directoryUrl || DIRECTORY_URL;
  const ttl = opts.ttl == null ? 60 : opts.ttl;
  const tag = opts.tag == null ? "web-bot-auth" : String(opts.tag);
  const nowRaw = opts.now == null ? Math.floor(Date.now() / 1000) : opts.now;
  const created = Math.floor(nowRaw);
  const expires = Math.floor(created + ttl);
  let authority;
  const url = opts.url;
  if (url instanceof URL) {
    authority = url.host;
  } else if (typeof url === "string" && url) {
    try {
      authority = new URL(url).host;
    } catch {
      authority = url.replace(/^https?:\/\//, "").split("/")[0];
    }
  } else if (url && typeof url.host === "string" && url.host) {
    authority = url.host;
  } else {
    throw new TypeError("url required");
  }
  const keyid = signer.keyid || signer.kid;
  if (!keyid || typeof keyid !== "string") throw new TypeError("signer keyid required");
  const nonceBytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(nonceBytes);
  const nonce = bytesToBase64Url(nonceBytes);
  const params = `("@authority" "signature-agent");created=${created};expires=${expires};keyid="${keyid}";alg="ed25519";nonce="${nonce}";tag="${tag}"`;
  const base = `"@authority": ${authority}\n"signature-agent": "${directoryUrl}"\n"@signature-params": ${params}`;
  const sigBytes = await signBytes(signer, encoder.encode(base));
  const sigB64 = bytesToBase64(sigBytes);
  return {
    "Signature-Agent": `"${directoryUrl}"`,
    "Signature-Input": `sig1=${params}`,
    Signature: `sig1=:${sigB64}:`
  };
}
