import assert from "node:assert/strict";
import { test } from "node:test";
import { browser } from "./chrome.mjs";

test("clearing this device waits for the owner read to finish before deleting the store", async t => {
  const { open, read } = await browser(t);
  await open(390);
  const result = await read(`(async () => {
    const { openSession } = await import("/session.mjs");
    const { OWNER_ID, STORE_META } = await import("/web/store_core.mjs");
    const ready = Promise.withResolvers();
    const session = openSession({
      post: msg => { if (msg.t === "store_get_ok") ready.resolve(); },
      onTaken: () => ready.reject(Error("lost ownership")),
      onFailure: () => ready.reject(Error("could not open store")),
    });
    session.read();
    await ready.promise;

    // Observe real IndexedDB events. Whether the old race actually produces
    // a blocked notification depends on the browser and the machine's load.
    const events = [];
    const get = IDBObjectStore.prototype.get;
    const remove = indexedDB.deleteDatabase;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === STORE_META && key === OWNER_ID) {
        this.transaction.addEventListener("complete", () => events.push("read complete"));
      }
      return get.call(this, key);
    };
    indexedDB.deleteDatabase = function (name) {
      events.push("delete");
      return remove.call(this, name);
    };
    try {
      return { cleared: await session.clear(), events };
    } finally {
      IDBObjectStore.prototype.get = get;
      delete indexedDB.deleteDatabase;
      session.stop();
    }
  })()`);
  assert.deepEqual(result, { cleared: true, events: ["read complete", "delete"] });
});

test("everybody this device is comes back as they were kept, and only who is let go of is gone", async t => {
  const { open, read } = await browser(t);
  await open(390);
  const result = await read(`(async () => {
    const { openSession } = await import("/session.mjs");
    const visit = async () => {
      const got = Promise.withResolvers();
      const session = openSession({
        post: msg => { if (msg.t === "store_get_ok") got.resolve(msg); },
        onTaken: () => got.reject(Error("lost ownership")),
        onFailure: () => got.reject(Error("could not open store")),
      });
      session.read();
      const { t, ...kept } = await got.promise;
      return { session, kept };
    };
    const one = await visit();
    one.session.part("0@0:mine");
    one.session.put("1@0:first");
    one.session.part("0@1:theirs");
    one.session.part("1@1:more");
    one.session.put("2@1:second");
    one.session.put("0@2:third");
    const told = await one.session.told();
    one.session.stop();
    const two = await visit();
    two.session.put("1@1:second");
    two.session.drop("2");
    await two.session.told();
    two.session.stop();
    const three = await visit();
    await three.session.clear();
    three.session.stop();
    const four = await visit();
    four.session.stop();
    return [one.kept, told, two.kept, three.kept, four.kept];
  })()`);
  const nothing = { value: "", parts: [], others: [] };
  assert.deepEqual(result, [
    nothing, true,
    { value: "first", parts: ["mine"], others: [{ at: 1, value: "second", parts: ["theirs", "more"] }, { at: 2, value: "third", parts: [] }] },
    { value: "first", parts: ["mine"], others: [{ at: 1, value: "second", parts: ["theirs"] }] },
    nothing,
  ]);
});
