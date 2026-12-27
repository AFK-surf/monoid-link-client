// The keys of suite 2 (X-Wing) and HPKE with them, out of Node's own primitives.
import * as crypto from "node:crypto";
import { NONE, cat, expand, extract, hex, pkcs8, rawPublic } from "./primitives.mjs";

const u16 = (n) => Buffer.from([n >> 8, n & 255]);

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

// RFC 9180 in base mode: X-Wing, HKDF-SHA256, ChaCha20-Poly1305. What it exports, and the first thing it sealed.
function schedule(shared, info) {
  const suite = cat("HPKE", u16(0x647a), u16(1), u16(3));
  const labeledExtract = (salt, label, ikm) => extract(salt, cat("HPKE-v1", suite, label, ikm));
  const labeledExpand = (prk, label, i, n) => expand(prk, cat(u16(n), "HPKE-v1", suite, label, i), n);
  const context = cat([0], labeledExtract(NONE, "psk_id_hash", NONE), labeledExtract(NONE, "info_hash", info));
  const secret = labeledExtract(shared, "secret", NONE);
  return { of: (label, n) => labeledExpand(secret, label, context, n), labeledExpand };
}
export function hpkeExport(shared, info, context, len) {
  const { of, labeledExpand } = schedule(shared, info);
  return labeledExpand(of("exp", 32), "sec", context, len);
}
export function hpkeOpen(shared, info, aad, sealed) {
  const { of } = schedule(shared, info);
  const [ct, tag] = [sealed.subarray(0, -16), sealed.subarray(-16)];
  const d = crypto.createDecipheriv("chacha20-poly1305", of("key", 32), of("base_nonce", 12), { authTagLength: 16 });
  d.setAAD(aad, { plaintextLength: ct.length });
  d.setAuthTag(tag);
  return cat(d.update(ct), d.final());
}
