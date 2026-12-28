import assert from "node:assert/strict";
import { test } from "node:test";
import { browser } from "./chrome.mjs";
import { channel, chat } from "./chat-harness.mjs";

test("the editor is ready before the example, and a returning chat skips it", async t => {
  const { open, read, type, frame } = await browser(t);
  await open(390);
  await read(`(async () => {
    const style = document.createElement("link");
    style.rel = "stylesheet";
    style.href = "/boot.css";
    const done = new Promise(resolve => style.onload = resolve);
    document.head.append(style);
    await done;
    window.shown = id => {
      const el = document.getElementById(id);
      return !!el.offsetWidth && getComputedStyle(el).visibility === "visible";
    };
    document.documentElement.classList.add("starting");
  })()`);
  assert.deepEqual(await read('["ime", "invite", "intro", "copy-ai"].map(shown)'), [true, false, false, false]);
  await read('document.getElementById("ime").focus()');
  await type("K");
  await read('document.documentElement.classList.add("joining")');
  assert.deepEqual(await read('["ime", "send"].map(shown)'), [false, false]);
  await read(`(async () => {
    document.documentElement.classList.remove("joining");
    const { mountChat } = await import("/chat.mjs");
    window.commands = [];
    window.editor = document.getElementById("ime");
    window.chat = mountChat({ root: document.getElementById("app"), composer: editor, lang: "zh",
      copy: async () => true, send: cmd => commands.push(cmd) });
  })()`);
  assert.deepEqual(await read('[editor.value, shown("intro")]'), ["K", false]);
  await read(`editor.value = "";
    chat.receive({t:"HydrateChannel",a:[{channel_id:"a", peer_user_id:"other", peer_display_name:"Lin",
      waits:false, people:[], can_send:true, may_leave:true, over:{t:"GoesOn"}}]});
    chat.receive({t:"GoOnWith",a:["a"]});
    chat.ready()`);
  await frame();
  assert.deepEqual(await read('[shown("intro"), shown("more"), shown("ime")]'), [false, true, true]);
  await read(`editor.value = "first 🏡" + String.fromCharCode(0xd83d) + "last";
    editor.dispatchEvent(new Event("input"));
    document.getElementById("send").click()`);
  assert.equal(await read('commands.find(c => c.t === "SendMessage").a[2]'), "first 🏡�last");
});

test("only the empty home shows the guide, without replacing the editor or its draft", async t => {
  const { mount, run, read, type, tap, emit, visible, commands, resume } = await chat(t);
  for (const width of [390, 1280]) {
    await mount({ home: true, width });
    const mark = () => read('document.querySelector("#brand img").getAttribute("src")');
    assert.equal(await mark(), null);
    await run("chat.empty()");
    assert.equal(await mark(), null);
    assert(!await visible("#intro h1"));
    assert(!await visible("#how"));
    await tap("#ime");
    await type("Friday afternoon");
    await run('editor.setSelectionRange(2, 8, "backward"); chat.ready()');
    assert.equal(await mark(), "/favicon.svg");
    assert(await visible("#intro h1"));
    assert(await visible("#guide"));
    assert(await visible("#how"));
    await tap("#guide");
    await read(`new Promise(resolve => {
      if (document.body.scrollTop) resolve();
      else document.body.addEventListener("scroll", resolve, { once: true });
    })`);
    assert.deepEqual(await read("[document.body.scrollTop > 0, scrollY, location.hash, document.activeElement.id]"),
      [true, 0, "", "how"]);
    await run("chat.opening()");
    assert(!await visible("#how"));
    assert(!await visible("#intro h1"));
    await emit("LinkOpened", { channel_id: "new", name: "Maya", task: "Friday?", ai: "" });
    await tap("#dialog-close");
    assert.deepEqual(await read(`[editor === document.getElementById("ime"), editor.value,
      editor.selectionStart, editor.selectionEnd, editor.selectionDirection, document.body.scrollTop, scrollY]`),
      [true, "Friday afternoon", 2, 8, "backward", 0, 0]);
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
    assert.deepEqual(await commands("EnterByLink"), []);
    await tap("#send");
    assert.deepEqual((await commands("StartChatLinkOnly")).map(a => a[0]), ["Friday afternoon"]);
    assert(!await visible("#how"));
    assert(!await visible("#intro h1"));
    assert(!await visible("#brand img"));

    await mount({ home: true, width });
    await resume();
    assert.equal(await mark(), null);
    assert(!await visible("#intro h1"));
    assert(!await visible("#guide"));
    assert(!await visible("#how"));
  }
});

test("inviting either participant from home never shares unsent words", async t => {
  const { mount, run, read, tap, type, commands, visible, made } = await chat(t);
  for (const width of [390, 1280]) {
    for (const [selector, action, result] of [["#invite", "LinkFor", "link"], ["#copy-ai", "WordsFor", "instructions"]]) {
      await mount({ home: true, width });
      await run("chat.empty()");
      await tap("#ime");
      await type("Still editing");
      await tap(selector, () => run("chat.ready()"));
      assert.equal((await commands(action)).length, 1);
      const visits = await commands("StartChatLinkOnly");
      assert.deepEqual(visits.map(a => a[0]), [""]);
      assert.deepEqual(await read("[copied, activeCopy, editor.value]"), [[result], true, "Still editing"]);
      assert(!await visible("#how"));
      assert(await visible("#intro h1"));
      await made("new", visits[0][1]);
      assert(!await visible("#brand img"));
      assert(!await visible("#intro h1"));
    }
  }
});

test("the guide never extends the viewport that holds the keyboard and the first reply", async t => {
  const { mount, run, read, tap, type, cdp, commands, made, visible } = await chat(t);
  for (const width of [360, 390]) {
    const size = height => cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 3 });
    await mount({ home: true, width });
    await size(780);
    await run('chat.receive({ t: "Pair", a: ["Off"] }); chat.empty(); chat.ready()');
    await tap("#ime");
    await size(360);
    await type("Friday");
    const aboveKeyboard = () => read(`document.activeElement === editor &&
      document.scrollingElement.scrollHeight <= innerHeight && document.body.scrollTop === 0 &&
      editor.getBoundingClientRect().top >= 0 && editor.getBoundingClientRect().bottom <= visualViewport.height`);
    assert(await visible("#how"));
    assert(await aboveKeyboard());
    await tap("#send");
    assert(!await visible("#how"));
    assert(await aboveKeyboard());
    await made("new", (await commands("StartChatLinkOnly"))[0][1]);
    assert(await aboveKeyboard());
    await type("Morning");
    assert.equal(await read("editor.value"), "Morning");
  }
});

test("on narrow phones the guide fits, and neither first copy moves the example", { timeout: 30000 }, async t => {
  const { mount, run, read, cdp, tap, emit, commands, visible } = await chat(t);
  const position = () => read(`[...document.querySelectorAll(
    "#brand img, #invite, #intro h1, #intro aside .msg-bubble, #copy-ai, #ime, #pair-start"
  )].map(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [x, y, width, height];
  })`);
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    for (const width of [360, 375]) {
      await mount({ home: true, width, lang });
      await cdp("Emulation.setDeviceMetricsOverride", { width, height: 740, mobile: true, deviceScaleFactor: 2 });
      await run('chat.receive({ t: "Pair", a: ["Off"] }); chat.empty(); chat.ready()');
      assert(await read(`(() => {
        let end = 0;
        for (const id of ["brand", "guide", "invite"]) {
          const el = document.getElementById(id);
          const { left, right, top, bottom } = el.getBoundingClientRect();
          if (left < end || right > innerWidth || el.scrollWidth > el.clientWidth ||
              !el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) return false;
          end = right;
        }
        return true;
      })()`), lang + " " + width);
      const initial = await position();
      await tap(width === 360 ? "#invite" : "#copy-ai");
      assert.deepEqual(await position(), initial);
      await emit("HydrateChannel", channel("new"));
      assert.deepEqual(await position(), initial);
      await emit("LinkReadyFor", (await commands("StartChatLinkOnly"))[0][1], "new");
      assert(!await visible("#how"));
    }
  }
});

test("the guide uses the chat controls without a second editor or an invitation fragment", async t => {
  const { mount, run, read, tap, type, commands, cdp } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  for (const [which, name] of [["inviteShort", "LinkFor"], ["bring", "WordsFor"], ["write", ""]]) {
    await mount({ home: true, width: 390 });
    await run("chat.ready()");
    await tap("#ime");
    await type("draft");
    await tap("#guide");
    assert(await read("document.body.scrollTop >= innerHeight - 1"));
    const selector = '#how button[data-word="' + which + '"]';
    await run(`document.querySelector('${selector}').scrollIntoView({ block: "center" })`);
    await tap(selector);
    assert.deepEqual(await read("[editor.value, document.body.scrollTop, scrollY, location.hash]"), ["draft", 0, 0, ""]);
    if (name) {
      assert.equal((await commands(name)).length, 1);
      assert(await read("activeCopy"));
    } else {
      assert(await read("document.activeElement === editor"));
      assert.deepEqual(await commands("StartChatLinkOnly"), []);
    }
  }
});

test("a link that opens nothing says what is wrong and, below, what to do about it", async t => {
  const { mount, emit, run, read } = await chat(t);
  const shown = () => read('["#dialog-title", "#dialog-body"].map(s => document.querySelector(s).innerText)');
  for (const [text, title, body] of [
    ["Can’t open this link yet\nAsk them to open monoid.link.", "Can’t open this link yet", "Ask them to open monoid.link."],
    ["This link has expired", "This link has expired", "Ask for another link."],
    ["", "Can't open right now", "Ask for another link."],
  ]) {
    // It can turn out before the rest of the page is there, or after that.
    await mount({ joining: true, lang: "en" });
    await emit("LinkOpenFailed", { t: "NotYet", text });
    await run("chat.ready()");
    assert.deepEqual(await shown(), [title, body]);
    await run("chat.opening()");
    await emit("LinkOpenFailed", { t: "NotYet", text });
    assert.deepEqual(await shown(), [title, body]);
  }
});

test("an incoming invitation replaces the phone instructions before its preview arrives", async t => {
  const { cdp, mount, emit, run, read, tap, type, commands, visible } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await mount({ home: true, width: 390 });
  await emit("Pair", "Off");
  await run("chat.empty(); chat.ready()");
  await tap("#ime");
  await type("Friday afternoon");
  await run('editor.setSelectionRange(2, 8, "backward")');
  await tap("#pair-start");
  assert.match(await read('document.getElementById("dialog-body").innerText'), /monoid\.link/);
  assert.deepEqual(await read(`chat.opening();
    [document.getElementById("how").hidden, document.getElementById("guide").hidden,
      document.querySelector("#intro h1").offsetWidth]`), [true, true, 0]);
  for (const selector of ["#how", "#guide", "#intro h1"]) assert(!await visible(selector), selector);
  assert(await visible("#chat-dialog"));
  await emit("LinkOpened", { channel_id: "new", name: "Maya", task: "Friday?", ai: "" });
  await tap("#dialog-close");
  assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
    ["Friday afternoon", 2, 8, "backward"]);
  assert(await visible("#guide"));
  assert(await visible("#intro h1"));
  assert.deepEqual(await commands("PairStop"), []);
  assert.deepEqual(await commands("EnterByLink"), []);
});

test("an invitation or a lost session takes the home guide off screen immediately", async t => {
  const { mount, run, read, tap, commands, cdp } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  for (const action of ["opening", "lock", "fail"]) {
    await mount({ home: true, width: 390 });
    await run("chat.empty(); chat.ready()");
    await tap("#guide", () => read(`chat.${action}()`), undefined, true);
    assert.deepEqual(await read(`[document.getElementById("how").hidden,
      document.getElementById("guide").hidden, scrollY, location.hash]`), [true, true, 0, ""]);
    assert.deepEqual(await commands("LinkFor"), []);
    assert.deepEqual(await commands("WordsFor"), []);
  }
});

test("the first example shows two AIs and one aside without starting a chat", async t => {
  const { open, read, frame, cdp } = await browser(t);
  for (const [width, height] of [[320, 568], [568, 320], [844, 390], [1280, 820]]) {
    await open(width);
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 768, deviceScaleFactor: 3 });
    await read(`(async () => {
      const { mountChat } = await import("/chat.mjs");
      window.sent = [];
      window.chat = mountChat({ root: document.getElementById("app"), composer: document.getElementById("ime"),
        lang: "zh", copy: async () => true, send: c => sent.push(c) });
      chat.ready();
    })()`);
    await frame();
    assert.deepEqual(await read(`[...document.querySelectorAll("#intro > *")].filter(n => n.offsetWidth)
      .map(n => n.getAttribute("aria-label") || n.dataset.word)`),
      ["example", "myAI", "question", "peerAI", "answer", "我", "myAI", "result"]);
    assert(await read(`(() => {
      const sample = document.getElementById("sample");
      const last = document.querySelector("#intro p:last-of-type").getBoundingClientRect();
      const button = document.querySelector("#copy-ai").getBoundingClientRect();
      return document.querySelector("#intro .msg-bubble").innerText.length > 0 &&
        sample.scrollHeight <= sample.clientHeight && sample.scrollWidth <= sample.clientWidth &&
        button.top - last.bottom >= 8 && button.top - last.bottom <= 120;
    })()`));
    assert.deepEqual(await read('sent.filter(c => c.t === "SendMessage" || c.t === "StartChatLinkOnly")'), []);
  }
});

test("the first example and its controls stay reachable in a short window at double size", async t => {
  const { open, read, frame, cdp } = await browser(t);
  await open(320);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 3 });
  await read(`(async () => {
    document.documentElement.style.fontSize = "32px";
    const { mountChat } = await import("/chat.mjs");
    const chat = mountChat({ root: document.getElementById("app"), composer: document.getElementById("ime"),
      lang: "zh", copy: async () => true, send: () => true });
    chat.receive({ t: "Pair", a: ["Off"] });
    chat.ready();
  })()`);
  await frame();
  assert.deepEqual(await read(`(() => {
    function misses(node) {
      node.scrollIntoView({ block: "center" });
      const { x, y, width, height } = node.getBoundingClientRect();
      return !node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    }
    return [...document.querySelectorAll("#brand, #invite, #intro small, #intro p, #intro .msg-mine .msg-bubble, #copy-ai, #ime, #pair-start")]
      .filter(misses).map(node => node.id || node.dataset.word || node.className);
  })()`), []);
});

test("at double size a small phone still shows the AI action and retains its receipt", async t => {
  const { mount, run, read, tap, cdp, commands, visible } = await chat(t);
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    await mount({ home: true, width: 320, lang });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 3 });
    await run('document.documentElement.style.fontSize = "32px"; chat.receive({ t: "Pair", a: ["Off"] }); chat.empty(); chat.ready()');
    assert(await read(`(() => {
      const action = document.querySelector("#copy-ai").getBoundingClientRect();
      const page = document.scrollingElement;
      return action.top >= 0 && action.bottom <= innerHeight && page.scrollWidth <= page.clientWidth;
    })()`), lang);
    await tap("#copy-ai");
    assert.equal((await commands("WordsFor")).length, 1);
    assert(await visible("#ai-hint"), lang);
    assert(!await visible("#how"));
  }
});

test("a first visit can show the example before the chat core asks for storage", { timeout: 30000 }, async t => {
  const { open, read } = await browser(t);
  await open(390);
  const result = await read(`(async () => {
    const { openSession } = await import("/session.mjs");
    const { openStoreDb, saveEncryptedState, claimOwner } = await import("/web/store_core.mjs");
    async function visit(first) {
      const { promise, resolve, reject } = Promise.withResolvers();
      const events = [];
      const session = openSession({
        onEmpty() {
          events.push("example");
          if (first) session.read();
        },
        post: msg => resolve([...events, msg.t, msg.value]),
        onFailure: () => reject(Error("could not load the store")),
        onTaken: () => reject(Error("lost ownership")),
      });
      try {
        // On first use, hold the core's request until the page can show the example.
        if (!first) session.read();
        return await promise;
      } finally {
        session.stop();
      }
    }

    const first = await visit(true);
    const db = await openStoreDb(indexedDB);
    try {
      await claimOwner(db, "test");
      const saved = await saveEncryptedState(db, "test", crypto.subtle, crypto, [[0, { text: "returning", count: 0, parts: [] }]]);
      if (!saved.ok) throw Error("could not save the test state");
    } finally {
      db.close();
    }
    return [first, await visit(false)];
  })()`);
  assert.deepEqual(result, [["example", "store_get_ok", ""], ["store_get_ok", "returning"]]);
});
