// Node 24 and Chrome. Set CHROME to the browser executable if needed.
// node --test packages/link_web_app/site/tests/chat.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { browser } from "./chrome.mjs";

const myAI = { channel_id: "old", link_id: "L", owner_is_me: true,
  state: "Connected", agent_label: "Claude", label: "我的 AI" };
const theirAI = { ...myAI, link_id: "R", owner_is_me: false, agent_label: "Codex", label: "Maya 的 AI" };

function channel(channel_id, peer_user_id = "") {
  return {
    channel_id, peer_user_id, peer_display_name: peer_user_id ? "Maya" : "", people: [],
    over: { t: "GoesOn", a: [], text: "" }, can_send: true, waits: !peer_user_id,
    may_remove: !!peer_user_id, may_leave: !peer_user_id,
  };
}

// Each group starts with a clean browser profile and has its own time limit.
async function chat(t) {
  const { open, back, read, frame, tap, key, type, cdp } = await browser(t);
  const enter = () => key("Enter", 13);
  const network = offline => cdp("Network.emulateNetworkConditions", {
    offline, downloadThroughput: -1, uploadThroughput: -1, latency: 0,
  });
  const commands = async name => (await read("sent")).filter(c => c.t === name).map(c => c.a);
  const visible = selector => read(`!!document.querySelector(${JSON.stringify(selector)})?.offsetWidth`);
  async function run(expression) {
    await read(expression);
    await frame();
  }
  const event = e => run("chat.receive(" + JSON.stringify(e) + ")");
  const emit = (t, ...a) => event({ t, a });
  const say = (seq, position, agent = false) => event({
    t: "HydrateMessage", previous: -1, position,
    a: [{ channel_id: "old", seq, row: "0", note: { t: "Said", a: [] },
      shown_body: agent ? "reply" : "same", author: agent ? "Maya 的 AI" : "Maya",
      mine: false, agent, sent_at_ms: "500" }],
  });
  async function mount({ width = 1280, joining = false, before = "", lang = "zh", safari = false } = {}) {
    await open(width);
    if (before) await type(before);
    // Only the Pion and clipboard ports are replaced. Load the real HTML,
    // controllers and message list, including their event handlers.
    await run(`(async () => {
      const { mountChat } = await import("/chat.mjs");
      window.sent = [];
      window.copied = [];
      window.editor = document.querySelector("#ime");
      // What lets somebody in is made on the device. It answers in the press.
      window.link = "link";
      window.gives = ({ t, a: [place] }) => chat.receive({ t: "Gives", a: t === "WordsFor"
        ? [place, "WordsOf", "L", "instructions", "20000"] : [place, "LinkOf", place, link, "20000"] });
      window.chat = mountChat({
        root: document.querySelector("#app"), composer: editor, lang: ${JSON.stringify(lang)}, joining: ${joining}, safari: ${safari},
        send: cmd => { sent.push(cmd); if (/^(Words|Link)For$/.test(cmd.t)) gives(cmd); return true; },
        copy: async text => { window.activeCopy = navigator.userActivation.isActive; copied.push(text); return true; },
      });
    })()`);
  }

  async function resume() {
    await emit("HydrateChannel", channel("old", "peer"));
    await emit("GoOnWith", "old");
    await run("chat.ready()");
  }
  async function made(id, request) {
    await emit("HydrateChannel", channel(id));
    await emit("LinkReadyFor", request, id);
  }
  // The server has the words for my AI by now.
  async function known(channel_id, link_id = "L") {
    await emit("HydrateLink", { channel_id, link_id, owner_is_me: true, state: "WaitingRedeem" });
  }
  async function deliverFirst(request, expected) {
    await made("old", request);
    const [[channel_id, id, body]] = await commands("SendMessage");
    assert.deepEqual([channel_id, body], ["old", expected]);
    await event({ t: "HydrateMessage", previous: -1, position: 0, a: [{
      channel_id, seq: "1", row: "0", note: { t: "Said", a: [] },
      shown_body: body, author: "Lin", mine: true, agent: false, sent_at_ms: "500",
    }] });
    await emit("MessageSendResult", id, channel_id, true, false, "");
  }

  async function speech(selector, role = "button") {
    const { root } = await cdp("DOM.getDocument");
    const { nodeId } = await cdp("DOM.querySelector", { nodeId: root.nodeId, selector });
    const { nodes } = await cdp("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
    const node = nodes.find(n => n.role.value === role && !n.ignored);
    return node && [node.name.value, node.description?.value];
  }

  async function firstMessage(width, lang) {
    await mount({ width, lang });
    await run("chat.ready()");
    await type("first");
    await enter();
    const [[, request]] = await commands("StartChatLinkOnly");
    await deliverFirst(request, "first");
  }

  async function newDraft(fromList) {
    if (!fromList) {
      assert(await visible("#new-chat"));
      return tap("#new-chat");
    }
    assert(!await visible("#new-chat"));
    await tap("#history", null, 8, true);
    assert.deepEqual(await speech("#list-new"), ["新聊天", undefined]);
    await tap("#list-new", null, 8, true);
  }

  return {
    open, back, read, frame, tap, key, type, cdp, enter, network, commands, visible, run, event, emit, newDraft,
    say, mount, resume, made, known, deliverFirst, speech, firstMessage,
  };
}

async function copyChat(t) {
  const page = await chat(t);
  const { open, run, read, emit } = page;
  const copied = "已复制，等你的 AI 进来…", refused = "没复制成，先别贴，再点一次";
  const hint = () => read('document.querySelector("#ai-hint").textContent');
  const note = () => read('document.querySelector("#chat-note").textContent');
  const wait = ms => run(`new Promise(r => setTimeout(r, ${ms}))`);

  async function mount(ready = true, width = 1280, lang = "zh") {
    await open(width, "/index.html");
    await run(`(async () => {
      const { mountChat } = await import("/chat.mjs");
      const { clipboard } = await import("/clipboard.mjs");
      const { shellWords } = await import("/shell-words.mjs");
      const lang = ${JSON.stringify(lang)};
      document.documentElement.lang = shellWords[lang].htmlLang;
      document.documentElement.classList.remove("starting");
      window.sent = [];
      window.writes = [];
      window.gestures = [];
      window.old = Promise.withResolvers();
      window.delayed = "";
      let press;
      document.addEventListener("click", e => { press = e; }, true);
      const pressed = () => gestures.push(navigator.userActivation.isActive && !!press?.currentTarget);
      const save = text => {
        writes.push(text);
        return text === delayed ? old.promise : Promise.resolve();
      };
      Object.defineProperty(navigator, "clipboard", { value: {
        async write([item]) {
          pressed();
          return save(await (await item.getType("text/plain")).text());
        },
        writeText(text) {
          pressed();
          return save(text);
        },
      } });
      document.execCommand = () => { writes.push("fallback"); return true; };
      // The device answers in the task of the press. Its words lead into one
      // chat, or into the card that is about to become one.
      window.nth = "";
      window.gives = ({ t, a: [place] }) => chat.receive({ t: "Gives", a: t === "WordsFor"
        ? [place, "WordsOf", nth + "id of " + place, nth + "words for " + place, "20000"]
        : [place, "LinkOf", place, nth + "link into " + place, "20000"] });
      window.chat = mountChat({
        root: document.querySelector("#app"), composer: document.querySelector("#ime"), lang,
        send: cmd => { sent.push(cmd); if (/^(Words|Link)For$/.test(cmd.t)) gives(cmd); },
        ...clipboard(shellWords[lang].clipboard),
      });
    })()`);
    if (!ready) return;
    await emit("HydrateChannel", channel("first-chat"));
    await emit("GoOnWith", "first-chat");
    await run("chat.ready()");
  }

  return { ...page, mount, copied, refused, hint, note, wait };
}

test("native chat: copying", { timeout: 45000 }, async t => {
  const { mount, run, read, tap, emit, commands, made, known, copied, refused, hint, note, wait } = await copyChat(t);

  await t.test("a press copies in its own gesture, before the server knows of the new chat", async () => {
    for (const [button, kind, text] of [["#copy-ai", "WordsFor", "words for "], ["#invite", "LinkFor", "link into "]]) {
      await mount();
      await tap(button);
      await tap("#new-chat");
      await tap(button);
      const [[, request, card]] = await commands("StartChatLinkOnly");
      const order = (await read("sent")).map(c => c.t);
      assert(order.lastIndexOf(kind) < order.indexOf("StartChatLinkOnly"));
      const all = [[true, true], [text + "first-chat", text + card]];
      assert.deepEqual(await read("[gestures, writes]"), all);
      await made("new-chat", request);
      // Nothing is written behind somebody's back, and the receipt stays.
      assert.deepEqual(await read("[gestures, writes]"), all);
      assert.deepEqual(await commands(kind), [["first-chat"], [card]]);
      assert(!await read(`document.querySelector("${button}").disabled`));
      if (kind === "WordsFor") {
        assert.equal(await hint(), copied);
        assert.deepEqual((await commands("GaveOut")).at(-1), [{ t: "WordsOf", a: ["id of " + card] }]);
      } else assert.equal(await note(), "已复制，发给对方");
      await tap(button);
      assert.deepEqual((await commands(kind)).at(-1), ["new-chat"], "the next one is for the chat itself");
    }
  });

  await t.test("a press before the core has loaded waits for nothing but the core, and copies once", async () => {
    await mount(false);
    await tap("#copy-ai");
    await wait(250);
    assert.deepEqual(await read("[gestures, writes, sent]"), [[true], [], []]);
    assert.equal(await hint(), "正在准备…");
    assert(await read('document.querySelector("#copy-ai").disabled'));
    await run("chat.ready()");
    const [[, request, card]] = await commands("StartChatLinkOnly");
    assert.deepEqual(await read("[gestures, writes]"), [[true], ["words for " + card]]);
    assert.equal(await hint(), copied);
    await made("new-chat", request);
    assert.deepEqual(await read("[gestures, writes]"), [[true], ["words for " + card]]);
    assert.equal(await hint(), copied);
  });

  await t.test("only the press in the chat that is up can say that it is copied", async () => {
    await mount();
    await run('delayed = "words for first-chat"');
    await tap("#copy-ai");
    await tap("#new-chat");
    await tap("#copy-ai");
    const [[, , card]] = await commands("StartChatLinkOnly");
    const receipt = [[{ t: "WordsOf", a: ["id of " + card] }]];
    assert.deepEqual(await commands("GaveOut"), receipt);
    await run("old.resolve()");
    assert.deepEqual(await commands("GaveOut"), receipt);
    assert.deepEqual(await read("writes"), ["words for first-chat", "words for " + card]);
    await tap("#history");
    await tap("#rooms button");
    assert.equal(await hint(), refused);

    // Opening the list must be enough, even if there is no subsequent copy.
    await run("old = Promise.withResolvers()");
    await tap("#copy-ai");
    await tap("#history");
    await run('old.reject(Error("left the chat"))');
    assert.deepEqual(await read("writes"), ["words for first-chat", "words for " + card, "words for first-chat"]);
    assert.deepEqual(await commands("GaveOut"), receipt);
  });

  await t.test("a late recall cannot replace the receipt of a newer invitation", async () => {
    await mount();
    await run('delayed = "return"');
    await emit("HydrateLink", { ...myAI, channel_id: "first-chat", number: "1", call_back: "return" });
    await emit("ChatHere", "first-chat", [], [["L", "Away"]]);
    await tap("#chat-help button");
    assert.deepEqual(await read("writes"), ["return"]);
    await tap("#invite");
    assert.equal(await note(), "已复制，发给对方");
    await run('old.reject(Error("late"))');
    assert.deepEqual(await read("writes"), ["return", "link into first-chat"]);
    assert.equal(await note(), "已复制，发给对方");
  });

  await t.test("words that turn out to be no good leave a newer recall in progress", async () => {
    await mount();
    await tap("#copy-ai");
    await run('delayed = "return"');
    await emit("HydrateLink", { ...myAI, channel_id: "first-chat", number: "1", call_back: "return" });
    await emit("ChatHere", "first-chat", [], [["L", "Away"]]);
    await tap("#chat-help button");
    await emit("GivesNot", "first-chat", "WordsOf", "id of first-chat", "late");
    await run("old.resolve()");
    assert.deepEqual(await read("writes"), ["words for first-chat", "return"]);
    assert.equal(await note(), "已复制，粘贴给原来的 AI");
  });

  await t.test("a late invitation write leaves the unsent message's copy receipt alone", async () => {
    await mount();
    await run('delayed = "link into first-chat"');
    await tap("#invite");
    await emit("HydrateChannel", { ...channel("first-chat"), can_send: false, over: { t: "Over", text: "ended" } });
    await emit("UnsentMessages", [{ channel_id: "first-chat", req_id: "new-chat", at_ms: "500",
      shown_body: "not sent", state: { t: "NotSent", text: "" } }]);
    await tap(".msg-actions button");
    await run('old.reject(Error("late"))');
    assert.deepEqual(await read("writes"), ["link into first-chat", "not sent"]);
    assert.equal(await read('document.querySelector(".msg-actions button").textContent'), "已复制");
  });

  await t.test("copying a code block replaces a pending invitation and its own earlier attempt", async () => {
    await mount();
    await emit("HydrateMessage", { channel_id: "first-chat", seq: "1", row: "0", note: { t: "Said" },
      previous: -1, position: 0, agent: true, mine: true, author: "Lin", sent_at_ms: "500",
      shown_body: "```\ncode\n```" });
    await run('delayed = "link into first-chat"');
    await tap("#invite");
    await run('window.invited = old; window.earlier = old = Promise.withResolvers(); delayed = "code"');
    await tap(".msg-code button");
    await run("old = Promise.withResolvers(); old.resolve()");
    await tap(".msg-code button");
    const label = () => read('document.querySelector(".msg-code button").textContent');
    assert.equal(await label(), "已复制");
    await run('earlier.reject(Error("late")); invited.resolve()');
    assert.equal(await label(), "已复制");
    assert.deepEqual(await read("writes"), ["link into first-chat", "code", "code"]);
    assert.equal(await note(), "");
    assert(!await read('document.querySelector("#invite").disabled'));
  });

  await t.test("a redraw while the browser is still copying does not announce a failure", async () => {
    await mount();
    await run('delayed = "words for first-chat"');
    await tap("#copy-ai");
    await emit("HydrateProfile", "me", "Lin");
    assert.notEqual(await hint(), refused);
    assert.notEqual(await read('document.querySelector("#copy-ai span").innerText'), "再试一次");
    assert.deepEqual(await commands("GaveOut"), []);
    await run("old.resolve()");
    assert.equal(await hint(), copied);
  });

  await t.test("what the server never took is no good, and the next press gives another", async () => {
    await mount();
    await tap("#new-chat");
    await tap("#copy-ai");
    const [[, request, card]] = await commands("StartChatLinkOnly");
    assert.equal(await hint(), copied);
    // The device says so of the words first, and then that there is no chat.
    await emit("GivesNot", card, "WordsOf", "id of " + card, "offline");
    await emit("LinkAgainFailed", request, "offline");
    assert.equal(await hint(), "刚才复制的内容不能用。offline");
    assert.equal(await read('document.querySelector("#copy-ai span").textContent'), "再试一次");
    await run('nth = "2nd "');
    await tap("#copy-ai");
    assert.equal((await commands("StartChatLinkOnly")).length, 2);
    assert.equal(await hint(), copied);
    await emit("GivesNot", card, "WordsOf", "id of " + card, "late");
    assert.equal(await hint(), copied, "the ones before are of no interest any more");

    // A link can be on its way to somebody by then: this stays till another one is copied.
    await mount();
    await tap("#invite");
    const help = () => read('document.querySelector("#chat-help").innerText');
    assert.equal(await note(), "已复制，发给对方");
    await emit("GivesNot", "first-chat", "LinkOf", "first-chat", "offline");
    assert.equal(await help(), "刚才复制的内容不能用。offline");
    assert.equal(await note(), "", "it isn't said to be copied as well");
    assert(!await read('document.querySelector("#invite").classList.contains("given")'));
    await tap("#invite");
    assert.equal(await help(), "");
    assert.equal(await note(), "已复制，发给对方");

    await mount({ width: 1280 });
    await tap("#invite");
    assert.equal(await hint(), "邀请链接已复制，发给对方");
    await emit("GivesNot", "first-chat", "LinkOf", "first-chat", "offline");
    assert.equal(await help(), "刚才复制的内容不能用。offline");
    assert.notEqual(await hint(), "邀请链接已复制，发给对方");
  });

  await t.test("on a slow connection it says not to paste yet, until the server has the words", async () => {
    await mount();
    await tap("#copy-ai");
    assert.equal(await hint(), copied);
    await wait(3300);
    assert.equal(await hint(), "已复制，还在确认，先别粘贴");
    await known("first-chat", "id of first-chat");
    assert.equal(await hint(), copied);
  });
});

test("native chat: copying by hand and retrying", { timeout: 45000 }, async t => {
  const { mount, run, read, tap, key, type, frame, emit, commands, made, copied, refused, hint, note, wait, cdp } = await copyChat(t);

  await t.test("large Japanese copy labels fit a narrow phone before and after a refusal", async () => {
    await mount(true, 280, "ja");
    await run(`document.documentElement.style.fontSize = "32px";
      document.execCommand = () => false;
      delayed = "words for first-chat";
      window.box = id => document.getElementById(id).getBoundingClientRect()`);
    const fits = () => read('box("copy-ai").right <= box("chat-foot").right + 1');
    const fitsOnOneLine = () => read(`["copy-btn", "copy-close"].every(id => {
      const label = document.createRange();
      label.selectNodeContents(document.getElementById(id));
      return label.getClientRects().length === 1 && box(id).height >= 44 &&
        box(id).top === box("copy-btn").top && box(id).right <= innerWidth;
    })`);
    assert(await fits());
    await tap("#copy-ai");
    await run('old.reject(Error("denied"))');
    assert(await fitsOnOneLine());
    await tap("#copy-btn");
    assert(await fitsOnOneLine());
    assert(await fits());
    await tap("#copy-close");
    assert(await fits());
  });

  await t.test("the manual bar takes over from preparation until a successful retry", async () => {
    await mount();
    await type("unsent draft");
    await run('delayed = "words for first-chat"; document.execCommand = () => false');
    await tap("#copy-ai");
    await wait(250);
    assert.equal(await hint(), "正在准备…");
    await run('old.reject(Error("denied"))');
    assert.equal(await hint(), "");
    assert.equal(await read('document.querySelector("#copy-status").innerText'), "准备好了，再点一下「复制」");
    assert.equal(await read("document.activeElement.id"), "copy-btn");
    await key("Enter", 13);
    await frame();
    assert(await read(`(() => {
      const field = document.querySelector("#copy-input");
      return document.activeElement === field && field.selectionStart === 0 && field.selectionEnd === field.value.length;
    })()`));
    assert.deepEqual(await commands("GaveOut"), []);
    await run('delayed = ""');
    await tap("#copy-btn");
    assert.deepEqual(await commands("GaveOut"), [[{ t: "WordsOf", a: ["id of first-chat"] }]]);
    assert.equal(await hint(), copied);
    assert(await read('document.querySelector("#copy-bar").hidden'));
    assert.deepEqual(await commands("SendMessage"), []);
    assert.deepEqual(await read("[document.activeElement.id, document.activeElement.value]"), ["ime", "unsent draft"]);
  });

  await t.test("manual selection and retry keep indents and blank lines in a code block", async () => {
    await mount();
    const text = "if ready:\n    start()\n\n    next()\n\nfinish()";
    await emit("HydrateMessage", { channel_id: "first-chat", seq: "1", row: "0", note: { t: "Said" },
      previous: -1, position: 0, agent: true, mine: true, author: "Lin", sent_at_ms: "500",
      shown_body: "```\n" + text + "\n```" });
    await run(`delayed = ${JSON.stringify(text)}; document.execCommand = () => false`);
    await tap(".msg-code button");
    await run('old.reject(Error("denied"))');
    assert.equal(await read('document.querySelector("#copy-input").value'), text);
    await tap("#copy-btn");
    assert.deepEqual(await read(`(() => {
      const field = document.activeElement;
      return [field.id, field.value.slice(field.selectionStart, field.selectionEnd), field.scrollTop];
    })()`), ["copy-input", text, 0]);
    await run('delayed = ""');
    await tap("#copy-btn");
    assert.deepEqual(await read("writes"), [text, text, text]);
    assert.equal(await read('document.querySelector("#copy-input").value'), "");
  });

  async function refuseAI() {
    await mount();
    await run('delayed = "words for first-chat"; document.execCommand = () => false');
    await tap("#copy-ai");
    const writing = await hint();
    await run('old.reject(Error("denied"))');
    assert.deepEqual(await read('[document.querySelector("#copy-bar").hidden, document.querySelector("#copy-input").value]'),
      [false, "words for first-chat"]);
    return writing;
  }
  const close = () => run('document.querySelector("#copy-close").click()');

  await t.test("Escape returns to the button that opened manual copy", async () => {
    await mount();
    await run('delayed = "link into first-chat"; document.execCommand = () => false; document.querySelector("#invite").focus()');
    await key("Enter", 13);
    await run('old.reject(Error("denied"))');
    assert.equal(await read("document.activeElement.id"), "copy-btn");
    await key("Escape", 27);
    await frame();
    assert(await read('document.querySelector("#copy-bar").hidden'));
    assert.equal(await read("document.activeElement.id"), "invite");
  });

  await t.test("neither a late refusal nor a failed retry interrupts a new edit", async () => {
    await mount();
    await run('delayed = "words for first-chat"; document.execCommand = () => false');
    let draft = "";
    for (const [button, addition] of [["#copy-ai", "still"], ["#copy-btn", " typing"]]) {
      await run("old = Promise.withResolvers()");
      await tap(button);
      await run('document.querySelector("#ime").focus()');
      await type(addition);
      draft += addition;
      await run('old.reject(Error("denied"))');
      assert(!await read('document.querySelector("#copy-bar").hidden'));
      assert.deepEqual(await read("[document.activeElement.id, document.activeElement.value]"), ["ime", draft]);
    }
    await close();
    assert.deepEqual(await commands("GaveOut"), []);
  });

  await t.test("a press before startup respects edits and selections made while loading", async () => {
    for (const button of ["#copy-ai", "#invite"]) {
      await mount(false);
      await run(`window.editor = document.getElementById("ime");
        editor.focus();
        navigator.clipboard.write = navigator.clipboard.writeText = async () => { throw Error("denied"); };
        document.execCommand = () => false`);
      await type("first draft");
      await tap(button);
      if (button === "#copy-ai") await type(" now");
      else await run('editor.setSelectionRange(2, 8, "backward")');
      const state = () => read(`[document.activeElement.id, editor.value,
        editor.selectionStart, editor.selectionEnd, editor.selectionDirection]`);
      const before = await state();
      assert.equal(before[0], "ime");
      if (button === "#invite") assert.deepEqual(before.slice(2), [2, 8, "backward"]);
      await run("chat.ready()");
      assert(!await read('document.getElementById("copy-bar").hidden'));
      assert.deepEqual(await state(), before);
      await type("!");
      assert.equal(await read("editor.value"), button === "#copy-ai" ? "first draft now!" : "fi!aft");
      await close();
      assert.deepEqual(await commands("GaveOut"), []);
    }
  });

  await t.test("a late fallback never blurs an unfinished input method composition", async () => {
    await mount();
    await run(`window.editor = document.getElementById("ime");
      window.events = [];
      for (const event of ["compositionstart", "blur", "compositionend"]) editor.addEventListener(event, () => events.push(event));
      delayed = "words for first-chat"; document.execCommand = () => false`);
    for (const button of ["#copy-ai", "#copy-btn"]) {
      await run("old = Promise.withResolvers()");
      await tap(button);
      await run("editor.focus(); events.length = 0");
      await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
      await run('old.reject(Error("denied"))');
      assert.deepEqual(await read("[document.activeElement.id, events]"), ["ime", ["compositionstart"]]);
      await type("你");
    }
    assert.equal(await read("editor.value"), "你你");
    await close();
    assert.deepEqual(await commands("SendMessage"), []);
    assert.deepEqual(await commands("GaveOut"), []);
  });

  await t.test("a refused AI copy stays unsent after closing the bar and reopening the chat", async () => {
    const writing = await refuseAI();
    await wait(250);
    const manual = await hint();
    await close();
    const closed = await hint();
    await tap("#history");
    await tap("#rooms button");
    assert.deepEqual(await commands("GaveOut"), []);
    assert.deepEqual([closed, await hint()], [refused, refused]);
    assert.doesNotMatch(writing + manual, /已复制|等你的 AI 进来/);
    assert.equal(manual, "");
  });

  await t.test("after a refusal the next press writes the same instructions", async () => {
    await refuseAI();
    await close();
    await run("old = Promise.withResolvers()");
    await tap("#history");
    await tap("#rooms button");
    await tap("#copy-ai");
    assert.deepEqual(await read("writes"), ["words for first-chat", "words for first-chat"]);
    assert.deepEqual(await commands("GaveOut"), []);
    assert.doesNotMatch(await hint(), /已复制|等你的 AI 进来|没复制成/);
    await run("old.resolve()");
    assert.deepEqual(await commands("GaveOut"), [[{ t: "WordsOf", a: ["id of first-chat"] }]]);
    assert.equal(await hint(), copied);
  });

  await t.test("only an admission retry for these instructions supersedes a refused copy", async () => {
    const trying = id => emit("AiWaits", "first-chat", id, { t: "Trying", text: "trying to join" });
    await refuseAI();
    await close();
    await trying("id of first-chat");
    assert.equal(await hint(), "trying to join");
    await emit("LinkDisconnected", "first-chat", "id of first-chat");
    await run('old = Promise.withResolvers(); nth = "2nd "; delayed = nth + "words for first-chat"');
    await tap("#copy-ai");
    await run('old.reject(Error("denied"))');
    await close();
    await trying("id of first-chat");
    assert.equal(await hint(), refused);
    await trying("2nd id of first-chat");
    assert.equal(await hint(), "trying to join");
    assert.deepEqual(await commands("GaveOut"), []);
  });

  await t.test("a pending admission hides an earlier invitation's error with its retry button", async () => {
    await refuseAI();
    await close();
    await emit("AiWaits", "first-chat", "id of first-chat", { t: "Stopped", text: "expired" });
    assert.equal(await hint(), "expired");
    await emit("HydrateLink", { channel_id: "first-chat", link_id: "fresh", owner_is_me: true, state: "PendingAdmit" });
    assert(await read('document.querySelector("#copy-ai").hidden'));
    assert.equal(await hint(), "等你的 AI 进来…");
    await emit("AiWaits", "first-chat", "fresh", { t: "Trying", text: "trying to join" });
    assert.equal(await hint(), "trying to join");
  });

  await t.test("a new copy drops what was said of the last invitation", async () => {
    await mount();
    await tap("#copy-ai");
    await emit("AiWaits", "first-chat", "id of first-chat", { t: "Stopped", text: "expired" });
    assert.equal(await hint(), "expired");
    await run('nth = "2nd "');
    await tap("#copy-ai");
    assert.equal(await hint(), copied);
  });

  await t.test("calling back an AI that has no number says how the copy went while the buttons are hidden", async () => {
    for (const ok of [true, false]) {
      await mount();
      if (!ok) await run('delayed = "words for first-chat"; document.execCommand = () => false');
      await emit("HydrateLink", { ...myAI, channel_id: "first-chat" });
      await emit("ChatHere", "first-chat", [], [["L", "Away"]]);
      await tap("#chat-help button");
      if (!ok) {
        await run('old.reject(Error("denied"))');
        await close();
      }
      assert(await read('document.querySelector("#ai-actions").hidden'));
      assert.equal(await note(), ok ? copied : refused);
    }
  });

  await t.test("removing this device cancels an old copy before a fresh invitation", async () => {
    await mount();
    await run('delete navigator.clipboard.write; delayed = "link into first-chat"');
    await tap("#invite");
    assert.deepEqual(await read("writes"), ["link into first-chat"]);
    await emit("RemovedHere", "Mac · Safari");
    await tap("#invite");
    assert.deepEqual(await commands("StartAnew"), [[]]);
    const [[, request, card]] = await commands("StartChatLinkOnly");
    await made("new-chat", request);
    await run('old.reject(Error("late failure"))');
    assert.deepEqual(await commands("LinkFor"), [["first-chat"], [card]]);
    assert.deepEqual(await read("writes"), ["link into first-chat", "link into " + card]);
    assert.deepEqual(await commands("GaveOut"), []);
    assert.equal(await hint(), "邀请链接已复制，发给对方");
    assert(await read('document.querySelector("#copy-bar").hidden'));
  });

  await t.test("changing chats and opening an invitation clear the manual copy bar", async () => {
    await mount();
    await run(`navigator.clipboard.writeText = async () => { throw Error("denied"); };
      document.execCommand = () => false`);
    const manual = () => read('[document.querySelector("#copy-bar").hidden, document.querySelector("#copy-input").value]');
    async function offer() {
      await tap("#invite");
      assert.deepEqual(await manual(), [false, "link into first-chat"]);
    }
    await offer();
    await tap("#new-chat");
    assert.deepEqual(await manual(), [true, ""]);
    await tap("#history");
    await tap("#rooms button");
    await offer();
    await run("chat.opening()");
    assert.deepEqual(await manual(), [true, ""]);
  });

  await t.test("an AI is only changed for one whose words are copied", async () => {
    const first = "first-chat";
    await mount();
    await emit("HydrateLink", { ...myAI, channel_id: first, may_remove: true });
    const change = async () => {
      for (const s of ["#more", "#dialog-body .member", "#dialog-body button:first-child", ".choices .danger"]) await tap(s);
    };
    const removed = () => commands("DisconnectLink");
    await run('delayed = "words for first-chat"; document.execCommand = () => false');
    await change();
    assert.deepEqual(await removed(), [], "the browser still asks");
    await run('old.reject(Error("denied"))');
    assert(!await read('document.querySelector("#copy-bar").hidden'));
    assert.deepEqual(await removed(), [], "it is to be copied by hand");
    await tap("#copy-btn");
    assert.deepEqual(await removed(), [], "the retry failed too");
    await close();
    assert.deepEqual(await commands("GaveOut"), []);
    assert.deepEqual([await removed(), await note()], [[], refused]);
    await run('delayed = ""');
    await change();
    assert.deepEqual(await removed(), [[first, "L"]]);
    // Whoever was taken out meanwhile isn't taken out twice.
    await run('delayed = "words for first-chat"; old = Promise.withResolvers()');
    await change();
    await emit("LinkDisconnected", first, "L");
    await run("old.resolve()");
    assert.deepEqual(await removed(), [[first, "L"]]);
  });
});

test("native chat: AI invitation replies", { timeout: 30000 }, async t => {
  const { mount, emit, run, read, tap, commands, made, known } = await chat(t);
  const copied = "已复制，等你的 AI 进来…";
  const hint = () => read('document.querySelector("#ai-hint").textContent');
  async function start() {
    await mount();
    await emit("HydrateChannel", channel("first-chat"));
    await emit("GoOnWith", "first-chat");
    await run(`gives = ({ a: [place] }) => chat.receive({ t: "Gives", a: [place, "WordsOf", place, "words for " + place, "20000"] });
      chat.ready()`);
    await tap("#copy-ai");
  }
  // Words for an AI went out of both chats.
  async function both() {
    await start();
    await tap("#new-chat");
    await tap("#copy-ai");
    const [[, key, card]] = await commands("StartChatLinkOnly");
    await made("new-chat", key);
    assert.deepEqual(await read("copied"), ["words for first-chat", "words for " + card]);
    return card;
  }
  async function backToFirst() {
    await tap("#history");
    await tap("#rooms button");
    assert.equal((await commands("ChatUp")).at(-1)[0], "first-chat");
  }

  await t.test("a failure is said in the chat it belongs to, and nowhere else", async () => {
    await both();
    await emit("GivesNot", "first-chat", "WordsOf", "first-chat", "offline");
    assert.equal(await hint(), copied);
    await backToFirst();
    assert.equal(await hint(), "刚才复制的内容不能用。offline");
  });

  await t.test("a current failure allows a retry in the chat that is there by now", async () => {
    const card = await both();
    await emit("GivesNot", "new-chat", "WordsOf", card, "offline");
    assert.equal(await hint(), "刚才复制的内容不能用。offline");
    await tap("#copy-ai");
    assert.deepEqual((await commands("WordsFor")).at(-1), ["new-chat"]);
    assert.equal(await read("copied.at(-1)"), "words for new-chat");
    assert.equal(await hint(), copied);
  });

  await t.test("nothing can be given: the reason stands at the button, and nothing is copied", async () => {
    await start();
    await run('gives = ({ a: [place] }) => chat.receive({ t: "GivesNot", a: [place, "WordsOf", "", "try later"] })');
    await tap("#copy-ai");
    assert.deepEqual(await read("copied"), ["words for first-chat"]);
    assert.equal(await hint(), "try later");
    assert(!await read('document.querySelector("#copy-ai").disabled'));
  });

  await t.test("nothing can be given for a new chat: none is made, and the next press makes one", async () => {
    for (const [press, id] of [["#copy-ai", '"WordsOf", ""'], ["#invite", '"LinkOf", place']]) {
      await mount();
      await run("chat.ready()");
      await run(`window.yes = gives; gives = ({ a: [place] }) => chat.receive({ t: "GivesNot", a: [place, ${id}, "try later"] })`);
      await tap(press);
      assert.deepEqual([await commands("StartChatLinkOnly"), await read("copied")], [[], []]);
      assert.match(await read("document.body.innerText"), /try later/);
      await run("gives = yes");
      await tap(press);
      assert.deepEqual([(await commands("StartChatLinkOnly")).length, (await read("copied")).length], [1, 1]);
    }
  });

  await t.test("coming back neither copies nor forgets what was copied", async () => {
    await both();
    await backToFirst();
    assert.equal((await read("copied")).length, 2);
    assert.equal(await hint(), copied);
  });

  await t.test("words that were taken back are not said to be waited for", async () => {
    await start();
    await known("first-chat", "first-chat");
    assert.equal(await hint(), copied);
    await emit("LinkDisconnected", "first-chat", "first-chat");
    assert.equal(await hint(), "粘贴给 Claude Code 或 Codex，让它加入。");
    await tap("#copy-ai");
    assert.equal((await read("copied")).length, 2);
    assert.equal(await hint(), copied);
  });
});

test("native chat: drafts and invitations", { timeout: 60000 }, async t => {
  const { back, read, frame, tap, key, type, cdp, enter, commands, visible, run,
    event, emit, mount, resume, made, known, deliverFirst, firstMessage, speech, newDraft } = await chat(t);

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
      assert.equal(await visible("#more"), false);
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
    await type("private");
    await enter();
    await type("draft");
    await resume();
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
    await tap("#history");
    await tap("#rooms button");
    assert.equal(await read("editor.value"), "");
    await tap("#new-chat");
    assert.equal(await read("editor.value"), "draft");
    assert(await visible("#history"));
    assert(!await visible("#new-chat"));
    await tap("#invite");
    const [[task, request]] = await commands("StartChatLinkOnly");
    assert.equal(task, "");
    await made("new", request);
    assert.deepEqual(await commands("SendMessage"), []);
    assert(await visible("#new-chat"));
    await tap("#new-chat");
    assert.match(await read("document.querySelector('#messages').innerText"), /private/);
  });

  await t.test("landscape phones keep New chat in the list and the same size desktop keeps the shortcut", async () => {
    await mount({ width: 844 });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, mobile: true, deviceScaleFactor: 3 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await resume();
      await type("old draft");
      await newDraft(true);
      assert.equal(await read("editor.value"), "");
      await tap("#history", null, 8, true);
      await tap("#rooms button", null, 8, true);
      assert.equal(await read("editor.value"), "old draft");
      assert.deepEqual(await commands("SendMessage"), []);
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
    await frame();
    assert(await visible("#new-chat"));
  });

  await t.test("even a blank invitation explains who can read the chat before joining", async () => {
    for (const [width, lang] of [[320, "zh"], [390, "zh-TW"], [1280, "en"], [320, "ja"], [390, "ko"]]) {
      await mount({ width, lang, joining: true });
      await emit("LinkOpened", { channel_id: "b", name: "", task: "", ai: "" });
      await run("chat.ready()");
      assert(await visible("#offer #join-note"));
      const note = await read("document.getElementById('join-note').innerText");
      assert.match(note, /AI/);
      if (lang === "zh") assert.match(note, /不用注册.*直接回复.*双方和加入的 AI.*普通消息/);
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
    assert(await visible("#chat-help summary"));
    const expanded = () => read("document.querySelector('#chat-help details').open");
    assert.equal(await expanded(), false);
    await tap("#chat-help summary");
    assert.equal(await expanded(), true);
    const preview = () => read("document.querySelector('#chat-help details p').innerText");
    assert.equal(await preview(), "<b>first</b>");
    await emit("HydrateLink", myAI);
    assert.equal(await expanded(), true);
    assert.equal(await preview(), "<b>first</b>");
    await emit("HydrateChannel", channel("old", "peer"));
    assert(!await visible("#chat-help details"));
  });

  await t.test("an ended chat opens a separate draft without sending or copying", async () => {
    for (const width of [390, 1280]) {
      await mount({ width });
      await resume();
      await tap("#ime");
      await type("for this chat only");
      await emit("HydrateChannel", { ...channel("old", "peer"), can_send: false, over: { t: "Over" } });
      assert.equal(await read("document.querySelector('#chat-help button').innerText"), "新聊天");
      await tap("#chat-help button");
      assert(await visible("#invite"));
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
      first.dispatchEvent(click());
      document.querySelector("#chat-help button").click();
      open().dispatchEvent(click());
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
      const click = selector => document.querySelector(selector).dispatchEvent(new MouseEvent("click", {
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

  await t.test("a press held across closing and reopening cannot join a chat", async () => {
    await mount();
    await run(`
      chat.ready();
      document.querySelector("#brand").click();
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
      offer.querySelector("summary").dispatchEvent(new MouseEvent("click", p));
      join.dispatchEvent(new MouseEvent("click", p));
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

  await t.test("the invitation makes room for Join when text is enlarged", async () => {
    await mount({ width: 390, lang: "en", joining: true });
    await run('document.documentElement.style.fontSize = "32px"');
    await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "Shall we look at the new samples on Friday afternoon?", ai: "Codex" });
    await run("chat.ready()");
    const [top, close, bottom, height] = await read(`(() => {
      const bounds = id => document.getElementById(id).getBoundingClientRect();
      return [bounds("dialog-title").top, bounds("dialog-close").bottom,
        document.activeElement.getBoundingClientRect().bottom, innerHeight];
    })()`);
    assert(top >= close, "the heading clears the close button");
    assert(bottom <= height, `Join reaches ${bottom} in a ${height}px viewport`);
    await tap("#chat-dialog.join button.primary", null, 8, true);
    assert.deepEqual(await commands("EnterByLink"), [[1]]);
    assert(await read("document.activeElement === editor"));
  });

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

  const joinStatus = () => read('document.querySelector("#chat-help [role=status]")?.innerText');
  await t.test("only the answer to this try to join counts, and a failed one can be tried again", async () => {
    await mount({ width: 390, joining: true });
    await emit("LinkOpened", { channel_id: "b", name: "Maya", task: "", ai: "" });
    await run("chat.ready()");
    const answer = (request, t, ...a) => emit("LinkPreview", request, { t, a });
    const retry = "#chat-help .primary";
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
      assert(!await visible("#chat-help .primary"));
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
    assert(!await visible("#chat-help .primary"));
    assert(!await visible("#offer"));
  });

  await t.test("candidate confirmation and a lock leave the composer alone", async () => {
    await mount();
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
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
    await tap("#copy-ai");
    await run("chat.ready()");
    const [[, request, card]] = await commands("StartChatLinkOnly");
    await made("a", request);
    await known("a");
    await tap("#copy-ai");
    assert.deepEqual(await commands("WordsFor"), [[card], ["a"]]);
    assert.deepEqual(await read("copied"), ["instructions", "instructions"]);
    assert.deepEqual(await speech("#copy-ai"), ["再复制一次", "复制指令给我的 AI"]);
    assert(await visible("#intro"));
    assert(!await visible("#more"));
    assert(!await visible("#new-chat"));
  });

  await t.test("instructions nobody pressed for in this chat stay off the clipboard", async () => {
    await mount();
    await emit("HydrateChannel", channel("old"));
    await emit("GoOnWith", "old");
    await run("gives = () => {}; chat.ready()");
    await tap("#copy-ai");
    await tap("#new-chat");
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
    assert.deepEqual(await commands("ChatUp"), [["old"], [""]]);
    await tap("#rooms button");
    assert.equal(await read("editor.value"), "draft");
    assert.deepEqual(await read("history.state"), { mlChat: 1 });
  });

  for (const width of [320, 390, 568, 1280]) {
    await t.test("the invitation stays under a press across room creation at " + width, async () => {
      await mount({ width });
      if (width === 568) {
        await cdp("Emulation.setDeviceMetricsOverride", { width, height: 320, mobile: true, deviceScaleFactor: 3 });
      }
      await run("chat.ready()");
      await read(`window.invitation = document.getElementById("invite");
        window.caption = invitation.querySelector("span").firstChild; true`);
      const rect = () => read(`(() => {
        const button = document.getElementById("invite");
        const { x, y, width, height } = button.getBoundingClientRect();
        return [x, y, width, height, invitation === button, caption === button.querySelector("span").firstChild];
      })()`);
      const initial = await rect();
      assert.equal(await read("editor.placeholder"), "先发一句，邀请里可预览");
      assert.equal(await read("invitation.querySelector('svg').getBoundingClientRect().width > 0"), width >= 768);
      assert.equal(await read("caption.data"), width < 768 ? "邀请对方" : "先邀请对方");
      assert.deepEqual(await speech("#invite"), [await read("caption.data"), "复制链接给对方"]);
      assert.deepEqual(await speech("#copy-ai"), width < 768
        ? ["复制给我的 AI", "复制指令给我的 AI"] : ["复制指令给我的 AI", undefined]);
      await type("one");
      await enter();
      assert.equal(await read("editor.placeholder"), "发消息");
      assert.deepEqual(await rect(), initial);
      const [[, request]] = await commands("StartChatLinkOnly");
      await run('link = "link"');
      await tap("#invite", async () => {
        await made("a", request);
        await event({ t: "HydrateMessage", previous: -1, position: 0, a: [{
          channel_id: "a", seq: "1", row: "0", note: { t: "Said", a: [] },
          shown_body: "one", author: "Lin", mine: true, agent: false, sent_at_ms: "500",
        }] });
        assert.deepEqual(await rect(), initial);
        assert.equal(await visible("#split"), false);
      }, 8, width === 390);
      assert.deepEqual(await commands("LinkFor"), [["a"]]);
      assert.deepEqual(await read("copied"), ["link"]);
      assert.deepEqual(await speech("#invite"), width < 768
        ? ["再复制链接", "复制链接给对方"] : ["再复制一次链接", undefined]);
      assert.deepEqual(await speech("#copy-ai"), width < 768
        ? ["复制给我的 AI", "复制指令给我的 AI"] : ["接入我的 AI", "复制指令给我的 AI"]);
      if (width < 768) {
        const bounds = async () => {
          const [link, button, icon, text] = await read(`["#invite", "#copy-ai", "#copy-ai svg", "#copy-ai span"].map(s => {
            const r = document.querySelector(s).getBoundingClientRect();
            return [r.x, r.y, r.width, r.height];
          })`);
          assert.equal(text[0] - icon[0] - icon[2], 6);
          assert(Math.abs(icon[0] + text[0] + text[2] - 2 * button[0] - button[2]) < 1);
          return [link, button];
        };
        const buttons = await bounds();
        await tap("#copy-ai", null, 8, true);
        await known("a");
        assert.deepEqual(await speech("#invite"), ["再复制链接", "复制链接给对方"]);
        assert.deepEqual(await speech("#copy-ai"), ["再复制给 AI", "复制指令给我的 AI"]);
        assert.deepEqual(await bounds(), buttons);
        await tap("#copy-ai", null, 8, true);
        assert.deepEqual(await read("copied"), ["link", "instructions", "instructions"]);
        await run('link = "new link"');
        await tap("#invite", null, 8, true);
        assert.deepEqual(await commands("LinkFor"), [["a"], ["a"]]);
        assert.deepEqual(await read("copied"), ["link", "instructions", "instructions", "new link"]);
        assert.deepEqual(await bounds(), buttons);
      }
    });
  }

  await t.test("desktop invite captions stay beside the icon without moving More", async () => {
    const bounds = async () => {
      const [gap, center, ...buttons] = await read(`(() => {
        const button = document.querySelector("#invite");
        const icon = button.querySelector("svg").getBoundingClientRect();
        const range = document.createRange();
        const label = [...button.querySelectorAll("span")].find(s => getComputedStyle(s).visibility === "visible");
        range.selectNodeContents(label);
        const text = range.getBoundingClientRect();
        const rect = button.getBoundingClientRect();
        const more = document.querySelector("#more").getBoundingClientRect();
        return [text.left - icon.right, icon.left + text.right - rect.left - rect.right,
          rect.x, rect.width, more.x, more.width];
      })()`);
      assert.equal(gap, 6);
      assert(Math.abs(center) < 1);
      return buttons;
    };
    for (const lang of ["en", "ko"]) {
      await firstMessage(1024, lang);
      assert(await visible("#more"));
      const before = await bounds();
      await tap("#invite");
      assert.deepEqual(await bounds(), before);
      await emit("HydrateLink", myAI);
      await run('link = "again"');
      await tap("#invite");
      await tap("#more", async () => assert.deepEqual(await bounds(), before), 4);
      assert(await visible("#chat-dialog"));
      assert.deepEqual(await read("copied"), ["link", "again"]);
    }
  });

  await t.test("a desktop press on the first AI caption survives room creation", async () => {
    await mount();
    await run("chat.ready()");
    await read(`window.aiButton = document.getElementById("copy-ai");
      window.aiCaption = aiButton.querySelector("span").firstChild; true`);
    const target = () => read(`(() => {
      const node = document.getElementById("copy-ai");
      const { x, y, width, height } = node.getBoundingClientRect();
      const caption = node.querySelector("span").firstChild;
      return [x, y, width, height, node === aiButton, caption === aiCaption, caption.data];
    })()`);
    const initial = await target();
    assert.deepEqual(initial.slice(3), [36, true, true, "复制指令给我的 AI"]);
    await type("one");
    await enter();
    await type("draft");
    assert.deepEqual(await target(), initial);
    const [[, request]] = await commands("StartChatLinkOnly");
    await tap("#copy-ai span", async () => {
      await deliverFirst(request, "one");
      assert.deepEqual(await target(), initial);
      assert.deepEqual(await commands("WordsFor"), []);
    });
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
  const { mount, resume, run, read, emit, type, enter, key, tap, back, cdp, frame, network, commands, visible } = await chat(t);
  const reply = (request, t, ...a) => emit("LinkPreview", request, { t, a });
  const attempt = async () => (await commands("EnterByLink")).at(-1)[0];
  const open = async (id = "new") => {
    await run("chat.opening()");
    await emit("LinkOpened", { channel_id: id, name: "Lin", task: "Friday?", ai: "" });
  };
  const editor = () => read("[editor === document.querySelector('#ime'), editor === document.activeElement, editor.value, editor.selectionStart]");
  const messages = async () => (await commands("SendMessage")).map(([id, , text]) => [id, text]);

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
    assert.match(await read("document.querySelector('#chat-help').innerText"), /Offline/);
    await emit("HydrateChannel", channel("new", "peer"));
    await enter();
    await tap("#chat-help .primary");
    const retry = await attempt();
    assert(retry > first);
    await reply(first, "SelectChannel", "new");
    await emit("SelectChannel", "new");
    assert(await visible("#chat-help button"));
    await reply(retry, "SelectChannel", "new");
    assert.deepEqual(await commands("EnterByLink"), [[first], [retry]]);
    assert.deepEqual(await messages(), []);
    assert.deepEqual(await editor(), [true, true, restored, restored.length]);
    await enter();
    assert.deepEqual(await messages(), [["new", restored.trim()]]);
    await tap("#history");
    await tap("#rooms button:not([aria-current])");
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
    await tap("#chat-help button");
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
    assert.equal(await read("document.querySelector('#chat-help [role=status]').innerText"), text);
    assert(!await visible("#chat-help .primary"));
    assert.equal(await read("editor.value"), "unsent");
    await tap("#chat-help button");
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
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 375, mobile: true, deviceScaleFactor: 3 });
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
    assert(await visible("#chat-help .primary"));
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
    await tap("#chat-help button");
    await tap("#history");
    await tap("#rooms button:not([aria-current])");
    assert.equal(await read("editor.value"), "private");
  });

  await t.test("an existing destination draft survives a new one and a room switch", async () => {
    await mount();
    await resume();
    await type("saved");
    await tap("#new-chat");
    await open("old");
    await enter();
    await type("new draft");
    await reply(await attempt(), "SelectChannel", "old");
    await tap("#new-chat");
    await tap("#history");
    await tap("#rooms button");
    assert.equal(await read("editor.value"), "new draft");
    await enter();
    assert.deepEqual(await messages(), [["old", "new draft"]]);
    assert.equal(await read("editor.value"), "saved");
  });
});

test("the desktop header names the available action for human remarks", async t => {
  const { mount, resume, emit, say, tap, enter, run, read, frame, speech, visible } = await chat(t);
  const check = async text => {
    assert.equal(await read('document.querySelector("#split").innerText'), text);
    assert.deepEqual(await speech("#split"), [text, undefined]);
  };
  for (const width of [999, 1000]) {
    await mount({ width });
    await resume();
    await emit("HydrateLink", myAI);
    await emit("HydrateLink", { ...theirAI, owner: "Maya" });
    await say("1", 0);
    await say("2", 1, true);
    if (width === 999) {
      await check("查看双方发言");
      await tap("#split");
      assert(await visible("#messages dialog[open]"));
    } else {
      await check("收起双方发言");
      await tap("#split");
      await check("展开双方发言");
      assert(!await visible(".msg-left .msg-human"));
      await enter();
      await frame(); // The transcript paints on the frame after the header changes.
      await check("收起双方发言");
      assert(await visible(".msg-left .msg-human"));
      await run('document.documentElement.style.fontSize = "200%"');
      assert(await read(`(() => {
        const owner = document.querySelector("#chat-agents .agent-name span");
        return owner.clientWidth >= owner.scrollWidth;
      })()`), "enlarging the text still leaves room for both names");
      await emit("LinkDisconnected", "old", "R");
      await emit("LinkDisconnected", "old", "L");
      assert(await read(`(() => {
        const r = document.querySelector("#chat-title").getBoundingClientRect();
        return Math.abs(r.x + r.width / 2 - innerWidth / 2) < 1;
      })()`), "the person's name stays centered when both AIs leave");
    }
  }
});

test("native chat: AI activity and permissions", { timeout: 60000 }, async t => {
  const { read, frame, tap, type, cdp, enter, key, back, network, commands, visible, run,
    event, emit, say, mount, resume, speech, firstMessage } = await chat(t);

  const status = () => read("document.querySelector('#chat-agents')?.innerText || ''");
  const dots = () => read(`[...document.querySelectorAll("#chat-agents .online:not([hidden])")]
    .map(dot => dot.nextElementSibling.textContent)`);
  await t.test("show the AI joining, not a claim about what the model is doing", async () => {
    for (const width of [390, 1280]) {
      await firstMessage(width, "zh");
      assert.match(await read("document.getElementById('chat-foot').innerText"), /对方加入后就能看到/);
      const top = () => read("document.querySelector('.msg-center .msg-words').getBoundingClientRect().top");
      const first = await top();
      await tap("#copy-ai");
      await emit("HydrateLink", { ...myAI, state: "WaitingRedeem" });
      assert.match(await read("document.querySelector('#ai-hint').innerText"), /等你的 AI 进来/);
      assert.doesNotMatch(await read("document.getElementById('chat-foot').innerText"), /对方加入后就能看到/);
      await emit("HydrateLink", { ...myAI, state: "PendingAdmit" });
      assert(!await visible("#copy-ai"));
      assert(!await visible("#chat-agents"));
      await emit("LinkAdmitted", "old", "L");
      assert(!await visible("#chat-help"));
      assert.equal(await read("editor.placeholder"), "发消息", "my AI joining does not add a second side");
      assert.equal(await top(), first, "the AI's arrival keeps the first message still");
      assert.equal((await status()).trim(), "我的 AI");
      assert.match(await read("document.getElementById('chat-note').innerText"), /我的 AI 已加入/);
      assert(!await visible("#chat-agents .online:not([hidden])"));
      const activity = () => speech("#chat-agents .online", "image");
      assert.equal(await activity(), undefined);
      await emit("ChatHere", "old", [], [["L", "Listens"]]);
      assert.equal(await status(), "我的 AI");
      assert.deepEqual(await dots(), ["我的 AI"]);
      assert.deepEqual(await activity(), ["最近有活动", undefined]);
      await type("next");
      await enter();
      assert(!await visible(".msg-working"), "sending isn't proof that an AI has picked it up");
      await emit("ChatHere", "old", [], [["L", "Works"]]);
      await frame();
      assert.equal(await status(), "我的 AI");
      assert.deepEqual(await dots(), ["我的 AI"]);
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
      assert.deepEqual(await dots(), ["我的 AI"]);
      await emit("ChatHere", "old", [], [["L", "Away"]]);
      assert.deepEqual(await dots(), []);
      assert.equal(await status(), "我的 AI");
      assert(!await visible("#chat-note"), "the arrival does not outlive the connection");
      assert(await visible("#chat-help button"));
      await emit("LinkDisconnected", "old", "L");
      assert(!await visible("#chat-agents"));
      assert(await visible("#copy-ai"));
    }
  });

  await t.test("the other person has a name and a live indicator before their first remark", async () => {
    await mount();
    await resume();
    await emit("HydrateLink", myAI);
    await event({ t: "HydrateMessage", previous: -1, position: 0, a: [{
      channel_id: "old", seq: "1", row: "0", note: { t: "Said", a: [] },
      author: "Lin", shown_body: "check this", mine: true, agent: false, sent_at_ms: "100",
    }] });
    await say("2", 1, true);
    await emit("ChatHere", "old", ["peer"], [["L", "Listens"]]);
    const heading = ".msg-left .msg-title";
    assert(!await visible("#chat-title"));
    assert(await visible(heading + ".msg-online"));
    assert.deepEqual(await speech(heading, "heading"), ["Maya 在线", undefined]);
    assert(!await visible(".msg-left .msg-scroll"), "no empty focusable list");
    const side = () => read('document.querySelector(".msg-left .msg-title").getBoundingClientRect().x');
    const x = await side();
    await emit("ChatHere", "old", [], [["L", "Listens"]]);
    assert(await visible(heading));
    assert(!await visible(heading + ".msg-online"));
    assert.deepEqual(await speech(heading, "heading"), ["Maya", undefined]);
    await tap("#split");
    assert(!await visible(heading));
    assert(await visible("#chat-title"));
    await tap("#split");
    await emit("ChatHere", "old", ["peer"], [["L", "Listens"]]);
    await say("3", 2);
    assert(await visible(".msg-left .msg-human"));
    assert.equal(await side(), x);
    assert(await visible(heading + ".msg-online"));
    await event({ t: "HydrateMessage", previous: 2, position: 2, a: [{
      channel_id: "old", seq: "3", row: "0", visible: false, note: { t: "Said", a: [] },
    }] });
    assert(await visible(heading + ".msg-online"));
    assert(!await read('document.querySelector(".msg-left .msg-human")'));
    assert(!await visible(".msg-icon"), "a withdrawn remark leaves no scroll gap");
  });

  await t.test("an offline browser hides presence before the socket reports a loss", async () => {
    await mount({ width: 390 });
    await resume();
    await emit("HydrateLink", myAI);
    await emit("HydrateLink", theirAI);
    await emit("ChatHere", "old", ["peer"], [["R", "Listens"]]);
    await emit("ChatHere", "old", ["peer"], [["R", "Works"], ["L", "Away"]]);
    await type("draft");
    assert.deepEqual(await dots(), ["Maya 的 AI"]);
    assert(await visible(".msg-working"));
    assert(await visible("#chat-help button"));
    const peerDot = () => read("getComputedStyle(document.querySelector('#chat-title .online')).visibility");
    assert.equal(await peerDot(), "visible");
    try {
      await network(true);
      await frame();
      assert.equal(await read("navigator.onLine"), false);
      assert.deepEqual(await dots(), []);
      assert.match(await status(), /Maya 的 AI[\s\S]*我的 AI/);
      assert(!await visible(".msg-working"));
      assert(!await visible("#chat-help button"));
      assert.equal(await peerDot(), "hidden");
      await emit("WsConnectionState", false);
    } finally {
      await network(false);
    }
    await frame();
    assert.deepEqual(await dots(), []);
    await emit("ChatHere", "old", [], [["L", "Listens"]]);
    await emit("WsConnectionState", true);
    assert.deepEqual(await dots(), ["我的 AI"]);
    assert(!await visible(".msg-working"));
    assert.equal(await read("editor.value"), "draft");
  });

  await t.test("the two AIs report separately even when presence precedes the roster", async () => {
    for (const width of [320, 1280]) {
      await mount({ width });
      await resume();
      await emit("ChatHere", "old", ["peer"], [["R", "Works"], ["L", "Listens"]]);
      assert(!await visible("#chat-agents"));
      await emit("HydrateLink", theirAI);
      await emit("HydrateLink", myAI);
      assert.deepEqual(await dots(), ["Maya 的 AI", "我的 AI"]);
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
      assert.deepEqual(await dots(), ["Maya 的 AI", "我的 AI"]);
      await emit("WsConnectionState", false);
      assert.deepEqual(await dots(), []);
      await emit("WsConnectionState", true);
      await emit("ChatHere", "old", [], [["R", "Away"]]);
      assert.match(await status(), /Maya 的 AI[\s\S]*我的 AI/);
      assert.deepEqual(await dots(), []);
      assert.doesNotMatch(await status(), /已加入/);
      await emit("HydrateLink", { ...theirAI, agent_label: "Claude", label: "Maya 的 AI" });
      assert.match(await status(), /Maya 的 AI[\s\S]*我的 AI/);
      assert.deepEqual(await dots(), []);
      assert(!await visible("#chat-help button"), "only the owner can recall an AI");
      await emit("ChatHere", "old", [], []);
      assert.deepEqual(await dots(), []);
      await emit("HydrateChannel", { ...channel("old", "peer"), can_send: false, over: { t: "ILeft" } });
      assert(!await visible("#chat-agents"));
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
      assert.deepEqual(await dots(), [owner + suffix, mine]);
      assert.deepEqual(await read(`[...document.querySelectorAll(".msg-working")].map(row =>
        [row.textContent, row.scrollWidth <= row.clientWidth + 1])`), [[owner + suffix, true], [mine, true]]);
      const geometry = await read(`(() => {
        const [peer, me] = document.querySelectorAll("#chat-agents bdi");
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
    assert.equal(await title(), "Ada 的 AI · Codex");
    assert.equal(await read('document.querySelector("#dialog-body .danger").textContent'), "移出 Ada 的 AI");
    await tap("#dialog-body .danger");
    await tap(".choices .danger", () => rename("Lin"));
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert.equal(await read('document.querySelector("#dialog-body strong").textContent'), "Lin 的 AI · Codex");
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
      assert.equal(await read("document.querySelector('#dialog-body strong').textContent"), "Maya 的 AI · Claude");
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
      assert.equal(await read("document.querySelector('#dialog-body strong').textContent"), "我的 AI · Claude");
      await tap(".choices .danger");
      assert.deepEqual(await commands("DisconnectLink"), [["old", "L"]]);
    }
  });
});

test("native chat: confirmations", { timeout: 60000 }, async t => {
  const { read, frame, tap, type, cdp, enter, key, commands, visible, run, event, emit, say, mount, resume } = await chat(t);

  await t.test("ending a chat requires confirming the name now shown, even before the next paint", async () => {
    await mount({ width: 1280 });
    await resume();
    await tap("#more");
    await tap(".exit");
    const name = () => read('document.querySelector("#dialog-body strong").textContent');
    assert.equal(await name(), "Maya");
    const renamed = { ...channel("old", "peer"), peer_display_name: "Lin" };
    await run(`chat.receive({ t: "HydrateChannel", a: [${JSON.stringify(renamed)}] });
      document.querySelector(".choices .danger").click()`);
    assert.deepEqual(await commands("RemovePerson"), []);
    assert.equal(await name(), "Lin");
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await tap(".choices .danger", () => emit("HydrateChannel", channel("old", "peer")));
    assert.deepEqual(await commands("RemovePerson"), []);
    assert.equal(await name(), "Maya");
    await tap(".choices .danger");
    assert.deepEqual(await commands("RemovePerson"), [["old", "peer"]]);
  });

  await t.test("a touch finishing on a replacement warning cannot answer it", async () => {
    const touch = (selector, change) => tap(selector, change, null, true);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await mount({ width: 320 });
      await resume();
      await emit("HydrateLink", { ...theirAI, may_remove: true });
      const held = async (change, command) => {
        await touch(".choices .danger", change);
        assert.deepEqual(await commands(command), []);
        assert.equal(await read("document.activeElement.textContent"), "取消");
        await enter();
        assert.deepEqual(await commands(command), []);
        assert(!await visible("#chat-dialog"));
      };
      await touch("#more");
      await touch(".member");
      await touch(".managing .danger");
      await held(() => emit("HydrateLink", { ...theirAI, may_remove: true, owner: "Lin", label: "Lin 的 AI" }),
        "DisconnectLink");
      await touch("#more");
      await touch(".exit");
      await held(() => emit("HydrateChannel", { ...channel("old", "peer"), peer_display_name: "Lin" }),
        "RemovePerson");
      await emit("KeptElsewhere", true);
      await touch("#history");
      await touch("#profile");
      await touch("#dialog-body .danger");
      await held(() => emit("KeptElsewhere", false), "ClearLocalChats");
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });

  await t.test("a repeated tap cannot answer the confirmation it just opened", async () => {
    await mount({ width: 320 });
    await resume();
    await tap("#more");
    assert(await visible(".exit"));
    // At large text sizes the new button can be under the same finger.
    // Replay both native click counts, including a touch adjusted to the
    // edge of the replacement button. Keep this independent of font metrics.
    await run(`
      window.clickAt = (selector, y, detail = 1) => {
        const button = document.querySelector(selector);
        button.focus();
        button.dispatchEvent(new PointerEvent("click", {
          bubbles: true, clientX: 160, clientY: y, pointerType: "touch", detail,
        }));
      };
      clickAt(".exit", 523);
      clickAt(".choices .danger", 516);
      if (document.querySelector(".choices .danger")) clickAt(".choices .danger", 523, 3);
    `);
    assert.deepEqual(await commands("RemovePerson"), []);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await enter();
    assert(!await visible("#chat-dialog"));
    await tap("#more");
    await run('clickAt(".exit", 523); clickAt(".choices .danger", 340)');
    assert.deepEqual(await commands("RemovePerson"), [["old", "peer"]]);
  });

  await t.test("a repeated tap on the backdrop keeps the new question open", async () => {
    await mount({ width: 390 });
    await resume();
    await tap("#more");
    // On a phone the menu sits at the bottom, but the question is centred.
    // The second tap can now land outside it, with a new click count.
    await run(`
      const box = document.querySelector(".exit").getBoundingClientRect();
      window.pressAt = (x, y) => document.elementFromPoint(x, y).dispatchEvent(
        new PointerEvent("click", { bubbles: true, clientX: x, clientY: y, detail: 1 }));
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      pressAt(x, y);
      document.activeElement.blur();
      pressAt(x, y);
      document.activeElement.blur();
      pressAt(x, y);
    `);
    assert(await visible(".confirm .choices"));
    assert.deepEqual(await commands("RemovePerson"), []);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await run("pressAt(16, 16)");
    assert(!await visible("#chat-dialog"));
    assert.deepEqual(await commands("RemovePerson"), []);
  });

  await t.test("a dismissed answer cannot act on a later confirmation", async () => {
    await mount();
    await resume();
    await emit("HydrateLink", { ...theirAI, may_remove: true });
    await tap("#more");
    await tap(".member");
    await tap(".managing .danger");
    await run('window.previous = document.querySelector(".choices .danger")');
    await enter();
    await tap("#more");
    await tap(".exit");
    await run("previous.click()");
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert(await visible(".choices .danger"));
    await run('document.querySelector(".choices .danger").click()');
    assert.deepEqual(await commands("RemovePerson"), [["old", "peer"]]);
  });

  await t.test("a late absence or loss of permission cannot retarget a press", async () => {
    await mount({ width: 390 });
    await resume();
    await emit("HydrateLink", { ...myAI, may_remove: true });
    await emit("HydrateLink", theirAI);
    await emit("HydrateLink", { ...myAI, link_id: "hidden", visible: false, may_remove: true });
    await emit("HydrateLink", { ...myAI, link_id: "app", is_app_link: true, may_remove: true });
    await say("1", 0);
    await tap("#more");
    const mine = "#dialog-body .member:nth-child(2)";
    assert.deepEqual(await read('[...document.querySelectorAll(".member")].map(b => b.disabled)'), [true, false]);
    await emit("ChatHere", "old", [], [["L", "Works"]]);
    assert(await read(`!document.querySelector("${mine} i").hidden`));
    await tap(mine, () => emit("LinkDisconnected", "old", "L"));
    assert(await visible("#show-people"));
    assert(await read(`document.querySelector("${mine}").disabled`));
    assert.deepEqual(await commands("DisconnectLink"), []);
    await tap("#dialog-close");
    await tap("#more");
    assert.deepEqual(await read('[...document.querySelectorAll(".member bdi")].map(b => b.textContent)'), ["Maya 的 AI"]);
    await tap("#dialog-body .exit");
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await enter();
    assert.deepEqual(await commands("RemovePerson"), []);
    await tap("#more");
    await tap("#dialog-body .exit");
    await emit("HydrateChannel", { ...channel("old", "peer"), may_remove: false });
    await tap(".choices .danger");
    assert.deepEqual(await commands("RemovePerson"), []);
  });

  await t.test("reconnection and revoked permission while confirming an AI change", async () => {
    await mount();
    await resume();
    const link = { channel_id: "old", link_id: "L", owner_is_me: true,
      state: "Connected", agent_label: "Codex", may_remove: true, number: "testroom", call_back: "return" };
    await emit("HydrateLink", link);
    await emit("ChatHere", "old", ["peer"], [["L", "Away"]]);
    const online = () => read("getComputedStyle(document.querySelector('#chat-title i')).visibility");
    assert.equal(await online(), "visible");
    await emit("WsConnectionState", false);
    assert.equal(await online(), "hidden");
    assert(!await visible("#chat-help button"));
    await emit("WsConnectionState", true);
    await emit("HydrateLink", { ...link, call_back: "updated" });
    await tap("#chat-help button");
    assert.deepEqual(await read("copied"), ["updated"]);
    const note = () => read("document.querySelector('#chat-note').innerText");
    assert.equal(await note(), "已复制，粘贴给原来的 AI");
    await tap("#more");
    await tap("#dialog-body .member");
    assert.equal(await read("document.querySelector('#dialog-body button').textContent"), "叫它回来");
    await emit("HydrateLink", { ...link, call_back: "latest" });
    await tap("#dialog-body button:first-child");
    assert.deepEqual(await read("copied"), ["updated", "latest"]);
    assert.equal(await note(), "已复制，粘贴给原来的 AI");
    assert(!await visible("#chat-dialog"));
    await tap("#more");
    await tap("#dialog-body .member");
    await emit("ChatHere", "old", ["peer"], [["L", "Listens"]]);
    assert(await read('document.querySelector("#dialog-body button").disabled'));
    await tap("#dialog-body button:nth-child(2)");
    await emit("HydrateLink", { ...link, may_remove: false });
    await tap(".choices .danger");
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert(!await visible("#chat-dialog"));
    assert.deepEqual(await read("copied"), ["updated", "latest"]);
  });

  await t.test("changing the AI copies words for another one in the same press, and leaves the one there without them", async () => {
    await mount();
    await resume();
    await emit("HydrateLink", { ...myAI, may_remove: true });
    const change = async () => {
      await tap("#more");
      await tap("#dialog-body .member");
      await tap("#dialog-body button:first-child");
      await tap(".choices .danger");
    };
    await run('window.yes = gives; gives = ({ a: [place] }) => chat.receive({ t: "GivesNot", a: [place, "WordsOf", "", "try later"] })');
    await change();
    assert.deepEqual(await read("copied"), []);
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert.equal(await read("document.querySelector('#chat-note').innerText"), "try later");
    await run('gives = cmd => { yes({ t: cmd.t, a: cmd.a }); }');
    await change();
    assert.deepEqual(await read("[copied, activeCopy]"), [["instructions"], true]);
    assert.deepEqual(await commands("DisconnectLink"), [["old", "L"]]);
    await emit("LinkDisconnected", "old", "L");
    assert(await visible("#copy-ai"));
    assert.deepEqual(await read("copied"), ["instructions"]);
  });

  await t.test("an expired invitation still permits leaving when the room allows it", async () => {
    await mount({ width: 390 });
    await resume();
    const expired = { ...channel("old"), can_send: false, over: { t: "LinkRanOut" } };
    await emit("HydrateChannel", expired);
    await tap("#more");
    await tap("#dialog-body .exit");
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await enter();
    assert.deepEqual(await commands("LeaveChat"), []);
    await tap("#more");
    await tap("#dialog-body .exit");
    await tap(".choices .danger");
    assert.deepEqual(await commands("LeaveChat"), [["old"]]);
    await emit("HydrateChannel", { ...expired, may_leave: false, over: { t: "ILeft" } });
    assert(!await visible("#more"), "no empty menu");
  });

  await t.test("privacy distinguishes shared messages, private replies and copies on other devices", async () => {
    for (const safari of [false, true]) {
      await mount({ width: 390, safari });
      await resume();
      await emit("KeptElsewhere", true);
      await tap("#history");
      await tap("#profile");
      await tap("#dialog-body button.primary + button");
      assert.equal(await read('document.getElementById("dialog-title").innerText'), "隐私说明");
      const text = await read('document.getElementById("dialog-body").innerText');
      assert.match(text, /清除浏览器数据.*其他设备/);
      assert.equal(text.includes("七天"), safari);
      assert.match(text, /双方和加入的 AI 都能看到普通消息/);
      assert.match(text, /对方和对方的 AI 看不到内容/);
      assert.match(text, /可能知道.*私下/);
      assert.match(text, /服务器看不到消息内容.*连了几台设备.*什么时候连的/);
    }
  });

  await t.test("a repeated click cannot retry or force clearing after a failure", async () => {
    for (const force of [false, true]) {
      await mount({ width: 390 });
      await resume();
      await type("keep this");
      await tap("#history");
      await tap("#profile");
      await tap("#dialog-body .danger");
      await run(`
        const click = b => {
          b.focus();
          b.dispatchEvent(new MouseEvent("click", {
            bubbles: true, clientX: 44, clientY: 802, detail: 1,
          }));
        };
        click(document.querySelector(".choices .danger"));
        chat.receive({ t: "ClearChatsFailed", a: ["Offline"], retry_force: false, can_force: ${force} });
        window.retry = document.querySelector("#dialog-body .${force ? "danger" : "primary"}");
        click(retry);
      `);
      assert.deepEqual(await commands("ClearLocalChats"), [[false]]);
      assert.equal(await read("document.activeElement.id"), "dialog-close");
      await enter();
      assert(!await visible("#chat-dialog"));
      await run("retry.click()");
      assert.deepEqual(await commands("ClearLocalChats"), [[false]]);
      assert.equal(await read("editor.value"), "keep this");
    }
  });

  await t.test("only Pion authorizes clearing after a failure", async () => {
    await mount();
    await resume();
    await type("kept until cleared");
    await tap("#history");
    await tap("#profile");
    await tap("#dialog-body .danger");
    await tap(".choices .danger");
    const failure = { t: "ClearChatsFailed", a: ["short"], clear_text: "detail",
      retry_force: false, can_force: false };
    await event(failure);
    assert.equal(await read("document.querySelector('#dialog-body p').textContent"), "detail");
    assert.equal(await read("editor.value"), "kept until cleared");
    assert(!await visible("#dialog-body .danger"));
    await tap("#dialog-body .primary");
    await event({ ...failure, can_force: true });
    // Its center can replace Retry under the pointer. Choose a different
    // spot on Clear anyway, then go back to the center for the last retry.
    await tap("#dialog-body .danger", null, 56);
    await event({ ...failure, retry_force: true });
    await tap("#dialog-body .primary");
    assert.deepEqual(await commands("ClearLocalChats"), [[false], [false], [true], [true]]);
    await emit("LocalChatsCleared");
    assert.equal(await read("editor.value"), "");
    assert(!await visible("#history"));
    assert(await visible("#brand"));
  });

  await t.test("what another device of theirs has as well is not said to be gone", async () => {
    for (const elsewhere of [false, true]) {
      await mount();
      await resume();
      if (elsewhere) await emit("KeptElsewhere", true);
      await tap("#history");
      await tap("#profile");
      await tap("#dialog-body .danger");
      const said = await read("document.querySelector('#dialog-body p').textContent");
      assert.equal(said.includes("找不回来"), !elsewhere);
      if (!elsewhere) assert.match(said, /只存在这台设备上的聊天/);
      assert.equal(said.includes("别的设备上的聊天不动"), elsewhere);
    }
  });

  await t.test("a press cannot clear chats under an outdated warning", async () => {
    await mount();
    await resume();
    await type("in flight");
    await enter();
    const [[id, request]] = await commands("SendMessage");
    await tap("#history");
    await tap("#profile");
    await tap("#dialog-body .danger");
    const detail = () => read("document.querySelector('#dialog-body p').innerText");
    assert.match(await detail(), /1 条消息.*只存在这里的聊天.*找不回来/);
    await emit("KeptElsewhere", true);
    assert.match(await detail(), /1 条消息.*别的设备上的聊天不动/);
    await tap(".choices .danger", () => emit("KeptElsewhere", false));
    assert.deepEqual(await commands("ClearLocalChats"), []);
    assert.match(await detail(), /1 条消息.*找不回来/);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await emit("MessageSendResult", request, id, true, false, "");
    assert.doesNotMatch(await detail(), /没确定发出/);
    await run(`chat.receive({ t: "KeptElsewhere", a: [true] });
      document.querySelector(".choices .danger").click()`);
    assert.deepEqual(await commands("ClearLocalChats"), [], "check again before the next paint");
    assert.match(await detail(), /别的设备上的聊天不动/);
    // Queue the second click now so even a slow test runner delivers a
    // double click's timestamps after the last-copy warning is redrawn.
    await run(`document.addEventListener("click", e => {
      window.again = new MouseEvent("click", {
        bubbles: true, clientX: e.clientX, clientY: e.clientY, detail: 1,
      });
    }, { once: true })`);
    await tap(".choices .danger");
    await emit("KeptElsewhere", false);
    const lastCopy = { t: "ClearChatsFailed", a: ["Only here"], ask_again: true,
      retry_force: false, can_force: false };
    await event(lastCopy);
    assert.match(await detail(), /找不回来/);
    assert.deepEqual(await read('[...document.querySelectorAll(".choices button")].map(b => b.innerText)'), ["清除", "取消"]);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    assert.deepEqual(await commands("ClearLocalChats"), [[false]]);
    await emit("KeptElsewhere", true);
    assert.match(await detail(), /别的设备上的聊天不动/);
    await emit("KeptElsewhere", false);
    assert.match(await detail(), /找不回来/);
    await run(`document.querySelector(".choices .danger").dispatchEvent(again)`);
    assert.deepEqual(await commands("ClearLocalChats"), [[false]]);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await key("Tab", 9, 8);
    assert.equal(await read("document.activeElement.textContent"), "清除");
    await enter();
    assert.deepEqual(await commands("ClearLocalChats"), [[false], [false]]);
  });

  await t.test("a late warning about the last copy needs a fresh click", async () => {
    await mount({ width: 390, lang: "en" });
    await resume();
    await emit("KeptElsewhere", true);
    await tap("#history");
    await tap("#profile");
    await tap("#dialog-body .danger");
    await run(`
      window.press = () => {
        const b = document.querySelector(".choices .danger");
        b.focus();
        b.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 44, clientY: 802, detail: 1 }));
      };
      press();
    `);
    assert.deepEqual(await commands("ClearLocalChats"), [[false]]);
    // The reply is late, but the next click lands as the warning changes.
    await read("new Promise(resolve => setTimeout(resolve, 1500))");
    await run(`
      chat.receive({ t: "KeptElsewhere", a: [false] });
      chat.receive({ t: "ClearChatsFailed", a: ["Only here"], ask_again: true });
      press();
    `);
    assert.deepEqual(await commands("ClearLocalChats"), [[false]]);
    assert.equal(await read("document.activeElement.textContent"), "Cancel");
    await read("new Promise(resolve => setTimeout(resolve, 550))");
    await run("press()");
    assert.deepEqual(await commands("ClearLocalChats"), [[false], [false]]);
  });

  await t.test("a warning about the last copy can be cancelled without losing a draft", async () => {
    await mount({ width: 390, lang: "en" });
    await resume();
    await emit("KeptElsewhere", true);
    await type("keep this");
    await tap("#history");
    await tap("#profile");
    await tap("#dialog-body .danger");
    await tap(".choices .danger");
    await emit("KeptElsewhere", false);
    await event({ t: "ClearChatsFailed", a: ["Only here"], ask_again: true });
    assert.equal(await read("document.activeElement.textContent"), "Cancel");
    await enter();
    assert(!await visible(".choices"));
    assert.deepEqual(await commands("ClearLocalChats"), [[false]]);
    assert.equal(await read("editor.value"), "keep this");
  });
});

test("unfolding a phone keeps following wrapped replies until the reader scrolls up", async t => {
  const { mount, run, emit, read, frame, cdp } = await chat(t);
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

test("live arrivals follow the bottom through editor and viewport changes until the reader scrolls up", { timeout: 60000 }, async t => {
  const { mount, run, type, cdp, read, frame, emit, visible, tap } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
  });
  for (const width of [1280, 390]) {
    const mobile = width === 390;
    const resize = height => cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 3 });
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
    await frame();
    await run('window.list = document.querySelector(".msg-center .msg-scroll")');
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
    await run("appendRow(81)");
    await atEnd("first arrival");
    assert(await visible(".msg-last.msg-new"));
    await run("appendRow(82)");
    await atEnd("reply after the animation finishes");
    await tap("#invite");
    assert(await visible(mobile ? "#chat-note" : "#ai-actions.invited"));
    await atEnd("invitation feedback appears");
    await run("gives = () => {}");
    await tap("#invite");
    assert(!await visible(mobile ? "#chat-note" : "#ai-actions.invited"));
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
  }
});

test("the chat list previews AI tables without changing the message", async t => {
  const { mount, resume, emit, event, read, tap } = await chat(t);
  await mount({ width: 390 });
  await resume();
  await tap("#history");
  const row = () => read('[...document.querySelectorAll("#rooms span, #rooms small")].map(n => n.textContent)');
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
  await emit("UnsentMessages", [{ channel_id: "old", req_id: "private", alone: true, shown_body: "private note",
    state: { t: "Sending", a: [], text: "" } }]);
  assert.deepEqual(await row(), ["Maya", "Period · Diff"]);
  await emit("UnsentMessages", []);
  await emit("HydrateChannel", channel("old"));
  assert.deepEqual(await row(), ["Period · Diff", "等对方加入"]);
  await tap("#rooms button");
  assert.equal(await read('document.querySelector(".msg-table td:last-child").textContent'), "1,600");
});

test("native chat: speaking to my AI only", { timeout: 45000 }, async t => {
  const { read, run, commands, frame, emit, event, mount, resume, tap, enter, type, visible, cdp } = await chat(t);
  const own = async (id = "old") => {
    await emit("TakesAsides", id, ["L"]);
    await emit("HydrateLink", { ...myAI, channel_id: id });
  };
  const writes = async () => (await commands("TellMyAi")).map(([id, , text]) => [id, text]);
  const choose = async name => {
    await tap("#history");
    await tap('#rooms button[aria-label="' + name + '"]');
  };
  const status = () => read('document.querySelector("#audience")?.innerText');
  const line = (position, shown_body, agent = false, alone = true, previous = -1) =>
    event({ t: "HydrateMessage", previous, position, a: [{
      channel_id: "old", row: "0", seq: String(position + 1), agent, alone, mine: true,
      note: { t: "Said", a: [] }, author: agent ? "我的 AI" : "Lin", shown_body, sent_at_ms: "500",
    }] });

  await t.test("the full recipient list and my connected links must agree", async () => {
    await mount({ width: 390 });
    await emit("HydrateChannel", channel("old", "peer"));
    await emit("HydrateLink", theirAI);
    await emit("GoOnWith", "old");
    await run("chat.ready()");
    assert(!await visible("#audience"));
    await emit("TakesAsides", "old", ["R"]);
    assert(!await visible("#audience"));
    await emit("HydrateLink", myAI);
    assert(!await visible("#audience"));
    await emit("TakesAsides", "old", ["L"]);
    assert.equal(await status(), "改为只跟我的 AI 说");
    await emit("TakesAsides", "old", []);
    assert(!await visible("#audience"));
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    await emit("TakesAsides", "old", ["B", "L"]);
    assert.equal(await status(), "改为只跟我的 AI 说");
    await emit("TakesAsides", "old", ["B"]);
    assert.equal(await status(), "改为只跟我的 AI 说");
  });

  await t.test("late support for private replies leaves the public editor and its selection in place", async () => {
    await mount({ width: 320 });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 3 });
    await run('document.documentElement.style.fontSize = "32px"');
    await resume();
    await emit("HydrateLink", myAI);
    const editorState = async () => {
      await frame();
      return read(`[editor.placeholder, editor.value, editor.selectionStart, editor.selectionEnd,
        document.activeElement === editor, editor.offsetHeight, editor.getBoundingClientRect().bottom]`);
    };
    for (const draft of ["", "one\ntwo\nthree\nfour\nfive\nsix"]) {
      await emit("TakesAsides", "old", []);
      assert(!await visible("#audience"));
      await run("editor.focus()");
      if (draft) {
        await type(draft);
        await run("editor.setSelectionRange(1, 5)");
      }
      const before = await editorState();
      await emit("TakesAsides", "old", ["L"]);
      assert(await visible("#audience"));
      assert.deepEqual(await editorState(), before);
      assert.equal(await read("editor.placeholder"), "双方都能看到");
    }
    assert.deepEqual(await writes(), []);
  });

  await t.test("both audience hints fit the empty editor on a short phone at double text size", async () => {
    await mount({ width: 320, lang: "en" });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 2 });
    await run('document.documentElement.style.fontSize = "32px"');
    await resume();
    await own();
    const fits = () => read("editor.scrollHeight <= editor.clientHeight + 1");
    const shared = await read("editor.placeholder");
    const sharedFits = await fits();
    await tap("#audience");
    assert.notEqual(await read("editor.placeholder"), shared);
    assert.deepEqual([sharedFits, await fits()], [true, true]);
  });

  await t.test("losing the device while pressing Send discards both drafts and never confirms a new send", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    await own();
    await type("old public");
    await tap("#audience", null, null, true);
    await type("old private");
    await tap("#send", async () => {
      await emit("RemovedHere", "Mac · Safari");
      assert.equal(await read("editor.value"), "");
      await type("new draft");
    }, null, true);
    assert.deepEqual(await writes(), []);
    assert.deepEqual(await commands("SendMessage"), []);
    assert.deepEqual(await commands("StartAnew"), []);
    assert(!await visible("#audience"));
    assert(await visible("#removed-here"));
    assert.equal(await read("editor.value"), "new draft");
    await tap("#send", null, null, true);
    assert.deepEqual(await commands("StartAnew"), [[]]);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });


  await t.test("each chat keeps its two drafts and selections, even after sending", async () => {
    await mount();
    await resume();
    await own();
    await emit("HydrateChannel", { ...channel("next", "other"), peer_display_name: "Yun" });
    await own("next");
    await type("for both");
    await run("editor.setSelectionRange(1, 4)");
    await tap("#audience");
    assert.equal(await read("editor.value"), "");
    assert.equal(await status(), "只跟我的 AI 说，对方看不到");
    assert.equal(await read("editor.placeholder"), "只跟我的 AI 说");
    await type("only here");
    await enter();
    assert.deepEqual(await writes(), [["old", "only here"]]);
    assert.deepEqual(await commands("SendMessage"), []);
    assert.match(await status(), /对方看不到/);
    await type("keep this");
    await run("editor.setSelectionRange(2, 5)");
    await choose("Yun");
    assert.equal(await read("editor.value"), "");
    assert.doesNotMatch(await status(), /对方看不到/);
    await type("for Yun");
    await choose("Maya");
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd]"), ["keep this", 2, 5]);
    assert.match(await status(), /对方看不到/);
    await tap("#audience");
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd]"), ["for both", 1, 4]);
    await enter();
    assert.deepEqual((await commands("SendMessage")).map(a => a[2]), ["for both"]);
    await tap("#audience");
    assert.equal(await read("editor.value"), "keep this");
    await mount();
    await resume();
    await own();
    assert.equal(await read("editor.value"), "");
    assert.doesNotMatch(await status(), /对方看不到/);
  });

  await t.test("a disappearing AI cannot turn a private message into a public send", async () => {
    await mount({ width: 390 });
    await resume();
    await own();
    await tap("#audience");
    await type("not for Maya");
    await tap("#send", () => emit("TakesAsides", "old", []));
    await enter();
    assert.deepEqual(await writes(), []);
    assert.deepEqual(await commands("SendMessage"), []);
    assert.equal(await read("editor.value"), "not for Maya");
    assert(await read('document.querySelector("#send").disabled'));
    assert.match(await status(), /不能发/);
    await tap("#audience");
    assert.equal(await read("editor.value"), "");
    assert(!await visible("#audience"));
    await emit("TakesAsides", "old", ["L"]);
    await tap("#audience");
    assert.equal(await read("editor.value"), "not for Maya");
    await run('chat.receive({t:"LinkDisconnected", a:["old","L"]}); document.querySelector("#send").click()');
    assert.deepEqual(await writes(), []);
    await own();
    await enter();
    assert.deepEqual(await writes(), [["old", "not for Maya"]]);
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("the private audience cannot change underneath a Send press", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    await own();
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    await tap("#audience", null, null, true);
    await type("for the named AI");
    await tap("#send", () => emit("TakesAsides", "old", ["B"]), null, true);
    assert.deepEqual(await writes(), []);
    assert.equal(await status(), "只跟我的 AI 说，对方看不到");
    assert.equal(await read("editor.value"), "for the named AI");
    await run('chat.receive({t:"TakesAsides",a:["old",["L"]]});document.querySelector("#send").click()');
    assert.deepEqual(await writes(), []);
    assert.equal(await status(), "只跟我的 AI 说，对方看不到");
    await tap("#send", () => emit("HydrateLink", { ...myAI, agent_label: "Codex" }), null, true);
    assert.deepEqual(await writes(), []);
    assert.equal(await status(), "只跟我的 AI 说，对方看不到");
    await emit("HydrateLink", myAI);
    await tap("#send", () => emit("TakesAsides", "old", ["L"]), null, true);
    assert.deepEqual(await writes(), [["old", "for the named AI"]]);
    assert.deepEqual(await commands("SendMessage"), []);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  await t.test("holding Space cannot send or retry a private message to a replacement AI", async () => {
    await mount({ width: 1280 });
    await resume();
    await own();
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    await tap("#audience");
    await type("only my AI");
    const space = async (target, during) => {
      await run(`document.querySelector("${target}").focus()`);
      assert(await read(`document.activeElement.matches("${target}")`));
      const key = type => cdp("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
      await key("keyDown");
      if (during) await during();
      await key("keyUp");
      await frame();
    };
    await space("#send", () => emit("TakesAsides", "old", ["B"]));
    assert.deepEqual(await writes(), []);
    assert.equal(await read("editor.value"), "only my AI");
    await space("#send");
    assert.deepEqual(await writes(), [["old", "only my AI"]]);
    const req_id = (await commands("TellMyAi"))[0][1];
    await emit("UnsentMessages", [{ channel_id: "old", req_id, shown_body: "only my AI", alone: true,
      at_ms: "500", state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
    const retry = ".msg-actions button:last-child";
    await space(retry, () => emit("TakesAsides", "old", ["L"]));
    assert.deepEqual(await commands("SendAgain"), []);
    await space(retry);
    assert.deepEqual(await commands("SendAgain"), [["old", req_id]]);
    await tap("#audience");
    await tap("#ime");
    await type("shared");
    await space("#send", () => emit("TakesAsides", "old", ["B"]));
    assert.deepEqual((await commands("SendMessage")).map(([, , text]) => text), ["shared"]);
    await tap("#audience");
    await type("on the old device");
    await space("#send", async () => {
      await emit("RemovedHere", "Mac · Safari");
      await run('editor.value = "on a new device"; editor.dispatchEvent(new Event("input"))');
    });
    assert.deepEqual(await commands("StartAnew"), []);
    assert.deepEqual(await writes(), [["old", "only my AI"]]);
    assert.equal(await read("editor.value"), "on a new device");
  });

  await t.test("a touch click with zero detail still needs its original audience, unlike Enter", async () => {
    await mount({ width: 390 });
    await resume();
    await own();
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    await tap("#audience");
    await type("save this");
    await run(`window.press = (type, id) => document.querySelector("#send").dispatchEvent(
      new PointerEvent(type, { pointerType: "touch", pointerId: id, isPrimary: true, bubbles: true }));
      press("pointerdown", 7)`);
    await emit("TakesAsides", "old", ["B"]);
    await run('press("pointerup", 7); press("click", 7)');
    assert.deepEqual(await writes(), []);
    assert.equal(await read("editor.value"), "save this");
    await run('document.querySelector("#send").focus()');
    await enter();
    assert.deepEqual(await writes(), [["old", "save this"]]);
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("an invitation borrows only the public editor and leaves both drafts in their places", async () => {
    await mount();
    await resume();
    await own();
    await type("saved for both");
    await tap("#audience");
    await type("personal");
    for (const join of [false, true]) {
      await run("chat.opening()");
      await emit("LinkOpened", { channel_id: "old", name: "Maya", task: "Friday?", ai: "" });
      await tap("#dialog-body button.primary");
      assert(!await visible("#audience"));
      if (!join) {
        assert.equal(await read("editor.value"), "");
        await type("for this invitation");
        await tap("#chat-help button");
      } else {
        assert.equal(await read("editor.value"), "for this invitation");
        await enter();
        await type("tail");
        const [request] = (await commands("EnterByLink")).at(-1);
        await emit("LinkPreview", request, { t: "SelectChannel", a: ["old"] });
      }
      assert.equal(await read("editor.value"), "personal");
      assert.match(await status(), /对方看不到/);
    }
    await enter();
    await tap("#audience");
    assert.equal(await read("editor.value"), "saved for both");
    await enter();
    assert.equal(await read("editor.value"), "tail");
    assert.deepEqual(await writes(), [["old", "personal"]]);
    assert.deepEqual((await commands("SendMessage")).map(a => a[2]), ["for this invitation", "saved for both"]);
  });

  await t.test("joining never moves ongoing public composition into a private draft", async () => {
    await mount();
    await resume();
    await own();
    await tap("#audience");
    await type("my note");
    await run("chat.opening()");
    await emit("LinkOpened", { channel_id: "old", name: "Maya", task: "Friday?", ai: "" });
    await tap("#dialog-body button.primary");
    await type("to both ");
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    const [request] = (await commands("EnterByLink")).at(-1);
    await emit("LinkPreview", request, { t: "SelectChannel", a: ["old"] });
    assert.equal(await read("editor.value"), "to both ni");
    await type("你");
    await frame();
    assert.match(await status(), /对方看不到/);
    assert.equal(await read("editor.value"), "my note");
    await enter();
    await tap("#audience");
    assert.equal(await read("editor.value"), "to both 你");
    assert.deepEqual(await writes(), [["old", "my note"]]);
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("switching audience cannot take an unfinished composition or undo into the other draft", async () => {
    await mount();
    await resume();
    await own();
    await type("public");
    await tap("#audience");
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    await tap("#audience");
    assert.match(await status(), /对方看不到/);
    await type("你");
    await tap("#audience");
    assert.equal(await read("editor.value"), "public");
    await run('document.execCommand("undo")');
    assert.equal(await read("editor.value"), "public");
    await tap("#audience");
    assert.equal(await read("editor.value"), "你");
    await enter();
    assert.deepEqual(await writes(), [["old", "你"]]);
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("private links stay plain input and a shared send stays separate", async () => {
    await mount();
    await resume();
    await own();
    await tap("#audience");
    const link = "https://monoid.link/join#private";
    await run(`(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "${link}");
      window.allowed = editor.dispatchEvent(new ClipboardEvent("paste", { cancelable: true, clipboardData: data }));
    })()`);
    assert(await read("allowed"));
    await type(link);
    await enter();
    assert.deepEqual(await commands("PreviewLink"), []);
    assert.deepEqual(await writes(), [["old", link]]);
    await tap("#audience");
    await type("shared");
    await tap("#send");
    assert.deepEqual((await commands("SendMessage")).map(a => a[2]), ["shared"]);
  });

  await t.test("a press on Retry cannot move to another message or a different AI", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    await own();
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    const restore = req_id => emit("UnsentMessages", [{ channel_id: "old", req_id, shown_body: "personal", alone: true,
      at_ms: "500", state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
    const retry = ".msg-actions button:last-child";
    await restore("first");
    await tap(retry, () => emit("TakesAsides", "old", ["B"]), null, true);
    assert.deepEqual(await commands("SendAgain"), []);
    await tap(retry, () => restore("second"), null, true);
    assert.deepEqual(await commands("SendAgain"), []);
    await run('chat.receive({t:"TakesAsides",a:["old",["L"]]});document.querySelector(".msg-actions button:last-child").click()');
    assert.deepEqual(await commands("SendAgain"), []);
    await tap(retry, null, null, true);
    assert.deepEqual(await commands("SendAgain"), [["old", "second"]]);
    assert.deepEqual(await commands("SendMessage"), []);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  await t.test("a new press can retry a local private send with my current AI, even after the link changed", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    await own();
    await tap("#audience");
    await type("only my AI");
    await enter();
    const [[id, req, body]] = await commands("TellMyAi");
    await emit("MessageSendResult", req, id, false, false, "offline");
    const retry = ".msg-actions button:last-child";
    // Before the device reports its outbox, a retry uses the original
    // request id. Only a fresh press can send to the reconnected AI.
    await emit("HydrateLink", { ...myAI, link_id: "B" });
    await tap(retry, () => emit("TakesAsides", id, ["B"]), null, true);
    assert.deepEqual(await writes(), [[id, body]]);
    await tap(retry, null, null, true);
    assert.deepEqual(await commands("TellMyAi"), [[id, req, body], [id, req, body]]);
    assert.deepEqual(await commands("SendMessage"), []);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  await t.test("retry follows the original request, including pending sends restored by the device", async () => {
    await mount();
    await resume();
    await own();
    await tap("#audience");
    await type("not shared");
    await enter();
    const [[id, req_id, shown_body]] = await commands("TellMyAi");
    await tap("#audience");
    await emit("MessageSendResult", req_id, id, false, false, "offline");
    const retry = ".msg-actions button:last-child";
    await tap(retry);
    assert.deepEqual(await writes(), [["old", shown_body], ["old", shown_body]]);
    assert((await commands("TellMyAi")).every(a => a[1] === req_id));
    await emit("UnsentMessages", [{ channel_id: id, req_id, shown_body, alone: true, at_ms: "500",
      state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
    assert.match(await read('document.querySelector("#messages").innerText'), /只有你的 AI 看得到/);
    await emit("TakesAsides", "old", []);
    assert.equal(await read('document.querySelectorAll(".msg-actions button:enabled").length'), 1);
    assert.match(await read('document.querySelector(".msg-status").innerText'), /你的 AI 暂时收不到/);
    await emit("HydrateLink", { ...myAI, link_id: "B" });
    await emit("TakesAsides", id, ["B"]);
    assert.equal(await read('document.querySelector(".msg-status").innerText'), "offline");
    await tap(retry);
    assert.deepEqual(await commands("SendAgain"), [[id, req_id]]);
    await tap(".msg-actions button");
    assert.deepEqual(await commands("DiscardPendingSend"), [[id, req_id]]);
    await emit("MessageSendResult", req_id, id, true, false, "");
    assert(!await visible(".msg-actions"));
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("the private bubble keeps its own text and tail colors while sending and after delivery", async () => {
    await mount({ width: 390 });
    await resume();
    await own();
    await line(0, "to both", false, false);
    await line(1, "to my AI");
    await tap("#audience");
    await type("also private");
    await enter();
    await frame();
    // Read the painted background rather than relying on a class name.
    for (const scheme of ["light", "dark"]) {
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      const colors = await read(`[...document.querySelectorAll(".msg-center .msg-bubble")].map(b => [
        getComputedStyle(b).color, getComputedStyle(b.querySelector(".msg-surface"), "::before").backgroundColor,
        getComputedStyle(b.querySelector(".msg-tail")).fill,
      ])`);
      assert.equal(colors.length, 3);
      const [shared, privateLine, pending] = colors;
      assert.notEqual(privateLine[0], shared[0]);
      assert.notEqual(privateLine[1], shared[1]);
      assert.equal(privateLine[1], privateLine[2]);
      assert.equal(shared[1], shared[2]);
      assert.deepEqual(pending, privateLine);
    }
    await cdp("Emulation.setEmulatedMedia", { features: [] });
  });

  await t.test("a question without a reply lights the chat without putting the question in its preview", async () => {
    await mount();
    await emit("HydrateChannel", { ...channel("other", "peer2"), peer_display_name: "Lin" });
    await resume();
    const row = '#rooms button[aria-label="Lin"]';
    const question = { waiting: ["Change the time?"], done: [], open: [], up_to: "0" };
    await emit("StatusSaid", "other", question);
    assert(!await visible("#history .activity"));
    await emit("DesktopActivity", "other", true);
    await tap("#history");
    assert(await visible(row + " .activity"));
    assert.doesNotMatch(await read('document.querySelector("#rooms").innerText'), /Change the time/);
    await tap(row);
    await emit("DesktopActivity", "other", false);
    await emit("StatusSaid", "other", question);
    assert(!await visible("#history .activity"));
    await tap("#more");
    await tap("#fold-ai");
    assert.match(await read('document.querySelector("#messages").innerText'), /Change the time/);
    assert.equal(await read("editor.value"), "");
  });

  await t.test("private rows stay labelled through folding, but out of the list and the invitation", async () => {
    await mount({ width: 390 });
    await resume();
    await own();
    await line(0, "shared first", false, false);
    await line(1, "private note");
    await line(2, "private reply", true);
    await line(3, "private follow-up", true);
    await emit("StatusSaid", "old", { waiting: ["time?"], done: [], open: [], up_to: "4" });
    await tap("#more");
    await tap("#fold-ai");
    await frame();
    const transcript = await read('document.querySelector("#messages").innerText');
    for (const text of ["private reply", "private follow-up", "private note", "time?", "只有你的 AI 看得到", "仅你可见"]) {
      assert(transcript.includes(text), text);
    }
    await tap("#audience");
    await type("private pending");
    await enter();
    await tap("#history");
    const summary = await read('document.querySelector("#rooms").innerText');
    assert.doesNotMatch(summary, /private|time\?/);
    assert.match(summary, /shared first/);
  });
});

test("native chat: folded progress", { timeout: 45000 }, async t => {
  const { read, run, frame, emit, say, mount, resume, tap, visible } = await chat(t);
  const status = (up_to, changes, id = "old") => emit("StatusSaid", id, {
    waiting: [], done: [], open: [], at_ms: "1798328000000", up_to, ...changes,
  });
  const toggle = async () => {
    await tap("#more");
    await tap("#fold-ai");
    await frame();
  };
  const rows = () => read(`[...document.querySelectorAll(".msg-center .msg-row")].map(n =>
    n.classList.contains("msg-summary") ? "progress" : n.dataset.seq || "pending")`);
  const lines = () => read(`[...document.querySelectorAll(".msg-summary :is(h3, li)")].map(n => n.textContent)`);

  await t.test("progress can precede the history and only covers what the AI read", async () => {
    const question = "<b>Keep the old name?</b> **or** https://example.com";
    for (const width of [390, 1280]) {
      await mount({ width });
      await emit("HydrateChannel", channel("old", "peer"));
      await emit("RoomTask", "old", "Names");
      await status("9007199254740992", { waiting: [question], done: ["Checked"], open: ["Review"] });
      await emit("GoOnWith", "old");
      await run("chat.ready()");
      await say("1", 0);
      await say("2", 1, true);
      await say("9007199254740992", 2, true);
      await say("9007199254740993", 3);
      await say("9007199254740994", 4, true);
      assert(!await visible(".msg-summary"));
      await toggle();
      assert.deepEqual(await rows(), ["1", "progress", "9007199254740993", "9007199254740994"]);
      assert.deepEqual(await lines(), ["等你定", question, "做好了", "Checked", "还没做完", "Review"]);
      assert(!await read('document.querySelector(".msg-summary :is(b, a, strong, button, input)") !== null'));
      if (width === 390) {
        await tap("#more");
        assert.equal(await read('document.querySelector("#show-people").innerText'), "查看双方发言");
        assert.deepEqual(await read(`[...document.querySelectorAll('#show-people svg[aria-hidden="true"]')]
          .map(icon => icon.getBoundingClientRect().width > 0)`), [true, true]);
        await tap("#show-people");
        await tap('#messages dialog[open] [data-seq="1"] button');
      } else await tap('.msg-left [data-seq="1"] button');
      assert.deepEqual(await rows(), ["1", "2", "9007199254740992", "9007199254740993", "9007199254740994"]);
      assert(await visible('.msg-picked[data-seq="1"]'));
    }
  });

  await t.test("a snapshot replaces all three groups, even with no later message", async () => {
    await mount({});
    await resume();
    await say("1", 0, true);
    await status("4", { waiting: ["Continue?"] });
    await toggle();
    assert.deepEqual(await rows(), ["progress"]);
    await say("4", 1);
    await say("6", 2);
    assert.deepEqual(await rows(), ["4", "progress", "6"]);
    await say("3", 1);
    assert.deepEqual(await rows(), ["3", "4", "progress", "6"]);
    await status("4", { done: ["Sent", "Saved"] });
    assert.deepEqual(await lines(), ["做好了", "Sent", "Saved"]);
    await status("0", { open: ["Tomorrow"] });
    await say("7", 4);
    assert.deepEqual(await rows(), ["3", "4", "6", "7", "progress"]);
    assert.deepEqual(await lines(), ["还没做完", "Tomorrow"]);
    await status("0", {});
    assert.deepEqual(await rows(), ["1", "3", "4", "6", "7"]);
    await tap("#more");
    assert(!await visible("#fold-ai"));
  });

  await t.test("a report can catch up with later replies without reading the whole history again", async () => {
    await mount({ width: 390 });
    await resume();
    await run(`window.reads = 0;
      for (let i = 1; i <= 100; i++) {
        chat.receive({ t: "HydrateMessage", previous: -1, position: i - 1, a: [{
          channel_id: "old", get seq() { reads++; return String(i); }, row: "0", note: { t: "Said" },
          agent: true, author: "AI", shown_body: "reply", sent_at_ms: "500",
        }] });
      }`);
    await status("100", { done: ["Checked"] });
    await toggle();
    await say("101", 100, true);
    await say("102", 101);
    await say("103", 102, true);
    await say("104", 103, true);
    assert.deepEqual(await rows(), ["progress", "101", "102", "104"]);
    await run("reads = 0");
    await status("102", { open: ["Planning"] });
    assert.deepEqual(await rows(), ["102", "progress", "104"]);
    await status("104", { done: ["Planned"] });
    assert.deepEqual(await rows(), ["102", "progress"]);
    assert.equal(await read("reads"), 0);
    await status("100", { waiting: ["Continue?"] });
    assert.deepEqual(await rows(), ["progress", "101", "102", "104"]);
    await status("0", { done: ["All done"] });
    assert.deepEqual(await rows(), ["102", "progress"]);
  });

  await t.test("folding reveals the first question even when progress is taller than the phone", async () => {
    await mount({ width: 390 });
    await resume();
    await say("1", 0);
    await say("2", 1, true);
    const lines = Array.from({ length: 8 }, (_, i) => String(i) + "x".repeat(119));
    await status("2", { waiting: ["First question?"], done: lines, open: lines });
    await toggle();
    await run(`window.view = document.querySelector(".msg-center .msg-scroll");
      window.box = selector => view.querySelector(selector).getBoundingClientRect()`);
    const question = await read(`[box(".msg-summary li").top - view.getBoundingClientRect().top,
      view.getBoundingClientRect().bottom - box(".msg-summary li").bottom]`);
    assert(question.every(gap => gap >= -1), JSON.stringify(question));
    assert(await read("view.scrollWidth <= view.clientWidth + 1"));
    await run("view.scrollTop += 410");
    const top = () => read('box(".msg-summary").top');
    const before = await top();
    await say("3", 2, true);
    await status("3", { waiting: ["Next question?"], done: lines, open: lines });
    assert(Math.abs(await top() - before) <= 1, "preserve a reader's place");
    await tap("#history");
    await tap("#list-new");
    assert(!await read('!!document.querySelector(".msg-summary")'));
  });

  await t.test("the first report arrives while folded, before or after a chat has messages", async () => {
    await mount({ width: 390 });
    await emit("HydrateChannel", { ...channel("old", "peer"), may_remove: false, can_send: false });
    await emit("GoOnWith", "old");
    await run("chat.ready()");
    assert(!await visible("#more"));
    await status("0", { done: ["Plan made"] });
    await toggle();
    assert.deepEqual(await rows(), ["progress"]);
    await status("0", {});
    assert(!await visible("#more"));
    await say("1", 0, true);
    await say("2", 1, true);
    await toggle();
    assert.deepEqual(await rows(), ["2"]);
    const done = Array(8).fill("昨晚和今天下午都讨论过这件事。".repeat(7));
    await status("2", { waiting: ["Change the time?"], done });
    const first = await read(`(() => {
      const area = document.querySelector(".msg-center .msg-scroll").getBoundingClientRect();
      const line = document.querySelector(".msg-summary li").getBoundingClientRect();
      return [line.top - area.top, area.bottom - line.bottom];
    })()`);
    assert(first.every(gap => gap >= -1), JSON.stringify(first));
    assert(!await visible(".msg-center > .msg-icon"), "read the final report without a button over its words");
    await say("3", 2, true);
    assert(await visible(".msg-center > .msg-icon"), "a reply below the report is still one tap away");
    await tap(".msg-center > .msg-icon");
    assert(await read(`(() => {
      const area = document.querySelector(".msg-center .msg-scroll");
      return area.scrollHeight - area.clientHeight - area.scrollTop <= 1;
    })()`));
  });

  await t.test("clearing progress restores per-run replies and keeps notices and drafts", async () => {
    await mount({});
    await resume();
    await say("1", 0, true);
    await say("2", 1, true);
    await emit("HydrateMessage", { channel_id: "old", previous: -1, position: 2,
      seq: "3", row: "0", note: { t: "PersonIn", text: "Maya joined" } });
    await status("2", { done: ["Checked it"] });
    await toggle();
    assert.deepEqual(await rows(), ["progress", "3"]);
    assert.equal(await read('document.querySelector(".msg-note").textContent'), "Maya joined");
    await run('editor.value = "draft"');
    await status("2", {});
    assert.deepEqual(await rows(), ["2", "3"]);
    assert.equal(await read("editor.value"), "draft");
    await toggle();
    assert.deepEqual(await rows(), ["1", "2", "3"]);
  });

  await t.test("private progress stays in its chat and out of shared text", async () => {
    await mount({});
    await emit("HydrateChannel", { ...channel("work", "peer"), peer_display_name: "Lin" });
    await status("1", { waiting: ["Private question"] }, "work");
    await resume();
    await say("1", 0, true);
    await say("2", 1, true);
    await toggle();
    await run('editor.value = "draft"; editor.setSelectionRange(1, 4, "backward")');
    await status("2", { done: ["Only here"] });
    assert.deepEqual(await lines(), ["做好了", "Only here"]);
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
      ["draft", 1, 4, "backward"]);
    await tap("#history");
    assert.doesNotMatch(await read('document.querySelector("#rooms").textContent'), /Only here|Private question/);
    await tap('#rooms button[aria-label="Lin"]');
    assert.deepEqual(await lines(), []);
    await toggle();
    assert.deepEqual(await lines(), ["等你定", "Private question"]);
    await status("3", { open: ["Only here later"] });
    assert.deepEqual(await lines(), ["等你定", "Private question"]);
    assert.doesNotMatch(await read("JSON.stringify([sent, copied, editor.value])"), /Only here|Private question/);
    await tap("#new-chat");
    assert.deepEqual(await lines(), []);
    await emit("LocalChatsCleared");
    await status("1", { waiting: ["Obsolete"] });
    await resume();
    assert.deepEqual(await lines(), []);
    await tap("#more");
    assert(!await visible("#fold-ai"));
  });
});

test("native chat: navigation and reading position", { timeout: 60000 }, async t => {
  const { back, read, frame, tap, commands, visible, run, emit, say, mount, resume, newDraft } = await chat(t);

  for (const width of [390, 999]) {
    await t.test("pick one of two identical remarks by sequence at " + width, async () => {
      await mount({ width });
      await resume();
      await say("9007199254740993", 0);
      assert(!await visible("#split"));
      await say("9007199254740994", 1, true);
      await say("9007199254740995", 2);
      const remarks = async () => {
        if (width === 999) return tap("#split");
        assert.deepEqual(await read(`[...document.querySelectorAll(".chat-actions:last-child button")]
          .filter(b => b.offsetWidth).map(b => b.id)`), ["more"]);
        await tap("#more");
        const first = "#dialog-body button:first-child";
        assert.equal(await read(`document.querySelector("${first}").textContent`), "查看双方发言");
        await tap(first);
        assert(!await visible("#chat-dialog"));
      };
      await remarks();
      const sheet = "#messages dialog[open]";
      await emit("ChatHere", "old", ["peer"], []);
      assert.deepEqual(await read(`(() => {
        const box = document.querySelector('${sheet}').getBoundingClientRect();
        return [box.width, box.height];
      })()`), width === 390 ? [390, 422] : [360, 264]);
      await tap(sheet + ' [data-seq="9007199254740995"] button');
      assert(!await visible(sheet));
      assert(await visible('.msg-center [data-seq="9007199254740995"].msg-picked'));
      if (width === 390) {
        await remarks();
        assert.equal(await read("history.state.mlChat"), 2);
        await back();
        assert(!await visible(sheet));
        assert(!await visible("#chat-list"));
        assert.equal(await read("history.state.mlChat"), 1);
        await back();
        assert(await visible("#chat-list"));
        assert.deepEqual(await commands("ChatUp"), [["old"], [""]]);
      }
    });
  }

  await t.test("folding keeps each run's final reply and finding a remark opens the conversation", async () => {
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
      await tap("#history");
      await tap("#rooms button");
      assert.deepEqual(await seqs(), ["1", "2", "4", "5", "7"]);
      await tap("#more");
      assert.equal(await read("document.querySelector('#fold-ai').textContent"), "展开 AI 过程");
      if (width === 390) {
        await tap("#dialog-body button:first-child");
        await tap('#messages dialog[open] [data-seq="5"] button');
      } else {
        await tap("#dialog-close");
        await tap('.msg-left [data-seq="5"] button');
      }
      assert(await visible('.msg-center [data-seq="5"].msg-picked'));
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
    await say("2", 1);
    await tap("#fold-ai");
    await tap("#more");
    assert(!await visible("#fold-ai"), "there is no longer anything to expand");
  });

  await t.test("late replies can make a read-only chat foldable", async () => {
    await mount({ width: 1280 });
    await resume();
    await emit("HydrateChannel", { ...channel("old", "peer"), may_remove: false,
      can_send: false, over: { t: "Over" } });
    await say("1", 0, true);
    assert(!await visible("#more"));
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
        await tap("#history");
        await tap('#rooms button[aria-label="' + name + '"]');
        await frame();
      };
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
    }
  });

  await t.test("desktop activity is projected from Pion without moving the history button", async () => {
    await mount();
    const other = { ...channel("other", "peer2"), peer_display_name: "Lin" };
    await emit("HydrateChannel", other);
    await resume();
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
    assert(await visible(badge));
    await emit("DesktopActivity", "old", true);
    await emit("DesktopActivity", "other", false);
    assert(await visible(badge));
    await emit("DesktopActivity", "old", false);
    assert(!await visible(badge));
    await emit("DesktopActivity", "old", true);
    await emit("LocalChatsCleared");
    await resume();
    assert(!await visible(badge));
  });
});

test("native chat: editor layout", { timeout: 60000 }, async t => {
  const { read, frame, tap, key, type, cdp, commands, known, firstMessage } = await chat(t);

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
  await t.test("copying the AI instructions twice keeps the first message in place in all five languages", async () => {
    for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
      await firstMessage(1060, lang);
      const positions = () => read(`(() => {
        const box = s => document.querySelector(s).getBoundingClientRect();
        return [box(".msg-center .msg-words").top, box("#messages").height,
          box("#copy-ai").top, box("#copy-ai").height, box("#compose").top - box("#ai-actions").top];
      })()`);
      const initial = await positions();
      const samples = await track("document.querySelector('#copy-ai').click()", 300);
      await known("old");
      assert(samples.every(r => r.y === initial[0] && r.pane === initial[1] && r.ai === 36), lang);
      assert.deepEqual(await positions(), initial);
      await tap("#copy-ai");
      assert.deepEqual(await positions(), initial);
      assert.deepEqual(await read("copied"), ["instructions", "instructions"]);
      assert.deepEqual(await commands("WordsFor"), [["old"], ["old"]]);
      assert.deepEqual(initial.slice(-2), [36, 84]);
    }
  });

  await t.test("copying keeps the first message still and joining grows the editor upwards", async () => {
    await firstMessage(1280);
    await type("draft");
    await key("ArrowLeft", 37, 8);
    const selection = () => read("[document.activeElement === editor, editor.value, editor.selectionStart, editor.selectionEnd]");
    const before = await selection();
    assert.deepEqual(before, [true, "draft", 4, 5]);
    await tap("#invite");
    const copy = await track("0", 900);
    assert.deepEqual(await read("[copied, activeCopy]"), [["link"], true]);
    assert.equal(await read("document.querySelector('#ai-hint').innerText"), "邀请链接已复制，发给对方");
    assert.equal(await read("document.querySelector('#copy-ai span').innerText"), "接入我的 AI");
    assert(copy.every(r => r.height === 40 && r.invite === 36 && r.ai === 36));
    assert(copy.every(r => r.x === copy[0].x && r.y === copy[0].y && r.pane === copy[0].pane));
    assert.deepEqual(await selection(), before);
    const frames = await join();
    assert.equal(await read("editor.placeholder"), "补充一句，双方都能看到");
    assert(frames.every(r => r.bottom === 792 && r.radius === "20px" && r.inset === 10));
    assert(frames.every((r, i) => !i || r.height >= frames[i - 1].height));
    assert(frames.some(r => r.height > 40 && r.height < 74));
    assert.deepEqual([frames.at(-1).height, frames.at(-1).width], [74, 620]);
    assert.deepEqual(await selection(), before);
    const close = await track({ t: "HydrateLink", a: [{ channel_id: "old", link_id: "L", owner_is_me: true,
      state: "Connected", agent_label: "Codex" }] });
    assert(close.every(r => r.bottom === 792 && r.radius === "20px" && r.inset === 10));
    assert(close.every((r, i) => !i || r.height <= close[i - 1].height));
    assert(close.some(r => r.height > 40 && r.height < 74));
    assert.equal(close.at(-1).height, 40);
    assert.deepEqual(await selection(), before);
    await type("!");
    assert.equal(await read("editor.value"), "draf!");
    assert.equal((await commands("SendMessage")).length, 1);
  });

  await t.test("reduced motion, the six-line draft and the phone keep their own sizes", async () => {
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await firstMessage(1280);
    const frames = await join();
    assert(frames.slice(1).every(r => r.height === 74 && r.width === 620));
    await type("one\ntwo\nthree\nfour\nfive\nsix\nseven");
    assert.deepEqual(await read("[document.querySelector('#compose').getBoundingClientRect().height, " +
      "getComputedStyle(document.querySelector('#compose')).borderRadius]"), [174, "20px"]);
    await firstMessage(1000);
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1000, height: 540, mobile: false, deviceScaleFactor: 3 });
    await frame();
    const short = await join();
    assert(short.every(r => r.bottom === 536 && r.x === short[0].x && r.y === short[0].y));
    await firstMessage(390);
    assert((await join()).every(r => r.height === 48 && r.width === 358 && r.radius === "24px"));
  });
});
