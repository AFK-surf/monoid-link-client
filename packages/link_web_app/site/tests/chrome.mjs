// Drive the actual browser editor and hit test native controls. The HTTP server
// only serves this checkout and listens on a random loopback port.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const source = name => readFile(new URL("../" + name, import.meta.url), "utf8");

export async function browser(t, serve) {
  const html = serve ? null : await source("app.html");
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
  const profile = await mkdtemp(join(tmpdir(), "link-test-"));
  const chrome = spawn(process.env.CHROME || "google-chrome", [
    "--headless", "--no-first-run", "--disable-background-networking", "--remote-debugging-pipe",
    "--user-data-dir=" + profile, "about:blank",
  ], { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] });

  // Chrome DevTools Protocol over private pipes, with no debugging port.
  let sessionId, sequence = 0, buffer = "";
  const pending = new Map(), errors = [], events = new EventEmitter();
  function cdp(method, params = {}) {
    const id = ++sequence;
    const request = Promise.withResolvers();
    pending.set(id, request);
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
    return request.promise;
  }
  chrome.stdio[4].setEncoding("utf8").on("data", chunk => {
    const replies = (buffer + chunk).split("\0");
    buffer = replies.pop();
    for (const reply of replies) {
      const { id, method, params, result, error } = JSON.parse(reply);
      if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails.exception?.description);
      if (method) events.emit(method, params);
      if (!id) continue;
      const request = pending.get(id);
      pending.delete(id);
      if (error) request.reject(new Error(error.message));
      else request.resolve(result);
    }
  });
  const exited = once(chrome, "close").finally(() => {
    for (const request of pending.values()) request.reject(new Error("Chrome exited"));
  });
  t.after(async () => {
    try {
      if (chrome.pid && chrome.exitCode === null && !chrome.signalCode) await cdp("Browser.close").catch(() => {});
      await exited;
    } finally {
      await rm(profile, { recursive: true, force: true });
    }
    assert.deepEqual(errors, []);
  });
  await once(chrome, "spawn");
  const { targetId } = await cdp("Target.createTarget", { url: "about:blank" });
  ({ sessionId } = await cdp("Target.attachToTarget", { targetId, flatten: true }));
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
  async function tap(selector, whilePressed, rightInset, touch = false) {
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
    await frame();
  }
  async function key(key, windowsVirtualKeyCode, modifiers = 0) {
    for (const type of ["keyDown", "keyUp"]) {
      const text = key === "Enter" && type === "keyDown" ? "\r" : undefined;
      await cdp("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode, modifiers, text });
    }
  }
  const type = text => cdp("Input.insertText", { text });
  return { cdp, open, back, read, frame, tap, key, type, navigation };
}
