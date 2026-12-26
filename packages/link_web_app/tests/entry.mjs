// Exercise the built page, including its initial requests, before publishing it.
// node --test packages/link_web_app/tests/entry.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { browser } from "../site/tests/chrome.mjs";
import worker from "../worker/src/index.ts";
import { locales } from "../site/locale.mjs";
import { shellWords } from "../site/shell-words.mjs";

const dist = process.env.LINK_WEB_DIST || fileURLToPath(new URL("../dist/", import.meta.url));
const file = path => readFileSync(join(dist, path));
const limit = 300_000;

test("the invitation preview changes just the page title", () => {
  const home = file("index.html").toString();
  const invite = file("join.html").toString();
  assert.match(home, /<title>monoid\.link<\/title>/);
  assert.equal(invite, home.replace("<title>monoid.link</title>", "<title>有人邀你聊天</title>"));
});

for (const [page, route, width] of [["index.html", "/", 390], ["join.html", "/join", 1280]]) {
  test(route + " keeps input during startup and stays within the download budget", { timeout: 30000 }, async t => {
    const html = file(page).toString();
    const prefix = html.match(/<script src="(\/assets\/[a-f0-9]{16}\/)wipe-hash\.js"/)[1];
    const early = prefix + "wipe-hash.js";
    const core = file(early).toString().match(/\/assets\/[a-f0-9]{16}\/link_web_app\.wasm/)[0];
    const hash = createHash("sha256").update(file(core)).digest("hex").slice(0, 16);
    assert.equal(core, "/assets/" + hash + "/link_web_app.wasm");

    // An opening loads one language, even though the release includes every translation.
    const common = ["/" + page, early, prefix + "boot.css", core];
    const icon = prefix + "favicon.svg";
    const modules = locales.map(lang => prefix + "boot-" + lang + ".mjs");
    const sizes = new Map();
    for (const url of [...common, icon, ...modules]) {
      const encoded = file(url + ".br");
      assert(brotliDecompressSync(encoded).equals(file(url)), "Stale compressed file for " + url);
      sizes.set(url, encoded.length);
    }
    const shared = [...common, icon].reduce((sum, url) => sum + sizes.get(url), 0);
    for (const script of modules) {
      assert(file(script).includes(core), "Retry must use the same core URL in " + script);
      const bytes = shared + sizes.get(script);
      t.diagnostic(script + " with page, styles, icon and core: " + bytes + " bytes (Brotli)");
      assert(bytes <= limit, page + " and " + script + " need " + bytes + " bytes, limit " + limit);
    }

    const requests = [];
    const hold = Promise.withResolvers();
    // Let the page Worker negotiate the actual files. Only its static asset
    // binding is local. No request in this test needs an account or a relay.
    const ASSETS = {
      fetch(request) {
        const path = new URL(request.url).pathname;
        if (path.endsWith(".br") && sizes.has(path.slice(0, -3))) return new Response(file(path));
        return new Response(null, { status: 404 });
      },
    };
    const { open, read, tap, type, frame } = await browser(t, async ({ url, headers }, res) => {
      const path = url === route ? "/" + page : url;
      requests.push(path);
      if (!sizes.has(path)) return res.writeHead(404).end();
      if (path === core) await hold.promise;
      const req = new Request("http://127.0.0.1" + url, { headers });
      const reply = await worker.fetch(req, { ASSETS });
      const out = Object.fromEntries(reply.headers);
      // Apply an additional restriction to keep the test on loopback.
      out["content-security-policy"] = [out["content-security-policy"], "connect-src 'self'"];
      res.writeHead(reply.status, out);
      res.end(Buffer.from(await reply.arrayBuffer()));
    });
    try {
      await open(width, route);
      await tap("#ime");
      await type("K");
      assert.equal(await read('document.getElementById("ime").value'), "K");
      assert(requests.includes(core));
      assert.equal(await read('performance.getEntriesByName("chat-ready").length'), 0);
    } finally {
      hold.resolve();
    }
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
    assert.deepEqual(await read('[document.getElementById("ime").value, document.getElementById("send").disabled]'),
      ["K", false]);
    const loaded = requests.filter(url => modules.includes(url));
    assert.equal(loaded.length, 1);
    assert(requests.filter(url => url === icon).length <= 1);
    // Headless Chrome may omit the tab icon. Always count it in the budget above.
    assert.deepEqual(requests.filter(url => url !== icon).sort(), [...common, ...loaded].sort());
  });
}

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
