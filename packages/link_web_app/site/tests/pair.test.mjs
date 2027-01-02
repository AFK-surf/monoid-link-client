import assert from "node:assert/strict";
import { test } from "node:test";
import { chatWords } from "../chat-words.mjs";
import { uiBrowser, waitFor } from "./chrome.mjs";

// Run in the existing chat shell. Only the command and QR callbacks are fakes.
async function mount() {
  const { showPair } = await import("/pair.mjs");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/pair.css";
  await new Promise((resolve, reject) => {
    css.onload = resolve;
    css.onerror = reject;
    document.head.append(css);
  });
  const dialog = document.getElementById("chat-dialog");
  const title = document.getElementById("dialog-title");
  const body = document.getElementById("dialog-body");
  dialog.className = "pair";
  const sent = [], codes = [];
  function qr(node, link) {
    if (node.childNodes.length || !body.contains(node)) throw new Error("expected a fresh QR slot");
    codes.push(link);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 225;
    node.append(canvas);
  }
  function paint(t, a = [], lang = "zh") {
    const send = (...command) => {
      sent.push(command.join(" "));
      return window.accept;
    };
    title.textContent = showPair({ body, now: { t, a }, lang, send, qr, retry: "重试" });
    if (!dialog.open) dialog.showModal();
    return [title.textContent, body.textContent];
  }
  Object.assign(window, { paint, dialog, body, sent, codes, accept: true });
}

test("all six pairing digits fit the sheet with enlarged text", async t => {
  const { open, read, cdp } = await uiBrowser(t);
  await cdp("Page.setFontSizes", { fontSizes: { standard: 32 } });
  for (const width of [320, 1280]) {
    await open(width);
    await read(`(${mount})()`);
    for (const step of ["Ask", "Digits"]) {
      await read(`paint("${step}", ["003 456", ${width >= 768}])`);
      const fits = await read(`(() => {
        const digits = body.querySelector("strong");
        const r = digits.getBoundingClientRect(), p = digits.parentElement.getBoundingClientRect();
        return digits.textContent === "003 456" && r.left >= p.left && r.right <= p.right &&
          dialog.scrollWidth === dialog.clientWidth && r.height < 2 * parseFloat(getComputedStyle(digits).lineHeight);
      })()`);
      assert(fits, `${step} at ${width}px`);
    }
  }
});

test("pairing in the native chat dialog", { timeout: 30000 }, async t => {
  const { open, read, tap, key, cdp, frame } = await uiBrowser(t);
  await open(1280);
  await read(`(${mount})()`);
  const paint = (...args) => read(`paint(...${JSON.stringify(args)})`);

  await t.test("only the current prompt can answer, and No is the safe default", async () => {
    const [title] = await paint("Ask", ["003 456", true]);
    assert.equal(title, "那台手机上也是这个数吗？");
    assert.equal(await read("body.querySelector('strong').innerText"), "003 456");
    assert.equal(await read("body.querySelector('#pair-warning').textContent"),
      "两边都点「是」，聊天就合到一起。不是你自己打开的，就点「不是」。");
    assert.equal(await read("document.activeElement.textContent"), "不是");
    const answers = await read(`[...body.querySelectorAll(".pair-answers button")].map(b => {
      const style = getComputedStyle(b);
      return [style.backgroundColor, style.color, style.fontWeight];
    })`);
    assert.equal(answers.length, 2);
    assert.deepEqual(answers[0], answers[1], "the two choices carry equal weight");
    await key("Enter", 13);
    await read("body.querySelectorAll('button').forEach(b => b.click())");
    assert.deepEqual(await read("sent"), ["PairNo"]);
    assert.equal(await read("body.querySelectorAll('button:disabled').length"), 2);

    assert.equal((await paint("Ask", ["000 000", false]))[0], "那台电脑上也是这个数吗？");
    await read("window.old = [...body.querySelectorAll('button')]");
    await paint("Failed", ["lost"]);
    await paint("Ask", ["000 000", false]);
    await read("old.forEach(b => b.click())");
    assert.deepEqual(await read("sent"), ["PairNo"]);
    await read("window.accept = false");
    await tap("#dialog-body button:last-child");
    assert.equal(await read("body.querySelectorAll('button:enabled').length"), 2);
    await read("window.accept = true");
    await tap("#dialog-body button:last-child");
    await read("body.querySelectorAll('button').forEach(b => b.click())");
    assert.deepEqual(await read("sent"), ["PairNo", "PairYes 000 000", "PairYes 000 000"]);
    for (const bad of [["03", true], ["123456", false], ["123  456", true], ["123 45z", true],
      ["123 456", "phone"], [123456, false]]) {
      for (const step of ["Ask", "Digits"]) {
        await paint(step, bad);
        assert.equal(await read("body.querySelector('strong, button')"), null);
      }
    }
  });

  await t.test("QR replacement and both directions of transfer", async () => {
    assert.deepEqual(await paint("Code", ["sample A"]), [
      "用手机自带的相机扫一下", "扫完，两边会显示同一个数，都点「是」。",
    ]);
    assert.deepEqual(await read(`(() => {
      const slot = body.querySelector(".pair-code");
      const box = slot.getBoundingClientRect();
      const style = getComputedStyle(slot);
      window.oldCode = slot;
      return [box.width, box.height, style.backgroundColor, style.borderRadius];
    })()`), [225, 225, "rgb(255, 255, 255)", "0px"]);
    assert.equal((await paint("Code", ["sample B"]))[1], "扫完，两边会显示同一个数，都点「是」。");
    assert.equal(await read("oldCode.isConnected"), false);
    assert.deepEqual(await paint("Joining"), ["正在连上…", ""]);
    assert.equal(await read("body.childElementCount"), 0);
    assert.deepEqual(await paint("Digits", ["003 456", false]), ["在那台电脑上也点「是」。", "003 456"]);
    assert.deepEqual(await paint("Digits", ["001 009", true]), ["在那台手机上也点「是」。", "001 009"]);
    assert.equal(await read("body.querySelectorAll('button').length"), 0);
    assert.deepEqual(await paint("Moving", [true, 0, 0]), ["正在带过去…", ""]);
    assert.deepEqual(await paint("Moving", [false, 2, 5]), ["正在带过来…", ""]);
    assert.equal(await read("body.childElementCount"), 0);
    assert.deepEqual(await read("codes"), ["sample A", "sample B"]);
  });

  await t.test("every reason replaces the code, and a later code replaces the failure", async () => {
    for (const phase of ["Ask", "Digits"]) {
      await paint(phase, ["123 456", true]);
      assert.deepEqual(await paint("Failed", ["Lost"]), ["断开了，再扫一次就好。", ""]);
      await paint(phase, ["123 456", false]);
      assert.deepEqual(await paint("Failed", ["SaidNo"]), ["没有合到一起，两边都没有动。", ""]);
    }
    const reasons = {
      same_person: "这两台已经是一起的，聊天都在。", both_have: "合起来超过了 8 个人，没法放在一起。两边的聊天都还在。",
      none_has: "两边都还没有聊天。先聊起来，再扫一次。", said_no: "没有合到一起，两边都没有动。",
      taken: "这个码不能用了，扫一下屏幕上新的那个。", lost: "断开了，再扫一次就好。",
      unfinished: "那边没有收完，再扫一次。", too_old: "有一边的页面是旧的。两边都刷新一下，再扫一次。",
      offline: "没连上网，连上再试。",
    };
    for (const [reason, explanation] of Object.entries(reasons)) {
      await paint("Code", ["example"]);
      assert.deepEqual(await paint("Failed", [reason]), [explanation, ""]);
      assert.equal(await read("body.childElementCount"), 0);
    }
    const start = await read("sent.length");
    assert.deepEqual(await paint("Failed", ["Stuck"]),
      ["几次都没接上。看看是不是还有别人在扫这个码，再试一次。", "重试"]);
    assert.equal(await read("sent.length"), start);
    await read("window.again = body.querySelector('button')");
    await tap("#dialog-body button");
    await read("again.click()");
    assert.deepEqual(await read("sent.slice(" + start + ")"), ["PairShow"]);
    await paint("Code", ["renewed"]);
    await read("again.click()");
    assert.deepEqual(await read("sent.slice(" + start + ")"), ["PairShow"]);
    assert.equal(await read("body.querySelectorAll('canvas').length"), 1);
    assert.deepEqual(await paint("Off"), ["", ""]);
    assert.equal(await read("body.childElementCount"), 0);
  });

  await t.test("five languages fit the narrow sheet in both themes", async () => {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, mobile: true, deviceScaleFactor: 1 });
    for (const value of ["light", "dark"]) {
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
      await frame();
      for (const [lang, no, yes] of [
        ["zh", "不是", "是"], ["zh-TW", "不是", "是"], ["en", "No", "Yes"],
        ["ja", "いいえ", "はい"], ["ko", "아니요", "예"],
      ]) {
        await paint("Ask", ["003 456", false], lang);
        assert.deepEqual(await read("[...body.querySelectorAll('button')].map(b => b.textContent)"), [no, yes]);
        assert.equal(await read(`(() => {
          const digits = body.querySelector("strong");
          return digits.textContent === "003 456" && parseFloat(getComputedStyle(digits).fontSize) >= 48 &&
            dialog.scrollWidth <= dialog.clientWidth && dialog.offsetWidth <= innerWidth &&
            [...body.querySelectorAll("button")].every(b => b.offsetHeight >= 44 && b.scrollWidth <= b.clientWidth);
        })()`), true, lang + " " + value);
      }
    }
    assert.equal(await read("codes.at(-1)"), "renewed");
  });

  await t.test("the code and answers fit a short landscape screen", async () => {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 568, height: 320, mobile: true, deviceScaleFactor: 1 });
    await frame();
    for (const [lang, where] of [
      ["zh", "都点「是」"], ["zh-TW", "都點「是」"], ["en", "Say yes on both."],
      ["ja", "どちらでも"], ["ko", "둘 다"],
    ]) {
      const [, note] = await paint("Code", ["example"], lang);
      assert(note.includes(where), lang);
      assert.deepEqual(await read(`(() => {
        const c = body.querySelector("canvas").getBoundingClientRect();
        return [c.width, c.height, dialog.scrollHeight <= dialog.clientHeight, dialog.scrollWidth <= dialog.clientWidth];
      })()`), [225, 225, true, true], lang);
      assert(await read(`document.getElementById("dialog-close").getBoundingClientRect().left >
        document.getElementById("dialog-title").getBoundingClientRect().right`), lang);
      await paint("Ask", ["003 456", false], lang);
      assert.equal(await read("dialog.scrollHeight <= dialog.clientHeight"), true, lang);
      assert.equal(await read("document.activeElement === body.querySelector('button')"), true, lang);
    }
  });
});

test("tapping Close while connecting never answers the next pairing question", async t => {
  const { open, read, tap, key, cdp, frame } = await uiBrowser(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await open(390);
  await read(`(${mount})()`);
  for (const [width, height] of [[320, 568], [390, 844], [568, 320]]) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
    await read('sent.length = 0; paint("Joining")');
    await frame();
    const [left, x, y] = await read(`(() => {
      const r = document.getElementById("dialog-close").getBoundingClientRect();
      return [r.left, r.left + r.width / 2, r.top + r.height / 2];
    })()`);
    await tap("#dialog-close", async () => {
      await read('paint("Ask", ["003 456", false])');
      await frame();
    }, undefined, true);
    assert.deepEqual(await read("sent"), [], "the question appeared during a press");

    // A fresh tap can also arrive just after the question appears.
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await frame();
    assert.deepEqual(await read("sent"), [], "a single tap at the old close position");
    assert(await read(`[...body.querySelectorAll("button")].every(b =>
      b.getBoundingClientRect().right < ${left} && b.offsetWidth >= 44 && b.offsetHeight >= 44)`));
    await tap(".pair-answers button:last-child", undefined, undefined, true);
    assert.deepEqual(await read("sent"), ["PairYes 003 456"]);
    await read('paint("Ask", ["003 456", false])');
    await key("Enter", 13);
    assert.deepEqual(await read("sent"), ["PairYes 003 456", "PairNo"]);
  }
});

async function chatPage(phone, assets, loadPair, lang = "zh") {
  const { mountChat } = await import("/chat.mjs");
  const media = window.matchMedia.bind(window);
  window.matchMedia = q => q === "(pointer: coarse)" ? { matches: phone } : media(q);
  const sent = [];
  const chat = mountChat({
    root: document.getElementById("app"), composer: document.getElementById("ime"), lang, assets, loadPair,
    send: cmd => { sent.push(cmd); return true; }, copy() { throw Error("unexpected copy"); },
  });
  const say = (t, ...a) => chat.receive({ t, a });
  const addChat = id => say("HydrateChannel", {
    channel_id: id, peer_user_id: "peer", peer_display_name: "Maya", people: [],
    over: { t: "GoesOn", a: [] }, can_send: true, waits: false,
  });
  Object.assign(window, { chat, say, sent, addChat, sheet: document.getElementById("chat-dialog") });
}

test("phone instructions fit in both themes without any pairing download", { timeout: 30000 }, async t => {
  const { open, read, cdp, frame } = await uiBrowser(t);
  const fits = () => read("sheet.open && sheet.scrollHeight <= sheet.clientHeight && sheet.scrollWidth <= sheet.clientWidth");
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    await open(320);
    await read(`(${chatPage})(true, {}, null, "${lang}")`);
    await read(`{
      const later = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) => ms === 2000 ? fn() : later(fn, ms, ...args);
      window.requestIdleCallback = fn => { window.idlePair = fn; };
      say("SignIn", "In", "", false);
      say("Pair", "Off");
      chat.ready();
      document.getElementById("more").click();
    } void 0`);
    await read('new Promise((yes, no) => { let n = 0; const tick = () => document.getElementById("menu-pair") ? yes() : ++n > 200 ? no(new Error("Timed out waiting for #menu-pair")) : setTimeout(tick, 10); tick(); })');
    const words = chatWords(lang);
    assert.equal(await read('document.getElementById("menu-pair").textContent'), words.fromComputer);
    await read('document.getElementById("menu-pair").click()');
    assert.equal(await read("!!window.idlePair"), false);
    const how = await read('sheet.querySelector("#dialog-body p").textContent');
    assert(how.includes("monoid.link/pair"), lang);
    assert(!how.includes(words.pairToPhone) && !how.includes(words.fromPhone), "no menu step required");
    assert.equal(await read('document.getElementById("dialog-title").textContent'), words.pairToPhone);
    assert.equal(await read("!!sheet.querySelector('#dialog-body button, canvas')"), false);
    for (const value of ["light", "dark"]) {
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
      for (const [width, height] of [[320, 568], [568, 320]]) {
        await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
        await frame();
        assert(await fits(), lang + " " + value + " " + width);
      }
    }
    // The account reaches the same phone instructions without downloading QR code support.
    await read('document.getElementById("dialog-close").click()');
    await frame();
    await read('document.getElementById("app-me").click(); sheet.querySelector("#account-privacy").click()');
    assert.equal(await read('sheet.querySelector("#account-pair").textContent'), words.fromComputer);
    await read('sheet.querySelector("#account-pair").click()');
    assert.equal(await read('document.getElementById("dialog-title").textContent'), words.pairToPhone);
    assert.equal(await read('sheet.querySelector("#dialog-body p").textContent'), how);
    assert(await fits(), lang);
    assert.deepEqual(await read("performance.getEntriesByType('resource').map(e => new URL(e.name).pathname).filter(n => /pair|link_web_qr/.test(n))"), []);
    assert.deepEqual(await read('sent.filter(c => c.t.startsWith("Pair"))'), []);
  }
});

test("a finger held on Yes cannot accept a replacement pairing code", async t => {
  const { open, read, tap, cdp, frame } = await uiBrowser(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await open(320);
  await read(`(${chatPage})(true)`);
  await read(`chat.ready(); say("Pair", "Ask", "003 456", true);
    new Promise(resolve => {
      const check = () => sheet.querySelector(".pair-answers") ? resolve() : requestAnimationFrame(check);
      check();
    })`);
  const yes = ".pair-answers button:last-child";
  const answers = () => read('sent.filter(c => c.t.startsWith("Pair")).map(c => [c.t, ...c.a].join(" "))');
  await tap(yes, async () => {
    await read('say("Pair", "Ask", "123 456", true)');
    await frame();
  }, null, true);
  assert.deepEqual(await answers(), []);
  assert.equal(await read("document.activeElement.textContent"), "不是");
  assert.equal(await read('sheet.querySelector("strong").textContent'), "123 456");
  await tap(yes, null, null, true);
  assert.deepEqual(await answers(), ["PairYes 123 456"]);
});

async function cancelRefresh(read, tap) {
  await read(`say("Pair", "Code", "sample");
    new Promise(resolve => {
      const check = () => sheet.querySelector("#dialog-body button") ? resolve() : requestAnimationFrame(check);
      check();
    })`);
  assert.match(await read("sheet.innerText"), /页面有新版本/);
  assert.match(await read("sheet.innerText"), /没发/);
  assert.equal(await read("document.activeElement.textContent"), "取消");
  assert.equal(await read("sheet.querySelectorAll('#dialog-body button').length"), 1);
  await tap("#dialog-body button");
  assert.equal(await read("sheet.open"), false);
}

test("a missing pairing file keeps the draft and selection without a destructive refresh", { timeout: 30000 }, async t => {
  const { open, read, tap, type } = await uiBrowser(t);
  for (const assets of [{ pair: "gone.mjs" }, { pairCss: "gone.css" }, { qr: "gone.wasm" }]) {
    await open(1280);
    await read(`(${chatPage})(false, ${JSON.stringify(assets)})`);
    await read('say("Pair", "Off"); chat.ready()');
    await tap("#ime");
    await type("A draft");
    await read('document.getElementById("ime").setSelectionRange(1, 4, "backward")');
    await cancelRefresh(read, tap);
    assert.deepEqual(await read(`((e) => [e.value, e.selectionStart, e.selectionEnd, e.selectionDirection])(
      document.getElementById("ime"))`), ["A draft", 1, 4, "backward"]);
  }
});

test("the refresh warning also covers a draft for a cancelled invitation", async t => {
  const { open, read, tap, type, key } = await uiBrowser(t);
  await open(1280);
  await read(`(${chatPage})(false, { pair: "gone.mjs" })`);
  await read('say("Pair", "Off"); chat.ready()');
  const invitation = () => read('chat.opening(); say("LinkOpened", { channel_id: "new", name: "Lin", task: "Friday?", ai: "" })');
  await invitation();
  await key("Enter", 13);
  await type("A draft for Lin");
  await tap("#notice button");
  assert.equal(await read('document.getElementById("ime").value'), "");
  await cancelRefresh(read, tap);
  await invitation();
  await key("Enter", 13);
  assert.equal(await read('document.getElementById("ime").value'), "A draft for Lin");
  assert.deepEqual(await read('sent.filter(c => c.t === "SendMessage")'), []);
});

test("closing or replacing a pending download sends no pairing commands", async t => {
  const { open, read, tap, frame } = await uiBrowser(t);
  await open(1280);
  await read(`window.loading = Promise.withResolvers(); (${chatPage})(false, {}, () => loading.promise)`);
  await read('say("Pair", "Off"); chat.ready()');
  const start = () => read('void chat.beginPair({ t: "PairShow", a: [] }, true)');
  await start();
  await tap("#dialog-close");
  await start();
  await read("chat.opening(); loading.resolve()");
  await frame();
  assert.deepEqual(await read('sent.filter(c => c.t.startsWith("Pair"))'), []);
});

test("removal cancels a download's intent and only a fresh scan dismisses the notice", async t => {
  const { open, read, frame } = await uiBrowser(t);
  await open(390);
  await read(`window.loading = Promise.withResolvers(); (${chatPage})(true, {}, () => loading.promise)`);
  await read('say("SignIn", "In", "", false); say("Pair", "Off"); chat.ready(true); void chat.beginPair({ t: "PairScan", a: ["first"] })');
  await read('say("RemovedHere", "Computer"); loading.resolve()');
  await frame();
  const sent = () => read('sent.filter(c => c.t === "StartAnew" || c.t.startsWith("Pair"))');
  assert.deepEqual(await sent(), []);
  assert(await read('!sheet.open && !!document.querySelector("#removed-here")'));
  await read('chat.beginPair({ t: "PairScan", a: ["second"] })');
  assert.deepEqual(await sent(), [{ t: "StartAnew", a: [] }, { t: "PairScan", a: ["second"] }]);
  assert.equal(await read('document.querySelector("#removed-here")'), null);
});

test("only the current scan enters pairing after its code is available", async t => {
  const { open, read, frame } = await uiBrowser(t);
  await open(390);
  await read(`window.loading = Promise.withResolvers(); (${chatPage})(true, {}, () => loading.promise)`);
  await read('say("SignIn", "In", "", false); say("Pair", "Off"); chat.ready(true)');
  for (const scan of ["first", "second"]) {
    await read(`void chat.beginPair({ t: "PairScan", a: ["${scan}"] })`);
  }
  const commands = () => read('sent.filter(c => c.t.startsWith("Pair"))');
  await frame();
  assert.deepEqual(await commands(), []);
  await read("loading.resolve()");
  await frame();
  assert.deepEqual(await commands(), [{ t: "PairScan", a: ["second"] }]);
});

test("a missing pairing core protects a draft in a different chat", async t => {
  const { open, read, tap, type, frame } = await uiBrowser(t);
  await open(1280);
  await read(`(${chatPage})(false, {}, async () => { throw new Response(null, {status: 404}); })`);
  await read('say("SignIn", "In", "", false); say("Pair", "Off"); addChat("a"); say("GoOnWith", "a"); chat.ready()');
  await frame();
  await tap("#rooms button");
  await tap("#ime");
  await type("A draft for Maya");
  await read('document.getElementById("ime").setSelectionRange(2, 8, "backward")');
  await tap("#list-new");
  const editor = () => read("document.getElementById('ime').value");
  assert.equal(await editor(), "");
  await read('chat.beginPair({ t: "PairShow", a: [] }, true)');
  await frame();
  assert.equal(await read("location.pathname"), "/");
  assert.match(await read("sheet.innerText"), /没发/);
  assert.equal(await read("document.activeElement.textContent"), "取消");
  await tap("#dialog-body button");
  assert.equal(await read("sheet.open"), false);
  assert.equal(await editor(), "");
  await tap("#rooms button");
  assert.deepEqual(await read(`((e) => [e.value, e.selectionStart, e.selectionEnd, e.selectionDirection])(
    document.getElementById("ime"))`), ["A draft for Maya", 2, 8, "backward"]);
  assert.deepEqual(await read('sent.filter(c => c.t.startsWith("Pair") || c.t === "SendMessage")'), []);
});

test("a missing pairing core cannot replace the page while an outgoing message is pending", async t => {
  const { open, read, tap, type, frame } = await uiBrowser(t);
  await open(1280);
  await read(`(${chatPage})(false, {}, async () => { throw new Response(null, {status: 404}); })`);
  await read('say("SignIn", "In", "", false); say("Pair", "Off"); addChat("a"); say("GoOnWith", "a"); chat.ready()');
  await frame();
  await tap("#rooms button");
  await tap("#ime");
  await type("A message in flight");
  await tap("#send");
  assert.equal(await read("document.getElementById('ime').value"), "");
  await read('chat.beginPair({ t: "PairShow", a: [] }, true)');
  await frame();
  assert.match(await read("sheet.innerText"), /没发/);
  await tap("#dialog-body button");
  assert.match(await read('document.getElementById("messages").innerText'), /A message in flight/);
  assert.deepEqual(await read('sent.filter(c => c.t === "SendMessage").map(c => c.a[2])'), ["A message in flight"]);
  assert.deepEqual(await read('sent.filter(c => c.t.startsWith("Pair"))'), []);
});

test("idle preparation skips data savers and scanners, and a failed download can be retried", { timeout: 30000 }, async t => {
  const { open, read } = await uiBrowser(t);
  for (const [saving, scanning] of [[true, false], [false, true], [false, false]]) {
    await open(1280);
    await read(`(${chatPage})(false)`);
    const prepared = await read(`(async () => {
      Object.defineProperty(navigator, "connection", { value: { saveData: ${saving} } });
      const later = window.setTimeout;
      window.setTimeout = (fn, ms, ...args) => ms === 2000 ? fn() : later(fn, ms, ...args);
      let warm;
      window.downloads = 0;
      window.fetch = async () => { downloads++; return new Response(null, { status: 503 }); };
      window.requestIdleCallback = fn => { warm = fn; };
      say("Pair", "Off");
      chat.ready(${scanning});
      if (warm) await warm();
      return [downloads, sheet.open, sent.some(cmd => cmd.t === "PairShow")];
    })()`);
    const idle = saving || scanning ? 0 : 1;
    assert.deepEqual(prepared, [idle, false, false]);
    if (!scanning) {
      await read('say("Pair", "Code", "sample")');
      await read(`new Promise(resolve => {
        const check = () => sheet.querySelector(".pair-code button") ? resolve() : requestAnimationFrame(check);
        check();
      })`);
      assert.deepEqual(await read('[downloads, sheet.querySelector(".pair-code button").textContent]'), [idle + 1, "重试"]);
    }
  }
});

test("opening a device code does not require a menu action", { timeout: 30000 }, async t => {
  const { open, read, tap, frame } = await uiBrowser(t);
  await open(1280);
  await read(`(${chatPage})(false)`);
  await read(`
    // Exercise the real asynchronous draw path with an in-memory encoder.
    window.requests = 0;
    window.encodes = 0;
    window.fetch = url => {
      if (!url.pathname.endsWith("/link_web_qr.wasm")) throw Error("unexpected request");
      requests++;
      return Promise.resolve(new Response());
    };
    WebAssembly.compile = async () => ({});
    WebAssembly.instantiate = async (_, { web }) => ({
      exports: { memory: new WebAssembly.Memory({ initial: 1 }), ml_qr_encode(n) {
        web.ml_qr_read(0, n);
        web.ml_qr_draw(1024, 37);
        encodes++;
      } }
    });
    say("Pair", "Off");
    chat.ready();
    say("Pair", "Code", "sample A");
  `);
  await read(`new Promise(resolve => {
    const ready = () => sheet.querySelector(".pair-code canvas, .pair-code button") ?
      resolve(true) : requestAnimationFrame(ready);
    ready();
  })`);
  assert.deepEqual(await read('[sheet.open, sheet.querySelector("canvas")?.width, encodes, requests]'),
    [true, 225, 1, 1]);
  await read(`say("Pair", "Code", "sample B"); say("Pair", "Ask", "003 456", true)`);
  await frame();
  assert.equal(await read('sheet.querySelector("strong").innerText'), "003 456");
  assert.deepEqual(await read('[!!sheet.querySelector("canvas"), encodes, requests]'), [false, 1, 1]);
  await tap("#dialog-close");
  assert.deepEqual(await read('sent.filter(c => c.t.startsWith("Pair")).map(c => c.t)'), ["PairStop"]);
});

test("touch opens the profile without starting to edit the name", async t => {
  const { open, read, tap, cdp, type, frame, key } = await uiBrowser(t);
  const touch = selector => tap(selector, null, null, true);
  for (const [width, height] of [[320, 568], [568, 320], [844, 390]]) {
    await open(width);
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await read(`(${chatPage})(true)`);
    await read('say("Pair", "Off"); chat.ready()');
    await touch("#app-me");
    assert.equal(await read("document.activeElement.id"), "dialog-title");
    await key("Escape", 27);
    await read('addChat("home"); say("GoOnWith", "home")');
    if (width < 768) await touch("#history");
    await touch("#profile");
    assert.equal(await read("document.activeElement.id"), "dialog-title");
    assert(await read("sheet.scrollWidth <= sheet.clientWidth && sheet.getBoundingClientRect().bottom <= innerHeight + 1"));
    assert(await read('sheet.querySelector("#dialog-body input").offsetHeight >= 44'));
    await touch("#dialog-body input");
    assert(await read('document.activeElement.matches("#dialog-body input")'));
    await type("Lin");
    await read('document.querySelector("#save-name").scrollIntoView({ block: "center" })');
    await touch("#save-name");
    assert.deepEqual(await read('sent.filter(c => c.t === "SetDisplayName").map(c => c.a)'), [["Lin"]]);
    await read('say("HydrateProfile", "", "Lin"); say("DisplayNameSaveDone", true)');
    await frame();
    assert(!await read("sheet.open"));
    assert.equal(await read('document.querySelector("#profile bdi").innerText'), "Lin");
  }
});

test("chat controls and device pairing events share one modal", { timeout: 30000 }, async t => {
  const { open, read, tap, key, frame, back, cdp } = await uiBrowser(t);
  const run = async script => { await read(script); await frame(); };
  const emit = (...a) => run('say("Pair", ...' + JSON.stringify(a) + ')');
  const sent = () => read('sent.filter(c => c.t.startsWith("Pair")).map(c => [c.t, ...c.a].join(" "))');
  const active = () => read('sheet.open');
  const wait = condition => read(`new Promise((resolve, reject) => {
    let count = 0;
    function check() {
      if (${condition}) return resolve(true);
      if (++count > 120) return reject(Error("pair sheet did not update"));
      requestAnimationFrame(check);
    }
    check();
  })`);
  await open(1280);
  await run(`(${chatPage})(false)`);
  await run('say("SignIn", "In", "", false); chat.ready()');
  await tap("#more");
  await waitFor(read, "#chat-dialog[open]");
  assert(await read('document.getElementById("menu-pair").disabled'));
  await key("Escape", 27);
  const bottom = await read('document.getElementById("ime").getBoundingClientRect().bottom');
  await emit("Off");
  assert.equal(await read('document.getElementById("ime").getBoundingClientRect().bottom'), bottom);
  assert(!await read('performance.getEntriesByType("resource").some(r => /pair|qr/.test(r.name))'));
  await tap("#app-me");
  await tap("#account-privacy");
  assert.equal(await read('sheet.querySelector("#account-pair").textContent'), "从手机同步");
  await key("Escape", 27);
  assert(!await active());
  await tap("#more");
  await waitFor(read, "#menu-pair");
  await tap("#menu-pair");
  assert.deepEqual(await sent(), ["PairShow"]);
  await emit("Joining");
  await wait('sheet.querySelector("h2").textContent === "正在连上…"');
  await emit("Ask", "003 456", true);
  assert.equal(await read("document.activeElement.textContent"), "不是");
  await tap(".pair-answers button:last-child");
  await emit("Digits", "003 456", true);
  assert.deepEqual(await sent(), ["PairShow", "PairYes 003 456"]);
  assert.deepEqual(await read('[sheet.querySelector("strong").textContent, !!sheet.querySelector(".pair-answers")]'), ["003 456", false]);
  // Hold just the one-second timer. Intermediate progress cannot reset it.
  await run(`window.delays = [];
    const timeout = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) =>
      ms === 1000 ? delays.push(fn) : timeout(fn, ms, ...args)`);
  await emit("Moving", false, 2, 4);
  await emit("Moving", false, 3, 4);
  assert.equal(await read("delays.length"), 1);
  assert.equal(await read("getComputedStyle(sheet).visibility"), "hidden");
  assert(!await read('sheet.querySelector("#pair-check, button:not([disabled]), canvas")'));
  assert.equal(await read("history.state?.mlChat"), undefined, "desktop keeps its own history");
  await key("Escape", 27);
  await run('document.getElementById("dialog-close").click()');
  assert(await active());
  await run("delays.shift()()");
  assert.equal(await read("getComputedStyle(sheet).visibility"), "visible");
  assert.equal(await read('sheet.querySelector("h2").textContent'), "正在带过来…");
  assert(!await read('sheet.querySelector("progress")'));
  // Repeated native close requests can fire a non-cancelable cancel event.
  for (let i = 0; i < 2; i++) {
    await key("Escape", 27);
    await frame();
    assert(await active(), "Escape must not dismiss a transfer");
  }
  await emit("Done", false, false);
  assert(!await active());
  assert(!await read('document.getElementById("chat-note").textContent'));
  await run('say("HydrateProfile", "", "Lin"); addChat("home"); say("GoOnWith","home")');
  assert.equal(await read('sent.filter(c => c.t === "ChatUp").at(-1).a[0]'), "home");
  assert(await read('!document.getElementById("pair-start")'));
  assert.deepEqual(await read('[...document.querySelectorAll("#profile > :is(span, bdi)")].map(n => n.innerText)'), ["我", "Lin"]);
  await tap("#profile");
  assert.deepEqual(await read('[document.activeElement.id, sheet.querySelector("input").value]'), ["dialog-title", "Lin"]);
  assert.equal(await read('sheet.querySelector("#account-pair").textContent'), "从手机同步");
  await tap("#account-pair");
  assert.deepEqual(await sent(), ["PairShow", "PairYes 003 456", "PairShow"]);
  await emit("Failed", "TooOld");
  assert.match(await read("sheet.innerText"), /旧的/);
  await key("Escape", 27);
  assert(!await active());
  assert.deepEqual(await sent(), ["PairShow", "PairYes 003 456", "PairShow", "PairStop"]);

  await emit("Moving", true, 0, 0);
  await emit("Done", true, true);
  assert.equal(await read('document.getElementById("chat-note").innerText'), "手机上也有了");
  await run("delays.shift()()");
  assert(!await active(), "short transfers never reopen the sheet");
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'), "desktop sidebar stays docked open");

  await tap("#profile");
  await key("Escape", 27);
  await frame();
  assert(!await active(), "the next dialog accepts Escape again");

  await open(390);
  const initial = await read('document.getElementById("ime").getBoundingClientRect().bottom');
  await run(`(${chatPage})(true)`);
  await run('say("SignIn", "In", "", false)');
  await emit("Off");
  await run('chat.ready()');
  assert.equal(await read('document.getElementById("ime").getBoundingClientRect().bottom'), initial);
  await tap("#more");
  await waitFor(read, "#menu-pair");
  await tap("#menu-pair");
  await wait('sheet.innerText.includes("monoid.link")');
  assert.equal(await read('document.getElementById("dialog-title").textContent'), "在手机上接着聊");
  assert.equal(await read('sheet.querySelector("#dialog-body p").textContent'),
    "电脑上打开 monoid.link/pair，再用手机自带的相机扫那个码。");
  await back();
  assert(!await active());
  assert.deepEqual(await sent(), []);
  await run('say("HydrateProfile", "", "林".repeat(48)); addChat("here"); say("GoOnWith","here")');
  assert(await read('!document.getElementById("pair-start")'));
  await tap("#history");
  assert(await read(`(() => {
    const name = document.querySelector("#profile bdi");
    const me = document.querySelector("#profile span");
    return me.innerText === "我" && me.offsetWidth && name.scrollWidth > name.clientWidth
      && name.parentNode.scrollWidth <= name.parentNode.clientWidth;
  })()`));
  await tap("#profile");
  assert.equal(await read('sheet.querySelector("#dialog-body input").value'), "林".repeat(48));
  assert.equal(await read('sheet.querySelector("#account-pair").textContent'), "从电脑同步");
  await tap("#account-pair");
  await wait('sheet.innerText.includes("monoid.link")');
  assert.equal(await read('document.getElementById("dialog-title").textContent'), "在手机上接着聊");
  assert(!await read('sheet.querySelector("canvas, .pair-code, .pair-answers")'));
  await back();
  assert(!await active());
  assert.deepEqual(await sent(), []);
  await emit("Ask", "001 009", false);
  await wait('sheet.querySelector(".pair-answers")');
  assert(await read('document.activeElement === sheet.querySelector(".pair-answers button")'));
  await key("Enter", 13);
  assert.deepEqual(await sent(), ["PairNo"]);
  await emit("Off");
  assert(!await active());
  await emit("Moving", true, 0, 0);
  await back();
  assert(await active());
  assert(!await read('sheet.querySelector("progress")'));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, mobile: true, deviceScaleFactor: 1 });
  await frame();
  await back();
  assert(await active());
  assert.equal(await read("history.state?.mlChat"), 1, "Back still belongs to the transfer in landscape");
  await back();
  assert(await active());
  await emit("Done", true, false);
  assert.equal(await read('document.getElementById("chat-note").innerText'), "电脑上也有了");
  await wait("!history.state?.mlChat");
  assert(!await active());
  assert.deepEqual(await sent(), ["PairNo"]);

  await emit("Moving", false, 1, 2);
  assert.equal(await read("history.state?.mlChat"), 1, "a transfer can begin in landscape too");
  await back();
  assert(await active());
  await emit("Off");
  await wait("!history.state?.mlChat");
  assert(!await active());
});

test("unsigned-in guests never see sync entries and /pair asks them to sign in", async t => {
  const { open, read, tap, key } = await uiBrowser(t);
  await open(1280);
  await read(`(${chatPage})(false)`);
  await read('say("SignIn", "Out", "", false); say("Pair", "Off"); chat.ready()');
  await tap("#more");
  await waitFor(read, "#chat-dialog[open]");
  assert(await read('document.getElementById("menu-pair").hidden'));
  await tap("#menu-me");
  assert(await read('document.getElementById("account-pair").hidden'));
  await key("Escape", 27);
  const words = chatWords("zh");
  for (const cmd of [{ t: "PairShow", a: [] }, { t: "PairScan", a: ["guest-scan"] }]) {
    await read(`chat.beginPair(${JSON.stringify(cmd)})`);
    assert(await read('sheet.open && sheet.classList.contains("pair-signin")'));
    assert.equal(await read('document.getElementById("dialog-title").textContent'), words.pairSignInTitle);
    assert.equal(await read('sheet.querySelector("#dialog-body button.primary").textContent'), words.signIn);
    assert.deepEqual(await read('sent.filter(c => c.t === "PairShow" || c.t === "PairScan")'), []);
    await key("Escape", 27);
  }
  await read('chat.beginPair({ t: "PairShow", a: [] })');
  await tap("#dialog-body button.primary");
  assert.deepEqual(await read('sent.filter(c => c.t === "SignIn").map(c => c.t)'), ["SignIn"]);
});

test("both pairing core and sheets.mjs returning 404 still protect an unsent draft", async t => {
  const { open, read, tap, type, frame } = await uiBrowser(t);
  await open(1280);
  await read(`(${chatPage})(false, { sheets: "/missing-sheets.mjs" }, async () => { throw new Response(null, {status: 404}); })`);
  await read('say("SignIn", "In", "", false); say("Pair", "Off"); addChat("a"); say("GoOnWith", "a"); chat.ready()');
  await frame();
  await tap("#rooms button");
  await tap("#ime");
  await type("Keep this draft");
  await tap("#list-new");
  await read('chat.beginPair({ t: "PairShow", a: [] }, true)');
  await frame();
  assert.equal(await read("location.pathname"), "/");
  assert.match(await read("sheet.innerText"), /没发/);
  assert.equal(await read("document.activeElement.textContent"), "取消");
  await tap("#dialog-body button");
  assert.equal(await read("sheet.open"), false);
  await tap("#rooms button");
  assert.equal(await read("document.getElementById('ime').value"), "Keep this draft");
  // Also clicking #more while dialog is closed when sheets.mjs is 404 must open the dialog and protect the draft.
  await tap("#more");
  await waitFor(read, "#chat-dialog[open] #dialog-body button");
  assert.equal(await read("sheet.open"), true);
  assert.match(await read("sheet.innerText"), /没发|未保存/);
  await tap("#dialog-body button");
  assert.equal(await read("sheet.open"), false);
  assert.equal(await read("document.getElementById('ime').value"), "Keep this draft");
});

test("sheets.mjs first failure retries cleanly for openAiSheet, openDevices, and clears commaBack", async t => {
  // 1. openAiSheet: offers Retry + copyLocal, then retries and loads comma sheet
  {
    const { open, read, tap, frame, cdp, events } = await uiBrowser(t);
    await open(1280);
    await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/sheets.mjs*" }] });
    let failed = false;
    events.on("Fetch.requestPaused", async ({ requestId, request }) => {
      if (!failed && !request.url.includes("?retry=")) {
        failed = true;
        await cdp("Fetch.failRequest", { requestId, errorReason: "Failed" });
      } else {
        await cdp("Fetch.continueRequest", { requestId });
      }
    });
    await read(`(${chatPage})(false, { comma: "/comma.mjs" })`);
    await read('say("SignIn", "In", "", false); say("Pair", "Off"); addChat("a"); say("GoOnWith", "a"); chat.ready()');
    await frame();
    await tap("#rooms button");
    await tap("#copy-ai");
    await read('new Promise((y, n) => { let i = 0; const f = () => sheet.open ? y() : ++i > 200 ? n(Error("no error dialog")) : setTimeout(f, 10); f(); })');
    const btns = await read('[...sheet.querySelectorAll("#dialog-body button")].map(b => b.textContent)');
    assert.deepEqual(btns, ["重试", chatWords("zh").copyLocal]);
    await tap("#dialog-body button.primary");
    await read('new Promise((y, n) => { let i = 0; const f = () => sheet.classList.contains("picker") ? y() : ++i > 200 ? n(Error("no picker after retry")) : setTimeout(f, 10); f(); })');
    assert(failed);
  }
  // 2. openDevices: preserves edited name across sheets.mjs failure + retry
  {
    const { open, read, tap, frame, cdp, events } = await uiBrowser(t);
    await open(1280);
    await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/sheets.mjs*" }] });
    let failed = false;
    events.on("Fetch.requestPaused", async ({ requestId, request }) => {
      if (!failed && !request.url.includes("?retry=")) {
        failed = true;
        await cdp("Fetch.failRequest", { requestId, errorReason: "Failed" });
      } else {
        await cdp("Fetch.continueRequest", { requestId });
      }
    });
    await read(`(${chatPage})(false)`);
    await read(`say("SignIn", "In", "", false); say("Pair", "Off");
      say("Devices", [
        { id: "here", name: "Mac", this: true, kind: "Computer", state: "In", added_at_ms: "1000" },
        { id: "other", name: "Phone", this: false, kind: "Phone", state: "In", added_at_ms: "2000" },
      ]);
      chat.ready()`);
    await tap("#app-me");
    await tap("#account-privacy");
    await read('document.querySelector("#dialog-body input").value = "Edited Name"');
    await read('document.getElementById("open-devices").scrollIntoView({ block: "center" })');
    await tap("#open-devices");
    await read('new Promise((y, n) => { let i = 0; const f = () => sheet.querySelector("#dialog-body button.primary") ? y() : ++i > 200 ? n(Error("no retry button")) : setTimeout(f, 10); f(); })');
    assert(failed);
    await tap("#dialog-body button.primary");
    await read('new Promise((y, n) => { let i = 0; const f = () => document.querySelector(".device-rows") ? y() : ++i > 200 ? n(Error("no device rows")) : setTimeout(f, 10); f(); })');
    await frame();
    await tap(".device-back");
    await read('new Promise((y, n) => { let i = 0; const f = () => document.querySelector("#dialog-body input") ? y() : ++i > 200 ? n(Error("no account input")) : setTimeout(f, 10); f(); })');
    assert.equal(await read('document.querySelector("#dialog-body input").value'), "Edited Name");
  }
  // 3. handleCommaCallback: resolves null and clears commaBack (no modal loop)
  {
    const { open, read, frame, cdp, events } = await uiBrowser(t);
    await open(1280);
    await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/sheets.mjs*" }] });
    let count = 0;
    events.on("Fetch.requestPaused", async ({ requestId }) => {
      count++;
      await cdp("Fetch.failRequest", { requestId, errorReason: "Failed" });
    });
    await read(`(${chatPage})(false, { comma: "/comma.mjs" })`);
    await read('say("SignIn", "In", "", false); say("Pair", "Off"); chat.ready()');
    const out = await read('chat.handleCommaCallback("code=abc&state=xyz")');
    assert.equal(out, null);
    assert.equal(await read("sheet.open"), false);
    const before = count;
    await read('document.getElementById("app-me").click()');
    await read('new Promise((y, n) => { let i = 0; const f = () => sheet.open ? y() : ++i > 200 ? n(Error("no profile")) : setTimeout(f, 10); f(); })');
    await read('document.getElementById("dialog-close").click()');
    await frame();
    assert.equal(count, before, "commaBack must not loop after closePanel()");
  }
});

test("switching rooms while sheets.mjs is loading cancels the stale menu click", async t => {
  const { open, read, tap, frame, cdp, events } = await uiBrowser(t);
  await open(1280);
  await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/sheets.mjs*" }] });
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  events.on("Fetch.requestPaused", async ({ requestId }) => {
    await paused;
    await cdp("Fetch.continueRequest", { requestId });
  });
  await read(`(${chatPage})(false)`);
  await read('say("SignIn", "In", "", false); say("Pair", "Off"); addChat("a"); say("GoOnWith", "a"); chat.ready()');
  await frame();
  await tap("#rooms button");
  await read('document.getElementById("more").click()');
  await tap("#list-new");
  release();
  await frame();
  await read('new Promise(r => setTimeout(r, 100))');
  assert.equal(await read("sheet.open"), false, "stale menu click must be canceled after switching rooms");
});

test("incoming call during joining when sheets.mjs fails shows #ring retry after invitation ends", async t => {
  const { open, read, tap, frame, cdp, events } = await uiBrowser(t);
  await open(1280);
  await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/sheets.mjs*" }] });
  let failed = false;
  events.on("Fetch.requestPaused", async ({ requestId, request }) => {
    if (!failed && !request.url.includes("?retry=")) {
      failed = true;
      await cdp("Fetch.failRequest", { requestId, errorReason: "Failed" });
    } else {
      await cdp("Fetch.continueRequest", { requestId });
    }
  });
  await read(`(${chatPage})(false)`);
  await read('say("SignIn", "In", "", false); say("Pair", "Off"); addChat("a"); say("GoOnWith", "a"); chat.ready()');
  await frame();
  await read('chat.opening(); say("LinkOpened", { channel_id: "b", name: "Maya", task: "", ai: false })');
  await frame();
  await read('say("Pair", "Rung", "123 456", true)');
  await read('new Promise(r => setTimeout(r, 80))');
  assert.equal(await read('document.querySelector("#ring")'), null, "#ring waits while joining dialog is open");
  await tap("#dialog-close");
  await waitFor(read, "#ring button");
  assert(failed);
  await tap("#ring button");
  await waitFor(read, "#ring .pair-answers button:enabled");
  assert.equal(await read('document.querySelector("#ring #pair-check strong").textContent'), "123 456");
});

test("pairPanel retries cleanly after sheets.mjs load failure", async t => {
  const { open, read, tap, frame, cdp, events } = await uiBrowser(t);
  await open(1280);
  await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/sheets.mjs*" }] });
  let failed = false;
  events.on("Fetch.requestPaused", async ({ requestId, request }) => {
    if (!failed && !request.url.includes("?retry=")) {
      failed = true;
      await cdp("Fetch.failRequest", { requestId, errorReason: "Failed" });
    } else {
      await cdp("Fetch.continueRequest", { requestId });
    }
  });
  await read(`(${chatPage})(false)`);
  await read('say("SignIn", "In", "", false); say("Pair", "Off"); chat.ready()');
  await frame();
  await read('say("Pair", "Ask", "003 456", true)');
  await waitFor(read, "#chat-dialog[open] #dialog-body button.primary");
  assert(failed);
  assert.equal(await read('document.querySelector("#dialog-title").textContent'), chatWords("zh").bad);
  await tap("#dialog-body button.primary");
  await waitFor(read, "#chat-dialog .pair-answers button:enabled");
  assert.equal(await read('document.querySelector("#pair-check strong").textContent'), "003 456");
});

test("lock or clear while sheets.mjs is loading cancels the stale dialog", async t => {
  for (const action of ["lock", "clear"]) {
    const { open, read, tap, frame, cdp, events } = await uiBrowser(t);
    await open(1280);
    await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/sheets.mjs*" }] });
    let release;
    const paused = new Promise(resolve => { release = resolve; });
    events.on("Fetch.requestPaused", async ({ requestId }) => {
      await paused;
      await cdp("Fetch.continueRequest", { requestId });
    });
    await read(`(${chatPage})(false)`);
    await read('say("SignIn", "In", "", false); say("Pair", "Off"); addChat("a"); say("GoOnWith", "a"); chat.ready()');
    await frame();
    await tap("#rooms button");
    await read('document.getElementById("more").click()');
    if (action === "lock") await read("chat.lock()");
    else await read('say("LocalChatsCleared")');
    release();
    await frame();
    await read('new Promise(r => setTimeout(r, 100))');
    assert.equal(await read("sheet.open"), false, `stale menu must not open after ${action}`);
  }
});

test("startSignIn with open account dialog and unsent draft shows #sign-draft inline when sheets.mjs fails", async t => {
  const { open, read, tap, type, frame, cdp, events } = await uiBrowser(t);
  await open(1280);
  await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/sheets.mjs*" }] });
  events.on("Fetch.requestPaused", async ({ requestId }) => {
    await cdp("Fetch.failRequest", { requestId, errorReason: "Failed" });
  });
  await read(`(${chatPage})(false)`);
  await read('say("SignIn", "Out", "", false); say("Pair", "Off"); addChat("a"); say("GoOnWith", "a"); chat.ready()');
  await frame();
  await tap("#rooms button");
  await tap("#ime");
  await type("unsent draft");
  await tap("#profile");
  await waitFor(read, "#dialog-body #sign-in");
  await tap("#dialog-body #sign-in");
  await waitFor(read, "#chat-dialog #sign-draft");
  assert.equal(await read('document.querySelector("#chat-dialog #sign-draft").getAttribute("role")'), "alert");
  const w = chatWords("zh");
  assert.equal(
    await read('document.querySelector("#chat-dialog #sign-draft").textContent'),
    w.hasDraftIn.replace("{}", w.newChat) + w.signDraft + " " + w.goSee,
  );
  assert.equal(await read('document.querySelector("#chat-dialog #sign-draft-go")?.textContent'), w.goSee);
});
