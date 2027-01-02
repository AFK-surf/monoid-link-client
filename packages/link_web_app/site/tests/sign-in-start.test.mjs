import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { browser, readDep, readJsx, rewriteImports, waitFor } from "./chrome.mjs";
import { channel } from "./chat-harness.mjs";

const source = name => readFile(new URL("../" + name, import.meta.url), "utf8");
const wasm = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0);
const second = "/assets/" + createHash("sha256").update(wasm).digest("hex").slice(0, 16) + "/pair.wasm";
const reply = "code=example%2b+%20%2F&state=ab%252Bc&state=&empty&extra=?";

// Serve the two entry scripts and the actual chat together. Replace just
// the core's ports, using a valid empty Wasm module for each download.
async function start(t, { fail = [], status = 503, hold, expected = reply, navigate = false } = {}) {
  const requests = [];
  const first = "/first.wasm";
  const app = await source("app.html");
  const html = (await source("index.html"))
    .replace("<!-- composer -->", () => app)
    .replace('<script src="/wipe-hash.js"', '<script data-room="/boot.mjs" data-boot-en="/words.mjs" data-core="' +
      first + '" data-pair-core="' + second + '" src="/early.js"');
  function script(res, js) {
    res.setHeader("Content-Type", "text/javascript");
    res.end(js);
  }
  const page = await browser(t, async ({ url, headers }, res) => {
    requests.push([url, headers.referer]);
    const path = url.split("?")[0];
    if (fail.includes(path)) {
      fail.splice(fail.indexOf(path), 1);
      return res.writeHead(status).end();
    }
    if (path === "/login") {
      if (navigate === "return") return res.writeHead(302, { Location: "/signed-in?" + reply }).end();
      return res.writeHead(200, { "Content-Type": "text/html" }).end("Local sign-in");
    }
    if (path === "/signed-in" || path === "/" || path === "/pair") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Referrer-Policy", "no-referrer");
      return res.end(html);
    }
    if (/^\/avatars\/(?:[0-9]|1[01])\.webp$/.test(path)) {
      res.setHeader("Content-Type", "image/webp");
      return res.end(await readFile(new URL(".." + path, import.meta.url)));
    }
    if (path === first || path === second) {
      if (path === second) await hold;
      res.setHeader("Content-Type", "application/wasm");
      return res.end(wasm);
    }
    if (path === "/early.js") {
      const early = (await source("early.mjs")).replace(/^import .*$/gm, "");
      return script(res, `
        window.record = { order: [], posts: [], assigned: [], mounted: Promise.withResolvers(),
          sent: Promise.withResolvers(), installed: Promise.withResolvers() };
        const instantiate = WebAssembly.instantiate;
        WebAssembly.instantiate = async (input, ports) => {
          const result = await instantiate(input, ports);
          if (ports.core) { record.order.push("installed"); record.installed.resolve(); }
          return result;
        };
        (() => {
          const pickShellLang = () => "en";
          const pairingInApp = () => false, detectOpenedInSafari = () => false;
          const readLayoutHint = () => null, placeReturning = () => {}, fillSiteFooter = () => {}, releaseReturningControls = () => {};
          document.currentScript.dataset.early = JSON.stringify({ en: ["en", "Opening", "Error", "Retry"] });
          ${early}
        })()`);
    }
    if (path === "/words.mjs") return script(res, `
      import { shellWords } from "./shell-words.mjs";
      export default { lang: "en", shell: shellWords.en };`);
    if (path === "/boot.mjs") {
      const boot = (await source("boot.mjs")).replace("location.assign(", "assign(");
      return script(res, `
        function assign(url) {
          record.assigned.push(url);
          if (${!!navigate}) {
            window.name += " assign";
            location.assign("/login");
          }
        }
        ${boot}`);
    }
    if (path === "/session.mjs") return script(res, `
      export function openSession({ onTaken }) {
        record.lock = onTaken;
        return { stop() {}, checkOwner() {} };
      }`);
    if (path === "/transport.mjs") return script(res, `
      export function makeTransport(handle) {
        record.handle = handle;
        record.ui = (t, ...a) => handle("ui", JSON.stringify({ t, a }));
        return {
          bind() { record.order.push("bind"); record.mounted.resolve(); },
          post(msg) { record.posts.push(msg); },
          command({t, a}) {
            if (t === "SignInBack") {
              record.exact = a.length === 1 && a[0] === ${JSON.stringify(expected)};
            }
            if (t === "PairYes") record.confirmed = a;
            record.order.push(t);
            record.sent.resolve();
          },
          close() {}
        };
      }`);
    if (path.startsWith("/@deps/") && path.endsWith(".mjs")) {
      const content = await readDep(path);
      if (content === null) return res.writeHead(404).end();
      res.setHeader("Content-Type", "text/javascript");
      return res.end(content);
    }
    if (/^\/[a-z\d-]+\.jsx$/.test(path)) {
      const content = await readJsx(path.slice(1)).catch(() => null);
      if (content === null) return res.writeHead(404).end();
      res.setHeader("Content-Type", "text/javascript");
      return res.end(content);
    }
    if (/^\/[a-z-]+\.(mjs|css)$/.test(path)) {
      res.setHeader("Content-Type", path.endsWith("css") ? "text/css" : "text/javascript");
      const content = await source(path.slice(1)).catch(() => null);
      if (content === null && path.endsWith(".mjs")) {
        const jsx = await readJsx(path.slice(1, -4) + ".jsx").catch(() => null);
        if (jsx !== null) return res.end(jsx);
      }
      if (content === null) return res.writeHead(404).end();
      return res.end(path.endsWith("mjs") ? rewriteImports(content) : content);
    }
    res.writeHead(404).end();
  });
  const wait = selector => waitFor(page.read, selector);
  async function ready(signIn = true) {
    await page.read("record.mounted.promise");
    await page.read(`record.handle("boot_take_hash"); if (${signIn}) record.ui("SignIn", "Out", "", false);
      record.handle("ready"); record.handle("ready")`);
    await page.frame();
  }
  return { ...page, ready, wait, requests };
}

test("a callback wins only once across boot and installation retries", { timeout: 20000 }, async t => {
  const { open, read, wait, ready, cdp, requests } = await start(t, { fail: ["/boot.mjs"] });
  await open(390, "/signed-in?" + reply + "#not-an-invitation");
  await wait("#boot-r:not([hidden])");
  assert.equal(await read("location.pathname + location.search + location.hash"), "/");
  await read('const retry = document.getElementById("boot-r"); retry.click(); retry.click()');
  await ready();
  await read("record.sent.promise");
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignInBack"]);
  assert(await read("record.exact"));
  assert.equal(await read('record.posts.find(m => m.t === "boot_hash").hash'), "");
  assert.equal(requests.filter(([p]) => p === second).length, 1);
  assert(!JSON.stringify(requests.slice(1)).includes("example"));
  const history = await cdp("Page.getNavigationHistory");
  assert(!history.entries.some(e => e.url.includes("example")));
  assert(!await read(`[new XMLSerializer().serializeToString(document), JSON.stringify(history.state),
    JSON.stringify(sessionStorage), JSON.stringify(localStorage), ...Object.values(window)]
    .some(s => typeof s === "string" && s.includes("example%2b"))`));
  await read('record.ui("SignIn", "In", "", false); record.handle("ready")');
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignInBack"]);
});

test("even an empty callback waits for the second half and survives retries", { timeout: 20000 }, async t => {
  const { open, read, wait, ready, tap, requests } = await start(t, {
    expected: "", fail: ["/first.wasm", second],
  });
  await open(1280, "/signed-in#unrelated");
  await wait("#boot-r:not([hidden])");
  await tap("#boot-r");
  await ready();
  await wait("#dialog-body button");
  assert.deepEqual(await read("record.order"), ["bind"]);
  await tap("#dialog-body button");
  await read("record.sent.promise");
  assert(await read("record.exact"));
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignInBack"]);
  assert.equal(requests.filter(([p]) => p === second).length, 2);
});

test("taking over a tab during installation invalidates the callback", { timeout: 20000 }, async t => {
  const slow = Promise.withResolvers();
  t.after(() => slow.resolve());
  const { open, read, wait, ready, frame } = await start(t, { hold: slow.promise });
  await open(390, "/signed-in?" + reply);
  await ready();
  await wait("#chat-dialog[open]");
  await read("record.lock()");
  slow.resolve();
  await read('record.handle("ready"); record.ui("OpenUrl", "https://example.com/")');
  await frame();
  assert.deepEqual(await read("[record.order, record.assigned]"), [["bind"], []]);
  assert(await read('!document.querySelector("#tab-lock").hidden'));
});

test("ordinary entry stays light and only absolute HTTPS addresses can leave the page", { timeout: 20000 }, async t => {
  const { open, read, ready, requests, tap } = await start(t);
  await open(1280, "/?" + reply);
  await ready(false);
  assert(!requests.some(([p]) => p === second));
  assert.deepEqual(await read("record.order"), ["bind"]);
  assert(await read('document.querySelector("#sign-in") === null'));
  await read('record.ui("SignIn", "Out", "", false)');
  await tap("#sign-in");
  await read("record.sent.promise");
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignIn"]);
  const to = "https://login.example.com/start?request=example%2b";
  await read(`for (const a of [null, {0: ${JSON.stringify(to)}}, [${JSON.stringify(to)}, "extra"]]) {
    record.handle("ui", JSON.stringify({t: "OpenUrl", a}));
  }`);
  for (const address of [null, 7, "http://example.org", "//example.org", "/any", "https:", "https:site",
    "https:///site", "https://bad host/", "https://a\\b", "https://a.\tb", "https://bad:port",
    "https://a/with space", "https://[", "javascript:void(0)", "data:,", to]) {
    await read(`record.ui("OpenUrl", ${JSON.stringify(address)})`);
  }
  assert.deepEqual(await read("record.assigned"), [to]);
});

test("incoming answers share one installation with device sync", { timeout: 20000 }, async t => {
  const slow = Promise.withResolvers();
  t.after(() => slow.resolve());
  const { open, read, wait, ready, tap, frame, requests } = await start(t, { hold: slow.promise });
  await open(1280);
  await ready();
  await read(`record.handle("second_half");
    record.ui("SignIn", "In", "", false);
    record.ui("Pair", "Rung", "123 456", true)`);
  await frame();
  assert(await read('document.querySelector("#ring") === null'));
  assert.deepEqual(await read("record.order"), ["bind"]);
  slow.resolve();
  await wait("#ring .pair-answers button:enabled");
  await tap("#ring .pair-answers button:last-child");
  await read(`record.ui("Pair", "Off");
    record.ui("SignIn", "Back", "", false);
    record.ui("Pair", "Code", "sample");
    record.ui("SignIn", "Rings", "", false)`);
  await wait("#dialog-body > .primary");
  await tap("#dialog-body > .primary");
  await tap(".pair-skip");
  await read('record.ui("Pair", "Ask", "003 456", true)');
  await wait(".pair-answers button:enabled");
  await tap(".pair-answers button:first-child");
  await read('record.ui("Pair", "Ask", "999 000", false)');
  await wait(".pair-answers button:enabled");
  await tap(".pair-answers button:last-child");
  assert.equal(requests.filter(([p]) => p === second).length, 1);
  assert.deepEqual(await read("record.order"), [
    "bind", "installed", "RingsOff", "PairShow", "PairStop", "PairNo", "PairYes",
  ]);
  assert.deepEqual(await read("record.confirmed"), ["999 000"]);
});

test("a stale sheet retry cannot bring back an earlier question", { timeout: 20000 }, async t => {
  const { open, read, ready, wait, frame } = await start(t, { fail: ["/pair.mjs"] });
  await open(390);
  await ready();
  await read(`record.ui("SignIn", "Rings", "", true);
    record.ui("Pair", "Ask", "003 456", true)`);
  await wait("#dialog-body > button.primary");
  await read(`window.retry = document.querySelector("#dialog-body > button.primary");
    record.ui("Pair", "Ask", "999 000", false)`);
  await wait(".pair-answers button:enabled");
  await read("retry.click()");
  await frame();
  assert.equal(await read('document.querySelector("#pair-check strong").textContent'), "999 000");
  assert.deepEqual(await read("record.order"), ["bind", "installed"]);
});

for (const leave of ["close", "pagehide", "invitation"]) {
  test("leaving before installation discards the callback via " + leave, { timeout: 20000 }, async t => {
    const slow = Promise.withResolvers();
    t.after(() => slow.resolve());
    const { open, read, wait, ready, frame, tap } = await start(t, { hold: slow.promise });
    await open(390, "/signed-in?" + reply);
    await ready();
    await wait("#chat-dialog[open]");
    if (leave === "close") await tap("#dialog-close");
    if (leave === "pagehide") await read('dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))');
    if (leave === "invitation") {
      await read('history.replaceState(null, "", "/#new"); dispatchEvent(new HashChangeEvent("hashchange"))');
    }
    slow.resolve();
    await read("record.installed.promise");
    await read('record.handle("ready")');
    await frame();
    assert.deepEqual(await read("record.order"), ["bind", "installed"]);
  });
}

test("touch sign-in and its redirect leave the focus ring for keyboard navigation", { timeout: 20000 }, async t => {
  const { open, read, ready, tap, cdp, navigation, wait, frame, key } = await start(t, { navigate: "return" });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await open(390);
  await ready();
  await tap("#sign-in", null, null, true);
  await read("record.sent.promise");
  const ring = () => read(`[...document.querySelectorAll("#chat-dialog:focus-visible, #chat-dialog :focus-visible")]
    .filter(n => getComputedStyle(n).outlineStyle !== "none").map(n => n.id)`);
  assert.deepEqual(await ring(), [], "touch");
  const redirected = navigation("Page.loadEventFired");
  await read(`record.ui("SignIn", "Going", "", false); record.ui("OpenUrl", "https://login.example.com/start")`);
  await redirected;
  await ready();
  await read("record.sent.promise");
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignInBack"]);
  assert(await read("record.exact"));
  await read(`record.ui("SignIn", "Back", "", false);
    record.ui("Pair", "Code", "sample"); record.ui("SignIn", "Rings", "", true)`);
  await wait(".pair-skip");
  await frame();
  assert.deepEqual(await ring(), [], "return from sign-in");
  assert.equal(await read("document.activeElement.id"), "dialog-title");
  await key("Tab", 9);
  assert.deepEqual(await ring(), ["dialog-close"]);
  await key("Escape", 27);
  await frame();
  assert(await read('!document.querySelector("#dialog-title").hasAttribute("tabindex")'));
  assert(await read('!document.querySelector("#dialog-title").autofocus'));
});

for (const timing of ["immediate", "next frame"]) {
  test("a mobile sign-in can leave and come back when storage finishes " + timing, { timeout: 20000 }, async t => {
    const { open, read, ready, tap, cdp, navigation, frame } = await start(t, { navigate: true });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await open(390);
    await ready();
    await tap("#sign-in", null, null, true);
    await read("record.sent.promise");
    const navigated = navigation("Page.loadEventFired");
    await read(`(() => {
      const go = history.go.bind(history);
      history.go = n => { window.name += " go(" + n + ")"; go(n); };
      addEventListener("popstate", () => { window.name += " popstate"; });
      record.ui("SignIn", "Going", "", false);
      const saved = () => record.ui("OpenUrl", "https://login.example.com/start");
      ${timing === "immediate" ? "saved()" : "requestAnimationFrame(saved)"};
    })()`);
    await navigated.catch(async err => assert.fail(err.message + " " + await read("location.pathname + name")));
    assert.equal(await read("location.pathname + name"), "/login assign");
    const { currentIndex, entries } = await cdp("Page.getNavigationHistory");
    const restored = navigation("Page.frameNavigated");
    await cdp("Page.navigateToHistoryEntry", { entryId: entries[currentIndex - 1].id });
    await restored;
    await read('document.readyState === "complete" || new Promise(resolve => addEventListener("load", () => resolve()))');
    if (!await read('record.order.includes("SignIn")')) await ready();
    await frame();
    assert.equal(await read("location.pathname"), "/");
    assert(!await read('document.querySelector("#chat-dialog").open'));
    assert(await read('!!document.querySelector("#sign-in:enabled")'));
  });
}

for (const failure of ["404", "LinkError"]) {
  test("outdated sign-in code offers a manual reload here after " + failure, { timeout: 20000 }, async t => {
    const { open, read, wait, ready, tap, tapAndLoad, requests } = await start(t, {
      status: 404, fail: failure === "404" ? [second] : [],
    });
    await open(390);
    await ready();
    if (failure === "LinkError") {
      await read("WebAssembly.instantiate = async () => { throw new WebAssembly.LinkError() }");
    }
    await tap("#sign-in");
    await wait("#dialog-body button");
    assert.deepEqual(await read('[document.querySelector("#dialog-title").innerText, document.querySelector("#dialog-body button").innerText]'),
      ["A new version is available", "Refresh"]);
    assert.deepEqual(await read("record.order"), ["bind"]);
    await tapAndLoad("#dialog-body button");
    await ready();
    assert.equal(await read("location.pathname"), "/");
    assert.equal(requests.filter(([p]) => p === "/").length, 2);
    assert(!requests.some(([p]) => p === "/pair"));
  });
}

test("a missing callback module retries on the same document without losing the reply", { timeout: 20000 }, async t => {
  const { open, read, wait, ready, tap, requests } = await start(t, { status: 404, fail: [second] });
  await open(390, "/signed-in?" + reply);
  await ready();
  await wait("#dialog-body button");
  assert.equal(await read('document.querySelector("#dialog-body button").innerText'), "Retry");
  await tap("#dialog-body button");
  await read("record.sent.promise");
  assert(await read("record.exact"));
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignInBack"]);
  assert(!requests.some(([p]) => p === "/" || p === "/pair"));
});

for (const list of [true, false]) {
  test("a failed request stylesheet can be retried from the " + (list ? "room list" : "chat"), { timeout: 20000 }, async t => {
    const { open, read, wait, ready, tap, frame, requests } = await start(t, { fail: ["/pair.css"] });
    await open(list ? 390 : 1280);
    await read("record.mounted.promise");
    await read('record.ui("HydrateChannel", ' + JSON.stringify(channel("old", "peer")) + ')');
    await ready(false);
    if (list) await tap("#history");
    await read(`record.ui("SignIn", "In", "", false); record.ui("Pair", "Rung", "111 000", true)`);
    await wait("#ring > button");
    const slot = list ? "#chat-list #ring" : "#conversation #ring";
    assert.equal(await read('document.querySelector("' + slot + ' > button")?.innerText'), "Retry");
    if (!list) {
      const [bar, retry, content] = await read(`[document.querySelector("#chat-bar"), document.querySelector("#ring button"),
        document.querySelector("#conversation.blank #chat-foot") || document.querySelector("#messages")].map(el => {
        const b = el.getBoundingClientRect();
        return [b.top, b.bottom];
      })`);
      assert(bar[1] <= retry[0] && retry[1] <= content[0], JSON.stringify({ bar, retry, content }));
    }
    await tap("#profile");
    assert(await read('!document.querySelector("#ring")'));
    await read('document.getElementById("chat-dialog").requestClose()');
    await wait(slot + " > button");
    await tap(slot + " > button");
    if (list) {
      await wait(slot + '[aria-label] > button');
      await tap(slot + " > button");
      await wait("#chat-dialog .incoming button:enabled");
      await tap("#chat-dialog .incoming button:first-child");
    } else {
      await wait("#conversation #ring .incoming button:enabled");
      await tap("#conversation #ring .incoming button:first-child");
    }
    await frame();
    assert.equal(await read('record.order.filter(t => t === "PairNo").length'), 1);
    assert.equal(requests.filter(([path]) => path === "/pair.css").length, 2);
  });
}

test("stopping after OpenUrl keeps a failed account retry usable on this page", { timeout: 20000 }, async t => {
  const { open, read, wait, ready, tap, frame } = await start(t);
  await open(390);
  await ready();
  await read('record.ui("SignIn", "Failed", "Full", true)');
  await wait("#dialog-body .primary");
  await tap("#dialog-close");
  for (let i = 1; i <= 2; i++) {
    assert(!await read('document.querySelector("#site-sign #sign-in")'));
    await tap("#site-profile");
    await tap("#account-privacy");
    assert.equal(await read('document.querySelector("#dialog-body #sign-in:enabled")?.innerText'), "Try again");
    await tap("#sign-in");
    await read("record.sent.promise");
    await read(`record.ui("SignIn", "Going", "", false);
      record.ui("OpenUrl", "https://login.example.com/start")`);
    await frame();
    assert(!await read('document.querySelector("#sign-in:enabled")'));
    await tap("#dialog-close");
    assert.equal(await read('record.order.filter(t => t === "SignIn").length'), i);
    assert.equal(await read("record.assigned.length"), i);
  }
});

test("a request withdrawn during installation cannot return when the sheet closes", { timeout: 20000 }, async t => {
  const slow = Promise.withResolvers();
  t.after(() => slow.resolve());
  const { open, read, ready, tap, frame } = await start(t, { hold: slow.promise });
  await open(390);
  await ready();
  await read(`record.ui("SignIn", "In", "", false); record.ui("Pair", "Rung", "111 000", true)`);
  await tap("#site-profile");
  await read(`record.ui("Pair", "Off");
    window.field = document.querySelector("#dialog-body input");
    field.value = "Lin"; field.focus()`);
  slow.resolve();
  await read("record.installed.promise");
  await frame();
  assert(await read('!document.querySelector("#ring") && document.activeElement === field && field.value === "Lin"'));
  await read('document.getElementById("chat-dialog").requestClose()');
  await frame();
  assert(await read('!document.querySelector("#ring")'));
  assert.deepEqual(await read("record.order"), ["bind", "installed"]);
});

test("a new draft while loading sign-in is protected before reloading", { timeout: 20000 }, async t => {
  const slow = Promise.withResolvers();
  t.after(() => slow.resolve());
  const { open, read, wait, ready, tap, requests } = await start(t, { hold: slow.promise });
  await open(1280);
  await ready();
  await tap("#sign-in");
  await read(`document.querySelector("#ime").value = "not sent";
    WebAssembly.instantiate = async () => { throw new WebAssembly.LinkError() }`);
  slow.resolve();
  await wait("#dialog-body button");
  assert.equal(await read('document.querySelector("#dialog-body p")?.innerText'),
    "Refreshing discards unsent messages and unsaved changes.");
  assert.equal(await read("document.activeElement.innerText"), "Cancel");
  await tap("#dialog-body .choices button:first-child");
  assert.equal(await read('document.querySelector("#ime").value'), "not sent");
  assert.deepEqual(await read("record.order"), ["bind"]);
  assert(!requests.some(([p]) => p === "/pair"));
});

const departure = 'record.ui("OpenUrl", "https://login.example.com/start")';

for (const leave of ["close", "back", "pagehide"]) {
  test("a late OpenUrl cannot take away a draft after " + leave, { timeout: 20000 }, async t => {
    const { open, read, ready, tap, back, frame, type } = await start(t);
    await open(390);
    await ready();
    await tap("#sign-in");
    await read("record.sent.promise");
    await read('record.ui("SignIn", "Going", "", false)');
    await frame();
    if (leave === "close") await tap("#dialog-close");
    if (leave === "back") await back();
    if (leave === "pagehide") {
      await read('dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))');
      await read(departure);
      await read('dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))');
      await frame();
    }
    await tap("#ime");
    await type("local draft");
    await read(departure);
    assert.deepEqual(await read("record.assigned"), []);
    assert.equal(await read('document.querySelector("#ime").value'), "local draft");
  });
}

test("a fresh press can accept a pending OpenUrl without another Going", { timeout: 20000 }, async t => {
  const { open, read, ready, tap, frame } = await start(t);
  await open(390);
  await ready();
  await tap("#sign-in");
  await read("record.sent.promise");
  await read('record.ui("SignIn", "Going", "", false)');
  await frame();
  await tap("#dialog-close");
  await tap("#sign-in");
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignIn", "SignIn"]);
  await read(departure);
  assert.deepEqual(await read("record.assigned"), ["https://login.example.com/start"]);
});

test("OpenUrl requires a sent SignIn, never a 204 retry or a callback", { timeout: 20000 }, async t => {
  const { open, read, ready, tap, wait } = await start(t, { fail: [second], status: 204 });
  await open(390);
  await ready();
  await tap("#sign-in");
  await wait("#dialog-body button");
  await read(departure);
  assert.deepEqual(await read("record.assigned"), []);
  await tap("#dialog-body button");
  await read("record.sent.promise");
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignIn"]);
  await read(departure);
  assert.deepEqual(await read("record.assigned"), ["https://login.example.com/start"]);
  await open(390, "/signed-in?" + reply);
  await ready();
  await read("record.sent.promise");
  assert.deepEqual(await read("record.order"), ["bind", "installed", "SignInBack"]);
  await read(departure);
  assert.deepEqual(await read("record.assigned"), []);
});

test("a callback without sign-in support cleans the address and stays on the light page", { timeout: 20000 }, async t => {
  const { open, read, ready, requests, frame } = await start(t);
  await open(390, "/signed-in?" + reply + "#ignored");
  await ready(false);
  assert.equal(await read("location.pathname + location.search + location.hash"), "/");
  assert.equal(await read('record.posts.find(m => m.t === "boot_hash").hash'), "");
  assert(await read('!document.querySelector("#chat-dialog").open && !document.querySelector("#sign-in")'));
  assert(await read('document.querySelector("#ime").checkVisibility({ visibilityProperty: true })'));
  await read('record.ui("SignIn", "Out", "", false); record.handle("ready")');
  await frame();
  assert.deepEqual(await read("record.order"), ["bind"]);
  assert(!requests.some(([path]) => path === second || path === "/pair.mjs" || path === "/pair.css"));
});
