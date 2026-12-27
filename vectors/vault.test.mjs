// `vault_vectors.json`, worked out with nothing but Node's own primitives: whoever changes what comes of a passkey, or what the
// server keeps of whom, changes this too.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { NONE, cat, ed25519, hex, hkdf, hpke, rawPublic, sha256, uuid, xwing, xwingOpen } from "./primitives.mjs";

const v = JSON.parse(readFileSync(new URL("./vault_vectors.json", import.meta.url), "utf8"));
const tag = (name) => "monoid.link/vault/" + name;
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; };
const [vaultId, root, seed, sealed] = [hex(v.vault_id), hex(v.root_id), hex(v.r_backup), hex(v.sealed)];

test("what comes of the bytes a passkey gives", () => {
  const derived = (name) => hkdf(NONE, hex(v.prf), tag(name), 32);
  assert.deepEqual(sha256(tag("prf/v1")), hex(v.salt));
  assert.deepEqual(derived("lookup/v1"), hex(v.lookup));
  assert.deepEqual(sha256(hex(v.lookup)), vaultId);
  assert.deepEqual(derived("box/v1"), hex(v.box_seed));
  assert.deepEqual(xwing(hex(v.box_seed)).pk, hex(v.pk_box));
  assert.deepEqual(derived("owner-key/v1"), hex(v.owner_seed));
  assert.deepEqual(rawPublic(ed25519(hex(v.owner_seed)), 32), hex(v.pk_owner));
});

test("the passkey says of one person that they were put with it", () => {
  const owner = ed25519(hex(v.owner_seed));
  const signed = cat(tag("owner/v1\0"), vaultId, root);
  assert.deepEqual(crypto.sign(null, signed, owner), hex(v.owner_sig));
  assert.ok(!crypto.verify(null, cat(tag("owner/v1\0"), root, vaultId), crypto.createPublicKey(owner), hex(v.owner_sig)));
});

test("the cell opens with the passkey alone, and has the seed of the recovery keys", () => {
  const about = (seq) => cat(tag("cell/v1\0"), vaultId, root, u64(seq));
  const [enc, ct] = [sealed.subarray(0, 1120), sealed.subarray(1120)];
  const shared = xwingOpen(xwing(hex(v.box_seed)), enc);
  assert.deepEqual(hpke(shared, about(v.kc_seq)).opens(about(v.kc_seq), ct), cat([1], uuid(v.user_id), root, seed));
  assert.throws(() => hpke(shared, about(v.kc_seq + 1)).opens(about(v.kc_seq + 1), ct));
  assert.throws(() => hpke(xwingOpen(xwing(hex(v.owner_seed)), enc), about(v.kc_seq)).opens(about(v.kc_seq), ct));
  const backup = (name) => hkdf(NONE, seed, "monoid.link/backup-kdf/" + name, 32);
  assert.deepEqual(rawPublic(ed25519(backup("v1/recovery")), 32), hex(v.pk_recovery));
  assert.deepEqual(xwing(backup("v2/box")).pk, hex(v.pk_backup_box));
});
