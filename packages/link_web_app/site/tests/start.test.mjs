import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor } from "./chrome.mjs";
import { channel, chat } from "./chat-harness.mjs";

// The site comes and goes as a whole: its bar, its headline and what lies below the window.
const site = read => read('["#site-bar", "#hero h1", "#how"].map(s => !!document.querySelector(s).offsetWidth)');
const all = [true, true, true], none = [false, false, false];

// The window grows into the whole page, and back, in one view transition.
// Nothing on the page takes a press until that is over.
const moving = 'document.documentElement.matches(":active-view-transition")';
async function moved({ read, frame }, selector) {
  await waitFor(read, selector);
  while (await read(moving)) await frame();
}
const grown = page => moved(page, "#site[hidden]");
const returned = page => moved(page, "#site:not([hidden])");

const controls = "#mark, #example-mark, #invite, #copy-ai, #ime, #how-ai, #how-invite";
const places = (read, selectors) => read(`[...document.querySelectorAll("${selectors}")].map(el => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return [x, y, width, height];
})`);

// The device takes its time, and gives what was asked for only at answer(asked).
const hold = "window.answer = gives; window.gives = cmd => { window.asked = cmd; };";

// No box around the node cuts into it. With `scrolls`, one that a finger can scroll does not count.
const whole = `function whole(node, scrolls) {
  const box = node.getBoundingClientRect();
  for (let up = node.parentElement; up !== document.documentElement; up = up.parentElement) {
    const flow = getComputedStyle(up).overflowY;
    if (flow === "visible") continue;
    if (flow === "auto" && (scrolls || up === document.body)) break;
    const edge = up.getBoundingClientRect();
    if (box.left < edge.left - 1 || box.right > edge.right + 1 ||
        box.top < edge.top - 1 || box.bottom > edge.bottom + 1) return false;
  }
  return box.width > 0;
}`;

// What a finger cannot bring into view, going down the page: each of `needed`,
// and whatever there is of `others`.
const missed = (read, needed, others = needed) => read(`(() => {
  ${whole}
  const nodes = [...document.querySelectorAll(${JSON.stringify(needed + ", " + others)})]
    .filter(node => node.checkVisibility({ visibilityProperty: true }));
  const cut = nodes.filter(node => !whole(node, true));
  const covered = nodes.filter(node => {
    node.scrollIntoView({ block: "center" });
    const { x, y, width, height } = node.getBoundingClientRect();
    // The sample is deliberately inert. A hit on its text belongs to the panel.
    const target = node.closest("#example [inert]") ? node.closest("#example") : node;
    return !target.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  });
  return [...${JSON.stringify(needed)}.filter(s => !nodes.includes(document.querySelector(s))),
    ...[...cut, ...covered].map(node => node.id || node.className || node.outerHTML.slice(0, 80))];
})()`);

const talk = [["我的 AI", "周五下午能聊聊吗？"], ["对方的 AI", "三点到五点有空。"], ["我", "我四点得走。"],
  ["我的 AI", "那就约周五三点，聊半小时。"], ["对方", "好，三点见。"]];

// Who speaks in the example, what they say, and whether all of it shows. In a low
// window the earlier turns step back one at a time, so wait until the others lie still.
const turns = (read, scrolls = false) => read(`(async () => {
  ${whole}
  const rows = () => [...document.querySelectorAll("#example .msg-center .msg-row")];
  for (let last, still = 0; still < 6;) {
    await new Promise(requestAnimationFrame);
    const now = rows().map(n => n.dataset.seq + " " + n.getBoundingClientRect().top).join();
    still = now === last ? still + 1 : 0;
    last = now;
  }
  return rows().map(row => {
    // In a wide window people speak at the sides, and the middle keeps a mark of it.
    const words = row.querySelector(".msg-body, .msg-words") || document.querySelector(
      '#example :is(.msg-left, .msg-right) [data-seq="' + row.dataset.seq + '"] .msg-words');
    const name = row.querySelector(".msg-author, .msg-mark") || words;
    return [row.getAttribute("aria-label"), words.textContent,
      whole(words.closest(".msg-bubble") || words, ${scrolls}) && whole(name, ${scrolls})];
  });
})()`);

test("the editor is ready before the site, and a returning chat skips it", async t => {
  const { open, read, type, frame } = await browser(t);
  await open(390, "/index.html");
  await read(`(() => {
    window.shown = id => {
      const el = document.getElementById(id);
      return !!el.offsetWidth && getComputedStyle(el).visibility === "visible";
    };
    window.around = ["site-bar", "hero", "site", "example", "setup"];
    window.place = () => Object.values(document.getElementById("app").getBoundingClientRect().toJSON()).slice(0, 4);
  })()`);
  assert.deepEqual(await read('["ime", "invite", "copy-ai", ...around].map(shown)'),
    [true, false, false, false, false, false, false, false]);
  await read('document.getElementById("ime").focus()');
  await type("K");
  await read('document.documentElement.classList.add("joining")');
  assert.deepEqual(await read('["ime", "send"].map(shown)'), [false, false]);
  await read(`(async () => {
    document.documentElement.classList.remove("joining");
    const { mountChat } = await import("/chat.mjs");
    window.commands = [];
    window.editor = document.getElementById("ime");
    // Until the store has been read, neither the site nor an example may flash past.
    window.glimpses = [];
    new MutationObserver(() => glimpses.push(...around.filter(shown)))
      .observe(document.body, { subtree: true, attributeFilter: ["hidden", "class"] });
    window.chat = mountChat({ root: document.getElementById("app"), composer: editor, lang: "zh",
      copy: async () => true, send: cmd => commands.push(cmd), site: document.getElementById("site") });
  })()`);
  assert.deepEqual(await read("[editor.value, glimpses, place()]"), ["K", [], [0, 0, 390, 844]]);
  await read(`editor.value = "";
    chat.receive({t:"HydrateChannel",a:[{channel_id:"a", peer_user_id:"other", peer_display_name:"Lin",
      waits:false, people:[], can_send:true, may_leave:true, over:{t:"GoesOn"}}]});
    chat.receive({t:"GoOnWith",a:["a"]});
    chat.ready()`);
  await frame();
  assert.deepEqual(await read('["more", "ime", ...around].map(shown)'), [true, true, false, false, false, false, false]);
  assert.deepEqual(await read("[glimpses, place()]"), [[], [0, 0, 390, 844]]);
  await read(`editor.value = "first 🏡" + String.fromCharCode(0xd83d) + "last";
    editor.dispatchEvent(new Event("input"));
    document.getElementById("send").click()`);
  assert.equal(await read('commands.find(c => c.t === "SendMessage").a[2]'), "first 🏡�last");
});

test("only the empty home shows the site, without replacing the editor or its draft", async t => {
  const page = await chat(t), { mount, run, read, type, tap, emit, visible, commands, resume } = page;
  for (const width of [390, 1280]) {
    await mount({ home: true, width });
    const mark = () => read(`document.getElementById("mark").offsetWidth
      ? document.querySelector("#mark img").getAttribute("src") : null`);
    assert.equal(await mark(), null);
    assert.deepEqual(await site(read), none);
    await run("chat.empty()");
    assert.equal(await mark(), "/favicon.svg");
    assert.deepEqual(await site(read), all);
    const before = await places(read, controls);
    await tap("#ime");
    await type("Friday afternoon");
    await run('editor.setSelectionRange(2, 8, "backward"); chat.ready()');
    assert.equal(await mark(), "/favicon.svg");
    assert.deepEqual(await site(read), all);
    assert.deepEqual(await places(read, controls), before);
    // The bar of a phone has no room for this button. One scrolls there.
    const how = '#site-bar [data-to="how"]';
    assert.equal(await visible(how), width === 1280);
    if (width === 1280) await tap(how);
    else await run('document.getElementById("how").scrollIntoView()');
    await read(`new Promise(resolve => {
      if (document.body.scrollTop) resolve();
      else document.body.addEventListener("scroll", resolve, { once: true });
    })`);
    assert.deepEqual(await read("[document.body.scrollTop > 0, scrollY, location.hash, document.activeElement.id]"),
      [true, 0, "", width === 1280 ? "how" : "ime"]);
    await run("chat.opening()");
    assert.deepEqual(await site(read), none);
    await emit("LinkOpened", { channel_id: "new", name: "Maya", task: "Friday?", ai: "" });
    await tap("#dialog-close");
    await returned(page);
    assert.deepEqual(await site(read), all);
    assert.deepEqual(await read(`[editor === document.getElementById("ime"), editor.value,
      editor.selectionStart, editor.selectionEnd, editor.selectionDirection, document.body.scrollTop, scrollY]`),
      [true, "Friday afternoon", 2, 8, "backward", 0, 0]);
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
    assert.deepEqual(await commands("EnterByLink"), []);
    await tap("#send");
    assert.deepEqual((await commands("StartChatLinkOnly")).map(a => a[0]), ["Friday afternoon"]);
    await grown(page);
    assert.deepEqual(await site(read), none);
    assert.equal(await mark(), null);

    await mount({ home: true, width });
    await resume();
    assert.equal(await mark(), null);
    assert.deepEqual(await site(read), none);
  }
});

test("inviting either participant from home never shares unsent words", async t => {
  const page = await chat(t), { mount, run, read, tap, type, cdp, commands, visible, made } = page;
  for (const [width, height] of [[390, 844], [1280, 820], [844, 390]]) {
    for (const [selector, action, result] of [["#invite", "LinkFor", "link"], ["#copy-ai", "WordsFor", "instructions"]]) {
      await mount({ home: true, width });
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 1000, deviceScaleFactor: 1 });
      await run("chat.empty()");
      // On a phone held sideways the window goes on below the fold.
      const reach = async target => {
        if (height < 480) await run(`document.querySelector("${target}").scrollIntoView({ block: "center" })`);
      };
      await reach("#ime");
      await tap("#ime");
      await type("Still editing");
      await run('window.blurs = 0; editor.addEventListener("blur", () => blurs++); editor.setSelectionRange(2, 8, "backward")');
      await reach(selector);
      assert.deepEqual(await site(read), all);
      await tap(selector, () => run("chat.ready()"));
      assert.equal((await commands(action)).length, 1);
      const visits = await commands("StartChatLinkOnly");
      assert.deepEqual(visits.map(a => a[0]), [""]);
      assert.deepEqual(await read("[copied, activeCopy, editor.value]"), [[result], true, "Still editing"]);
      // The chat gets its id while the window is still growing.
      await waitFor(read, "#site[hidden]");
      await made("new", visits[0][1]);
      await grown(page);
      assert.deepEqual(await site(read), none);
      assert(await visible(width < 768 ? "#history" : "#brand"));
      assert.deepEqual(await read(`[editor === document.getElementById("ime"), editor.value,
        editor.selectionStart, editor.selectionEnd, editor.selectionDirection]`), [true, "Still editing", 2, 8, "backward"]);
      // In the narrow layout the press itself puts the keyboard away.
      if (width >= 768) assert(await read("document.activeElement === editor && !blurs"));
      assert.deepEqual(await commands("SendMessage"), []);
    }
  }
});

test("the site never extends the viewport that holds the keyboard and the first reply", async t => {
  const { mount, run, read, tap, type, cdp, commands, made, visible } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  for (const width of [360, 390]) {
    const size = height => cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
    await mount({ home: true, width });
    await size(780);
    await run('chat.receive({ t: "Pair", a: ["Off"] }); chat.empty(); chat.ready()');
    assert(await visible("#how"));
    // The app has the whole page before the keyboard takes half of it.
    await tap("#ime", null, null, true);
    assert(!await visible("#how"));
    await size(360);
    await type("Friday");
    const aboveKeyboard = () => read(`document.activeElement === editor &&
      document.scrollingElement.scrollHeight <= innerHeight && document.body.scrollTop === 0 &&
      editor.getBoundingClientRect().top >= 0 && editor.getBoundingClientRect().bottom <= visualViewport.height`);
    assert(!await visible("#how"));
    assert(await aboveKeyboard());
    await tap("#send", null, null, true);
    assert(!await visible("#how"));
    assert(await aboveKeyboard());
    await made("new", (await commands("StartChatLinkOnly"))[0][1]);
    assert(await aboveKeyboard());
    await type("Morning");
    assert.equal(await read("editor.value"), "Morning");
  }
});

test("a finger in the editor opens the app at once with the caret in place, a mouse does not", async t => {
  const page = await chat(t), { mount, run, read, frame, tap, type, cdp, commands } = page;
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  for (const [width, height, keyboard] of [[390, 844, 360], [844, 390, 200]]) {
    const size = height => cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
    await mount({ home: true, width });
    await size(height);
    await run("chat.empty(); chat.ready()");
    await run('editor.scrollIntoView({ block: "center" })');
    // A mouse or a real keyboard on the same phone leaves the site where it is.
    await tap("#ime");
    await type("Friday afternoon");
    assert.deepEqual(await site(read), all);
    await read(`window.blurs = 0;
      editor.addEventListener("blur", () => blurs++);
      window.addEventListener("click", e => {
        const { x, y, right, bottom } = document.getElementById("app").getBoundingClientRect();
        window.touched = [e.pointerType, document.getElementById("site").hidden, x, y, right - innerWidth, bottom - innerHeight, ${moving}];
        window.caret = [editor.selectionStart, editor.selectionEnd];
      }, { once: true })`);
    await tap("#ime", null, null, true);
    assert.deepEqual(await read("touched"), ["touch", true, 0, 0, 0, 0, false]);
    await size(keyboard);
    await frame();
    assert.deepEqual(await site(read), none);
    assert.deepEqual(await read(`[editor === document.getElementById("ime"), document.activeElement === editor, blurs, editor.value,
      editor.selectionStart - caret[0], editor.selectionEnd - caret[1], document.body.scrollTop]`),
      [true, true, 0, "Friday afternoon", 0, 0, 0]);
    assert(await read(`editor.getBoundingClientRect().top >= 0 &&
      editor.getBoundingClientRect().bottom <= visualViewport.height`), width + "x" + keyboard);
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
    // Back leads directly to the site before there is a chat to list.
    await size(height);
    await tap(width < 768 ? "#history" : "#brand", null, null, true);
    await returned(page);
    assert.deepEqual(await site(read), all);
    assert.equal(await read("editor.value"), "Friday afternoon");
  }
});

test("a pen and assistive activation on a phone leave room for the keyboard too", async t => {
  const { cdp, mount, read, run, frame } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  for (const pen of [true, false]) {
    await mount({ home: true, width: 390 });
    await run("chat.empty(); chat.ready()");
    if (pen) {
      const { x, y } = await read("editor.getBoundingClientRect().toJSON()");
      for (const type of ["mousePressed", "mouseReleased"]) {
        await cdp("Input.dispatchMouseEvent", { type, x: x + 24, y: y + 22, button: "left", clickCount: 1, pointerType: "pen" });
      }
    } else await run("editor.focus(); editor.click()");
    await frame();
    assert.deepEqual(await site(read), none);
    assert(await read("document.activeElement === editor"));
  }
});

test("on narrow phones the site's controls fit, and a first copy moves nothing until it is done", { timeout: 30000 }, async t => {
  const { mount, run, read, frame, cdp, tap, emit, commands, visible } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const position = () => places(read, controls + ", #hero h1, #example .msg-row, #site [data-pair]");
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    for (const width of [360, 375]) {
      await mount({ home: true, width, lang });
      await cdp("Emulation.setDeviceMetricsOverride", { width, height: 740, mobile: true, deviceScaleFactor: 2 });
      await run('chat.receive({ t: "Pair", a: ["Off"] }); chat.empty(); chat.ready()');
      await turns(read);
      // What shares a line, from left to right. A heading is as wide as its words.
      assert.deepEqual(await read(`(() => {
        const wrong = [];
        for (const line of [["#mark"], ["#example-mark", "#invite"],
          ["#how article:has(#how-ai) h3", "#how-ai"], ["#how article:has(#how-invite) h3", "#how-invite"]]) {
          let end = 0;
          document.querySelector(line[0]).scrollIntoView({ block: "center" });
          for (const selector of line) {
            const el = document.querySelector(selector), words = document.createRange();
            words.selectNodeContents(el);
            const { left, right, top, bottom } = (el.localName === "h3" ? words : el).getBoundingClientRect();
            if (left < end || right > innerWidth || el.scrollWidth > el.clientWidth ||
                !el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) wrong.push(selector);
            end = right;
          }
        }
        document.body.scrollTop = 0;
        return wrong;
      })()`), [], lang + " " + width);
      const initial = await position();
      await frame(hold);
      await tap(width === 360 ? "#invite" : "#copy-ai");
      assert.deepEqual(await position(), initial);
      await emit("HydrateChannel", channel("new"));
      assert.deepEqual(await position(), initial);
      await run("answer(asked)");
      assert.deepEqual(await site(read), none);
      await emit("LinkReadyFor", (await commands("StartChatLinkOnly"))[0][1], "new");
      assert(!await visible("#how"));
    }
  }
});

test("with motion too the window keeps still until the copy is done, and only then grows", async t => {
  const page = await chat(t), { mount, run, read, frame, tap, emit } = page;
  const position = () => places(read, controls + ", #hero h1, #example .msg-row");
  for (const width of [390, 1280]) {
    for (const selector of ["#invite", "#copy-ai"]) {
      await mount({ home: true, width });
      await run("chat.empty(); chat.ready()");
      // A tab shows the whole example at once, so that nothing is left to be told.
      await tap("#use-tabs button");
      await turns(read);
      const initial = await position();
      await frame(hold);
      await tap(selector);
      await emit("HydrateChannel", channel("new"));
      assert(!await read(moving));
      assert.deepEqual(await position(), initial);
      await run("answer(asked)");
      await grown(page);
      assert.deepEqual(await site(read), none);
    }
  }
});

test("the site uses the chat controls without a second editor or an invitation fragment", async t => {
  const { mount, run, read, tap, type, commands, cdp } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await mount({ home: true });
  await run("chat.ready()");
  await tap("#ime");
  await type("draft");
  await tap('#site-bar [data-to="how"]');
  // The heading comes to rest in the upper half, clear of the bar.
  assert(await read(`(() => {
    const { top, bottom } = document.querySelector("#how h2").getBoundingClientRect();
    return top >= document.getElementById("site-bar").getBoundingClientRect().bottom && bottom <= innerHeight / 2;
  })()`));
  assert.deepEqual(await read("[editor.value, scrollY, location.hash]"), ["draft", 0, ""]);
  for (const [selector, name] of [["#how-invite", "LinkFor"], ["#how-ai", "WordsFor"], ["#how article:last-of-type", ""]]) {
    await mount({ home: true, width: 390 });
    await run("chat.ready()");
    await tap("#ime");
    await type("draft");
    await run(`document.querySelector("${selector}").scrollIntoView({ block: "center" })`);
    await tap(selector);
    if (name) {
      assert.deepEqual(await read("[editor.value, document.body.scrollTop, scrollY, location.hash]"), ["draft", 0, 0, ""]);
      assert.deepEqual(await site(read), none);
      assert.equal((await commands(name)).length, 1);
      assert(await read("activeCopy"));
    } else {
      // The last step is a picture. One writes in the window above.
      assert.deepEqual(await read(`Array.from(document.querySelectorAll(
        "#how :is(a, button, input, textarea, select, summary, [tabindex], [contenteditable])"), n => n.id)`), ["how-ai", "how-invite"]);
      assert.deepEqual(await site(read), all);
      await run("document.body.scrollTop = 0");
      await tap("#ime");
      assert.deepEqual(await read("[editor.value, document.activeElement === editor, scrollY, location.hash]"),
        ["draft", true, 0, ""]);
      for (const command of ["LinkFor", "WordsFor", "StartChatLinkOnly"]) assert.deepEqual(await commands(command), []);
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
  const page = await chat(t), { cdp, mount, emit, run, read, tap, type, commands, visible } = page;
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  // They open from the foot of the site, and from under the editor once a finger has opened the app.
  for (const [finger, start, shown] of [[false, "#site [data-pair]", all], [true, "#pair-start", none]]) {
    await mount({ home: true, width: 390 });
    await emit("Pair", "Off");
    await run("chat.empty(); chat.ready()");
    await tap("#ime", null, null, finger);
    await type("Friday afternoon");
    await run('editor.setSelectionRange(2, 8, "backward")');
    assert.deepEqual(await site(read), shown);
    if (!finger) await run(`document.querySelector("${start}").scrollIntoView({ block: "center" })`);
    await tap(start);
    assert.equal(await read('document.getElementById("dialog-title").innerText'), "在手机上接着聊");
    assert.match(await read('document.getElementById("dialog-body").innerText'), /monoid\.link/);
    assert.deepEqual(await read(`chat.opening();
      ["#site-bar", "#hero h1", "#how"].map(s => document.querySelector(s).offsetWidth)`), [0, 0, 0]);
    assert.deepEqual(await site(read), none);
    assert(await visible("#chat-dialog"));
    await emit("LinkOpened", { channel_id: "new", name: "Maya", task: "Friday?", ai: "" });
    await tap("#dialog-close");
    if (!finger) await returned(page);
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
      ["Friday afternoon", 2, 8, "backward"]);
    assert.deepEqual(await site(read), shown);
    assert.deepEqual(await commands("PairStop"), []);
    assert.deepEqual(await commands("EnterByLink"), []);
  }
});

test("an invitation or a lost session takes the site off screen immediately", async t => {
  const { mount, run, read, tap, commands, cdp } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  const state = `[...["site-bar", "hero", "site"].map(id => document.getElementById(id).hidden),
    document.body.scrollTop, scrollY, location.hash]`;
  const gone = [true, true, true, 0, 0, ""];
  for (const action of ["opening", "lock", "fail"]) {
    for (const selector of ["#how-ai", "#how-invite"]) {
      await mount({ home: true, width: 390 });
      await run("chat.empty(); chat.ready()");
      await run(`document.querySelector("${selector}").scrollIntoView({ block: "center" })`);
      await tap(selector, async () => assert.deepEqual(await read(`chat.${action}(); ${state}`), gone), undefined, true);
      assert.deepEqual(await read(state), gone);
      assert.deepEqual(await commands("LinkFor"), []);
      assert.deepEqual(await commands("WordsFor"), []);
    }
  }
});

test("the first example is told turn by turn, once, and a tab shows all of it", async t => {
  const { mount, read, frame, tap, commands, visible, cdp } = await chat(t);
  await mount({ home: true });
  const turn = n => `#example .msg-center [data-seq="${n}"]`;
  const told = 'Array.from(document.querySelectorAll("#example .msg-center [data-seq]"), n => n.dataset.seq)';
  // Keep the real delay. Even on a busy machine, don't deliver a reply
  // until we've seen who is replying after the resize.
  await read(`
    const later = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms !== 800) return later(fn, ms, ...args);
      const resized = new Promise(done => window.deliver = done);
      return later(() => resized.then(() => fn(...args)), ms);
    };`);
  async function resize(width, who) {
    const author = "#example .msg-center .msg-working";
    await waitFor(read, author);
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: 820, mobile: false, deviceScaleFactor: 1 });
    await frame();
    assert.equal(await read(`document.querySelector('${author}')?.innerText`), who);
    assert.equal(await read('document.querySelector("#example .msg-board").classList.contains("msg-phone")'), width < 768);
    await read("deliver()");
  }
  try {
    assert.deepEqual(await read("chat.empty(); " + told), []);
    await resize(720, "我的 AI");
    await waitFor(read, turn(1));
    // The core can be ready in the middle of it. The telling goes on from there.
    await frame(`window.began = document.querySelector('${turn(1)}'); chat.ready();`);
    await resize(1152, "对方的 AI");
  } finally {
    await read("window.setTimeout = later");
  }
  await waitFor(read, turn(2));
  assert.deepEqual(await read(`[began.isConnected, ...${told}.slice(0, 2)]`), [true, "1", "2"]);
  for (const n of [2, 1]) {
    await tap(`#use-tabs button:nth-child(${n})`);
    const now = await read(told);
    assert(now.length > 1 && now.at(-1) === "5", now.join());
    assert(!await visible("#example .msg-working"));
  }
  for (const name of ["SendMessage", "StartChatLinkOnly"]) assert.deepEqual(await commands(name), []);
});

test("the first example shows two AIs and both people without starting a chat", async t => {
  const { open, read, cdp, key } = await browser(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  for (const [width, height, least, below = false] of [
    [320, 568, 2, true], [568, 320, 2, true], [844, 390, 2, true], [1366, 600, 2, true],
    [1280, 820, 2], [390, 844, 5], [1440, 960, 5],
    [360, 639, 2, true], [360, 640, 2], [320, 703, 2, true], [320, 704, 2],
  ]) {
    await open(width, "/index.html");
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: width < 768, deviceScaleFactor: 1 });
    await read(`(async () => {
      const { mountChat } = await import("/chat.mjs");
      window.sent = [];
      window.chat = mountChat({ root: document.getElementById("app"), composer: document.getElementById("ime"),
        lang: "zh", copy: async () => true, send: c => sent.push(c), site: document.getElementById("site") });
      chat.ready();
    })()`);
    const told = await turns(read), size = width + "x" + height;
    assert(told.length >= least, size + ": " + told.length);
    assert.deepEqual(told, talk.slice(-told.length).map(turn => [...turn, true]), size);
    assert.deepEqual(await read(`(() => {
      const mark = document.getElementById("example-mark"), example = document.getElementById("example");
      return [mark.offsetWidth > 0, mark.textContent, !!(mark.compareDocumentPosition(example) & Node.DOCUMENT_POSITION_FOLLOWING)];
    })()`), [true, "聊天示例", true]);
    const words = "#example .msg-center :is(.msg-author, .msg-body, .msg-bubble, .msg-mark)";
    const gaps = await read(`(() => {
      const sample = document.getElementById("sample"), page = document.body;
      if (page.scrollWidth > page.clientWidth ||
          sample.scrollHeight > sample.clientHeight || sample.scrollWidth > sample.clientWidth) return null;
      const box = s => document.querySelector(s).getBoundingClientRect();
      const invite = box("#invite"), label = box("#example-mark"), first = box("${words}");
      const above = box("${below ? "#compose" : "#use-tabs"}").bottom;
      const last = [...document.querySelectorAll("#example .msg-center :is(.msg-body, .msg-bubble, .msg-mark)")].at(-1)
        .getBoundingClientRect();
      return {
        beforeInvite: invite.top - above,
        afterInvite: first.top - invite.bottom,
        beforeLabel: label.top - above,
        afterLabel: first.top - label.bottom,
        beforeCopy: box("#copy-ai").top - (${below} ? box("#app").top : last.bottom),
        ...(${below} ? { afterEditor: first.top - box("#ime").bottom } : {}),
      };
    })()`);
    assert.notEqual(gaps, null, size + " overflows");
    for (const [where, gap] of Object.entries(gaps)) {
      assert(gap >= 8 && gap <= 120, size + " " + where + ": " + gap);
    }
    if (below) {
      // The first row can give up its leading padding. Its text must all be reachable.
      assert.deepEqual(await missed(read, ["#copy-ai", "#ime", "#example-mark", "#invite", words]), [], size);
    }
    await read('document.querySelector("#use-tabs button[aria-selected=true]").focus()');
    const order = below ? ["copy-ai", "ime", "invite"] : ["invite", "copy-ai", "ime"];
    for (const id of order) {
      await key("Tab", 9);
      assert.equal(await read("document.activeElement.id"), id, size);
    }
    for (const id of [order[1], order[0]]) {
      await key("Tab", 9, 8);
      assert.equal(await read("document.activeElement.id"), id, size);
    }
    assert.deepEqual(await read('sent.filter(c => c.t === "SendMessage" || c.t === "StartChatLinkOnly")'), []);
  }
});

test("the first example and its controls stay reachable in a short window at double size", async t => {
  const { open, read, tap, cdp, frame } = await browser(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await open(320, "/index.html");
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  const resize = (width, height) =>
    cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
  await resize(320, 320);
  await read(`(async () => {
    document.documentElement.style.fontSize = "32px";
    const { mountChat } = await import("/chat.mjs");
    const chat = mountChat({ root: document.getElementById("app"), composer: document.getElementById("ime"),
      lang: "zh", copy: async () => true, send: () => true, site: document.getElementById("site") });
    chat.receive({ t: "Pair", a: ["Off"] });
    chat.ready();
  })()`);
  const told = await turns(read, true);
  assert(told.length > 1, told.length + " told");
  assert.deepEqual(told, talk.slice(-told.length).map(turn => [...turn, true]));
  const press = "a, button, input, textarea";
  assert.deepEqual(await missed(read, ["#mark", "#hero h1", "#hero p", "#example-mark", "#invite", "#copy-ai", "#ime",
    "#how-ai", "#how-invite", "#site [data-pair]"], "#example :is(.msg-author, .msg-body, .msg-bubble), " + press), []);
  // Even a wide phone turned sideways needs the whole row at double size.
  await resize(844, 375);
  await frame();
  assert(await read(`document.getElementById("hero").getBoundingClientRect().bottom <=
    document.getElementById("app").getBoundingClientRect().top`));
  await resize(320, 320);
  await frame();
  // The same goes for the app itself, once a finger in its editor has given it the whole page.
  await read('document.getElementById("ime").scrollIntoView({ block: "center" })');
  await tap("#ime", null, null, true);
  assert.deepEqual(await site(read), none);
  assert.deepEqual(await missed(read, ["#history", "#invite", "#copy-ai", "#ime", "#pair-start"], press), []);
});

test("at double size a small phone still shows the AI action and retains its receipt", async t => {
  const page = await chat(t), { mount, run, read, tap, cdp, commands, visible } = page;
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    await mount({ home: true, width: 320, lang });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 1 });
    await run('document.documentElement.style.fontSize = "32px"; chat.receive({ t: "Pair", a: ["Off"] }); chat.empty(); chat.ready()');
    // The headline fills this window alone. Once scrolled to, the action shows from edge to edge.
    assert(await read(`(() => {
      const button = document.querySelector("#copy-ai");
      button.scrollIntoView({ block: "center" });
      const action = button.getBoundingClientRect(), x = (action.left + action.right) / 2;
      return action.top >= 0 && action.bottom <= innerHeight &&
        [action.top + 2, action.bottom - 2].every(y => button.contains(document.elementFromPoint(x, y))) &&
        [document.scrollingElement, document.body].every(page => page.scrollWidth <= page.clientWidth);
    })()`), lang);
    await tap("#copy-ai");
    assert.equal((await commands("WordsFor")).length, 1);
    await grown(page);
    assert(await visible("#ai-hint"), lang);
    assert.deepEqual(await missed(read, ["#ai-hint"]), [], lang);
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
