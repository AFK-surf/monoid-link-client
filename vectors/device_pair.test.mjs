// `device_pair_vectors.json`, worked out with nothing but Node's own primitives: whoever changes what two devices say to
// each other changes this too.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const v = JSON.parse(readFileSync(new URL("./device_pair_vectors.json", import.meta.url), "utf8"));

const hex = (s) => Buffer.from(s, "hex");
const uuid = (id) => hex(id.replaceAll("-", ""));
const ascii = (s) => Buffer.from(s, "latin1");
const cat = (...parts) => Buffer.concat(parts.map((p) => (typeof p === "string" ? ascii(p) : Buffer.from(p))));
const u16 = (n) => Buffer.from([n >> 8, n & 255]);
const u32 = (n) => Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
const sha256 = (...parts) => crypto.createHash("sha256").update(cat(...parts)).digest();
const hmac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();
const tag = (name) => "monoid.link/device-pair/v1/" + name;
const NONE = Buffer.alloc(0);

// RFC 5869. (An empty salt is as good as 32 zeros.)
const extract = (salt, ikm) => hmac(salt, ikm);
function expand(prk, info, len) {
  let out = NONE;
  let last = NONE;
  for (let i = 1; out.length < len; i++) {
    last = hmac(prk, cat(last, info, [i]));
    out = cat(out, last);
  }
  return out.subarray(0, len);
}
const hkdf = (salt, ikm, info, len) => expand(extract(salt, ikm), info, len);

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
function xopen(key, nonce, aad, sealed) {
  const d = crypto.createDecipheriv("chacha20-poly1305", hchacha20(key, nonce.subarray(0, 16)), cat(Buffer.alloc(4), nonce.subarray(16)), { authTagLength: 16 });
  d.setAAD(aad, { plaintextLength: sealed.length - 16 });
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  return cat(d.update(sealed.subarray(0, sealed.length - 16)), d.final());
}

const pkcs8 = (head, raw) => crypto.createPrivateKey({ key: cat(hex(head), raw), format: "der", type: "pkcs8" });
const ed25519 = (seed) => pkcs8("302e020100300506032b657004220420", seed);
const x25519 = (raw) => pkcs8("302e020100300506032b656e04220420", raw);
const x25519Public = (raw) => crypto.createPublicKey({ key: cat(hex("302a300506032b656e032100"), raw), format: "der", type: "spki" });
const mlKem768 = (seed) => pkcs8("3054020100300b060960864801650304040204428040", seed);
// The bytes at the end of a public key's DER are the key.
const rawPublic = (sk, len) => crypto.createPublicKey(sk).export({ format: "der", type: "spki" }).subarray(-len);

// draft-connolly-cfrg-xwing-kem: a key is the 32 bytes it is worked out from.
function xwing(seed) {
  const all = crypto.createHash("shake256", { outputLength: 96 }).update(seed).digest();
  const m = mlKem768(all.subarray(0, 64));
  const x = x25519(all.subarray(64));
  return { m, x, pkX: rawPublic(x, 32), pk: cat(rawPublic(m, 1184), rawPublic(x, 32)) };
}
function xwingOpen(key, enc) {
  const [ctM, ctX] = [enc.subarray(0, 1088), enc.subarray(1088)];
  const ssX = crypto.diffieHellman({ privateKey: key.x, publicKey: x25519Public(ctX) });
  return crypto.createHash("sha3-256").update(cat(crypto.decapsulate(key.m, ctM), ssX, ctX, key.pkX, "\\.//^\\")).digest();
}

// RFC 9180, base mode, and what it exports. X-Wing, HKDF-SHA256, ChaCha20-Poly1305.
function hpkeExport(shared, info, context, len) {
  const suite = cat("HPKE", u16(0x647a), u16(1), u16(3));
  const labeledExtract = (salt, label, ikm) => extract(salt, cat("HPKE-v1", suite, label, ikm));
  const labeledExpand = (prk, label, i, n) => expand(prk, cat(u16(n), "HPKE-v1", suite, label, i), n);
  const schedule = cat([0], labeledExtract(NONE, "psk_id_hash", NONE), labeledExtract(NONE, "info_hash", info));
  const secret = labeledExtract(shared, "secret", NONE);
  return labeledExpand(labeledExpand(secret, "exp", schedule, 32), "sec", context, len);
}

const secret = hex(v.secret);
const room = hkdf(NONE, secret, tag("room"), 16);
const signKey = ed25519(hex(v.scans.sign_seed));
const boxKey = xwing(hex(v.scans.box_seed));
const p256 = crypto.createECDH("prime256v1");
p256.setPrivateKey(hex(v.scans.approval_p256_secret));

const helloOf = (h, device) => cat([1, device ? 0 : 1, h.phone ? 1 : 0], hex(h.nonce), hex(h.who), device ?? NONE);
const helloShows = helloOf(v.shows);
const helloScans = helloOf(v.scans, cat(
  uuid(v.scans.device_id), rawPublic(signKey, 32), p256.getPublicKey(), boxKey.pk,
));
const transcript = sha256(tag("transcript\0"), u32(helloShows.length), helloShows, u32(helloScans.length), helloScans);
const signed = (name) => crypto.sign(null, cat(tag(name), transcript), signKey);

function said(i) {
  const f = v.frames[i];
  const raw = hex(f.frame);
  assert.equal(raw[0], 1);
  assert.equal(raw.subarray(1, 25).toString("hex"), f.random);
  const key = hkdf(NONE, secret, tag("frame-key/" + f.by), 32);
  return xopen(key, raw.subarray(1, 25), cat(tag("frame\0"), room, [f.by === "shows" ? 1 : 2]), raw.subarray(25));
}

test("the code, the room it leads to, and whose device it is", () => {
  assert.equal(v.link, "https://monoid.link/pair#" + secret.toString("base64url"));
  assert.equal(v.room, room.toString("hex"));
  assert.equal(v.shows.who, hkdf(NONE, secret, cat(tag("who\0"), hex(v.shows.root_id)), 32).toString("hex"));
});

test("what the two say to each other, and the digits both show", () => {
  assert.deepEqual(v.frames.map((f) => f.by), ["shows", "scans", "shows", "scans", "shows", "scans", "shows"]);
  assert.equal(new Set(v.frames.map((f) => f.random)).size, v.frames.length);
  assert.deepEqual(said(0), cat([1], sha256(tag("commit\0"), helloShows)));
  assert.deepEqual(said(1), cat([2], helloScans));
  assert.deepEqual(said(2), cat([2], helloShows));
  assert.deepEqual(said(3), cat([3], signed("self\0")));
  assert.deepEqual(said(5), cat([5], signed("done\0")));
  assert.deepEqual(said(6), Buffer.from([6]));
  const n = hkdf(transcript, secret, tag("digits"), 4).readUInt32BE(0) % 100;
  assert.equal(v.digits, String(n).padStart(2, "0"));
});

test("what is given is signed by who gives it, and opens with the new device's key and the code, with neither alone", () => {
  const part = said(4);
  assert.deepEqual([...part.subarray(0, 3)], [4, 0, 1]);
  const sealed = part.subarray(3);
  assert.equal(sealed[0], 1);
  const [enc, nonce, ct] = [sealed.subarray(1, 1121), sealed.subarray(1121, 1145), sealed.subarray(1145)];
  const random = hex(v.bundle_random);
  assert.deepEqual(nonce, random.subarray(0, 24));
  assert.deepEqual(enc.subarray(1088), rawPublic(x25519(random.subarray(56)), 32));
  const info = cat(tag("bundle\0"), transcript);
  const open = (shared, code) => {
    const out = hpkeExport(shared, info, tag("bundle-key\0"), 32);
    const key = hkdf(hkdf(NONE, code, tag("bundle-psk"), 32), out, cat(tag("bundle-key\0"), transcript), 32);
    return xopen(key, nonce, info, ct);
  };
  const shared = xwingOpen(boxKey, enc);
  const given = open(shared, secret);
  assert.deepEqual(given.subarray(0, 16), uuid(v.shows.device_id));
  const payload = given.subarray(80);
  assert.deepEqual(payload, Buffer.from(v.payload, "utf8"));
  const giver = crypto.createPublicKey(ed25519(hex(v.shows.sign_seed)));
  const about = cat(tag("give\0"), transcript, sha256(payload));
  assert.ok(crypto.verify(null, about, giver, given.subarray(16, 80)));
  assert.throws(() => open(shared, Buffer.alloc(32, 7)));
  assert.throws(() => open(Buffer.alloc(32, 7), secret));
});
