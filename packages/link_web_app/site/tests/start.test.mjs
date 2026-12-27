import assert from "node:assert/strict";
import { test } from "node:test";
import { browser } from "./chrome.mjs";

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
      const last = document.querySelector("#intro p:last-child").getBoundingClientRect();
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
    return [...document.querySelectorAll("#brand, #invite, #intro small, #intro p, #intro .msg-bubble, #copy-ai, #ime, #pair-start")]
      .filter(misses).map(node => node.id || node.dataset.word || node.className);
  })()`), []);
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
