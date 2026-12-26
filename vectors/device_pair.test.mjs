// `device_pair_vectors.json`, worked out with nothing but Node's own primitives: whoever changes what two devices say to
// each other changes this too.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NONE, cat, ed25519, expand, extract, hex, hkdf, pkcs8, rawPublic, sha256, uuid, xopen } from "./primitives.mjs";

const v = JSON.parse(readFileSync(new URL("./device_pair_vectors.json", import.meta.url), "utf8"));

const u16 = (n) => Buffer.from([n >> 8, n & 255]);
const u32 = (n) => Buffer.from([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
const tag = (name) => "monoid.link/device-pair/v1/" + name;

const x25519 = (raw) => pkcs8("302e020100300506032b656e04220420", raw);
const x25519Public = (raw) => crypto.createPublicKey({ key: cat(hex("302a300506032b656e032100"), raw), format: "der", type: "spki" });
const mlKem768 = (seed) => pkcs8("3054020100300b060960864801650304040204428040", seed);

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
