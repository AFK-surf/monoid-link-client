// The site and an open chat share one real editor.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chat, myAI } from "./chat-harness.mjs";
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
      await check("#app-get .solid", "body");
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

test("back from the site to the same words, reading position and draft, even with a new arrival", async t => {
  const { cdp, mount, resume, emit, run, read, tap, frame, type, visible } = await chat(t);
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
    if (width === 390) await tap("#history");
    await tap(width === 390 ? "#list-brand" : "#brand");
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

test("a single tab stop chooses a complete, quiet, read-only example in each language", async t => {
  const { cdp, mount, read, run, key, speech, tap } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    const words = siteWords(lang);
    await mount({ home: true, width: 390, lang, assets });
    await run("chat.empty()");
    await tap("#use-0");
    const past = new Set();
    for (const [i, name] of words.tabs.entries()) {
      if (i) await key("ArrowRight", 39);
      const tab = "#use-" + i;
      assert.equal((await speech(tab, "tab"))[0], name);
      assert.equal((await speech("#example", "tabpanel"))[0], name);
      const [active, selected, focusable, controls, transcript, quiet] = await read(`(() => {
        const panel = document.querySelector("#example");
        return [document.activeElement.id, document.querySelector('[aria-selected=true][role=tab]').id,
          [...document.querySelectorAll('[role=tab]')].filter(n => n.tabIndex === 0).length,
          document.activeElement.getAttribute("aria-controls"), panel.firstElementChild.textContent,
          panel.lastElementChild.inert && !panel.closest('[aria-live]')];
      })()`);
      assert.deepEqual([active, selected, focusable, controls, quiet], [tab.slice(1), tab.slice(1), 1, "example", true]);
      assert.equal(transcript.split("\n").length, 5);
      past.add(transcript);
    }
    assert.equal(past.size, 4);
    await key("ArrowRight", 39);
    assert.equal(await read("document.activeElement.id"), "use-0");
    await key("ArrowLeft", 37);
    assert.equal(await read("document.activeElement.id"), "use-3");
    await key("Home", 36);
    assert.equal(await read("document.activeElement.id"), "use-0");
    await key("End", 35);
    assert.equal(await read("document.activeElement.id"), "use-3");
    await run("chat.ready()");
    assert.deepEqual(await read("[sent, copied, location.hash]"), [[], [], ""]);
  }
});

test("the comparison responds to touch and arrow keys, with both shares read out", async t => {
  const { cdp, mount, read, run, tap, key, speech } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await mount({ home: true, width: 390, assets });
  await run('chat.empty(); chat.ready(); document.getElementById("veil").scrollIntoView({block:"center"})');
  const selector = "#veil input";
  const words = siteWords("zh");
  assert.equal((await speech(selector, "slider"))[0], words.slider);
  const position = () => read(`(() => {
    const control = document.querySelector("#veil input");
    return [control.valueAsNumber, control.getAttribute("aria-valuetext"),
      document.querySelector("#veil .grip").getBoundingClientRect().left];
  })()`);
  const [start, label, left] = await position();
  assert.equal(label, words.plain + " " + start + "% · " + words.cipher + " " + (100 - start) + "%");
  await tap(selector, null, 64, true);
  const [next, , right] = await position();
  assert(next > start && right > left);
  await run('document.querySelector("#how-invite").focus({preventScroll:true})');
  await key("Tab", 9);
  assert(await read('document.activeElement.matches("#veil input")'));
  await key("ArrowLeft", 37);
  const [at, text, x] = await position();
  assert.equal(at, next - 1);
  assert(x < right);
  assert.equal(text, words.plain + " " + at + "% · " + words.cipher + " " + (100 - at) + "%");
  assert.deepEqual(await read("[sent, copied, location.hash]"), [[], [], ""]);
});

test("an action below the fold expands that card, using the original press to copy once", async t => {
  const { cdp, mount, tap, read, run, visible, commands, made, type } = await chat(t);
  for (const [width, ai, reduced] of [[1280, true, false], [390, false, false], [390, true, true]]) {
    await cdp("Emulation.setEmulatedMedia", { features: [reduced ? reduce : { ...reduce, value: "no-preference" }] });
    await mount({ width, home: true, assets });
    const target = ai ? "#how-ai" : "#how-invite";
    await run(`chat.empty(); chat.ready(); editor.focus({preventScroll:true});
      const transition = document.startViewTransition.bind(document);
      window.sources = [];
      document.startViewTransition = draw => {
        sources.push(document.querySelector("article.expand button")?.id);
        return window.turn = transition(draw);
      };`);
    await type("keep for later");
    await run(`document.querySelector("${target}").scrollIntoView({block:"center"})`);
    await tap(target);
    const [[first, req]] = await commands("StartChatLinkOnly");
    assert.equal(first, "");
    await made("new", req);
    await read("window.turn?.finished.then(() => true)");
    assert.deepEqual(await read("[sources, activeCopy, copied, editor.value]"),
      [reduced ? [] : [target.slice(1)], true, [ai ? "instructions" : "link"], "keep for later"]);
    assert(!await visible("#site"));
    assert(await visible("#ime"));
    assert.equal((await commands("StartChatLinkOnly")).length, 1);
    assert.deepEqual(await commands("SendMessage"), []);
  }
});

test("How shows the reason for a failed press and lets the same person retry", async t => {
  const { cdp, mount, tap, run, read, commands } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const [width, ai] of [[390, false], [1280, true]]) {
    await mount({ width, home: true, assets });
    const target = ai ? "#how-ai" : "#how-invite";
    await run(`chat.empty(); chat.ready();
      const original = window.gives;
      window.gives = ({ t, a: [place] }) => {
        window.gives = original;
        const words = t === "WordsFor";
        chat.receive({ t: "GivesNot", a: [place, words ? "WordsOf" : "LinkOf", words ? "" : place, "Try again"] });
      };
      document.querySelector("${target}").scrollIntoView({block:"center"});`);
    await tap(target);
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
    assert.deepEqual(await read("copied"), []);
    assert(await read(`(() => {
      const reason = document.querySelector("${ai ? "#ai-hint" : "#chat-help"}");
      const r = reason.getBoundingClientRect();
      return reason.innerText.includes("Try again") && r.top >= 0 && r.bottom <= innerHeight && r.width > 0;
    })()`), target);
    const retry = ai ? "copy-ai" : "invite";
    assert.equal(await read("document.activeElement.id"), retry);
    await tap("#" + retry);
    assert.deepEqual(await read("copied"), [ai ? "instructions" : "link"]);
    assert.equal((await commands("StartChatLinkOnly")).length, 1);
  }
});

test("a keyboard user who starts from How can continue from the same action in the chat", async t => {
  const { cdp, mount, read, run, key, commands, made } = await chat(t);
  for (const [width, ai] of [[1280, true], [390, false]]) {
    await cdp("Emulation.setEmulatedMedia", { features: [ai ? reduce : { ...reduce, value: "no-preference" }] });
    await mount({ width, home: true, assets });
    await run(`chat.empty(); chat.ready();
      const enter = document.startViewTransition.bind(document);
      document.startViewTransition = draw => window.turn = enter(draw);
      document.getElementById("${ai ? "how-ai" : "how-invite"}").focus()`);
    await key("Enter", 13);
    const [[, req]] = await commands("StartChatLinkOnly");
    await made("new", req);
    await read("window.turn?.finished.then(() => true)");
    assert.equal(await read("document.activeElement.id"), ai ? "copy-ai" : "invite");
    await key("Tab", 9);
    assert.equal(await read("document.activeElement.id"), ai ? "ime" : "copy-ai");
    assert.deepEqual(await read("copied"), [ai ? "instructions" : "link"]);
  }
});

test("the arrived core leaves an in-progress composition and the first press in the same editor", async t => {
  const { cdp, mount, read, run, tap, type, frame, emit, commands } = await chat(t);
  for (const [width, touch, lang] of [[1280, false, "zh"], [390, true, "zh"], [320, true, "ja"]]) {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await mount({ home: true, width, lang, assets });
    await run(`chat.empty(); window.start = editor; window.ends = 0;
      editor.addEventListener("compositionend", () => { ends++; });
      window.box = () => ["#ime", "#copy-ai", "#invite"].map(s => {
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

test("without scripting the guide is readable and the chat cannot accept input", async t => {
  const { cdp, open } = await chat(t);
  await cdp("Emulation.setScriptExecutionDisabled", { value: true });
  for (const width of [320, 1280]) {
    await open(width, "/index.html");
    const { nodes } = await cdp("Accessibility.getFullAXTree");
    const roles = role => nodes.filter(n => n.role.value === role && !n.ignored).map(n => n.name.value);
    const headings = roles("heading");
    assert(headings.includes("怎么用"));
    assert(headings.some(s => s.includes("服务器看不到")));
    assert(roles("StaticText").some(s => s.includes("JavaScript")));
    for (const role of ["button", "textbox", "slider", "tab"]) assert.deepEqual(roles(role), [], role);
    const { cssContentSize } = await cdp("Page.getLayoutMetrics");
    assert(cssContentSize.width <= width);
  }
});

test("opening the site keeps the expanded remark or an unfinished new chat", async t => {
  const { cdp, mount, resume, say, tap, newDraft, visible, run, frame, read, type } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const width of [390, 1280]) {
    const phone = width === 390;
    const roundTrip = async () => {
      if (phone) await tap("#history");
      await tap(phone ? "#list-brand" : "#brand");
      assert(await visible("#site-chats"));
      assert(!await visible("#messages [data-seq]"));
      await tap("#site-chats");
      await frame();
      assert(!await visible("#chat-list"));
    };
    await mount({ home: true, width, assets });
    await resume();
    await say("1", 0, true);
    await say("2", 1, true);
    await say("3", 2);
    await tap("#more");
    await tap("#fold-ai");
    assert(!await visible('#messages .msg-center [data-seq="1"]'));
    if (phone) {
      await tap("#more");
      await tap("#dialog-body button:first-child");
      await tap('#messages dialog[open] [data-seq="3"] button');
    } else await tap('#messages .msg-left [data-seq="3"] button');
    const chosen = '#messages .msg-center [data-seq="3"].msg-picked';
    assert(await visible(chosen));
    await roundTrip();
    assert(await visible('#messages .msg-center [data-seq="1"]'));
    assert(await visible(chosen));
    await newDraft(phone);
    await tap("#ime");
    await type("The next chat");
    await run('editor.setSelectionRange(0, 3)');
    await roundTrip();
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd]"), ["The next chat", 0, 3]);
    assert(await visible("#setup"));
  }
});

test("the first press still lands on the same action when sign-in arrives", async t => {
  const { cdp, mount, read, run, tap, commands } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const [width, lang] of [[320, "ja"], [390, "zh"], [1280, "en"]]) {
    const touch = width < 768;
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
    for (const target of ["site-app", "invite", "copy-ai"]) {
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
        target === "site-app" ? [] : [target === "invite" ? "link" : "instructions"]);
      assert.equal((await commands("StartChatLinkOnly")).length, target === "site-app" ? 0 : 1);
    }
  }
});

test("the AI name stays together in the narrow Japanese window", async t => {
  const { mount, run, read, cdp } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  await mount({ home: true, width: 320, lang: "ja", assets });
  await run("chat.empty(); chat.ready()");
  const lines = await read(`(() => {
    const hint = document.querySelector("#ai-hint span").firstChild;
    const range = document.createRange();
    range.setStart(hint, hint.data.indexOf("Claude"));
    range.setEnd(hint, hint.data.indexOf("Code") + 4);
    return [...range.getClientRects()].map(box => box.top);
  })()`);
  assert.equal(new Set(lines).size, 1, "Claude Code");
});
