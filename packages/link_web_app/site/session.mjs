// Keep the original encrypted database, the writer lock and the v3 pieces.
// No DOM state, credentials or message parsing belongs here.
import {
  openStoreDb,
  claimOwner,
  committed,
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

// `12@1:…` is of the second person this device is: their part 12, or their state, which has 12 parts beside it.
function numbered(value) {
  const colon = value.indexOf(":");
  const [n, at] = value.slice(0, colon).split("@");
  return [Number(at) || 0, Number(n), value.slice(colon + 1)];
}

export function openSession({ post, onTaken, onFailure, onEmpty, onSlow, onOpen }) {
  const owner = newOwner();
  let db, channel, initial, connect, timer;
  let claimed = false;
  let closed = false;
  let loaded = false;
  let chain = Promise.resolve();
  let generation = 0;
  // What the next write takes, by person: `{ text, count, parts }`, or `null` for one nothing is to be kept of any more.
  let next = new Map();
  let due = false;
  // How many states were to be kept, and the last of them that is, for good.
  let asked = 0;
  let kept = 0;

  function stop() {
    closed = true;
    connect = null;
    clearTimeout(timer);
    channel?.close();
    db?.close();
    initial = db = null;
    next.clear();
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
      const tx = db.transaction(STORE_META);
      const get = tx.objectStore(STORE_META).get(OWNER_ID);
      // Closing and deleting before the transaction completes could block on our own connection.
      await committed(tx);
      if (get.result !== owner) taken();
    } catch {
      taken();
    }
  }

  async function restore(handle) {
    db = handle;
    await claimOwner(db, owner);
    if (closed) return;
    claimed = true;
    channel?.postMessage({ type: "takeover", owner });
    const state = await loadEncryptedState(db, crypto.subtle);
    // The first account may be gone while another still has its chats.
    if (!closed && !state.value && !state.others.length) onEmpty?.();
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

  // An open request can stay silent and cannot be cancelled. Race only
  // connections: exactly one may claim ownership and read the chats.
  initial = new Promise((resolve, reject) => {
    let pending = 0;
    connect = async () => {
      pending++;
      let handle;
      try {
        handle = await openStoreDb(indexedDB);
      } catch (error) {
        if (!--pending) reject(error);
        return;
      }
      if (!connect) return handle.close();
      connect = null;
      clearTimeout(timer);
      // Only read() can hand the retry button to this store. Once a
      // connection wins, retrying is no longer possible, even during restore.
      if (!initial && timer === null) onOpen?.();
      resolve(restore(handle));
    };
    connect();
    timer = setTimeout(retry, 4000);
  }).catch(() => {
    connect = null;
    clearTimeout(timer);
    if (!closed) onFailure();
    return null;
  });

  function retry() {
    if (!connect) return;
    connect();
    timer = setTimeout(() => {
      timer = null;
      if (!initial) onSlow?.();
    }, 4000);
  }

  function read() {
    if (!initial) return;
    // Both attempts can stall while the core is downloading. Leave its
    // own retry button alone until it asks for the chats.
    if (connect && timer === null) onSlow?.();
    initial.then(state => {
      if (closed || !state) return;
      loaded = true;
      post({ t: "store_get_ok", value: state.value, parts: state.parts, others: state.others });
    });
    initial = null;
  }

  function person(at) {
    if (!next.get(at)) next.set(at, { parts: new Map() });
    return next.get(at);
  }

  // While one write is in flight, fold later snapshots together. What is told in one go is written in one transaction, of
  // however many persons it is. What could not be written goes with the next write, unless it was superseded or cleared.
  function write() {
    asked++;
    if (closed || !loaded || due) return;
    due = true;
    const from = generation;
    chain = chain.then(async () => {
      if (closed || from !== generation) return;
      due = false;
      const upTo = asked;
      const job = next;
      next = new Map();
      try {
        if (!db) db = await openStoreDb(indexedDB);
        if (closed || from !== generation) return;
        const result = await saveEncryptedState(db, owner, crypto.subtle, crypto, job);
        if (result.ok) {
          claimed = true;
          kept = upTo;
          return;
        }
        if (result.reason === "owner_lost") return taken();
      } catch {
        // Keep all of it for the next write.
      }
      if (closed || from !== generation) return;
      for (const [at, was] of job) {
        const now = next.get(at);
        if (now === undefined) next.set(at, was);
        else if (now && was) for (const [n, part] of was.parts) if (!now.parts.has(n)) now.parts.set(n, part);
      }
      post({ t: "store_put_err", error: "write failed" });
    });
  }

  // Whether the last state that was to be kept is, once all writes before now are over. Another device is told that this one
  // has the chats only after that: what it gave is then here for good.
  function told() {
    const last = asked;
    return chain.then(() => !closed && kept >= last);
  }

  function clear() {
    generation++;
    due = false;
    next = new Map();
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
    read, retry, clear, told, stop, checkOwner,
    part(arg) {
      const [at, n, text] = numbered(arg);
      if (!closed && loaded) person(at).parts.set(n, text);
    },
    put(arg) {
      const [at, count, text] = numbered(arg);
      if (!closed && loaded) Object.assign(person(at), { count, text });
      write();
    },
    drop(at) {
      if (!closed && loaded) next.set(Number(at), null);
      write();
    },
  };
}
