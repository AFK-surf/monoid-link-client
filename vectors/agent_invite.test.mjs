// `agent_invite_vectors.json`, worked out with nothing but Node's own primitives: whoever changes what an invite for an AI
// says, or what is sealed for its holder, changes this too.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NONE, cat, ed25519, hex, hkdf, rawPublic, sha256, uuid, xopen } from "./primitives.mjs";

const v = JSON.parse(readFileSync(new URL("./agent_invite_vectors.json", import.meta.url), "utf8"));
const secret = hex(v.secret);
const derived = (name) => hkdf(NONE, secret, "monoid.link/mlk3/" + name, 32);

// RFC 8949, 4.2.1: the shortest heads, and the keys in the order of their bytes.
function head(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  const size = n < 0x100 ? 0 : n < 0x10000 ? 1 : n < 0x100000000 ? 2 : 3;
  const all = Buffer.alloc(8);
  all.writeBigUInt64BE(BigInt(n));
  return cat([(major << 5) | (24 + size)], all.subarray(8 - (1 << size)));
}
const cbor = (x) => (typeof x === "number" ? head(0, x) : cat(head(typeof x === "string" ? 3 : 2, x.length), x));
const cborMap = (fields) => cat(
  head(5, Object.keys(fields).length),
  ...Object.entries(fields).map(([k, x]) => [cbor(k), cbor(x)]).sort(([a], [b]) => Buffer.compare(a, b)).flat(),
);

test("the invite, and the keys of whoever holds it", () => {
  assert.equal(v.invite, "mlk3_" + cat(secret, sha256("monoid.link/mlk3/chk/v1\0", secret).subarray(0, 4)).toString("base64url"));
  assert.equal(v.invite.length, 53);
  assert.equal(v.lookup_key, derived("lookup/v1").toString("hex"));
  assert.equal(v.lookup_hash, sha256(derived("lookup/v1")).toString("hex"));
  assert.equal(v.card_key, derived("card-key/v1").toString("hex"));
  assert.equal(v.sign_seed, derived("invite-sign/v1").toString("hex"));
  assert.equal(v.pk_invite, rawPublic(ed25519(derived("invite-sign/v1")), 32).toString("hex"));
  assert.equal(v.redeem_key, derived("redeem/v1").toString("hex"));
});

test("a card says what it should, and opens with its own invite alone", () => {
  assert.deepEqual(v.cards.map((c) => c.card.link_mode), ["temporary", "persistent"]);
  for (const { card, cbor: said, nonce, sealed } of v.cards) {
    const fields = { v: 3 };
    for (const [k, x] of Object.entries(card)) {
      fields[k] = k === "link_mode" || typeof x === "number" ? x : x.includes("-") ? uuid(x) : hex(x);
    }
    assert.equal(said, cborMap(fields).toString("hex"));
    const [key, raw] = [derived("card-key/v1"), hex(sealed)];
    assert.equal(sealed.slice(0, 48), nonce);
    const open = (lookupHash) => xopen(key, raw.subarray(0, 24), cat("monoid.link/mlk3/card-aad/v1\0", lookupHash), raw.subarray(24));
    assert.equal(open(sha256(derived("lookup/v1"))).toString("hex"), said);
    assert.throws(() => open(sha256("another invite")));
  }
});
