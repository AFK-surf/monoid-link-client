import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { brotliCompressSync } from "node:zlib";
import { avatarCount, avatarFor, chosenAvatar, saveAvatar } from "./avatar.mjs";
import { chatWords } from "./chat-words.mjs";
import { locales } from "./locale.mjs";

test("all presets are reachable, stable and named in every language", () => {
  assert.equal(avatarCount, 12);
  const ids = Array.from({ length: 100 }, (_, n) => "room-" + n);
  const first = ids.map(avatarFor);
  assert.deepEqual(ids.toReversed().map(avatarFor).reverse(), first);
  assert.deepEqual(new Set(first), new Set(Array.from({ length: avatarCount }, (_, i) => i)));
  for (const lang of locales) {
    const names = chatWords(lang).presets.split(" ");
    assert.equal(names.length, avatarCount, lang);
    assert.equal(new Set(names).size, avatarCount, lang);
    assert(names.every(Boolean));
  }
  assert(brotliCompressSync(readFileSync(new URL("./avatar.mjs", import.meta.url))).length <= 2000);
});

test("only a valid local preset can be restored and private storage is optional", t => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
  });
  const data = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  } });
  const key = "monoid.link.avatar.v1";
  for (const invalid of ["", "0.5", "03", " 1", "-1", "12", "NaN", "null", "<svg>"]) {
    data.set(key, invalid);
    assert.equal(chosenAvatar(), undefined);
  }
  for (let i = 0; i < avatarCount; i++) {
    saveAvatar(i);
    assert.deepEqual([...data], [[key, String(i)]]);
    assert.equal(chosenAvatar(), i);
  }
  saveAvatar(null);
  assert.equal(data.size, 0);
  assert.equal(chosenAvatar(), undefined);
  Object.defineProperty(globalThis, "localStorage", { get() { throw new Error("denied"); } });
  assert.equal(chosenAvatar(), undefined);
  saveAvatar(0);
  saveAvatar(null);
});
