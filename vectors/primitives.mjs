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
function open(key, nonce, aad, sealed) {
  const d = crypto.createDecipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  d.setAAD(aad, { plaintextLength: sealed.length - 16 });
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  return cat(d.update(sealed.subarray(0, sealed.length - 16)), d.final());
}
export const xopen = (key, nonce, aad, sealed) => open(hchacha20(key, nonce.subarray(0, 16)), cat(Buffer.alloc(4), nonce.subarray(16)), aad, sealed);

export const pkcs8 = (head, raw) => crypto.createPrivateKey({ key: cat(hex(head), raw), format: "der", type: "pkcs8" });
export const ed25519 = (seed) => pkcs8("302e020100300506032b657004220420", seed);
// The bytes at the end of a public key's DER are the key.
export const rawPublic = (sk, len) => crypto.createPublicKey(sk).export({ format: "der", type: "spki" }).subarray(-len);
export const x25519 = (raw) => pkcs8("302e020100300506032b656e04220420", raw);
const x25519Public = (raw) => crypto.createPublicKey({ key: cat(hex("302a300506032b656e032100"), raw), format: "der", type: "spki" });
const mlKem768 = (seed) => pkcs8("3054020100300b060960864801650304040204428040", seed);

// draft-connolly-cfrg-xwing-kem: a key is the 32 bytes it is worked out from.
export function xwing(seed) {
  const all = crypto.createHash("shake256", { outputLength: 96 }).update(seed).digest();
  const m = mlKem768(all.subarray(0, 64));
  const x = x25519(all.subarray(64));
  return { m, x, pkX: rawPublic(x, 32), pk: cat(rawPublic(m, 1184), rawPublic(x, 32)) };
}
export function xwingOpen(key, enc) {
  const [ctM, ctX] = [enc.subarray(0, 1088), enc.subarray(1088)];
  const ssX = crypto.diffieHellman({ privateKey: key.x, publicKey: x25519Public(ctX) });
  return crypto.createHash("sha3-256").update(cat(crypto.decapsulate(key.m, ctM), ssX, ctX, key.pkX, "\\.//^\\")).digest();
}

// RFC 9180, base mode: what both sides have of the secret they share, X-Wing's. HKDF-SHA256, ChaCha20-Poly1305.
export function hpke(shared, info) {
  const u16 = (n) => [n >> 8, n & 255];
  const suite = cat("HPKE", u16(0x647a), u16(1), u16(3));
  const labeledExtract = (salt, label, ikm) => extract(salt, cat("HPKE-v1", suite, label, ikm));
  const labeledExpand = (prk, label, i, n) => expand(prk, cat(u16(n), "HPKE-v1", suite, label, i), n);
  const schedule = cat([0], labeledExtract(NONE, "psk_id_hash", NONE), labeledExtract(NONE, "info_hash", info));
  const secret = labeledExtract(shared, "secret", NONE);
  const made = (label, n) => labeledExpand(secret, label, schedule, n);
  return {
    exports: (context, len) => labeledExpand(made("exp", 32), "sec", context, len),
    // the first thing that was sealed
    opens: (aad, sealed) => open(made("key", 32), made("base_nonce", 12), aad, sealed),
  };
}
