// Pure IndexedDB + WebCrypto AES-GCM-256 single-writer state store core.
// Zero module-level browser globals required so Node unit tests exercise the exact code path.

export const IDB_NAME = "monoid_link_web_v2";
export const IDB_VERSION = 1;
export const STORE_KEYS = "keys";
export const STORE_STATE = "state";
export const STORE_META = "meta";
export const KEY_ID = "dek_v1";
export const STATE_ID = "blob_v1";
export const OWNER_ID = "owner";

const enc = new TextEncoder();
const dec = new TextDecoder();

function idbReq(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("indexedDB request failed"));
  });
}

export function openStoreDb(idb) {
  return new Promise((resolve, reject) => {
    const req = idb.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of [STORE_KEYS, STORE_STATE, STORE_META]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {}
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error("indexedDB open failed"));
  });
}

// A request can succeed and the transaction still abort. Wait for the
// transaction and let the promise settle once, even on error then abort.
export function committed(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error || new Error("transaction failed"));
  });
}

export async function claimOwner(db, ownerId) {
  const tx = db.transaction(STORE_META, "readwrite");
  tx.objectStore(STORE_META).put(ownerId, OWNER_ID);
  await committed(tx);
  return { ok: true };
}

// Atomic single-DEK creation:
// Never `await` inside an IndexedDB transaction (browsers auto-commit and throw TransactionInactiveError).
// 1. Fast readonly probe outside any write lock.
// 2. If missing, generate candidate non-extractable AES-GCM-256 key outside any tx.
// 3. In ONE readwrite tx on `keys`, check again and `put(candidate)` only if still absent.
export async function getOrCreateKey(db, subtle) {
  const rtx = db.transaction(STORE_KEYS, "readonly");
  const fast = await idbReq(rtx.objectStore(STORE_KEYS).get(KEY_ID));
  if (fast) return fast;

  const candidate = await subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );

  return new Promise((resolve, reject) => {
    const wtx = db.transaction(STORE_KEYS, "readwrite");
    let chosen = candidate;
    let settled = false;
    wtx.oncomplete = () => {
      if (!settled) {
        settled = true;
        resolve(chosen);
      }
    };
    wtx.onerror = () => {
      if (!settled) {
        settled = true;
        reject(wtx.error || new Error("getOrCreateKey failed"));
      }
    };
    wtx.onabort = () => {
      if (!settled) {
        settled = true;
        reject(wtx.error || new Error("getOrCreateKey aborted"));
      }
    };
    const store = wtx.objectStore(STORE_KEYS);
    const getReq = store.get(KEY_ID);
    getReq.onsuccess = () => {
      if (getReq.result) {
        chosen = getReq.result;
      } else {
        store.put(candidate, KEY_ID);
      }
    };
  });
}

// All but the messages is one record, `STATE_ID`. The messages are beside it in parts: as many as it says it has (`parts`;
// none: they are in it, as they were until 2026-12), under the numbers from 0 on, each bound to its own, so that none is
// ever read in the place of another.
//
// That is one person. A device that was put together with another one is more than one to the server: those after the first
// are kept the same way under `[at, -1]` and `[at, part]`, where a page from before that neither reads nor deletes.
const STATE = -1;
const keyOf = (at, part) => at ? [at, part] : part === STATE ? STATE_ID : part;
const after = (at, count) => at ? IDBKeyRange.bound([at, count], [at, []]) : IDBKeyRange.bound(count, Infinity);
const cipher = (iv, at, part) => {
  const name = [at ? `person ${at}` : "", part === STATE ? "" : `part ${part}`].join(" ").trim();
  return name ? { name: "AES-GCM", iv, additionalData: enc.encode(name) } : { name: "AES-GCM", iv };
};

// What is kept, as it stood at one moment: of the first person (`value`, `parts`), and of the `others`. Parts a state does
// not speak of are none of it.
export async function loadEncryptedState(db, subtle) {
  const tx = db.transaction([STORE_KEYS, STORE_STATE], "readonly");
  const kept = tx.objectStore(STORE_STATE);
  const further = IDBKeyRange.lowerBound([]);
  const [key, state, beside, keys, records] = await Promise.all([
    idbReq(tx.objectStore(STORE_KEYS).get(KEY_ID)),
    idbReq(kept.get(STATE_ID)),
    idbReq(kept.getAll(IDBKeyRange.bound(0, Infinity))),
    idbReq(kept.getAllKeys(further)),
    idbReq(kept.getAll(further)),
    committed(tx),
  ]);
  const persons = new Map([[0, { state, beside }]]);
  keys.forEach(([at, part], i) => {
    if (!persons.has(at)) persons.set(at, { beside: [] });
    if (part === STATE) persons.get(at).state = records[i];
    else persons.get(at).beside[part] = records[i];
  });
  const open = async (record, at, part) => {
    if (!key || !record?.iv || !record.ct) {
      throw new Error("Encrypted local store is incomplete or missing decryption key");
    }
    return dec.decode(await subtle.decrypt(cipher(record.iv, at, part), key, record.ct));
  };
  const read = async ([at, { state, beside }]) => {
    if (!state) return { at, value: "", parts: [] };
    const [value, ...parts] = await Promise.all([
      open(state, at, STATE),
      ...Array.from({ length: state.parts || 0 }, (_, part) => open(beside[part], at, part)),
    ]);
    return { at, value, parts };
  };
  const [first, ...others] = await Promise.all([...persons].map(read));
  return { value: first.value, parts: first.parts, others: others.filter(one => one.value) };
}

// Encrypt outside any transaction, then verify `owner === ownerId` AND write in ONE readwrite tx, for each of `persons`
// (`[at, { text, count, parts }]`): the state, those of the `count` parts beside it that changed (`parts`, by number), and
// nothing that may be left beyond them. `[at, null]`: nothing is kept of that one any more.
// A store with no owner at all is the one opened anew after the chats were cleared: whoever writes to it first owns it.
export async function saveEncryptedState(db, ownerId, subtle, cryptoObj, persons) {
  const key = await getOrCreateKey(db, subtle);
  const seal = async (text, at, part) => {
    const iv = cryptoObj.getRandomValues(new Uint8Array(12));
    return { v: 1, iv, ct: await subtle.encrypt(cipher(iv, at, part), key, enc.encode(text)) };
  };
  const gone = [];
  const records = [];
  for (const [at, one] of persons) {
    gone.push(after(at, one ? one.count : STATE));
    if (!one) continue;
    records.push((async () => [keyOf(at, STATE), { ...await seal(one.text, at, STATE), parts: one.count }])());
    for (const [part, text] of one.parts) records.push((async () => [keyOf(at, part), await seal(text, at, part)])());
  }
  const sealed = await Promise.all(records);

  let ownerLost = false;
  try {
    const tx = db.transaction([STORE_META, STORE_STATE], "readwrite");
    const meta = tx.objectStore(STORE_META);
    const state = tx.objectStore(STORE_STATE);
    const owner = meta.get(OWNER_ID);
    owner.onsuccess = () => {
      if (owner.result !== undefined && owner.result !== ownerId) {
        ownerLost = true;
        tx.abort();
        return;
      }
      try {
        if (owner.result === undefined) meta.put(ownerId, OWNER_ID);
        for (const [id, record] of sealed) state.put(record, id);
        for (const range of gone) state.delete(range);
      } catch {
        // Never keep a state without its parts.
        tx.abort();
      }
    };
    await committed(tx);
    return { ok: true };
  } catch {
    return { ok: false, reason: ownerLost ? "owner_lost" : "write_error" };
  }
}

// Honestly reports whether IndexedDB deletion succeeded, was blocked, or errored.
export function clearEncryptedStore(idb, openDb) {
  if (openDb) {
    try {
      openDb.close();
    } catch {}
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };
    try {
      const req = idb.deleteDatabase(IDB_NAME);
      req.onsuccess = () => finish({ ok: true });
      req.onerror = () => finish({ ok: false, reason: "error", error: String(req.error?.message || req.error || "delete failed") });
      req.onblocked = () => finish({ ok: false, reason: "blocked", error: "blocked by another open tab" });
    } catch (err) {
      finish({ ok: false, reason: "error", error: String(err?.message || err || "delete threw") });
    }
  });
}
