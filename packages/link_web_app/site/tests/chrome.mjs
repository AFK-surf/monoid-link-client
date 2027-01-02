// Drive the actual browser editor and hit test native controls. The HTTP server
// only serves this checkout and listens on a random loopback port.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";
import { transformWithOxc } from "vite-plus";

const source = name => readFile(new URL("../" + name, import.meta.url), "utf8");
const pkgRoot = fileURLToPath(new URL("../../", import.meta.url));
const depMap = {
  "preact": "node_modules/preact/dist/preact.mjs",
  "preact/jsx-runtime": "node_modules/preact/jsx-runtime/dist/jsxRuntime.mjs",
  "@preact/signals-core": "node_modules/@preact/signals-core/dist/signals-core.module.js",
};
const depReverse = new Map(Object.entries(depMap).map(([spec, rel]) => [spec, "/@deps/" + encodeURIComponent(spec) + ".mjs"]));
const depCache = new Map();
const jsxCache = new Map();

export function rewriteImports(code) {
  return code.replace(
    /((?:from|import)\s*["'])((?:preact(?:\/hooks|\/jsx-runtime)?|@preact\/signals(?:-core)?))(["'])/g,
    (match, pre, spec, post) => (depReverse.has(spec) ? pre + depReverse.get(spec) + post : match),
  );
}

export async function readDep(url) {
  const spec = decodeURIComponent(url.slice("/@deps/".length, -4));
  if (!depMap[spec]) return null;
  if (!depCache.has(spec)) {
    const raw = await readFile(join(pkgRoot, depMap[spec]), "utf8");
    depCache.set(spec, rewriteImports(raw));
  }
  return depCache.get(spec);
}

export async function readJsx(name) {
  if (!jsxCache.has(name)) {
    const raw = await source(name);
    const out = await transformWithOxc(raw, name, {
      lang: "jsx",
      jsx: { runtime: "classic", pragma: "h", pragmaFrag: "Fragment", development: false },
    });
    jsxCache.set(name, rewriteImports(out.code));
  }
  return jsxCache.get(name);
}

// Share Chrome within one Node process. Every group gets its own browser
// context, target, CDP session and loopback server, including concurrent tests.
let sharedChrome = null;
let shell;

export function useHeadlessShell(executable) {
  if (sharedChrome) throw new Error("Chrome has already started");
  shell = executable;
}

async function startSharedChrome() {
  const profile = await mkdtemp(join(tmpdir(), "link-test-"));
  const chrome = spawn(shell || process.env.CHROME || "google-chrome", [
    // Installed Chrome otherwise starts background extension processes for
    // the fresh contexts used to test the built pages.
    ...(shell ? ["--font-render-hinting=slight"] :
      ["--disable-extensions", "--disable-component-extensions-with-background-pages"]),
    "--headless", "--no-first-run", "--disable-background-networking", "--remote-debugging-pipe",
    "--user-data-dir=" + profile, "about:blank",
  ], { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });

  let sequence = 0, buffer = "", closed = false, closing = null;
  const pending = new Map();
  const sessions = new Map();

  function rejectPending(error) {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  }

  chrome.stdio[3].on("error", () => {});
  chrome.stdio[4].setEncoding("utf8").on("data", chunk => {
    const replies = (buffer + chunk).split("\0");
    buffer = replies.pop();
    for (const reply of replies) {
      if (!reply) continue;
      const { id, method, params, result, error, sessionId } = JSON.parse(reply);
      if (sessionId) {
        const session = sessions.get(sessionId);
        if (session) {
          if (method === "Runtime.exceptionThrown") {
            session.errors.push(params.exceptionDetails.exception?.description);
          }
          if (method) session.events.emit(method, params);
        }
      }
      if (!id) continue;
      const request = pending.get(id);
      if (!request) continue;
      pending.delete(id);
      if (error) request.reject(new Error(error.message));
      else request.resolve(result);
    }
  });

  const exited = once(chrome, "close").finally(() => {
    closed = true;
    if (sharedChrome === currentPromise) sharedChrome = null;
    rejectPending(new Error("Chrome exited"));
  });

  const isAlive = () => !closed && Boolean(chrome.pid) && chrome.exitCode === null && chrome.signalCode === null;

  function send(method, params = {}, sessionId) {
    if (!isAlive()) return Promise.reject(new Error("Chrome exited"));
    const id = ++sequence;
    const request = Promise.withResolvers();
    pending.set(id, { ...request, sessionId });
    const message = sessionId ? { id, method, params, sessionId } : { id, method, params };
    try {
      chrome.stdio[3].write(JSON.stringify(message) + "\0");
    } catch (error) {
      pending.delete(id);
      request.reject(error);
    }
    return request.promise;
  }

  function addSession(sessionId, session) {
    sessions.set(sessionId, session);
  }

  function removeSession(sessionId) {
    sessions.delete(sessionId);
    for (const [id, request] of pending) {
      if (request.sessionId !== sessionId) continue;
      pending.delete(id);
      request.reject(new Error("Browser session closed"));
    }
  }

  function close() {
    if (closing) return closing;
    closing = (async () => {
      try {
        if (isAlive()) {
          await send("Browser.close").catch(() => {});
          const timer = setTimeout(() => {
            if (isAlive()) chrome.kill("SIGKILL");
          }, 5000);
          timer.unref?.();
          try {
            await exited;
          } finally {
            clearTimeout(timer);
          }
        } else {
          await exited.catch(() => {});
        }
      } finally {
        await rm(profile, { recursive: true, force: true });
      }
    })();
    return closing;
  }

  let currentPromise = null;
  try {
    await once(chrome, "spawn");
  } catch (error) {
    closed = true;
    await rm(profile, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
  const instance = { send, addSession, removeSession, isAlive, close };
  return {
    instance,
    bindPromise(promise) { currentPromise = promise; },
  };
}

function getSharedChrome() {
  if (!sharedChrome) {
    const promise = startSharedChrome().then(
      ({ instance, bindPromise }) => {
        bindPromise(promise);
        return instance;
      },
      error => {
        if (sharedChrome === promise) sharedChrome = null;
        throw error;
      },
    );
    sharedChrome = promise;
  }
  return sharedChrome;
}

after(async () => {
  if (!sharedChrome) return;
  const promise = sharedChrome;
  sharedChrome = null;
  let shared;
  try {
    shared = await promise;
  } catch {
    return;
  }
  await shared.close();
});

// The requested control may depend on a lazy import or a guard against accidental taps.
export function waitFor(read, selector) {
  return read(`new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(Error("Timed out waiting for " + ${JSON.stringify(selector)}));
    }, 5000);
    const observer = new MutationObserver(check);
    observer.observe(document, { subtree: true, childList: true, attributes: true });
    function check() {
      if (document.querySelector(${JSON.stringify(selector)})) {
        observer.disconnect();
        clearTimeout(timer);
        resolve();
      }
    }
    check();
  })`);
}

// A corner eases into the sides beside it, and the ends of a capsule into its
// long edges. Only a circle is plain: it has no side to ease into.
export function wrongCorners() {
  const px = Number.parseFloat, wrong = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!el.checkVisibility({ visibilityProperty: true })) continue;
    for (const part of [null, "::before", "::after"]) {
      const css = getComputedStyle(el, part);
      if (part && /^(none|normal)$/.test(css.content)) continue;
      const shown = css.backgroundColor !== "rgba(0, 0, 0, 0)" || css.boxShadow !== "none" ||
        css.borderTopWidth !== "0px" || el.matches("img, button, a, input");
      const width = part ? px(css.width) : el.offsetWidth, height = part ? px(css.height) : el.offsetHeight;
      const corners = ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map(at => [
        css[`border${at}Radius`], css[`corner${at}Shape`]]).filter(([radius]) => px(radius));
      if (!shown || !width || !height || !corners.length) continue;
      const [radius, shape] = corners[0];
      const drawn = radius.endsWith("%") ? px(radius) / 100 * Math.min(width, height) : px(radius);
      // A sheet at the edge of the screen has corners at its top alone.
      const room = Math.min(width, corners.length < 3 ? 2 * height : height) / 2;
      // The end of a capsule is told half the height of its one line, and both
      // have to find room beside each other. Several lines leave it a side, and
      // a button without its words yet is lower.
      const end = px(css.borderShape.match(/^shape\(from 0px (?:min\()?([\d.]+px)/)?.[1]);
      const side = height - 2 * end;
      const lines = (height - px(css.paddingTop) - px(css.paddingBottom)) / px(css.lineHeight);
      // Only contain puts what it fills on whole pixels.
      const right = end ? (css.contain !== "none" || css.backgroundColor === "rgba(0, 0, 0, 0)") && width >= 2 * end &&
          (Math.abs(side) <= 1 || (side > 0 ? lines > 1.9 : !el.textContent.trim()))
        // A smooth one is a quarter longer than the whole number it is given.
        : shape === "superellipse(1.5)" ? drawn <= room && Number.isInteger(drawn * .8)
          : Math.abs(width - height) <= 1 && drawn >= room;
      if (!right) wrong.push(`${el.localName}#${el.id}.${el.className}${part ?? ""} ${width}x${height}: ${radius} ${shape} ${end} ${css.contain}`);
    }
  }
  return wrong;
}

// Boot and storage tests can update the page independently of the test driver.
export function browser(t, serve) {
  return page(t, serve, false);
}

// These pages use the real controls but no worker or persistent store.
export function uiBrowser(t) {
  return page(t, null, true);
}

async function page(t, serve, ui) {
  const html = serve ? null : await source("app.html");
  async function serveSource({ url: rawUrl }, res) {
    const url = rawUrl.split("?")[0];
    res.setHeader("Content-Security-Policy", "default-src 'self'");
    // Only successful, static UI assets can be reused. Each navigation,
    // error response and startup download still goes through its server.
    if (url === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<link rel="stylesheet" href="/chat.css"><link rel="stylesheet" href="/messages.css">' + html);
    } else if (url === "/index.html") {
      // Include the real clipboard controls without starting the worker.
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end((await source("index.html")).replace('<script src="/wipe-hash.js"></script>', "")
        .replace("<!-- composer -->", () => html));
    } else if (/^\/avatars\/(?:[0-9]|1[01])\.webp$/.test(url)) {
      res.setHeader("Content-Type", "image/webp");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.end(await readFile(new URL(".." + url, import.meta.url)));
    } else if (url.startsWith("/@deps/") && url.endsWith(".mjs")) {
      const content = await readDep(url);
      if (content === null) return res.writeHead(404).end();
      res.setHeader("Content-Type", "text/javascript");
      if (ui) res.setHeader("Cache-Control", "private, max-age=3600");
      res.end(content);
    } else if (url === "/web/store_core.mjs") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(await source("../web/store_core.mjs"));
    } else if (/^\/[a-z\d-]+\.jsx$/.test(url)) {
      res.setHeader("Content-Type", "text/javascript");
      const content = await readJsx(url.slice(1)).catch(() => null);
      if (content === null) return res.writeHead(404).end();
      if (ui) res.setHeader("Cache-Control", "private, max-age=3600");
      res.end(content);
    } else if (/^\/[a-z\d-]+\.(css|mjs)$/.test(url)) {
      res.setHeader("Content-Type", url.endsWith("css") ? "text/css" : "text/javascript");
      let content = await source(url.slice(1)).catch(() => null);
      if (content === null && url.endsWith(".mjs")) {
        content = await readJsx(url.slice(1, -4) + ".jsx").catch(() => null);
        if (content === null) return res.writeHead(404).end();
        if (ui) res.setHeader("Cache-Control", "private, max-age=3600");
        res.end(content);
      } else {
        if (content === null) return res.writeHead(404).end();
        if (ui) res.setHeader("Cache-Control", "private, max-age=3600");
        res.end(url.endsWith("mjs") ? rewriteImports(content) : content);
      }
    } else {
      res.writeHead(404).end();
    }
  }
  const server = createServer(serve ?? serveSource);
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;

  // Chrome DevTools Protocol over private pipes, with no debugging port.
  const shared = await getSharedChrome();
  let browserContextId, targetId, sessionId;
  try {
    ({ browserContextId } = await shared.send("Target.createBrowserContext", { disposeOnDetach: false }));
    ({ targetId } = await shared.send("Target.createTarget", { url: "about:blank", browserContextId }));
    ({ sessionId } = await shared.send("Target.attachToTarget", { targetId, flatten: true }));
  } catch (error) {
    if (shared.isAlive()) {
      if (targetId) await shared.send("Target.closeTarget", { targetId }).catch(() => {});
      if (browserContextId) await shared.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
    }
    throw error;
  }

  const errors = [], events = new EventEmitter();
  shared.addSession(sessionId, { errors, events });
  const rawCdp = (method, params = {}) => shared.send(method, params, sessionId);
  let painted = false;
  let lastMetrics = null;
  const cdp = (method, params = {}) => {
    if (/^(Page|Emulation|Input|DOM|Network)\./.test(method)) painted = false;
    if (method === "Emulation.setDeviceMetricsOverride") lastMetrics = null;
    return rawCdp(method, params);
  };
  t.after(async () => {
    let corners = [];
    try {
      if (shared.isAlive()) {
        const wrong = () => read(`(${wrongCorners})()`);
        corners = await wrong();
        // The thumb of the tabs follows the size of its words one frame later.
        if (corners.length) corners = await frame().then(wrong);
      }
    } finally {
      if (shared.isAlive()) {
        await shared.send("Target.closeTarget", { targetId }).catch(() => {});
        await shared.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      }
      shared.removeSession(sessionId);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(corners, []);
  });
  await Promise.all([rawCdp("Runtime.enable"), rawCdp("Page.enable")]);
  // Match Linux Chrome's generic fixed-width font in Headless Shell.
  if (shell) await rawCdp("Page.setFontFamilies", { fontFamilies: { fixed: "monospace" } });

  async function rawRead(expression) {
    const out = await rawCdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  }
  function read(expression) {
    painted = false;
    return rawRead(expression);
  }
  const frame = async (update = "") => {
    const out = await rawRead(update +
      "\n;new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok())))");
    painted = true;
    return out;
  };
  async function navigation(method) {
    try {
      await once(events, method, { signal: AbortSignal.timeout(5000) });
    } catch (error) {
      throw new Error("Timed out waiting for " + method, { cause: error });
    }
  }
  let opened = false;
  async function open(width, path = "/", deviceScaleFactor = 1) {
    const mobile = width < 768;
    const metrics = `${width}x${mobile ? 844 : 820}:${mobile}:${deviceScaleFactor}`;
    const sameViewport = opened && lastMetrics === metrics;
    // A resized previous page can push a mobile history entry while the
    // next navigation is in flight. A new target is already on about:blank,
    // and staying on identical viewport metrics emits no resize.
    if (opened && !sameViewport) {
      const left = navigation("Page.loadEventFired");
      await cdp("Page.navigate", { url: "about:blank" });
      await left;
    }
    opened = true;
    if (!sameViewport) {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height: mobile ? 844 : 820, mobile, deviceScaleFactor });
      lastMetrics = metrics;
    }
    const loaded = navigation("Page.loadEventFired");
    await cdp("Page.navigate", { url: origin + path });
    await loaded;
    if (!ui) await frame();
  }
  async function back() {
    const { currentIndex, entries } = await cdp("Page.getNavigationHistory");
    const moved = navigation("Page.navigatedWithinDocument");
    await cdp("Page.navigateToHistoryEntry", { entryId: entries[currentIndex - 1].id });
    await moved;
    await frame();
  }
  async function pressAndRelease(selector, whilePressed, rightInset, touch) {
    // A key can send a command before the corresponding row is painted.
    // Skip the redundant double-rAF when the last step already awaited one.
    if (!painted) await frame();
    // On desktop the editor moves up and widens when a chat opens. Measure
    // its controls after both transitions so the press lands where we aimed.
    if (ui && ["#ime", "#send"].includes(selector)) {
      await read(`Promise.all(document.querySelector("#chat-foot").getAnimations({ subtree: true })
        .filter(a => a.transitionProperty === "width" || a.transitionProperty === "padding-bottom")
        .map(a => a.finished)).then(() => true)`);
    }
    const hit = await read(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      if (!node || node.disabled) return null;
      const box = node.getBoundingClientRect();
      const x = box.right - (${rightInset || "box.width / 2"}), y = box.y + box.height / 2;
      return node.contains(document.elementFromPoint(x, y)) ? {x, y} : null;
    })()`);
    assert(hit, "Cannot press " + selector);
    const press = down => touch
      ? cdp("Input.dispatchTouchEvent", { type: down ? "touchStart" : "touchEnd", touchPoints: down ? [hit] : [] })
      : cdp("Input.dispatchMouseEvent", { type: down ? "mousePressed" : "mouseReleased", ...hit, button: "left", clickCount: 1 });
    await press(true);
    try {
      await whilePressed?.();
    } finally {
      await press(false);
    }
  }
  async function tap(selector, whilePressed, rightInset, touch = false) {
    await pressAndRelease(selector, whilePressed, rightInset, touch);
    await frame();
  }
  async function tapAndLoad(selector) {
    // A reload can destroy the old document before its next frame.
    await Promise.all([navigation("Page.loadEventFired"), pressAndRelease(selector)]);
  }
  async function key(key, windowsVirtualKeyCode, modifiers = 0) {
    for (const type of ["keyDown", "keyUp"]) {
      const text = key === "Enter" && type === "keyDown" ? "\r" : undefined;
      await cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode, modifiers, text });
    }
  }
  const type = text => cdp("Input.insertText", { text });
  return { cdp, open, back, read, frame, tap, tapAndLoad, key, type, navigation, events };
}
