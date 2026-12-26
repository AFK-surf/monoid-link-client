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
const tag = (name) => "monoid.link/device-pair/v2/" + name;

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
const sides = ["shows", "scans"];
const byte = { shows: 1, scans: 2 };
const other = { shows: "scans", scans: "shows" };

const signKey = Object.fromEntries(sides.map((s) => [s, ed25519(hex(v[s].sign_seed))]));
const boxKey = Object.fromEntries(sides.map((s) => [s, xwing(hex(v[s].box_seed))]));
const hello = Object.fromEntries(sides.map((s) => [s, cat([2, v[s].phone ? 1 : 0], hex(v[s].nonce), rawPublic(signKey[s], 32), boxKey[s].pk)]));
const transcript = sha256(tag("transcript\0"), u32(hello.shows.length), hello.shows, u32(hello.scans.length), hello.scans);

// What each says once its person said yes: they are the same, and which persons it is.
const yes = (s) => cat([3, v[s].persons.length], ...v[s].persons.map((p) => hex(p.who)));
// And once both did: what it goes by, and its new devices.
const wants = (s) => cat([4], hex(v[s].group), called(v[s].name), ...v[s].wants.map(device));

// The persons only this side is: it gives theirs, and the other one wants a device for each.
const only = (s) => v[s].persons.filter((p) => !v[other[s]].persons.some((o) => o.root_id === p.root_id));

function device(d) {
  const p256 = crypto.createECDH("prime256v1");
  p256.setPrivateKey(hex(d.approval_p256_secret));
  return cat(uuid(d.device_id), rawPublic(ed25519(hex(d.sign_seed)), 32), p256.getPublicKey(), xwing(hex(d.box_seed)).pk);
}

// What a device is called, in as many bytes whatever that is.
function called(name) {
  const b = Buffer.from(name, "utf8");
  return cat([b.length], b, Buffer.alloc(40 - b.length));
}

function said(i) {
  const f = v.frames[i];
  const raw = hex(f.frame);
  assert.equal(raw[0], 2);
  assert.equal(raw.subarray(1, 25).toString("hex"), f.random);
  const key = hkdf(NONE, secret, tag("frame-key/" + f.by), 32);
  return xopen(key, raw.subarray(1, 25), cat(tag("frame\0"), room, [byte[f.by]]), raw.subarray(25));
}

// What is said after the hellos, with the key in them.
function signed(i) {
  const { by } = v.frames[i];
  const all = said(i);
  const [what, sig] = [all.subarray(0, -64), all.subarray(-64)];
  assert.ok(crypto.verify(null, cat(tag("said\0"), transcript, [byte[by]], what), crypto.createPublicKey(signKey[by]), sig), "frame " + i);
  assert.ok(!crypto.verify(null, cat(tag("said\0"), transcript, [byte[other[by]]], what), crypto.createPublicKey(signKey[by]), sig));
  return what;
}

test("the code, the room it leads to, and who each of the two is", () => {
  assert.equal(v.link, "https://monoid.link/pair#" + secret.toString("base64url"));
  assert.equal(v.room, room.toString("hex"));
  for (const s of sides) {
    for (const p of v[s].persons) assert.equal(p.who, hkdf(NONE, secret, cat(tag("who\0"), hex(p.root_id)), 32).toString("hex"));
    assert.deepEqual(v[s].persons.map((p) => p.who), v[s].persons.map((p) => p.who).sort());
    assert.equal(v[s].wants.length, only(other[s]).length);
  }
  assert.deepEqual([only("shows").length, only("scans").length], [1, 2]);
});

test("what the two say to each other, and the digits both show", () => {
  assert.deepEqual(v.frames.map((f) => f.by), ["shows", "scans", "shows", "scans", "shows", "shows", "scans", "shows", "scans", "scans", "shows", "scans"]);
  assert.equal(new Set(v.frames.map((f) => f.random)).size, v.frames.length);
  assert.deepEqual(said(0), cat([1], sha256(tag("commit\0"), hello.shows)));
  assert.deepEqual(said(1), cat([2], hello.scans));
  assert.deepEqual(said(2), cat([2], hello.shows));
  // (nothing in the hellos says who either of the two is: that is heard with a yes)
  for (const s of sides) for (const p of v[s].persons) assert.ok(!hello[s].includes(hex(p.who)) && yes(s).includes(hex(p.who)));
  assert.deepEqual([signed(3), signed(4)], [yes("scans"), yes("shows")]);
  assert.deepEqual([signed(5), signed(6)], [wants("shows"), wants("scans")]);
  assert.deepEqual([signed(9), signed(10)], [Buffer.from([6]), Buffer.from([6])]);
  assert.deepEqual(signed(11), Buffer.from([7, 0]));
  const n = String(hkdf(transcript, secret, tag("digits"), 8).readBigUInt64BE(0) % 1000000n).padStart(6, "0");
  assert.equal(v.digits, n.slice(0, 3) + " " + n.slice(3));
});

for (const [at, by] of [[7, "shows"], [8, "scans"]]) {
  test(`what who ${by} the code gives is signed for each person, and opens with the other one's key and the code, with neither alone`, () => {
    const part = signed(at);
    assert.deepEqual([...part.subarray(0, 3)], [5, 0, 1]);
    const sealed = part.subarray(3);
    assert.equal(sealed[0], 2);
    const [enc, nonce, ct] = [sealed.subarray(1, 1121), sealed.subarray(1121, 1145), sealed.subarray(1145)];
    const random = hex(v[by].bundle_random);
    assert.deepEqual(nonce, random.subarray(0, 24));
    assert.deepEqual(enc.subarray(1088), rawPublic(x25519(random.subarray(56)), 32));
    const info = cat(tag("bundle\0"), transcript, [byte[by]]);
    const open = (shared, code) => {
      const out = hpkeExport(shared, info, tag("bundle-key\0"), 32);
      const key = hkdf(hkdf(NONE, code, tag("bundle-psk"), 32), out, cat(tag("bundle-key\0"), transcript, [byte[by]]), 32);
      return xopen(key, nonce, info, ct);
    };
    const shared = xwingOpen(boxKey[other[by]], enc);
    let given = open(shared, secret);
    only(by).forEach((p, i) => {
      assert.deepEqual(given.subarray(0, 16), uuid(p.device_id));
      const to = 84 + given.readUInt32BE(80);
      const payload = given.subarray(84, to);
      assert.deepEqual(payload, Buffer.from(p.payload, "utf8"));
      const giver = crypto.createPublicKey(ed25519(hex(p.sign_seed)));
      const about = (n) => cat(tag("give\0"), transcript, [byte[by], n], uuid(v[other[by]].wants[i].device_id), sha256(payload));
      assert.ok(crypto.verify(null, about(i), giver, given.subarray(16, 80)));
      assert.ok(!crypto.verify(null, about(i + 1), giver, given.subarray(16, 80)));
      given = given.subarray(to);
    });
    assert.equal(given.length, 0);
    assert.throws(() => open(shared, Buffer.alloc(32, 7)));
    assert.throws(() => open(Buffer.alloc(32, 7), secret));
  });
}
