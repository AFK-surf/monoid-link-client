// Node 24 and Chrome. Set CHROME to the browser executable if needed.
// node --test packages/link_web_app/site/tests/chat-view.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { myAI, theirAI, channel, chat } from "./chat-harness.mjs";

test("sending, receipt, failure and retry stay in one transcript", async t => {
  const { mount, resume, emit, say, tap, type, enter, commands, run, read, frame } = await chat(t);
  await mount({ width: 1280 });
  await resume();
  await say("1", 0, true);
  assert(!await read('document.querySelector("#split")'));
  await type("Tuesday");
  await enter();
  const [[, request]] = await commands("SendMessage");
  const outgoing = async () => {
    await frame();
    return read(`[...document.querySelectorAll(".msg-mine .msg-bubble")].map(b => {
      const r = b.getBoundingClientRect();
      return [b.innerText, Math.round(r.x), Math.round(r.y)];
    })`);
  };
  const sending = await outgoing();
  assert.deepEqual(sending.map(r => r[0]), ["Tuesday"]);
  assert.equal(await read('document.querySelectorAll(".msg-center .msg-bubble").length'), 1);
  assert(await read('!!document.querySelector(".msg-mine button.my-avatar")'));
  const at_ms = await read("String(Date.now())");
  const stamp = () => read('document.querySelector(".msg-center .msg-row:last-child time")?.textContent');
  assert(await stamp(), "reserve the time after a long break");
  await emit("UnsentMessages", [{ channel_id: "old", req_id: request, shown_body: "Tuesday", at_ms,
    state: { t: "Sending", a: [], text: "Sending" }, can_retry: false, can_discard: false }]);
  assert.deepEqual(await outgoing(), sending);
  const before = await stamp();
  assert(before);
  await run(`
    chat.receive({ t: "MessageAt", a: [${JSON.stringify(request)}, "old", "2"] });
    chat.receive({ t: "HydrateMessage", previous: -1, position: 1, a: [{
      channel_id: "old", seq: "2", row: "0", note: { t: "Said" }, author: "Lin",
      shown_body: "Tuesday", agent: false, mine: true, sent_at_ms: "${at_ms}",
    }] });
    chat.receive({ t: "MessageSendResult", a: [${JSON.stringify(request)}, "old", true, false, ""] });
  `);
  assert.deepEqual(await outgoing(), sending);
  assert.equal(await stamp(), before);
  await type("at noon");
  await enter();
  const [, next] = (await commands("SendMessage")).at(-1);
  assert.deepEqual((await outgoing()).map(r => r[0]), ["Tuesday", "at noon"]);
  await emit("MessageSendResult", next, "old", false, false, "offline");
  assert.deepEqual((await outgoing()).map(r => r[0]), ["Tuesday", "at noon"]);
  assert.equal(await read('document.querySelector(".msg-center .msg-status").innerText'), "offline");
  await tap(".msg-center .msg-actions button:last-child");
  assert.deepEqual((await outgoing()).map(r => r[0]), ["Tuesday", "at noon"]);
});

test("the timeline keeps paused and active sends through a resize and a delivery", async t => {
  const { mount, resume, emit, say, tap, run, read, frame, cdp } = await chat(t);
  await mount();
  await resume();
  await say("1", 0, true);
  const a = { channel_id: "old", req_id: "a", shown_body: "Tuesday", at_ms: "600",
    state: { t: "Sending", a: [], text: "Sending" }, can_retry: false, can_discard: false };
  const b = { ...a, req_id: "b", shown_body: "at noon", at_ms: "700" };
  const outgoing = () => read('[...document.querySelectorAll(".msg-mine .msg-words")].map(s => s.innerText)');
  const resize = async width => {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: 820, mobile: false, deviceScaleFactor: 2 });
    await frame();
    await frame();
  };
  await emit("UnsentMessages", [a, b]);
  assert.deepEqual(await outgoing(), ["Tuesday", "at noon"]);
  assert.equal(await read('document.querySelectorAll(".msg-center .msg-bubble").length'), 2);
  await resize(960);
  assert.deepEqual(await outgoing(), ["Tuesday", "at noon"]);
  assert.equal(await read('document.querySelectorAll(".msg-center .msg-bubble").length'), 2);
  await resize(1280);
  assert.deepEqual(await outgoing(), ["Tuesday", "at noon"]);
  await emit("UnsentMessages", [{ ...a, state: { t: "WaitsForNet", text: "offline" }, can_discard: true }, b]);
  assert.deepEqual(await outgoing(), ["Tuesday", "at noon"]);
  assert.equal(await read('document.querySelector(".msg-center .msg-status").innerText'), "offline");
  await emit("UnsentMessages", [a, b]);
  await run(`
    chat.receive({ t: "HydrateMessage", previous: -1, position: 1, a: [{
      channel_id: "old", seq: "2", row: "0", note: { t: "Said" }, author: "Lin",
      shown_body: "Tuesday", agent: false, mine: true, sent_at_ms: "800",
    }] });
    chat.receive({ t: "MessageSendResult", a: ["a", "old", true, false, ""] });
  `);
  assert.deepEqual(await outgoing(), ["Tuesday", "at noon"]);
  await emit("UnsentMessages", []);
  assert.deepEqual(await outgoing(), ["Tuesday"]);
});

test("unfolding a phone keeps following wrapped replies until the reader scrolls up", async t => {
  const { mount, run, emit, read, frame, cdp, tap, openHistory } = await chat(t);
  const resize = async (width, height) => {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 2 });
    await frame();
    await frame();
  };
  await mount({ width: 412 });
  await resize(412, 915);
  await emit("HydrateChannel", channel("old", "peer"));
  await emit("HydrateLink", myAI);
  await emit("HydrateLink", theirAI);
  await run(`
    window.appendReply = i => chat.receive({
      t: "HydrateMessage", previous: -1, position: i, a: [{
        channel_id: "old", seq: String(i + 1), row: "0", author: i % 2 ? "Lin" : "Maya",
        sent_at_ms: "10", mine: !!(i % 2), agent: true, note: { t: "Said" },
        shown_body: "I checked all 3,218 entries. Both refunds appear on the next monthly statement.",
      }],
    });
    for (let i = 0; i < 85; i++) appendReply(i);
    chat.receive({ t: "GoOnWith", a: ["old"] });
    chat.ready();
  `);
  await openHistory();
  await tap("#rooms button");
  await frame();
  await emit("ChatHere", "old", ["peer"], [["L", "Listens"], ["R", "Listens"]]);
  await run(`window.list = document.querySelector(".msg-center .msg-scroll");
    // Fit one line at 884px in the wider mobile layout and two in the desktop column.
    list.style.fontFamily = "monospace";
    window.gap = () => list.scrollHeight - list.clientHeight - list.scrollTop;`);
  await frame();
  assert(Math.abs(await read("gap()")) <= 1);
  await resize(884, 1104);
  assert(Math.abs(await read("gap()")) <= 1, "unfolded");
  await resize(412, 915);
  await run("appendReply(85)");
  assert(Math.abs(await read("gap()")) <= 1, "folded and still following");
  await run("list.scrollTop -= 1800");
  await resize(884, 1104);
  assert(await read("gap()") > 100, "reading older replies");
});

test("a keyboard can shrink and pan the visible area without resizing the page", async t => {
  const { mount, resume, say, tap, visible: shown, type, run, read, frame, cdp } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await mount({ width: 320, lang: "ja", safari: true });
  await resume();
  await say("1", 0, true);
  await tap("#ime", null, 8, true);
  await run(`
    window.list = document.querySelector(".msg-center .msg-scroll");
    window.fit = (height, offsetTop = 0, scale = 1) => {
      const resize = visualViewport.height !== height || visualViewport.scale !== scale;
      for (const [name, value] of Object.entries({ height, offsetTop, pageTop: scrollY + offsetTop, scale })) {
        Object.defineProperty(visualViewport, name, { value, configurable: true });
      }
      visualViewport.dispatchEvent(new Event(resize ? "resize" : "scroll"));
    };
  `);
  async function visible(label) {
    await frame();
    assert(await read(`(() => {
      const { offsetTop: top, height } = visualViewport;
      const view = list.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(list.querySelector(".msg-last .msg-body p"));
      const last = [...range.getClientRects()].at(-1);
      const input = editor.getBoundingClientRect();
      return document.activeElement === editor && input.top >= top - 1 && input.bottom <= top + height + 1 &&
        editor === document.elementFromPoint(input.x + input.width / 2, input.y + input.height / 2) &&
        last.top >= Math.max(view.top, top) - 1 && last.bottom <= Math.min(view.bottom, input.top) + 1;
    })()`), label);
    assert(!await shown(".msg-center .msg-icon"), label);
  }
  await run("fit(375)");
  await visible("first reply");
  await run("fit(375, innerHeight - 375)");
  await visible("the browser pans to the caret");
  // Moving the document need not send a visualViewport event.
  await run("fit(375); delete visualViewport.pageTop; document.body.style.height = '150vh'; scrollTo(0, 120)");
  await frame();
  assert.equal(await read("scrollY"), 120);
  assert.equal(await read('document.getElementById("app").getBoundingClientRect().top'), 0);
  await visible("the document itself can move");
  await run("document.body.style.height = ''; scrollTo(0, 0); fit(375, 125)");
  await say("2", 1, true);
  await visible("next reply");
  await run("fit(360, 0, 1.0000001)");
  await visible("a rounding error is not pinch zoom");
  await type("one\ntwo\nthree\nfour\nfive\nsix\nseven");
  await run('document.documentElement.style.fontSize = "24px"; editor.setSelectionRange(1, 4); fit(336, 125)');
  await visible("large type and a multiline draft");
  await run("fit(innerHeight)");
  await visible("keyboard closed");
  assert.deepEqual(await read("[editor.selectionStart, editor.selectionEnd]"), [1, 4]);
  const height = () => read('document.querySelector("#conversation").clientHeight');
  const full = await height();
  await run("fit(innerHeight / 2, 50, 2)");
  assert.equal(await height(), full, "pinch zoom leaves the layout alone");
  await run("fit(innerHeight)");
  for (let i = 3; i <= 18; i++) await say(String(i), i - 1, true);
  await frame();
  // Give the list only the frame in which the keyboard appears.
  const fits = await read(`new Promise(resolve => requestAnimationFrame(() => {
    fit(336, 100);
    requestAnimationFrame(() => {
      const box = list.getBoundingClientRect();
      const reply = list.querySelector(".msg-last .msg-body").getBoundingClientRect();
      resolve(reply.top >= box.top && reply.bottom <= box.bottom + 1);
    });
  }))`);
  assert(fits, "the last reply must not disappear for a frame");
  await run("fit(innerHeight)");
  // Even a scroll whose event is still pending takes precedence.
  const top = await read(`new Promise(resolve => requestAnimationFrame(() => {
    list.scrollTop -= 300;
    resolve(list.scrollTop);
    fit(336, 100);
  }))`);
  assert(top > 0);
  await frame();
  assert.equal(await read("list.scrollTop"), top, "respect a pending scroll");
  await say("19", 18, true);
  await frame();
  assert.equal(await read("list.scrollTop"), top, "do not move a reader to the latest reply");
  assert(await shown(".msg-center .msg-icon"));
  await run("fit(innerHeight)");
  assert.equal(await read("list.scrollTop"), top);
});

test("the first sentence stays above a keyboard that opens in one frame", async t => {
  const { cdp, mount, resume, say, read, frame } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await mount({ width: 390, safari: true });
  await resume(channel("old"));
  await say("1", 0);
  await frame();
  const visible = await read(`new Promise(resolve => requestAnimationFrame(() => {
    Object.defineProperty(visualViewport, "height", { value: 375 });
    visualViewport.dispatchEvent(new Event("resize"));
    requestAnimationFrame(() => {
      const row = document.querySelector(".msg-last .msg-words").getBoundingClientRect();
      const list = document.querySelector(".msg-center .msg-scroll").getBoundingClientRect();
      resolve(row.top >= list.top && row.bottom <= list.bottom && list.bottom <= visualViewport.height);
    });
  }))`);
  assert(visible, "the opening sentence must fit without waiting for another frame");
});

test("a short chat leaves room for the home indicator with the keyboard closed", async t => {
  const { cdp, mount, resume, say, run, frame, read } = await chat(t);
  await mount({ width: 844, safari: true });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, mobile: true, deviceScaleFactor: 3 });
  await cdp("Emulation.setSafeAreaInsetsOverride", { insets: { bottom: 21, bottomMax: 21 } });
  await resume();
  await say("1", 0, true);
  await run('document.documentElement.style.fontSize = "24px"');
  await frame();
  const clearsIndicator = () => read("editor.getBoundingClientRect().bottom <= innerHeight - 21");
  assert(await clearsIndicator());
  // Larger type moves the actions above the field. Their old padding can
  // hide a missing inset or look like one after the keyboard opens.
  await read(`Promise.all(document.querySelector("#compose").getAnimations()
    .filter(a => a.transitionProperty === "padding-bottom").map(a => a.finished)).then(() => true)`);
  assert(await clearsIndicator());
  await run(`
    Object.defineProperty(visualViewport, "height", { value: 225 });
    visualViewport.dispatchEvent(new Event("resize"));
  `);
  await frame();
  assert(await read("editor.getBoundingClientRect().bottom > visualViewport.height - 21"),
    "the keyboard already covers the home indicator");
  assert(await read("editor.getBoundingClientRect().bottom <= visualViewport.height"),
    "the editor stays above the keyboard");
});

test("a short landscape chat still shows a failed send above a multiline draft", async t => {
  const { cdp, mount, resume, emit, read, tap, commands, run, frame } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await mount({ width: 844, lang: "en" });
  await resume();
  await emit("UnsentMessages", [{ channel_id: "old", req_id: "C", at_ms: "500", shown_body: "Tuesday",
    can_retry: true, can_discard: true, state: { t: "NotSent", text: "Not sent" } }]);
  await tap("#ime");
  await run(`
    document.documentElement.style.fontSize = "32px";
    editor.value = "one\\ntwo\\nthree";
    editor.dispatchEvent(new Event("input"));
  `);
  await cdp("Emulation.setDeviceMetricsOverride", { width: 844, height: 194, mobile: false, deviceScaleFactor: 1 });
  await frame();
  assert(await read(`(() => {
    const words = document.querySelector(".msg-center .msg-words").getBoundingClientRect();
    const list = document.querySelector(".msg-center .msg-scroll").getBoundingClientRect();
    const field = editor.getBoundingClientRect();
    return words.top >= Math.max(0, list.top) - 1 && words.bottom <= list.bottom &&
      list.bottom <= field.top && field.bottom <= innerHeight;
  })()`), "the failed message and the editor must both fit");
  await tap(".msg-actions button:last-child");
  assert.deepEqual(await commands("SendAgain"), [["old", "C"]]);
  assert.equal(await read("editor.value"), "one\ntwo\nthree");
});

test("live arrivals follow the bottom through editor and viewport changes until the reader scrolls up", { timeout: 60000 }, async t => {
  const { mount, run, type, cdp, read, frame, emit, visible, tap, openHistory } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  });
  for (const width of [1280, 390]) {
    const mobile = width === 390;
    const resize = height => cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 1 });
    await mount({ width });
    await emit("HydrateChannel", channel("old"));
    await run(`
      window.appendRow = (n, notice = false) => chat.receive({
        t: "HydrateMessage", previous: -1, position: n - 1, a: [{
          channel_id: "old", seq: String(n), row: "0", mine: !!(n % 2), agent: !notice,
          sent_at_ms: String(Date.now()), author: n % 2 ? "Lin" : "Maya",
          note: notice ? { t: "PersonIn", text: "Maya joined" } : { t: "Said" },
          shown_body: "Check Tuesday " + n,
        }],
      });
      for (let n = 1; n <= 80; n++) appendRow(n);
      chat.receive({ t: "GoOnWith", a: ["old"] });
      chat.ready();
    `);
    await openHistory();
    await tap("#rooms button");
    await frame();
    await run(`
      window.list = document.querySelector(".msg-center .msg-scroll");
      window.onListScroll = run => {
        const once = e => {
          if (e.target !== list) return;
          list.removeEventListener("scroll", once, true);
          run();
        };
        list.addEventListener("scroll", once, true);
      }
    `);
    const atEnd = async label => {
      await frame();
      await read(`Promise.all(document.getAnimations().filter(a =>
        a.effect.target.matches(".msg-new, #chat-foot, #compose")).map(a => a.finished)).then(() => true)`);
      await frame();
      assert(await read(`(() => {
        const row = list.querySelector(".msg-last").getBoundingClientRect();
        const view = list.getBoundingClientRect();
        return Math.abs(list.scrollHeight - list.scrollTop - list.clientHeight) <= 1 &&
          row.bottom <= view.bottom + 1 && row.top >= view.top &&
          view.bottom <= document.querySelector("#compose").getBoundingClientRect().top + 1;
      })()`), width + " " + label);
    };
    await atEnd("history");
    assert(await visible("#invite"));
    // A taller list first clamps to its new end. Model a transition taking
    // back some height by the time the browser delivers that scroll.
    for (const timing of ["resize first", "scroll pending", "same turn"]) {
      await run('list.style.maxHeight = "380px"');
      await atEnd("before the invitation leaves");
      const gap = await read(`new Promise(resolve => {
        onListScroll(() => {
          list.style.maxHeight = "450px";
          resolve(list.scrollHeight - list.scrollTop - list.clientHeight);
        });
        if (${timing !== "resize first"}) {
          // Following the end during a size change can already have a
          // scroll queued before the next resize notification.
          list.style.maxHeight = "379px";
          list.scrollTop = list.scrollHeight;
        }
        list.style.maxHeight = "470px";
        if (${timing === "same turn"}) {
          // Both changes can finish before either callback runs.
          void list.scrollTop;
          list.style.maxHeight = "450px";
        }
      })`);
      assert(Math.abs(gap - 20) <= 1, "the viewport shrank after clamping");
      await atEnd("controls settle after the invitation leaves: " + timing);
    }
    if (!mobile) {
      // Hold the first frame of a desktop arrival across both changes.
      // Its translated bottom padding must not extend the scroll range.
      await run('list.style.maxHeight = "380px"');
      await atEnd("before a desktop arrival");
      await run(`
        list.querySelector(".msg-last").style.transform = "translateY(14px)";
        list.style.maxHeight = "470px";
        void list.scrollTop;
        list.style.maxHeight = "450px";
      `);
      await run('list.querySelector(".msg-last").style.transform = ""');
      await atEnd("the last reply finishes moving while the controls settle");
    }
    await run('list.style.maxHeight = ""');
    await atEnd("end after restoring the viewport");
    await run("appendRow(81)");
    await atEnd("first arrival");
    assert(await visible(".msg-last.msg-new"));
    await run("appendRow(82)");
    await atEnd("reply after the animation finishes");
    await tap("#invite");
    assert.equal(await read('document.querySelector("#invite").innerText'), "已复制");
    await atEnd("invitation feedback appears");
    await run("gives = () => {}");
    await tap("#invite");
    assert.notEqual(await read('document.querySelector("#invite").innerText'), "已复制");
    await atEnd("invitation feedback leaves");
    await emit("Gives", "old", "LinkOf", "old", "new link", "20000");
    await run("appendRow(83, true)");
    assert(await visible(".msg-last.msg-note"));
    await atEnd("join notice");
    await emit("HydrateChannel", channel("old", "peer"));
    assert(!await visible("#invite"));
    await atEnd("invitation leaves");
    await emit("HydrateLink", myAI);
    await emit("HydrateLink", theirAI);
    await emit("ChatHere", "old", ["peer"], [["L", "Listens"], ["R", "Listens"]]);
    await atEnd("AI controls leave");
    for (let n = 84; n < 90; n++) await run("appendRow(" + n + ")");
    await atEnd("consecutive replies");
    await emit("ChatHere", "old", ["peer"], [["L", "Works"], ["R", "Works"]]);
    await atEnd("activity appears");
    assert.equal(await read('list.querySelectorAll(".msg-working").length'), 2);
    await emit("ChatHere", "old", ["peer"], [["L", "Listens"], ["R", "Listens"]]);
    await atEnd("activity leaves");
    assert(!await visible(".msg-working"));
    const height = await read("editor.offsetHeight");
    await run("editor.focus()");
    await type("one\ntwo\nthree\nfour");
    await atEnd("multiline draft");
    assert(await read("editor.offsetHeight") > height);
    // Model the available height when the phone keyboard opens and closes.
    await resize(mobile ? 440 : 540);
    await atEnd("shorter viewport");
    await resize(mobile ? 844 : 820);
    await atEnd("taller viewport");
    await run('editor.value = ""; editor.dispatchEvent(new Event("input"))');
    await atEnd("editor shrinks");
    await run("list.scrollTop -= 180");
    const top = await read("list.scrollTop");
    await run("appendRow(90)");
    await run("appendRow(91)");
    await frame();
    assert.equal(await read("list.scrollTop"), top, "do not pull a reader back to the end");
    assert(await visible(".msg-center .msg-icon"));
    await tap(".msg-center .msg-icon");
    await atEnd("requested latest");
    // The same 20px gap from scrolling up must still stop following.
    const end = await read("list.scrollTop");
    await run("list.scrollTop -= 20; appendRow(92)");
    await frame();
    assert.equal(await read("list.scrollTop"), end - 20, "a short scroll before the next reply");

    // The reader can also move first, just as a control gives back space.
    await run('list.style.maxHeight = "380px"; list.scrollTop = list.scrollHeight');
    await atEnd("back at the latest reply");
    const before = await read("list.scrollTop");
    await read(`new Promise(resolve => {
      onListScroll(() => {
        list.style.maxHeight = "385px";
        appendRow(93);
        resolve();
      });
      list.scrollTop -= 40;
    })`);
    await frame();
    assert.equal(await read("list.scrollTop"), before - 40, "the reader moved before the resize");
  }
});

test("the chat list previews AI tables without changing the message", async t => {
  const { mount, resume, emit, event, read, tap } = await chat(t);
  await mount({ width: 390 });
  await resume();
  await tap("#history");
  const row = () => read('[...document.querySelectorAll("#rooms span:not(.room-avatar), #rooms small")].map(n => n.textContent)');
  assert.deepEqual(await row(), ["Maya", ""]);
  await emit("RoomTask", "old", "October");
  assert.deepEqual(await row(), ["Maya", "October"]);
  await emit("RoomTask", "old", "");
  const table = "| Period | Diff |\n| --- | ---: |\n| Oct | 1,600 |";
  const update = (shown_body, agent = true, previous = 0) => event({
    t: "HydrateMessage", previous, position: 0,
    a: [{ channel_id: "old", seq: "1", row: "0", note: { t: "Said" },
      author: "Maya", agent, shown_body, sent_at_ms: "500" }],
  });
  await update("Two refunds.\r\n\r\n" + table, true, -1);
  assert.deepEqual(await row(), ["Maya", "Two refunds."]);
  for (const body of ["A | B\nC | D", "  > value", "Use ` here", "![Details](https://example.com)"]) {
    await update(body);
    assert.deepEqual(await row(), ["Maya", body]);
  }
  for (const [body, hint] of [
    ["**October**\n" + table, "October"],
    ["# October\n\n" + table, "October"],
    ["```md\n**October**\n```", "**October**"],
    ["Before.\n```\n" + table, "Before."],
    ["- Two **refunds**", "Two refunds"],
    ["The total is `120`.", "The total is 120."],
    ["[Details](https://example.com)", "Details"],
    ["[Details](bad target)", "[Details](bad target)"],
    ["| **Period** | Diff |\n| --- | ---: |\n| Oct | 1,600 |", "Period · Diff"],
  ]) {
    await update(body);
    assert.deepEqual(await row(), ["Maya", hint]);
  }
  await update(table, false);
  assert.deepEqual(await row(), ["Maya", table]);
  await update(table);
  assert.deepEqual(await row(), ["Maya", "Period · Diff"]);
  await emit("UnsentMessages", [{ channel_id: "old", req_id: "m", shown_body: "**Friday**",
    state: { t: "Sending", a: [], text: "" } }]);
  assert.deepEqual(await row(), ["Maya", "**Friday**"]);
  await emit("UnsentMessages", []);
  assert.deepEqual(await row(), ["Maya", "Period · Diff"]);
  await emit("HydrateChannel", channel("old"));
  assert.deepEqual(await row(), ["Period · Diff", "等对方加入"]);
  await tap("#rooms button");
  assert.equal(await read('document.querySelector(".msg-table td:last-child").textContent'), "1,600");
});

test("native chat: navigation and reading position", { timeout: 60000 }, async t => {
  const { back, read, frame, tap, commands, visible, run, emit, event, say, mount, resume, newDraft, openHistory, cdp } = await chat(t);

  for (const width of [390, 999]) {
    await t.test("two identical human messages keep distinct sequences at " + width, async () => {
      await mount({ width });
      await resume();
      const seqs = ["9007199254740993", "9007199254740994", "9007199254740995"];
      await say(seqs[0], 0);
      await say(seqs[1], 1, true);
      await say(seqs[2], 2);
      await emit("ChatHere", "old", ["peer"], []);
      assert.deepEqual(await rowsIn(read), seqs);
      assert.deepEqual(await read('[...document.querySelectorAll(".msg-words")].map(el => el.textContent)'), ["same", "same"]);
      if (width === 390) {
        await tap("#more");
        await back();
        assert(!await visible("#chat-dialog"));
        assert.equal(await read("history.state.mlChat"), 1);
        await back();
        assert(await visible("#chat-list"));
        assert.deepEqual((await commands("ChatUp")).slice(-2), [["old"], [""]]);
      }
    });
  }

  await t.test("folding keeps each run's final reply and expanding restores the conversation", async () => {
    const seqs = () => read('[...document.querySelectorAll(".msg-center [data-seq]")].map(n => n.dataset.seq)');
    for (const width of [390, 1280]) {
      await mount({ width });
      await resume();
      await say("1", 0, true);
      await say("2", 1);
      await say("3", 2, true);
      await tap("#more");
      assert(!await visible("#fold-ai"), "two separate replies have nothing to fold");
      await tap("#dialog-close");
      await say("4", 3, true);
      await say("5", 4);
      await tap("#more");
      assert(await visible("#fold-ai"), "two replies in a row can be folded");
      assert.equal(await read("document.querySelector('#fold-ai').textContent"), "收起 AI 过程");
      await tap("#fold-ai");
      assert.deepEqual(await seqs(), ["1", "2", "4", "5"]);
      await say("6", 5, true);
      await say("7", 6, true);
      assert.deepEqual(await seqs(), ["1", "2", "4", "5", "7"]);
      await newDraft(width === 390);
      await openHistory();
      await tap("#rooms button");
      assert.deepEqual(await seqs(), ["1", "2", "4", "5", "7"]);
      await tap("#more");
      assert.equal(await read("document.querySelector('#fold-ai').textContent"), "展开 AI 过程");
      await tap("#fold-ai");
      assert.deepEqual(await seqs(), ["1", "2", "3", "4", "5", "6", "7"]);
    }
  });

  await t.test("a correction while the menu is open can remove the last foldable run", async () => {
    await mount({});
    await resume();
    await say("1", 0, true);
    await say("3", 1, true);
    await tap("#more");
    assert(await visible("#fold-ai"));
    // History arrives out of order. The missing remark separates the replies.
    await tap("#fold-ai", async () => {
      await say("2", 1);
      await frame();
      assert(await read('document.querySelector("#fold-ai").disabled'));
    });
    assert(await visible("#dialog-close"), "the stale press did not change the view");
    await tap("#dialog-close");
    await tap("#more");
    assert(!await visible("#fold-ai"), "there is no longer anything to expand");
  });

  await t.test("late replies can make a read-only chat foldable", async () => {
    await mount({ width: 1280 });
    await resume();
    await emit("HydrateChannel", { ...channel("old", "peer"), may_remove: false,
      can_send: false, over: { t: "Over" } });
    await say("1", 0, true);
    await tap("#more");
    assert(!await visible("#fold-ai"));
    await tap("#dialog-close");
    await say("2", 1, true);
    await tap("#more");
    assert(await visible("#fold-ai"));
  });

  await t.test("two chats keep independent reading positions across switches and a new draft", async () => {
    for (const width of [390, 1280]) {
      await mount({ width });
      for (const id of ["Lin", "Maya"]) {
        await emit("HydrateChannel", { ...channel(id, "peer"), peer_display_name: id });
        await run(`(() => {
          for (let seq = 1; seq <= 100; ++seq) {
            chat.receive({ t: "HydrateMessage", previous: -1, position: seq - 1,
              a: [{ channel_id: "${id}", seq: String(seq), row: "0", note: { t: "Said", a: [] },
                shown_body: "${id} " + seq, author: "${id}", mine: false, agent: false, sent_at_ms: "500" }] });
          }
        })()`);
      }
      await emit("GoOnWith", "Maya");
      await run("chat.ready()");
      const choose = async name => {
        await openHistory();
        await tap('#rooms button[aria-label="' + name + '"]');
        await frame();
      };
      await choose("Maya");
      const at = label => read(`(() => {
        const view = document.querySelector(".msg-center .msg-scroll");
        const item = [...view.querySelectorAll(".msg-words")].find(node => node.textContent === "${label}");
        return item ? item.getBoundingClientRect().top - view.getBoundingClientRect().top : null;
      })()`);
      async function park(label, n) {
        await run(`document.querySelector(".msg-center .msg-scroll").scrollTop = 68 * (${n} - 1)`);
        await frame();
        const delta = await at(label);
        assert.notEqual(delta, null);
        await run(`document.querySelector(".msg-center .msg-scroll").scrollTop += ${delta - 40}`);
        await frame();
        assert(Math.abs(await at(label) - 40) <= 1, label);
      }
      await park("Maya 31", 31);
      await emit("HydrateLink", { ...myAI, channel_id: "Maya" });
      for (const now of ["Works", "Listens"]) {
        await emit("ChatHere", "Maya", [], [["L", now]]);
        await frame();
        assert(Math.abs(await at("Maya 31") - 40) <= 1, "AI activity does not pull the reader to the end");
        assert(!await visible(".msg-working"));
      }
      await choose("Lin");
      await park("Lin 18", 18);
      for (const [name, label, fresh] of [
        ["Maya", "Maya 31", false], ["Lin", "Lin 18", false],
        ["Maya", "Maya 31", true], ["Lin", "Lin 18", true],
      ]) {
        if (fresh) await newDraft(width === 390);
        await choose(name);
        const y = await at(label);
        assert(Math.abs(y - 40) <= 1, label + " at " + y + " on " + width + " via draft " + fresh);
      }

      if (width === 390) {
        await tap("#history");
        const first = "#rooms button:first-child";
        const top = () => read(`document.querySelector('${first}').getAttribute("aria-label")`);
        assert.equal(await top(), "Lin");
        const reply = (name, time, seq = 101) => event({ t: "HydrateMessage", previous: -1, position: seq - 1,
          a: [{ channel_id: name, seq: String(seq), row: "0", note: { t: "Said", a: [] },
            shown_body: name + " " + seq, author: name, mine: false, agent: false, sent_at_ms: time }] });
        await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
        try {
          await tap(first, async () => {
            await reply("Maya", "600");
            assert.equal(await top(), "Lin", "the new reply cannot move another chat under a finger");
          }, null, true);
        } finally {
          await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
        }
        assert.deepEqual((await commands("ChatUp")).at(-1), ["Lin"]);
        await tap("#history");
        assert.equal(await top(), "Maya");

        // A frame between release and click must not reorder the list.
        // If scrolling still puts a different row under the tap, ignore it.
        const before = await commands("ChatUp");
        await read(`window.touch = (node, type) => node.dispatchEvent(new PointerEvent(type,
          { bubbles: true, isPrimary: true, pointerType: "touch" }));
          // Control the fallback without racing a real half-second on a busy runner.
          const later = window.setTimeout, cancel = window.clearTimeout;
          window.setTimeout = (fn, ms, ...args) => {
            if (ms !== 500) return later(fn, ms, ...args);
            window.afterDrag = fn;
            return fn;
          };
          window.clearTimeout = id => {
            if (id === window.afterDrag) window.afterDrag = null;
            else cancel(id);
          };
          window.lift = () => {
            const row = document.querySelector('${first}');
            touch(row, "pointerdown"); touch(row, "pointerup");
          };
          lift();`);
        await reply("Lin", "700");
        assert.equal(await top(), "Maya");
        await run(`touch(document.querySelector('#rooms button[aria-label="Lin"]'), "click")`);
        assert.deepEqual(await commands("ChatUp"), before);
        assert.equal(await read("window.afterDrag"), null);
        assert.equal(await top(), "Lin");

        // A drag can end without a click. A pending reply must still appear.
        await read("lift()");
        await reply("Maya", "800", 102);
        assert.equal(await top(), "Lin");
        await run("afterDrag()");
        assert.equal(await top(), "Maya");
        assert.deepEqual(await commands("ChatUp"), before);
      }
    }
  });

  await t.test("desktop activity is projected from Pion without moving the history button", async () => {
    await mount();
    const other = { ...channel("other", "peer2"), peer_display_name: "Lin" };
    await emit("HydrateChannel", other);
    await resume();
    await tap("#list-close");
    const badge = "#history .activity";
    const row = '#rooms button[aria-label="Lin"]';
    const rect = selector => read(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    })()`);
    const history = await rect("#history");
    await say("1", 0);
    assert(!await visible(badge));
    await emit("DesktopActivity", "other", true);
    await emit("DesktopActivity", "other", true);
    await emit("HydrateChannel", other);
    assert.deepEqual(await rect("#history"), history);
    const [x, y, width] = history;
    assert.deepEqual(await rect(badge), [x + width - 9, y + 2, 7, 7]);
    assert.equal(await read(`document.elementFromPoint(${x + width - 5}, ${y + 5}).id`), "history");
    await tap("#history");
    const [left, top, w, h] = await rect(row);
    const [dx, dy, dw, dh] = await rect(row + " .activity");
    assert.deepEqual([dx, dw, dh], [left + w - 17, 7, 7]);
    assert(Math.abs(dy + dh / 2 - top - h / 2) < .02);
    assert(!await visible("#rooms [aria-current] .activity"));
    await tap(row);
    assert(await visible(row + " .activity"));
    await emit("DesktopActivity", "old", true);
    await emit("DesktopActivity", "other", false);
    assert(await visible('#rooms button[aria-label="Maya"] .activity'));
    await emit("DesktopActivity", "old", false);
    assert(!await visible("#rooms .activity"));
    await emit("DesktopActivity", "old", true);
    await emit("LocalChatsCleared");
    await resume();
    assert(!await visible("#rooms .activity"));
  });
});

test("a short phone at double text size keeps the first message and the editor in view", async t => {
  const { read, run, mount, type, enter, commands, deliverFirst, emit, frame, cdp } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await mount({ width: 320, lang: "en" });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 1 });
  await run('document.documentElement.style.fontSize = "32px"; chat.ready()');
  await emit("Pair", "Off");
  await type("At 3?");
  await enter();
  const [[, request]] = await commands("StartChatLinkOnly");
  await deliverFirst(request, "At 3?");
  await frame();

  const inView = () => read(`(() => {
    const words = document.querySelector(".msg-center .msg-words");
    if (!words) return false;
    const { top, bottom } = words.getBoundingClientRect();
    const pane = document.getElementById("messages").getBoundingClientRect();
    const field = editor.getBoundingClientRect();
    return words.innerText === "At 3?" && top >= Math.max(0, pane.top) && bottom <= pane.bottom &&
      pane.bottom <= field.top && field.bottom <= innerHeight;
  })()`);
  assert(await inView());
  assert.deepEqual(await read(`["invite", "copy-ai", "ime"].map(id => {
    const el = document.getElementById(id);
    el.scrollIntoView({ block: "center" });
    const { x, y, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  })`), [true, true, true]);
  await emit("HydrateChannel", channel("old", "peer"));
  await frame();
  assert(await inView());
});

test("native chat: editor layout", { timeout: 60000 }, async t => {
  const { read, frame, tap, key, type, cdp, commands, localAI, firstMessage, emit, say, mount, run, enter, deliverFirst } = await chat(t);

  // Record the rendered surface, native text line and hit areas on each frame.
  async function track(act, duration = 0) {
    return read(`new Promise(resolve => {
      const field = document.getElementById("compose");
      const box = id => document.querySelector(id).getBoundingClientRect();
      const samples = [];
      const until = performance.now() + ${duration};
      const measure = () => {
        const { top, bottom, width, height } = field.getBoundingClientRect();
        const line = box("#ime").top + parseFloat(getComputedStyle(editor).paddingTop);
        const first = box(".msg-center .msg-words");
        samples.push({ bottom, width, height, inset: line - top, radius: getComputedStyle(field).borderRadius,
          x: first.left, y: first.top, pane: box("#messages").height,
          ai: box("#copy-ai").height, invite: box("#invite").height });
      };
      measure();
      ${typeof act === "string" ? act : `chat.receive(${JSON.stringify(act)})`};
      function frame() {
        measure();
        if (samples.length > 4 && performance.now() >= until &&
            !field.getAnimations().length && !field.parentNode.getAnimations().length) resolve(samples);
        else requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    })`);
  }

  const join = () => track({ t: "HydrateChannel", a: [channel("old", "peer")] });
  await t.test("the handoff to the new room keeps the first bubble visible through copying", async () => {
    await mount({ width: 390, lang: "zh" });
    await run("chat.ready()");
    await type("first");
    await enter();
    await frame();
    // Observe the board replacement and both messages below it, including
    // the frame before the scheduled repaint of the conversation.
    await run(`
      window.checks = [];
      window.checkFirst = () => {
        const get = s => document.querySelector(s);
        const first = get(".msg-center .msg-bubble")?.getBoundingClientRect();
        checks.push({
          text: get(".msg-center .msg-words")?.textContent,
          arrow: !!get(".msg-center > .msg-icon")?.offsetHeight,
          stacked: !!(get("#chat-note").offsetHeight && get("#notice").offsetHeight),
          clipped: first?.bottom > get("#messages").getBoundingClientRect().bottom + 1,
        });
      };
      checkFirst();
      window.watcher = new MutationObserver(checkFirst);
      watcher.observe(document.getElementById("messages"), {childList: true, subtree: true, attributeFilter: ["data-seq"]});
      watcher.observe(document.getElementById("chat-note"), {attributes: true});
    `);
    const [[, request]] = await commands("StartChatLinkOnly");
    await deliverFirst(request, "first");
    await tap("#invite");
    await frame();
    const records = await read("(checkFirst(), watcher.disconnect(), checks)");
    assert(records.length >= 4);
    assert.deepEqual(records.filter(r => r.text !== "first" || r.arrow || r.stacked || r.clipped), []);
    assert.equal(await read('document.getElementById("invite").textContent'), "已复制");
  });

  await t.test("the first sentence sits just above the next step and stays put as the other person joins", async () => {
    for (const [width, height] of [[390, 844], [1280, 820], [1920, 1080]]) {
      await firstMessage(width, "zh");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 768, deviceScaleFactor: 1 });
      await frame();
      const gap = await read(`(() => {
        const box = s => document.querySelector(s).getBoundingClientRect();
        return box("#setup").top - box(".msg-center .msg-bubble").bottom;
      })()`);
      assert(gap >= 12 && gap <= 64, `${width} leaves ${gap}px after the first sentence`);
      const top = () => read('document.querySelector(".msg-center .msg-words").getBoundingClientRect().top');
      const first = await top();
      await tap("#invite");
      await frame();
      assert.equal(await top(), first, `${width} the confirmation leaves the message in place`);
      assert(await read('copied.length === 1'));
      const frames = await join();
      assert(frames.every(r => r.y === frames[0].y), `${width} moves the sentence when the invitation leaves`);
      assert(await read('!document.getElementById("chat-note").offsetHeight'), `${width} still asks to share after joining`);
      if (width >= 1000) {
        await emit("HydrateLink", myAI);
        await say("2", 1, true);
        await frame();
        assert.equal(await read('document.querySelectorAll(".msg-left, .msg-right, .msg-mark").length'), 0);
        assert(!await read('document.querySelector("#setup").offsetHeight'));
        assert.equal(await top(), first);
      }
    }
  });

  await t.test("the join notice takes the place of the invitation even during a repaint", async () => {
    for (const width of [390, 1280]) {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: width === 390 });
      await firstMessage(width, "zh");
      await emit("RoomTask", "old", "first");
      await tap("#invite", null, null, width === 390);
      // The room can change again between the page painting the footer and
      // the list painting the messages. Keep the notice with its own footer.
      const frames = await track(`
        chat.receive({ t: "RoomTask", a: ["old", "first"] });
        requestAnimationFrame(() => {
          chat.receive({ t: "HydrateChannel", a: [${JSON.stringify(channel("old", "peer"))}] });
          chat.receive({ t: "HydrateMessage", previous: -1, position: 1, a: [{
            channel_id: "old", seq: "1", row: "1", note: { t: "PersonIn", text: "Maya joined" },
            shown_body: "Maya joined", mine: false, agent: false, sent_at_ms: "700",
          }] });
        });
      `);
      assert(await read('!!document.querySelector(".msg-center .msg-last.msg-note")'));
      assert(frames.every(r => r.y === frames[0].y), "the change keeps the first message still");
      assert.equal(await read('document.querySelector("#step-link").offsetHeight'), 0);
      await say("2", 2);
      for (const height of [276, 844, 448, 844]) {
        await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 768, deviceScaleFactor: 1 });
        await frame();
        await frame();
        assert(await read(`(() => {
          const view = document.querySelector(".msg-scroll");
          const last = document.querySelector(".msg-last").getBoundingClientRect();
          const step = document.querySelector("#setup").getBoundingClientRect();
          const pane = view.getBoundingClientRect();
          return last.top >= pane.top - 1 && last.bottom <= pane.bottom + 1 && last.bottom <= step.top + 1 &&
            (last.height + step.height > pane.height || Math.abs(view.scrollHeight - view.clientHeight - view.scrollTop) < 2);
        })()`), "the last row stays above the remaining step");
      }
    }
  });

  await t.test("copying the AI instructions twice keeps the first message in place in all five languages", async () => {
    for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
      await firstMessage(1060, lang);
      const positions = () => read(`(() => {
        const box = s => document.querySelector(s).getBoundingClientRect();
        return [box(".msg-center .msg-words").top, box("#messages").height,
          box("#copy-ai").height, box("#compose").top];
      })()`);
      const initial = await positions();
      for (let i = 0; i < 2; i++) {
        await localAI();
        await frame();
        assert.deepEqual(await positions(), initial, lang);
      }
      assert.deepEqual(await read("copied"), ["instructions", "instructions"]);
      assert.deepEqual(await commands("WordsFor"), [["old"], ["old"]]);
    }
  });

  await t.test("copying and finishing both steps preserve the editor, selection and first line", async () => {
    await firstMessage(1280);
    await type("draft");
    await key("ArrowLeft", 37, 8);
    const selection = () => read("[document.activeElement === editor, editor.value, editor.selectionStart, editor.selectionEnd]");
    const before = await selection();
    assert.deepEqual(before, [true, "draft", 4, 5]);
    await tap("#invite");
    assert.deepEqual(await read("[copied, activeCopy]"), [["link"], true]);
    assert.equal(await read("document.querySelector('#invite').innerText"), "已复制");
    assert.equal(await read("document.querySelector('#copy-ai').innerText"), "拉入 AI");
    const frames = [...await track("0"), ...await join(), ...await track({ t: "HydrateLink", a: [myAI] })];
    assert.equal(await read("editor.placeholder"), "发消息…");
    assert(frames.every(r => r.height === 50 && r.width === 640 && r.radius === "25px"));
    assert(frames.every(r => r.x === frames[0].x && r.y === frames[0].y && r.pane === frames[0].pane));
    assert.deepEqual(await selection(), before);
    await type("!");
    assert.equal(await read("editor.value"), "draf!");
    assert.equal((await commands("SendMessage")).length, 1);
  });

  await t.test("reduced motion, the six-line draft and the phone keep their own sizes", async () => {
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await firstMessage(1280);
    const frames = await join();
    assert(frames.every(r => r.height === 50 && r.width === 640));
    await type("one\ntwo\nthree\nfour\nfive\nsix\nseven");
    assert.deepEqual(await read("[document.querySelector('#compose').offsetHeight, editor.offsetHeight]"), [170, 156]);
    await firstMessage(1000);
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1000, height: 540, mobile: false, deviceScaleFactor: 1 });
    await frame();
    const short = await join();
    assert(short.every(r => r.bottom <= 540 && r.x === short[0].x && r.y === short[0].y));
    await firstMessage(390);
    assert((await join()).every(r => r.height === 44 && r.width === 366));
    assert.deepEqual(await read(`[getComputedStyle(editor).backgroundColor, getComputedStyle(editor).borderWidth,
      getComputedStyle(editor).boxShadow, document.getElementById("send").offsetHeight]`),
      ["rgb(242, 243, 245)", "0px", "none", 44]);
  });
});

// The history and the outbox tell of a message apart. Only MessageAt joins them.
const mine = (seq, position, changes) => ({ t: "HydrateMessage", previous: -1, position, a: [{
  channel_id: "old", seq, row: "0", note: { t: "Said" }, author: "我", shown_body: "Tuesday",
  mine: true, agent: false, sent_at_ms: String(Date.now()), ...changes,
}] });
const failedSend = req_id => ({ channel_id: "old", req_id, shown_body: "Tuesday", at_ms: String(Date.now()),
  state: { t: "NotSent", a: [], text: "offline" }, can_retry: true, can_discard: true });
const rowsIn = (read, lane = ".msg-center") =>
  read(`[...document.querySelectorAll("${lane} .msg-row")].map(n => n.dataset.seq || "pending")`);

test("the same words sent from another device or twice from here only end with their own receipt", async t => {
  const { mount, resume, emit, event, say, tap, type, enter, commands, read, openHistory } = await chat(t);
  const detail = () => read('document.querySelector("#dialog-body p").innerText');
  const buttons = () => read('document.querySelectorAll(".msg-center .msg-actions button").length');
  const leave = async () => {
    await openHistory();
    await tap("#profile");
    await tap("#dialog-body .danger");
    return detail();
  };
  for (const width of [390, 1280]) {
    await mount({ width });
    await resume();
    await say("1", 0, true);
    for (let i = 0; i < 2; i++) {
      await type("Tuesday");
      await enter();
    }
    const [first, second] = (await commands("SendMessage")).map(([, id]) => id);
    await emit("UnsentMessages", [failedSend(first), failedSend(second)]);
    await event(mine("2", 1));
    assert.deepEqual(await rowsIn(read), ["1", "2", "pending", "pending"], "nobody said which one it is");
    assert.equal(await buttons(), 4);
    assert.match(await leave(), /^2 条消息/);
    await tap(".choices button:first-child");
    await tap("#rooms button");
    await tap(".msg-center .msg-row:last-child .msg-actions button:last-child");
    assert.deepEqual(await commands("SendAgain"), [["old", second]]);
    await emit("UnsentMessages", [failedSend(first), { ...failedSend(second),
      state: { t: "Sending", a: [], text: "" }, can_retry: false, can_discard: false }]);
    assert.match(await leave(), /^2 条消息/);
    // The words come last. Until then every step has frames of its own.
    for (const step of [
      ["MessageAt", second, "old", "3"], ["UnsentMessages", [failedSend(first)]],
      ["MessageSendResult", second, "old", true, false, ""],
    ]) {
      await emit(...step);
      assert.match(await detail(), /^1 条消息/, width + " " + step[0]);
      assert.deepEqual(await rowsIn(read), ["1", "2", "pending", "pending"], width + " " + step[0]);
      assert.equal(await buttons(), 2, width + " " + step[0]);
    }
    await event(mine("3", 2));
    assert.deepEqual(await rowsIn(read), ["1", "2", "3", "pending"]);
    assert.equal(await read(`document.querySelectorAll('.msg-center [data-seq="3"].msg-new').length`), 0, "it was here already");
    assert.equal(await buttons(), 2);
    assert.match(await detail(), /^1 条消息/);
  }
});

test("a request goes on as its message in one row, whatever the order and the frames in between", async t => {
  const { mount, resume, say, tap, type, enter, commands, run, read, frame, visible } = await chat(t);
  for (const width of [390, 1280]) {
    await mount({ width });
    await resume();
    await say("1", 0, true);
    // Look after every repaint, so that not even one frame can lose a row or show it twice.
    await run(`window.counts = [];
      new MutationObserver(() => counts.push(document.querySelectorAll(".msg-center .msg-mine").length))
        .observe(document.querySelector("#messages"), { childList: true, subtree: true, attributeFilter: ["data-seq"] })`);
    let n = 1;
    const press = async () => {
      await type("Tuesday");
      await enter();
      await run("counts.length = 0");
      const [, id] = (await commands("SendMessage")).at(-1);
      const seq = String(++n);
      return {
        place: { t: "MessageAt", a: [id, "old", seq] },
        gone: { t: "UnsentMessages", a: [[]] },
        stale: { t: "UnsentMessages", a: [[failedSend(id)]] },
        sent: { t: "MessageSendResult", a: [id, "old", true, false, ""] },
        words: mine(seq, n - 1),
        again: { ...mine(seq, n - 1, { author: "Lin Q" }), previous: n - 1 },
      };
    };
    const receive = events => run(`for (const e of ${JSON.stringify(events)}) chat.receive(e)`);
    const settled = async label => {
      const all = Array.from({ length: n }, (_, i) => String(i + 1));
      assert.deepEqual(await rowsIn(read), all, label);
      assert.equal(await read('document.querySelectorAll(".msg-human.msg-mine").length'), n - 1, label);
      assert.equal(await read('document.querySelectorAll(".msg-center .msg-new").length'), 0, label);
      return read("[Math.min(...counts), Math.max(...counts)]");
    };
    for (const order of [
      ["place", "gone", "sent", "words"],
      ["place", "gone", "words", "sent"],
      ["words", "place", "gone", "sent"],
      ["place", "place", "stale", "words", "stale", "again", "place", "gone", "sent", "sent"],
    ]) {
      let events = await press();
      for (const [i, step] of order.entries()) {
        const label = width + " " + order.slice(0, i + 1);
        await receive([events[step]]);
        const placed = order.indexOf("place") <= i, here = order.indexOf("words") <= i;
        assert.deepEqual((await rowsIn(read)).slice(n - 1),
          !here ? ["pending"] : placed ? [String(n)] : [String(n), "pending"], label);
        if (placed) assert.equal(await read(
          'document.querySelectorAll(".msg-center :is(.msg-status, .msg-actions, .msg-sending)").length'), 0, label);
      }
      assert.equal((await settled(width + " " + order))[0], n - 1, "no repaint may lose a row");
      events = await press();
      await receive(order.map(step => events[step]));
      assert.deepEqual(await settled(width + " at once " + order), [n - 1, n - 1]);
    }
    // The words can also come after the draw that listed the row, and before its paint.
    const { place, words, gone, sent } = await press();
    await run(`chat.receive(${JSON.stringify(place)});
      requestAnimationFrame(() => { for (const e of ${JSON.stringify([words, gone, sent])}) chat.receive(e); })`);
    await frame();
    assert.deepEqual(await settled(width + " between a draw and its paint"), [n - 1, n - 1]);
    assert(await visible(`.msg-center [data-seq="${n}"] .msg-bubble`));
  }
});

test("a human message follows its author through delivery and a correction", async t => {
  const { mount, resume, emit, event, say, frame, type, enter, commands, visible, speech } = await chat(t);
  await mount();
  await resume();
  await emit("HydrateLink", myAI);
  await say("1", 0, true);
  await type("Tuesday");
  await enter();
  const [[, id, shown_body]] = await commands("SendMessage");
  await frame();
  const open = ".msg-center .msg-human";
  assert(await visible(open));
  await emit("MessageAt", id, "old", "2");
  assert(await visible(open));
  for (const [author, previous] of [["Lin", -1], ["Lin Q", 1]]) {
    await event({ ...mine("2", 1, { author, shown_body }), previous });
    assert(await visible(open + '[data-seq="2"]'), author);
    assert.deepEqual(await speech(open, "group"), [author, undefined]);
    assert(!await visible(open + " .msg-sending"));
  }
});

test("a receipt goes with its chats, and an ended chat does not call a sent message unsent", async t => {
  const { mount, resume, emit, event, type, enter, commands, read, visible, tap } = await chat(t);
  const press = async () => {
    await type("Tuesday");
    await enter();
    return (await commands("SendMessage")).at(-1)[1];
  };
  await mount();
  await resume();
  await emit("MessageAt", await press(), "old", "1");
  assert.deepEqual(await rowsIn(read), ["pending"]);
  await emit("LocalChatsCleared");
  await resume();
  assert.deepEqual(await rowsIn(read), []);
  await event(mine("1", 0));
  assert(await visible('.msg-center [data-seq="1"].msg-new'), "nothing is left of the earlier request");
  const id = await press();
  await emit("HydrateChannel", { ...channel("old", "peer"), can_send: false, over: { t: "ILeft", a: [], text: "" } });
  assert(await visible(".msg-center .msg-status"));
  await emit("MessageAt", id, "old", "2");
  assert.deepEqual(await rowsIn(read), ["1", "pending"]);
  assert(!await visible(".msg-center :is(.msg-status, .msg-actions)"));
  await emit("RemovedHere", "Computer");
  await emit("HydrateChannel", channel("old", "peer"));
  await tap("#rooms button");
  assert.deepEqual(await rowsIn(read), []);
  await event(mine("2", 0));
  assert(await visible('.msg-center [data-seq="2"].msg-new'), "a removed device forgets its receipts too");
});

test("an outgoing message keeps the spacing of the same speaker on a phone", async t => {
  const { mount, resume, emit, event, type, enter, commands, read, frame } = await chat(t);
  await mount({ width: 390 });
  await resume();
  await emit("HydrateProfile", "", "Lin");
  const spacing = () => read(`(() => {
    const [a, b] = document.querySelectorAll(".msg-center .msg-bubble");
    return b.getBoundingClientRect().top - a.getBoundingClientRect().bottom;
  })()`);
  await event(mine("1", 0));
  await type("Tuesday");
  await enter();
  await frame();
  const [[, id]] = await commands("SendMessage");
  const before = await spacing();
  await emit("MessageAt", id, "old", "2");
  const placed = await spacing();
  await event(mine("2", 1));
  const after = await spacing();
  assert.deepEqual([before, placed], [after, after]);
});

test("a late receipt leaves a selection in the message that arrived first", async t => {
  const { mount, resume, emit, event, say, tap, type, enter, commands, read, run } = await chat(t);
  for (const width of [390, 1280]) {
    await mount({ width });
    await resume();
    await emit("HydrateProfile", "", "Lin");
    await say("1", 0, true);
    await type("Tuesday");
    await enter();
    const [[, id]] = await commands("SendMessage");
    await event(mine("2", 1));
    const at = '.msg-center [data-seq="2"]';
    await run(`{
      const words = document.querySelector('${at} .msg-words');
      getSelection().selectAllChildren(words);
    }`);
    assert.equal(await read("String(getSelection())"), "Tuesday");
    await emit("MessageAt", id, "old", "2");
    assert.deepEqual(await rowsIn(read), ["1", "2"]);
    assert.equal(await read("String(getSelection())"), "Tuesday", width + " keeps the original row");
  }
});

test("a receipt before the words keeps a selection and the focused avatar", async t => {
  const { mount, resume, emit, event, say, tap, type, enter, commands, read, run, frame } = await chat(t);
  for (const [width, focusAvatar] of [[390, false], [1280, true], [1280, false]]) {
    await mount({ width });
    await resume();
    await emit("HydrateProfile", "", "Lin");
    await say("1", 0, true);
    await type("Tuesday");
    await enter();
    await frame();
    const [[, id]] = await commands("SendMessage");
    const at = ".msg-center .msg-mine";
    if (focusAvatar) await run('document.querySelector(".msg-center .my-avatar").focus()');
    else {
      await run(`getSelection().selectAllChildren(document.querySelector('${at} .msg-words'))`);
    }
    const check = async step => {
      if (focusAvatar) assert(await read('document.activeElement.matches(".msg-center .my-avatar")'), step);
      else assert.equal(await read("String(getSelection())"), "Tuesday", width + " " + step);
    };
    await check("before the receipt");
    await emit("MessageAt", id, "old", "2");
    await check("on the receipt");
    await emit("UnsentMessages", []);
    await emit("MessageSendResult", id, "old", true, false, "");
    await check("after the outbox empties");
    await event(mine("2", 1));
    await check("after the words arrive");
    assert.deepEqual(await rowsIn(read), ["1", "2"]);
    assert.equal(await read('document.querySelector(".msg-center .msg-mine").getAttribute("aria-label")'), "我");
  }
});

test("a fast send leaves the bubble in place while the sending hint is hidden", async t => {
  const { mount, resume, emit, event, type, enter, commands, read, run, frame } = await chat(t);
  for (const width of [390, 1280]) {
    await mount({ width });
    await resume();
    await emit("HydrateProfile", "", "Lin");
    // Fill the viewport. Only a reader following the end can be pushed up.
    const history = Array.from({ length: 40 }, (_, i) =>
      mine(String(i + 1), i, { shown_body: "earlier " + i, sent_at_ms: "1560000000000" }));
    await run(`for (const e of ${JSON.stringify(history)}) chat.receive(e)`);
    const send = async (id, text) => emit("UnsentMessages", [{
      channel_id: "old", req_id: id, shown_body: text, at_ms: String(Date.now()),
      state: { t: "Sending", a: [], text: "发送中" }, can_retry: false, can_discard: false,
    }]);
    await type("Tuesday");
    await enter();
    await frame();
    const [[, id]] = await commands("SendMessage");
    const top = () => read('document.querySelector(".msg-center .msg-last .msg-words").getBoundingClientRect().top');
    assert(await read('document.querySelector(".msg-center .msg-scroll").scrollTop > 0'));
    // The editor moves independently as it leaves the empty chat.
    await read(`Promise.all(document.getAnimations().filter(a =>
      a.effect.target.matches(".msg-new, #chat-foot, #compose")).map(a => a.finished)).then(() => true)`);
    await frame();
    const before = await top();
    await send(id, "Tuesday");
    await run(`{
      const animation = document.querySelector(".msg-center .msg-sending").getAnimations()[0];
      animation.pause();
      animation.currentTime = 400;
    }`);
    const hidden = await top();
    await emit("MessageAt", id, "old", "41");
    const placed = await top();
    await event(mine("41", 40));
    const after = await top();
    assert.deepEqual([hidden, placed, after], [before, before, before], String(width));

    await type("and Wednesday");
    await enter();
    await send((await commands("SendMessage")).at(-1)[1], "and Wednesday");
    await run('document.querySelector(".msg-center .msg-sending").getAnimations()[0].finish()');
    assert(await read(`(() => {
      const hint = document.querySelector(".msg-center .msg-sending");
      return hint.innerText === "发送中" && getComputedStyle(hint).visibility === "visible" &&
        hint.getBoundingClientRect().height > 0;
    })()`));
  }
});

test("a named person keeps the same speaker in the chat and a name in history", async t => {
  const { mount, resume, emit, event, say, read, speech, tap, visible } = await chat(t);
  for (const [lang, me, start] of [
    ["zh", "我", "新聊天"], ["zh-TW", "我", "新聊天"], ["en", "Me", "New chat"],
    ["ja", "自分", "新しいチャット"], ["ko", "나", "새 대화"],
  ]) {
    await mount({ width: 1280, lang, home: true });
    await resume();
    await emit("HydrateProfile", "", "Lin");
    await say("1", 0, true);
    await event(mine("2", 1, { author: me }));
    const label = () => speech(".msg-human.msg-mine", "group");
    assert.deepEqual(await label(), [me, undefined], lang);
    await emit("HydrateProfile", "", "Lin Q");
    assert.deepEqual(await label(), [me, undefined]);
    assert.deepEqual(await speech("#list-new"), [start, undefined]);
    assert.equal(await read('document.querySelector("#profile bdi").innerText'), "Lin Q");
  }
});

test("long names leave both actions on the bar with a centered heading at large type", async t => {
  const { mount, run, resume, emit, say, read } = await chat(t);
  const owner = "Alexandra Featherstonehaugh Serrano the Third";
  for (const [width, scale] of [[1280, 100], [1000, 100], [1000, 200]]) {
    await mount({ width, lang: "ja", home: true });
    await run(`document.documentElement.lang = "ja"; document.documentElement.style.fontSize = "${scale}%"`);
    await resume({ ...channel("old", "peer"), peer_display_name: owner });
    await say("1", 0);
    const check = async selector => {
      const result = await read(`(() => {
        const heading = document.querySelector("${selector}").getBoundingClientRect();
        const bar = document.querySelector("#chat-bar").getBoundingClientRect();
        const button = document.querySelector("#profile");
        const reachable = el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        };
        return [
          Math.abs((heading.x + heading.width / 2) - (bar.x + bar.width / 2)) < 1,
          [button, ...document.querySelectorAll("#list-close, #more")].every(reachable),
          document.querySelector("#chat-title bdi").getClientRects().length,
        ];
      })()`);
      assert.deepEqual(result, [true, true, 1], selector + " at " + width);
    };
    await check("#chat-title");
    await emit("HydrateLink", { ...myAI, label: "私の AI" });
    await emit("HydrateLink", { ...theirAI, owner, label: owner + "さんの AI" });
    await say("2", 1, true);
    await check("#chat-title");
  }
});

test("desktop chats open centered in one column and keep reading position when opening a profile", async t => {
  const { mount, resume, emit, run, read, tap, frame, speech, visible } = await chat(t);
  await mount({ width: 1280 });
  await resume();
  await emit("HydrateLink", myAI);
  await emit("HydrateLink", theirAI);
  await emit("ChatHere", "old", ["peer"], [["L", "Listens"], ["R", "Listens"]]);
  await run(`(() => {
    for (let seq = 1; seq <= 40; seq++) {
      const agent = seq % 2 === 0;
      const mine = seq % 4 === 0 || seq % 4 === 3;
      chat.receive({
        t: "HydrateMessage", previous: -1, position: seq - 1,
        a: [{
          channel_id: "old", seq: String(seq), row: "0", note: { t: "Said", a: [] },
          author: agent ? (mine ? "我的 AI" : "Maya 的 AI") : (mine ? "我" : "Maya"),
          shown_body: (agent ? "回复 " : "发言 ") + seq, mine, agent, sent_at_ms: "500",
        }],
      });
    }
  })()`);
  await frame();

  assert(!await visible("#split, #chat-agents, #show-people"));
  assert(await visible("#chat-title"));
  assert.deepEqual(await speech("#chat-title", "heading"), ["Maya", "在线"]);
  assert.equal(await read('document.querySelectorAll(".msg-left, .msg-right, .msg-mark").length'), 0);
  assert(await read('document.querySelectorAll(".msg-center .msg-bubble").length > 0'));
  assert.equal(await read('document.querySelectorAll(".msg-center .msg-human:not(:has(.msg-bubble))").length'), 0);

  const anchor = () => read(`(() => {
    const view = document.querySelector(".msg-center .msg-scroll");
    const top = view.getBoundingClientRect().top;
    const row = [...view.querySelectorAll(".msg-row[data-seq]")].find(el => {
      const box = el.getBoundingClientRect();
      return box.bottom > top + 8 && box.top < top + view.clientHeight;
    });
    return row ? [row.dataset.seq, Math.round(row.getBoundingClientRect().top - top)] : null;
  })()`);
  await run('document.querySelector(".msg-center .msg-scroll").scrollTop = 900');
  await frame();
  const before = await anchor();
  assert(before && Number(before[0]) > 1 && Number(before[0]) < 40, String(before));

  if (await visible("#list-close")) await tap("#list-close");
  await tap("#app-me");
  assert(await visible(".avatar-grid"));
  await tap(".avatar-grid button:last-child");
  await tap("#dialog-close");
  await frame();
  assert.deepEqual(await anchor(), before);
  assert.equal(await read('document.querySelector(".msg-window").offsetWidth'), 688);
  assert.equal(await read('document.querySelectorAll("#messages .msg-scroll").length'), 1);
});
