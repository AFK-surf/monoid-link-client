import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { makeTransport } from "./transport.mjs";

const utf8 = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

// Exercise the actual imports and exports with WebAssembly.Memory, including
// i64 pointers and a fresh buffer after memory.grow.
function fixture(t) {
  const memory = new WebAssembly.Memory({ initial: 4 });
  const calls = [];
  const errors = [];
  const f = { memory, calls, errors, allowed: true };
  let off = 16;
  function put(value) {
    const data = typeof value === "string" ? utf8.encode(value) : value;
    const ptr = off;
    off += data.length;
    new Uint8Array(memory.buffer, ptr, data.length).set(data);
    return [BigInt(ptr), data.length];
  }
  const get = (ptr, len) => decoder.decode(new Uint8Array(memory.buffer, ptr, len));
  function input(len) {
    imp.ml_web_read(0n, len);
    return get(0, len);
  }
  function op(kind, arg = "") {
    off = 16;
    const [kp, kn] = put(kind), [ap, an] = put(arg);
    imp.ml_web_op(kp, BigInt(kn), ap, BigInt(an));
  }
  const wasm = {
    memory,
    ml_web_start() {},
    ml_web_receive: n => calls.push(["post", JSON.parse(input(n))]),
    ml_web_command: n => calls.push(["command", JSON.parse(input(n))]),
    ml_web_http_done: (id, status, n) => calls.push(["http", id, status, input(n)]),
    ml_web_ws_opened: id => calls.push(["open", id]),
    ml_web_ws_text: (id, n) => calls.push(["text", id, input(n)]),
    ml_web_ws_closed: (id, code, n) => calls.push(["close", id, code, input(n)]),
  };
  function http(id, method = "GET", body = "") {
    off = 16;
    return imp.ml_web_http_open(id, ...put(method), ...put("/api/v1/test"),
      ...put('{"Accept":"application/json"}'), ...put(body));
  }
  const transport = makeTransport((k, a) => {
    calls.push(["op", k, a]);
    f.onOp?.(k, a);
  }, () => f.allowed, { lang: "zh-TW", safari: true, onError: err => errors.push(err) });
  const imp = transport.web;
  t.after(() => {
    transport.close();
    assert.deepEqual(errors, []);
  });
  return Object.assign(f, { imp, wasm, op, http, put, get, transport, bind: () => transport.bind(wasm) });
}

test("startup and background posts run in order without a frame, even after an unknown event", async t => {
  const { wasm, transport, calls, op, bind } = fixture(t);
  transport.post({ t: "history" });
  transport.post({ t: "ws_wake" });
  transport.command({ t: "RefreshAll", a: [] });
  wasm.ml_web_start = (...args) => {
    assert.deepEqual(args, []);
    op("store_get");
    op("boot_take_hash");
  };
  assert.deepEqual(calls, []);
  bind();
  assert.deepEqual(calls, [
    ["op", "store_get", ""], ["op", "boot_take_hash", ""],
    ["post", { t: "history" }], ["post", { t: "ws_wake" }],
    ["command", { t: "RefreshAll", a: [] }],
  ]);
});

test("the header counts UTF-8 bytes and the core reads the original parts in account order", t => {
  const { wasm, imp, transport, get, bind, calls, memory } = fixture(t);
  const first = [JSON.stringify(["字🦉e\u0301", "a\nb", '"']), '["same"]'];
  const last = ['["next"]'];
  const read = n => {
    imp.ml_web_read(0n, n);
    return get(0, n);
  };
  wasm.ml_web_receive = n => {
    const header = JSON.parse(read(n));
    const size = text => utf8.encode(text).length;
    assert.deepEqual(header, {
      t: "store_get_ok", value: "me", parts: first.map(size),
      others: [{ at: 1, value: "empty", parts: [] }, { at: 3, value: "you", parts: last.map(size) }],
    });
    memory.grow(1);
    assert.deepEqual(header.parts.map(read), first);
    assert.deepEqual(header.others[1].parts.map(read), last);
    calls.push("read");
  };
  transport.post({
    t: "store_get_ok", value: "me", parts: first,
    others: [{ at: 1, value: "empty", parts: [] }, { at: 3, value: "you", parts: last }],
  });
  transport.command({ t: "RefreshAll", a: [] });
  bind();
  assert.deepEqual(calls, ["read", ["command", { t: "RefreshAll", a: [] }]]);
});

test("what a command brings about is handled in its gesture; posts from onOp wait until the Wasm call and its operations finish", t => {
  const f = fixture(t);
  const sample = "\uFEFF字🦉e\u0301\u0000".repeat(12000);
  f.wasm.ml_web_command = () => {
    f.op("news");
    f.memory.grow(4);
    f.op("ui", sample);
    f.calls.push("left Wasm");
  };
  f.onOp = kind => {
    if (kind === "news") f.transport.post({ t: "here", on: true });
  };
  f.bind();
  f.transport.command({ t: "LinkFor", a: ["room"] });
  assert.deepEqual(f.calls, [
    "left Wasm", ["op", "news", ""], ["op", "ui", sample], ["post", { t: "here", on: true }],
  ]);
});

test("raw UTF-8, large commands, language, platform and browser entropy use the current memory", t => {
  const { bind, imp, memory, get, calls, transport } = fixture(t);
  bind();
  assert.equal(imp.ml_web_lang(16n, 5), 0);
  assert.equal(get(16, imp.ml_web_lang(16n, 32)), "zh-TW");
  assert.equal(imp.ml_web_opened_in_safari(), 1);
  memory.grow(8);
  assert.equal(imp.ml_web_rand_fill(16n, 70000), 1);
  assert.equal(imp.ml_web_rand_fill(0n, 5), 0);
  const msg = { t: "SendMessage", a: ["room", "id", "🐦あ안녕\n\u0000".repeat(23000)] };
  transport.command(msg);
  assert.deepEqual(calls, [["command", msg]]);
});

test("HTTP preserves the signed body, error statuses and UTF-8 split across chunks", async t => {
  const { bind, http, memory, calls } = fixture(t);
  bind();
  const body = '{"say":"你好"}';
  const content = utf8.encode("\uFEFF🕊️🙂");
  const fetch = t.mock.method(globalThis, "fetch", () => new Response(new ReadableStream({
    start(out) {
      for (const byte of content) out.enqueue(Uint8Array.of(byte));
      out.close();
    },
  }), { status: 503 }));
  assert.equal(http(1, "POST", body), 1);
  assert.notEqual(http(1), 1);
  memory.grow(1);
  await setImmediate();
  const [path, init] = fetch.mock.calls[0].arguments;
  assert.equal(path, "/api/v1/test");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Accept, "application/json");
  assert.equal(init.credentials, "same-origin");
  assert.equal(init.cache, "no-store");
  assert.equal(init.redirect, "error");
  assert.deepEqual(init.body, utf8.encode(body));
  assert.deepEqual(calls, [["http", 1, 503, "\uFEFF🕊️🙂"]]);
});

test("cancel while reading or connecting drops late fetch results even when an id is reused", async t => {
  const { bind, imp, calls, http } = fixture(t);
  bind();
  const opening = Promise.withResolvers(), reading = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, "fetch", () => opening.promise);
  assert.equal(http(7), 1);
  imp.ml_web_http_cancel(7);
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
  fetch.mock.mockImplementation(() => ({ status: 200, arrayBuffer: () => reading.promise }));
  assert.equal(http(7), 1);
  await setImmediate();
  imp.ml_web_http_cancel(7);
  assert.equal(fetch.mock.calls[1].arguments[1].signal.aborted, true);
  fetch.mock.mockImplementation(() => new Response(null, { status: 204 }));
  assert.equal(http(7, "GET", "not sent"), 1);
  assert.equal(fetch.mock.calls[2].arguments[1].body, undefined);
  opening.resolve(new Response("stale"));
  reading.resolve(utf8.encode("stale").buffer);
  await setImmediate();
  assert.deepEqual(calls, [["http", 7, 204, ""]]);
});

test("what the browser says of the network is passed on, and no request is judged by it", async t => {
  const { bind, calls, http, imp } = fixture(t);
  bind();
  let online;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  t.after(() => delete navigator.onLine);
  assert.equal(imp.ml_web_offline(), 0);
  online = true;
  assert.equal(imp.ml_web_offline(), 0);
  online = false;
  assert.equal(imp.ml_web_offline(), 1);
  // It may be wrong, and a message may well be there whose answer was lost.
  t.mock.method(globalThis, "fetch", async () => { throw new Error("lost"); });
  assert.equal(http(1, "POST", "{}"), 1);
  await setImmediate();
  assert.deepEqual(calls, [["http", 1, 0, "lost"]]);
});

test("fetch rejection and a broken response each finish once with status zero", async t => {
  const { bind, calls, http } = fixture(t);
  bind();
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("offline"); });
  assert.equal(http(1), 1);
  await setImmediate();
  fetch.mock.mockImplementation(() => ({
    status: 200, arrayBuffer: async () => { throw new Error("broken"); },
  }));
  assert.equal(http(2), 1);
  await setImmediate();
  assert.deepEqual(calls, [["http", 1, 0, "offline"], ["http", 2, 0, "broken"]]);
});

function withSockets(t) {
  const f = fixture(t);
  const original = globalThis.WebSocket;
  const sockets = [];
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 0;
    sent = [];
    constructor(url) {
      if (url !== "wss://example.com/v1/ws") throw new Error("bad URL");
      sockets.push(this);
    }
    open() {
      this.readyState = 1;
      this.onopen();
    }
    send(text) { this.sent.push(text); }
    close(code) { this.closed = code; }
  };
  t.after(() => { globalThis.WebSocket = original; });
  f.bind();
  return Object.assign(f, {
    sockets,
    open: (id, url = "wss://example.com/v1/ws") => f.imp.ml_web_ws_open(id, ...f.put(url)),
    send: (id, text) => f.imp.ml_web_ws_send(id, ...f.put(text)),
  });
}

test("WS only delivers text after open, once in order, and ignores events from an old socket", t => {
  const { open, send, sockets, calls } = withSockets(t);
  assert.equal(open(5), 1);
  assert.notEqual(open(5), 1);
  const [ws] = sockets;
  const { onopen, onmessage, onclose, onerror } = ws;
  onmessage({ data: "early" });
  assert.notEqual(send(5, "early"), 1);
  ws.open();
  onopen();
  onmessage({ data: new ArrayBuffer(0) });
  onmessage({ data: "\uFEFF你好" });
  onmessage({ data: "next" });
  assert.equal(send(5, "🎤"), 1);
  assert.deepEqual(ws.sent, ["🎤"]);
  onclose({ code: 4401, reason: "auth_expired" });
  assert.equal(open(5), 1);
  sockets[1].open();
  onopen();
  onmessage({ data: "stale" });
  onerror();
  onclose({ code: 1000, reason: "stale" });
  sockets[1].onmessage({ data: "fresh" });
  assert.deepEqual(calls, [
    ["open", 5], ["text", 5, "\uFEFF你好"], ["text", 5, "next"],
    ["close", 5, 4401, "auth_expired"], ["open", 5], ["text", 5, "fresh"],
  ]);
});

test("WS pending close is silent, network error is terminal and an id can open again", t => {
  const { imp, open, send, sockets, calls } = withSockets(t);
  assert.notEqual(open(2, "invalid"), 1);
  assert.equal(open(2), 1);
  const { onopen, onclose } = sockets[0];
  imp.ml_web_ws_close(2);
  assert.equal(sockets[0].closed, 1000);
  assert.equal(open(2), 1);
  onopen();
  onclose({ code: 1006, reason: "old" });
  const late = sockets[1].onclose;
  sockets[1].onerror();
  late({ code: 1006, reason: "" });
  assert.equal(open(2), 1);
  sockets[2].open();
  sockets[2].send = () => { throw new Error("send failed"); };
  assert.notEqual(send(2, "ping"), 1);
  imp.ml_web_ws_close(2);
  assert.deepEqual(calls, [["close", 2, 0, "WebSocket connection failed"], ["open", 2]]);
});

test("ownership loss cancels HTTP and WS but reaches Pion even during a callback and close", async t => {
  const f = withSockets(t);
  const response = Promise.withResolvers();
  const fetch = t.mock.method(globalThis, "fetch", () => response.promise);
  assert.equal(f.http(1), 1);
  assert.equal(f.open(1), 1);
  const { onopen } = f.sockets[0];
  f.wasm.ml_web_command = () => f.op("ui", "event");
  f.onOp = () => {
    f.transport.command({ t: "stale" });
    f.allowed = false;
    f.transport.post({ t: "tab_taken_over" });
    f.transport.close();
    f.calls.push("left onOp");
  };
  f.transport.command({ t: "first" });
  assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
  assert.equal(f.sockets[0].closed, 1000);
  response.resolve(new Response("stale"));
  onopen();
  f.transport.command({ t: "ignored" });
  f.transport.post({ t: "ws_retry" });
  assert.notEqual(f.open(1), 1);
  assert.notEqual(f.http(1), 1);
  await setImmediate();
  assert.deepEqual(f.calls, [
    ["op", "ui", "event"], "left onOp", ["post", { t: "tab_taken_over" }],
  ]);
});

test("a store failure is still delivered when sending is disabled", t => {
  const f = withSockets(t);
  f.allowed = false;
  f.transport.command({ t: "ignored" });
  assert.notEqual(f.http(1), 1);
  assert.notEqual(f.open(1), 1);
  f.transport.post({ t: "store_get_err" });
  assert.deepEqual(f.calls, [["post", { t: "store_get_err" }]]);
});

test("a Wasm trap discards partial operations, closes the transport and reports the error once", t => {
  const f = withSockets(t);
  const error = new Error("trap");
  f.open(1);
  f.wasm.ml_web_command = () => {
    f.op("ui", "partial");
    throw error;
  };
  f.transport.command({ t: "first" });
  f.transport.command({ t: "second" });
  assert.equal(f.errors.shift(), error);
  assert.equal(f.sockets[0].closed, 1000);
  assert.deepEqual(f.calls, []);
});

test("a takeover before Wasm startup supersedes buffered work and is delivered exactly once", async t => {
  const f = fixture(t);
  f.transport.post({ t: "ws_wake" });
  f.transport.command({ t: "RefreshAll", a: [] });
  f.allowed = false;
  f.transport.post({ t: "tab_taken_over" });
  f.transport.post({ t: "tab_taken_over" });
  f.transport.close();
  f.bind();
  f.op("store_get");
  await Promise.resolve();
  assert.deepEqual(f.calls, [["post", { t: "tab_taken_over" }]]);
});
