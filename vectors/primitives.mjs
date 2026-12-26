// What the vector checks here are worked out with: Node's own primitives, and the two steps it has none for.
import * as crypto from "node:crypto";

export const hex = (s) => Buffer.from(s, "hex");
export const uuid = (id) => hex(id.replaceAll("-", ""));
export const ascii = (s) => Buffer.from(s, "latin1");
export const cat = (...parts) => Buffer.concat(parts.map((p) => (typeof p === "string" ? ascii(p) : Buffer.from(p))));
export const sha256 = (...parts) => crypto.createHash("sha256").update(cat(...parts)).digest();
export const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();
export const NONE = Buffer.alloc(0);

// RFC 5869. (An empty salt is as good as 32 zeros.)
export const extract = (salt, ikm) => hmac(salt, ikm);
export function expand(prk, info, len) {
  let out = NONE;
  let last = NONE;
  for (let i = 1; out.length < len; i++) {
    last = hmac(prk, cat(last, info, [i]));
    out = cat(out, last);
  }
  return out.subarray(0, len);
}
export const hkdf = (salt, ikm, info, len) => expand(extract(salt, ikm), info, len);

// draft-irtf-cfrg-xchacha: HChaCha20 for a key of the frame's own, then ChaCha20-Poly1305 of RFC 8439.
function hchacha20(key, nonce16) {
  const s = new Uint32Array(16);
  const all = cat("expand 32-byte k", key, nonce16);
  for (let i = 0; i < 16; i++) s[i] = all.readUInt32LE(4 * i);
  const rotl = (x, n) => (x << n) | (x >>> (32 - n));
  const quarter = (a, b, c, d) => {
    s[a] += s[b]; s[d] = rotl(s[d] ^ s[a], 16);
    s[c] += s[d]; s[b] = rotl(s[b] ^ s[c], 12);
    s[a] += s[b]; s[d] = rotl(s[d] ^ s[a], 8);
    s[c] += s[d]; s[b] = rotl(s[b] ^ s[c], 7);
  };
  for (let i = 0; i < 10; i++) {
    quarter(0, 4, 8, 12); quarter(1, 5, 9, 13); quarter(2, 6, 10, 14); quarter(3, 7, 11, 15);
    quarter(0, 5, 10, 15); quarter(1, 6, 11, 12); quarter(2, 7, 8, 13); quarter(3, 4, 9, 14);
  }
  const out = Buffer.alloc(32);
  [0, 1, 2, 3, 12, 13, 14, 15].forEach((w, i) => out.writeUInt32LE(s[w], 4 * i));
  return out;
}
export function xopen(key, nonce, aad, sealed) {
  const d = crypto.createDecipheriv("chacha20-poly1305", hchacha20(key, nonce.subarray(0, 16)), cat(Buffer.alloc(4), nonce.subarray(16)), { authTagLength: 16 });
  d.setAAD(aad, { plaintextLength: sealed.length - 16 });
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  return cat(d.update(sealed.subarray(0, sealed.length - 16)), d.final());
}

export const pkcs8 = (head, raw) => crypto.createPrivateKey({ key: cat(hex(head), raw), format: "der", type: "pkcs8" });
export const ed25519 = (seed) => pkcs8("302e020100300506032b657004220420", seed);
// The bytes at the end of a public key's DER are the key.
export const rawPublic = (sk, len) => crypto.createPublicKey(sk).export({ format: "der", type: "spki" }).subarray(-len);
