import assert from "node:assert/strict";
import test from "node:test";
import { openSession } from "./session.mjs";

// Numbers come before text, and lists after it.
const rank = key => Array.isArray(key) ? 2 : typeof key === "string" ? 1 : 0;
function before(a, b) {
  if (rank(a) !== rank(b)) return rank(a) < rank(b);
  if (rank(a) < 2) return a < b;
  for (let i = 0; i < a.length && i < b.length; i++) {
    if (before(a[i], b[i])) return true;
    if (before(b[i], a[i])) return false;
  }
  return a.length < b.length;
}

// The least of a database that `store_core` needs, in memory: a transaction is over once nothing more is asked of it, and
// only then is what it wrote there. `held` keeps it from ending, `broken` lets it fail.
function database() {
  const stores = new Map();
  const world = { stores, held: null, broken: false, kept: 0 };
  const soon = (req, result) => queueMicrotask(() => { req.result = result; req.onsuccess?.(); });
  const inRange = (range, key) => !before(key, range.from) && !(range.to && before(range.to, key));
  const db = {
    objectStoreNames: { contains: name => stores.has(name) },
    createObjectStore: name => stores.set(name, new Map()),
    close() {},
    transaction() {
      const tx = {};
      const copies = new Map([...stores].map(([name, all]) => [name, new Map(all)]));
      let waiting = 0, over = false, writes = false;
      const ask = result => {
        const req = {};
        waiting++;
        queueMicrotask(() => {
          req.result = result;
          req.onsuccess?.();
          waiting--;
          end();
        });
        return req;
      };
      const end = async () => {
        await null;
        if (waiting || over) return;
        over = true;
        await world.held;
        if (world.broken) return tx.onabort?.();
        for (const [name, all] of copies) stores.set(name, all);
        if (writes) world.kept++;
        tx.oncomplete?.();
      };
      tx.abort = () => { over = true; queueMicrotask(() => tx.onabort?.()); };
      tx.objectStore = name => {
        const all = copies.get(name);
        const within = range => [...all.keys()].map(JSON.parse).filter(key => inRange(range, key)).sort((a, b) => before(a, b) ? -1 : 1);
        const at = key => all.get(JSON.stringify(key));
        return {
          get: key => ask(at(key)),
          getAll: range => ask(within(range).map(at)),
          getAllKeys: range => ask(within(range)),
          put(value, key) {
            writes ||= name === "state";
            return ask(void all.set(JSON.stringify(key), value));
          },
          delete: range => ask(within(range).forEach(key => all.delete(JSON.stringify(key)))),
        };
      };
      return tx;
    },
  };
  world.open = () => {
    const req = { result: db };
    queueMicrotask(() => {
      if (!stores.size) req.onupgradeneeded();
      soon(req, db);
    });
    return req;
  };
  return world;
}

async function page(t, world = database()) {
  const were = [globalThis.indexedDB, globalThis.IDBKeyRange];
  globalThis.indexedDB = { open: world.open };
  globalThis.IDBKeyRange = { bound: (from, to) => ({ from, to }), lowerBound: from => ({ from }) };
  const posts = [];
  let empty = false, taken = 0;
  const loaded = Promise.withResolvers();
  const session = openSession({
    post: message => { posts.push(message); if (message.t === "store_get_ok") loaded.resolve(); },
    onTaken: () => taken++,
    onEmpty: () => { empty = true; },
    onFailure: () => loaded.reject(new Error("not opened")),
  });
  t.after(() => {
    session.stop();
    [globalThis.indexedDB, globalThis.IDBKeyRange] = were;
  });
  session.read();
  await loaded.promise;
  const settled = async promise => {
    let answer = "waits";
    promise.then(value => { answer = value; });
    for (let i = 0; i < 20; i++) await new Promise(ok => setImmediate(ok));
    return answer;
  };
  return { world, session, posts, settled, empty, taken: () => taken };
}

test("a missing first account does not make the device empty", async t => {
  const { world, session, empty } = await page(t);
  assert(empty);
  session.put("0@1:{second}");
  assert(await session.told());
  session.stop();
  const next = await page(t, world);
  assert(!next.empty);
  assert.deepEqual(next.posts[0].others, [{ at: 1, value: "{second}", parts: [] }]);
});

const keys = world => [...world.stores.get("state").keys()].sort();

// Hold just the open notifications, not the transactions or the stored data.
async function stalled(t) {
  const { world, session } = await page(t);
  session.part("0@0:earlier");
  session.put("1@0:mine");
  assert(await session.told());
  session.stop();
  const { result } = world.open();
  const requests = [], claims = [], closed = [], events = [];
  t.mock.timers.enable({ apis: ["setTimeout"] });
  globalThis.indexedDB.open = () => {
    const id = requests.length;
    const request = { result: {
      close() { closed.push(id); },
      transaction(name, mode) {
        if (mode === "readwrite") claims.push(id);
        return result.transaction(name, mode);
      },
    } };
    requests.push(request);
    return request;
  };
  const loaded = Promise.withResolvers();
  const next = openSession({
    post: msg => { events.push(msg.t); loaded.resolve(msg); },
    onEmpty: () => events.push("empty"),
    onSlow: () => events.push("retry"),
    onOpen: () => events.push("opened"),
    onFailure: () => events.push("failed"),
    onTaken: () => events.push("taken"),
  });
  t.after(() => next.stop());
  return { next, requests, claims, closed, events, loaded: loaded.promise, world };
}

for (const winner of [0, 1, 2]) {
  test("a silent store opens only once when request " + (winner + 1) + " answers first", async t => {
    const { next, requests, claims, closed, events, loaded, world } = await stalled(t);
    next.read();
    t.mock.timers.tick(3999);
    assert.equal(requests.length, 1);
    t.mock.timers.tick(1);
    assert.equal(requests.length, 2);
    assert.deepEqual(events, []);
    if (winner === 2) {
      t.mock.timers.tick(4000);
      assert.deepEqual(events, ["retry"]);
      t.mock.timers.tick(60000);
      assert.equal(requests.length, 2, "only one automatic retry");
      next.retry();
    }
    assert.deepEqual(claims, []);
    const others = requests.map((_, i) => i).filter(i => i !== winner);
    requests[winner].onsuccess();
    for (const i of others) requests[i].onsuccess();
    assert.deepEqual(await loaded, { t: "store_get_ok", value: "mine", parts: ["earlier"], others: [] });
    t.mock.timers.tick(60000);
    assert.deepEqual(claims, [winner]);
    assert.deepEqual(closed, others);
    assert.deepEqual(events, winner === 2 ? ["retry", "store_get_ok"] : ["store_get_ok"]);
    assert.equal(world.kept, 1, "the only write was the original chat");
  });
}

test("the store waits for the core before offering retry, and never opens after stop", async t => {
  const { next, requests, claims, closed, events } = await stalled(t);
  t.mock.timers.tick(4000);
  t.mock.timers.tick(4000);
  assert.deepEqual(events, []);
  next.read();
  assert.deepEqual(events, ["retry"]);
  next.retry();
  next.stop();
  t.mock.timers.tick(4000);
  for (const request of requests) request.onsuccess();
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual(closed, [0, 1, 2]);
  assert.deepEqual(claims, []);
  assert.deepEqual(events, ["retry"]);
});

test("an open error is final only when no other request can answer", async t => {
  const { next, requests, claims, events } = await stalled(t);
  next.read();
  t.mock.timers.tick(4000);
  requests[1].onerror();
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual(events, []);
  requests[0].onerror();
  await new Promise(ok => setImmediate(ok));
  t.mock.timers.tick(4000);
  assert.deepEqual(events, ["failed"]);
  assert.deepEqual(claims, []);
});

test("a manual retry can stall too and the original open can still restore the chats", async t => {
  const { next, requests, claims, closed, events, loaded } = await stalled(t);
  next.read();
  t.mock.timers.tick(4000);
  t.mock.timers.tick(4000);
  next.retry();
  requests[1].onerror();
  await new Promise(ok => setImmediate(ok));
  t.mock.timers.tick(4000);
  assert.deepEqual(events, ["retry", "retry"]);
  assert.equal(requests.length, 3);
  requests[0].onsuccess();
  assert.deepEqual(await loaded, { t: "store_get_ok", value: "mine", parts: ["earlier"], others: [] });
  requests[2].onsuccess();
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual(claims, [0]);
  assert.deepEqual(closed, [2]);
  assert.deepEqual(events, ["retry", "retry", "opened", "store_get_ok"]);
});

test("the first connection dismisses the retry before restoring the chats", async t => {
  const { next, requests, claims, closed, events, loaded, world } = await stalled(t);
  const held = Promise.withResolvers();
  world.held = held.promise;
  next.read();
  t.mock.timers.tick(4000);
  t.mock.timers.tick(4000);
  assert.deepEqual(events, ["retry"]);
  requests[1].onsuccess();
  requests[0].onsuccess();
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual(events, ["retry", "opened"]);
  assert.deepEqual(claims, [1]);
  assert.deepEqual(closed, [0]);
  next.retry();
  assert.equal(requests.length, 2);
  held.resolve();
  assert.deepEqual(await loaded, { t: "store_get_ok", value: "mine", parts: ["earlier"], others: [] });
  assert.deepEqual(events, ["retry", "opened", "store_get_ok"]);
});

test("a failed read cannot turn into a first visit, even if an earlier open answers later", async t => {
  const { next, requests, claims, closed, events, world } = await stalled(t);
  next.read();
  t.mock.timers.tick(4000);
  const db = requests[1].result;
  const transaction = db.transaction;
  db.transaction = (name, mode) => {
    if (mode !== "readonly") return transaction(name, mode);
    // The failed transaction sees an empty snapshot, but the chats are still there.
    world.broken = true;
    const state = world.stores.get("state");
    world.stores.set("state", new Map());
    const tx = transaction(name, mode);
    world.stores.set("state", state);
    return tx;
  };
  requests[1].onsuccess();
  await new Promise(ok => setImmediate(ok));
  world.broken = false;
  requests[0].onsuccess();
  await new Promise(ok => setImmediate(ok));
  assert.deepEqual(claims, [1]);
  assert.deepEqual(closed, [0]);
  assert.deepEqual(events, ["failed"]);
  assert.equal(world.kept, 1);
  assert.deepEqual(keys(world), ['"blob_v1"', "0"]);
});

test("the runtime is told that a state is kept only once the database has all of it", async t => {
  const { world, session, settled } = await page(t);
  const held = Promise.withResolvers();
  world.held = held.promise;
  session.part("0@0:one");
  session.put("1@0:{}");
  const told = session.told();
  assert.equal(await settled(told), "waits");
  held.resolve();
  world.held = null;
  assert.equal(await told, true);
  assert.deepEqual(keys(world), ['"blob_v1"', "0"]);
});

test("a state that could not be kept is said to be so, and the next one that is, too", async t => {
  const { world, session, posts } = await page(t);
  session.put("0@0:first");
  assert.equal(await session.told(), true);
  world.broken = true;
  session.put("0@0:second");
  assert.equal(await session.told(), false);
  assert.deepEqual(posts.at(-1), { t: "store_put_err", error: "write failed" });
  assert.equal(await session.told(), false, "the first is there, the second is not");
  world.broken = false;
  session.put("0@0:third");
  assert.equal(await session.told(), true);
});

test("states told in one go are kept as the last of them", async t => {
  const { world, session, settled } = await page(t);
  const held = Promise.withResolvers();
  world.held = held.promise;
  session.put("0@0:a");
  await settled(session.told());
  session.put("0@0:b");
  const early = session.told();
  session.put("0@0:c");
  const late = session.told();
  held.resolve();
  world.held = null;
  assert.deepEqual(await Promise.all([early, late]), [true, true]);
  assert.equal(world.kept, 2, "a, then b and c as one");
});

test("all persons a device becomes in one go are kept together, or none of them is", async t => {
  const { world, session } = await page(t);
  session.part("0@0:mine");
  session.put("1@0:{first}");
  assert.equal(await session.told(), true);

  world.broken = true;
  session.part("0@1:theirs");
  session.part("1@1:more of theirs");
  session.put("2@1:{second}");
  session.put("0@2:{third}");
  assert.equal(await session.told(), false);
  assert.deepEqual(keys(world), ['"blob_v1"', "0"], "nothing of it is there");

  // It is let go of. What the first person has is kept as before.
  world.broken = false;
  session.drop("1");
  session.drop("2");
  session.put("1@0:{first, later}");
  assert.equal(await session.told(), true);
  assert.deepEqual(keys(world), ['"blob_v1"', "0"]);

  const writes = world.kept;
  session.part("0@1:theirs");
  session.part("1@1:more of theirs");
  session.put("2@1:{second}");
  session.put("0@2:{third}");
  assert.equal(await session.told(), true);
  assert.equal(world.kept, writes + 1, "one transaction");
  assert.deepEqual(keys(world), ['"blob_v1"', "0", "[1,-1]", "[1,0]", "[1,1]", "[2,-1]"].sort());

  // The next visit has all of them, each with their own messages.
  session.stop();
  const next = await page(t, world);
  const { t: _, ...got } = next.posts[0];
  assert.deepEqual(got, {
    value: "{first, later}", parts: ["mine"],
    others: [{ at: 1, value: "{second}", parts: ["theirs", "more of theirs"] }, { at: 2, value: "{third}", parts: [] }],
  });

  // One of them has fewer messages now, and one is gone. Nobody else is touched.
  next.session.put("1@1:{second, less}");
  next.session.drop("2");
  assert.equal(await next.session.told(), true);
  assert.deepEqual(keys(world), ['"blob_v1"', "0", "[1,-1]", "[1,0]"].sort());
});

test("what one person has is never read in the place of another's", async t => {
  const { world, session } = await page(t);
  session.put("0@0:{first}");
  session.put("0@1:{second}");
  assert.equal(await session.told(), true);
  const kept = world.stores.get("state");
  kept.set("[1,-1]", kept.get('"blob_v1"'));
  session.stop();
  await assert.rejects(page(t, world), /not opened/);
});

test("what one person could not keep goes with the next write of anybody", async t => {
  const { world, session, posts } = await page(t);
  world.broken = true;
  session.part("0@1:said");
  session.put("1@1:{second}");
  assert.equal(await session.told(), false);
  world.broken = false;
  session.put("0@0:{first}");
  assert.equal(await session.told(), true);
  assert.deepEqual(keys(world), ['"blob_v1"', "[1,-1]", "[1,0]"].sort());
  assert.equal(posts.filter(one => one.t === "store_put_err").length, 1);
});

test("nothing is said to be kept once another tab has the chats, or they were cleared", async t => {
  const { world, session, taken } = await page(t);
  world.stores.get("meta").set('"owner"', "another tab");
  session.put("0@0:mine");
  assert.equal(await session.told(), false);
  assert.equal(taken(), 1);
  session.put("0@0:again");
  assert.equal(await session.told(), false);

  const other = await page(t);
  globalThis.indexedDB.deleteDatabase = () => {
    const req = {};
    queueMicrotask(() => { other.world.stores.clear(); req.onsuccess(); });
    return req;
  };
  other.session.put("0@0:before");
  const told = other.session.told();
  assert.equal(await other.session.clear(), true);
  assert.equal(await told, false, "what was to be kept went with the rest");
});
