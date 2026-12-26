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
