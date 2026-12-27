// Exercise the built page, including its initial requests, before publishing it.
// node --test packages/link_web_app/tests/entry.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import { browser } from "../site/tests/chrome.mjs";
import worker from "../worker/src/index.ts";
import { locales } from "../site/locale.mjs";
import { pairWords } from "../site/pair-words.mjs";
import { shellWords } from "../site/shell-words.mjs";
import { makeTransport } from "../site/transport.mjs";

const dist = process.env.LINK_WEB_DIST || fileURLToPath(new URL("../dist/", import.meta.url));
const file = path => readFileSync(join(dist, path));
const limit = 300_000;

test("the invitation preview changes just the page title", () => {
  const home = file("index.html").toString();
  const invite = file("join.html").toString();
  assert.match(home, /<title>monoid\.link<\/title>/);
  assert.equal(invite, home.replace("<title>monoid.link</title>", "<title>有人邀你聊天</title>"));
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
    return { value, parts: [JSON.stringify(messages)] };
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

test("retrying a damaged QR encoder loads a new copy for the current code", { timeout: 30000 }, async t => {
  const html = file("index.html").toString();
  const encoder = asset(html, "link_web_qr.wasm");
  const files = new Set(["/index.html", ...assets(html)]);
  let attempts = 0;
  const { open, read } = await browser(t, (req, res) => {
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

// Only serve compressed files in this release. The Worker negotiates the
// encoding and applies the same headers as on a published page.
async function serveRelease({ url, headers }, res, files) {
  const ASSETS = {
    fetch(request) {
      const path = new URL(request.url).pathname;
      if (path.endsWith(".br") && files.has(path.slice(0, -3))) return new Response(file(path));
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

for (const [page, route, width, retry] of [
  ["index.html", "/", 390], ["join.html", "/join", 1280], ["index.html", "/", 390, true],
]) {
  const title = retry ? "a manual retry requests the same core and keeps the first character" :
    route + " keeps input during startup and stays within the download budget";
  test(title, { timeout: 30000 }, async t => {
    const html = file(page).toString();
    const early = asset(html, "wipe-hash.js");
    const core = asset(html, "link_web_app.wasm");

    // An opening loads one language, even though the release includes every translation.
    const common = ["/" + page, early, asset(html, "boot.css"), core];
    const icon = asset(html, "favicon.svg");
    const modules = locales.map(lang => asset(html, "boot-" + lang + ".mjs"));
    const dialogs = locales.map(lang => asset(html, "pair-" + lang + ".mjs"));
    const pairing = ["pair.css", "link_web_qr.wasm"].map(name => asset(html, name));
    const devices = ["devices.mjs", "devices.css"].map(name => asset(html, name));
    const sizes = new Map();
    for (const url of [...common, icon, ...modules, ...dialogs, ...pairing, ...devices]) {
      const encoded = file(url + ".br");
      assert(brotliDecompressSync(encoded).equals(file(url)), "Stale compressed file for " + url);
      sizes.set(url, encoded.length);
    }
    const shared = [...common, icon].reduce((sum, url) => sum + sizes.get(url), 0);
    for (const [i, script] of modules.entries()) {
      assert(!file(script).includes("__LINK_SHELL__"), "Unresolved startup label in " + script);
      assert(!file(script).includes(core), "Core updates must not invalidate " + script);
      const bytes = shared + sizes.get(script);
      const idle = sizes.get(dialogs[i]) + sizes.get(pairing[0]) + sizes.get(pairing[1]);
      t.diagnostic(script + " with page, styles, icon and core: " + bytes + " bytes, plus " + idle +
        " idle, total " + (bytes + idle) + " bytes (Brotli)");
      assert(bytes + idle <= limit, page + " and " + script + " need " + (bytes + idle) + " bytes, limit " + limit);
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
    const loaded = requests.filter(url => modules.includes(url));
    assert.equal(loaded.length, 1);
    assert(requests.filter(url => url === icon).length <= 1);
    // Headless Chrome may omit the tab icon. Always count it in the budget above.
    const expected = [...common, ...loaded];
    if (retry) expected.push(core);
    assert.deepEqual(requests.filter(url => url !== icon).sort(), expected.sort());

    // Keep an old tab open through an update. Once idle, even a complete
    // outage cannot prevent it from rendering a code with this release.
    if (width === 1280) {
      const files = [dialogs[modules.indexOf(loaded[0])], ...pairing];
      await read(`new Promise(resolve => {
        const check = () => window.idlePair ? resolve() : requestAnimationFrame(check);
        check();
      })`);
      assert(!requests.some(url => files.includes(url)));
      await read("window.idlePair()");
      assert(!requests.some(url => devices.includes(url)), "the device list loads only on demand");
      assert.deepEqual(requests.filter(url => files.includes(url)).sort(), files.sort());
      await cdp("Network.enable");
      await cdp("Network.setBlockedURLs", { urls: ["*/assets/*"] });
      await tap("#brand");
      await tap("#dialog-body button:nth-of-type(3)");
      await read(`new Promise(resolve => {
        const check = () => document.querySelector(".pair-code canvas") ? resolve() : requestAnimationFrame(check);
        check();
      })`);
      assert.deepEqual(requests.filter(url => files.includes(url)).sort(), files);
    }
  });
}

for (const scan of [false, true]) {
  const title = scan ? "scanning a new code" : "showing a new code";
  test(title + " after this device was removed", { timeout: 30000 }, async t => {
    const files = new Set(["/index.html", ...assets(file("index.html").toString())]);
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
    // The scanner must process even an invalid code and show its own error.
    await open(scan ? 390 : 1280, scan ? "/pair#invalid" : "/pair");
    await chatReady(read, frame);
    const shown = await read(`new Promise(resolve => {
      const end = performance.now() + 5000;
      const check = () => {
        if (performance.now() > end) return resolve(false);
        if (${scan ? 'document.getElementById("dialog-title").innerText === ' + JSON.stringify(pairWords("en").why_taken) :
          'document.querySelector(".pair-code canvas")'}) return resolve(true);
        requestAnimationFrame(check);
      };
      check();
    })`);
    assert(shown);
    assert(!await read("document.querySelector('#removed-here') !== null"));
    assert.equal(await read("location.hash"), "");
  });
}


test("the built invitation waits for a tap, then accepts typing before guest creation finishes", { timeout: 30000 }, async t => {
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
    assert(!requests.some(path => path.includes(s) || path.includes(lookup)));
  } finally {
    hold.resolve();
  }
});

test("a second click cannot clear an unreadable store under the new warning", { timeout: 30000 }, async t => {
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

test("an invitation gives feedback before either chat download finishes", { timeout: 30000 }, async t => {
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
  assert.equal(requests.filter(path => path.endsWith(".wasm")).length, 1);
});
