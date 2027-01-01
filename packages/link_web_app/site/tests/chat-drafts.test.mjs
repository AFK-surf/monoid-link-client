// Node 24 and Chrome. Set CHROME to the browser executable if needed.
// node --test packages/link_web_app/site/tests/chat-drafts.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { waitFor } from "./chrome.mjs";
import { myAI, theirAI, channel, chat } from "./chat-harness.mjs";

test("native chat: drafts and invitations", { timeout: 60000 }, async t => {
  const { open, back, read, frame, tap, key, type, cdp, enter, commands, visible, run,
    event, emit, mount, resume, made, known, localAI, deliverFirst, firstMessage, speech, newDraft, openHistory } = await chat(t);

  await t.test("a first join confirmed after startup resumes only on an empty page", async () => {
    for (const width of [390, 1280]) {
      await mount({ width });
      await run("chat.ready()");
      await emit("HydrateChannel", channel("old", "peer"));
      await emit("GoOnWith", "old");
      assert.equal(await visible("#more"), true);
      assert.deepEqual((await commands("ChatUp")).at(-1), ["old"]);

      await mount({ width });
      await run("chat.ready()");
      await tap("#ime");
      await type("kept here");
      await emit("HydrateChannel", channel("old", "peer"));
      await emit("GoOnWith", "old");
      assert.equal(await read('document.querySelector("#blank-title").innerText'), "新聊天");
      assert.equal(await read("editor.value"), "kept here");
      assert.deepEqual((await commands("ChatUp")).at(-1), [""]);
    }
  });

  await t.test("typing before mount, Shift+Enter, a second send and a live caret", async () => {
    await mount({ before: "first" });
    assert.equal(await read("document.activeElement === editor && editor.value"), "first");
    await key("Enter", 13, 8);
    await type("line");
    await enter();
    await type("second");
    await enter();
    await type("half");
    await key("ArrowLeft", 37);
    assert.deepEqual(await read("sent"), []);
    await run("chat.ready()");
    const starts = await commands("StartChatLinkOnly");
    assert.equal(starts.length, 1);
    assert.equal(starts[0][0], "first\nline");
    await made("a", "late");
    assert.deepEqual(await commands("SendMessage"), []);
    await made("a", starts[0][1]);
    const contents = (await commands("SendMessage")).map(([id, , text]) => [id, text]);
    assert.deepEqual(contents, [["a", "first\nline"], ["a", "second"]]);
    assert.deepEqual(await read("[editor === document.activeElement, editor.value, editor.selectionStart, copied]"),
      [true, "half", 3, []]);
  });

  await t.test("no blind entries in restored chats or invitations created later", async () => {
    await mount();
    await frame(); // Let autofocus run before typing into the starting page.
    await type("private");
    await enter();
    await type("draft");
    await resume();
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
    await openHistory();
    await tap("#rooms button");
    assert.equal(await read("editor.value"), "");
    await newDraft();
    assert.equal(await read("editor.value"), "draft");
    assert(await visible("#chat-list"));
    assert(!await visible("#new-chat"));
    await tap("#invite");
    const [[task, request]] = await commands("StartChatLinkOnly");
    assert.equal(task, "");
    await made("new", request);
    assert.deepEqual(await commands("SendMessage"), []);
    assert(!await visible("#new-chat"));
    const messages = () => read("document.querySelector('#messages').innerText");
    assert.match(await messages(), /private/);
    assert(await visible("#messages .msg-actions button:last-child"));
    assert.equal(await read("editor.value"), "draft");
    await newDraft();
    assert.doesNotMatch(await messages(), /private/);
    assert.equal(await read("editor.value"), "");
    assert.deepEqual(await commands("SendMessage"), []);
    assert.equal((await commands("StartChatLinkOnly")).length, 1);
  });

  await t.test("New chat stays in history on both landscape phones and desktops", async () => {
    await mount({ width: 844 });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, mobile: true, deviceScaleFactor: 1 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await resume();
      await type("old draft");
      await newDraft(true);
      assert.equal(await read("editor.value"), "");
      await openHistory(true);
      await tap("#rooms button", null, 8, true);
      assert.equal(await read("editor.value"), "old draft");
      assert.deepEqual(await commands("SendMessage"), []);
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
    await frame();
    assert(!await visible("#new-chat"));
  });

  await t.test("even a blank invitation explains who can read the chat before joining", async () => {
    for (const [width, lang] of [[320, "zh"], [390, "zh-TW"], [1280, "en"], [320, "ja"], [390, "ko"]]) {
      await mount({ width, lang, joining: true });
      await emit("LinkOpened", { channel_id: "b", name: "", task: "", ai: "" });
      await run("chat.ready()");
      assert(await visible("#offer #join-note"));
      const note = await read("document.getElementById('join-note').innerText");
      assert.match(note, /AI/);
      if (lang === "zh") assert.match(note, /不用注册.*直接回复.*对方和聊天里的 AI 能读到你发的消息/);
      assert.equal((await speech("#dialog-body button.primary"))[1], note);
      assert(await read("document.querySelector('#dialog-body button.primary').getBoundingClientRect().bottom <= innerHeight"));
      assert.deepEqual(await commands("EnterByLink"), []);
      assert.deepEqual(await commands("BringMyAi"), []);
    }
  });

  await t.test("the preview belongs to the link even if its first send is discarded", async () => {
    await mount({ width: 390 });
    await run("chat.ready()");
    await type("<b>first</b>");
    await enter();
    const [[, request]] = await commands("StartChatLinkOnly");
    await emit("HydrateChannel", channel("old"));
    await emit("RoomTask", "old", "<b>first</b>");
    await emit("LinkReadyFor", request, "old", "link");
    const [[, id]] = await commands("SendMessage");
    await emit("MessageSendResult", id, "old", false, false, "failed");
    await tap(".msg-actions button");
    assert(!await visible(".msg-actions"));
    await tap("#more");
    assert(await visible("#dialog-body summary"));
    const expanded = () => read("document.querySelector('#dialog-body details').open");
    assert.equal(await expanded(), false);
    await tap("#dialog-body summary");
    assert.equal(await expanded(), true);
    const preview = () => read("document.querySelector('#dialog-body details p').innerText");
    assert.equal(await preview(), "<b>first</b>");
    await emit("HydrateLink", myAI);
    assert.equal(await expanded(), true);
    assert.equal(await preview(), "<b>first</b>");
    await emit("HydrateChannel", channel("old", "peer"));
    assert(!await visible("#dialog-body details"));
  });

  await t.test("an ended chat opens a separate draft without sending or copying", async () => {
    for (const width of [390, 1280]) {
      await mount({ width });
      await resume();
      await tap("#ime");
      await type("for this chat only");
      await emit("HydrateChannel", { ...channel("old", "peer"), can_send: false, over: { t: "Over" } });
      assert.equal(await read("document.querySelector('#notice button').innerText"), "新聊天");
      await tap("#notice button");
      assert(await visible("#home-invite"));
      assert.deepEqual(await read("[editor.value, copied]"), ["", []]);
      assert.deepEqual(await commands("StartChatLinkOnly"), []);
      assert.deepEqual(await commands("SendMessage"), []);
    }
  });

  await t.test("a fresh invitation accepts a click where the last one closed", async () => {
    await mount();
    await run(`
      const open = () => {
        chat.opening();
        chat.receive({ t: "LinkOpened", a: [{ channel_id: "b", name: "Maya", task: "Friday?", ai: "" }] });
        return document.querySelector("#dialog-body button.primary");
      };
      chat.ready();
      const first = open();
      const box = first.getBoundingClientRect();
      const click = () => new MouseEvent("click", {
        bubbles: true, clientX: box.x + 24, clientY: box.y + 20, detail: 1,
      });
      // Reopen in the same turn, before the queued close event can run.
      pressAndClick(first, click());
      document.querySelector("#notice button").click();
      pressAndClick(open(), click());
    `);
    assert.deepEqual(await commands("EnterByLink"), [[1], [2]]);
    assert(!await visible("#chat-dialog"));
  });

  await t.test("replacing an open invitation still blocks the second click", async () => {
    await mount();
    await run(`
      chat.ready();
      const invite = id => {
        chat.opening();
        chat.receive({ t: "LinkOpened", a: [{ channel_id: id, name: "Maya", task: "Friday?", ai: "" }] });
      };
      const click = selector => pressAndClick(document.querySelector(selector), new MouseEvent("click", {
        bubbles: true, clientX: 640, clientY: 770, detail: 1,
      }));
      invite("a");
      click("#offer summary");
      invite("b");
      click("#dialog-body button.primary");
    `);
    assert.deepEqual(await commands("EnterByLink"), []);
    assert(await visible("#chat-dialog.join[open]"));
  });

  await t.test("a touch before the chat script loads cannot answer a new invitation", async () => {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await open(568, "/index.html");
      await cdp("Emulation.setDeviceMetricsOverride", { width: 568, height: 320, mobile: true, deviceScaleFactor: 1 });
      await tap("#ime", () => run(`(async () => {
        const { mountChat } = await import("/chat.mjs");
        window.sent = [];
        const chat = mountChat({
          root: document.getElementById("app"), composer: document.getElementById("ime"),
          lang: "zh", copy: async () => true, send: cmd => sent.push(cmd),
        });
        chat.ready();
        chat.opening();
        chat.receive({ t: "LinkOpened", a: [{ channel_id: "b", name: "Maya", task: "Friday?", ai: "" }] });
      })()`), null, true);
      assert.deepEqual(await commands("EnterByLink"), []);
      assert(await visible("#chat-dialog.join[open]"));
      await tap("#dialog-body button.primary", null, null, true);
      assert.deepEqual(await commands("EnterByLink"), [[1]]);
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });

  await t.test("a touch in the editor cannot join an invitation arriving under the finger", async () => {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await mount({ width: 568 });
      await cdp("Emulation.setDeviceMetricsOverride", { width: 568, height: 320, mobile: true, deviceScaleFactor: 1 });
      await run("chat.ready()");
      await tap("#ime", () => run(`
        chat.opening();
        chat.receive({ t: "LinkOpened", a: [{ channel_id: "b", name: "Maya", task: "Friday?", ai: "" }] });
      `), null, true);
      assert.deepEqual(await commands("EnterByLink"), []);
      assert(await visible("#chat-dialog.join[open]"));
      await tap("#dialog-body button.primary", null, null, true);
      assert.deepEqual(await commands("EnterByLink"), [[1]]);
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });

  await t.test("a touch outside the dialog cannot dismiss an incoming invitation", async () => {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await mount({ width: 390 });
      await run("chat.ready()");
      await tap("#invite", () => run("chat.opening()"), null, true);
      assert(await visible("#chat-dialog[open]"));
      assert.deepEqual(await commands("StartChatLinkOnly"), []);
      await tap("#dialog-close", null, null, true);
      assert(!await visible("#chat-dialog"));
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });

  await t.test("a cancelled touch with zero click count cannot join, but non-pointer activation can", async () => {
    await mount({ joining: true });
    await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "Friday?", ai: "" });
    await run(`
      chat.ready();
      const join = document.querySelector("#dialog-body button.primary");
      for (const type of ["pointerdown", "pointercancel", "click"]) {
        join.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerType: "touch" }));
      }
    `);
    assert.deepEqual(await commands("EnterByLink"), []);
    assert(await visible("#chat-dialog.join[open]"));
    await run('document.querySelector("#dialog-body button.primary").click()');
    assert.deepEqual(await commands("EnterByLink"), [[1]]);
  });

  await t.test("a press held across closing and reopening cannot join a chat", async () => {
    await mount();
    await run(`
      chat.ready();
      document.querySelector("#app-me").click();
      const close = document.querySelector("#dialog-close");
      close.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
      close.click();
      chat.opening();
      chat.receive({ t: "LinkOpened", a: [{ channel_id: "b", name: "Maya", task: "", ai: "" }] });
      document.querySelector("#dialog-body button.primary").dispatchEvent(
        new MouseEvent("click", { bubbles: true, detail: 1 }));
    `);
    assert.deepEqual(await commands("EnterByLink"), []);
    await tap("#dialog-body button.primary");
    assert.deepEqual(await commands("EnterByLink"), [[1]]);
  });

  await t.test("a second tap after collapsing the invitation cannot join the chat", async () => {
    await mount({ width: 390, joining: true });
    await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "周五一起看样品吗？".repeat(8), ai: "" });
    await run("chat.ready()");
    // Join can move under the finger when the text shrinks. The new
    // target can restart the click count even on the same spot.
    await run(`
      const join = document.querySelector("#dialog-body button.primary");
      const box = join.getBoundingClientRect();
      const p = { bubbles: true, clientX: box.x + 24, clientY: box.y + 20, detail: 1 };
      const offer = document.querySelector("#offer details");
      offer.open = true;
      pressAndClick(offer.querySelector("summary"), new MouseEvent("click", p));
      pressAndClick(join, new MouseEvent("click", p));
    `);
    assert.deepEqual(await commands("EnterByLink"), []);
    assert(await visible("#chat-dialog.join[open]"));
    assert(!await read("document.querySelector('#offer details').open"));
    await run("document.querySelector('#dialog-body button.primary').focus()");
    await enter();
    assert.deepEqual(await commands("EnterByLink"), [[1]]);
  });

  await t.test("an invitation never takes the first editor's text", async () => {
    await mount({ width: 390, joining: true });
    await frame(); // Let autofocus run before typing into the starting page.
    await type("mine");
    await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "<b>work</b>", ai: "Codex" });
    await run("chat.ready()");
    assert.equal(await read("document.querySelector('#offer summary').innerText"), "<b>work</b>");
    await tap("#dialog-body button.primary");
    await emit("HydrateChannel", channel("b", "peer"));
    assert.deepEqual(await commands("EnterByLink"), [[1]]);
    await emit("LinkPreview", 1, { t: "SelectChannel", a: ["b"] });
    assert.deepEqual(await commands("SendMessage"), []);
    assert.equal(await read("editor.value"), "");
    await newDraft(true);
    assert.equal(await read("editor.value"), "mine");
  });

  // Chrome can count taps near the same spot across navigations as a double
  // tap. Give each phone a fresh tab so each press really is the first.
  for (const [width, lang] of [[390, "en"], [375, "en"], [320, "ja"]]) {
    await t.test(`the invitation makes room for Join when text is enlarged (${lang} ${width}px)`, async phone => {
      const { mount, run, emit, read, tap, commands } = await chat(phone);
      await mount({ width, lang, joining: true });
      await run('document.documentElement.style.fontSize = "32px"');
      await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "Shall we look at the new samples on Friday afternoon?", ai: "Codex" });
      await run("chat.ready()");
      const [top, close, bottom, height] = await read(`(() => {
        const bounds = id => document.getElementById(id).getBoundingClientRect();
        return [bounds("dialog-title").top, bounds("dialog-close").bottom,
          document.activeElement.getBoundingClientRect().bottom, innerHeight];
      })()`);
      assert(top >= close, "the heading clears the close button");
      assert(bottom <= height, `${lang} ${width}px: Join reaches ${bottom} in a ${height}px viewport`);
      await tap("#chat-dialog.join button.primary", null, 8, true);
      assert.deepEqual(await commands("EnterByLink"), [[1]]);
      assert(await read("document.activeElement === editor"));
    });
  }

  await t.test("the invitation reads as shown and Enter joins just once", async () => {
    for (const [width, lang, name, title, action, owner] of [
      [320, "zh", "Lin", "Lin 邀请你加入聊天", "加入聊天", "Lin 的 AI"],
      [390, "zh", "林悦", "林悦邀请你加入聊天", "加入聊天", "林悦的 AI"],
      [1280, "zh-TW", "Lin2", "Lin2 邀請你加入聊天", "加入聊天", "Lin2 的 AI"],
      [1280, "en", "Lin", "Lin invited you to chat", "Join"],
      [390, "ja", "", "チャットへの招待です", "参加する"],
      [390, "ko", "Lin", "Lin님이 대화에 초대했어요", "대화 참여"],
    ]) {
      await mount({ width, lang, joining: true });
      await emit("LinkOpened", { channel_id: "b", name, task: "Friday?", ai: "Codex" });
      await run("chat.ready()");
      assert.equal(await read("document.getElementById('dialog-title').innerText"), title);
      if (owner) assert.equal(await read("document.querySelector('#offer small').textContent"), owner);
      assert.equal((await speech("#chat-dialog", "dialog"))[0], title);
      assert.equal((await speech("#dialog-title", "heading"))[0], title);
      assert.equal(await read("document.activeElement.innerText"), action);
      assert.equal((await speech("#dialog-body button.primary"))[0], action);
      const [gap, inset] = await read(`(() => {
        const note = document.getElementById("join-note").getBoundingClientRect();
        const button = document.activeElement.getBoundingClientRect();
        return [button.top - note.bottom, button.left - note.left];
      })()`);
      assert(gap >= 12 && gap <= 32, "the action stays next to the invitation");
      assert(Math.abs(inset) < 1, "the invitation and its action share a column");
      await enter();
      await enter();
      assert.deepEqual(await commands("EnterByLink"), [[1]]);
      assert.deepEqual(await commands("SendMessage"), []);
    }
  });

  const joinStatus = () => read('document.querySelector("#notice [role=status]")?.innerText');
  await t.test("only the answer to this try to join counts, and a failed one can be tried again", async () => {
    await mount({ width: 390, joining: true });
    await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "", ai: "" });
    await run("chat.ready()");
    const answer = (request, t, ...a) => emit("LinkPreview", request, { t, a });
    const retry = "#notice .primary";
    await enter();
    const [[first]] = await commands("EnterByLink");
    assert.equal(await joinStatus(), "正在进去…");
    assert(!await visible(retry));
    await answer(first, "StatusNotice", "offline");
    assert.equal(await joinStatus(), "offline");
    assert(await visible(retry));
    await tap(retry);
    const [, [second]] = await commands("EnterByLink");
    assert(second > first);
    assert.equal(await joinStatus(), "正在进去…");
    assert(!await visible(retry));
    assert(await read("editor === document.activeElement"));
    // The first try has had its answer.
    await answer(first, "LinkOpenFailed", { t: "Expired", text: "expired" });
    assert.equal(await joinStatus(), "正在进去…");
    await emit("HydrateChannel", channel("b", "peer"));
    await answer(second, "SelectChannel", "b");
    assert.equal(await read('document.querySelector("#chat-dialog").open'), false);
    assert.deepEqual((await commands("ChatUp")).at(-1), ["b"]);
  });

  await t.test("a notice about something else is no answer to a try to join", async () => {
    for (const refused of [false, true]) {
      await mount({ width: 390, joining: true });
      await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "", ai: "" });
      await run("chat.ready()");
      await enter();
      const [[request]] = await commands("EnterByLink");
      if (refused) {
        await emit("LinkPreview", request, { t: "LinkOpenFailed", a: [{ t: "Used", text: "used" }] });
      }
      await emit("StatusNotice", "not saved");
      assert.equal(await read('document.querySelector("#chat-note").innerText'), "not saved");
      assert.equal(await joinStatus(), refused ? "used" : "正在进去…");
      assert(!await visible("#notice .primary"));
      await enter();
      assert.deepEqual(await commands("EnterByLink"), [[request]]);
      if (refused) continue;
      await emit("HydrateChannel", channel("b", "peer"));
      await emit("LinkPreview", request, { t: "SelectChannel", a: ["b"] });
      assert.deepEqual((await commands("ChatUp")).at(-1), ["b"]);
    }
  });

  await t.test("a link that lets nobody in says so instead of offering another try", async () => {
    await mount({ width: 390, joining: true });
    await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "", ai: "" });
    await run("chat.ready()");
    await enter();
    const [[request]] = await commands("EnterByLink");
    await emit("LinkPreview", request, { t: "LinkOpenFailed", a: [{ t: "Used", text: "used" }] });
    assert.equal(await joinStatus(), "used");
    assert(!await visible("#notice .primary"));
    assert(!await visible("#offer"));
  });

  await t.test("candidate confirmation and a lock leave the composer alone", async () => {
    await mount();
    // Chrome can receive the IME command before it autofocuses the textarea.
    await frame();
    assert.equal(await read("document.activeElement === editor"), true);
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    assert.equal(await read("editor.value"), "ni");
    await enter();
    await type("你");
    await type("好");
    await run("chat.fail(); chat.ready()");
    assert.equal(await read("editor.value"), "你好");
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
    await run("chat.lock(); chat.ready()");
    await enter();
    assert.deepEqual(await read("[editor.value, sent, copied]"), ["你好", [], []]);
  });

  await t.test("copy AI instructions, never the waiting message", async () => {
    await mount();
    await localAI();
    await run("chat.ready()");
    const [[, request, card]] = await commands("StartChatLinkOnly");
    await made("a", request);
    await known("a");
    await localAI();
    assert.deepEqual(await commands("WordsFor"), [[card], ["a"]]);
    assert.deepEqual(await read("copied"), ["instructions", "instructions"]);
    assert.deepEqual(await speech("#home-ai"), ["拉入 AI", undefined]);
    assert(await visible("#home-ai") && await visible("#home-invite"));
    assert(await visible("#more"));
    assert(!await visible("#new-chat"));
  });

  await t.test("instructions nobody pressed for in this chat stay off the clipboard", async () => {
    await mount();
    await emit("HydrateChannel", channel("old"));
    await emit("GoOnWith", "old");
    await run("gives = () => {}; chat.ready()");
    await tap("#rooms button");
    await localAI();
    await newDraft();
    assert(!await visible("#new-chat"));
    await emit("Gives", "old", "WordsOf", "L", "late", "20000");
    assert.deepEqual(await read("copied"), []);
    assert.deepEqual(await commands("GaveOut"), []);
  });

  await t.test("mobile back dismisses the dialog, then returns to the list", async () => {
    await mount({ width: 390 });
    await resume();
    await tap("#ime");
    await type("draft");
    await tap("#more");
    assert(!await read("document.getElementById('dialog-body').innerText.includes('查看双方发言')"));
    await back();
    assert(!await visible("#chat-dialog"));
    assert(!await visible("#chat-list"));
    await back();
    assert(await visible("#chat-list"));
    assert.equal(await read("document.getElementById('list-title').innerText"), "聊天记录");
    assert.deepEqual((await commands("ChatUp")).slice(-2), [["old"], [""]]);
    await tap("#rooms button");
    assert.equal(await read("editor.value"), "draft");
    assert.deepEqual(await read("history.state"), { mlChat: 1 });
  });

  for (const width of [320, 390, 568, 1280]) {
    await t.test("the invitation stays under a press across room creation at " + width, async () => {
      await mount({ width });
      if (width === 568) {
        await cdp("Emulation.setDeviceMetricsOverride", { width, height: 320, mobile: true, deviceScaleFactor: 1 });
      }
      await run("chat.ready()");
      await read(`window.invitation = document.getElementById("invite");
        window.caption = invitation.querySelector("span").firstChild; true`);
      const rect = () => read(`(() => {
        const button = document.getElementById("invite");
        const { x, y, width, height } = button.getBoundingClientRect();
        return [x, y, width, height, invitation === button, caption === button.querySelector("span").firstChild];
      })()`);
      assert.equal(await read("editor.placeholder"), "发消息…");
      assert.equal(await read("caption.data"), "复制链接");
      assert.deepEqual(await speech("#invite"), ["复制链接", undefined]);
      assert.deepEqual(await speech("#copy-ai"), ["拉入 AI", undefined]);
      await type("one");
      await enter();
      await frame();
      assert.equal(await read("editor.placeholder"), "发消息…");
      assert.deepEqual(await speech("#invite"), ["复制链接", undefined]);
      assert.deepEqual(await speech("#copy-ai"), ["拉入 AI", undefined]);
      const initial = await rect();
      const [[, request]] = await commands("StartChatLinkOnly");
      await tap("#invite", async () => {
        await deliverFirst(request, "one", String(Date.now()));
        assert.deepEqual(await rect(), initial);
        assert(!await visible("#split"));
      }, 8, width === 390);
      assert.deepEqual(await commands("LinkFor"), [["old"]]);
      assert.deepEqual(await read("copied"), ["link"]);
      assert.deepEqual(await speech("#invite"), ["已复制", "已复制，发给对方"]);
      assert.deepEqual((await rect()).slice(0, 5), [initial[0] + (width >= 768 ? 140 : 0), ...initial.slice(1, 5)]);
      const more = await read('document.querySelector("#more").getBoundingClientRect().x');
      await localAI("#copy-ai", width === 390);
      await known("old");
      assert.deepEqual(await speech("#copy-ai"), ["拉入 AI", undefined]);
      await localAI("#copy-ai", width === 390);
      assert.deepEqual(await read("copied"), ["link", "instructions", "instructions"]);
      await run('link = "new link"');
      await tap("#invite", null, 8, width === 390);
      assert.deepEqual(await commands("LinkFor"), [["old"], ["old"]]);
      assert.deepEqual(await read("copied"), ["link", "instructions", "instructions", "new link"]);
      assert.equal(await read('document.querySelector("#more").getBoundingClientRect().x'), more);
      assert.deepEqual((await rect()).slice(0, 5), [initial[0] + (width >= 768 ? 140 : 0), ...initial.slice(1, 5)]);
    });
  }

  await t.test("a desktop press on the AI action survives room creation and still asks which AI", async () => {
    await mount();
    await run("chat.ready()");
    await type("one");
    await enter();
    await type("draft");
    const [[, request]] = await commands("StartChatLinkOnly");
    await tap("#copy-ai", async () => {
      await deliverFirst(request, "one", String(Date.now()));
      assert.deepEqual(await commands("WordsFor"), []);
    });
    const local = ".picker #dialog-body > button:nth-child(2)";
    await waitFor(read, local);
    assert.deepEqual(await commands("WordsFor"), []);
    await tap(local);
    assert.deepEqual(await commands("WordsFor"), [["old"]]);
    assert.deepEqual(await read("[copied, activeCopy, document.activeElement === editor, editor.value]"),
      [["instructions"], true, true, "draft"]);
  });

  await t.test("a click released before the new room arrives copies just once", async () => {
    await mount();
    await run("chat.ready()");
    await type("hello");
    await enter();
    await tap("#invite");
    const [[, request, card]] = await commands("StartChatLinkOnly");
    await made("b", request);
    assert.deepEqual(await commands("LinkFor"), [[card]]);
    assert.deepEqual(await read("copied"), ["link"]);
  });
});

test("writing while joining", { timeout: 60000 }, async t => {
  const { newDraft, openHistory, mount, resume, run, read, emit, type, enter, key, tap, back, cdp, frame, network, commands, visible } = await chat(t);
  const reply = (request, t, ...a) => emit("LinkPreview", request, { t, a });
  const attempt = async () => (await commands("EnterByLink")).at(-1)[0];
  const open = async (id = "new") => {
    await run("chat.opening()");
    await emit("LinkOpened", { channel_id: id, name: "Lin", task: "Friday?", ai: "" });
  };
  const editor = () => read("[editor === document.querySelector('#ime'), editor === document.activeElement, editor.value, editor.selectionStart]");
  const messages = async () => (await commands("SendMessage")).map(([id, , text]) => [id, text]);

  await t.test("closing an invitation returns typing to the same selection in the draft", async () => {
    for (const width of [390, 1280]) {
      await mount({ width });
      await resume();
      await tap("#ime");
      await type("On Friday afternoon");
      await run('editor.setSelectionRange(3, 9, "backward")');
      for (const preview of [false, true]) {
        if (preview) await open();
        else await run("chat.opening()");
        await tap("#dialog-close", null, undefined, width === 390);
        assert.deepEqual(await read(`[document.activeElement === editor, editor.selectionStart,
          editor.selectionEnd, editor.selectionDirection]`),
          [true, 3, 9, "backward"]);
      }
      await type("Monday");
      assert.equal(await read("editor.value"), "On Monday afternoon");
      assert.deepEqual(await commands("EnterByLink"), []);
    }
  });

  await t.test("Join brings the editor above the keyboard before I type", async () => {
    await mount({ width: 390, safari: true, joining: true });
    // Opening /join keeps the editor hidden while the preview is read.
    await run("editor.blur(); chat.ready()");
    await open();
    // A software keyboard can shrink the visible area while the page
    // keeps its original height. Focusing the editor must allow scrolling.
    await run('document.querySelector("#app").style.height = "695px"');
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 365, mobile: true, deviceScaleFactor: 1 });
    await frame();
    const bottom = () => read("editor.getBoundingClientRect().bottom");
    assert(await bottom() > 365);
    await tap("#dialog-body button.primary", null, 8, true);
    await frame();
    assert.deepEqual(await editor(), [true, true, "", 0]);
    const end = await bottom();
    assert(end <= 365, `editor ends at ${end} with 365px visible`);
    assert.equal((await commands("EnterByLink")).length, 1);
  });

  await t.test("one tap focuses the editor and only confirmed sends cross into the selected room", async () => {
    await mount({ width: 390 });
    await run("chat.ready()");
    await open();
    await emit("SelectChannel", "new");
    assert.deepEqual(await commands("EnterByLink"), []);
    await tap("#dialog-body button.primary", null, 8, true);
    const first = await attempt();
    assert(Number.isSafeInteger(first) && first > 0);
    assert.deepEqual(await editor(), [true, true, "", 0]);
    assert.equal(await read("document.querySelector('#chat-title').innerText"), "Lin");
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    await enter();
    await type("你");
    await key("Enter", 13, 8);
    await type("好");
    await enter();
    await enter();
    await type("second");
    await tap("#send");
    await type("draft");
    await key("ArrowLeft", 37);
    assert.deepEqual(await read(`[...document.querySelectorAll(".msg-sending")].map(n => n.innerText)`),
      ["发送中", "发送中"]);
    await emit("StatusNotice", "Other room changed");
    await emit("LinkOpenFailed", { t: "Expired", text: "Expired" });
    await emit("HydrateChannel", channel("other", "peer"));
    await emit("UnsentMessages", []);
    await emit("SelectChannel", "new");
    await reply(first + 1, "StatusNotice", "Stale");
    await reply(first, "SelectChannel", "new");
    await reply(first, "StatusNotice", "Duplicate");
    assert.deepEqual(await read("sent.map(c => c.t)"), ["EnterByLink"]);
    assert(!await visible("#invite"));
    assert(!await visible("#copy-ai"));
    await emit("HydrateChannel", channel("new", "peer"));
    await reply(first, "SelectChannel", "new");
    assert.deepEqual(await messages(), [["new", "你\n好"], ["new", "second"]]);
    assert.equal(new Set((await commands("SendMessage")).map(a => a[1])).size, 2);
    assert.deepEqual(await editor(), [true, true, "draft", 4]);
    assert.equal(await read("document.querySelector('#chat-title').innerText"), "Maya");
  });

  await t.test("neither reconnection nor retry can submit the restored lines", async () => {
    await mount();
    await resume();
    await type("old draft");
    await open();
    await enter();
    await type("  first\nline ");
    await enter();
    await type("second");
    await enter();
    await type("tail");
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    const first = await attempt();
    try {
      await network(true);
      await emit("WsConnectionState", false);
      assert.equal(await read("navigator.onLine"), false);
      await reply(first, "StatusNotice", "Offline");
      await type("你");
    } finally {
      await network(false);
    }
    await emit("WsConnectionState", true);
    assert.deepEqual(await commands("EnterByLink"), [[first]]);
    assert.deepEqual(await messages(), []);
    const restored = "  first\nline \nsecond\ntail你";
    assert.equal(await read("editor.value"), restored);
    assert.match(await read("document.querySelector('#notice').innerText"), /Offline/);
    await emit("HydrateChannel", channel("new", "peer"));
    await enter();
    await tap("#notice .primary");
    const retry = await attempt();
    assert(retry > first);
    await reply(first, "SelectChannel", "new");
    await emit("SelectChannel", "new");
    assert(await visible("#notice button"));
    await reply(retry, "SelectChannel", "new");
    assert.deepEqual(await commands("EnterByLink"), [[first], [retry]]);
    assert.deepEqual(await messages(), []);
    assert.deepEqual(await editor(), [true, true, restored, restored.length]);
    await enter();
    assert.deepEqual(await messages(), [["new", restored.trim()]]);
    await openHistory();
    await tap("#rooms .room-row:not([aria-current])");
    assert.equal(await read("editor.value"), "old draft");
  });

  await t.test("mobile back restores the original draft and a late selection cannot claim the next attempt", async () => {
    await mount({ width: 390 });
    await resume();
    await tap("#ime");
    await type("private");
    await key("ArrowLeft", 37);
    await open();
    await enter();
    await type("cancelled");
    await enter();
    const first = await attempt();
    await back();
    assert.deepEqual(await read("[editor.value,editor.selectionStart]"), ["private", 6]);
    await open("next");
    await enter();
    await type("different");
    await enter();
    await emit("HydrateChannel", channel("new", "peer"));
    await reply(first, "SelectChannel", "new");
    await emit("HydrateChannel", { ...channel("next", "peer"), can_send: false });
    const next = await attempt();
    await reply(next, "SelectChannel", "next");
    await emit("HydrateChannel", channel("next", "peer"));
    assert.equal(await read("editor.value"), "different");
    await tap("#notice button");
    await reply(next, "SelectChannel", "next");
    assert.equal(await read("editor.value"), "private");
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
    assert.deepEqual(await messages(), []);
  });

  await t.test("expired links keep the text and an already joined link just selects its room", async () => {
    await mount({ width: 320, lang: "en" });
    await resume();
    await open();
    await enter();
    await type("unsent");
    await enter();
    const first = await attempt();
    const text = "This link has expired\nAsk them to send you a new link.";
    await reply(first, "LinkOpenFailed", { t: "Expired", a: [], text });
    assert.equal(await read("document.querySelector('#notice [role=status]').innerText"), text);
    assert(!await visible("#notice .primary"));
    assert.equal(await read("editor.value"), "unsent");
    await tap("#notice button");
    await run("chat.opening()");
    await emit("SelectChannel", "old");
    assert(!await visible("#chat-dialog"));
    assert.deepEqual(await commands("EnterByLink"), [[first]]);
    assert.deepEqual(await messages(), []);
  });

  await t.test("a touch from the list focuses the editor through keyboard resize and Back cancels the send", async () => {
    await mount({ width: 390 });
    await resume();
    await tap("#ime");
    await type("private");
    await tap("#history");
    await open();
    await tap("#dialog-body button.primary", null, 8, true);
    assert(await read("navigator.userActivation.isActive"));
    assert.deepEqual(await editor(), [true, true, "", 0]);
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 375, mobile: true, deviceScaleFactor: 1 });
    await frame();
    assert(await read("document.activeElement === editor && editor.getBoundingClientRect().bottom <= innerHeight"));
    await type("测试");
    await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", commands: ["InsertParagraph"] });
    await frame();
    assert.equal(await read("getComputedStyle(document.querySelector('.msg-sending')).visibility"), "visible");
    const first = await attempt();
    await back();
    assert(await visible("#chat-list"));
    assert.equal(await read("editor.value"), "private");
    await open();
    await enter();
    assert.deepEqual(await editor(), [true, true, "测试", 2]);
    await emit("HydrateChannel", channel("new", "peer"));
    await reply(first, "SelectChannel", "new");
    await reply(await attempt(), "SelectChannel", "old");
    assert(await visible("#notice .primary"));
    assert.equal(await read("editor.value"), "测试");
    assert.deepEqual(await messages(), []);
  });

  await t.test("pasting another invitation keeps both drafts private and starts a new request", async () => {
    const edit = cmd => cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", commands: [cmd] });
    await mount();
    await resume();
    const link = "https://monoid.link/join#next";
    await type(link);
    await edit("SelectAll");
    await edit("Cut");
    await type("private");
    await open();
    await enter();
    const first = await attempt();
    await type("queued");
    await enter();
    await type("tail");
    await edit("Paste");
    const [[preview, text]] = await commands("PreviewLink");
    assert.equal(text, link);
    await reply(preview, "LinkOpened", { channel_id: "next", name: "Lin", task: "", ai: "" });
    await enter();
    const next = await attempt();
    assert(first < preview && preview < next);
    assert.equal(await read("editor.value"), "");
    await type("second");
    await enter();
    await emit("HydrateChannel", channel("next", "peer"));
    await reply(preview, "SelectChannel", "next");
    await reply(first, "SelectChannel", "next");
    await emit("SelectChannel", "next");
    assert.deepEqual(await messages(), []);
    await reply(next, "SelectChannel", "next");
    assert.deepEqual(await messages(), [["next", "second"]]);
    await open();
    await enter();
    assert.equal(await read("editor.value"), "queued\ntail");
    await tap("#notice button");
    await openHistory();
    await tap("#rooms .room-row:not([aria-current])");
    assert.equal(await read("editor.value"), "private");
  });

  await t.test("an existing destination draft survives a new one and a room switch", async () => {
    await mount();
    await resume();
    await type("saved");
    await newDraft();
    await open("old");
    await enter();
    await type("new draft");
    await reply(await attempt(), "SelectChannel", "old");
    await newDraft();
    await openHistory();
    await tap("#rooms button");
    assert.equal(await read("editor.value"), "new draft");
    await enter();
    assert.deepEqual(await messages(), [["old", "new draft"]]);
    assert.equal(await read("editor.value"), "saved");
  });
});

test("native chat: AI activity and permissions", { timeout: 60000 }, async t => {
  const { read, frame, tap, type, cdp, enter, key, back, network, commands, visible, run,
    event, emit, say, mount, resume, speech, firstMessage, localAI } = await chat(t);

  const light = () => visible("#peer-avatar.present");
  async function members(active = false) {
    await tap("#more");
    const selector = ".member" + (active ? ":has(.online:not([hidden]))" : "") + " bdi";
    const names = await read('Array.from(document.querySelectorAll("' + selector + '"), a => a.textContent)');
    await key("Escape", 27);
    await frame();
    assert(!await visible("#chat-dialog"));
    return names;
  }
  const activeNames = () => members(true);
  const status = async () => (await members()).join(" ");

  await t.test("the person's name stays centered when the first AI arrives and leaves", async () => {
    const center = () => read(`(() => {
      const r = document.querySelector("#chat-title").getBoundingClientRect();
      const b = document.querySelector("#chat-bar").getBoundingClientRect();
      return r.left + r.width / 2 - (b.left + b.width / 2);
    })()`);
    for (const width of [320, 390, 1280]) {
      await mount({ width });
      await resume();
      await emit("ChatHere", "old", ["peer"], []);
      const before = await center();
      assert(await light());
      await emit("HydrateLink", myAI);
      const during = await center();
      assert(await light());
      await emit("LinkDisconnected", "old", "L");
      const after = await center();
      assert(await light());
      assert([before, during, after].every(offset => Math.abs(offset) < 1),
        `at ${width} the name moved from ${before} to ${during} to ${after}`);
    }
  });

  await t.test("show the AI joining, not a claim about what the model is doing", async () => {
    for (const width of [390, 1280]) {
      await firstMessage(width, "zh");
      assert(await visible("#step-link"));
      const top = () => read("document.querySelector('.msg-center .msg-words').getBoundingClientRect().top");
      const first = await top();
      await localAI();
      await emit("HydrateLink", { ...myAI, state: "WaitingRedeem" });
      assert.match(await read("document.querySelector('#ai-status').innerText"), /等你的 AI 进来/);
      assert(await visible("#step-link"));
      await emit("HydrateLink", { ...myAI, state: "PendingAdmit" });
      assert(await read('document.querySelector("#copy-ai").disabled'));
      assert.equal(await status(), "");
      await emit("LinkAdmitted", "old", "L");
      assert(!await visible("#notice"));
      assert.equal(await read("editor.placeholder"), "发消息…");
      assert.equal(await top(), first, "the AI's arrival keeps the first message still");
      assert.equal((await status()).trim(), "我的 AI");
      assert.match(await read("document.getElementById('chat-note').innerText"), /我的 AI 已加入/);
      assert.deepEqual(await activeNames(), []);
      await emit("ChatHere", "old", [], [["L", "Listens"]]);
      assert.equal(await status(), "我的 AI");
      assert.deepEqual(await activeNames(), ["我的 AI"]);
      await tap("#more");
      assert.equal((await speech(".member"))[0], "最近有活动 我的 AI Claude");
      await tap("#dialog-close");
      await tap("#ime");
      await type("next");
      await enter();
      assert(!await visible(".msg-working"), "sending isn't proof that an AI has picked it up");
      await emit("ChatHere", "old", [], [["L", "Works"]]);
      await frame();
      assert.equal(await status(), "我的 AI");
      assert.deepEqual(await activeNames(), ["我的 AI"]);
      assert(await visible(".msg-working[aria-hidden=true]"));
      assert.equal(await read("document.querySelector('.msg-working').innerText"), "我的 AI");
      // A stopped process can still have this state after a later message.
      // Neither message can be marked read or answered based on it.
      await type("one more");
      await enter();
      await emit("ChatHere", "old", [], [["L", "Works"]]);
      assert.doesNotMatch(await read("document.querySelector('#app').innerText"), /在听|在想|已收到|已读|正在输入|Claude|Codex/);
      assert.equal(await read("document.querySelectorAll('.msg-working').length"), 1);
      await emit("ChatHere", "old", [], [["L", "Listens"]]);
      await frame();
      assert(!await visible(".msg-working"));
      assert.deepEqual(await activeNames(), ["我的 AI"]);
      await emit("ChatHere", "old", [], [["L", "Away"]]);
      assert.deepEqual(await activeNames(), []);
      assert.equal(await status(), "我的 AI");
      assert(!await visible("#chat-note"), "the arrival does not outlive the connection");
      assert(await visible("#notice button"));
      await emit("LinkDisconnected", "old", "L");
      assert.equal(await status(), "");
      assert(await visible("#copy-ai"));
    }
  });

  await t.test("the peer stays centered, online even before speaking and after withdrawing a remark", async () => {
    await mount();
    await resume();
    await emit("HydrateLink", myAI);
    const heading = () => speech("#chat-title", "heading");
    const position = () => read('document.getElementById("chat-title").getBoundingClientRect().x');
    await emit("ChatHere", "old", ["peer"], [["L", "Listens"]]);
    assert.deepEqual(await heading(), ["Maya", "在线"]);
    const x = await position();
    await emit("ChatHere", "old", [], [["L", "Listens"]]);
    assert(!await light());
    assert.deepEqual(await heading(), ["Maya", undefined]);
    await say("1", 0);
    await emit("ChatHere", "old", ["peer"], [["L", "Listens"]]);
    assert(await visible(".msg-human .peer-face"));
    assert.equal(await position(), x);
    await emit("LinkDisconnected", "old", "L");
    assert.deepEqual(await heading(), ["Maya", "在线"]);
    await event({ t: "HydrateMessage", previous: 0, position: 0, a: [{
      channel_id: "old", seq: "1", row: "0", note: { t: "Said" }, visible: false, shown_body: "",
      author: "Maya", mine: false, agent: false, sent_at_ms: "500",
    }] });
    assert(!await visible(".msg-human, .msg-icon"));
    assert(await light());
    assert.equal(await position(), x);
  });

  await t.test("an offline browser hides presence before the socket reports a loss", async () => {
    await mount({ width: 390 });
    await resume();
    await emit("HydrateLink", myAI);
    await emit("HydrateLink", theirAI);
    await emit("ChatHere", "old", ["peer"], [["R", "Listens"]]);
    await emit("ChatHere", "old", ["peer"], [["R", "Works"], ["L", "Away"]]);
    await type("draft");
    assert.deepEqual(await activeNames(), ["Maya 的 AI"]);
    assert(await visible(".msg-working"));
    assert(await visible("#notice button"));
    const peerStatus = () => speech("#chat-title", "heading");
    assert.deepEqual(await peerStatus(), ["Maya", "在线"]);
    assert(await light());
    try {
      await network(true);
      await frame();
      assert.equal(await read("navigator.onLine"), false);
      assert.deepEqual(await activeNames(), []);
      assert.match(await status(), /Maya 的 AI[\s\S]*我的 AI/);
      assert(!await visible(".msg-working"));
      assert(!await visible("#notice button"));
      assert.deepEqual(await peerStatus(), ["Maya", undefined]);
      await emit("WsConnectionState", false);
    } finally {
      await network(false);
    }
    await frame();
    assert.deepEqual(await activeNames(), []);
    await emit("ChatHere", "old", [], [["L", "Listens"]]);
    await emit("WsConnectionState", true);
    assert.deepEqual(await activeNames(), ["我的 AI"]);
    assert(!await visible(".msg-working"));
    assert.equal(await read("editor.value"), "draft");
  });

  await t.test("the two AIs report separately even when presence precedes the roster", async () => {
    for (const width of [320, 1280]) {
      await mount({ width });
      await resume();
      await emit("ChatHere", "old", ["peer"], [["R", "Works"], ["L", "Listens"]]);
      assert.equal(await status(), "");
      await emit("HydrateLink", theirAI);
      await emit("HydrateLink", myAI);
      assert.deepEqual(await activeNames(), ["Maya 的 AI", "我的 AI"]);
      assert(!await visible(".msg-working"), "a snapshot is not a new transition");
      if (width === 320) {
        assert.doesNotMatch(await status(), /Claude|Codex/);
        const [back, title, more] = await read(`["#history", "#chat-title", "#more"].map(s => {
          const r = document.querySelector(s).getBoundingClientRect();
          return r.top + r.height / 2;
        })`);
        assert(Math.abs(back - title) < 0.5 && Math.abs(more - title) < 0.5, "the title lines up with both buttons");
      } else assert.match(await status(), /Maya 的 AI[\s\S]*我的 AI/);
      assert(!await visible("#chat-note"), "loading an existing room isn't a new arrival");
      await emit("HydrateLink", { ...myAI, link_id: "app", is_app_link: true, label: "hidden" });
      await emit("HydrateLink", { ...myAI, link_id: "hidden", visible: false, label: "hidden" });
      assert.doesNotMatch(await status(), /hidden/);
      await emit("ChatHere", "another-room", [], [["L", "Away"]]);
      assert.deepEqual(await activeNames(), ["Maya 的 AI", "我的 AI"]);
      await emit("WsConnectionState", false);
      assert.deepEqual(await activeNames(), []);
      await emit("WsConnectionState", true);
      await emit("ChatHere", "old", [], [["R", "Away"]]);
      assert.match(await status(), /Maya 的 AI[\s\S]*我的 AI/);
      assert.deepEqual(await activeNames(), []);
      assert.doesNotMatch(await status(), /已加入/);
      await emit("HydrateLink", { ...theirAI, agent_label: "Claude", label: "Maya 的 AI" });
      assert.match(await status(), /Maya 的 AI[\s\S]*我的 AI/);
      assert.deepEqual(await activeNames(), []);
      assert(!await visible("#notice button"), "only the owner can recall an AI");
      await emit("ChatHere", "old", [], []);
      assert.deepEqual(await activeNames(), []);
      await emit("HydrateChannel", { ...channel("old", "peer"), can_send: false, over: { t: "ILeft" } });
      assert.equal(await status(), "");
    }
  });

  await t.test("activity follows a live transition and expires once, without restarting on identical reports", async () => {
    await mount({ width: 390 });
    await resume();
    await emit("HydrateLink", theirAI);
    await emit("HydrateLink", myAI);
    await say("1", 0);
    const report = (a, b) => emit("ChatHere", "old", [], [["R", a], ["L", b]]);
    const active = () => read(`[...document.querySelectorAll('.msg-working[aria-hidden=true]')]
      .map(row => row.textContent)`);
    await report("Works", "Works");
    assert.deepEqual(await active(), []);
    await run(`window.indicators = new Map();
      const later = window.setTimeout, cancel = window.clearTimeout;
      window.setTimeout = (f, ms, ...args) => {
        if (ms !== 120000) return later(f, ms, ...args);
        indicators.set(f, ms);
        return f;
      };
      window.clearTimeout = id => { if (!indicators.delete(id)) cancel(id); };`);
    await report("Listens", "Listens");
    await report("Works", "Works");
    await frame();
    assert.deepEqual(await active(), ["Maya 的 AI", "我的 AI"], "each active AI has its own label");
    assert.equal(await read("indicators.size"), 2);
    await emit("HydrateLink", { ...theirAI, label: "Lin 的 AI" });
    await frame();
    assert.deepEqual(await active(), ["Lin 的 AI", "我的 AI"]);
    await say("2", 1, true);
    await frame();
    assert.deepEqual(await active(), ["我的 AI"], "only the AI that replied stops");
    await run("window.deadline = [...indicators.keys()][0]");
    await report("Works", "Works");
    assert(await read("indicators.size === 1 && indicators.has(deadline)"));
    await run("deadline()");
    await report("Works", "Works");
    assert.deepEqual(await active(), [], "a duplicate doesn't extend a stale report");
    await report("Listens", "Listens");
    await report("Works", "Works");
    await emit("LinkDisconnected", "old", "R");
    await frame();
    assert.deepEqual(await active(), ["我的 AI"]);
    await report("Works", "Away");
    await frame();
    assert.deepEqual(await active(), []);
  });

  await t.test("a long name at 320px leaves both AI labels intact", async () => {
    for (const [lang, mine, suffix] of [["en", "My AI", "'s AI"], ["ja", "私の AI", "さんの AI"]]) {
      await mount({ width: 320, lang });
      await resume();
      const owner = "Maya ".repeat(30).trim();
      await emit("HydrateLink", { ...theirAI, owner, label: owner + suffix });
      await emit("HydrateLink", { ...myAI, label: mine });
      await emit("ChatHere", "old", ["peer"], [["R", "Listens"], ["L", "Listens"]]);
      await emit("ChatHere", "old", ["peer"], [["R", "Works"], ["L", "Works"]]);
      await frame();
      assert.deepEqual(await activeNames(), [owner + suffix, mine]);
      assert.deepEqual(await read(`[...document.querySelectorAll(".msg-working")].map(row =>
        [row.textContent, row.scrollWidth <= row.clientWidth + 1])`), [[owner + suffix, true], [mine, true]]);
      await tap("#more");
      const geometry = await read(`(() => {
        const [peer, me] = document.querySelectorAll(".member bdi");
        const onlyName = peer.querySelector("span");
        return [onlyName.scrollWidth > onlyName.clientWidth, me.scrollWidth <= me.clientWidth,
          peer.scrollWidth <= peer.clientWidth + 1, document.body.scrollWidth <= innerWidth];
      })()`);
      assert.deepEqual(geometry, [true, true, true, true]);
    }
  });

  await t.test("long names leave the AI visible and presence cannot move the next action under a finger", async () => {
    const peer = "Maximiliana Featherstonehaugh";
    for (const [lang, size, suffix] of [["en", 16, "'s AI"], ["zh", 32, "的 AI"]]) {
      await mount({ width: 320, lang });
      await run("document.documentElement.style.fontSize = '" + size + "px'");
      await resume();
      await emit("HydrateLink", { ...theirAI, may_remove: true, owner: peer, label: peer + suffix, agent_label: "Claude" });
      await emit("HydrateLink", { ...myAI, may_remove: true });
      const presence = (a, b) => emit("ChatHere", "old", ["peer"], [["R", a], ["L", b]]);
      await presence("Listens", "Away");
      await tap("#more");
      const positions = () => read(`[...document.querySelectorAll("#dialog-body button")].map(b =>
        [b.getBoundingClientRect().top, b.offsetHeight])`);
      const check = () => read(`[...document.querySelectorAll(".member")].every(b => {
        const name = b.querySelector("bdi"), product = b.querySelector("small");
        return product.textContent === "Claude" && product.clientWidth > 0 &&
          [b, name, product].every(el => el.scrollWidth <= el.clientWidth + 1);
      })`);
      assert(await check(), lang);
      assert.equal(await read('document.querySelector(".member bdi").title'), peer + suffix);
      const name = peer + suffix + " Claude";
      const active = lang === "en" ? "Recently active" : "最近有活动";
      assert.equal((await speech(".member"))[0], active + " " + name);
      const initial = await positions();
      await tap(".member:nth-child(2)", async () => {
        await presence("Away", "Listens");
        assert(await check(), lang);
        assert.equal((await speech(".member"))[0], name + (lang === "en" ? " Away" : " 没在看聊天"));
        assert.deepEqual(await positions(), initial);
      });
      assert.equal(await read('document.querySelector("#dialog-body .danger").textContent'),
        lang === "en" ? "Remove My AI" : "移出我的 AI");
      assert.deepEqual(await commands("DisconnectLink"), []);
    }
  });

  await t.test("the open menu and the AI action use the same current name", async () => {
    await mount({ width: 390 });
    await resume();
    const rename = async owner => {
      await emit("HydrateChannel", { ...channel("old", "peer"), peer_display_name: owner });
      await emit("HydrateLink", { ...theirAI, may_remove: true, owner, label: owner + " 的 AI" });
    };
    const title = () => read('document.querySelector("#dialog-title").textContent');
    await rename("Maya");
    await tap("#more");
    await rename("Lin");
    assert.equal(await title(), "和 Lin 的聊天");
    assert.equal(await read('document.querySelector(".member bdi").textContent'), "Lin 的 AI");
    assert.equal((await speech(".member"))[0], "Lin 的 AI Codex");
    await tap(".member");
    await rename("Ada");
    assert.equal(await title(), "Ada 的 AI（Codex）");
    assert.equal(await read('document.querySelector("#dialog-body .danger").textContent'), "移出 Ada 的 AI");
    await tap("#dialog-body .danger");
    await tap(".choices .danger", () => rename("Lin"));
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert.equal(await read('document.querySelector("#dialog-body strong").textContent'), "Lin 的 AI（Codex）");
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await tap(".choices .danger");
    assert.deepEqual(await commands("DisconnectLink"), [["old", "R"]]);
  });

  await t.test("two AIs using the same product can be told apart before removal", async () => {
    for (const width of [390, 1280]) {
      await mount({ width });
      await resume();
      await emit("HydrateLink", { ...theirAI, may_remove: true, agent_label: "Claude" });
      await emit("HydrateLink", { ...myAI, may_remove: true });
      await emit("ChatHere", "old", ["peer"], [["R", "Away"], ["L", "Listens"]]);
      const theirs = "#dialog-body .member:first-child", mine = "#dialog-body .member:nth-child(2)";
      await tap("#more");
      assert(!await visible("#dialog-body .danger"), "open chat details before showing destructive actions");
      assert.deepEqual(await read(`[...document.querySelectorAll("#dialog-body .member")].map(b =>
        [b.querySelector("bdi").textContent, b.querySelector("small").textContent, b.querySelector(".online").hidden])`),
        [["Maya 的 AI", "Claude", true], ["我的 AI", "Claude", false]]);
      assert.match(await read(`document.querySelector("${theirs}").textContent`), /没在看聊天/);
      await tap(theirs);
      assert.deepEqual(await read('[...document.querySelectorAll("#dialog-body button")].map(b => b.textContent)'),
        ["移出 Maya 的 AI"]);
      if (width === 390) await back();
      else await key("Escape", 27);
      assert(await read(`document.activeElement.matches("${theirs}")`));
      await tap(theirs);
      await tap("#dialog-body .danger");
      assert.equal(await read("document.querySelector('#dialog-body strong').textContent"), "Maya 的 AI（Claude）");
      assert.equal(await read("document.activeElement.textContent"), "取消");
      await enter();
      assert.deepEqual(await commands("DisconnectLink"), []);
      await emit("HydrateLink", { ...theirAI, may_remove: true, label: "我的 AI", owner: "我" });
      await tap("#more");
      await tap(theirs);
      assert.equal(await read('document.querySelector("#dialog-body .danger").textContent'), "移出对方的 AI");
      await tap("#menu-back");
      assert(await read(`document.activeElement.matches("${theirs}")`));
      await tap(mine);
      assert.equal(await read('document.querySelector("#dialog-body .danger").textContent'), "移出我的 AI");
      await tap("#dialog-body .danger");
      assert.equal(await read("document.querySelector('#dialog-body strong').textContent"), "我的 AI（Claude）");
      await tap(".choices .danger");
      assert.deepEqual(await commands("DisconnectLink"), [["old", "L"]]);
    }
  });
});
