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
      })()`), ["24px", "8px 16px", "44px", "rgb(13, 13, 13)"], target);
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
    assert(count >= 15, String(count));
    assert.deepEqual(small, [], String(width));
  }
  // The icon stands alone in the narrow bar. A press beside it, above or below, is still its own.
  const [name, ...rows] = await read(`(() => {
    const mark = document.getElementById("mark"), { x, y, width, height } = mark.getBoundingClientRect();
    const reached = from => Array.from({ length: width }, (_, at) => document.elementFromPoint(x + at + .5, y + from))
      .filter(node => mark.contains(node)).length;
    return [mark.innerText, ...[.5, 1.5, 2.5, height / 2, height - 2.5, height - 1.5, height - .5].map(reached)];
  })()`);
  assert.equal(name, "");
  assert(Math.min(...rows) >= 16, rows.join(" "));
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
  const { cdp, mount, read, run, key, speech, tap, frame } = await chat(t);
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

    // On desktop the reply and its line share a row in the booking example.
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1140, height: 820, mobile: false, deviceScaleFactor: 1 });
    await frame();
    const [question, gap] = await read(`(() => {
      const ask = document.querySelector('[data-site="roomAnswer"]');
      const reply = document.querySelectorAll("#how .mine :is(svg, .msg-bubble)");
      const top = Math.min(...[...reply].map(node => node.getBoundingClientRect().top));
      return [ask.textContent, top - ask.getBoundingClientRect().bottom];
    })()`);
    assert.equal(question, words.roomAnswer);
    assert.ok(Number.isFinite(gap) && gap >= 0, "the reply clears the question in " + lang + ", gap " + gap);
  }
});

test("the comparison responds to touch and arrow keys, with both shares read out", async t => {
  const { cdp, mount, read, run, tap, key, speech } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await mount({ home: true, width: 390, assets });
  await run("chat.empty(); chat.ready()");
  await run('document.getElementById("veil").scrollIntoView({block:"center"})');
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
        // Only the pressed card can own the transition name in the old view.
        const card = document.querySelector("article.expand");
        sources.push([card.querySelector("button").id, getComputedStyle(card).viewTransitionName,
          getComputedStyle(document.getElementById("app")).viewTransitionName]);
        return window.turn = transition(draw);
      };`);
    await type("keep for later");
    await run(`document.querySelector("${target}").scrollIntoView({block:"center"})`);
    await tap(target);
    const [[first, req]] = await commands("StartChatLinkOnly");
    assert.equal(first, "");
    await made("new", req);
    await read("window.turn?.finished.then(() => true)");
    assert.deepEqual(await read(`[sources, getComputedStyle(document.getElementById("app")).viewTransitionName,
      activeCopy, copied, editor.value]`),
      [reduced ? [] : [[target.slice(1), "app", "none"]], "app", true, [ai ? "instructions" : "link"], "keep for later"]);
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
      };`);
    // The editor has its focus by now. As that comes, the browser scrolls to it.
    await run(`document.querySelector("${target}").scrollIntoView({block:"center"})`);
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
    } else {
      await tap("#split");
      await tap('#messages .msg-left [data-seq="3"] button');
    }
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

test("the example follows the page breakpoint, including a narrow desktop with a scrollbar", async t => {
  const { cdp, mount, read, run, frame } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce, { name: "prefers-color-scheme", value: "dark" }] });
  await mount({ home: true, width: 768, lang: "en", assets });
  await run("chat.empty(); chat.ready()");
  for (const width of [768, 767, 815, 816, 831, 1024]) {
    const mobile = width < 768;
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: 820, mobile, deviceScaleFactor: 1 });
    await frame();
    const [paper, sample, font] = await read(`(() => {
      const board = getComputedStyle(document.querySelector("#example .msg-board"));
      return [getComputedStyle(document.querySelector("#app")).backgroundColor, board.backgroundColor, board.fontSize];
    })()`);
    assert.deepEqual([sample, font], [paper, mobile ? "17px" : "14px"], String(width));
  }
});

test("the names of the example stand beside its controls until the text is large", async t => {
  const { cdp, mount, read, run, frame } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  const beside = () => read(`(() => {
    const [names, invite] = ["#chat-heading", "#invite"].map(q => document.querySelector(q).getBoundingClientRect());
    return Math.abs(names.top + names.height / 2 - invite.top - invite.height / 2) < 4;
  })()`);
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    await mount({ home: true, width: 1280, lang, assets });
    await run("chat.empty(); chat.ready()");
    for (const width of [768, 1100, 1280]) {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height: 900, mobile: false, deviceScaleFactor: 1 });
      await frame();
      assert(await beside(), `${lang} at ${width}`);
    }
    await run('document.documentElement.style.fontSize = "200%"');
    await frame();
    assert(!await beside(), lang + " at double size");
    await run('document.documentElement.style.fontSize = ""');
  }
});

test("a short example drops the covered turns together but keeps one that just fits", async t => {
  const { cdp, mount, run, read, tap } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  await mount({ home: true, width: 900 });
  // Scroll offsets round to a pixel. With two fractional rows above it,
  // the third text starts at .75px, and at 1px once it is the first.
  await run(`
    const css = new CSSStyleSheet();
    css.replaceSync('#example .msg-center .msg-scroll { flex: 0 0 285px }' +
      '#example .msg-center .msg-row { box-sizing: border-box; height: 100px }' +
      '#example .msg-center :is([data-seq="1"], [data-seq="2"]) { height: 99.875px }');
    document.adoptedStyleSheets = [css];
    window.port = css.cssRules[0].style;
    window.secondWasFirst = false;
    new MutationObserver(changes => {
      if (changes.some(({ target }) => target.matches('.msg-first[data-seq="2"]'))) secondWasFirst = true;
    }).observe(document.getElementById("example"), { subtree: true, attributeFilter: ["class"] });
    chat.empty();
    chat.ready();
  `);
  const turns = () => read('[...document.querySelectorAll("#example .msg-center .msg-row")].map(r => r.dataset.seq)');
  assert.deepEqual(await turns(), ["3", "4", "5"]);
  assert.equal(await read("secondWasFirst"), false);
  // A time label after a long pause can disappear when the previous turn
  // goes away. Give the third row that extra height until it comes first.
  await run(`document.adoptedStyleSheets[0].insertRule(
    '#example .msg-center [data-seq="3"]:not(.msg-first) { height: 130px }');`);
  await tap("#use-tabs button:nth-child(2)");
  assert.deepEqual(await turns(), ["3", "4", "5"]);
  // One pixel less leaves no clearance above the third name.
  await run(`port.flexBasis = "284px"`);
  await tap("#use-tabs button:first-child");
  assert.deepEqual(await turns(), ["4", "5"]);
});

test("the last two turns can grow the example without leaving space on a later visit", async t => {
  const { cdp, mount, read, run, frame } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  await mount({ home: true, width: 390, lang: "en" });
  await run("chat.empty(); chat.ready()");
  const size = () => read('document.getElementById("example").clientHeight');
  const normal = await size();
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 1 });
  await run('document.documentElement.style.fontSize = "200%"');
  assert(await size() > normal);
  assert(await read('document.querySelectorAll("#example .msg-row").length >= 2'));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  await run('document.documentElement.style.fontSize = ""');
  await frame();
  assert.equal(await size(), normal);
});

test("Back from the first edit returns to the site without losing a selection or showing an empty list", async t => {
  const { cdp, mount, run, read, visible, tap, type, back, frame, commands } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const system of [false, true]) {
    await mount({ home: true, width: 390, assets });
    await run("chat.empty(); chat.ready()");
    const copy = () => read('["copy-ai", "ai-hint"].map(id => document.getElementById(id).innerText)');
    const initial = await copy();
    await tap("#ime", null, null, true);
    assert(!await visible("#site-bar"));
    const full = await copy();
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
  const { mount, run, emit, visible, tap, read } = await chat(t);
  for (const width of [390, 1280]) {
    await mount({ home: true, width, assets });
    await run("chat.empty(); chat.ready()");
    await emit("SignIn", "Out", "", false);
    assert(await visible("#site-sign #sign-in"));
    assert(!await visible("#site-profile"));
    await emit("HydrateProfile", "", "Lin");
    await tap("#site-profile");
    assert.equal(await read('document.querySelector("#dialog-body input").value'), "Lin");
    assert(await visible("#dialog-body #sign-in"));
    assert(await visible("#dialog-body .danger"));
    await tap("#dialog-close");
    await emit("HydrateProfile", "", "");
    assert(!await visible("#site-profile"));
    await emit("Devices", [{}, {}]);
    assert(!await visible("#site-sign #sign-in"));
    await tap("#site-profile");
    assert(await visible("#dialog-body #sign-in"));
    assert(await visible("#open-devices"));
    await tap("#dialog-close");
    await emit("SignIn", "In", "", true);
    assert(!await visible("#site-profile"));
    assert.equal(await read('document.querySelector("#site-sign #sign-in").innerText'), "取回聊天");
  }
});

test("the person joining can visit the site and return to the same draft", async t => {
  const { cdp, mount, emit, run, tap, type, commands, visible, read, frame } = await chat(t);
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
    if (phone) await tap("#history");
    await tap(phone ? "#list-brand" : "#brand");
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
    if (!phone) await tap("#brand");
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
  const { cdp, mount, emit, run, read, visible, tap, type, commands, made } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [reduce] });
  for (const next of ["send", "invite", "how-ai", "retry", "discard"]) {
    const phone = next === "discard";
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await mount({ home: true, width: phone ? 390 : 1280, assets });
    await run("chat.empty(); chat.ready(); editor.focus()");
    const placeholder = await read("editor.placeholder");
    await type("Friday afternoon");
    await tap("#send", null, null, phone);
    const [[, req]] = await commands("StartChatLinkOnly");
    await emit("LinkAgainFailed", req, "Could not start");
    await tap(phone ? "#history" : "#brand", null, null, phone);
    assert(await visible("#site-chats"));
    assert(!await visible("#chat-help"));
    assert.equal(await read("editor.placeholder"), placeholder);
    if (next === "send") {
      await tap("#ime");
      await type("Saturday morning");
      await tap("#send");
    } else if (next === "retry") {
      await tap("#site-chats");
      await tap("#messages .msg-actions button:last-child");
    } else {
      if (next === "how-ai") await run('document.getElementById("how-ai").scrollIntoView({ block: "center" })');
      await tap(next === "discard" ? "#invite" : "#" + next, null, null, phone);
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
    await tap("#history", null, null, phone);
    await tap("#list-new", null, null, phone);
    assert(!(await messages()).includes("Friday afternoon"), next);
    assert(!await visible(retry), next);
  }
});
