import test from "node:test";
import assert from "node:assert/strict";
import { uiBrowser, waitFor } from "./chrome.mjs";

async function setup(lang, ready = true, assets) {
  const { mountChat } = await import("/chat.mjs");
  const pick = s => document.querySelector(s);
  document.documentElement.lang = lang;
  const calls = [];
  const chat = mountChat({
    root: pick("#app"), composer: pick("#ime"), lang, assets,
    send: cmd => { calls.push(cmd); return true; }, copy() { throw Error("unexpected copy"); },
  });
  const joined = (day, hour) => String(+new Date(new Date().getFullYear(), 11, day, hour, 9));
  const here = { id: "phone", name: "iPhone · Safari", this: true, kind: "Phone", state: "In", added_at_ms: joined(24, 15) };
  const mac = { id: "mac", name: "Mac · Safari", this: false, kind: "Computer", state: "In", added_at_ms: joined(22, 10) };
  const pc = { id: "pc", name: "Windows · Chrome", this: false, kind: "Computer", state: "In", added_at_ms: joined(22, 18) };
  const same = { ...pc, name: mac.name };
  const say = (t, ...a) => chat.receive({ t, a });
  const roster = (...rows) => say("Devices", rows);
  const loaded = () => performance.getEntriesByType("resource")
    .filter(e => /\/devices\.(mjs|css)/.test(e.name)).length;
  Object.assign(window, { pick, calls, here, mac, pc, same, joined, say, roster, loaded, chat });
  if (ready) chat.ready();
  say("SignIn", "In", "", false);
  say("Pair", "Off");
}

async function start(t, width = 390, height = 844, ready = true, lang = "zh") {
  const driver = await uiBrowser(t);
  const { open, read, tap, frame, cdp } = driver;
  await open(width);
  const touch = width !== 1280;
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 768, deviceScaleFactor: 1 });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
  const run = async code => { await read(code); await frame(); };
  await run(`(${setup})(${JSON.stringify(lang)}, ${ready})`);
  const click = selector => tap(selector, null, null, touch);
  const account = async () => {
    await click("#more");
    await read('new Promise((yes, no) => { let n = 0; const tick = () => pick("#menu-me") ? yes() : ++n > 100 ? no(new Error("Timed out waiting for #menu-me")) : setTimeout(tick, 10); tick(); })');
    await run('pick("#menu-me").scrollIntoView({ block: "center" })');
    await click("#menu-me");
  };
  const show = async () => {
    await run('pick("#open-devices").scrollIntoView({ block: "center" })');
    await click("#open-devices");
    await read(`new Promise((yes, no) => {
      let n = 0;
      function step() {
        if (pick(".device-rows")) yes(true);
        else if (++n > 120 || pick("#dialog-body .primary")) no(Error(pick("#chat-dialog").innerText));
        else requestAnimationFrame(step);
      }
      step();
    })`);
    await frame();
  };
  return { ...driver, run, click, show, account };
}

const macButton = ".device-rows li:nth-child(2) button";
const cancel = ".unlink button:not(.danger):not(.tool)";
const confirm = ".unlink .danger";

test("the list opens on demand and a pending removal survives closing it", { timeout: 30000 }, async t => {
  const { account, click, show, run, read, frame, key } = await start(t);
  await account();
  assert.equal(await read('pick("#open-devices")'), null);
  await run("roster(here)");
  assert.equal(await read('pick("#open-devices")'), null);
  assert.equal(await read('pick("#account-pair").innerText'), "从电脑同步");
  await run('pick("#dialog-body input").value = "Draft"; roster(here, mac, pc)');
  assert.equal(await read("loaded()"), 0);
  await show();
  assert.equal(await read("loaded()"), 2);
  assert.equal(await read('pick(".device-rows li:first-child bdi").innerText'), "iPhone · Safari");
  assert.equal(await read('pick(".device-rows li:first-child button")'), null);
  assert.equal(await read('pick(".device-rows li:first-child .here").innerText'), "这台");
  assert.equal(await read('pick(".device-rows li svg").getAttribute("aria-label")'), "手机");
  await click(macButton);
  assert.equal(await read('pick("#dialog-title").innerText'), "移出那台电脑？");
  assert.match(await read('pick("#device-effect").innerText'), /还没人用过的邀请链接会换新，发过的要重发/);
  for (const selector of [confirm, cancel]) {
    assert.match(await read(`pick("${selector}").getAttribute("aria-describedby")`), /\bdevice-effect\b/);
  }
  assert.equal(await read('document.activeElement.innerText'), "取消");
  assert(await read('pick("#chat-dialog").classList.contains("quiet-focus")'), "mouse open suppresses initial focus ring");
  const btns = await read(`(() => {
    const [a, b] = [...document.querySelectorAll(".unlink .choices button")].map(x => {
      const r = x.getBoundingClientRect();
      return { text: x.textContent, left: r.left, h: r.height, cls: x.className };
    });
    return { a, b };
  })()`);
  assert.equal(btns.a.text, "取消");
  assert.equal(btns.b.text, "移出");
  assert.equal(btns.b.cls, "danger");
  assert(btns.a.left < btns.b.left, "cancel on left, remove on right");
  assert(Math.abs(btns.a.h - 36) < 1 && Math.abs(btns.b.h - 36) < 1, "36px equal height");
  await key("Enter", 13);
  await frame();
  assert.deepEqual(await read("calls"), []);
  await click(macButton);
  await run('window.previous = pick(".unlink .danger")');
  await click(confirm);
  await run("previous.click()");
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["mac"] }]);
  assert(await read('previous.disabled'));
  await run('roster(here, { ...mac, state: "Going" }, pc)');
  assert.equal(await read('pick(".device-rows li:nth-child(2) small").innerText'), "正在移出…");
  assert.equal(await read('pick("' + macButton + '")'), null);
  await click(".device-back");
  assert.equal(await read('pick("#dialog-body input").value'), "Draft");
  await show();
  assert.equal(await read("loaded()"), 2);
  assert.equal(await read('pick("' + macButton + '")'), null);
  await run('roster(here, { ...mac, state: "Stays" }, pc)');
  assert.equal(await read('pick(".device-rows li:nth-child(2) small").innerText'), "还没移出");
  assert.equal(await read('pick(".device-rows .retry").innerText'), "再试一次");
  await click(".retry");
  await run('pick(".retry").click()');
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["mac"] }, { t: "PutOut", a: ["mac"] }]);
  await run("roster(here, pc)");
  assert.equal(await read('pick(".device-rows li:last-child bdi").innerText'), "Windows · Chrome");
  assert.equal(await read('pick(".device-rows").children.length'), 2);
  await run("roster(here)");
  assert.equal(await read('pick(".device-rows").children.length'), 1);
  await click(".device-back");
  assert.equal(await read('pick("#open-devices")'), null);
  assert.equal(await read('pick("#dialog-body input").value'), "Draft");
});

test("the invitation warning names the same device as the question", async t => {
  for (const [lang, phone, computer, other] of [
    ["zh", "那部手机", "那台电脑", "那台设备"],
    ["zh-TW", "那部手機", "那台電腦", "那台裝置"],
    ["en", "phone", "computer", "device"],
    ["ja", "スマートフォン", "パソコン", "端末"],
    ["ko", "휴대폰", "컴퓨터", "기기"],
  ]) {
    const { account, click, show, run, read } = await start(t, 390, 844, true, lang);
    await run("roster(here, mac)");
    await account();
    await show();
    for (const [kind, name] of [["Computer", computer], ["Phone", phone], ["Unknown", other]]) {
      await run(`roster(here, { ...mac, kind: "${kind}" })`);
      await click(macButton);
      assert((await read('pick("#dialog-title").innerText')).includes(name));
      const text = await read('pick("#device-effect").innerText');
      assert.equal(text.split(name).length, 3, text);
      await click(cancel);
    }
    assert.deepEqual(await read("calls"), []);
  }
});

test("a short screen shows which device will be removed before the choice, even with large text", async t => {
  const { account, click, show, run, read, key, frame } = await start(t, 320, 320, true, "en");
  await run('roster(here, mac); document.documentElement.style.fontSize = "32px"; pick("#app-me").scrollIntoView()');
  await account();
  await run('pick("#open-devices").scrollIntoView()');
  await show();
  await run('pick(".device-rows li:nth-child(2) button").scrollIntoView()');
  await click(macButton);
  assert.equal(await read('pick("#chat-dialog").scrollTop'), 0);
  assert.match(await read('pick("#device-name").innerText'), /Mac/);
  assert.match(await read('pick("#device-effect").innerText'), /Unused invitation links/);
  assert.equal(await read("document.activeElement.innerText"), "Cancel");
  await run('pick("#chat-dialog").scrollTop = pick("#chat-dialog").scrollHeight');
  assert(await read(`[...document.querySelectorAll(".unlink .choices button")].every(button => {
    const rect = button.getBoundingClientRect();
    const line = parseFloat(getComputedStyle(button).lineHeight);
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.height < 2 * line &&
      button.scrollWidth <= button.clientWidth;
  })`));
  await key("Enter", 13);
  await frame();
  assert.deepEqual(await read("calls"), []);
});

test("a finger on Retry cannot remove the device moved into that row", async t => {
  const { account, click, show, run, read, tap } = await start(t, 320, 568);
  await run('mac.state = pc.state = "Stays"; roster(here, mac, pc)');
  await account();
  await show();
  const first = ".device-rows li:nth-child(2) .retry";
  await tap(first, () => run("roster(here, pc, mac)"), null, true);
  assert.deepEqual(await read("calls"), []);
  assert.match(await read(`pick("${first}").getAttribute("aria-label")`), /Windows/);
  await click(first);
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["pc"] }]);
});

test("a change to the device being removed invalidates a held confirmation", async t => {
  const { account, click, show, run, read, tap } = await start(t);
  await run("roster(here, mac, pc)");
  await account();
  await show();
  await click(macButton);
  await tap(confirm, () => run('roster(here, { ...mac, name: "MacBook" }, pc)'), null, true);
  assert.deepEqual(await read("calls"), []);
  assert(!await read('pick(".unlink")'));
  assert(await read('pick(".device-rows").innerText.includes("MacBook")'));
  await click(macButton);
  assert.match(await read('pick("#device-name").textContent'), /MacBook/);
  await click(confirm);
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["mac"] }]);
});

test("dates distinguish duplicate names and a confirmation follows the device, never its position", { timeout: 30000 }, async t => {
  const { account, click, show, run, read } = await start(t, 1280, 820);
  await run("roster(here, mac, { ...same, added_at_ms: joined(23, 18) })");
  await account();
  await show();
  const dates = () => read('Array.from(document.querySelectorAll(".device-rows small"), n => n.innerText)');
  assert.deepEqual(await dates(), ["12 月 24 日加入", "12 月 22 日加入", "12 月 23 日加入"]);
  await run("roster(here, mac, same)");
  assert.deepEqual(await dates(), ["12 月 24 日加入", "12 月 22 日 10:09 加入", "12 月 22 日 18:09 加入"]);
  await click(macButton);
  assert.match(await read('pick(".identity").innerText'), /10:09/);
  await run("roster(here, same, mac)");
  await click(confirm);
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["mac"] }]);
  await run('roster(here, same, { ...mac, state: "Going" })');
  await click(macButton);
  await run('window.oldAction = pick(".unlink .danger"); roster(here, mac); oldAction.click()');
  assert.equal(await read('!!pick(".unlink")'), false);
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["mac"] }]);
  await run('roster(here, { ...mac, name: "" }, { ...pc, name: "", kind: "Unknown" })');
  assert.deepEqual(await read('Array.from(document.querySelectorAll(".device-rows bdi"), n => n.innerText)'),
    ["iPhone · Safari", "电脑", "另一台设备"]);
  await click(".device-rows li:last-child button");
  assert.equal(await read('pick("#dialog-title").innerText'), "移出那台设备？");
  await click(cancel);
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["mac"] }]);
});

test("the list, confirmation and retry distinguish devices added in the same minute", async t => {
  const { account, click, show, run, read } = await start(t, 320, 568);
  await run("window.later = { ...same, added_at_ms: String(+mac.added_at_ms + 12000) }; roster(here, mac, later)");
  await account();
  await show();
  const last = ".device-rows li:last-child";
  const row = () => read(`pick("${last}").innerText`);
  assert.match(await read('pick(".device-rows li:nth-child(2)").innerText'), /10:09:00/);
  assert.match(await row(), /10:09:12/);
  await click(last + " button");
  assert.match(await read('pick(".identity").innerText'), /10:09:12/);
  await click(cancel);
  await run('roster(here, { ...later, state: "Stays" }, { ...mac, state: "Stays" })');
  assert.match(await row(), /10:09:00/);
  assert.match(await row(), /还没移出/);
  assert.match(await read('pick(".retry").getAttribute("aria-label")'), /10:09:12/);
  await click(".retry");
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["pc"] }]);
});

test("matching times keep distinct labels when the roster moves, without inventing a date", async t => {
  const { account, click, show, run, read } = await start(t);
  await run("window.tied = { ...same, added_at_ms: mac.added_at_ms }; roster(here, mac, tied)");
  await account();
  await show();
  const labels = () => read('Array.from(document.querySelectorAll(".device-rows bdi"), n => n.innerText).slice(1)');
  const names = await labels();
  assert.notEqual(names[0], names[1]);
  await run("roster(here, tied, mac)");
  assert.deepEqual(await labels(), [names[1], names[0]]);
  await click(macButton);
  assert(await read('pick(".identity").innerText.startsWith(' + JSON.stringify(names[1]) + ')'));
  await click(cancel);
  await run('roster(here, { ...mac, added_at_ms: "bad" }, { ...same, added_at_ms: "0" })');
  assert.deepEqual(await labels(), names);
  assert.deepEqual(await read('Array.from(document.querySelectorAll(".device-rows small"), n => n.innerText).slice(1)'), ["", ""]);
  await run("window.year = new Date().getFullYear() - 1; roster(here, mac, { ...same, added_at_ms: String(+new Date(year, 11, 22)) })");
  assert(await read('pick(".device-rows li:last-child small").innerText.startsWith(year + " 年 ")'));
  assert.deepEqual(await labels(), ["Mac · Safari", "Mac · Safari"]);
  assert.deepEqual(await read("calls"), []);
});

test("phone Back goes from confirmation to list to profile without removing a device", { timeout: 30000 }, async t => {
  const { account, click, show, run, read, back } = await start(t, 568, 320);
  await run("roster(here, mac, pc)");
  await account();
  await show();
  await click(macButton);
  await back();
  assert(await read('!!pick(".device-rows")'));
  await back();
  assert.equal(await read("document.activeElement.id"), "open-devices");
  assert.deepEqual(await read("calls"), []);
  await back();
  assert(!await read('pick("#chat-dialog").open'));
});

test("the first roster can arrive before ready, including a pending or failed removal", async t => {
  const { account, click, show, run, read } = await start(t, 320, 568, false);
  await run(`roster({ ...here, name: "" }, { ...mac, state: "Going" }, { ...pc, state: "Stays" }); chat.ready()`);
  assert.equal(await read("loaded()"), 0);
  await account();
  await show();
  assert.equal(await read('pick(".device-rows bdi").innerText'), "手机");
  assert.equal(await read('pick(".device-rows li:nth-child(2) small").innerText'), "正在移出…");
  assert.equal(await read('pick(".device-rows li:nth-child(2) button")'), null);
  await click(".retry");
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["pc"] }]);
  await run('roster(here, { ...mac, state: "Going" }, { ...pc, state: "Going" })');
  assert(!await read('pick(".device-rows button")'));
  await run("roster(here)");
  await click(".device-back");
  assert(!await read('pick("#open-devices")'));
});

test("a missing device file preserves unsaved input and the Back button", { timeout: 30000 }, async t => {
  const { open, read, tap, key, type, cdp, back, frame } = await uiBrowser(t);
  for (const [asset, name, draft] of [["devices", "Lin", ""], ["devicesCss", "", "First words"], ["devices", "", ""]]) {
    const touch = !name && !draft;
    const assets = asset === "devices" ? { devices: "gone.mjs" } : { devicesCss: "gone.css" };
    await open(touch ? 844 : 1280);
    if (touch) {
      await cdp("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, mobile: false, deviceScaleFactor: 1 });
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    }
    await read(`(${setup})("zh", true, ${JSON.stringify(assets)})`);
    await read(`roster(here, mac); window.pops = 0;
      window.addEventListener("popstate", () => { pops++; })`);
    if (draft) { await tap("#ime"); await type(draft); }
    await tap("#more", null, null, touch);
    await waitFor(read, "#chat-dialog[open] #menu-me");
    await tap("#menu-me", null, null, touch);
    if (name) { await tap("#dialog-body input", null, null, touch); await type(name); }
    await read('pick("#open-devices").scrollIntoView({ block:"center" })');
    await tap("#open-devices", null, null, touch);
    await read(`new Promise(resolve => {
      const check = () => pick("#dialog-body button") ? resolve() : requestAnimationFrame(check);
      check();
    })`);
    await frame();
    assert.match(await read('pick("#dialog-title").textContent'), /刷新/);
    assert.equal(await read("pops"), 0, "missing files do not navigate away and back");
    if (touch) await back();
    else {
      assert.equal(await read("document.activeElement.textContent"), "取消");
      await key("Enter", 13);
    }
    assert.equal(await read("document.activeElement.id"), "open-devices");
    assert.equal(await read('pick("#dialog-body input").value'), name);
    assert.equal(await read('pick("#ime").value'), draft);
    assert.deepEqual(await read("calls"), []);
  }
});

test("an empty roster before removal disables the old action without flashing an empty list", async t => {
  const { account, click, show, run, read } = await start(t);
  await run("roster(here, mac)");
  await account();
  await show();
  await click(macButton);
  await run('window.old = pick(".unlink .danger"); roster(); say("KeptElsewhere", false)');
  assert(!await read('pick(".device-rows:empty")'));
  await run("old.click()");
  assert.deepEqual(await read("calls"), []);
  await run('say("RemovedHere", "Mac"); old.click()');
  assert(await read('pick("#interruption #removed-here").offsetWidth && !pick("dialog[open]")'));
  assert.deepEqual(await read("calls"), []);
});

test("removal reveals the list of chats only this device has, both at startup and while open", async t => {
  const { open, run, click, read } = await start(t, 390, 844, false);
  for (const ready of [false, true]) {
    if (ready) {
      await open(390);
      await run(`(${setup})("zh")`);
    }
    await run(`window.room = (id, name) => say("HydrateChannel", { channel_id: id, peer_user_id: "peer",
      peer_display_name: name, people: [], over: { t: "GoesOn", a: [] }, can_send: true, waits: false });
      room("gone", "Old Peer");
      calls.length = 0;
      say("RemovedHere", "Mac");
      say("HydrateProfile", "", "Lin");
      room("kept", "Maya");
      say("HydrateMessage", { channel_id: "kept", seq: "1", row: "0", previous: -1, position: 0,
        note: { t: "Said", a: [] }, mine: false, agent: false, author: "Maya",
        sent_at_ms: "110000", shown_body: "Only on this device" });
      say("GoOnWith", "kept");
      chat.ready();`);
    assert.deepEqual(await read("calls"), []);
    assert(await read('pick("#chat-list").open && pick("#rooms #removed-here").offsetWidth'));
    assert.match(await read('pick("#removed-detail").textContent'), /只在这台/);
    assert(!await read('pick("#rooms").innerText.includes("Old Peer")'));
    assert.deepEqual(await read('Array.from(document.querySelectorAll("#rooms .room-row"), n => n.getAttribute("aria-label"))'), ["Maya"]);
    assert.match(await read('pick("#rooms").innerText'), /Only on this device/);
    await click("#rooms button");
    assert.match(await read('pick("#messages").innerText'), /Only on this device/);
  }
});

test("a second tap in the same place cannot approve removing a device", async t => {
  const { account, show, click, read, run, key } = await start(t);
  await run("roster(here, mac)");
  await account();
  await show();
  await run(`window.hit = selector => {
    const button = pick(selector);
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
    button.dispatchEvent(new PointerEvent("click", { bubbles: true, detail: 1, clientX: 120, clientY: 400 }));
  };
  hit("${macButton}");
  hit("${confirm}");`);
  assert.deepEqual(await read("calls"), []);
  assert.equal(await read("document.activeElement.innerText"), "取消");
  await key("Enter", 13);
  assert(await read('pick(".device-rows") !== null'));
  await click(macButton);
  await click(confirm);
  assert.deepEqual(await read("calls"), [{ t: "PutOut", a: ["mac"] }]);
});

test("large text leaves the removal notice and saved chats reachable on a short phone", async t => {
  const { run, read, click } = await start(t, 320, 320, false, "ja");
  await run(`document.documentElement.style.fontSize = "32px";
    say("RemovedHere", "Windows · Chrome");
    say("HydrateChannel", { channel_id: "kept", peer_user_id: "lin", peer_display_name: "Lin",
      people: [], over: { t: "GoesOn", a: [] }, can_send: true, waits: false });
    chat.ready()`);
  assert(await read('pick("#rooms #removed-here").offsetHeight && pick("#rooms").clientHeight > 0'));
  await run('pick("#rooms button").scrollIntoView({ block: "center" })');
  await click("#rooms button");
  assert(!await read('pick("#chat-list").open'));
  assert.equal(await read('calls.filter(c => c.t === "StartAnew").length'), 0);
});

test("the removal notice and the original start controls fit a narrow phone with large text", async t => {
  const { run, read, click } = await start(t, 280, 560);
  await run('document.documentElement.style.fontSize = "32px"; say("RemovedHere", "Mac · Safari")');
  assert(await read('pick("#interruption").scrollWidth <= pick("#interruption").clientWidth && innerWidth === 280'));
  assert(await read('pick("#interruption #removed-here").offsetWidth && !pick("#example")'));
  assert(!await read('pick("#removed-here button")'));
  assert(await read(`(() => {
    const box = s => pick(s).getBoundingClientRect();
    const p = box("#removed-here");
    return p.top >= box("#chat-bar").bottom && p.bottom <= box("#setup").top &&
      box("#interruption").height >= box("#removed-here h1").height;
  })()`));
  await click("#more");
  await waitFor(read, "#chat-dialog[open] #menu-pair");
  await run('pick("#menu-pair").scrollIntoView({ block: "center" })');
  await click("#menu-pair");
  assert.deepEqual(await read('calls.filter(c => c.t === "StartAnew")'), [{ t: "StartAnew", a: [] }]);
  assert(!await read('pick("#removed-here")'));
  assert(await read('pick("#chat-dialog").open'));
});

test("removal before ready replaces an early draft but typing alone does not dismiss the notice", async t => {
  const { type, run, read, click, key } = await start(t, 320, 568, false);
  await run('pick("#ime").focus()');
  await type("early draft");
  assert.equal(await read('pick("#ime").value'), "early draft");
  await run('say("RemovedHere", "Windows · Chrome")');
  assert.equal(await read('pick("#ime").value'), "");
  assert.equal(await read('pick("#removed-here h1").textContent'), "这台已经被移出");
  assert.equal(await read('pick("#removed-here bdi").textContent'), "Windows · Chrome");
  await run('chat.ready()');
  await key("Escape", 27);
  assert.deepEqual(await read("calls"), []);
  assert.equal(await read('pick("#removed-detail").innerText.trim().replace(/\\s+/g," ")'),
    "是在 Windows · Chrome 上移出的。 已同步的聊天从这台清除了，其他设备上还在。");
  assert.equal(await read('loaded()'), 0);
  assert(await read('!pick("#example") && pick("#ime").offsetWidth && !pick("#history").offsetWidth'));
  assert(await read('pick("#copy-ai").offsetWidth && pick("#more").offsetWidth && !pick("#more").disabled'));
  await click("#ime");
  await type("a new draft");
  assert(await read('pick("#removed-here").offsetWidth'));
  assert.deepEqual(await read("calls"), []);
  await click("#send");
  assert.deepEqual(await read("calls.map(c => c.t)"), ["StartAnew", "StartChatLinkOnly"]);
  assert.deepEqual(await read("calls[0].a"), []);
  assert.equal(await read("calls[1].a[0]"), "a new draft");
  assert(!await read('pick("#removed-here")'));
});

test("the first copy after removal keeps its own press and starts only once", async t => {
  const { run, read, click } = await start(t);
  await run('say("RemovedHere", "Mac")');
  await click("#copy-ai");
  const local = ".picker #dialog-body > button:nth-child(2)";
  await waitFor(read, local);
  assert.deepEqual(await read("calls"), []);
  await click(local);
  assert.deepEqual(await read("calls.map(c => c.t)"), ["StartAnew", "WordsFor", "StartChatLinkOnly"]);
  assert(!await read('pick("#removed-here")'));
  await run('pick("#ime").value = "One more"; pick("#ime").dispatchEvent(new Event("input"))');
  await click("#send");
  assert.equal(await read('calls.filter(c => c.t === "StartAnew").length'), 1);
});

test("removing this device clears the active chat, history, name and unfinished confirmation", async t => {
  const { account, type, show, click, run, read, key } = await start(t, 1280, 820);
  await run(`say("HydrateProfile", "me", "Old Name");
    say("HydrateChannel", { channel_id: "a", peer_user_id: "peer", peer_display_name: "Old Peer", people: [],
      over: { t: "GoesOn", a: [] }, can_send: true, waits: false });
    say("GoOnWith", "a"); roster(here, mac); say("KeptElsewhere", true);`);
  await click("#ime");
  await type("old draft");
  await click("#profile");
  await show();
  await click(macButton);
  await run('window.stale = pick(".unlink .danger"); calls.length = 0; say("RemovedHere", ""); say("SignIn", "Out", "", false); stale.click()');
  assert(!await read('pick("dialog[open]") || pick("#rooms").childElementCount || pick("#messages").childElementCount'));
  assert.equal(await read('pick("#removed-here p").textContent'), "已同步的聊天从这台清除了，其他设备上还在。");
  assert.equal(await read('pick("#ime").value'), "");
  assert(!await read('pick("#app").textContent.includes("Old")'));
  // Whoever is kept here may still have it in the list: it is not read there.
  assert.deepEqual(await read("calls"), [{ t: "ChatUp", a: [""] }]);
  assert(await read('pick("#copy-ai").offsetWidth && !pick("#history").offsetWidth'));
  await key("Enter", 13);
  assert.equal(await read("calls.length"), 1);
  await account();
  assert.equal(await read('pick("#dialog-body input").value'), "");
  assert(!await read('pick("#open-devices") || pick("#dialog-body .danger").offsetWidth'));
});

test("the phone still allows Back after clearing a stacked dialog", { timeout: 30000 }, async t => {
  const { account, click, show, run, read, back } = await start(t);
  await run('roster(here, mac)');
  await account();
  await show();
  await click(macButton);
  await run('say("RemovedHere", "Lin <br> · $&")');
  assert.equal(await read('pick("#removed-here bdi").textContent'), "Lin <br> · $&");
  assert(!await read('pick("#removed-here br")'));
  await read('new Promise(ok => { if (!history.state?.mlChat) ok(); else addEventListener("popstate", () => ok(), { once: true }); })');
  await account();
  assert.equal(await read("history.state?.mlChat"), 1);
  await back();
  assert(!await read('pick("dialog[open]")'));
  assert.deepEqual(await read("calls"), []);
  assert(await read('pick("#removed-here").offsetWidth'));
});

test("old events cannot cover removal, and an invitation can still open", async t => {
  const { run, read, click } = await start(t);
  await run('say("RemovedHere"); say("Pair", "Ask", "003 456", true); say("StatusNotice", "Old notice")');
  assert(!await read('pick("dialog[open]")'));
  assert(!await read('pick("#app").innerText.includes("Old notice")'));
  assert(!await read('pick("#removed-here bdi")'));
  await run('chat.opening(); say("LinkOpened", { name: "Lin", channel_id: "c" })');
  assert(await read('pick("#dialog-title").innerText.includes("Lin")'));
  await click("#dialog-body button.primary");
  assert.deepEqual(await read("calls"), [{ t: "StartAnew", a: [] }, { t: "EnterByLink", a: [1] }]);
  assert(!await read('pick("#removed-here")'));
});
