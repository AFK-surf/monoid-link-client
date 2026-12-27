// `afk_login_vectors.json`, worked out with nothing but Node's own primitives: whoever changes what a device says when its
// person signs in, or how it rings at the others, changes this too.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NONE, cat, ed25519, hex, rawPublic, sha256, uuid } from "./primitives.mjs";
import { hpkeOpen, x25519, xwing, xwingOpen } from "./hpke.mjs";

const v = JSON.parse(readFileSync(new URL("./afk_login_vectors.json", import.meta.url), "utf8"));

const A = ed25519(hex(v.sign_seed));
const pk = rawPublic(A, 32);
const signedByA = (what, sig) => crypto.verify(null, what, crypto.createPublicKey(A), hex(sig));
const b64 = (bytes) => bytes.toString("base64url");
const u64 = (n) => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(BigInt(n));
  return out;
};

test("what is asked for with a sign-in is of this device and this one time", () => {
  assert.equal(v.nonce, b64(sha256("monoid.link/afk-login/v1\0", pk)));
  assert.equal(v.challenge, b64(sha256(v.verifier)));
  assert.ok(v.verifier.length >= 43 && v.verifier.length <= 128);
});

test("who signed in says which person, on which device, is of the account", () => {
  const { user_id, device_id, at_ms, sig } = v.bind;
  const about = (user, device, at) => cat("monoid.link/account-bind/v1\0", sha256(v.account_token), uuid(user), uuid(device), u64(at));
  assert.equal(about(user_id, device_id, at_ms).length, 28 + 32 + 16 + 16 + 8);
  assert.ok(signedByA(about(user_id, device_id, at_ms), sig));
  assert.ok(!signedByA(about(device_id, user_id, at_ms), sig));
  assert.ok(!signedByA(about(user_id, device_id, at_ms + 1), sig));
});

test("a request to the server goes by the key itself", () => {
  const { method, path, body, at_ms, nonce, sig } = v.request;
  const lines = [`monoid.link/pop-http/v1\0account`, b64(pk), method, path, sha256(body).toString("hex"), at_ms, b64(hex(nonce))];
  assert.ok(signedByA(cat(lines.join("\n")), sig));
});

test("what a ring brings opens on the device it is for, as that ring and nothing else", () => {
  const { kind, ring_id, device_id, box_seed, secret, random, sealed } = v.ring;
  const all = hex(sealed);
  assert.deepEqual([all.length, all[0]], [1 + 1120 + 32 + 16, 2]);
  const [enc, ct] = [all.subarray(1, 1121), all.subarray(1121)];
  assert.deepEqual(enc.subarray(1088), rawPublic(x25519(hex(random).subarray(32)), 32));
  const info = "monoid.link/account-ring/v1\0";
  const open = (...of) => hpkeOpen(xwingOpen(xwing(hex(box_seed)), enc), info, cat(info, of.join("\0")), ct);
  assert.equal(open(kind, ring_id, device_id).toString("hex"), secret);
  assert.throws(() => open(kind, device_id, ring_id));
  assert.throws(() => open("call", ring_id, device_id));
  assert.throws(() => hpkeOpen(NONE, info, cat(info, [kind, ring_id, device_id].join("\0")), ct));
});
