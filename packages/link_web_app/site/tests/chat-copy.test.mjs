// Node 24 and Chrome. Set CHROME to the browser executable if needed.
// node --test packages/link_web_app/site/tests/chat-copy.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { chatWords } from "../chat-words.mjs";
import { locales } from "../locale.mjs";
import { myAI, channel, chat, copyChat } from "./chat-harness.mjs";

test("native chat: copying", { timeout: 45000 }, async t => {
  const { localAI, newDraft, openHistory, mount, run, read, tap, emit, commands, made, known, copied, refused, hint, note, wait, speech } = await copyChat(t);

  await t.test("a press copies in its own gesture, before the server knows of the new chat", async () => {
    for (const [button, kind, text] of [["#home-ai", "WordsFor", "words for "], ["#home-invite", "LinkFor", "link into "]]) {
      await mount();
      await (button === "#home-ai" ? localAI() : tap(button));
      await newDraft();
      await (button === "#home-ai" ? localAI() : tap(button));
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
      await (button === "#home-ai" ? localAI() : tap(button));
      assert.deepEqual((await commands(kind)).at(-1), ["new-chat"], "the next one is for the chat itself");
    }
  });

  await t.test("a press before the core has loaded waits for nothing but the core, and copies once", async () => {
    await mount(false);
    await localAI();
    await wait(250);
    assert.deepEqual(await read("[gestures, writes, sent]"), [[true], [], []]);
    assert.equal(await hint(), "正在准备…");
    assert(await read('document.querySelector("#home-ai").disabled'));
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
    await localAI();
    await newDraft();
    await localAI();
    const [[, , card]] = await commands("StartChatLinkOnly");
    const receipt = [[{ t: "WordsOf", a: ["id of " + card] }]];
    assert.deepEqual(await commands("GaveOut"), receipt);
    await run("old.resolve()");
    assert.deepEqual(await commands("GaveOut"), receipt);
    assert.deepEqual(await read("writes"), ["words for first-chat", "words for " + card]);
    await openHistory();
    await tap("#rooms button");
    assert.equal(await hint(), refused);

    // Opening the list must be enough, even if there is no subsequent copy.
    await run("old = Promise.withResolvers()");
    await localAI();
    await tap("#list-close");
    await tap("#history");
    await run('old.reject(Error("left the chat"))');
    assert.deepEqual(await read("writes"), ["words for first-chat", "words for " + card, "words for first-chat"]);
    assert.deepEqual(await commands("GaveOut"), receipt);
  });

  await t.test("a late recall cannot replace the receipt of a newer invitation", async () => {
    await mount();
    await run('delayed = "return"');
    await emit("HydrateLink", { ...myAI, channel_id: "first-chat" });
    await emit("ChatHere", "first-chat", [], [["L", "Away"]]);
    await tap("#notice button");
    assert.deepEqual(await read("writes"), ["return"]);
    await tap("#home-invite");
    assert.equal(await note(), "已复制，发给对方");
    await run('old.reject(Error("late"))');
    assert.deepEqual(await read("writes"), ["return", "link into first-chat"]);
    assert.equal(await note(), "已复制，发给对方");
  });

  await t.test("words that turn out to be no good leave a newer recall in progress", async () => {
    await mount();
    await localAI();
    await run('delayed = "return"');
    await emit("HydrateLink", { ...myAI, channel_id: "first-chat" });
    await emit("ChatHere", "first-chat", [], [["L", "Away"]]);
    await tap("#notice button");
    await emit("GivesNot", "first-chat", "WordsOf", "id of first-chat", "late");
    await run("old.resolve()");
    assert.deepEqual(await read("writes"), ["words for first-chat", "return"]);
    assert.equal(await note(), "已复制，粘贴给原来的 AI");
  });

  await t.test("on a device that did not ask my AI in, a press calls that one back, and only once it is out is a new one asked in", async () => {
    await mount();
    // (what `link_core::room_number_by_link` makes of the link L)
    const back = "monoid-link room history bnqpsdgy";
    await emit("HydrateLink", { ...myAI, channel_id: "first-chat", call_back: back });
    await emit("ChatHere", "first-chat", [], [["L", "Away"]]);
    for (const times of [1, 2, 3]) {
      await tap("#notice button");
      assert.deepEqual(await read("writes"), Array(times).fill(back));
      assert.equal(await note(), "已复制，粘贴给原来的 AI");
    }
    assert.deepEqual(await commands("WordsFor"), [], "no second one is asked in");
    await emit("LinkDisconnected", "first-chat", "L");
    await localAI();
    assert.deepEqual(await commands("WordsFor"), [["first-chat"]], "it is out: a new one is asked in");
    assert.deepEqual(await read("writes"), [back, back, back, "words for first-chat"]);
  });

  await t.test("a late invitation write leaves the unsent message's copy receipt alone", async () => {
    await mount();
    await run('delayed = "link into first-chat"');
    await tap("#home-invite");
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
    await localAI();
    await emit("HydrateProfile", "me", "Lin");
    assert.notEqual(await hint(), refused);
    assert.notEqual(await read('document.querySelector("#home-ai").innerText'), "再试一次");
    assert.deepEqual(await commands("GaveOut"), []);
    await run("old.resolve()");
    assert.equal(await hint(), copied);
  });

  await t.test("what the server never took is no good, and the next press gives another", async () => {
    await mount();
    await newDraft();
    await localAI();
    const [[, request, card]] = await commands("StartChatLinkOnly");
    assert.equal(await hint(), copied);
    // The device says so of the words first, and then that there is no chat.
    await emit("GivesNot", card, "WordsOf", "id of " + card, "offline");
    await emit("LinkAgainFailed", request, "offline");
    assert.equal(await hint(), "刚才复制的内容不能用。offline");
    assert.equal(await read('document.querySelector("#home-ai").textContent'), "再试一次");
    await run('nth = "2nd "');
    await localAI();
    assert.equal((await commands("StartChatLinkOnly")).length, 2);
    assert.equal(await hint(), copied);
    await emit("GivesNot", card, "WordsOf", "id of " + card, "late");
    assert.equal(await hint(), copied, "the ones before are of no interest any more");

    // A link can be on its way to somebody by then: this stays till another one is copied.
    await mount();
    await tap("#home-invite");
    const help = () => read('document.querySelector("#notice").innerText');
    assert.equal(await note(), "已复制，发给对方");
    await emit("GivesNot", "first-chat", "LinkOf", "first-chat", "offline");
    assert.equal(await help(), "刚才复制的内容不能用。offline");
    assert.equal(await note(), "", "it isn't said to be copied as well");
    assert.equal(await read('document.querySelector("#home-invite").textContent'), "复制邀请链接");
    await tap("#home-invite");
    assert.equal(await help(), "");
    assert.equal(await note(), "已复制，发给对方");

    await mount(true, 1280);
    await tap("#home-invite");
    assert.equal(await read('document.querySelector("#home-invite").textContent'), "已复制");
    await emit("GivesNot", "first-chat", "LinkOf", "first-chat", "offline");
    assert.equal(await help(), "刚才复制的内容不能用。offline");
    assert.equal(await read('document.querySelector("#home-invite").textContent'), "复制邀请链接");
  });

  await t.test("the copy receipt stays in the same pill in every language", async () => {
    const box = () => read('document.querySelector("#home-invite").getBoundingClientRect().toJSON()');
    const text = () => read('document.querySelector("#home-invite span").textContent');
    for (const width of [390, 1280]) {
      for (const lang of locales) {
        const words = chatWords(lang);
        await mount(true, width, lang);
        assert.equal(await text(), width < 768 ? words.inviteShort : words.invite);
        const before = await box();
        await tap("#home-invite");
        assert.equal(await text(), words.copied);
        assert.deepEqual(await box(), before, lang);
      }
    }
  });

  await t.test("a link counts as out once it is copied and its chat has a name, whichever comes first", async () => {
    const out = [[{ t: "LinkOf", a: ["new-chat"] }]];
    const title = () => read('document.querySelector("#home-invite").textContent');
    for (const first of ["copied", "made", "refused"]) {
      await mount();
      await run('gives = ({ a: [place] }) => chat.receive({ t: "Gives", a: [place, "LinkOf", place, "the link", "20000"] })');
      await newDraft();
      const before = await title();
      // Check both sides of the preparation delay independently of how long
      // the browser needs to deliver the room id on a busy machine.
      if (first !== "copied") await run(`
        delayed = "the link";
        document.execCommand = () => false;
        const later = window.setTimeout;
        window.setTimeout = (fn, ms, ...args) => {
          if (ms !== 200) return later(fn, ms, ...args);
          window.prepare = fn;
          window.setTimeout = later;
        };`);
      await tap("#home-invite");
      const [[, request]] = await commands("StartChatLinkOnly");
      assert.deepEqual(await commands("GaveOut"), []);
      if (first === "copied") assert.equal(await title(), "已复制");
      await made("new-chat", request);
      if (first !== "copied") {
        // The chat is there within the press. What it says changes once, when the browser is done.
        assert.deepEqual([await commands("GaveOut"), await title()], [[], before]);
        await run("prepare()");
        assert.deepEqual([await commands("GaveOut"), await title()], [[], "正在准备…"]);
        await run(first === "made" ? "old.resolve()" : 'old.reject(Error("denied"))');
        if (first === "refused") {
          assert.equal(await title(), before, "it can still be copied by hand");
          await run('document.querySelector("#copy-close").click()');
        }
      }
      assert.deepEqual(await commands("GaveOut"), first === "refused" ? [] : out);
      assert.equal(await title(), first === "refused" ? "复制邀请链接" : "已复制");
    }
  });

  await t.test("a link that is out and lets nobody in yet says so in its chat and on the list, till it does", async () => {
    const seen = () => read(`["#home-ai", "#home-invite", "#chat-note", "#notice", "#blank-status"].map(s => {
      const node = document.querySelector(s);
      return node.offsetWidth ? node.innerText : "";
    })`);
    const row = async () => {
      await openHistory();
      const text = await read('document.querySelector("#rooms small").innerText');
      const [, description] = await speech("#rooms button");
      assert.equal(description, text === title ? title : undefined);
      await run('if (document.querySelector("#chat-list").matches(":modal")) document.querySelector("#chat-list").close()');
      return text;
    };
    const waits = yes => emit("LinkWaits", "first-chat", yes);
    const [title, more] = ["链接还没生效", "联网后回到这里，会自动重试。"];
    for (const width of [390, 1280]) {
      const linkDefault = width < 768 ? "复制链接" : "复制邀请链接";
      const steps = (warning = "", link = linkDefault) => ["拉入 AI", link, "", warning, ""];
      await mount(true, width);
      // Nobody has it: there is nothing to wait for.
      await waits(true);
      assert.deepEqual(await seen(), steps());
      assert.equal(await row(), "等对方加入");
      await run('delayed = "link into first-chat"; document.execCommand = () => false');
      await tap("#home-invite");
      await run('old.reject(Error("denied"))');
      await run('document.querySelector("#copy-close").click()');
      assert.equal((await seen())[0], "拉入 AI", "a refused copy is not out");
      await run('delayed = ""');
      await tap("#home-invite");
      assert.deepEqual(await seen(), steps(title + "\n" + more, "已复制"));
      await waits(false);
      assert.deepEqual(await seen(), steps("", "已复制"));
      assert.equal(await row(), "等对方加入");
      await waits(true);
      assert.equal(await row(), title);
      // The next page is told that it went out, and then that it still waits.
      await mount(true, width);
      await emit("GivenBefore", "first-chat", true, "", "0");
      await waits(true);
      assert.deepEqual(await seen(), steps(title + "\n" + more));
      await emit("WsConnectionState", false);
      assert.deepEqual(await seen(), steps(title + "\n" + more), "the title says it, and nothing says it again");
      await emit("WsConnectionState", true);
      // Keep the more specific link warning even when the connection is lost.
      const first = { channel_id: "first-chat", req_id: "m", at_ms: "500", shown_body: "Friday?",
        state: { t: "WaitsForNet", text: "", a: [] }, can_discard: true };
      await emit("UnsentMessages", [first]);
      await emit("WsConnectionState", false);
      assert.equal(await read('document.querySelector("#notice").innerText'), title + "\n" + more);
      assert.equal(await row(), title);
      // The first line names the chat. A second one is not what the list has to say of it as long as the link waits.
      await emit("UnsentMessages", [first, { ...first, req_id: "n", at_ms: "501", shown_body: "At noon?" }]);
      assert.equal(await row(), title);
      await waits(false);
      assert.equal(await row(), "At noon?");
      await waits(true);
      assert.equal(await row(), title);
      await emit("GivesNot", "first-chat", "LinkOf", "first-chat", "late");
      assert.equal(await read('document.querySelector("#notice").innerText'), "刚才复制的内容不能用。late");
      // Whoever came in by it says that it works, whatever is told of it after that.
      await emit("GivenBefore", "first-chat", true, "", "0");
      await emit("HydrateChannel", channel("first-chat", "peer"));
      await waits(true);
      assert.equal(await read('document.querySelector("#notice").innerText'), "正在重连");
      assert.notEqual(await row(), title);
    }
  });

  await t.test("on a slow connection it says not to paste yet, until the server has the words", async () => {
    await mount();
    await localAI();
    assert.equal(await hint(), copied);
    await wait(3300);
    assert.equal(await hint(), "已复制，正在等待服务端确认链接，请稍候再粘贴");
    await known("first-chat", "id of first-chat");
    assert.equal(await hint(), copied);
  });
});

test("native chat: copying by hand and retrying", { timeout: 45000 }, async t => {
  const { localAI, newDraft, openHistory, mount, run, read, tap, key, type, frame, emit, commands, made, copied, refused, hint, note, wait, cdp } = await copyChat(t);

  await t.test("large Japanese copy labels fit a narrow phone before and after a refusal", async () => {
    await mount(true, 280, "ja");
    await run(`document.documentElement.style.fontSize = "32px";
      document.execCommand = () => false;
      delayed = "words for first-chat";
      window.box = id => document.getElementById(id).getBoundingClientRect()`);
    const fits = () => read('box("home-ai").right <= box("chat-foot").right + 1');
    const fitsOnOneLine = () => read(`["copy-btn", "copy-close"].every(id => {
      const label = document.createRange();
      label.selectNodeContents(document.getElementById(id));
      return label.getClientRects().length === 1 && box(id).height >= 44 &&
        box(id).top === box("copy-btn").top && box(id).right <= innerWidth;
    })`);
    assert(await fits());
    await localAI();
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
    await localAI();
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
    await localAI();
    const writing = await hint();
    await run('old.reject(Error("denied"))');
    assert.deepEqual(await read('[document.querySelector("#copy-bar").hidden, document.querySelector("#copy-input").value]'),
      [false, "words for first-chat"]);
    return writing;
  }
  const close = () => run('document.querySelector("#copy-close").click()');

  await t.test("Escape returns to the button that opened manual copy", async () => {
    await mount();
    await run('delayed = "link into first-chat"; document.execCommand = () => false; document.querySelector("#home-invite").focus()');
    await key("Enter", 13);
    await run('old.reject(Error("denied"))');
    assert.equal(await read("document.activeElement.id"), "copy-btn");
    await key("Escape", 27);
    await frame();
    assert(await read('document.querySelector("#copy-bar").hidden'));
    assert.equal(await read("document.activeElement.id"), "home-invite");
  });

  await t.test("neither a late refusal nor a failed retry interrupts a new edit", async () => {
    await mount();
    await run('delayed = "words for first-chat"; document.execCommand = () => false');
    let draft = "";
    for (const [button, addition] of [["#home-ai", "still"], ["#copy-btn", " typing"]]) {
      await run("old = Promise.withResolvers()");
      await (button === "#home-ai" ? localAI() : tap(button));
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
      await (button === "#copy-ai" ? localAI() : tap(button));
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
    for (const button of ["#home-ai", "#copy-btn"]) {
      await run("old = Promise.withResolvers()");
      await (button === "#home-ai" ? localAI() : tap(button));
      await tap("#ime");
      await run("events.length = 0");
      assert.deepEqual(await read("[document.activeElement.id, events]"), ["ime", []], button);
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
    await openHistory();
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
    await openHistory();
    await tap("#rooms button");
    await localAI();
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
    await localAI();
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
    assert(await read('document.querySelector("#home-ai").disabled'));
    assert.equal(await hint(), "等你的 AI 进来…");
    await emit("AiWaits", "first-chat", "fresh", { t: "Trying", text: "trying to join" });
    assert.equal(await hint(), "trying to join");
  });

  await t.test("a new copy drops what was said of the last invitation", async () => {
    await mount();
    await localAI();
    await emit("AiWaits", "first-chat", "id of first-chat", { t: "Stopped", text: "expired" });
    assert.equal(await hint(), "expired");
    await run('nth = "2nd "');
    await localAI();
    assert.equal(await hint(), copied);
  });

  await t.test("calling an AI back says how the copy went while the buttons are hidden", async () => {
    for (const ok of [true, false]) {
      await mount();
      if (!ok) await run('delayed = "return"; document.execCommand = () => false');
      await emit("HydrateLink", { ...myAI, channel_id: "first-chat" });
      await emit("ChatHere", "first-chat", [], [["L", "Away"]]);
      await tap("#notice button");
      if (!ok) {
        await run('old.reject(Error("denied"))');
        await close();
      }
      assert(await read('document.querySelector("#home-ai").hidden'));
      assert.equal(await note(), ok ? "已复制，粘贴给原来的 AI" : refused);
    }
  });

  await t.test("removing this device cancels an old copy before a fresh invitation", async () => {
    await mount();
    await run('delete navigator.clipboard.write; delayed = "link into first-chat"');
    await tap("#home-invite");
    assert.deepEqual(await read("writes"), ["link into first-chat"]);
    await emit("RemovedHere", "Mac · Safari");
    await tap("#invite");
    assert.deepEqual(await commands("StartAnew"), [[]]);
    const [[, request, card]] = await commands("StartChatLinkOnly");
    await made("new-chat", request);
    await run('old.reject(Error("late failure"))');
    assert.deepEqual(await commands("LinkFor"), [["first-chat"], [card]]);
    assert.deepEqual(await read("writes"), ["link into first-chat", "link into " + card]);
    assert.deepEqual(await commands("GaveOut"), [[{ t: "LinkOf", a: ["new-chat"] }]]);
    assert.equal(await read('document.querySelector("#home-invite").textContent'), "已复制");
    assert(await read('document.querySelector("#copy-bar").hidden'));
  });

  await t.test("manual copy leaves both lines of a desktop invitation above it", async () => {
    await mount(true, 1000, "ja");
    await run(`document.documentElement.style.fontSize = "130%";
      navigator.clipboard.writeText = async () => { throw Error("denied"); };
      document.execCommand = () => false`);
    await tap("#home-invite");
    const clear = () => read(`(() => {
      const offer = document.querySelector("#copy-bar").getBoundingClientRect();
      return offer.height > 0 && offer.top >= document.querySelector("#chat-bar").getBoundingClientRect().bottom
        && offer.bottom <= innerHeight;
    })()`);
    assert(await clear());
    await emit("HydrateLink", { ...myAI, channel_id: "first-chat" });
    assert(await clear());
    await cdp("Emulation.setDeviceMetricsOverride", { width: 900, height: 260, mobile: false, deviceScaleFactor: 1 });
    await run(`document.documentElement.style.fontSize = "200%";
      document.querySelector("#chat-bar").scrollIntoView({ block: "start" });
      document.querySelector("#copy-close").scrollIntoView({ block: "nearest" })`);
    assert(await clear());
    await tap("#copy-close");
    await newDraft();
    assert(!await read('document.querySelector("#new-chat")'));
  });

  await t.test("changing chats and opening an invitation clear the manual copy bar", async () => {
    await mount();
    await run(`navigator.clipboard.writeText = async () => { throw Error("denied"); };
      document.execCommand = () => false`);
    const manual = () => read('[document.querySelector("#copy-bar").hidden, document.querySelector("#copy-input").value]');
    async function offer() {
      await tap("#home-invite");
      assert.deepEqual(await manual(), [false, "link into first-chat"]);
      assert(await read(`document.querySelector("#copy-bar").getBoundingClientRect().top >=
        document.querySelector("#chat-bar").getBoundingClientRect().bottom`));
    }
    await offer();
    await newDraft();
    assert.deepEqual(await manual(), [true, ""]);
    await openHistory();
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
      for (const s of ["#more", "#dialog-body .member", "#dialog-body button:first-child"]) await tap(s);
      await read(`new Promise((ok, no) => {
        let n = 0;
        const f = () => document.querySelector("#dialog-title")?.textContent === "更换 AI" ? ok()
          : ++n > 120 ? no(Error("picker timeout")) : setTimeout(f, 20);
        f();
      })`);
      await tap("#dialog-body button:nth-child(2)");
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
  const { localAI, newDraft, openHistory, mount, emit, run, read, tap, commands, made, known } = await chat(t);
  const copied = "已复制，等你的 AI 进来…";
  const hint = () => read('document.querySelector(document.getElementById("conversation")?.classList.contains("blank") ? "#blank-status" : "#ai-status").textContent');
  async function start() {
    await mount();
    await emit("HydrateChannel", channel("first-chat"));
    await emit("GoOnWith", "first-chat");
    await run(`gives = ({ a: [place] }) => chat.receive({ t: "Gives", a: [place, "WordsOf", place, "words for " + place, "20000"] });
      chat.ready()`);
    await tap("#rooms button");
    await localAI();
  }
  // Words for an AI went out of both chats.
  async function both() {
    await start();
    await newDraft();
    await localAI();
    const [[, key, card]] = await commands("StartChatLinkOnly");
    await made("new-chat", key);
    assert.deepEqual(await read("copied"), ["words for first-chat", "words for " + card]);
    return card;
  }
  async function backToFirst() {
    await openHistory();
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
    await localAI();
    assert.deepEqual((await commands("WordsFor")).at(-1), ["new-chat"]);
    assert.equal(await read("copied.at(-1)"), "words for new-chat");
    assert.equal(await hint(), copied);
  });

  await t.test("nothing can be given: the reason stands at the button, and nothing is copied", async () => {
    await start();
    await run('gives = ({ a: [place] }) => chat.receive({ t: "GivesNot", a: [place, "WordsOf", "", "try later"] })');
    await localAI();
    assert.deepEqual(await read("copied"), ["words for first-chat"]);
    assert.equal(await hint(), "try later");
    assert(!await read('document.querySelector("#home-ai").disabled'));
  });

  await t.test("nothing can be given for a new chat: none is made, and the next press makes one", async () => {
    for (const [press, id] of [["#copy-ai", '"WordsOf", ""'], ["#invite", '"LinkOf", place']]) {
      await mount();
      await run("chat.ready()");
      await run(`window.yes = gives; gives = ({ a: [place] }) => chat.receive({ t: "GivesNot", a: [place, ${id}, "try later"] })`);
      await (press === "#copy-ai" ? localAI() : tap(press));
      assert.deepEqual([await commands("StartChatLinkOnly"), await read("copied")], [[], []]);
      assert.match(await read("document.body.innerText"), /try later/);
      await run("gives = yes");
      await (press === "#copy-ai" ? localAI() : tap(press));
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
    assert.equal(await hint(), "");
    await localAI();
    assert.equal((await read("copied")).length, 2);
    assert.equal(await hint(), copied);
  });
});
