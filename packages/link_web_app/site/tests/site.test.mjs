// The site and an open chat share one real editor.
import assert from "node:assert/strict";
import { test } from "node:test";
import { channel, chat, myAI } from "./chat-harness.mjs";
import { siteWords } from "../site-words.mjs";

const android = "Mozilla/5.0 (Linux; Android 14) Chrome/141 Mobile Safari/537.36";
const assets = { app: "/app" };
const reduce = { name: "prefers-reduced-motion", value: "reduce" };

test("in an embedded browser the app address is on top of the current sheet, with or without a draft", async t => {
  const { cdp, mount, resume, emit, read, run, tap, key, type, speech, frame } = await chat(t);
  await cdp("Network.setUserAgentOverride", { userAgent: android + " MicroMessenger/8.0", platform: "Linux armv8l" });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  const press = selector => tap(selector, null, null, true);
  const address = "https://monoid.link/app", words = siteWords("zh");
  for (const returning of [false, true]) {
    await mount({ home: true, width: 390, assets });
    await run(`window.writes = []; window.allow = false;
      Object.defineProperty(navigator, "clipboard", {value: { async writeText(text) {
        if (!allow) throw new DOMException("Denied");
        writes.push(text);
      } }});`);
    await emit("Pair", "Off");
    if (returning) await resume();
    else await run("chat.empty(); chat.ready()");
    const check = async (target, parent) => {
      const before = await read("[location.href, editor.value, sent.length]");
      await run(`document.querySelector("${target}").scrollIntoView({block:"center"}); window.allow = false`);
      await press(target);
      assert.deepEqual(await read(`[document.getElementById("app-address").parentElement.localName,
          document.activeElement.readOnly, document.activeElement.value]`), [parent, true, address], target);
      assert.equal((await speech("#app-address", "dialog"))[0], words.openInBrowser);
      const copy = "#app-address button:last-child";
      // Opening over the list or Me must not restyle the copy action as a list row.
      assert.deepEqual(await read(`(() => {
        const s = getComputedStyle(document.querySelector("${copy}"));
        return [s.borderRadius, s.padding, s.minHeight, s.backgroundColor];
      })()`), ["24px", "8px 16px", "44px", "rgb(17, 17, 20)"], target);
      await press(copy);
      assert.deepEqual(await read("[document.activeElement.selectionStart, document.activeElement.selectionEnd, writes.length]"),
        [0, address.length, 0], "the system can copy the selected address");
      await read("window.allow = true");
      await press(copy);
      assert.deepEqual(await read(`[writes.splice(0), document.querySelector("${copy}").innerText]`),
        [[address], words.addressCopied]);
      await key("Escape", 27);
      await frame();
      assert.deepEqual(await read("[location.href, editor.value, sent.length]"), before);
      assert(await read(`!document.querySelector("#app-address:modal") && document.querySelector("${target}").checkVisibility()`));
    };
    if (!returning) {
      await check("#site-app", "body");
      await run("editor.focus({preventScroll:true})");
      await type("Friday afternoon");
      await check("#site-app", "body");
      continue;
    }
    await press("#ime");
    await type("Friday afternoon");
    await press("#history");
    await check("#list-app", "dialog");
    await press("#profile");
    await press("#dialog-body input");
    await type("Lin");
    await check("#get-app", "dialog");
    assert.deepEqual(await read(`[document.querySelector("#chat-dialog").open,
      document.querySelector("#dialog-body input").value, editor.value]`), [true, "Lin", "Friday afternoon"]);
  }
});

test("each control of the site has room for a finger", async t => {
  const { cdp, mount, read, run } = await chat(t);
  await cdp("Network.setUserAgentOverride", { userAgent: android, platform: "Linux armv8l" });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const width of [390, 320]) {
    await mount({ home: true, width, lang: "en", assets });
    await run("chat.empty(); chat.ready()");
    const [count, small] = await read(`(() => {
      const small = [];
      let count = 0;
      for (const node of document.querySelectorAll("#site-bar :is(a, button), #hero button, #app :is(a, button), #site :is(a, button)")) {
        if (!node.checkVisibility()) continue;
        count++;
        node.scrollIntoView({ block: "center" });
        const { x, y, width, height } = node.getBoundingClientRect();
        const reaches = [-21, 21].every(from => node.contains(document.elementFromPoint(x + width / 2, y + height / 2 + from)));
        if (!reaches) small.push(node.id || node.innerText);
      }
      return [count, small];
    })()`);
    assert.equal(count, 9);
    assert.deepEqual(small, [], String(width));
  }
  // The icon stands alone in the narrow bar. A press beside it, above or below, is still its own.
  const [name, ...rows] = await read(`(() => {
    const mark = document.getElementById("mark"), { x, y, width, height } = mark.getBoundingClientRect();
    const reached = from => Array.from({ length: width }, (_, at) => document.elementFromPoint(x + at + .5, y + from))
      .filter(node => mark.contains(node)).length;
    return [mark.innerText, ...[.5, 1.5, 2.5, height / 2, height - 2.5, height - 1.5, height - .5].map(reached)];
  })()`);
  assert.equal(name, "monoid.link");
  assert(Math.min(...rows) >= 16, rows.join(" "));
});

test("back from the site to the same words, reading position and draft, even with a new arrival", async t => {
  const { cdp, mount, resume, emit, run, read, tap, frame, type, visible, openHistory } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const width of [390, 1280]) {
    await mount({ width, home: true, assets });
    await resume();
    await emit("HydrateLink", myAI);
    await run(`window.reply = seq => chat.receive({ t: "HydrateMessage", previous: -1, position: seq - 1,
      a: [{ channel_id:"old", seq:String(seq), row:"0", note:{t:"Said",a:[]},
        shown_body:"reply " + seq, author:"Maya", mine:false, agent:true, sent_at_ms:"500" }] });
      for (let i=1; i<=100; i++) reply(i);`);
    await tap("#ime");
    await type("Friday afternoon");
    await run(`editor.setSelectionRange(2, 9, "backward");
      window.lane = () => document.querySelector("#messages .msg-center .msg-scroll");
      lane().scrollTop = 1900;`);
    await frame();
    const position = () => read(`(() => {
      const top = lane().getBoundingClientRect().top;
      const row = [...lane().querySelectorAll(".msg-body")].find(el => el.getBoundingClientRect().top >= top);
      return [row.innerText, Math.round(row.getBoundingClientRect().top - top)];
    })()`);
    const before = await position();
    assert.match(before[0], /^reply [1-9]\d$/);
    await openHistory();
    await tap("#list-brand");
    assert(await visible("#site-chats"));
    assert(await visible("#site-app"));
    await run("reply(101)");
    assert(await visible("#site-chats"));
    await tap("#site-chats");
    await frame();
    assert.deepEqual(await position(), before, "the reader is still in the middle");
    assert.deepEqual(await read(`[editor === document.getElementById("ime"), editor.value, editor.selectionStart,
      editor.selectionEnd, editor.selectionDirection]`), [true, "Friday afternoon", 2, 9, "backward"]);
  }
});

test("the arrived core leaves an in-progress composition and the first press in the same editor", async t => {
  const { cdp, mount, read, run, tap, type, frame, emit, commands } = await chat(t);
  for (const [width, touch, lang] of [[1280, false, "zh"], [390, true, "zh"], [320, true, "ja"]]) {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await mount({ home: true, width, lang, assets });
    await run(`chat.empty(); window.start = editor; window.ends = 0;
      editor.addEventListener("compositionend", () => { ends++; });
      window.box = () => ["#ime", ...(document.getElementById("site").hidden ? ["#copy-ai", "#invite"] : ["#home-ai", "#home-invite"])].map(s => {
        const { x, y, width, height } = document.querySelector(s).getBoundingClientRect();
        return [x, y, width, height];
      })`);
    await tap("#ime", null, null, touch);
    assert.deepEqual(await read('[document.activeElement === editor, document.querySelector("#site").hidden]'), [true, touch]);
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    const before = await read("box()");
    await emit("SignIn", "Out", "", false);
    await run("chat.ready()");
    assert.deepEqual(await read("box()"), before);
    assert.deepEqual(await read(`[editor === start, document.activeElement === editor, ends,
        editor.value, editor.selectionStart, editor.selectionEnd, document.querySelector("#send").disabled, sent]`),
      [true, true, 0, "ni", 2, 2, true, []]);
    await cdp("Input.imeSetComposition", { text: "nihao", selectionStart: 5, selectionEnd: 5 });
    await type("你好");
    await frame();
    assert.deepEqual(await read('[ends, editor.value, document.querySelector("#send").disabled]'), [1, "你好", false]);
    await tap("#send", null, null, touch);
    assert.deepEqual((await commands("StartChatLinkOnly")).map(a => a[0]), ["你好"]);
  }
});

test("without scripting the fallback is readable and the chat cannot accept input", async t => {
  const { cdp, open } = await chat(t);
  await cdp("Emulation.setScriptExecutionDisabled", { value: true });
  for (const width of [320, 1280]) {
    await open(width, "/index.html");
    const { nodes } = await cdp("Accessibility.getFullAXTree");
    const roles = role => nodes.filter(n => n.role.value === role && !n.ignored).map(n => n.name.value);
    assert(roles("StaticText").some(s => s.includes("JavaScript")));
    for (const role of ["button", "textbox", "slider", "tab"]) assert.deepEqual(roles(role), [], role);
    const { cssContentSize } = await cdp("Page.getLayoutMetrics");
    assert(cssContentSize.width <= width);
  }
});

test("opening the site keeps the AI fold, human messages and an unfinished new chat", async t => {
  const { cdp, mount, resume, say, tap, newDraft, visible, run, frame, read, type, openHistory } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const width of [390, 1280]) {
    const phone = width === 390;
    const roundTrip = async () => {
      await openHistory();
      await tap("#list-brand");
      assert(await visible("#site-chats"));
      assert(!await visible("#messages [data-seq]"));
      await tap("#site-chats");
      await frame();
      assert.equal(await visible("#chat-list"), !phone);
    };
    await mount({ home: true, width, assets });
    await resume();
    await say("1", 0, true);
    await say("2", 1, true);
    await say("3", 2);
    await tap("#more");
    await tap("#fold-ai");
    assert(!await visible('#messages .msg-center [data-seq="1"]'));
    const chosen = '#messages .msg-center [data-seq="3"] .msg-words';
    assert(await visible(chosen));
    await roundTrip();
    assert(!await visible('#messages .msg-center [data-seq="1"]'));
    assert(await visible(chosen));
    await newDraft(phone);
    await tap("#ime");
    await type("The next chat");
    await run('editor.setSelectionRange(0, 3)');
    await roundTrip();
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd]"), ["The next chat", 0, 3]);
    assert(await visible("#home-ai") && await visible("#home-invite"));
  }
});

test("the first press still lands on the same action when sign-in arrives", async t => {
  const { cdp, mount, read, run, tap, commands } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const [width, lang] of [[320, "ja"], [390, "zh"], [1280, "en"]]) {
    const touch = width < 768;
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
    for (const target of ["site-app", "home-invite", "home-ai"]) {
      await mount({ home: true, width, lang, assets });
      await run(`chat.empty();
        window.start = document.getElementById("${target}");
        window.hits = [];
        start.addEventListener("click", e => {
          if (start.href) e.preventDefault();
          hits.push(e.currentTarget.id);
        });
        window.box = () => {
          const {x, y, width, height} = start.getBoundingClientRect();
          return [x, y, width, height];
        };`);
      await tap("#" + target, async () => {
        const before = await read("box()");
        await run('chat.receive({ t: "SignIn", a: ["Out", "", false] }); chat.ready()');
        assert.deepEqual(await read("box()"), before, target);
        assert.deepEqual(await read("hits"), []);
      }, null, touch);
      assert.deepEqual(await read("hits"), [target]);
      assert.deepEqual(await read("copied"),
        target === "home-invite" ? ["link"] : []);
      assert.equal((await commands("StartChatLinkOnly")).length, target === "home-invite" ? 1 : 0);
    }
  }
});

test("Back from the first edit returns to the site without losing a selection or showing an empty list", async t => {
  const { cdp, mount, run, read, visible, tap, type, back, frame, commands } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const system of [false, true]) {
    await mount({ home: true, width: 390, assets });
    await run("chat.empty(); chat.ready()");
    const copy = () => read('document.querySelector("#home-ai").innerText');
    const initial = await copy();
    await tap("#ime", null, null, true);
    assert(!await visible("#site-bar"));
    const full = await read('document.querySelector("#home-ai").innerText');
    await type("Friday afternoon");
    await run('editor.setSelectionRange(2, 9, "backward")');
    if (system) await back();
    else await tap("#history", null, null, true);
    await frame();
    assert(!await visible("#chat-list"));
    assert(await visible("#site-bar"));
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
      ["Friday afternoon", 2, 9, "backward"]);
    assert.deepEqual(full, initial);
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
  }
});

test("on a device with a name or paired devices but no chats, Me still offers sign-in", async t => {
  const { mount, run, emit, visible, tap, read, key, frame } = await chat(t);
  for (const width of [390, 1280]) {
    await mount({ home: true, width, assets });
    await run("chat.empty(); chat.ready()");
    await emit("SignIn", "Out", "", false);
    assert(await visible("#site-sign #sign-in"));
    assert(await visible("#site-profile"));
    await emit("HydrateProfile", "", "Lin");
    await tap("#site-profile");
    await tap("#account-privacy");
    assert.equal(await read('document.querySelector("#dialog-body input").value'), "Lin");
    assert(await visible("#dialog-body #sign-in"));
    assert(await visible("#dialog-body .danger"));
    await key("Escape", 27);
    await frame();
    await emit("HydrateProfile", "", "");
    assert(await visible("#site-profile"));
    await emit("Devices", [{}, {}]);
    assert(await visible("#site-sign #sign-in"));
    await tap("#site-profile");
    await tap("#account-privacy");
    assert(await visible("#dialog-body #sign-in"));
    assert(await visible("#open-devices"));
    await key("Escape", 27);
    await frame();
    await emit("SignIn", "In", "", true);
    assert(await visible("#site-profile"));
    assert(!await visible("#site-sign #sign-in"));
    await tap("#site-profile");
    await tap("#account-privacy");
    assert.equal(await read('document.querySelector("#dialog-body #sign-in").innerText'), "取回聊天");
  }
});

test("the person joining can visit the site and return to the same draft", async t => {
  const { cdp, mount, emit, run, tap, type, commands, visible, read, frame, openHistory } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const width of [390, 1280]) {
    const phone = width === 390;
    await mount({ home: true, joining: true, width });
    await run("chat.empty()");
    assert(!await visible("#site-bar"));
    await emit("LinkOpened", { channel_id: "b", name: "Lin", task: "Friday?", ai: "" });
    await run("chat.ready()");
    assert(!await visible("#site-bar"));
    await tap("#chat-dialog.join button.primary", null, 8, phone);
    const [[request]] = await commands("EnterByLink");
    await emit("HydrateChannel", channel("b", "lin"));
    await emit("LinkPreview", request, { t: "SelectChannel", a: ["b"] });
    assert(!await visible("#site-bar"));
    await tap("#ime");
    await type("Friday afternoon");
    await run('editor.setSelectionRange(2, 9, "backward")');
    await openHistory();
    await tap("#list-brand");
    assert(await visible("#site-chats"));
    await tap("#site-chats");
    await frame();
    assert.deepEqual(await read('[editor === document.getElementById("ime"), editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]'),
      [true, "Friday afternoon", 2, 9, "backward"]);
    assert.deepEqual(await commands("SendMessage"), []);
  }
});

test("a profile cannot open while this browser is still checking for chats", async t => {
  const { mount, visible, run } = await chat(t);
  await mount({ home: true, width: 390, assets });
  await run("void 0");
  assert(!await visible("#site-bar"));
  assert(!await visible("#app-me"));
  assert(!await visible("#brand"));
});

test("a first message on its way or refused stays reachable through a visit to the site", async t => {
  const { cdp, mount, emit, run, read, visible, tap, type, back, frame, commands, made } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const [width, reply] of [[390, "late"], [390, "offline"], [1280, "offline"], [1280, "ready"]]) {
    const phone = width === 390;
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await mount({ home: true, width, assets });
    await run("chat.empty(); chat.ready()");
    await tap("#ime", null, null, phone);
    await type("Friday afternoon");
    await tap("#send", null, null, phone);
    const [[, req]] = await commands("StartChatLinkOnly");
    if (reply === "offline") await emit("LinkAgainFailed", req, "offline");
    await type("at three");
    await run('editor.setSelectionRange(1, 4, "backward")');
    if (!phone) {
      await tap("#history");
      await tap("#list-brand");
    }
    else if (reply === "offline") await tap("#history", null, null, true);
    else await back();
    await frame();
    assert(await visible("#site-bar"));
    assert(!await visible("#chat-list"));
    assert(await visible("#site-chats"));
    if (reply === "late") await emit("LinkAgainFailed", req, "offline");
    if (reply === "ready") {
      await made("joined", req);
      assert(await visible("#site-bar"));
      assert.equal(await read("editor.value"), "");
    }
    await tap("#site-chats", null, null, phone);
    if (reply !== "ready") assert(await visible("#messages .msg-actions button"));
    assert((await read('document.querySelector("#messages").innerText')).includes("Friday afternoon"));
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
      ["at three", 1, 4, "backward"]);
    assert.equal((await commands("StartChatLinkOnly")).length, 1);
    assert.deepEqual((await commands("SendMessage")).map(([id, , text]) => [id, text]),
      reply === "ready" ? [["joined", "Friday afternoon"]] : []);
  }
});

test("the outbox can acknowledge a later message before an earlier retry", async t => {
  const { cdp, mount, emit, run, read, tap, type, commands, made } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const width of [390, 1280]) {
    const phone = width === 390;
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await mount({ home: true, width, assets });
    await run("chat.empty(); chat.ready(); editor.focus()");
    const send = async text => {
      await type(text);
      await tap("#send", null, null, phone);
    };
    await send("Friday afternoon");
    const [[, req]] = await commands("StartChatLinkOnly");
    await emit("LinkAgainFailed", req, "Could not start");
    await send("Saturday morning");
    const [, [task, start]] = await commands("StartChatLinkOnly");
    assert.equal(task, "Saturday morning");
    await made("joined", start);
    const [[channel_id, req_id, shown_body]] = await commands("SendMessage");
    const second = { channel_id, req_id, shown_body, at_ms: "100",
      state: { t: "WaitsForPeer", a: [], text: "Once they join" }, can_discard: true };
    const rows = () => read('[...document.querySelectorAll(".msg-center .msg-words")].map(m => m.innerText)');
    const order = ["Friday afternoon", "Saturday morning"];
    assert.deepEqual(await rows(), order);
    await emit("UnsentMessages", [second]);
    assert.deepEqual(await rows(), order);
    assert.deepEqual(await read('[...document.querySelectorAll(".msg-center .msg-status")].map(m => m.innerText)'),
      ["Could not start", "Once they join"]);
    await tap(".msg-center .msg-actions button:last-child", null, null, phone);
    const [later, first] = await commands("SendMessage");
    assert.deepEqual(later, ["joined", req_id, "Saturday morning"]);
    assert.equal(first[0], "joined");
    assert.equal(first[2], "Friday afternoon");
    assert.notEqual(first[1], req_id);
    const retry = { ...second, req_id: first[1], shown_body: first[2], at_ms: "200" };
    await emit("UnsentMessages", [second, retry]);
    assert.deepEqual(await rows(), order);
    await emit("MessageAt", req_id, "joined", "1");
    await emit("UnsentMessages", [second, retry]); // a stale snapshot cannot duplicate a receipt
    assert.deepEqual(await rows(), order);
    await emit("UnsentMessages", [retry]);
    assert.deepEqual(await rows(), order);
  }
});

test("a failed first message with no reason says what happened above the retry", async t => {
  const { cdp, mount, emit, run, read, tap, type, commands } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  await mount({ home: true, width: 390, assets });
  await run("chat.empty(); chat.ready(); editor.focus()");
  await type("Friday afternoon");
  await tap("#send");
  const [[, req]] = await commands("StartChatLinkOnly");
  await emit("LinkAgainFailed", req, "");
  assert.deepEqual(await read(`[document.querySelector(".msg-center .msg-status").innerText,
    document.querySelector(".msg-center .msg-actions button:last-child").innerText]`), ["没发出去", "再发一次"]);
});

test("a refused first message needs its own retry, even after returning to the site", async t => {
  const { cdp, mount, emit, run, read, visible, tap, type, commands, made, localAI, openHistory } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const next of ["send", "invite", "home-ai", "retry", "discard"]) {
    const phone = next === "discard";
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await mount({ home: true, width: phone ? 390 : 1280, assets });
    await run("chat.empty(); chat.ready(); editor.focus()");
    const placeholder = await read("editor.placeholder");
    await type("Friday afternoon");
    await tap("#send", null, null, phone);
    const [[, req]] = await commands("StartChatLinkOnly");
    await emit("LinkAgainFailed", req, "Could not start");
    await tap("#history", null, null, phone);
    if (!phone) await tap("#list-brand");
    assert(await visible("#site-chats"));
    assert(!await visible("#notice"));
    assert.equal(await read("editor.placeholder"), placeholder);
    if (next === "send") {
      await tap("#ime");
      await type("Saturday morning");
      await tap("#send");
    } else if (next === "retry") {
      await tap("#site-chats");
      await tap("#messages .msg-actions button:last-child");
    } else {
      if (next === "home-ai") await localAI("#home-ai");
      else await tap("#home-invite", null, null, phone);
    }
    const starts = await commands("StartChatLinkOnly");
    assert.equal(starts.length, 2, next);
    const task = next === "retry" ? "Friday afternoon" : next === "send" ? "Saturday morning" : "";
    assert.equal(starts[1][0], task, next);
    await made("joined", starts[1][1]);
    assert.deepEqual((await commands("SendMessage")).map(([, , text]) => text), task ? [task] : [], next);
    const messages = () => read('document.querySelector("#messages").innerText');
    const retry = "#messages .msg-actions button:last-child";
    if (next !== "retry") {
      assert((await messages()).includes("Friday afternoon"), next);
      assert((await messages()).includes("Could not start"), next);
      if (next === "send") assert((await messages()).includes(task), next);
      assert(await visible(retry), next);
      if (next === "discard") {
        await tap("#messages .msg-actions button:first-child", null, null, true);
        assert(!(await messages()).includes("Friday afternoon"));
        assert(!await visible(retry));
        assert.deepEqual(await commands("SendMessage"), []);
        assert.deepEqual(await commands("DiscardPendingSend"), []);
      } else {
        await tap(retry);
        assert.deepEqual((await commands("SendMessage")).map(([id, , text]) => [id, text]),
          [...(task ? [["joined", task]] : []), ["joined", "Friday afternoon"]], next);
      }
      assert.equal((await commands("StartChatLinkOnly")).length, 2, next);
    }
    await openHistory(phone);
    await tap("#list-new", null, null, phone);
    assert(!(await messages()).includes("Friday afternoon"), next);
    assert(!await visible(retry), next);
  }
});
