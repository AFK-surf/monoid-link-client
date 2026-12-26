// Keep the original encrypted database, the writer lock and the v3 pieces.
// No DOM state, credentials or message parsing belongs here.
import {
  openStoreDb,
  claimOwner,
  loadEncryptedState,
  saveEncryptedState,
  clearEncryptedStore,
  STORE_META,
  OWNER_ID,
} from "../web/store_core.mjs";

function newOwner() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
}

function numbered(value) {
  const at = value.indexOf(":");
  return [Number(value.slice(0, at)), value.slice(at + 1)];
}

export function openSession({ post, onTaken, onFailure, onEmpty }) {
  const owner = newOwner();
  let db, channel, initial;
  let claimed = false;
  let closed = false;
  let loaded = false;
  let chain = Promise.resolve();
  let next = null;
  let generation = 0;
  let changed = new Map();

  function stop() {
    closed = true;
    channel?.close();
    db?.close();
    next = initial = db = null;
    changed.clear();
  }

  function taken() {
    if (closed) return;
    stop();
    onTaken();
  }

  // Verify who owns the database after a restored page missed broadcasts,
  // and ignore late notices from a previous owner racing this tab's claim.
  async function checkOwner() {
    if (closed || !claimed || !db) return;
    try {
      const current = await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_META);
        const get = tx.objectStore(STORE_META).get(OWNER_ID);
        // A successful read can still have an open transaction. Closing
        // and deleting the database then can block on our own connection.
        tx.oncomplete = () => resolve(get.result);
        tx.onabort = () => reject(tx.error);
      });
      if (current !== owner) taken();
    } catch {
      taken();
    }
  }

  async function open() {
    const handle = await openStoreDb(indexedDB);
    if (closed) {
      handle.close();
      return;
    }
    db = handle;
    await claimOwner(db, owner);
    if (closed) return;
    claimed = true;
    channel?.postMessage({ type: "takeover", owner });
    const state = await loadEncryptedState(db, crypto.subtle);
    if (!closed && !state.value) onEmpty?.();
    return state;
  }

  try {
    channel = new BroadcastChannel("monoid_link_web_tab_v1");
    channel.onmessage = ({ data }) => {
      if (data?.type === "takeover" && data.owner && data.owner !== owner) {
        if (claimed) checkOwner();
        else if (loaded) taken();
      }
    };
  } catch {
    // The transaction's owner check is authoritative even without broadcasts.
  }

  initial = open().catch(() => {
    if (!closed) onFailure();
    return null;
  });

  function read() {
    if (!initial) return;
    initial.then(state => {
      if (closed || !state) return;
      loaded = true;
      post({ t: "store_get_ok", value: state.value, parts: state.parts });
    });
    initial = null;
  }

  // While one write is in flight, fold later snapshots together. Retry lost
  // parts with the next snapshot unless superseded or the chats were cleared.
  function write(value) {
    if (closed || !loaded) return;
    if (next) {
      next.value = value;
      return;
    }
    const job = next = { value, generation, parts: changed };
    chain = chain.then(async () => {
      if (closed || job.generation !== generation) return;
      next = null;
      changed = new Map();
      try {
        if (!db) db = await openStoreDb(indexedDB);
        if (closed || job.generation !== generation) return;
        const [count, text] = numbered(job.value);
        const result = await saveEncryptedState(db, owner, crypto.subtle, crypto, text, count, job.parts);
        if (result.ok) {
          claimed = true;
          return;
        }
        if (result.reason === "owner_lost") return taken();
      } catch {
        // Keep any parts needed by the next snapshot.
      }
      if (closed || job.generation !== generation) return;
      for (const [n, part] of job.parts) if (!changed.has(n)) changed.set(n, part);
      post({ t: "store_put_err", error: "write failed" });
    });
  }

  function clear() {
    generation++;
    next = null;
    changed = new Map();
    chain = chain.then(async () => {
      if (closed) return false;
      if (claimed) await checkOwner();
      if (closed) return false;
      const previous = db;
      db = null;
      claimed = false;
      const result = await clearEncryptedStore(indexedDB, previous);
      return result.ok;
    }).catch(() => false);
    return chain;
  }

  return {
    read, clear, write, stop, checkOwner,
    part: arg => { if (!closed && loaded) changed.set(...numbered(arg)); },
  };
}
