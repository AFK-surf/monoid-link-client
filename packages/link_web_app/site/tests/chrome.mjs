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

const source = name => readFile(new URL("../" + name, import.meta.url), "utf8");

// Share one headless Chrome process per test file (Node runs each file in its
// own process) and isolate every browser(t, serve) call in its own browser
// context, target, and CDP session.
let sharedChrome = null;

async function startSharedChrome() {
  const profile = await mkdtemp(join(tmpdir(), "link-test-"));
  const chrome = spawn(process.env.CHROME || "google-chrome", [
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

export async function browser(t, serve) {
  // Only the source fixtures exercise the optional private editor.
  const html = serve ? null : (await source("app.html"))
    .replace('<div id="ai-actions">', '<button id="audience" hidden></button>$&');
  async function serveSource({ url }, res) {
    res.setHeader("Content-Security-Policy", "default-src 'self'");
    if (url === "/") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<link rel="stylesheet" href="/chat.css"><link rel="stylesheet" href="/messages.css">' + html);
    } else if (url === "/index.html") {
      // Include the real clipboard controls without starting the worker.
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end((await source("index.html")).replace('<script src="/wipe-hash.js"></script>', "")
        .replace("<!-- composer -->", () => html));
    } else if (url === "/chat.css") {
      res.setHeader("Content-Type", "text/css");
      res.end(await source("chat.css") + await source("tests/audience.css"));
    } else if (url === "/web/store_core.mjs") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(await source("../web/store_core.mjs"));
    } else if (/^\/[a-z\d-]+\.(css|mjs)$/.test(url)) {
      res.setHeader("Content-Type", url.endsWith("css") ? "text/css" : "text/javascript");
      res.end(await source(url.slice(1)).catch(() => { res.statusCode = 404; }));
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
  const cdp = (method, params = {}) => shared.send(method, params, sessionId);
  t.after(async () => {
    try {
      if (shared.isAlive()) {
        await shared.send("Target.closeTarget", { targetId }).catch(() => {});
        await shared.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      }
    } finally {
      shared.removeSession(sessionId);
    }
    assert.deepEqual(errors, []);
  });
  await cdp("Runtime.enable");
  await cdp("Page.enable");

  async function read(expression) {
    const out = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description || out.exceptionDetails.text);
    return out.result.value;
  }
  const frame = () => read("new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok())))");
  async function navigation(method) {
    try {
      await once(events, method, { signal: AbortSignal.timeout(5000) });
    } catch (error) {
      throw new Error("Timed out waiting for " + method, { cause: error });
    }
  }
  async function open(width, path = "/") {
    // A resized previous page can push a mobile history entry while the
    // next navigation is in flight. Leave it before changing the viewport.
    const left = navigation("Page.loadEventFired");
    await cdp("Page.navigate", { url: "about:blank" });
    await left;
    const mobile = width < 768;
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: mobile ? 844 : 820, mobile, deviceScaleFactor: 3 });
    const loaded = navigation("Page.loadEventFired");
    await cdp("Page.navigate", { url: origin + path });
    await loaded;
    await frame();
  }
  async function back() {
    const { currentIndex, entries } = await cdp("Page.getNavigationHistory");
    const moved = navigation("Page.navigatedWithinDocument");
    await cdp("Page.navigateToHistoryEntry", { entryId: entries[currentIndex - 1].id });
    await moved;
    await frame();
  }
  async function pressAndRelease(selector, whilePressed, rightInset, touch) {
    await frame();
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
  return { cdp, open, back, read, frame, tap, tapAndLoad, key, type, navigation };
}
