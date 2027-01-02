// Exercise the built page, including its initial requests, before publishing it.
// node --test packages/link_web_app/tests/entry.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { json } from "node:stream/consumers";
import { describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import { browser, waitFor } from "../site/tests/chrome.mjs";
import worker from "../worker/src/index.ts";
import { appCode } from "../download-page.mjs";
import { locales } from "../site/locale.mjs";
import { pairWords } from "../site/pair-words.mjs";
import { siteWords } from "../site/site-words.mjs";
import { avatarCount, avatarFor } from "../site/avatar.mjs";
import { chatWords } from "../site/chat-words.mjs";
import { downloadWords } from "../site/download-words.mjs";
import { shellWords } from "../site/shell-words.mjs";
import { makeTransport } from "../site/transport.mjs";

const dist = process.env.LINK_WEB_DIST || fileURLToPath(new URL("../dist/", import.meta.url));
const file = path => readFileSync(join(dist, path));
const limit = 300_000;
// `link_web_pair.wasm` only loads for signed-in AFK ID, multi-device sync, or IM; unregistered guests never load it.
const signedInLimit = 350_000;
// The app this site was built with, or `null` while there is none.
const android = JSON.parse(readFileSync(new URL("../android.json", import.meta.url), "utf8"));

test("the invitation has its own title and keeps the same chat and hidden site", () => {
  const home = file("index.html").toString();
  const invite = file("join.html").toString();
  assert.match(home, /<title>monoid\.link<\/title>/);
  const pair = file("pair.html").toString();
  for (const id of ["site-bar", "hero", "site", "home-actions", "site-profile"]) {
    assert(home.includes('id="' + id + '"'));
    assert(pair.includes('id="' + id + '"'));
  }
  assert.match(home, /<footer id="site" hidden>/);
  const hint = `<link rel="modulepreload" href="${asset(pair, "room.mjs")}">`;
  assert(!pair.includes('rel="modulepreload"'));
  assert.equal(home, pair.replace("<script ", hint + "\n  <script "));
  const composer = page => page.slice(page.indexOf('<main id="app"'), page.indexOf("</main>") + 7);
  assert(composer(home).includes('id="ime"'));
  assert.equal(composer(pair), composer(home));
  assert.equal(invite, home.replace("<title>monoid.link</title>", "<title>有人邀你聊天</title>"));
});

test("the page and one language file supply all the labels to the shared chat", async () => {
  const html = file("index.html").toString();
  const decode = data => JSON.parse(data.replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&amp;", "&"));
  const early = decode(html.match(/data-early='([^']+)'/)[1]);
  const first = decode(html.match(/data-words='([^']+)'/)[1]);
  const room = asset(html, "room.mjs");
  const chat = file(room).toString();
  const { mount } = await import(pathToFileURL(join(dist, room)));
  assert.equal(typeof mount, "function");
  for (const lang of locales) {
    const url = asset(html, "boot-" + lang + ".mjs");
    const { default: selected } = await import(pathToFileURL(join(dist, url)));
    assert.equal(selected.lang, lang);
    const { htmlLang, reload, loadErrTitle, signedIn, notSignedIn, openApp, ...startup } = shellWords[lang];
    assert.deepEqual(early[lang], [htmlLang, startup.openingLink, loadErrTitle, reload]);
    assert.deepEqual(selected.shell, startup);
    for (const [words, labels] of [[chatWords(lang), selected.chat], [siteWords(lang), selected.site]]) {
      for (const [name, text] of Object.entries(words)) {
        assert.deepEqual(labels[name] ?? first[lang][name], text, lang + " " + name);
      }
    }
    assert(!chat.includes(siteWords(lang).title));
  }
});

test("the published chat core uses the smaller Brotli encoding", () => {
  const url = asset(file("index.html").toString(), "link_web_app.wasm");
  const core = file(url);
  const encoded = file(url + ".br");
  assert(brotliDecompressSync(encoded).equals(core));
  const params = {
    [constants.BROTLI_PARAM_QUALITY]: 11,
    [constants.BROTLI_PARAM_SIZE_HINT]: core.length,
  };
  const standard = brotliCompressSync(core, { params });
  const small = brotliCompressSync(core, { params: { ...params, [constants.BROTLI_PARAM_LGWIN]: 18 } });
  assert.equal(encoded.length, Math.min(standard.length, small.length));
});

const assets = html => html.match(/\/assets\/[a-f0-9]{16}\/[\w.-]+/g) ?? [];

// A change to one file must leave every other immutable URL reusable.
function asset(html, name) {
  const url = assets(html).find(path => path.endsWith("/" + name));
  assert(url, "Missing asset in the page: " + name);
  const hash = createHash("sha256").update(file(url)).digest("hex").slice(0, 16);
  assert.equal(url, "/assets/" + hash + "/" + name);
  return url;
}

const avatarUrls = html => Array.from({ length: avatarCount }, (_, i) => asset(html, "avatar-" + i + ".webp"));

test("restoring chats keeps the order and authors without repeating the desktop list of account types", async t => {
  const channels = ["a", "b"].map((id, i) => ({
    channel_id: id, peer_user_id: "peer-" + id, peer_name: i ? "Maya" : "Lin", peer_account_type: "guest",
  }));
  const messages = ["a", "b", "a", "b"].map((channel_id, i) => ({
    channel_id, seq: i < 2 ? 1 : 2, epoch_id: 1, body: "message " + i, sent_at_ms: 1000 + i,
    sender_kind: "human", speaker_role: "peer_human", owner_known: true, owner_name: "Earlier name",
  }));
  function account(user_id, channels, messages) {
    const value = JSON.stringify({
      v: 3, user_id, session_token: "offline", session_expires_at_ms: Date.now() + 86400000, channels,
      messages_kept: messages.length,
    });
    return { value, parts: messages.map(message => JSON.stringify([message])) };
  }
  // Another local account can have the same chat with a different view of its people.
  const other = account("other", [{ ...channels[0], peer_user_id: "other-peer", peer_name: "Noa" }], [
    { ...messages[0], seq: 3, body: "other account" },
  ]);
  const events = [];
  const transport = makeTransport((kind, arg) => {
    if (kind === "store_get") {
      transport.post({ t: "store_get_ok", ...account("me", channels, messages), others: [{ at: 1, ...other }] });
    }
    if (kind === "boot_take_hash") transport.post({ t: "boot_hash", hash: "", phone: true });
    if (kind === "ui") events.push(JSON.parse(arg));
  }, () => true, { lang: "en", onError: assert.fail });
  t.after(() => transport.close());
  // Hold sync pending. Only the local snapshot should reach the page.
  const web = { ...transport.web, ml_web_origin: () => 0, ml_web_http_open: () => 1, ml_web_ws_open: () => 1 };
  const url = asset(file("index.html").toString(), "link_web_app.wasm");
  const { instance } = await WebAssembly.instantiate(file(url), { web });
  transport.bind(instance.exports);
  const restored = events.filter(e => e.t === "HydrateChannel" || e.t === "HydrateMessage");
  assert.deepEqual(restored.slice(0, 3).map(e => [e.t, e.a[0].channel_id]), [
    ["HydrateChannel", "a"], ["HydrateChannel", "b"], ["HydrateChannel", "a"],
  ]);
  assert.deepEqual(restored.slice(3).map(({ a: [m] }) => [m.channel_id, m.author, m.shown_body]), [
    ["a", "Lin", "message 0"], ["b", "Maya", "message 1"],
    ["a", "Lin", "message 2"], ["b", "Maya", "message 3"],
    ["a", "Noa", "other account"],
  ]);
  assert(!events.some(e => e.t === "PeerAccountTypes"));
});

test("one unreadable message part in another account stops the whole restore", async t => {
  const core = await WebAssembly.compile(file(asset(file("index.html").toString(), "link_web_app.wasm")));
  const value = JSON.stringify({
    v: 3, user_id: "me", session_token: "offline", session_expires_at_ms: Date.now() + 86400000,
    channels: [{ channel_id: "a", peer_user_id: "peer", peer_name: "Lin", peer_account_type: "guest" }],
    messages_kept: 1,
  });
  const part = JSON.stringify([{ channel_id: "a", seq: 1, epoch_id: 1, body: "hello", sent_at_ms: 1000 }]);
  for (const bad of ["", "[", "[]"]) {
    const seen = [];
    const wire = makeTransport((kind, arg) => {
      if (kind === "store_get") wire.post({
        t: "store_get_ok", value, parts: [part],
        others: [{ at: 1, value: '{"v":3,"user_id":"other","messages_kept":1}', parts: ["[]", bad] }],
      });
      if (kind === "boot_take_hash") wire.post({ t: "boot_hash", hash: "", phone: true });
      if (kind === "ui") seen.push(JSON.parse(arg).t);
      else seen.push(kind);
    }, () => true, { lang: "en", onError: assert.fail });
    t.after(() => wire.close());
    const web = { ...wire.web, ml_web_origin: () => 0, ml_web_http_open: assert.fail, ml_web_ws_open: assert.fail };
    wire.bind((await WebAssembly.instantiate(core, { web })).exports);
    assert(seen.includes("store_corrupt"));
    for (const op of ["HydrateChannel", "HydrateMessage", "store_part", "store_put"]) assert(!seen.includes(op));
  }
});

test("one device can read, queue a message and reopen the same chat with just the main module", async () => {
  const core = await WebAssembly.compile(file(asset(file("index.html").toString(), "link_web_app.wasm")));
  // Upgrade a chat with one ordinary message, a note kept on just this
  // device, a pending private send and a blank from an older sender.
  const row = {
    channel_id: "a", seq: 1, epoch_id: 1, body: "hello", sent_at_ms: 1000,
    sender_kind: "human", speaker_role: "peer_human", owner_known: true, owner_name: "Lin",
  };
  const state = {
    value: JSON.stringify({
      v: 3, user_id: "me", session_token: "offline", session_expires_at_ms: Date.now() + 86400000,
      channels: [{
        channel_id: "a", peer_user_id: "peer", peer_name: "Lin", peer_account_type: "guest",
        statuses: [{ by: "l", up_to: 2, waiting: ["retired question"] }], answer_alone: ["l"],
      }],
      unsent_alone: [{ channel_id: "a", req_id: "old", client_msg_id: "old", body: "retired send", to: ["l"] }],
      messages_kept: 3,
    }),
    parts: [JSON.stringify([
      row,
      { ...row, seq: 2, body: "", alone: JSON.stringify({ text: "retired words" }) },
      { ...row, seq: 3, body: JSON.stringify({ text: "　 " }) },
    ])],
  };
  for (const reopen of [false, true]) {
    const events = [];
    const wire = makeTransport((kind, arg) => {
      if (kind === "store_get") wire.post({ t: "store_get_ok", ...state, others: [] });
      if (kind === "store_part") state.parts[parseInt(arg, 10)] = arg.slice(arg.indexOf(":") + 1);
      if (kind === "store_put") state.value = arg.slice(arg.indexOf(":") + 1);
      if (kind === "boot_take_hash") wire.post({ t: "boot_hash", hash: "", phone: true });
      if (kind === "ui") events.push(JSON.parse(arg));
    }, () => true, { lang: "en", onError: assert.fail });
    const web = { ...wire.web, ml_web_origin: () => 0, ml_web_http_open: () => 1, ml_web_ws_open: () => 1 };
    wire.bind((await WebAssembly.instantiate(core, { web })).exports);
    assert.deepEqual(events.filter(e => e.t === "HydrateMessage").map(e => e.a[0].shown_body), ["hello"]);
    assert.doesNotMatch(JSON.stringify(events), /retired|StatusSaid|TakesAsides/);
    if (reopen) {
      assert.equal(events.find(e => e.t === "GoOnWith").a[0], "a");
    } else {
      wire.command({ t: "ChatUp", a: ["a"] });
      wire.command({ t: "SendMessage", a: ["a", "m1", "reply"] });
    }
    const pending = events.findLast(e => e.t === "UnsentMessages").a[0];
    assert.deepEqual(pending.map(m => [m.channel_id, m.req_id, m.shown_body]), [["a", "m1", "reply"]]);
    assert.doesNotMatch(JSON.stringify(state), /retired|alone|statuses/);
    wire.close();
  }
});

test("the chat starts on its own and uninstalled pairing functions trap", async t => {
  const html = file("index.html").toString();
  const core = await WebAssembly.compile(file(asset(html, "link_web_app.wasm")));
  const pair = await WebAssembly.compile(file(asset(html, "link_web_pair.wasm")));
  for (const installed of [false, true]) {
    const states = [];
    let error, ready = false;
    const wire = makeTransport((kind, arg) => {
      if (kind === "store_get") wire.post({ t: "store_get_ok", value: "", parts: [], others: [] });
      if (kind === "boot_take_hash") wire.post({ t: "boot_hash", hash: "", phone: false, name: "Computer" });
      if (kind === "ready") ready = true;
      if (kind === "ui") {
        const { t, a } = JSON.parse(arg);
        if (t === "Pair") states.push(a[0]);
      }
    }, () => true, { lang: "en", onError: e => { error = e; } });
    t.after(() => wire.close());
    const web = { ...wire.web, ml_web_origin: () => 0, ml_web_http_open: () => 1, ml_web_ws_open: () => 1 };
    const instance = await WebAssembly.instantiate(core, { web });
    wire.bind(instance.exports);
    assert(ready);
    assert.deepEqual(states, ["Off"]);
    assert.ifError(error);
    if (installed) {
      // Another build can have the same table and signatures. Its names must not link.
      const other = Object.fromEntries(Object.entries(instance.exports).map(([name, value]) =>
        [name.replace(/^[a-f0-9]{16}\./, "different."), value]));
      await assert.rejects(WebAssembly.instantiate(pair, { core: other }), WebAssembly.LinkError);
      await WebAssembly.instantiate(pair, { core: instance.exports });
    }
    wire.command({ t: "PairShow", a: [] });
    if (installed) {
      wire.command({ t: "PairStop", a: [] });
      assert.ifError(error);
      assert.deepEqual(states, ["Off", "Code", "Off"]);
    } else assert(error instanceof WebAssembly.RuntimeError);
  }
});

test("only a person with two devices needs the second module after the chat, to keep them in step", { timeout: 30000 }, async t => {
  const html = file("index.html").toString();
  const core = await WebAssembly.compile(file(asset(html, "link_web_app.wasm")));
  const pair = await WebAssembly.compile(file(asset(html, "link_web_pair.wasm")));
  // Made up: a computer and a phone, with the keys of the computer.
  const kept = JSON.parse(readFileSync(new URL("two-devices.json", import.meta.url)));
  Object.assign(kept, { session_token: "offline", session_expires_at_ms: Date.now() + 86400000 });
  const { fetch, WebSocket, location } = globalThis;
  t.after(() => Object.assign(globalThis, { fetch, WebSocket, location }));
  globalThis.location = { origin: "https://chat.test" };
  for (const [devices, there] of [[1, true], [2, false], [2, true]]) {
    const record = [];
    let asked = 0, exports;
    // All but the record of their devices is left without an answer.
    globalThis.fetch = (url, { method, body }) => {
      if (url !== "/api/v1/me/own-state") return new Promise(() => {});
      record.push([method, body && JSON.parse(new TextDecoder().decode(body))]);
      return Promise.resolve(method === "GET"
        ? new Response('{"code":"not_found"}', { status: 404 })
        : new Response('{"seq":1}'));
    };
    globalThis.WebSocket = class {
      static OPEN = 1;
      readyState = 1;
      constructor() { queueMicrotask(() => this.onopen()); }
      send(text) {
        if (JSON.parse(text).type === "auth") queueMicrotask(() => this.onmessage?.({ data: '{"type":"auth_ok"}' }));
      }
      close() {}
    };
    const value = JSON.stringify({ ...kept, keychain_entries_b64: kept.keychain_entries_b64.slice(0, devices) });
    const settled = Promise.withResolvers();
    const wire = makeTransport((kind, arg) => {
      if (kind === "store_get") wire.post({ t: "store_get_ok", value, parts: [], others: [] });
      if (kind === "boot_take_hash") wire.post({ t: "boot_hash", hash: "", phone: false, name: "Computer" });
      if (kind === "ui" && JSON.parse(arg).t === "WsConnectionState" && JSON.parse(arg).a[0]) setTimeout(settled.resolve, 100);
      if (kind === "second_half") {
        asked++;
        (there ? WebAssembly.instantiate(pair, { core: exports }) : Promise.reject())
          .then(() => true, () => false).then(ok => wire.post({ t: "second_half", ok }));
      }
    }, () => true, { lang: "en", onError: settled.reject });
    t.after(() => wire.close());
    exports = (await WebAssembly.instantiate(core, { web: wire.web })).exports;
    wire.bind(exports);
    await settled.promise;
    assert.equal(asked, devices - 1);
    assert.deepEqual(record.map(([method]) => method), devices > 1 && there ? ["GET", "PUT"] : []);
    if (!record.length) continue;
    const { blob_b64, head_hash, sig_b64, ...rest } = record[1][1];
    assert.deepEqual(rest, { expected_seq: 0, seq: 1, writer_device_id: kept.device_id, head_seq: 1 });
    assert.equal(Buffer.from(head_hash, "base64url").length, 32);
    assert.equal(Buffer.from(sig_b64, "base64url").length, 64);
    // Two devices can open it. Nobody else can read what is in there.
    const blob = Buffer.from(blob_b64, "base64url");
    assert.equal(blob[1], 2);
    assert(!blob.includes("Computer") && !blob.includes("group"));
  }
});

test("guest IM commands never request link_web_pair.wasm or trap; signed-in IM auto-loads it and executes", { timeout: 30000 }, async t => {
  const html = file("index.html").toString();
  const core = await WebAssembly.compile(file(asset(html, "link_web_app.wasm")));
  const pair = await WebAssembly.compile(file(asset(html, "link_web_pair.wasm")));
  const { fetch, WebSocket, location } = globalThis;
  t.after(() => Object.assign(globalThis, { fetch, WebSocket, location }));
  globalThis.location = { origin: "https://chat.test" };

  // 1) Guest account: zero second_half requests, zero HTTP requests, zero traps.
  {
    const guestHttp = [], notices = [];
    let guestAsked = 0, guestError;
    globalThis.fetch = (url) => { guestHttp.push(url); return new Promise(() => {}); };
    const guestState = JSON.stringify({
      v: 3, user_id: "guest-u", account_type: "guest", session_token: "offline",
      session_expires_at_ms: Date.now() + 86400000, channels: [], messages_kept: 0,
    });
    const wire = makeTransport((kind, arg) => {
      if (kind === "store_get") wire.post({ t: "store_get_ok", value: guestState, parts: [], others: [] });
      if (kind === "boot_take_hash") wire.post({ t: "boot_hash", hash: "", phone: false, name: "Computer" });
      if (kind === "second_half") guestAsked++;
      if (kind === "ui") {
        const ev = JSON.parse(arg);
        if (ev.t === "StatusNotice") notices.push(ev.a[0]);
      }
    }, () => true, { lang: "en", onError: e => { guestError = e; } });
    t.after(() => wire.close());
    const exports = (await WebAssembly.instantiate(core, { web: wire.web })).exports;
    wire.bind(exports);
    const cmds = [
      { t: "RemoveFriend", a: ["00000000-0000-4000-8000-000000000002"] },
      { t: "OpenDirectChat", a: ["00000000-0000-4000-8000-000000000002"] },
      { t: "CreateGroupChat", a: ["Team", ["00000000-0000-4000-8000-000000000002"]] },
      { t: "AddGroupMembers", a: ["c1", ["00000000-0000-4000-8000-000000000003"]] },
      { t: "RenameChannel", a: ["c1", "Renamed"] },
      { t: "MarkChannelRead", a: ["c1", 5] },
    ];
    for (const cmd of cmds) wire.command(cmd);
    assert.ifError(guestError);
    assert.equal(guestAsked, 0, "guest must never request link_web_pair.wasm");
    assert.deepEqual(guestHttp, [], "guest IM commands must not hit network");
    assert.equal(notices.length, cmds.length, "each guest IM command emits SignInFirst notice");
  }

  // 2) Signed-in monoid account (single device): IM command & WS auth auto-load link_web_pair.wasm and execute without trap.
  {
    const kept = JSON.parse(readFileSync(new URL("two-devices.json", import.meta.url)));
    const value = JSON.stringify({
      ...kept,
      account_type: "monoid",
      session_token: "offline",
      session_expires_at_ms: Date.now() + 86400000,
      keychain_entries_b64: kept.keychain_entries_b64.slice(0, 1),
      channels: [{
        channel_id: "im-1", peer_user_id: "", peer_name: "Team",
        title: "Old", chat_type: "group", for_join_link: false, made_by_me: true, read_seq: 1,
      }],
      messages_kept: 0,
    });
    const hits = [], evs = [];
    let asked = 0, exports, err;
    const done = Promise.withResolvers();
    const checkDone = () => {
      if (evs.some(e => e.t === "ChannelRenamed") && evs.some(e => e.t === "ChannelReadUpdated") && evs.some(e => e.t === "InboxSynced")) {
        done.resolve();
      }
    };
    globalThis.fetch = (url, { method = "GET" } = {}) => {
      hits.push(`${method} ${url}`);
      if (url === "/api/v1/channels/im-1" && method === "PATCH") {
        return Promise.resolve(new Response('{"channel_id":"im-1","title":"New Team"}'));
      }
      if (url === "/api/v1/channels/im-1/read" && method === "POST") {
        return Promise.resolve(new Response('{"channel_id":"im-1","read_seq":7}'));
      }
      if (url.startsWith("/api/v1/me/inbox?")) {
        return Promise.resolve(new Response('{"events":[],"next_after_seq":9,"resync_required":false}'));
      }
      if (url === "/api/v1/friends") return Promise.resolve(new Response('{"friends":[]}'));
      if (url === "/api/v1/friends/requests") return Promise.resolve(new Response('{"incoming":[],"outgoing":[]}'));
      return Promise.resolve(new Response('{"code":"not_found"}', { status: 404 }));
    };
    globalThis.WebSocket = class {
      static OPEN = 1;
      readyState = 1;
      constructor() { queueMicrotask(() => this.onopen()); }
      send(text) {
        if (JSON.parse(text).type === "auth") queueMicrotask(() => this.onmessage?.({ data: '{"type":"auth_ok"}' }));
      }
      close() {}
    };
    const wire = makeTransport((kind, arg) => {
      if (kind === "store_get") wire.post({ t: "store_get_ok", value, parts: [], others: [] });
      if (kind === "boot_take_hash") wire.post({ t: "boot_hash", hash: "", phone: false, name: "Computer" });
      if (kind === "second_half") {
        asked++;
        WebAssembly.instantiate(pair, { core: exports })
          .then(() => wire.post({ t: "second_half", ok: true }), done.reject);
      }
      if (kind === "ui") {
        evs.push(JSON.parse(arg));
        checkDone();
      }
    }, () => true, { lang: "en", onError: e => { err = e; done.reject(e); } });
    t.after(() => wire.close());
    exports = (await WebAssembly.instantiate(core, { web: wire.web })).exports;
    wire.bind(exports);
    wire.command({ t: "RenameChannel", a: ["im-1", "New Team"] });
    wire.command({ t: "MarkChannelRead", a: ["im-1", 7] });
    await done.promise;
    assert.ifError(err);
    assert.equal(asked, 1, "signed-in IM loads link_web_pair.wasm once");
    assert(hits.includes("PATCH /api/v1/channels/im-1"));
    assert(hits.includes("POST /api/v1/channels/im-1/read"));
    assert(hits.some(h => h.startsWith("GET /api/v1/me/inbox?after_seq=0&limit=200")));
    assert(evs.some(e => e.t === "ChannelRenamed" && e.a[0] === "im-1" && e.a[1] === "New Team"));
    assert(evs.some(e => e.t === "ChannelReadUpdated" && e.a[0] === "im-1" && e.a[1] === "7"));
    assert(evs.some(e => e.t === "InboxSynced" && e.a[0] === "9" && e.a[1] === false));
  }
});

test("the packaged encoder passes one square of binary cells to the page", async () => {
  const wasm = asset(file("index.html").toString(), "link_web_qr.wasm");
  const input = new TextEncoder().encode("https://monoid.link/pair#" + "0".repeat(43));
  let reads = 0, draws = 0;
  const { instance } = await WebAssembly.instantiate(file(wasm), { web: {
    ml_qr_read(out, length) {
      reads++;
      assert.equal(length, input.length);
      new Uint8Array(instance.exports.memory.buffer, Number(out), length).set(input);
    },
    ml_qr_draw(pointer, size) {
      draws++;
      assert.equal(size, 37);
      const cells = new Uint8Array(instance.exports.memory.buffer, Number(pointer), size * size);
      assert(cells.every(c => c === 0 || c === 1));
      for (const start of [0, size - 7, (size - 7) * size]) {
        assert.equal(cells.slice(start, start + 7).join(""), "1111111");
        assert.equal(cells.slice(start + size, start + size + 7).join(""), "1000001");
      }
    },
  } });
  for (const length of [-1, 0, 1025]) instance.exports.ml_qr_encode(length);
  assert.deepEqual([reads, draws], [0, 0]);
  instance.exports.ml_qr_encode(input.length);
  assert.deepEqual([reads, draws], [1, 1]);
});

test("the code to scan says https://monoid.link/app and nothing else, on whole pixels", async () => {
  const wasm = file(asset(file("index.html").toString(), "link_web_qr.wasm"));
  const input = new TextEncoder().encode("https://monoid.link/app");
  let size, cells;
  const { instance } = await WebAssembly.instantiate(wasm, { web: {
    ml_qr_read(out, length) {
      new Uint8Array(instance.exports.memory.buffer, Number(out), length).set(input);
    },
    ml_qr_draw(pointer, n) {
      size = n;
      cells = Array.from(new Uint8Array(instance.exports.memory.buffer, Number(pointer), n * n));
    },
  } });
  instance.exports.ml_qr_encode(input.length);

  const svg = appCode(wasm);
  const edge = Number(svg.match(/ viewBox="0 0 (\d+) \1" /)[1]);
  assert.equal(edge, size + 8, "four white modules on each side");
  assert(svg.includes(`<path fill="#fff" d="M0 0h${edge}v${edge}H0z"/>`), "white also where the page is dark");
  const drawn = Array(size * size).fill(0);
  for (const [, x, y] of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) drawn[(y - 4) * size + (x - 4)] = 1;
  assert.deepEqual(drawn, cells);
  const page = readFileSync(new URL("../site/download.html", import.meta.url), "utf8");
  assert.equal(page.match(/"\/app-code\.svg" alt="" width="(\d+)" height="\1"/)[1] % edge, 0);
});

test("the site has the way to the app and its page only while there is an app, and signing in for it ends as before", async () => {
  const made = readdirSync(dist, { recursive: true }).map(name => basename(name))
    .filter(name => /^(?:download|app-code)/.test(name) && !name.endsWith(".br"));
  assert.deepEqual(made.sort(), android ? ["app-code.svg", "download", "download.css", "download.js"] : []);
  for (const page of ["index.html", "join.html", "pair.html"]) {
    const html = file(page).toString();
    assert.equal(html.includes(' data-app="/app"'), !!android, page);
    assert(!assets(html).some(url => /\/(?:download|app-code)/.test(url)), page + " loads nothing of the download page");
    assert.deepEqual(assets(html).filter(url => url.endsWith(".webp")), avatarUrls(html), page);
  }
  const ASSETS = {
    async fetch(request) {
      try {
        return new Response(file(new URL(request.url).pathname));
      } catch {
        return new Response(null, { status: 404 });
      }
    },
  };
  for (const [path, missing] of [["/app", 302], ["/app/", 302], ["/app/android.json", 404], ["/app/signed-in", 200]]) {
    const reply = await worker.fetch(new Request("https://monoid.link" + path), { ASSETS });
    assert.equal(reply.status, android ? 200 : missing, path);
    if (reply.status === 302) assert.equal(reply.headers.get("location"), "https://monoid.link/");
  }
});

// Collect the independent checks in file order. Run two at a time after the
// transport test restores the process globals and the large text suite finishes.
const pageTests = [];
function pageTest(...args) {
  pageTests.push(args);
}

pageTest("retrying a damaged QR encoder loads a new copy for the current code", { timeout: 30000 }, async t => {
  const html = file("pair.html").toString();
  const encoder = asset(html, "link_web_qr.wasm");
  const files = new Set(["/pair.html", ...assets(html)]);
  let attempts = 0;
  const { open, read } = await browser(t, (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url === "/store.mjs") {
      return res.writeHead(200, { "Content-Type": "text/javascript" })
        .end(readFileSync(new URL("../web/store_core.mjs", import.meta.url)));
    }
    if (req.url === encoder && ++attempts <= 2) {
      // The second response compiles, but has no encoder.
      const bad = attempts === 1 ? "bad copy" : Buffer.from("0061736d01000000", "hex");
      return res.writeHead(200, {
        "Content-Type": "application/wasm", "Cache-Control": "public, max-age=31536000, immutable",
      }).end(bad);
    }
    if (req.url !== "/pair" && !files.has(req.url)) return res.writeHead(503).end();
    return serveRelease(req, res, files);
  });
  await seedSignedIn(open, read);
  await open(1280, "/pair");
  const shown = () => read(`new Promise(resolve => {
    const check = () => {
      const el = document.querySelector(".pair-code button, .pair-code canvas");
      if (el) resolve(el.tagName);
      else requestAnimationFrame(check);
    };
    check();
  })`);
  for (const n of [1, 2]) {
    assert.equal(await shown(), "BUTTON");
    assert.equal(attempts, n);
    await read("document.querySelector('.pair-code button').click()");
  }
  assert.equal(await shown(), "CANVAS");
  assert.equal(attempts, 3);
});

// Link rules for the HTML files served by the assets binding.
const hints = new Map([...file("_headers").toString().matchAll(/^(\/\S*)\n  Link: (.+)$/gm)]
  .map(([, path, links]) => [path, links]));

pageTest("the first response preloads just the synchronous script", () => {
  const html = file("index.html").toString();
  const script = asset(html, "wipe-hash.js");
  for (const route of ["/", "/join", "/pair", "/index.html.br", "/join.html.br", "/pair.html.br"]) {
    assert.equal(hints.get(route), `<${script}>; rel=preload; as=script`);
  }
});

// Serve scripts, styles and cores only as precompressed files. The Worker
// negotiates the encoding and applies the published page's headers.
async function serveRelease({ url, headers }, res, files) {
  const ASSETS = {
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path.endsWith(".br") && files.has(path.slice(0, -3))) {
        return new Response(file(path), { headers: hints.has(path) ? { Link: hints.get(path) } : {} });
      }
      if ((path.startsWith("/app/") || path.endsWith(".webp")) && files.has(path)) return new Response(file(path));
      return new Response(null, { status: 404 });
    },
  };
  const req = new Request("http://127.0.0.1" + url, { headers });
  const reply = await worker.fetch(req, { ASSETS });
  const out = Object.fromEntries(reply.headers);
  // Apply an additional restriction to keep the test on loopback.
  out["content-security-policy"] = [out["content-security-policy"], "connect-src 'self'"];
  res.writeHead(reply.status, out);
  res.end(Buffer.from(await reply.arrayBuffer()));
}

pageTest("where a phone did not open the app after signing in, the page hands it the whole address, once by itself and at each press", { timeout: 30000 }, async t => {
  const files = new Set(["/app/signed-in", ...assets(file("app/signed-in").toString())]);
  assert.equal(files.size, 4, "the page, its script, its style and its icon");
  const { cdp, open, read, tap } = await browser(t, (req, res) => serveRelease(req, res, files));
  const cases = [
    ...locales.map(lang => [lang, "?code=c0de-_1&state=5tate%3D", "signedIn"]), ["zh", "?error=access_denied&state=5tate", "notSignedIn"],
  ];
  await cdp("Page.addScriptToEvaluateOnNewDocument", {
    source: "window.went = []; navigation.onnavigate = e => { if (e.destination.url.startsWith('intent:')) { went.push(e.destination.url); e.preventDefault(); } };",
  });
  for (const [lang, search, says] of cases) {
    const words = shellWords[lang];
    await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: lang });
    await open(320, "/app/signed-in" + search);
    assert.deepEqual(await read("[document.documentElement.lang, document.querySelector('#boot h2').innerText, document.querySelector('#boot button').innerText]"),
      [words.htmlLang, words[says], words.openApp]);
    const app = "intent://monoid.link/app/signed-in" + search + "#Intent;scheme=https;package=surf.afk.monoidlink;end";
    assert.deepEqual(await read("window.went"), [app]);
    await tap("#boot button");
    assert.deepEqual(await read("window.went"), [app, app]);
    // A narrow screen, or letters twice as large: a line ends inside a word only where the word is longer than the line.
    await open(160, "/app/signed-in" + search);
    assert.deepEqual(await read(`["h2", "button"].flatMap(name => {
      const at = document.querySelector("#boot " + name), text = at.firstChild, range = document.createRange();
      const room = at.clientWidth - 2 * parseFloat(getComputedStyle(at).paddingLeft);
      return [...text.data.matchAll(/[^ \\u200b]+/g)].filter(word => {
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const parts = [...range.getClientRects()];
        return new Set(parts.map(part => part.top)).size > 1 && parts.reduce((sum, part) => sum + part.width, 0) < room;
      }).map(word => word[0]);
    })`), [], lang + " breaks inside a word");
  }
  await cdp("Page.reload");
  await read("new Promise(done => document.readyState === 'complete' ? done(0) : addEventListener('load', () => done(0)))");
  assert.deepEqual(await read("[window.went, document.querySelector('#boot').hidden]"), [[], false], "an old tab that is shown again opens nothing by itself");
});

pageTest("the built download page gives each device its part, from its own files alone", { timeout: 30000, skip: !android }, async t => {
  const html = file("app/download").toString();
  const files = new Set(["/app/download", ...assets(html)]);
  assert.equal(files.size, 6, "the page, its script, its two styles, its icon and the code");
  for (const url of assets(html)) asset(html, basename(url));
  const wasm = file(asset(file("index.html").toString(), "link_web_qr.wasm"));
  assert.equal(file(asset(html, "app-code.svg")).toString(), appCode(wasm));
  const { cdp, open, read } = await browser(t, (req, res) => serveRelease(req, res, files));
  const words = downloadWords("en");
  const app = [[words.download, `/app/monoid-link-${android.version}.apk`]];
  for (const [kind, userAgent, platform, touch, links] of [
    ["android", "Mozilla/5.0 (Linux; Android 16; K) Chrome/146.0.0.0 Mobile Safari/537.36", "Linux armv81", true, app],
    ["ios", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) Mobile/15E148 Safari/604.1", "iPhone", true, []],
    ["computer", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/146.0.0.0 Safari/537.36", "Win32", false, []],
  ]) {
    await cdp("Network.setUserAgentOverride", { userAgent, platform, acceptLanguage: "en" });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
    await open(390, "/app?from=lin");
    assert.deepEqual(await read(`[...document.querySelectorAll("#download section")].map(part => [part.id, part.checkVisibility()])`), [[kind, true]]);
    assert.deepEqual(await read(`[...document.querySelectorAll("#download a")].map(link => [link.innerText, link.getAttribute("href")])`),
      [...links, [words.web, "/"]], kind);
    const loaded = await read('performance.getEntriesByType("resource").map(({ name }) => new URL(name).pathname)');
    assert.deepEqual(loaded.filter(url => !files.has(url)), [], kind);
    assert.equal(loaded.some(url => url.endsWith("/app-code.svg")), kind === "computer", kind);
  }
  assert(await read('document.querySelector("#computer img").naturalWidth > 0'));
});

async function watchSite(cdp) {
  // Even an appearance shorter than a frame will leave a change to hidden.
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.uncovered = [];
    new MutationObserver(records => {
      for (const r of records) {
        if (["hero", "site", "site-bar"].includes(r.target.id) && (r.oldValue === null || !r.target.hidden))
          uncovered.push(r.target.id);
      }
    }).observe(document, { subtree: true, attributeOldValue: true, attributeFilter: ["hidden"] });
    // The hidden header can still reserve space. Also check what
    // a stylesheet could reveal without changing a hidden attribute.
    requestAnimationFrame(function check() {
      for (const id of ["site-bar", "hero", "site"]) {
        if (document.getElementById(id)?.checkVisibility({ visibilityProperty: true })) {
          uncovered.push(id);
          return;
        }
      }
      requestAnimationFrame(check);
    });
  ` });
}

async function chatReady(read, frame) {
  await read(`new Promise(resolve => {
    const observer = new PerformanceObserver(() => {
      if (performance.getEntriesByName("chat-ready").length) {
        observer.disconnect();
        resolve(true);
      }
    });
    observer.observe({ type: "mark", buffered: true });
  })`);
  await frame();
}

// Hold both downloads independently. Loading the editor, opening its store
// and making a chat usable are three different moments on a slow phone.
async function holdHome(t, home) {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const script = Promise.withResolvers(), core = Promise.withResolvers();
  const page = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url === "/" && home) return home(res);
    if (req.url === "/store.mjs") {
      return res.writeHead(200, { "Content-Type": "text/javascript" })
        .end(readFileSync(new URL("../web/store_core.mjs", import.meta.url)));
    }
    if (req.url.startsWith("/api/")) return res.writeHead(503).end();
    if (/\/boot-.*\.mjs$/.test(req.url)) await script.promise;
    if (req.url.endsWith("/link_web_app.wasm")) await core.promise;
    return serveRelease(req, res, files);
  });
  t.after(() => { script.resolve(); core.resolve(); });
  async function mount() {
    script.resolve();
    await page.read(`new Promise(resolve => {
      function check() {
        if (performance.getEntriesByName("composer-mounted").length) resolve();
        else requestAnimationFrame(check);
      }
      check();
    })`);
    await page.frame();
  }
  async function ready() {
    core.resolve();
    await chatReady(page.read, page.frame);
  }
  return { ...page, mount, ready };
}

pageTest("home loads only the chosen avatar until the picker opens", async t => {
  const html = file("index.html").toString();
  const files = new Set(["/index.html", ...assets(html)]);
  const avatars = avatarUrls(html);
  for (const [i, url] of avatars.entries()) {
    assert(file(url).equals(readFileSync(new URL("../site/avatars/" + i + ".webp", import.meta.url))), url);
  }
  const requests = [];
  const { open, cdp, read, frame, tap } = await browser(t, (req, res) => {
    if (req.url.endsWith(".webp")) requests.push(req.url);
    return serveRelease(req, res, files);
  });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: 'localStorage.setItem("monoid.link.avatar.v1", "11")' });
  await open(390, "/");
  await chatReady(read, frame);
  await read('document.querySelector("#site-profile img.face").decode()');
  assert.deepEqual(requests, [avatars[11]]);
  await tap("#site-profile");
  const images = await read(`Promise.all([...document.querySelectorAll(".avatar-grid img.face")].map(async img => {
    await img.decode();
    return [new URL(img.currentSrc).pathname, img.naturalWidth, img.naturalHeight];
  }))`);
  assert.deepEqual(images, avatars.map(url => [url, 128, 128]));
  assert.deepEqual(requests.sort(), avatars.sort());
});

pageTest("large home actions stay in place when the response pauses after the editor", async t => {
  const html = file("index.html").toString();
  const cut = html.indexOf("</textarea>") + "</textarea>".length;
  assert(cut > html.indexOf('id="ime"') && cut < html.indexOf('id="send"'));
  const rest = Promise.withResolvers();
  const { cdp, open, navigation, read, frame, tap, mount, ready } = await holdHome(t, async res => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.write(html.slice(0, cut));
    await rest.promise;
    res.end(html.slice(cut));
  });
  await open(320, "/blank");
  await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: "zh-CN" });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, mobile: true, deviceScaleFactor: 3 });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = async () => []" });
  try {
    const moved = navigation("Page.frameNavigated");
    await cdp("Page.navigate", { url: await read("location.origin + '/'") });
    await moved;
    await waitFor(read, "#app.front #ime");
    await frame('document.documentElement.style.fontSize = "20.8px"');
    assert.deepEqual(await read('[document.readyState, !!document.getElementById("send")]'), ["loading", false]);
    const rect = 'document.getElementById("ime").getBoundingClientRect().toJSON()';
    const first = await read(rect);
    await tap("#ime", async () => {
      const loaded = navigation("Page.loadEventFired");
      rest.resolve();
      await loaded;
      await frame();
      const controls = '[...document.querySelectorAll("#ime, #home-ai, #home-invite, #send")]';
      const boxes = controls + ".map(n => n.getBoundingClientRect().toJSON())";
      const before = await read(boxes);
      const words = chatWords("zh");
      assert.deepEqual(await read(controls + ".map(n => n.id)"), ["ime", "home-ai", "home-invite", "send"]);
      assert.deepEqual(await read(controls + ".slice(1, 3).map(n => n.textContent)"), [words.bring, words.inviteShort]);
      assert.deepEqual(before[0], first);
      await mount();
      assert.deepEqual(await read(boxes), before);
      await ready();
      assert.deepEqual(await read(boxes), before);
    });
    assert.equal(await read("document.activeElement.id"), "ime");
  } finally { rest.resolve(); }
});

for (const lang of locales) for (const width of [320, 390, 1280]) {
  pageTest("home avatar stays under a finger as login arrives " + lang + " " + width, async t => {
    const { cdp, open, read, tap, frame, mount, ready } = await holdHome(t);
    const touch = width < 768;
    if (touch) await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: shellWords[lang].htmlLang });
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = async () => []" });
    await open(width, "/", 3);
    await mount();
    const words = chatWords(lang);
    assert.equal(await read('document.getElementById("site-pair").hidden'), true);
    assert.equal(await read('document.getElementById("site-pair").textContent'), touch ? words.fromComputer : words.fromPhone);
    const box = () => read('document.getElementById("site-profile").getBoundingClientRect().toJSON()');
    const before = await box();
    let during;
    await tap("#site-profile", async () => {
      await ready();
      await frame();
      assert.equal(await read('document.getElementById("sign-in").textContent'), words.login);
      during = await box();
    }, undefined, touch);
    await frame();
    const choices = await read('document.querySelectorAll("#chat-dialog[open] .avatar-grid button").length');
    assert.deepEqual({ during, choices }, { during: before, choices: 12 });
  });
}

for (const lang of locales) {
  pageTest("the very first frame speaks " + lang + " and the editor stays under a finger as the chat loads", async t => {
    const { cdp, open, read, tap, mount, ready } = await holdHome(t);
    const copy = siteWords(lang), chatCopy = chatWords(lang), language = shellWords[lang].htmlLang;
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: language });
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
      // An immediate, definite answer even on a busy test machine.
      indexedDB.databases = async () => [{ name: "unrelated", version: 1 }];
      window.first = [];
      const observer = new MutationObserver(() => {
        const heading = document.querySelector("#hero h1");
        if (!heading) return;
        observer.disconnect();
        heading.setAttribute("elementtiming", "headline");
      });
      observer.observe(document, { subtree: true, childList: true });
      new PerformanceObserver(list => {
        for (const e of list.getEntries()) if (e.identifier === "headline") first.push(e.renderTime);
      }).observe({ type: "element", buffered: true });
    ` });
    await open(lang === "ja" ? 320 : 390, "/", 3);
    const words = `[document.documentElement.lang, ...[...document.querySelectorAll("#hero h1, #hero p")]
      .map(e => e.checkVisibility() && e.textContent),
      document.getElementById("site-privacy").textContent,
      document.getElementById("source").textContent]`;
    assert.deepEqual(await read(words), [language, copy.title, copy.lead, chatCopy.privacy, copy.source]);
    assert.equal(await read('document.getElementById("site").inert'), true);
    assert.equal(await read('performance.getEntriesByName("composer-mounted").length'), 0);
    const positions = `[...document.querySelectorAll("#site-app, #home-invite, #home-ai, #ime, #send")]
      .map(n => [n.id, n.getBoundingClientRect().toJSON()])`;
    const initial = await read(positions);
    assert.equal(await read('document.getElementById("site-app").checkVisibility()'), !!android);
    await tap("#ime", async () => {
      await mount();
      assert.deepEqual(await read(positions), initial);
      assert.equal(await read('document.getElementById("site").inert'), false);
      await ready();
      assert.deepEqual(await read(positions), initial);
      assert.deepEqual(await read(words), [language, copy.title, copy.lead, chatCopy.privacy, copy.source]);
      assert.deepEqual(await read("first"), [await read('performance.getEntriesByName("first-contentful-paint")[0].startTime')]);
    }, undefined, true);
    assert.equal(await read("document.activeElement.id"), "ime");
  });
}

pageTest("an invitation pasted after first paint takes the whole screen when the script arrives", async t => {
  const { cdp, open, read, mount } = await holdHome(t);
  const { s } = JSON.parse(readFileSync(new URL("../../../vectors/protocol_vectors.json", import.meta.url))).join_link;
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = async () => []" });
  await open(390, "/");
  await read(`new Promise(resolve => {
    function check() {
      if (!document.getElementById("hero").hidden) resolve();
      else requestAnimationFrame(check);
    }
    check();
  })`);
  assert.equal(await read('document.getElementById("site-bar").hidden'), false);
  await read("location.hash = " + JSON.stringify(s));
  await mount();
  assert.deepEqual(await read(`[location.hash, document.getElementById("app").inert,
    ...["site-bar", "hero", "site"].map(id => document.getElementById(id).hidden)]`), ["", true, true, true, true]);
});

pageTest("the first screen fits its editor as soon as the CSS arrives, before the rest of the HTML", async t => {
  const html = file("index.html").toString();
  const files = new Set(assets(html));
  const split = html.indexOf('<footer id="site"');
  assert(split > html.indexOf('</main>'));
  const sheet = Promise.withResolvers(), rest = Promise.withResolvers();
  const { open, read, cdp, tap, frame, navigation } = await browser(t, async (req, res) => {
    if (req.url.endsWith("/boot.css")) await sheet.promise;
    if (files.has(req.url)) return serveRelease(req, res, files);
    if (req.url === "/blank") return res.writeHead(200).end("<!doctype html>");
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.write(html.slice(0, split));
    await rest.promise;
    res.end(html.slice(split));
  });
  await open(1280, "/blank");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = async () => []" });
  try {
    const moved = navigation("Page.frameNavigated");
    await cdp("Page.navigate", { url: await read("location.origin + '/'") });
    await moved;
    // Let the language and empty-store answer precede the sheet.
    await read(`new Promise(resolve => {
      const observer = new MutationObserver(check);
      observer.observe(document, { subtree: true, childList: true, attributes: true });
      function check() {
        if (!document.querySelector("#app.front")) return;
        observer.disconnect();
        resolve();
      }
      check();
    })`);
    assert.equal(await read("document.styleSheets.length"), 0);
    sheet.resolve();
    await read(`new Promise(resolve => {
      const link = document.querySelector("link[rel=stylesheet]");
      if (link.sheet) resolve();
      else link.addEventListener("load", () => resolve(), { once: true });
    })`);
    await frame();
    assert(await read(`(() => {
      const editor = document.getElementById("ime").getBoundingClientRect();
      const card = document.getElementById("compose").getBoundingClientRect();
      return editor.top >= card.top && editor.bottom < card.bottom && card.width === 640 &&
        Math.abs(card.left + card.right - innerWidth) <= 1;
    })()`));
    assert.deepEqual(await read('[document.readyState, document.querySelector("#hero h1").checkVisibility()]'),
      ["loading", true]);
    await tap("#mark");
  } finally { sheet.resolve(); rest.resolve(); }
  await chatReady(read, frame);
  assert.equal(await read("document.activeElement.id"), "ime");
});

pageTest("desktop keeps the editor and its actions still through startup", async t => {
  const { cdp, open, read, tap, mount, ready } = await holdHome(t);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = async () => []" });
  await open(1280, "/", 2);
  const controls = `[...document.querySelectorAll("#mark, #site-app, #ime, #home-invite, #home-ai, #send")]
    .map(n => [n.id, n.getBoundingClientRect().toJSON()])`;
  const start = await read(controls);
  assert.equal(start[0][1].left, 28);
  await tap("#mark", async () => {
    await mount();
    assert.deepEqual(await read(controls), start);
    await ready();
    assert.deepEqual(await read(controls), start);
  });
  assert.equal(await read("document.activeElement.id"), "ime");
});

describe("Large text on the first screen", { concurrency: 3 }, () => {
  for (const [width, height, size, lang] of [
    [390, 844, 32, "ja"], [768, 820, 32, "ja"], ...locales.map(lang => [320, 568, 20.8, lang]),
    [360, 360, 20.8, "ko"], [390, 400, 20.8, "ja"], [568, 320, 20.8, "en"],
    [844, 390, 20.8, "en"], [1366, 600, 20.8, "zh"], [768, 416, 32, "zh"],
  ]) {
    test(`large text keeps the editor and its actions in place at ${width}x${height} in ${lang}`,
      t => check(t, width, height, size, lang));
  }

  async function check(t, width, height, size, lang) {
    const { cdp, read, frame, mount, ready, navigation, open, type, tap } = await holdHome(t);
    await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: shellWords[lang].htmlLang });
    await open(width, "/blank");
    const mobile = width < 768;
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: mobile ? 3 : 2 });
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
      indexedDB.databases = async () => [];
      window.pageErrors = [];
      addEventListener("error", event => pageErrors.push(event.message));
      new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        document.documentElement.style.fontSize = "${size}px";
        observer.disconnect();
      }).observe(document, { childList: true });
    ` });
    const loaded = navigation("Page.loadEventFired");
    await cdp("Page.navigate", { url: await read("location.origin + '/'") });
    await loaded;
    await frame();
    const actions = '[...document.querySelectorAll("#home-invite, #home-ai, #ime, #send")]';
    const boxes = actions + ".map(e => e.getBoundingClientRect().toJSON())";
    const before = await read(boxes);
    assert.equal(before.length, 4);
    assert.equal(await read('getComputedStyle(document.documentElement).fontSize'), size + "px");
    assert.equal(await read('document.querySelector("#hero h1").textContent'), siteWords(lang).title);
    assert(before.every(r => r.top >= 0 && r.bottom <= height), JSON.stringify(before));
    assert(await read(`document.getElementById("home-invite").getBoundingClientRect().right <=
      document.getElementById("send").getBoundingClientRect().left - 4`));
    // Keep the title in view. The editor may have the keyboard without
    // dragging the whole page down to the end of the card.
    const top = 'document.querySelector("#hero h1").getBoundingClientRect().top';
    const y = await read(top);
    assert(y >= 0 && y < height, "the heading is in the first screen at " + y);
    // Keep the mouse down while the editor and its controls come to life.
    await tap("#ime", async () => {
      await mount();
      assert.deepEqual(await read(boxes), before);
      assert.equal(await read(top), y);
      await ready();
      assert.deepEqual(await read(boxes), before);
      assert.equal(await read(top), y);
    });
    assert.equal(await read("document.activeElement.id"), "ime");
    await type("A");
    await frame();
    await checkDraft();
    assert.deepEqual(await read(boxes), before);
    const hits = `${actions}.filter(e => {
      const { x, y, width, height } = e.getBoundingClientRect();
      return !e.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }).map(e => e.id)`;
    assert.deepEqual(await read(hits), []);
    if (size < 32) {
      await frame('document.documentElement.style.fontSize = "200%"');
      await scrollToInvite(height);
      if (width === 390) {
        // A second line in either the Japanese hint or Invite can push
        // the first action off the top of a split window.
        for (const [w, h] of [[368, 410], [375, 375]]) {
          await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, mobile, deviceScaleFactor: 3 });
          await frame();
          await scrollToInvite(h);
        }
      }
      if (width === 320) {
        // Keep the draft through a change to landscape.
        for (const [w, h] of [[390, 400], [568, 320]]) {
          await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, mobile, deviceScaleFactor: 3 });
          await frame();
          await checkDraft();
        }
      }
    }

    async function checkDraft() {
      assert.deepEqual(await read("pageErrors"), []);
      assert.equal(await read('document.getElementById("ime").value'), "A");
      assert(await read(`(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const card = box("#compose");
        return ["#ime", "#home-ai", "#home-invite", "#send"].every(id => {
          const child = box(id);
          return child.left >= card.left && child.right <= card.right && child.top >= card.top && child.bottom <= card.bottom;
        });
      })()`));
    }

    async function scrollToInvite(limit) {
      // Invite is the last action in the card on a short screen.
      await read('document.getElementById("home-invite").scrollIntoView({ block: "end", behavior: "instant" })');
      const bar = await read('document.getElementById("site-bar").getBoundingClientRect().bottom');
      const visible = await read(boxes);
      assert(visible.every(r => r.top >= Math.max(0, bar) - .5 && r.bottom <= limit + .5), JSON.stringify(visible));
      assert.deepEqual(await read(hits), []);
    }
  }
});

pageTest("a phone click without a pointer type goes straight to the full editor before mount", async t => {
  const { cdp, open, read, type, mount, ready } = await holdHome(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = async () => []" });
  await open(390, "/", 3);
  assert(await read('document.getElementById("app").classList.contains("front")'));
  await read(`const editor = document.getElementById("ime");
    editor.focus();
    editor.dispatchEvent(new MouseEvent("click", { bubbles: true }))`);
  const whole = 'document.getElementById("hero").hidden && document.activeElement.id === "ime"';
  assert(await read(whole));
  await type("K");
  await mount();
  assert(await read(whole));
  await ready();
  assert(await read(whole));
  assert.equal(await read("document.activeElement.value"), "K");
});

pageTest("Enter before the chat script arrives sends the edited draft once when ready", async t => {
  const { open, read, type, key, mount, ready } = await holdHome(t);
  await open(1280);
  await read('window.editor = document.getElementById("ime"); editor.focus()');
  await type("First");
  await key("Enter", 13, 8);
  await type("line");
  assert.equal(await read("editor.value"), "First\nline");
  await key("Enter", 13);
  assert.equal(await read("editor.value"), "First\nline");
  await type(" two");
  await key("Enter", 13);
  await mount();
  assert.equal(await read("editor.value"), "First\nline two");
  await type("!");
  await ready();
  assert.equal(await read("editor.value"), "");
  assert.deepEqual(await read('[...document.querySelectorAll("#messages .msg-words")].map(e => e.innerText)'),
    ["First\nline two!"]);
});

pageTest("a phone can send with a paragraph break before the chat script arrives", async t => {
  const { cdp, open, read, tap, type, mount, ready } = await holdHome(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await open(390, "/", 3);
  await tap("#ime", undefined, undefined, true);
  await type("First");
  await read(`
    window.editor = document.activeElement;
    window.insert = inputType => editor.dispatchEvent(new InputEvent("beforeinput",
      { bubbles: true, cancelable: true, inputType }));
  `);
  assert(await read('insert("insertLineBreak")'));
  await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Unidentified", windowsVirtualKeyCode: 229 });
  assert(!await read('insert("insertParagraph")'));
  await type("!");
  await mount();
  assert.equal(await read("editor.value"), "First!");
  await ready();
  assert.equal(await read("editor.value"), "");
  assert.equal(await read('document.querySelector("#messages .msg-words").innerText'), "First!");
});

pageTest("Shift+Enter and confirming a word before mount leave the draft alone", async t => {
  const { cdp, open, read, type, key, mount, ready } = await holdHome(t);
  await open(1280);
  await read('window.editor = document.getElementById("ime"); editor.focus()');
  await key("Enter", 13);
  assert.equal(await read("editor.value"), "");
  await type("First");
  await key("Enter", 13, 8);
  await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
  await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", code: "Enter", key: "Enter", windowsVirtualKeyCode: 13 });
  await read(`editor.dispatchEvent(new InputEvent("beforeinput",
    { bubbles: true, cancelable: true, inputType: "insertParagraph" }))`);
  await type("你");
  await mount();
  await ready();
  assert.equal(await read("editor.value"), "First\n你");
  assert.equal(await read('document.querySelector("#messages .msg-words")'), null);
});

pageTest("pre-edit text begun before the script stays under the input method through the first chat", async t => {
  const { cdp, open, read, tap, type, mount, ready } = await holdHome(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await open(390, "/", 3);
  await tap("#ime", undefined, undefined, true);
  await read(`window.field = document.activeElement;
    window.events = [];
    for (const type of ["compositionstart", "compositionend"]) field.addEventListener(type, () => events.push(type))`);
  const edit = text => cdp("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  const state = `[field === document.getElementById("ime"), field === document.activeElement, field.value,
    field.selectionStart, field.selectionEnd, document.getElementById("send").disabled, events]`;
  await edit("ni");
  const writing = [true, true, "ni", 2, 2, true, ["compositionstart"]];
  assert.deepEqual(await read(state), writing);
  await mount();
  assert.deepEqual(await read(state), writing);
  await ready();
  await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", code: "Enter", key: "Enter", windowsVirtualKeyCode: 13 });
  assert.deepEqual(await read(state), writing);
  await edit("nihao");
  await type("你好");
  assert.deepEqual(await read(state), [true, true, "你好", 2, 2, false, ["compositionstart", "compositionend"]]);
});

for (const [mode, list] of [
  ["missing", "undefined"], ["throws", "() => { throw Error() }"], ["rejected", "async () => { throw Error() }"],
  ["unknown", "async () => [{}]"], ["pending", "() => new Promise(() => {})"],
]) {
  pageTest("restore decides whether to show the site when listing chat databases fails (" + mode + ")", async t => {
    const { cdp, open, read, mount, ready } = await holdHome(t);
    await watchSite(cdp);
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = " + list });
    await open(390);
    assert.deepEqual(await read("uncovered"), []);
    await mount();
    assert.equal(await read('getComputedStyle(document.getElementById("app")).opacity'), "1");
    await ready();
    assert(await read('document.querySelector("#hero h1").checkVisibility()'));
  });
}

async function expireEmptyList(read, frame) {
  await read(`new Promise(resolve => {
    const check = () => (document.getElementById("ime") && window.expireEmpty)
      ? resolve() : setTimeout(check, 2);
    check();
  })`);
  await read("window.expireEmpty()");
  await read(`new Promise(resolve => {
    const check = () => !document.documentElement.classList.contains("checking")
      ? resolve() : setTimeout(check, 2);
    check();
  })`);
  await frame();
}

async function saveStoredChat(read) {
  return read(`(async () => {
    const store = await import("/store.mjs");
    const db = await store.openStoreDb(indexedDB);
    await store.claimOwner(db, "sample");
    const text = JSON.stringify({ v: 3, user_id: "reader", session_token: "offline",
      session_expires_at_ms: Date.now() + 86400000, channels: [{ channel_id: "a", peer_user_id: "peer",
        peer_name: "Maya", peer_account_type: "guest" }], messages_kept: 0 });
    const saved = await store.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[0, { text, count: 0, parts: [] }]]);
    db.close();
    if (!saved.ok || localStorage.length) throw Error("expected a stored chat and no marker");
    return indexedDB.databases();
  })()`);
}

pageTest("a late empty database list reveals the headline before mount", async t => {
  const { cdp, open, read, frame, mount, ready } = await holdHome(t);
  await watchSite(cdp);
  await controlEmptyTimeout(cdp);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    let resolveList;
    indexedDB.databases = () => new Promise(resolve => { resolveList = resolve; });
    window.releaseList = list => resolveList?.(list);
  ` });
  try {
    await open(390);
    await expireEmptyList(read, frame);
    assert.deepEqual(await read(`[document.documentElement.classList.contains("checking"),
      document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true }),
      uncovered, document.activeElement.id]`), [false, false, [], "ime"]);
    const rect = 'document.getElementById("ime").getBoundingClientRect().toJSON()';
    const before = await read(rect);
    await read("window.releaseList([])");
    await frame();
    assert.deepEqual(await read(`[performance.getEntriesByName("composer-mounted").length,
      document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true }),
      document.getElementById("site-bar").checkVisibility({ visibilityProperty: true })]`), [0, true, true]);
    assert.deepEqual(await read(rect), before);
    await mount();
    assert.deepEqual(await read(`[document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true }),
      document.getElementById("site-bar").checkVisibility({ visibilityProperty: true })]`), [true, true]);
    assert.deepEqual(await read(rect), before);
    await ready();
    assert.deepEqual(await read(`[document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true }),
      document.getElementById("site-bar").checkVisibility({ visibilityProperty: true })]`), [true, true]);
    assert.deepEqual(await read(rect), before);
  } finally {
    await read("window.releaseList?.([])").catch(() => {});
  }
});

pageTest("a late empty database list preserves typing, scroll position, selection and focus at large text", async t => {
  const { cdp, open, read, frame, type, mount, ready, navigation } = await holdHome(t);
  await open(320, "/blank");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, mobile: true, deviceScaleFactor: 3 });
  await controlEmptyTimeout(cdp);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.focusCalls = 0;
    const origFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function(...args) {
      window.focusCalls++;
      return origFocus.apply(this, args);
    };
    let resolveList;
    indexedDB.databases = () => new Promise(resolve => { resolveList = resolve; });
    window.releaseList = list => resolveList?.(list);
    new MutationObserver((_, observer) => {
      if (!document.documentElement) return;
      document.documentElement.style.fontSize = "32px";
      observer.disconnect();
    }).observe(document, { childList: true });
  ` });
  try {
    const loaded = navigation("Page.loadEventFired");
    await cdp("Page.navigate", { url: await read("location.origin + '/'") });
    await loaded;
    await frame();
    await expireEmptyList(read, frame);
    assert.equal(await read('document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true })'), false);
    assert.equal(await read("document.activeElement.id"), "ime");
    await type("hello");
    await read('document.getElementById("ime").setSelectionRange(1, 4, "backward")');
    await frame();
    const snap = `(() => {
      const ime = document.getElementById("ime");
      return {
        rect: ime.getBoundingClientRect().toJSON(),
        scrollTop: document.body.scrollTop,
        active: document.activeElement?.id,
        value: ime.value,
        start: ime.selectionStart,
        end: ime.selectionEnd,
        direction: ime.selectionDirection,
        focusCalls: window.focusCalls,
      };
    })()`;
    const before = await read(snap);
    assert(before.scrollTop > 0, "expected scrolled editor, got " + before.scrollTop);
    assert.deepEqual([before.active, before.value, before.start, before.end, before.direction],
      ["ime", "hello", 1, 4, "backward"]);
    await read("window.releaseList([])");
    await frame();
    assert.equal(await read('document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true })'), true);
    assert.deepEqual(await read(snap), before);
    await mount();
    assert.equal(await read('document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true })'), true);
    assert.deepEqual(await read(snap), before);
    await ready();
    assert.equal(await read('document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true })'), true);
    assert.deepEqual(await read(snap), before);
  } finally {
    await read("window.releaseList?.([])").catch(() => {});
  }
});

pageTest("a late empty database list does not reopen the site after touching a phone composer", async t => {
  const { cdp, open, read, frame, tap, type, mount, ready } = await holdHome(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await watchSite(cdp);
  await controlEmptyTimeout(cdp);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    let resolveList;
    indexedDB.databases = () => new Promise(resolve => { resolveList = resolve; });
    window.releaseList = list => resolveList?.(list);
  ` });
  try {
    await open(390, "/", 3);
    await expireEmptyList(read, frame);
    await tap("#ime", undefined, undefined, true);
    assert.deepEqual(await read(`(() => {
      const app = document.getElementById("app"), ime = document.getElementById("ime");
      return [app.classList.contains("reserve"), app.classList.contains("front"),
        ime.hasAttribute("data-touched"), document.getElementById("hero").hidden,
        document.getElementById("site-bar").hidden];
    })()`), [false, false, true, true, true]);
    await type("hello");
    await frame();
    const snap = `(() => {
      const ime = document.getElementById("ime");
      return {
        rect: ime.getBoundingClientRect().toJSON(),
        active: document.activeElement?.id,
        value: ime.value,
      };
    })()`;
    const before = await read(snap);
    await read("window.releaseList([])");
    await frame();
    assert.deepEqual(await read("uncovered"), []);
    assert.equal(await read('document.getElementById("hero").hidden'), true);
    assert.deepEqual(await read(snap), before);
    await mount();
    await ready();
    assert.deepEqual(await read("uncovered"), []);
    assert.deepEqual(await read(snap), before);
  } finally {
    await read("window.releaseList?.([])").catch(() => {});
  }
});

for (const [label, afterMount] of [
  ["before mount with existing store", false],
  ["after mount with late empty list", true],
]) {
  pageTest("a late database list never flashes the site for an existing chat (" + label + ")", async t => {
    const { cdp, open, read, frame, mount, ready } = await holdHome(t);
    await open(390, "/blank");
    const list = await saveStoredChat(read);
    assert.equal(list.length, 1);
    const reply = afterMount ? "[]" : JSON.stringify(list);
    await watchSite(cdp);
    await controlEmptyTimeout(cdp);
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
      if (location.pathname === "/") {
        let resolveList;
        indexedDB.databases = () => new Promise(resolve => { resolveList = resolve; });
        window.releaseList = list => resolveList?.(list);
      }
    ` });
    try {
      await open(390);
      await expireEmptyList(read, frame);
      assert.deepEqual(await read("uncovered"), []);
      if (afterMount) {
        await mount();
        assert.deepEqual(await read("uncovered"), []);
        await read("window.releaseList(" + reply + ")");
        await frame();
        assert.deepEqual(await read("uncovered"), []);
      } else {
        await read("window.releaseList(" + reply + ")");
        await frame();
        assert.deepEqual(await read("uncovered"), []);
        await mount();
        assert.deepEqual(await read("uncovered"), []);
      }
      await ready();
      assert.deepEqual(await read("uncovered"), []);
    } finally {
      await read("window.releaseList?.(" + reply + ")").catch(() => {});
    }
  });
}

for (const [mode, list] of [["missing", "undefined"], ["pending", "() => new Promise(() => {})"]]) {
  pageTest("large text leaves the editor in view while waiting for storage (" + mode + ")", async t => {
    const { cdp, open, read, frame, mount, ready } = await holdHome(t);
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
      indexedDB.databases = ${list};
      new MutationObserver((_, observer) => {
        if (!document.documentElement) return;
        document.documentElement.style.fontSize = "32px";
        observer.disconnect();
      }).observe(document, { childList: true });
    ` });
    await open(390, "/", 3);
    await read(`new Promise(resolve => {
      function check() {
        if (document.documentElement.classList.contains("checking")) requestAnimationFrame(check);
        else resolve();
      }
      check();
    })`);
    await frame();
    const box = 'document.getElementById("ime").getBoundingClientRect().toJSON()';
    const before = await read(box);
    assert(await read(`["site-bar", "hero"].every(id => {
      const el = document.getElementById(id);
      return el.offsetHeight > 0 && !el.checkVisibility({ visibilityProperty: true });
    })`), "leave room for the header and title without showing them");
    assert.equal(await read('document.activeElement.id'), "ime");
    assert(before.top >= 0 && before.bottom <= await read("innerHeight"), JSON.stringify(before));
    await mount();
    assert.deepEqual(await read(box), before);
    await ready();
    assert.deepEqual(await read(box), before);
  });
}

pageTest("large text leaves the editor in view while waiting for storage (320x568 pending)", async t => {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const script = Promise.withResolvers(), core = Promise.withResolvers();
  const { cdp, open, read, frame, navigation } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (/\/boot-.*\.mjs$/.test(req.url)) await script.promise;
    if (req.url.endsWith("/link_web_app.wasm")) await core.promise;
    return serveRelease(req, res, files);
  });
  t.after(() => { script.resolve(); core.resolve(); });
  await open(320, "/blank");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, mobile: true, deviceScaleFactor: 3 });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    indexedDB.databases = () => new Promise(() => {});
    new MutationObserver((_, observer) => {
      if (!document.documentElement) return;
      document.documentElement.style.fontSize = "32px";
      observer.disconnect();
    }).observe(document, { childList: true });
  ` });
  const moved = navigation("Page.frameNavigated");
  await cdp("Page.navigate", { url: await read("location.origin + '/'") });
  await moved;
  await read(`new Promise(resolve => {
    function check() {
      if (!document.getElementById("ime") || document.documentElement?.classList.contains("checking")) requestAnimationFrame(check);
      else resolve();
    }
    check();
  })`);
  await frame();
  const box = 'document.getElementById("ime").getBoundingClientRect().toJSON()';
  const before = await read(box);
  assert(await read(`["site-bar", "hero"].every(id => {
    const el = document.getElementById(id);
    return el.offsetHeight > 0 && !el.checkVisibility({ visibilityProperty: true });
  })`), "leave room for the header and title without showing them");
  assert.equal(await read('document.activeElement.id'), "ime");
  assert(before.top >= 0 && before.bottom <= await read("innerHeight") + 0.5, JSON.stringify(before));
  script.resolve();
  await read(`new Promise(resolve => {
    function check() {
      if (performance.getEntriesByName("composer-mounted").length) resolve();
      else requestAnimationFrame(check);
    }
    check();
  })`);
  await frame();
  assert.deepEqual(await read(box), before);
  core.resolve();
  await chatReady(read, frame);
  assert.deepEqual(await read(box), before);
});

async function dispatchChars(cdp, text) {
  for (const ch of text) {
    const code = "Key" + ch.toUpperCase();
    const vk = ch.toUpperCase().charCodeAt(0);
    await cdp("Input.dispatchKeyEvent", {
      type: "keyDown", key: ch, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
      text: ch, unmodifiedText: ch.toLowerCase(), modifiers: ch === ch.toUpperCase() && ch !== ch.toLowerCase() ? 8 : 0,
    });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  }
}

async function controlEmptyTimeout(cdp) {
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    const setEmpty = window.setTimeout;
    const clearEmpty = window.clearTimeout;
    const emptyId = -100;
    window.emptyExpired = false;
    window.emptyCleared = false;
    window.setTimeout = (fn, delay, ...args) => {
      if (delay !== 100 || window.expireEmpty) return setEmpty(fn, delay, ...args);
      window.expireEmpty = () => {
        if (!window.emptyCleared && !window.emptyExpired) {
          window.emptyExpired = true;
          fn(...args);
        }
      };
      return emptyId;
    };
    window.clearTimeout = id => {
      if (id === emptyId) window.emptyCleared = true;
      else clearEmpty(id);
    };
  ` });
}

pageTest("typing before boot.css arrives reaches the editor without flashing the site", async t => {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const sheet = Promise.withResolvers(), script = Promise.withResolvers(), core = Promise.withResolvers();
  const { cdp, open, read, frame, navigation } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url === "/store.mjs") {
      return res.writeHead(200, { "Content-Type": "text/javascript" })
        .end(readFileSync(new URL("../web/store_core.mjs", import.meta.url)));
    }
    if (req.url.endsWith("/boot.css")) await sheet.promise;
    if (/\/boot-.*\.mjs$/.test(req.url)) await script.promise;
    if (req.url.endsWith("/link_web_app.wasm")) await core.promise;
    return serveRelease(req, res, files);
  });
  t.after(() => { sheet.resolve(); script.resolve(); core.resolve(); });
  await open(390, "/blank");
  await read(`(async () => {
    const store = await import("/store.mjs");
    const db = await store.openStoreDb(indexedDB);
    await store.claimOwner(db, "sample");
    const text = JSON.stringify({ v: 3, user_id: "reader", session_token: "offline",
      session_expires_at_ms: Date.now() + 86400000, channels: [{ channel_id: "a", peer_user_id: "peer",
        peer_name: "Maya", peer_account_type: "guest" }], messages_kept: 0 });
    const saved = await store.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[0, { text, count: 0, parts: [] }]]);
    db.close();
    if (!saved.ok) throw Error("save failed");
  })()`);
  await watchSite(cdp);
  await controlEmptyTimeout(cdp);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.focusCalls = 0;
    const origFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function(...args) {
      if (this.id === "ime") window.focusCalls++;
      return origFocus.apply(this, args);
    };
    let resolveList;
    indexedDB.databases = () => new Promise(r => { resolveList = r; });
    window.releaseList = list => resolveList?.(list);
  ` });
  const moved = navigation("Page.frameNavigated");
  await cdp("Page.navigate", { url: await read("location.origin + '/'") });
  await moved;
  try {
    await read(`new Promise(resolve => {
      const check = () => document.getElementById("ime") ? resolve() : setTimeout(check, 2);
      check();
    })`);
    // Verify idle open does not call focus() before indexedDB.databases() resolves.
    assert.equal(await read("window.focusCalls"), 0);
    assert.notEqual(await read("document.activeElement?.id"), "ime");
    await dispatchChars(cdp, "zQ");
    assert.equal(await read("window.emptyExpired"), false);
    assert.equal(await read("document.activeElement.id"), "ime");
    assert.equal(await read('document.getElementById("ime").value'), "zQ");
    assert.deepEqual(await read("uncovered"), []);
  } finally {
    await read('window.releaseList([{ name: "monoid-link" }])').catch(() => {});
    sheet.resolve();
    script.resolve();
    core.resolve();
  }
  await chatReady(read, frame);
  assert.equal(await read("document.activeElement.id"), "ime");
  assert.equal(await read('document.getElementById("ime").value'), "zQ");
  assert.deepEqual(await read("uncovered"), []);
});

pageTest("IME composition after storage timeout while boot.css is blocked lands in the editor", async t => {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const sheet = Promise.withResolvers(), script = Promise.withResolvers(), core = Promise.withResolvers();
  const { cdp, open, read, type, frame, navigation } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url.endsWith("/boot.css")) await sheet.promise;
    if (/\/boot-.*\.mjs$/.test(req.url)) await script.promise;
    if (req.url.endsWith("/link_web_app.wasm")) await core.promise;
    return serveRelease(req, res, files);
  });
  t.after(() => { sheet.resolve(); script.resolve(); core.resolve(); });
  await open(390, "/blank");
  await watchSite(cdp);
  await controlEmptyTimeout(cdp);
  await holdStorage(cdp, "() => new Promise(() => {})");
  const moved = navigation("Page.frameNavigated");
  await cdp("Page.navigate", { url: await read("location.origin + '/'") });
  await moved;
  try {
    await read(`new Promise(resolve => {
      const check = () => (document.getElementById("ime") && window.expireEmpty)
        ? resolve() : setTimeout(check, 2);
      check();
    })`);
    await read("window.expireEmpty()");
    await read(`new Promise(resolve => {
      const check = () => !document.documentElement.classList.contains("checking")
        ? resolve() : setTimeout(check, 2);
      check();
    })`);
    assert.equal(await read("document.activeElement.id"), "ime");
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    assert.equal(await read('document.getElementById("ime").value'), "ni");
    await type("你");
    assert.equal(await read('document.getElementById("ime").value'), "你");
    assert.deepEqual(await read("uncovered"), []);
  } finally {
    sheet.resolve();
    script.resolve();
    core.resolve();
  }
  await read("opened.then(() => release())");
  await chatReady(read, frame);
  assert.equal(await read("document.activeElement.id"), "ime");
  assert.equal(await read('document.getElementById("ime").value'), "你");
});

pageTest("typing when HTML pauses right after textarea while boot.css is blocked is captured", async t => {
  const html = file("index.html").toString();
  const files = new Set(assets(html));
  const cut = html.indexOf("</textarea>") + "</textarea>".length;
  assert(cut > "</textarea>".length);
  const sheet = Promise.withResolvers(), rest = Promise.withResolvers();
  const script = Promise.withResolvers(), core = Promise.withResolvers();
  const { cdp, open, read, frame, navigation } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url.endsWith("/boot.css")) await sheet.promise;
    if (/\/boot-.*\.mjs$/.test(req.url)) await script.promise;
    if (req.url.endsWith("/link_web_app.wasm")) await core.promise;
    if (files.has(req.url)) return serveRelease(req, res, files);
    if (req.url !== "/") return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.write(html.slice(0, cut));
    await rest.promise;
    res.end(html.slice(cut));
  });
  t.after(() => { sheet.resolve(); rest.resolve(); script.resolve(); core.resolve(); });
  await open(390, "/blank");
  await watchSite(cdp);
  await controlEmptyTimeout(cdp);
  await holdStorage(cdp, "() => new Promise(() => {})");
  const moved = navigation("Page.frameNavigated");
  await cdp("Page.navigate", { url: await read("location.origin + '/'") });
  await moved;
  try {
    await read(`new Promise(resolve => {
      const check = () => document.getElementById("ime") ? resolve() : setTimeout(check, 2);
      check();
    })`);
    await dispatchChars(cdp, "zQ");
    assert.equal(await read("window.emptyExpired"), false);
    assert.equal(await read("document.activeElement.id"), "ime");
    assert.equal(await read('document.getElementById("ime").value'), "zQ");
    assert.deepEqual(await read("uncovered"), []);
  } finally {
    rest.resolve();
    sheet.resolve();
    script.resolve();
    core.resolve();
  }
  await read("opened.then(() => release())");
  await chatReady(read, frame);
  assert.equal(await read("document.activeElement.id"), "ime");
  assert.equal(await read('document.getElementById("ime").value'), "zQ");
});

pageTest("idle open never calls focus on the editor before indexedDB.databases resolves", async t => {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const sheet = Promise.withResolvers(), script = Promise.withResolvers(), core = Promise.withResolvers();
  const { cdp, open, read, frame, navigation } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url.endsWith("/boot.css")) await sheet.promise;
    if (/\/boot-.*\.mjs$/.test(req.url)) await script.promise;
    if (req.url.endsWith("/link_web_app.wasm")) await core.promise;
    return serveRelease(req, res, files);
  });
  t.after(() => { sheet.resolve(); script.resolve(); core.resolve(); });
  await open(390, "/blank");
  await controlEmptyTimeout(cdp);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.focusEvents = [];
    const origFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function(...args) {
      if (this.id === "ime") window.focusEvents.push({ at: performance.now(), listDone: window.listDone });
      return origFocus.apply(this, args);
    };
    window.listDone = false;
    let resolveList;
    indexedDB.databases = () => new Promise(r => { resolveList = r; });
    window.releaseList = list => { window.listDone = true; resolveList?.(list); };
  ` });
  const moved = navigation("Page.frameNavigated");
  await cdp("Page.navigate", { url: await read("location.origin + '/'") });
  await moved;
  try {
    await read(`new Promise(resolve => {
      const check = () => (document.getElementById("ime") && window.expireEmpty) ? resolve() : setTimeout(check, 2);
      check();
    })`);
    await read("new Promise(resolve => setTimeout(resolve, 40))");
    assert.equal(await read("window.emptyExpired"), false);
    assert.deepEqual(await read("window.focusEvents"), []);
    assert.notEqual(await read("document.activeElement?.id"), "ime");
    await read("window.releaseList([])");
    await read(`new Promise(resolve => {
      const check = () => !document.documentElement.classList.contains("checking") ? resolve() : setTimeout(check, 2);
      check();
    })`);
    assert.equal(await read("document.activeElement.id"), "ime");
    assert(await read("window.focusEvents.length > 0 && window.focusEvents.every(e => e.listDone)"));
  } finally {
    await read("window.releaseList([])").catch(() => {});
    sheet.resolve();
    script.resolve();
    core.resolve();
  }
  await chatReady(read, frame);
});

pageTest("a cached module mounted before the first frame still captures typing before boot.css arrives", async t => {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const sheet = Promise.withResolvers();
  const { cdp, open, read, frame, navigation } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url.endsWith("/boot.css")) await sheet.promise;
    return serveRelease(req, res, files);
  });
  t.after(() => sheet.resolve());
  await open(390, "/blank");
  await controlEmptyTimeout(cdp);
  await holdStorage(cdp, "() => new Promise(() => {})");
  const moved = navigation("Page.frameNavigated");
  await cdp("Page.navigate", { url: await read("location.origin + '/'") });
  await moved;
  try {
    await read(`new Promise(resolve => {
      const check = () => performance.getEntriesByName("composer-mounted").length
        ? resolve() : setTimeout(check, 2);
      check();
    })`);
    assert.equal(await read("document.styleSheets.length"), 0);
    assert.notEqual(await read("document.activeElement?.id"), "ime");
    await dispatchChars(cdp, "zQ");
    assert.equal(await read("document.activeElement.id"), "ime");
    assert.equal(await read('document.getElementById("ime").value'), "zQ");
  } finally {
    sheet.resolve();
  }
  await read("opened.then(() => release())");
  await chatReady(read, frame);
  assert.equal(await read("document.activeElement.id"), "ime");
  assert.equal(await read('document.getElementById("ime").value'), "zQ");
});

pageTest("Space after the first frame does not steal focus back to the editor", async t => {
  const { open, read, frame, cdp } = await holdHome(t);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = async () => []" });
  await open(1280, "/");
  await frame();
  assert.equal(await read('performance.getEntriesByName("composer-mounted").length'), 0);
  await read("document.activeElement?.blur()");
  assert.equal(await read("document.activeElement === document.body"), true);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  assert.equal(await read("document.activeElement === document.body"), true);
  assert.equal(await read('document.getElementById("ime").value'), "");
});

pageTest("modifier, navigation keys and tab-lock do not trigger early focus", async t => {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const sheet = Promise.withResolvers(), script = Promise.withResolvers(), core = Promise.withResolvers();
  const { cdp, open, read, navigation } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url.endsWith("/boot.css")) await sheet.promise;
    if (/\/boot-.*\.mjs$/.test(req.url)) await script.promise;
    if (req.url.endsWith("/link_web_app.wasm")) await core.promise;
    return serveRelease(req, res, files);
  });
  t.after(() => { sheet.resolve(); script.resolve(); core.resolve(); });
  await open(390, "/blank");
  await controlEmptyTimeout(cdp);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.focusCalls = 0;
    const origFocus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function(...args) {
      if (this.id === "ime") window.focusCalls++;
      return origFocus.apply(this, args);
    };
    indexedDB.databases = () => new Promise(() => {});
  ` });
  const moved = navigation("Page.frameNavigated");
  await cdp("Page.navigate", { url: await read("location.origin + '/'") });
  await moved;
  try {
    await read(`new Promise(resolve => {
      const check = () => (document.getElementById("ime") && document.getElementById("tab-lock"))
        ? resolve() : setTimeout(check, 2);
      check();
    })`);
    for (const ev of [
      { key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 2 },
      { key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 1 },
      { key: "k", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 4 },
      { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 },
      { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
    ]) {
      await cdp("Input.dispatchKeyEvent", { type: "keyDown", ...ev });
      await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...ev });
      assert.equal(await read("window.focusCalls"), 0, ev.key);
      if (ev.key !== "Tab") assert.equal(await read("document.activeElement === document.body"), true, ev.key);
      else await read("document.activeElement?.blur()");
    }
    assert.equal(await read("document.activeElement === document.body"), true);
    assert.equal(await read('document.getElementById("ime").value'), "");
    await read('document.getElementById("tab-lock").hidden = false');
    await dispatchChars(cdp, "z");
    assert.equal(await read("window.focusCalls"), 0);
    assert.equal(await read("document.activeElement === document.body"), true);
    await read('document.getElementById("tab-lock").hidden = true');
    await dispatchChars(cdp, "Q");
    assert(await read("window.focusCalls > 0"));
    assert.equal(await read("document.activeElement.id"), "ime");
    assert.equal(await read('document.getElementById("ime").value'), "Q");
  } finally {
    sheet.resolve();
    script.resolve();
    core.resolve();
  }
});

async function holdStorage(cdp, listing) {
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    indexedDB.databases = ${listing};
    const openStore = indexedDB.open.bind(indexedDB);
    const { promise, resolve } = Promise.withResolvers();
    window.opened = promise;
    indexedDB.open = (...args) => {
      const request = openStore(...args);
      request.addEventListener("success", event => {
        event.stopImmediatePropagation();
        window.release = () => request.onsuccess(event);
        resolve();
      }, { once: true });
      return request;
    };
  ` });
}

// On a warm visit the chat can take over before either the first frame
// or the database list. An ordinary restore still has to fit that frame.
pageTest("the chat takes over before the first stylesheet without moving the editor", async t => {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const sheet = Promise.withResolvers();
  const { cdp, open, read, frame, navigation } = await browser(t, async (req, res) => {
    if (req.url.endsWith("/boot.css")) await sheet.promise;
    return serveRelease(req, res, files);
  });
  t.after(() => sheet.resolve());
  await holdStorage(cdp, "() => new Promise(() => {})");
  const parsed = navigation("Page.domContentEventFired");
  const loaded = open(390, "/", 3);
  try {
    await Promise.race([parsed.then(() => read("opened")), loaded]);
    assert.equal(await read('performance.getEntriesByName("composer-mounted").length'), 1);
  } finally {
    sheet.resolve();
    await loaded;
  }
  await frame();
  const box = 'document.getElementById("ime").getBoundingClientRect().toJSON()';
  const visible = 'document.querySelector("#hero h1").checkVisibility({ visibilityProperty: true })';
  const before = await read(box);
  assert.equal(await read(visible), false);
  await read("release()");
  await chatReady(read, frame);
  assert(await read(visible));
  assert.deepEqual(await read(box), before);
});

// The module can arrive between the database list and the actual open.
// Check what is visible on each side of that boundary, even if a normal
// local open would finish within a frame.
for (const listed of [true, false]) {
  pageTest("the site and its actions agree while opening storage " + (listed ? "after an empty list" : "without a list"), async t => {
    const { cdp, open, read, mount, ready } = await holdHome(t);
    await holdStorage(cdp, listed ? "async () => []" : "undefined");
    await open(390);
    await mount();
    await read("opened");
    const view = `[document.getElementById("hero").checkVisibility({ visibilityProperty: true }),
      document.getElementById("home-actions").checkVisibility({ visibilityProperty: true }), document.documentElement.classList.contains("starting")]`;
    assert.deepEqual(await read(view), [listed, listed, !listed]);
    assert.equal(await read('getComputedStyle(document.getElementById("home-invite")).visibility'), listed ? "visible" : "hidden");
    await read("release()");
    await ready();
    assert.deepEqual(await read(view), [true, true, false]);
  });
}

for (const mode of ["saved", "early Enter", "unreadable", "other tab", "cleared"]) {
  pageTest("a chat database without a marker, " + mode + ", before and after the chat loads", async t => {
    const { cdp, open, read, frame, type, key, mount, ready } = await holdHome(t);
    await open(390, "/blank");
    const list = await read(`(async () => {
      const store = await import("/store.mjs");
      const db = await store.openStoreDb(indexedDB);
      await store.claimOwner(db, "sample");
      const text = JSON.stringify({ v: 3, user_id: "reader", session_token: "offline",
        session_expires_at_ms: Date.now() + 86400000, channels: [{ channel_id: "a", peer_user_id: "peer",
          peer_name: "Maya", peer_account_type: "guest" }], messages_kept: 0 });
      const saved = await store.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[0, { text, count: 0, parts: [] }]]);
      db.close();
      if (!saved.ok || localStorage.length) throw Error("expected a stored chat and no marker");
      if (${mode === "cleared"} && !(await store.clearEncryptedStore(indexedDB)).ok) throw Error("clear");
      return indexedDB.databases();
    })()`);
    assert.equal(list.length, mode === "cleared" ? 0 : 1);
    if (mode === "other tab") {
      const { result } = await cdp("Runtime.evaluate", { userGesture: true, awaitPromise: true, expression: `
        new Promise(resolve => {
          const tab = window.open("/blank");
          tab.onload = () => {
            const request = tab.indexedDB.open(${JSON.stringify(list[0].name)});
            request.onsuccess = () => { tab.db = request.result; resolve(true); };
          };
        })` });
      assert.equal(result.value, true);
      await cdp("Page.bringToFront");
    }
    await watchSite(cdp);
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
      if (location.pathname === "/") {
        // Keep the real database list, including while a second tab
        // holds the database open. Only pin the timing of the fast path.
        if (${mode === "cleared"}) indexedDB.databases = async () => ${JSON.stringify(list)};
        if (${mode === "unreadable"}) indexedDB.open = () => { throw Error("unreadable"); };
      }
    ` });
    await open(390);
    if (mode === "cleared") assert(await read('document.querySelector("#hero h1").checkVisibility()'));
    else assert.deepEqual(await read("uncovered"), []);
    if (mode === "early Enter") {
      await read('window.editor = document.getElementById("ime"); editor.focus()');
      await type("  keep my draft ");
      await key("Enter", 13);
    }
    await mount();
    if (mode === "unreadable") {
      await frame();
      assert(await read('document.getElementById("boot").classList.contains("store-err")'));
      assert.equal(await read('document.getElementById("app").classList.contains("reserve")'), false);
    } else await ready();
    if (mode === "early Enter") {
      assert.equal(await read("editor.value"), "  keep my draft ");
      assert.equal(await read('document.querySelector("#messages .msg-words")'), null);
    }
    if (mode !== "cleared") assert.deepEqual(await read("uncovered"), []);
  });
}

// A tap is aimed at a painted field. A real device can learn that the
// store is empty between choosing that point and dispatching pointerdown.
for (const touch of [false, true]) for (const when of [
  "while listing databases", "after an ordinary restore", "during a failed download",
]) {
  const listing = when === "while listing databases", offline = when === "during a failed download";
  pageTest("the first " + (touch ? "touch" : "click") + " still hits the field " + when, async t => {
    const { cdp, open, read, type, frame, mount, ready } = await holdHome(t);
    if (touch) await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    if (offline) {
      await holdStorage(cdp, false);
      const core = asset(file("index.html").toString(), "link_web_app.wasm");
      await cdp("Network.enable");
      await cdp("Network.setBlockedURLs", { urls: ["*" + core] });
    } else if (listing) {
      // Take aim before the list returns, but only after the CSS is
      // applied. A busy runner may get here after the 100 ms cutoff.
      await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
        let answer;
        indexedDB.databases = () => new Promise(resolve => { answer = resolve; });
        window.aim = new Promise(resolve => addEventListener("load", () => requestAnimationFrame(() => {
          resolve(document.getElementById("ime").getBoundingClientRect().toJSON());
          answer([]);
        }), { once: true }));
      ` });
    } else await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "indexedDB.databases = undefined" });
    await open(390, "/", 3);
    const field = 'document.getElementById("ime")';
    const box = field + ".getBoundingClientRect().toJSON()";
    if (offline) {
      await mount();
      await read("opened");
      await read(`new Promise(resolve => {
        const check = () => document.getElementById("boot-r").hidden ? requestAnimationFrame(check) : resolve();
        check();
      })`);
    }
    await frame();
    await read("window.editor = " + field);
    const before = await read(listing ? "aim" : box);
    const point = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
    await read(`window.press = [];
      for (const type of ["pointerdown", "click"]) addEventListener(type, e => press.push(e.target.id), true)`);
    if (offline) await read("release()");
    else await mount();
    await read(`new Promise(resolve => {
      function check() {
        if (document.documentElement.classList.contains("starting")) requestAnimationFrame(check);
        else resolve();
      }
      check();
    })`);
    await frame();
    assert(await read('document.getElementById("app").classList.contains("front")'));
    const after = await read(box);
    if (touch) {
      await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
      await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      for (const type of ["mousePressed", "mouseReleased"]) {
        await cdp("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
      }
    }
    await frame();
    const draft = offline ? "first draft" : "K";
    await type(draft);
    assert.deepEqual(await read("[press, document.activeElement.id, editor.value]"), [["ime", "ime"], "ime", draft]);
    assert.deepEqual(after, before);
    if (offline) {
      await cdp("Network.setBlockedURLs", { urls: [] });
      await read('window.dispatchEvent(new Event("online"))');
    }
    await ready();
    assert(await read("editor === " + field));
    assert.equal(await read(field + ".value"), draft);
  });
}

pageTest("the first tap stays in the editor when the buttons arrive under the finger", { timeout: 30000 }, async t => {
  const pages = new Map([["/join", file("join.html").toString()], ["/", file("index.html").toString()]]);
  const files = new Set(assets(pages.get("/")));
  let cut, rest;
  const { open, read, tap, type, frame, cdp, navigation } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (files.has(req.url)) return serveRelease(req, res, files);
    const html = pages.get(req.url);
    if (!html) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.write(html.slice(0, cut));
    await rest.promise;
    res.end(html.slice(cut));
  });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  const rect = 'document.getElementById("ime").getBoundingClientRect().toJSON()';
  // A partial footer may end just before Send. Labels can also wrap at large sizes.
  for (const [width, height, size, acceptLanguage, before] of [
    [390, 844, 16, "ja", '<button id="send"'], [320, 844, 32, "ja", "</footer>"], [320, 320, 32, "zh", "</footer>"],
  ]) {
    await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage });
    let full;
    for (const [path, html] of pages) {
      cut = html.indexOf(before);
      assert(cut > html.indexOf("</textarea>"));
      rest = Promise.withResolvers();
      await open(width, "/blank");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 3 });
      try {
        const moved = navigation("Page.frameNavigated");
        await cdp("Page.navigate", { url: await read("location.origin") + path });
        await moved;
        await read(`new Promise(resolve => {
          function check() {
            if (document.getElementById("ime") && [...document.styleSheets].some(s => s.href?.endsWith("/boot.css"))) resolve();
            else requestAnimationFrame(check);
          }
          check();
        })`);
        await read(`document.documentElement.style.fontSize = "${size}px"`);
        // With large text the editor in the site can start below the fold.
        if (path === "/") await frame('document.getElementById("ime").scrollIntoView({ block: "center" });');
        const first = await read(rect);
        if (path === "/join") full = first;
        await tap("#ime", async () => {
          rest.resolve();
          await chatReady(read, frame);
          assert.deepEqual(await read(rect), first);
        }, undefined, true);
        // A touch on the site opens the full editor only on release.
        // Both routes must now match the original full-size field.
        assert.deepEqual(await read(rect), full);
        if (path === "/join") {
          assert.equal(await read("document.activeElement.id"), "dialog-close");
          await tap("#dialog-close", undefined, undefined, true);
          await tap("#ime", undefined, undefined, true);
        }
        await type("K");
        assert.equal(await read("document.activeElement.id"), "ime");
        assert.equal(await read("document.getElementById('ime').value"), "K");
        assert.deepEqual(await read(rect), full);
      } finally {
        rest.resolve();
      }
    }
  }
});

for (const [page, route, width, retry] of [
  ["index.html", "/", 390], ["join.html", "/join", 1280], ["index.html", "/", 390, true],
]) {
  const title = retry ? "a manual retry requests the same core and keeps the first character" :
    route + " keeps input during startup and stays within the download budget";
  pageTest(title, { timeout: 30000 }, async t => {
    const html = file(page).toString();
    const early = asset(html, "wipe-hash.js");
    const core = asset(html, "link_web_app.wasm");

    // An opening loads one language, even though the release includes every translation.
    const room = asset(html, "room.mjs");
    const common = ["/" + page, early, asset(html, "boot.css"), core, room];
    const icon = asset(html, "favicon.svg");
    const modules = locales.map(lang => asset(html, "boot-" + lang + ".mjs"));
    const dialogs = locales.map(lang => asset(html, "pair-" + lang + ".mjs"));
    const pairing = ["pair.css", "link_web_qr.wasm"].map(name => asset(html, name));
    const pair = asset(html, "link_web_pair.wasm");
    const devices = ["devices.mjs", "devices.css"].map(name => asset(html, name));
    const sheetsAsset = asset(html, "sheets.mjs");
    const sizes = new Map();
    for (const url of [...common, icon, ...modules, ...dialogs, ...pairing, pair, ...devices, sheetsAsset]) {
      const encoded = file(url + ".br");
      assert(brotliDecompressSync(encoded).equals(file(url)), "Stale compressed file for " + url);
      sizes.set(url, encoded.length);
    }
    // WebP travels as-is. Allow for any saved choice, including the largest.
    const avatars = avatarUrls(html);
    for (const url of avatars) sizes.set(url, file(url).length);
    const largest = Math.max(...avatars.map(url => sizes.get(url)));
    assert(!file(room).includes("__LINK_"));
    assert(!file(room).includes(core));
    assert(!file(room).includes(".privateDraft"));
    const shared = [...common, icon].reduce((sum, url) => sum + sizes.get(url), 0);
    for (const [i, script] of modules.entries()) {
      assert(!file(script).includes("__LINK_SHELL__"), "Unresolved startup label in " + script);
      assert(!file(script).includes(core), "Core updates must not invalidate " + script);
      assert(!file(script).includes(".privateDraft"), "Private draft switching must stay out of " + script);
      const bytes = shared + sizes.get(script) + largest;
      const idle = sizes.get(dialogs[i]) + sizes.get(pairing[0]) + sizes.get(pairing[1]) + sizes.get(sheetsAsset);
      t.diagnostic(script + " with page, styles, icon, largest avatar and core: " + bytes + " bytes, plus " + idle +
        " idle, total " + (bytes + idle) + " bytes (Brotli)");
      const sync = bytes + sizes.get(pair);
      t.diagnostic(script + " with uncached sync: " + sync + " bytes (Brotli)");
      // A device syncing on entry skips the desktop idle downloads. Also
      // report what happens if a device comes online after that idle turn.
      t.diagnostic(script + " with sync after idle: " + (sync + idle) + " bytes (Brotli)");
      assert(bytes <= limit, page + " and " + script + " need " + bytes + " bytes, limit " + limit);
      assert(bytes + idle <= limit, page + " and " + script + " need " + (bytes + idle) + " bytes, limit " + limit);
      assert(sync <= signedInLimit, page + " and " + script + " with sync need " + sync + " bytes, limit " + signedInLimit);
    }

    const requests = [];
    let firstCore = true;
    const hold = Promise.withResolvers();
    const { open, read, tap, type, frame, cdp } = await browser(t, async ({ url, headers }, res) => {
      const path = url === route ? "/" + page : url;
      requests.push(path);
      if (!sizes.has(path)) return res.writeHead(404).end();
      if (path === core && firstCore) {
        firstCore = false;
        await hold.promise;
        if (retry) return res.writeHead(503).end();
      }
      await serveRelease({ url, headers }, res, sizes);
    });
    try {
      await open(width, route);
      // Hold the first idle callback until after checking the startup requests.
      if (width === 1280) await read("window.requestIdleCallback = fn => { window.idlePair = fn; }; void 0");
      await tap("#ime");
      await type("K");
      assert.equal(await read('document.getElementById("ime").value'), "K");
      assert(requests.includes(core));
      assert.equal(await read('performance.getEntriesByName("chat-ready").length'), 0);
      // Only a known empty device can see the home actions while the core is on its way.
      // Take one snapshot. Storage can finish between two round trips.
      const [home, starting] = await read(`[!!document.getElementById("home-actions")?.offsetWidth,
        document.documentElement.classList.contains("starting")]`);
      assert.equal(home, route === "/" && !starting);
    } finally {
      hold.resolve();
    }
    if (retry) {
      await read(`new Promise(resolve => {
        const check = () => document.getElementById("boot-r").hidden ? requestAnimationFrame(check) : resolve();
        check();
      })`);
      await tap("#boot-r");
    }
    await chatReady(read, frame);
    assert.deepEqual(await read('[document.getElementById("ime").value, document.getElementById("send").disabled]'),
      ["K", false]);
    assert.equal(await read("!!document.getElementById('home-actions')?.offsetWidth"), route === "/");
    const loaded = requests.filter(url => modules.includes(url));
    assert.equal(loaded.length, 1);
    assert(requests.filter(url => url === icon).length <= 1);
    // Headless Chrome may omit the tab icon. Always count it in the budget above.
    await read('document.querySelector("#site-profile img.face").decode()');
    const expected = [...common, ...loaded, avatars[avatarFor("guest")]];
    if (retry) expected.push(core);
    assert.deepEqual(requests.filter(url => url !== icon).sort(), expected.sort());

    // The idle callback may prepare the dialog but never the second core.
    if (width === 1280) {
      const files = [dialogs[modules.indexOf(loaded[0])], ...pairing, sheetsAsset];
      await read(`new Promise(resolve => {
        const check = () => window.idlePair ? resolve() : requestAnimationFrame(check);
        check();
      })`);
      assert(!requests.some(url => files.includes(url)));
      await read("window.idlePair()");
      assert(!requests.some(url => devices.includes(url)), "the device list loads only on demand");
      assert.deepEqual(requests.filter(url => files.includes(url)).sort(), files.sort());
      assert(!requests.includes(pair));
      assert.deepEqual(requests.filter(url => avatars.includes(url)), [avatars[avatarFor("guest")]]);
      await cdp("Network.enable");
      await cdp("Network.setBlockedURLs", { urls: ["*/assets/*"] });
      if (route === "/join") {
        assert(await read("document.querySelector('#chat-dialog').open"), "bare /join shows incomplete link dialog");
        await tap("#dialog-close");
      }
      await tap("#app-me");
      await tap("#account-privacy");
      assert.equal(await read("!!document.querySelector('#dialog-body a')"), !!android, "Me leads to the app once there is one");
      assert(!await read("document.querySelector('#account-pair').checkVisibility()"), "unsigned-in guests do not see device sync");
      assert(!requests.includes(pair), "unsigned-in guests never download the pairing core");
      assert(!requests.some(url => devices.includes(url)), "opening Me does not load the device list");
      await tap("#dialog-close");
      assert.equal(await read("document.getElementById('ime').value"), "K");
    }
  });
}

for (const scan of [false, true]) {
  const title = scan ? "scanning a new code" : "showing a new code";
  pageTest(title + " after this device was removed", { timeout: 30000 }, async t => {
    const files = new Set(["/index.html", "/pair.html", ...assets(file("index.html").toString())]);
    const { open, read, cdp, frame } = await browser(t, (req, res) => {
      if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
      if (req.url === "/store.mjs") {
        return res.writeHead(200, { "Content-Type": "text/javascript" })
          .end(readFileSync(new URL("../web/store_core.mjs", import.meta.url)));
      }
      if (req.url !== "/pair" && !files.has(req.url)) return res.writeHead(503).end();
      return serveRelease(req, res, files);
    });
    await open(1280, "/blank");
    await read(`(async () => {
      const s = await import("/store.mjs");
      const db = await s.openStoreDb(indexedDB);
      try {
        await s.claimOwner(db, "sample");
        const text = JSON.stringify({ v: 3, user_id: "", removed_by: "Computer" });
        const saved = await s.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[0, { text, count: 0, parts: [] }]]);
        if (!saved.ok) throw Error("Could not save the removal notice");
      } finally { db.close(); }
    })()`);
    await cdp("Network.enable");
    await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: "en" });
    if (scan) await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    // A removed (signed-out) device opening /pair is asked to sign in instead of pairing as a guest.
    await open(scan ? 390 : 1280, scan ? "/pair#invalid" : "/pair");
    await chatReady(read, frame);
    const words = chatWords("en");
    assert.equal(await read('document.getElementById("dialog-title").innerText'), words.pairSignInTitle);
    assert.equal(await read('document.querySelector("#dialog-body button.primary")?.innerText'), words.signIn);
    assert(!await read("!!document.querySelector('.pair-code canvas')"));
    assert.equal(await read("location.hash"), "");
  });
}

async function seedSignedIn(open, read) {
  await open(1280, "/blank");
  await read(`(async () => {
    const s = await import("/store.mjs");
    const db = await s.openStoreDb(indexedDB);
    try {
      await s.claimOwner(db, "sample");
      const text = JSON.stringify({
        v: 3, user_id: "00000000-0000-4000-8000-000000000011",
        session_token: "offline", session_expires_at_ms: Date.now() + 86400000,
        keychain_uploaded: true, in_account: true,
      });
      const saved = await s.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[0, { text, count: 0, parts: [] }]]);
      if (!saved.ok) throw Error("Could not save signed-in state");
    } finally { db.close(); }
  })()`);
}

pageTest("the chat starts while a pairing download is pending and retry replaces a bad cached copy", { timeout: 30000 }, async t => {
  const html = file("index.html").toString();
  const pair = asset(html, "link_web_pair.wasm");
  const files = new Set(["/index.html", "/pair.html", ...assets(html)]);
  const hold = Promise.withResolvers();
  const prepared = Promise.withResolvers();
  const dialogs = locales.map(lang => asset(html, "pair-" + lang + ".mjs"));
  const style = asset(html, "pair.css");
  const encoder = asset(html, "link_web_qr.wasm");
  const downloads = [];
  let attempts = 0;
  const { open, read, frame } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url === "/store.mjs") {
      return res.writeHead(200, { "Content-Type": "text/javascript" })
        .end(readFileSync(new URL("../web/store_core.mjs", import.meta.url)));
    }
    if (req.url === style || req.url === encoder || dialogs.includes(req.url)) {
      downloads.push(req.url);
      if (downloads.length === 3) prepared.resolve();
    }
    if (req.url === pair && ++attempts <= 2) {
      if (attempts === 1) await hold.promise;
      // The second response is valid Wasm but installs no pairing functions.
      const bad = attempts === 1 ? "bad copy" : Buffer.from("0061736d01000000", "hex");
      return res.writeHead(200, {
        "Content-Type": "application/wasm", "Cache-Control": "public, max-age=31536000, immutable",
      }).end(bad);
    }
    if (req.url !== "/pair" && !files.has(req.url)) return res.writeHead(503).end();
    return serveRelease(req, res, files);
  });
  try {
    await seedSignedIn(open, read);
    await open(1280, "/pair");
    await chatReady(read, frame);
    // The address is already "/" but this visit started on /pair.
    assert.equal(await read("location.pathname"), "/");
    assert(!await read("!!document.querySelector('#app.front') || document.getElementById('home-actions').checkVisibility()"));
    // Neither the dialog nor the encoder needs to wait for the pairing core.
    await prepared.promise;
    assert(downloads.includes(style) && downloads.includes(encoder));
    assert(downloads.some(url => dialogs.includes(url)));
    assert.equal(attempts, 1);
    assert(!await read("!!document.querySelector('.pair-code canvas')"));
  } finally {
    hold.resolve();
  }
  const result = () => read(`new Promise(resolve => {
    const check = () => {
      const el = document.querySelector("#dialog-body button.primary, .pair-code canvas");
      if (!document.getElementById("boot").hidden) resolve("chat stopped");
      else if (el) resolve(el.tagName);
      else requestAnimationFrame(check);
    };
    check();
  })`);
  for (const n of [1, 2]) {
    assert.equal(await result(), "BUTTON");
    assert.equal(attempts, n);
    await read("document.querySelector('#dialog-body button.primary').click()");
  }
  assert.equal(await result(), "CANVAS");
  assert.equal(attempts, 3);
  assert.equal(downloads.length, 3, "retry only the failed core");
});

pageTest("a missing pairing core protects drafts, reopens a clean page and never saves a scan", { timeout: 30000 }, async t => {
  const html = file("index.html").toString();
  const pair = asset(html, "link_web_pair.wasm");
  const core = asset(html, "link_web_app.wasm");
  const files = new Set(["/index.html", "/pair.html", ...assets(html)]);
  const requests = [];
  const { open, read, cdp, tap, tapAndLoad, type, frame } = await browser(t, (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url === "/store.mjs") {
      return res.writeHead(200, { "Content-Type": "text/javascript" })
        .end(readFileSync(new URL("../web/store_core.mjs", import.meta.url)));
    }
    requests.push(req.url);
    if (req.url === pair) return res.writeHead(404, { "Cache-Control": "no-store" }).end();
    if (req.url !== "/" && req.url !== "/pair" && !files.has(req.url)) return res.writeHead(503).end();
    return serveRelease(req, res, files);
  });
  const until = condition => read(`new Promise(resolve => {
    const check = () => (${condition}) ? resolve() : requestAnimationFrame(check);
    check();
  })`);
  const words = chatWords("en");
  await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: "en" });
  await seedSignedIn(open, read);
  await open(1280);
  await chatReady(read, frame);
  await tap("#ime");
  await type("Keep this draft");
  await read('document.querySelector("#site-pair").scrollIntoView({ block: "center" })');
  await tap("#site-pair");
  await until("document.querySelector('#dialog-body p')");
  assert.equal(await read("document.querySelector('#dialog-body p').innerText"), words.pairDraft);
  await tap("#dialog-body button");
  assert.equal(await read("document.getElementById('ime').value"), "Keep this draft");
  assert(!requests.includes("/pair"));

  // A stale document can follow a clean /pair URL once. The replacement
  // must not enter a reload loop if the asset is still absent.
  await open(1280);
  await chatReady(read, frame);
  await read('document.querySelector("#site-pair").scrollIntoView({ block: "center" })');
  await tapAndLoad("#site-pair");
  await chatReady(read, frame);
  await until("document.querySelector('#dialog-body button.primary')");
  assert.equal(requests.filter(path => path === "/pair").length, 1);
  assert.equal(await read("document.querySelector('#dialog-title').innerText"), words.pairUpdate);

  const scan = "test-scan-" + "0".repeat(33);
  await cdp("Network.enable");
  await cdp("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  requests.length = 0;
  await open(390, "/pair#" + scan);
  await chatReady(read, frame);
  await until("document.getElementById('dialog-title').innerText === " + JSON.stringify(words.pairAgain));
  assert.equal(requests.filter(path => path === core).length, 1);
  assert.equal(requests.filter(path => path === pair).length, 1);
  assert(!requests.some(path => path.includes(scan)));
  assert(await read(`(async () => {
    const contains = value => JSON.stringify(value, (_, v) =>
      v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? new TextDecoder().decode(v) : v
    ).includes(${JSON.stringify(scan)});
    if (location.hash || contains([location.href, history.state, localStorage, sessionStorage])) return false;
    const fetch = req => new Promise((ok, fail) => {
      req.onsuccess = () => ok(req.result);
      req.onerror = () => fail(req.error);
    });
    const databases = await indexedDB.databases();
    for (const { name } of databases) {
      if (contains(name)) return false;
      const db = await fetch(indexedDB.open(name));
      try {
        for (const store of db.objectStoreNames) {
          if (contains(store)) return false;
          const records = db.transaction(store).objectStore(store);
          if (contains(await Promise.all([fetch(records.getAllKeys()), fetch(records.getAll())]))) return false;
        }
      } finally { db.close(); }
    }
    return databases.length > 0;
  })()`));
});

// Exercise the real network stream. Advance only the eight-second silence
// timer so this covers a slow download without spending eight seconds in CI.
for (const [path, title] of [
  ["/", "a slow core can resume on its own without losing a selection"],
  ["/join", "a stalled invitation retries in place without losing the link"],
  ["/pair", "a stalled pairing keeps the editor hidden until the page is ready"],
]) {
  pageTest(title, { timeout: 30000 }, async t => {
    const invite = path === "/join";
    const html = file("index.html").toString();
    const files = new Set(["/index.html", "/pair.html", "/join.html", ...assets(html)]);
    const core = asset(html, "link_web_app.wasm");
    const { s, lookup } = JSON.parse(readFileSync(new URL("../../../vectors/protocol_vectors.json", import.meta.url))).join_link;
    const card = readFileSync(new URL("join-card-v2.b64", import.meta.url), "utf8").trim();
    const first = Promise.withResolvers();
    const closed = Promise.withResolvers();
    const calls = [];
    let downloads = 0;
    const { open, read, tap, type, frame, cdp } = await browser(t, async (req, res) => {
      if (req.url === core && ++downloads === 1) {
        res.once("close", closed.resolve);
        return first.resolve(res);
      }
      if (!req.url.startsWith("/api/")) return serveRelease(req, res, files);
      calls.push([req.url, await json(req)]);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ state: "open", card_b64: card, inviter_account_type: "guest" }));
    });
    await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: "en" });
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
      const compile = WebAssembly.compileStreaming;
      // TCP may split either write. Wait for every byte before advancing time.
      const next = ReadableStreamDefaultReader.prototype.read;
      window.bytes = 0;
      ReadableStreamDefaultReader.prototype.read = async function() {
        const part = await next.call(this);
        if (!part.done) window.bytes += part.value.byteLength;
        return part;
      };
      const hold = location.pathname === "/";
      WebAssembly.compileStreaming = function(response, ...args) {
        window.compiledFrom ??= response.url;
        const result = compile.call(this, response, ...args);
        if (!hold) return result;
        return result.then(module => new Promise(resolve => { window.finish = () => resolve(module); }));
      };
      const set = window.setTimeout, clear = window.clearTimeout;
      window.setTimeout = (fn, delay, ...args) => {
        if (delay !== 8000) return set(fn, delay, ...args);
        return window.silence = { expire: () => fn(...args) };
      };
      window.clearTimeout = id => {
        if (id && id === window.silence) window.silence = null;
        else clear(id);
      };
    ` });
    await open(390, invite ? "/join#" + s : path === "/pair" ? "/pair#unused" : "/");
    const stream = await first.promise;
    try {
      await read(`new Promise(resolve => {
        const check = () => performance.getEntriesByName("composer-mounted").length ? resolve() : requestAnimationFrame(check);
        check();
      })`);
      assert.equal(await read("location.hash"), "");
      assert(await read("!!window.silence"), "watch for silence before the headers arrive");
      if (path !== "/") {
        assert(await read('document.getElementById("app").inert'));
        // Even with large text a stranded reader must be able to press Retry.
        await cdp("Emulation.setDeviceMetricsOverride", {
          width: 320, height: 320, mobile: true, deviceScaleFactor: 3,
        });
        await read('document.documentElement.style.fontSize = "200%"');
      } else {
        await tap("#ime");
        await type("first draft");
        await read('document.getElementById("ime").setSelectionRange(1, 5, "backward")');
        stream.writeHead(200, { "Content-Type": "application/wasm" });
        const wasm = file(core);
        let start = 0;
        for (const end of [0, 32768, wasm.length]) {
          await read("window.previous = silence; void 0");
          if (!end) stream.flushHeaders();
          else stream.write(wasm.subarray(start, end));
          start = end;
          await read(`new Promise(resolve => {
            const check = () => silence && silence !== previous && bytes >= ${end} ? resolve() : requestAnimationFrame(check);
            check();
          })`);
          assert(await read('document.getElementById("boot-r").hidden'));
        }
      }
      await read("silence.expire()");
      assert(await read('document.getElementById("boot-r").checkVisibility()'));
      assert.equal(await read('document.getElementById("boot-et").innerText'),
        invite ? shellWords.en.inviteHere : shellWords.en.waitingTitle);
      // Coming online does not replace a request that could still finish.
      await read('window.dispatchEvent(new Event("online"))');
      await frame();
      assert(!stream.destroyed);
      assert.equal(downloads, 1);
      assert.deepEqual(calls, []);
      if (path !== "/") {
        assert(await read('document.getElementById("app").inert'));
        assert(await read('document.getElementById("boot-r").getBoundingClientRect().bottom <= innerHeight'));
        await tap("#boot-r");
        await closed.promise;
      } else {
        // The last bytes came before the stall. Only EOF follows it.
        stream.end();
        await read(`new Promise(resolve => {
          const check = () => window.finish && !window.silence ? resolve() : requestAnimationFrame(check);
          check();
        })`);
        assert(await read('document.getElementById("boot-r").hidden'));
        await read("window.finish()");
      }
      await chatReady(read, frame);
      // A synthesized response loses the browser's WebAssembly code cache.
      assert.equal(await read("window.compiledFrom"), (await read("location.origin")) + core);
      assert.equal(await read("window.silence"), null);
      assert.equal(await read('performance.getEntriesByName("chat-ready").length'), 1);
      assert.deepEqual(await read('[document.getElementById("boot").hidden, location.hash]'), [true, ""]);
      assert.equal(downloads, path === "/" ? 1 : 2);
      if (invite) {
        assert.deepEqual(calls, [["/api/v1/join-links/lookup", { lookup_key_b64: lookup }]]);
        assert(await read('document.querySelector("#chat-dialog.join[open] button.primary").checkVisibility()'));
        assert(!stream.writableEnded, "the browser canceled the first request");
      } else if (path === "/pair") {
        assert.deepEqual(calls, []);
        assert(await read('!!document.querySelector("#chat-dialog[open]")'));
      } else {
        assert.deepEqual(await read(`(() => {
          const box = document.getElementById("ime");
          return [box.value, box.selectionStart, box.selectionEnd, box.selectionDirection];
        })()`), ["first draft", 1, 5, "backward"]);
      }
    } finally {
      stream.end();
    }
  });
}

pageTest("a failed core download can recover on reconnect without replacing the editor", { timeout: 30000 }, async t => {
  const html = file("index.html").toString();
  const files = new Set(["/index.html", ...assets(html)]);
  const core = asset(html, "link_web_app.wasm");
  let downloads = 0;
  const { open, read, cdp, tap, type, frame } = await browser(t, (req, res) => {
    if (req.url === core) downloads++;
    return serveRelease(req, res, files);
  });
  await cdp("Network.enable");
  await cdp("Network.setBlockedURLs", { urls: ["*" + core] });
  await open(390);
  await read(`new Promise(resolve => {
    const check = () => document.getElementById("boot-r").hidden ? requestAnimationFrame(check) : resolve();
    check();
  })`);
  assert.equal(downloads, 0);
  await tap("#ime");
  await type("first draft");
  await cdp("Network.setBlockedURLs", { urls: [] });
  await read('window.dispatchEvent(new Event("online"))');
  await chatReady(read, frame);
  assert.equal(await read('document.getElementById("ime").value'), "first draft");
  assert.equal(downloads, 1);
});

pageTest("the built invitation waits for a tap, then accepts typing before guest creation finishes", { timeout: 30000 }, async t => {
  // The fictional join_link in protocol_vectors.json has a frozen v1 card.
  // This fixture seals the same jv_join_link() card with join_card_v2
  // and a distinct test nonce, jv_seed(25).slice(0, 24).
  const vectors = new URL("../../../vectors/protocol_vectors.json", import.meta.url);
  const { s, lookup } = JSON.parse(readFileSync(vectors)).join_link;
  const card = readFileSync(new URL("join-card-v2.b64", import.meta.url), "utf8").trim();
  const html = file("join.html").toString();
  const files = new Set(["/join.html", ...assets(html)]);
  const guest = Promise.withResolvers();
  const hold = Promise.withResolvers();
  const requests = [], calls = [];
  let preview;
  const { open, read, tap, type, frame } = await browser(t, async (req, res) => {
    requests.push(req.url);
    if (!req.url.startsWith("/api/")) return serveRelease(req, res, files);
    calls.push(req.method + " " + req.url);
    if (req.url === "/api/v1/join-links/lookup") {
      preview = await json(req);
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ state: "open", card_b64: card, inviter_account_type: "guest" }));
    }
    if (req.url === "/api/v1/auth/guest") {
      guest.resolve((await json(req)).lookup_key_b64 === lookup);
      await hold.promise;
    }
    res.writeHead(503).end();
  });
  try {
    await open(390, "/join#" + s);
    await chatReady(read, frame);
    assert.equal(await read("location.hash"), "");
    assert.deepEqual(preview, { lookup_key_b64: lookup });
    assert(!await read("!!document.querySelector('#app.front') || document.getElementById('home-actions').checkVisibility()"));
    assert.equal(await read("document.querySelector('#offer summary')?.innerText"), "Agree on the API of the billing page");
    assert(await read("document.querySelector('#offer #join-note')?.checkVisibility()"));
    assert.deepEqual(calls, ["POST /api/v1/join-links/lookup"]);
    await tap("#chat-dialog.join button.primary", null, 8, true);
    await type("春");
    assert(await guest.promise);
    await frame();
    assert.deepEqual(await read("[document.activeElement.id, document.getElementById('ime').value]"), ["ime", "春"]);
    assert.deepEqual(calls, ["POST /api/v1/join-links/lookup", "POST /api/v1/auth/guest"]);
    const core = asset(html, "link_web_app.wasm");
    assert.equal(requests.filter(path => path === core).length, 1);
    assert(!requests.includes(asset(html, "link_web_pair.wasm")));
    assert(!requests.some(path => path.includes(s) || path.includes(lookup)));
  } finally {
    hold.resolve();
  }
});

pageTest("an invitation survives retrying the download and then the store in place", { timeout: 30000 }, async t => {
  const html = file("index.html").toString();
  const files = new Set(["/index.html", "/join.html", ...assets(html)]);
  const core = asset(html, "link_web_app.wasm");
  const { s, lookup } = JSON.parse(readFileSync(new URL("../../../vectors/protocol_vectors.json", import.meta.url))).join_link;
  const card = readFileSync(new URL("join-card-v2.b64", import.meta.url), "utf8").trim();
  const calls = [];
  let pages = 0, downloads = 0;
  const { open, read, tap, frame, cdp } = await browser(t, async (req, res) => {
    if (req.url === "/join") pages++;
    if (req.url === core && ++downloads === 1) return res.writeHead(503).end();
    if (!req.url.startsWith("/api/")) return serveRelease(req, res, files);
    calls.push([req.url, await json(req)]);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ state: "open", card_b64: card, inviter_account_type: "guest" }));
  });
  await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: "en" });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    if (location.pathname === "/join") {
      const open = indexedDB.open.bind(indexedDB);
      window.opens = 0;
      indexedDB.open = (...args) => ++opens < 3 ? {} : open(...args);
      const set = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => {
        if (delay !== 4000) return set(fn, delay, ...args);
        window.expireOpen = () => fn(...args);
      };
    }
  ` });
  const button = () => read(`new Promise(resolve => {
    const check = () => document.getElementById("boot-r").checkVisibility() ? resolve() : requestAnimationFrame(check);
    check();
  })`);
  await open(390, "/join#" + s);
  await button();
  assert.equal(await read("opens"), 1);
  await read("window.expireOpen?.()");
  assert.equal(await read("opens"), 2, "a second open even while waiting for the core");
  await read("expireOpen()");
  await tap("#boot-r");
  await button();
  assert.deepEqual([pages, downloads, calls], [1, 2, []]);
  assert.deepEqual(await read(`[opens, location.hash, document.getElementById("app").inert,
    document.getElementById("boot-et").innerText, document.getElementById("boot-clear").hidden]`),
    [2, "", true, shellWords.en.inviteHere, true]);
  await tap("#boot-r");
  await chatReady(read, frame);
  assert.deepEqual([pages, downloads, await read("opens")], [1, 2, 3]);
  assert.deepEqual(calls, [["/api/v1/join-links/lookup", { lookup_key_b64: lookup }]]);
  assert(await read('!!document.querySelector("#chat-dialog[open]")'));
});

pageTest("a second click cannot clear an unreadable store under the new warning", { timeout: 30000 }, async t => {
  const { open, read, key, frame, cdp } = await browser(t, ({ url }, res) => {
    const type = url === "/" ? "text/html" : url.endsWith(".css") ? "text/css" :
      url.endsWith(".wasm") ? "application/wasm" : url.endsWith("js") ? "text/javascript" : null;
    if (!type || (url !== "/" && !/^\/assets\/[a-f0-9]{16}\/[\w.-]+$/.test(url))) return res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": type,
      "Content-Security-Policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'",
    });
    res.end(file(url === "/" ? "index.html" : url));
  });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.deletes = 0;
    Object.defineProperty(window, "indexedDB", { value: {
      open() { throw new Error("unreadable store"); },
      deleteDatabase() { deletes++; throw new Error("keep the test page open"); },
    } });
  ` });
  await open(390);
  await read(`new Promise(resolve => {
    const check = () => document.querySelector("#boot-clear").hidden ? requestAnimationFrame(check) : resolve();
    check();
  })`);
  // The replacement can receive a new click count at the very same point.
  await read(`{
    for (const id of ["boot-clear", "boot-clear-confirm"]) {
      const b = document.getElementById(id);
      b.focus();
      b.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
      b.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 247, clientY: 473, detail: 1 }));
    }
  }`);
  await frame();
  assert.deepEqual(await read("[deletes, document.activeElement.id]"), [0, "boot-clear-cancel"]);
  await key("Enter", 13);
  await read('document.querySelector("#boot-clear-confirm").click()');
  await frame();
  assert.deepEqual(await read("[deletes, document.activeElement.id]"), [0, "boot-r"]);
  await read('document.querySelector("#boot-clear").click()');
  await key("Tab", 9);
  assert.equal(await read("document.activeElement.id"), "boot-clear-confirm");
  await key("Enter", 13);
  await frame();
  assert.equal(await read("deletes"), 1);
});

pageTest("an invitation gives feedback before either chat download finishes", { timeout: 30000 }, async t => {
  const language = "ja";
  const words = shellWords[language];
  const held = Promise.withResolvers();
  const retrying = Promise.withResolvers();
  const requests = [];
  const { open, read, cdp, tap } = await browser(t, async ({ url }, res) => {
    requests.push(url);
    if (url.endsWith(".mjs?retry=1")) {
      await retrying.promise;
      return res.writeHead(503).end();
    }
    if (url.endsWith(".wasm") || url.endsWith(".mjs")) {
      await held.promise;
      return res.writeHead(503).end();
    }
    const type = url === "/join" ? "text/html" : url.endsWith(".css") ? "text/css" :
      url.endsWith(".js") ? "text/javascript" : null;
    if (!type) return res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": type + "; charset=utf-8",
      "Content-Security-Policy": "default-src 'self'",
    });
    res.end(file(url === "/join" ? "join.html" : url));
  });
  await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: language });
  try {
    await open(390, "/join#example-invitation");
    assert.deepEqual(await read(`[location.hash, document.documentElement.lang,
      document.getElementById("boot-et").innerText, document.getElementById("boot").checkVisibility(),
      getComputedStyle(document.getElementById("app")).visibility, document.getElementById("boot-r").hidden]`),
      ["", words.htmlLang, words.openingLink, true, "hidden", true]);
    assert(!requests.some(url => url.includes("example-invitation")));
  } finally {
    held.resolve();
  }
  // The pending notice must give way to a real retry if the module fails.
  assert.deepEqual(await read(`new Promise(resolve => {
    const button = document.getElementById("boot-r");
    const check = () => {
      if (button.hidden) return requestAnimationFrame(check);
      resolve([document.getElementById("boot-et").textContent, button.innerText]);
    };
    check();
  })`), [words.loadErrTitle, words.reload]);
  try {
    await tap("#boot-r");
    assert.deepEqual(await read(`[document.getElementById("boot-et").innerText,
      document.getElementById("boot-r").hidden, document.getElementById("boot").matches(".retry")]`),
      [words.openingLink, true, false]);
  } finally {
    retrying.resolve();
  }
  assert.equal(requests.filter(path => path.endsWith("/boot-ja.mjs")).length, 1);
  assert.equal(requests.filter(path => path.endsWith("/room.mjs")).length, 1);
  assert.equal(requests.filter(path => path.endsWith(".wasm")).length, 1);
});

async function controlStartupTimeout(cdp) {
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    const set = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => {
      if (delay !== 8000 || window.expireScript) return set(fn, delay, ...args);
      window.expireScript = () => fn(...args);
    };
  ` });
}

// Hold one of the files needed to open the chat. Imports cannot report progress or
// be cancelled. Both responses may eventually run, in either order.
for (const [path, scenario, attempts, first, pairing, fileName = "boot-en.mjs"] of [
  ["/", "retry", 2, 1],
  ["/join", "original", 2, 0],
  ["/pair", "no click", 1, 0, "scan"],
  ["/pair", "show a code", 2, 1, "show"],
  ["/pair", "no code on a phone", 1, 0, "phone"],
  ["/join", "after two errors", 3, 2],
  ["/", "chat retry", 2, 1, null, "room.mjs"],
  ["/join", "chat after two errors", 3, 2, null, "room.mjs"],
]) {
  pageTest(path + " opens once when a slow startup script arrives (" + scenario + ")", { timeout: 30000 }, async t => {
    const html = file("index.html").toString();
    const files = new Set(["/index.html", "/join.html", "/pair.html", ...assets(html)]);
    const script = asset(html, fileName);
    const others = ["room.mjs", "boot-en.mjs"].filter(name => name !== fileName)
      .map(name => asset(html, name));
    const fetched = [];
    const core = asset(html, "link_web_app.wasm");
    const { s, lookup } = JSON.parse(readFileSync(new URL("../../../vectors/protocol_vectors.json", import.meta.url))).join_link;
    const card = readFileSync(new URL("join-card-v2.b64", import.meta.url), "utf8").trim();
    const gates = Array.from({ length: attempts }, () => Promise.withResolvers());
    const received = gates.map(() => Promise.withResolvers());
    const scripts = [], calls = [];
    let cores = 0, pages = 0;
    const { open, read, tap, type, frame, cdp, navigation } = await browser(t, async (req, res) => {
      if (req.url === core) cores++;
      if (req.url === path) pages++;
      if (others.some(url => req.url.startsWith(url))) fetched.push(req.url);
      if (req.url.startsWith(script)) {
        const n = scripts.push(req.url) - 1;
        if (!gates[n]) return res.writeHead(500).end();
        received[n].resolve();
        if (await gates[n].promise === 503) return res.writeHead(503).end();
      }
      if (req.url.startsWith("/v2/ws?")) return res.writeHead(503).end();
      if (!req.url.startsWith("/api/")) return serveRelease(req, res, files);
      calls.push([req.url, await json(req)]);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ state: "open", card_b64: card, inviter_account_type: "guest" }));
    });
    await cdp("Network.setUserAgentOverride", { userAgent: "Chrome", acceptLanguage: "en" });
    await controlStartupTimeout(cdp);
    try {
      if (path !== "/") await watchSite(cdp);
      const writable = path === "/" || pairing === "phone";
      if (pairing === "phone") await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
      const link = path === "/join" ? "/join#" + s : pairing === "scan" ? "/pair#unused" : path;
      // A module preload can hold the load event. The editor must work
      // even while the document is still interactive.
      const parsed = navigation("Page.domContentEventFired");
      const loaded = open(pairing === "show" ? 1280 : 390, link);
      await Promise.race([parsed, loaded]);
      await frame();
      await received[0].promise;
      const editor = 'document.getElementById("ime")';
      const hidden = 'document.getElementById("boot-r").hidden';
      const visible = editor + ".checkVisibility({ visibilityProperty: true })";
      assert.equal(await read("location.hash"), "");
      assert(await read(hidden));
      assert.equal(await read(visible), writable, "the first paint agrees with the eventual destination");
      if (writable) {
        await tap("#ime");
        await type("first draft");
        await read(editor + '.setSelectionRange(1, 5, "backward")');
      }
      const bottom = await read(editor + ".getBoundingClientRect().bottom");
      // Only the file we deliberately stalled should still be pending
      // when the eight-second clock runs out.
      await read(`new Promise(resolve => {
        const check = () => ${JSON.stringify(others)}.every(path =>
          performance.getEntriesByName(location.origin + path).length) ? resolve(true) : requestAnimationFrame(check);
        check();
      })`);
      await frame();
      await read("window.expireScript?.()");
      assert(!await read(hidden), "offer an in-page retry after eight seconds without the script");
      assert.equal(await read(editor + ".getBoundingClientRect().bottom"), bottom);
      assert.equal(await read('document.getElementById("boot-r").innerText'), shellWords.en.reload);
      assert.equal(await read('document.getElementById("boot-et").innerText'),
        writable ? "" : shellWords.en.openingLink);
      assert.equal(await read(visible), writable);
      assert.deepEqual(scripts, [script]);
      if (attempts > 1) {
        await tap("#boot-r");
        await received[1].promise;
        assert(await read(hidden));
        assert.deepEqual(scripts, [script, script + "?retry=1"]);
      }
      if (attempts === 3) {
        // A failed retry still leaves the original download a chance.
        // Wait for the visible result of each failure. Importing the failed
        // URL again can start another request and take the next retry's slot.
        const heading = 'document.getElementById("boot-et").innerText';
        for (const n of [1, 0]) {
          const change = n ? hidden : heading;
          const before = await read(change);
          gates[n].resolve(503);
          do { await frame(); } while (await read(change) === before);
          assert(!await read(hidden));
          assert.equal(await read(heading), n ? shellWords.en.openingLink : shellWords.en.loadErrTitle);
        }
        await tap("#boot-r");
        await received[2].promise;
        assert.equal(scripts[2], script + "?retry=2");
      }
      gates[first].resolve();
      await chatReady(read, frame);
      if (scripts.length === 2) {
        gates[1 - first].resolve();
        await read(`import(${JSON.stringify(scripts[1 - first])}).then(() => true)`);
        await frame();
      }
      await loaded;
      assert.equal(await read('performance.getEntriesByName("composer-mounted").length'), 1);
      assert.equal(await read('performance.getEntriesByName("chat-ready").length'), 1);
      assert.deepEqual(await read('[document.getElementById("boot").hidden, location.hash]'), [true, ""]);
      assert.equal(pages, 1);
      assert.equal(cores, 1);
      assert.equal(scripts.length, attempts);
      assert.deepEqual(fetched.sort(), others.sort());
      if (path !== "/") assert.deepEqual(await read("uncovered"), []);
      assert.deepEqual(calls, path === "/join" ? [["/api/v1/join-links/lookup", { lookup_key_b64: lookup }]] : []);
      if (writable) {
        assert.deepEqual(await read(`(box => [box.value, box.selectionStart, box.selectionEnd,
          box.selectionDirection])(${editor})`), ["first draft", 1, 5, "backward"]);
      } else {
        assert(await read('!!document.querySelector("#chat-dialog[open]")'));
      }
    } finally {
      for (const gate of gates) gate.resolve();
    }
  });
}

pageTest("a chat kept only under a second account never shows the site on the way in", { timeout: 30000 }, async t => {
  const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
  const { open, cdp, read, frame, tap } = await browser(t, (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url === "/store.mjs") {
      return res.writeHead(200, { "Content-Type": "text/javascript" })
        .end(readFileSync(new URL("../web/store_core.mjs", import.meta.url)));
    }
    if (req.url.startsWith("/api/")) return res.writeHead(503).end();
    return serveRelease(req, res, files);
  });
  await open(390, "/blank");
  assert(await read(`(async () => {
    const store = await import("/store.mjs");
    const db = await store.openStoreDb(indexedDB);
    await store.claimOwner(db, "sample");
    const channel = { channel_id: "b", peer_user_id: "peer", peer_name: "Maya", peer_account_type: "guest" };
    const text = JSON.stringify({ v: 3, user_id: "reader", session_token: "offline",
      session_expires_at_ms: Date.now() + 86400000, channels: [channel], messages_kept: 1 });
    const message = { channel_id: "b", seq: 1, epoch_id: 1, body: "From the second account", sent_at_ms: 1000,
      sender_kind: "human", speaker_role: "peer_human", owner_known: true, owner_name: "Maya" };
    const parts = new Map([[0, JSON.stringify([message])]]);
    const saved = await store.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[1, { text, count: 1, parts }]]);
    db.close();
    return saved.ok && !localStorage.length;
  })()`));
  await watchSite(cdp);
  await open(390);
  await chatReady(read, frame);
  assert(!await read('document.getElementById("chat-list").open'));
  await tap("#history");
  assert(await read('document.querySelector("#chat-list[open] #rooms").innerText.includes("From the second account")'));
  assert.deepEqual(await read("uncovered"), []);
});

pageTest("a second device waits for the invitation and an idle turn before loading the rest of the core", { timeout: 30000 }, async t => {
  const html = file("join.html").toString();
  const files = new Set(["/join.html", ...assets(html)]);
  const pair = asset(html, "link_web_pair.wasm");
  const { s } = JSON.parse(readFileSync(new URL("../../../vectors/protocol_vectors.json", import.meta.url))).join_link;
  const card = readFileSync(new URL("join-card-v2.b64", import.meta.url), "utf8").trim();
  const kept = JSON.parse(readFileSync(new URL("two-devices.json", import.meta.url)));
  Object.assign(kept, { session_token: "offline", session_expires_at_ms: Date.now() + 86400000 });
  const lookup = Promise.withResolvers(), preview = Promise.withResolvers(), written = Promise.withResolvers();
  const requests = [];
  const { open, read, frame, cdp } = await browser(t, async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html>");
    if (req.url === "/store.mjs") {
      return res.writeHead(200, { "Content-Type": "text/javascript" })
        .end(readFileSync(new URL("../web/store_core.mjs", import.meta.url)));
    }
    if (req.url === "/api/v1/join-links/lookup") {
      lookup.resolve();
      await preview.promise;
      return res.writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify({ state: "open", card_b64: card, inviter_account_type: "guest" }));
    }
    if (req.url === "/api/v1/me/own-state") {
      requests.push(req.method);
      if (req.method === "GET") return res.writeHead(404).end('{"code":"not_found"}');
      written.resolve();
      return res.writeHead(200).end('{"seq":1}');
    }
    if (req.url.startsWith("/api/")) return res.writeHead(503).end();
    if (req.url === pair) requests.push("core");
    return serveRelease(req, res, files);
  });
  await open(1280, "/blank");
  await read(`(async () => {
    const store = await import("/store.mjs");
    const db = await store.openStoreDb(indexedDB);
    try {
      await store.claimOwner(db, "sample");
      const text = ${JSON.stringify(JSON.stringify(kept))};
      const saved = await store.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[0, { text, count: 0, parts: [] }]]);
      if (!saved.ok) throw Error("Could not save the test state");
    } finally { db.close(); }
  })()`);
  // Complete authentication while the chat is still covered by the invitation.
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.idle = [];
    window.requestIdleCallback = callback => idle.push(callback);
    window.connected = Promise.withResolvers();
    window.WebSocket = class {
      static OPEN = 1;
      readyState = 1;
      constructor() { queueMicrotask(() => this.onopen()); }
      send(text) {
        if (JSON.parse(text).type === "auth") queueMicrotask(() => {
          this.onmessage({ data: '{"type":"auth_ok"}' });
          connected.resolve();
        });
      }
      close() {}
    };
  ` });
  try {
    await open(1280, "/join#" + s);
    await lookup.promise;
    await read("connected.promise");
    await frame();
    assert.equal(await read('performance.getEntriesByName("chat-ready").length'), 0);
    assert.equal(await read("idle.length"), 0);
    assert.deepEqual(requests, []);
  } finally { preview.resolve(); }
  await chatReady(read, frame);
  assert.deepEqual(requests, []);
  await read("idle.shift()()");
  await written.promise;
  assert.deepEqual(requests, ["core", "GET", "PUT"]);
  await read("new Promise(resolve => setTimeout(resolve, 2100))");
  assert.equal(await read("idle.length"), 0, "an uncached sync needs no speculative QR download");
});

pageTest("a returning user sees the blank app shell on frame 0 with zero jump or landing flash", async t => {
  const sample = (read) => read(`(() => {
    const ime = document.getElementById("ime").getBoundingClientRect();
    const list = document.getElementById("chat-list");
    const listRect = list.getBoundingClientRect();
    const title = document.getElementById("blank-title");
    const listTitle = document.getElementById("list-title");
    return {
      bg: getComputedStyle(document.body).backgroundColor,
      listVisible: list.checkVisibility({ visibilityProperty: true }),
      listWidth: listRect.width,
      listTitleX: listTitle.getBoundingClientRect().x,
      listBrandHidden: document.getElementById("list-brand").hidden,
      inert: ["chat-bar", "home-actions", "chat-list"].map(id => document.getElementById(id).inert),
      imeInert: document.getElementById("ime").inert,
      ime: { x: ime.x, y: ime.y, width: ime.width, height: ime.height },
      blankTitle: title.textContent,
      blankTitleVisible: title.checkVisibility({ visibilityProperty: true }),
      htmlClasses: document.documentElement.className,
      uncovered: [...window.uncovered],
    };
  })()`);
  for (const [width, height, collapsed] of [[1280, 820, 0], [1280, 820, 1], [390, 844, 0]]) {
    const { cdp, open, read, frame, mount, ready } = await holdHome(t);
    await open(width, "/blank");
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 768, deviceScaleFactor: 1 });
    await read(`(async () => {
      const store = await import("/store.mjs");
      const db = await store.openStoreDb(indexedDB);
      await store.claimOwner(db, "sample");
      const text = JSON.stringify({ v: 3, user_id: "reader", session_token: "offline",
        session_expires_at_ms: Date.now() + 86400000, channels: [{ channel_id: "a", peer_user_id: "peer",
          peer_name: "Maya", peer_account_type: "guest" }], messages_kept: 0 });
      const saved = await store.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[0, { text, count: 0, parts: [] }]]);
      db.close();
      if (!saved.ok) throw Error("Could not save the test state");
      localStorage.setItem("ml_web_layout", JSON.stringify({ hasRooms: 1, collapsed: ${collapsed} }));
    })()`);
    await watchSite(cdp);
    await open(width);
    await frame();
    const first = await sample(read);
    await mount();
    await frame();
    const mounted = await sample(read);
    await ready();
    await frame();
    const settled = await sample(read);
    t.diagnostic(JSON.stringify({ width, height, collapsed, first, mounted, settled }));
    assert.deepEqual(first.uncovered, [], `${width} c=${collapsed}: frame 0 uncovered site`);
    assert.deepEqual(mounted.uncovered, [], `${width} c=${collapsed}: mounted uncovered site`);
    assert.deepEqual(settled.uncovered, [], `${width} c=${collapsed}: settled uncovered site`);
    assert.equal(settled.bg, first.bg, `${width} c=${collapsed}: background changed`);
    assert.equal(mounted.bg, first.bg, `${width} c=${collapsed}: mounted background changed`);
    const expectSidebar = width >= 768 && !collapsed;
    assert.equal(first.listVisible, expectSidebar, `${width} c=${collapsed}: frame 0 sidebar visibility`);
    assert.equal(settled.listVisible, expectSidebar, `${width} c=${collapsed}: settled sidebar visibility`);
    if (expectSidebar) {
      assert(Math.abs(first.listWidth - 280) <= 1, `${width}: frame 0 sidebar width ${first.listWidth}`);
      assert(Math.abs(settled.listWidth - first.listWidth) <= 1, `${width}: sidebar width jumped ${first.listWidth} -> ${settled.listWidth}`);
      assert.equal(first.listBrandHidden, false, `${width}: frame 0 list-brand must be visible`);
      assert(Math.abs(settled.listTitleX - first.listTitleX) <= 1,
        `${width}: #list-title.x jumped ${first.listTitleX} -> ${settled.listTitleX}`);
    }
    assert.deepEqual(first.inert, [true, true, true], `${width} c=${collapsed}: returning controls must be inert before ready`);
    assert.equal(first.imeInert, false, `${width} c=${collapsed}: #ime must stay editable`);
    assert.deepEqual(settled.inert, [false, false, false], `${width} c=${collapsed}: controls must be released on ready`);
    assert(first.blankTitleVisible && settled.blankTitleVisible, `${width} c=${collapsed}: blank title visible`);
    assert.equal(settled.blankTitle, first.blankTitle, `${width} c=${collapsed}: blank title changed`);
    for (const [label, snap] of [["mounted", mounted], ["settled", settled]]) {
      for (const k of ["x", "y", "width"]) {
        assert(Math.abs(snap.ime[k] - first.ime[k]) <= 1,
          `${width} c=${collapsed} ${label}: #ime.${k} jumped ${first.ime[k]} -> ${snap.ime[k]}`);
      }
    }
  }
});

pageTest("an empty database with 0 rooms reserves the landing composer instead of dropping to the bottom", async t => {
  const { cdp, open, read, frame, mount, ready } = await holdHome(t);
  await open(390, "/blank");
  await read(`(async () => {
    const store = await import("/store.mjs");
    const db = await store.openStoreDb(indexedDB);
    await store.claimOwner(db, "sample");
    db.close();
  })()`);
  await watchSite(cdp);
  await open(390);
  await frame();
  const before = await read('document.getElementById("ime").getBoundingClientRect().toJSON()');
  const reserve = await read('document.getElementById("app").classList.contains("reserve")');
  assert.equal(reserve, true, "0-room database must reserve landing editor");
  assert(before.bottom < 700, `composer dropped to bottom: ${JSON.stringify(before)}`);
  await mount();
  await frame();
  await ready();
  await frame();
  assert.deepEqual(await read('document.getElementById("app").classList.contains("front")'), true);
});

pageTest("a returning user typing before mount and before ready keeps draft and stays centered", async t => {
  for (const stage of ["before-mount", "before-ready"]) {
    const { cdp, open, read, frame, type, mount, ready } = await holdHome(t);
    await open(1280, "/blank");
    await read(`(async () => {
      const store = await import("/store.mjs");
      const db = await store.openStoreDb(indexedDB);
      await store.claimOwner(db, "sample");
      const text = JSON.stringify({ v: 3, user_id: "reader", session_token: "offline",
        session_expires_at_ms: Date.now() + 86400000, channels: [{ channel_id: "a", peer_user_id: "peer",
          peer_name: "Maya", peer_account_type: "guest" }], messages_kept: 0 });
      const saved = await store.saveEncryptedState(db, "sample", crypto.subtle, crypto, [[0, { text, count: 0, parts: [] }]]);
      db.close();
      if (!saved.ok) throw Error("Could not save the test state");
      localStorage.setItem("ml_web_layout", JSON.stringify({ hasRooms: 1, collapsed: 0 }));
    })()`);
    await watchSite(cdp);
    await open(1280);
    await frame();
    if (stage === "before-mount") {
      await read('document.getElementById("ime").focus()');
      await type("hello");
      await mount();
    } else {
      await mount();
      await read('document.getElementById("ime").focus()');
      await type("hello");
    }
    await frame();
    await ready();
    await frame();
    assert.equal(await read('document.getElementById("ime").value'), "hello", `${stage}: draft kept`);
    assert.equal(await read('document.getElementById("conversation").classList.contains("blank")'), true, `${stage}: stays centered`);
    assert.deepEqual(await read("uncovered"), [], `${stage}: 0 frames uncovered`);
  }
});

describe("Built pages", { concurrency: 2 }, () => {
  for (const args of pageTests) test(...args);
});
