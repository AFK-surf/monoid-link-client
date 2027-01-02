// Shared browser chat harness for packages/link_web_app/site/tests/chat-*.test.mjs.
// Node 24 and Chrome. Set CHROME to the browser executable if needed.
import assert from "node:assert/strict";
import { uiBrowser, waitFor } from "./chrome.mjs";

export const myAI = { channel_id: "old", link_id: "L", owner_is_me: true,
  state: "Connected", agent_label: "Claude", label: "我的 AI", call_back: "return" };
export const theirAI = { ...myAI, link_id: "R", owner_is_me: false, agent_label: "Codex", label: "Maya 的 AI" };

export function channel(channel_id, peer_user_id = "") {
  return {
    channel_id, peer_user_id, peer_display_name: peer_user_id ? "Maya" : "", people: [],
    over: { t: "GoesOn", a: [], text: "" }, can_send: true, waits: !peer_user_id,
    may_remove: !!peer_user_id, may_leave: !peer_user_id,
  };
}

// Each group has a fresh tab, loopback server and time limit.
export async function chat(t) {
  const { open, back, read, frame, tap, key, type: rawType, cdp } = await uiBrowser(t);
  async function type(text) {
    // Under heavy CI contention, Chrome's HTML autofocus on #ime can settle
    // after navigation or closing a modal list. Ensure an editable field holds
    // focus (without stealing focus from an open dialog) before typing.
    const focused = await read(`(() => {
      const a = document.activeElement;
      if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.isContentEditable)) return true;
      const ime = document.getElementById("ime");
      if (!ime || ime.disabled || document.querySelector("dialog[open]:not(#chat-list)")) return true;
      ime.focus({ preventScroll: true });
      return document.activeElement === ime;
    })()`);
    if (!focused) await waitFor(read, "#ime:focus");
    return rawType(text);
  }
  const enter = () => key("Enter", 13);
  const network = offline => cdp("Network.emulateNetworkConditions", {
    offline, downloadThroughput: -1, uploadThroughput: -1, latency: 0,
  });
  const commands = async name => (await read("sent")).filter(c => c.t === name).map(c => c.a);
  const visible = selector => read(`!!document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().width`);
  async function run(expression) {
    await read(expression);
    await frame();
  }
  // Deliver one snapshot in order, then wait for its paint. Keep separate
  // turns wherever a test reads the page or inspects an outgoing command.
  const receive = (...events) => `for (const e of ${JSON.stringify(events)}) chat.receive(e);`;
  const event = (...events) => frame(receive(...events));
  const emit = (t, ...a) => event({ t, a });
  const say = (seq, position, agent = false) => event({
    t: "HydrateMessage", previous: -1, position,
    a: [{ channel_id: "old", seq, row: "0", note: { t: "Said", a: [] },
      shown_body: agent ? "reply" : "same", author: agent ? "Maya 的 AI" : "Maya",
      mine: false, agent, sent_at_ms: "500" }],
  });
  async function mount({
    width = 1280, joining = false, before = "", lang = "zh", safari = false, home = false,
    deviceScaleFactor, assets = {}, bareJoin = false, openPrivacy = false,
  } = {}) {
    await open(width, home ? "/index.html" : "/", deviceScaleFactor);
    // Wait for the browser to autofocus the editor before typing into the
    // unmounted page. Otherwise the first action will wait for paint.
    if (before) {
      await frame();
      await type(before);
    }
    // Only the Pion and clipboard ports are replaced. Load the real HTML,
    // controllers and message list, including their event handlers.
    await read(`(async () => {
      const { mountChat } = await import("/chat.mjs");
      window.sent = [];
      window.copied = [];
      // Some tests need to choose the click count, coordinates or timestamp.
      window.pressAndClick = (target, click) => {
        target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, isPrimary: true }));
        target.dispatchEvent(click);
      };
      window.editor = document.querySelector("#ime");
      // What lets somebody in is made on the device. It answers in the press.
      window.link = "link";
      window.gives = ({ t, a: [place] }) => chat.receive({ t: "Gives", a: t === "WordsFor"
        ? [place, "WordsOf", "L", "instructions", "20000"] : [place, "LinkOf", place, link, "20000"] });
      window.chat = mountChat({
        root: document.querySelector("#app"), composer: editor, lang: ${JSON.stringify(lang)}, joining: ${joining}, safari: ${safari},
        site: document.getElementById("site"), startOnSite: ${home && !joining}, assets: ${JSON.stringify(assets)},
        bareJoin: ${bareJoin}, openPrivacy: ${openPrivacy},
        send: cmd => { sent.push(cmd); if (/^(Words|Link)For$/.test(cmd.t)) gives(cmd); return true; },
        copy: async text => { window.activeCopy = navigator.userActivation.isActive; copied.push(text); return true; },
      });
      await import("/sheets.mjs");
    })()`);
  }

  async function openHistory(touch = false) {
    if (!await visible("#chat-list")) await tap("#history", null, 8, touch);
  }
  async function resume(room = channel("old", "peer")) {
    await frame(receive(
      { t: "HydrateChannel", a: [room] },
      { t: "GoOnWith", a: [room.channel_id] },
    ) + `{
      chat.ready();
      const ime = document.getElementById("ime");
      if (!ime.value && !document.querySelector("#messages .msg-bubble") && !document.getElementById("chat-dialog").open && !document.getElementById("removed-here")) {
        if (!document.getElementById("chat-list").open) document.getElementById("history").click();
        const label = ${JSON.stringify(room.peer_display_name || "")};
        const btn = (label && document.querySelector('#rooms .room-row[aria-label=' + JSON.stringify(label) + ']')) || document.querySelector("#rooms .room-row");
        btn?.click();
        if (!ime.disabled && !document.getElementById("chat-dialog").open) ime.focus({ preventScroll: true });
      }
    }`);
  }
  function made(id, request) {
    return event(
      { t: "HydrateChannel", a: [channel(id)] },
      { t: "LinkReadyFor", a: [request, id] },
    );
  }
  // The server has the words for my AI by now.
  async function known(channel_id, link_id = "L") {
    await emit("HydrateLink", { channel_id, link_id, owner_is_me: true, state: "WaitingRedeem" });
  }
  async function deliverFirst(request, expected, sent_at_ms = "500") {
    await made("old", request);
    const [[channel_id, id, body]] = await commands("SendMessage");
    assert.deepEqual([channel_id, body], ["old", expected]);
    await event(
      { t: "HydrateMessage", previous: -1, position: 0, a: [{
        channel_id, seq: "1", row: "0", note: { t: "Said", a: [] },
        shown_body: body, author: "Lin", mine: true, agent: false, sent_at_ms,
      }] },
      { t: "MessageSendResult", a: [id, channel_id, true, false, ""] },
    );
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

  async function newDraft(touch = false) {
    assert(!await visible("#new-chat"));
    await openHistory(touch);
    const [name, description] = await speech("#list-new");
    assert(name && !description);
    assert.equal(name, await read('document.getElementById("list-new").innerText'));
    await tap("#list-new", null, 8, touch);
  }

  async function localAI(selector = null, touch = false) {
    const target = selector || (await read('document.getElementById("conversation")?.classList.contains("blank") ? "#home-ai" : "#copy-ai"'));
    await tap(target, null, null, touch);
    const action = ".picker #dialog-body > button:nth-child(2)";
    await waitFor(read, action);
    await tap(action, null, null, touch);
  }

  return {
    localAI, open, back, read, frame, tap, key, type, cdp, enter, network, commands, visible, run, event, emit, newDraft, openHistory,
    say, mount, resume, made, known, deliverFirst, speech, firstMessage,
  };
}

export async function copyChat(t) {
  const page = await chat(t);
  const { open, run, read, resume } = page;
  const copied = "已复制，等你的 AI 进来…", refused = "没复制成，先别贴，再点一次";
  const hint = () => read('document.querySelector(document.getElementById("conversation")?.classList.contains("blank") ? "#blank-status" : "#ai-status").textContent');
  const note = () => read('document.querySelector("#chat-note").textContent');
  const wait = ms => run(`new Promise(r => setTimeout(r, ${ms}))`);

  async function mount(ready = true, width = 1280, lang = "zh") {
    await open(width, "/index.html");
    await read(`(async () => {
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
      await import("/sheets.mjs");
    })()`);
    if (ready) await resume(channel("first-chat"));
  }

  return { ...page, mount, copied, refused, hint, note, wait };
}
