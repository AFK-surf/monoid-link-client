import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { clipboard } from "./clipboard.mjs";
import { shellWords } from "./shell-words.mjs";

// Control the browser promises independently. No system clipboard is involved.
function fixture(t) {
  const writes = [], text = [], exec = [];
  const api = {
    write([item]) {
      const write = Promise.withResolvers();
      writes.push({ ...write, blob: item.data["text/plain"] });
      return write.promise;
    },
    writeText(value) {
      const write = Promise.withResolvers();
      text.push({ ...write, value });
      return write.promise;
    },
  };
  const field = { setAttribute() {}, focus() {}, select() { this.selected = true; }, value: "" };
  const bar = { setAttribute() {}, contains: () => false, hidden: true }, status = {};
  const events = {};
  const button = id => ({ focus() {}, addEventListener(_, fn) { events[id] = fn; } });
  const elements = { "copy-bar": bar, "copy-input": field, "copy-status": status,
    "copy-btn": button("retry"), "copy-close": button("close") };
  let selected;
  const fake = {
    getElementById: id => elements[id],
    createElement: () => ({ setAttribute() {}, select() { selected = this.value; }, remove() {} }),
    body: { appendChild() {} },
    execCommand() { exec.push(selected); return false; },
  };
  for (const [key, value] of Object.entries({
    document: fake, navigator: { clipboard: api }, ClipboardItem: class { constructor(data) { this.data = data; } },
  })) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => prev ? Object.defineProperty(globalThis, key, prev) : delete globalThis[key]);
  }
  const port = clipboard(shellWords.en.clipboard);
  t.after(() => port.cancelCopies(true));
  return { ...port, writes, text, exec, bar, field, status, api, ...events };
}

test("a late ClipboardItem rejection cannot overwrite a newer successful copy", async t => {
  const c = fixture(t);
  c.armClipboardPromise();
  const old = c.copy("first-chat");
  assert.equal(await (await c.writes[0].blob).text(), "first-chat");
  c.cancelCopies();
  c.armClipboardPromise();
  const next = c.copy("new-chat");
  assert.equal(await (await c.writes[1].blob).text(), "new-chat");
  c.writes[1].resolve();
  assert.equal(await next, true);
  c.writes[0].reject(Error("superseded"));
  await setImmediate();
  assert.deepEqual(c.text, []);
  assert.equal(await old, false);
  assert.deepEqual(c.exec, []);
  assert(c.bar.hidden);
});

test("rearming one invitation preserves its gesture and stale text cannot consume another's slot", async t => {
  const c = fixture(t);
  const first = {}, next = {};
  c.armClipboardPromise(first);
  c.armClipboardPromise(first);
  assert.equal(c.writes.length, 1);
  c.armClipboardPromise(next);
  await assert.rejects(c.writes[0].blob);
  assert.equal(await c.copy("first-chat", first), false);
  const copied = c.copy("new-chat", next);
  c.armClipboardPromise(next);
  assert.equal(c.writes.length, 2, "a repeated arm cannot replace an in-flight write");
  assert.equal(await (await c.writes[1].blob).text(), "new-chat");
  c.writes[1].resolve();
  assert.equal(await copied, true);
  assert.deepEqual(c.text, []);
});

test("an in-flight write cannot report success after cancellation or permanent lock", async t => {
  const c = fixture(t);
  c.armClipboardPromise();
  const old = c.copy("first-chat");
  c.cancelCopies();
  c.writes[0].resolve();
  assert.equal(await old, false);
  const next = c.copy("new-chat");
  c.cancelCopies(true);
  c.text[0].resolve();
  assert.equal(await next, false);
  c.armClipboardPromise();
  assert.equal(await c.copy("first-chat"), false);
  assert.equal(c.writes.length, 1);
  assert.equal(c.text.length, 1);
});

test("a newer copy supersedes writeText even without ClipboardItem or an explicit cancel", async t => {
  const c = fixture(t);
  delete c.api.write;
  const old = c.copy("first-chat");
  const next = c.copy("new-chat");
  assert.deepEqual(c.text.map(x => x.value), ["first-chat", "new-chat"]);
  c.text[1].resolve();
  assert.equal(await next, true);
  c.text[0].reject(Error("denied"));
  await setImmediate();
  assert.deepEqual(c.exec, []);
  assert(c.bar.hidden);
  assert.equal(await old, false);
});

for (const result of ["success", "failure"]) {
  test("a late manual " + result + " leaves the next copy bar alone", async t => {
    const c = fixture(t);
    const old = c.copy("first-chat");
    c.text[0].reject(Error("denied"));
    await setImmediate();
    assert.equal(c.field.value, "first-chat");
    const retry = c.retry();
    assert.equal(c.text[1].value, "first-chat");
    const next = c.copy("new-chat");
    assert(c.bar.hidden);
    assert.equal(c.field.value, "");
    assert.equal(await old, false);
    c.text[2].reject(Error("denied"));
    await setImmediate();
    assert.equal(c.field.value, "new-chat");
    if (result === "success") c.text[1].resolve();
    else c.text[1].reject(Error("late"));
    await retry;
    assert.deepEqual(c.exec, ["first-chat", "new-chat"]);
    assert.equal(c.status.textContent, shellWords.en.clipboard.copyReady);
    assert.equal(c.field.value, "new-chat");
    assert(!c.bar.hidden);
    const finish = c.retry();
    c.text[3].resolve();
    await finish;
    assert.equal(await next, true);
    assert(c.bar.hidden);
    assert.equal(c.field.value, "");
  });
}

test("a current failure still offers manual selection and close cancels the pending retry", async t => {
  const c = fixture(t);
  c.armClipboardPromise();
  const old = c.copy("first-chat");
  c.writes[0].reject(Error("denied"));
  await setImmediate();
  assert.equal(c.text[0].value, "first-chat");
  c.text[0].reject(Error("denied"));
  await setImmediate();
  const retry = c.retry();
  c.text[1].reject(Error("denied"));
  await retry;
  assert.equal(c.status.textContent, shellWords.en.clipboard.copyFallback);
  assert(c.field.selected);
  const last = c.retry();
  c.close();
  c.text[2].reject(Error("late"));
  await last;
  assert.equal(await old, false);
  assert.deepEqual(c.exec, ["first-chat", "first-chat"]);
  assert(c.bar.hidden);
  assert.equal(c.field.value, "");
});
