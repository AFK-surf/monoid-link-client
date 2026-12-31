import assert from "node:assert/strict";
import { test } from "node:test";
import { uiBrowser } from "./chrome.mjs";

test("one virtual transcript handles 10,000 messages without losing its anchor", async t => {
  const { open, read } = await uiBrowser(t);
  await open(1280);
  const mounted = await read(`(${transcript})()`);
  assert(mounted > 0 && mounted < 200, "bounded DOM window");
});

async function transcript() {
  const { avatarFor } = await import("/avatar.mjs");
  const { chatWords } = await import("/chat-words.mjs");
  const { mountMessages } = await import("/messages.mjs");
  const { putMessage, room: createRoom, roomName } = await import("/rooms.mjs");
  const root = document.createElement("main");
  document.body.replaceChildren(root);
  const frame = () => new Promise(requestAnimationFrame);
  const settle = async () => { await frame(); await frame(); await frame(); };
  const rect = node => node.getBoundingClientRect();
  const list = () => root.querySelector(".msg-center .msg-scroll");
  const top = node => rect(node).top;
  const visible = (view, row) => rect(row).bottom > top(view) && top(row) < rect(view).bottom;

  function expect(value, what) {
    if (!value) throw new Error(what);
  }

  async function visibility(page, say) {
    const chat = { ...createRoom("visible"), me: "Lin", peer: "Maya" };
    const put = (m, previous = -1, position = previous < 0 ? chat.messages.length : previous) =>
      putMessage(chat, { ...m, previous, position });
    const show = () => page.show({ ...chat });
    const seqs = view => [...view.querySelectorAll(".msg-row")].map(n => n.dataset.seq).join();
    const note = (seq, t, visible, row = "0") => ({
      ...say(seq, t), row, speaker_role: "SystemNote", note: { t, text: t }, visible,
    });
    put(say(1, "same"));
    put(say(2, "before"));
    put(say(3, "same", false, true));
    show();
    await settle();
    put(say(2, "corrected"), 1);
    show();
    put(note(4, "Unread", true));
    show();
    await settle();
    expect(list().querySelector('[data-seq="2"]').textContent === "corrected" && seqs(list()) === "1,2,3,4",
      "a middle replacement and an append in the same frame both render");

    put({ ...say(2, "hidden"), visible: false }, 1);
    put(note(0, "AiIn", false, "1"), -1, 0);
    put(note(0, "PersonIn", false, "2"), -1, 1);
    put(note(5, "Unread", false));
    put(note(6, "WaitingOtherDevice", true));
    put(note(7, "WaitingOtherDevice", false));
    put({ ...say(8, "hidden AI", true), visible: false });
    show();
    await settle();
    expect(seqs(list()) === "1,3,4,6", "hidden rows never appear");
    put(say(9, "answer", true));
    put({ ...say(10, "hidden", false, true), visible: false, sent_at_ms: String(Date.now()) });
    show();
    await settle();
    expect(seqs(list()) === "1,3,4,6,9", "only visible messages join the transcript");
    put({ ...say(2, "same"), visible: true }, 3);
    put({ ...say(3, "same", false, true), visible: false }, 4);
    show();
    await settle();
    expect(seqs(list()) === "1,2,4,6,9", "apply visibility corrections to the right row");
    chat.folded = true;
    show();
    await settle();
    put({ ...say(11, "hidden AI", true), visible: false, sent_at_ms: String(Date.now()) });
    put({ ...say(12, "new"), sent_at_ms: String(Date.now()) });
    show();
    await settle();
    expect(seqs(list()) === "1,2,4,6,9,12" && list().querySelector(".msg-new")?.dataset.seq === "12",
      "a hidden AI cannot displace the latest visible answer or animate");
    put({ ...say(2, "same"), visible: false }, 3);
    show();
    await settle();
    expect(!root.querySelector('[data-seq="2"]'), "remove hidden messages");
    put(note(0, "AiIn", false, "3"), -1, 2);
    const last = chat.messages.length - 1;
    put({ ...chat.messages[last], author: "Lin" }, last);
    put({ ...say(13, "latest"), sent_at_ms: String(Date.now()) });
    show();
    await settle();
    expect(!list().querySelector('[data-seq="12"].msg-new') && list().querySelector('[data-seq="13"].msg-new'),
      "a suppressed insertion and rename do not replay a previous arrival");
  }

  async function visibleHistory(page, messages) {
    const chat = createRoom("history");
    for (const [position, m] of messages.entries()) {
      putMessage(chat, { ...m, previous: -1, position, visible: position % 5 !== 0 });
    }
    // Count source reads instead of timing the browser on a particular machine.
    let reads = 0;
    chat.messages = new Proxy(chat.messages, {
      get(rows, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return rows[key];
      },
    });
    const show = working => page.show({ ...chat, working, me: "Lin", peer: "Maya" });
    show();
    await settle();
    list().scrollTop = 306000;
    await settle();
    const [first, next] = [...list().querySelectorAll(".msg-row")].filter(row => visible(list(), row));
    const y = top(next);
    reads = 0;
    show([{ link: { link_id: "L", owner_is_me: true }, author: "My AI" }]);
    roomName(chat, { peer: "Peer" });
    await settle();
    expect(reads === 0, "a status change and title lookup do not scan history");
    const append = (seq, visible) => putMessage(chat, {
      ...messages[0], seq, visible, previous: -1, position: chat.messages.length,
    });
    append("10001", false);
    append("10002", true);
    show();
    await settle();
    expect(reads === 2 && next.isConnected && Math.abs(top(next) - y) < 2, "read just the appended rows");
    const position = Number(first.dataset.seq) - 1;
    putMessage(chat, { ...chat.messages[position], previous: position, visible: false });
    show();
    append("10003", true);
    show();
    await settle();
    expect(!first.isConnected && next.isConnected && Math.abs(top(next) - y) < 2,
      "keep the next visible row pinned when the row at the top disappears");
  }

  const sent = [], copied = [];
  const page = mountMessages({
    root, lang: "zh", words: chatWords("zh"), send: cmd => sent.push(cmd),
    copy: async text => { copied.push(text); return true; },
  });
  const say = (seq, shown_body, agent = false, mine = false) => ({
    seq: String(seq), row: "0", shown_body, agent, mine,
    author: mine ? "Lin" : "Maya", note: { t: "Said", text: "" },
  });
  const messages = Array.from({ length: 10000 }, (_, i) =>
    say(i + 1, i % 3 ? "Reply ".repeat(1 + i % 52) : "same", !!(i % 3), !!(i % 2)));
  const room = { id: "a", me: "Lin", peer: "Maya", messages };
  root.style.width = "1280px";
  root.style.height = "630px";
  await visibility(page, say);
  await visibleHistory(page, messages);
  const small = { ...room, id: "pairs", messages: [say(1, "same"), say(2, "same", false, true)] };
  page.show(small);
  await settle();
  expect(list().querySelectorAll(".msg-bubble").length === 2, "both people share one column");
  small.messages.push(say(3, "reply", true));
  page.show(small);
  await settle();
  expect(root.querySelectorAll(".msg-scroll").length === 1 && rect(list().querySelector(".msg-window")).width === 688,
    "adding an AI keeps one centered transcript");
  expect(list().querySelectorAll(".face").length === 2 && list().querySelector(".ai-avatar svg"), "speaker avatars");

  page.show(room);
  await settle();
  const mounted = root.querySelectorAll(".msg-row").length;
  const atEnd = () => list().scrollHeight - list().scrollTop - list().clientHeight <= 2;
  expect(mounted < 200 && atEnd(), "initial bounded window at latest");
  expect(root.querySelector(".msg-center [data-seq='10000']"), "last mounted");
  list().scrollTop = 445000;
  await settle();
  const anchor = [...list().querySelectorAll(".msg-row")].find(n => visible(list(), n));
  expect(anchor && Number(anchor.dataset.seq) < 10000, "seek directly to the middle of a long chat");
  const key = anchor.dataset.seq, y = top(anchor);
  const anchored = () => {
    const row = list().querySelector('[data-seq="' + key + '"]');
    return row && Math.abs(top(row) - y) < 2;
  };
  messages.push(say("9007199254740992", "next"));
  page.show(room);
  messages.push(say("9007199254740993", "next"));
  page.show(room);
  await settle();
  expect(anchor.isConnected && anchored(), "keep reading on incoming messages");
  root.style.height = "370px";
  await settle();
  expect(anchored(), "keyboard resize");
  page.hide();
  page.show({ ...room, id: "b", messages: [say(7, "different")] });
  await settle();
  expect(!root.textContent.includes("same"), "no cross-room entries");
  page.show({ ...room, messages: [] });
  await settle();
  page.show(room);
  await settle();
  expect(anchored(), "room restoration");

  // The first visible reply is about to disappear. Pin the next human
  // remark, rather than reusing a numerical index in a different list.
  const firstAI = [...list().querySelectorAll(".msg-agent")].find(n => visible(list(), n));
  list().scrollTop += top(firstAI) - top(list()) + 4;
  await settle();
  const human = [...list().querySelectorAll(".msg-human")].find(n => top(n) >= top(list()));
  const remark = human.dataset.seq, before = top(human);
  for (const folded of [true, false]) {
    page.show({ ...room, folded });
    await settle();
    const same = list().querySelector('[data-seq="' + remark + '"]');
    expect(same && Math.abs(top(same) - before) < 2, "fold and unfold around a remark");
  }
  list().scrollTop += 45;
  page.latest();
  await settle();
  expect(atEnd() && list().querySelectorAll('[data-seq^="900719925474099"]').length === 2, "latest with Int64 seq");
  page.show({ ...room, folded: true });
  await settle();
  const replies = () => [...list().querySelectorAll(".msg-agent")].map(n => n.dataset.seq);
  expect(atEnd() && replies().length > 1 && replies().at(-1) === "9999" &&
    replies().every(n => Number(n) % 3 === 0),
    "keep the last reply before each person's remark");
  messages.push(say("9007199254740994", "latest answer", true));
  page.show({ ...room, folded: true });
  await settle();
  expect(replies().slice(-2).join() === "9999,9007199254740994" &&
    list().querySelector('[data-seq="9007199254740994"]').textContent.includes("latest answer") &&
    list().querySelectorAll('[data-seq^="900719925474099"]').length === 3, "folded appends");
  messages.push(say("9007199254740995", "last answer", true, true));
  page.show({ ...room, folded: true });
  await settle();
  expect(atEnd() && replies().slice(-2).join() === "9999,9007199254740995" &&
    !list().querySelector('[data-seq="9007199254740994"]'), "replace only the open run's reply");

  const draft = {
    channel_id: "a", req_id: "p", shown_body: "draft", at_ms: "1797866500000",
    state: { t: "NotSent", a: ["没发出去"], text: "没发出去" }, can_retry: true, can_discard: true,
  };
  const note = (seq, t) => ({ ...say(seq, t), row: "1", note: { t, text: t } });
  const part = [say(1, "working", true), note(2, "AiIn"), note(3, "PersonIn"),
    note(4, "WaitingOtherDevice"), note(5, "AiLeft"), note(6, "Unread")];
  const brief = { ...room, messages: part, unsent: [draft], folded: true };
  page.show(brief);
  await settle();
  part.push(say(7, "**Done**\n\n- first\n- second", true, true), say(8, "one more thing"),
    say(9, "first try", true), note(10, "PersonLeft"), say(11, "final", true));
  page.show(brief);
  await settle();
  expect([...list().querySelectorAll("[data-seq]")].map(n => n.dataset.seq).join() === "3,4,6,7,8,10,11" &&
    list().querySelectorAll(".msg-agent li").length === 2 && list().querySelector("strong")?.textContent === "Done" &&
    list().querySelector(".msg-actions")?.textContent === "不发了再发一次" && list().textContent.includes("draft"),
    "keep notices, pending messages and the complete Markdown of each run's final reply");
  page.show({ ...room, messages: [], unsent: [draft] });
  await settle();
  expect(list().querySelector(".msg-bubble")?.textContent === "draft", "pending display text");
  for (const b of list().querySelectorAll("button")) b.click();
  expect(JSON.stringify(sent) === JSON.stringify([
    { t: "DiscardPendingSend", a: ["a", "p"] }, { t: "SendAgain", a: ["a", "p"] },
  ]), "discard and retry use the original request");
  // The capability can change independently of the localized send state.
  for (const [can_retry, can_discard, label] of [
    [false, true, "不发了"], [true, false, "再发一次"], [false, false, ""],
  ]) {
    Object.assign(draft, { can_retry, can_discard });
    page.show({ ...room, messages: [], unsent: [draft] });
    await settle();
    expect([...list().querySelectorAll("button")].map(b => b.textContent).join("") === label, "pending actions");
  }
  draft.state = { t: "WaitsForPeer", a: [], text: "" };
  page.show({ ...room, messages: [], unsent: [draft, { ...draft, req_id: "q" }] });
  await settle();
  expect(!list().querySelector("button") && list().querySelectorAll(".msg-status").length === 1 &&
    list().textContent.includes("对方加入后就能看到"), "waiting for peer under the last message");
  page.show({ ...room, messages: [], unsent: [draft], ended: true });
  await settle();
  list().querySelector("button").click();
  expect(copied.pop() === "draft" && list().querySelectorAll("button").length === 1, "only copy when ended");
  draft.can_discard = true;
  page.show({ ...room, messages: [], unsent: [draft], ended: true });
  await settle();
  expect(list().querySelector(".msg-actions").textContent === "复制删除", "discard when permitted");
  draft.state = { t: "Unsure", a: [], text: "不确定有没有发出，正在确认" };
  page.show({ ...room, messages: [], unsent: [draft] });
  await settle();
  expect(list().querySelector(".msg-actions").textContent === "不再问了", "stop checking");
  draft.state = { t: "WaitsForNet", a: [], text: "等连上后发送" };
  draft.can_retry = true;
  page.show({ ...room, messages: [], unsent: [draft] });
  await settle();
  expect(list().querySelector(".msg-actions").textContent === "不发了再发一次", "retry from capability");

  const text = "**strong** [web](https://example.com) [bad](javascript:noop) <script>\n\n" +
    "![image](https://example.com/a.png) [bad](https://user@example.com) [bad](//example.com)\n" +
    "> quoted\n\n| name | value |\n| --- | --- |\n| item | 10 |\n\n```\ncode\n```";
  const join = { ...say(1, ""), row: "1", note: { t: "PersonIn", text: "Maya 进来了" } };
  page.show({ ...room, messages: [say(1, text, true), join, say(2, "hello")] });
  await settle();
  expect(list().querySelectorAll('[data-seq="1"]').length === 2 &&
    list().querySelector(".msg-note").textContent === "Maya 进来了", "event sharing a seq");
  const images = root.querySelectorAll("img");
  expect(images.length === 1 && images[0].matches('.msg-human[data-seq="2"] > .msg-line > img.face.peer-face') &&
    images[0].src === location.origin + "/avatars/" + avatarFor(room.id) + ".webp", "only the local peer avatar");
  const link = list().querySelector("a");
  expect(link?.rel === "noopener noreferrer" && link.target === "_blank" && link.href === "https://example.com/" &&
    list().querySelectorAll("a").length === 1 && !root.querySelector("script, .msg-bubble img, .msg-body img") &&
    list().querySelector("strong").textContent === "strong" &&
    list().querySelector("blockquote").textContent === "quoted" &&
    list().querySelectorAll("table td").length === 2, "safe Markdown");
  list().querySelector(".msg-code button").click();
  expect(copied[0] === "code", "copy code only");
  root.style.width = "320px";
  await settle();
  expect(list().textContent.includes("hello") && root.scrollWidth <= 320, "narrow layout");

  // The browser's native scroll animation can stop short as spacers change.
  // Only unmodified boundary keys on the focused viewport are ours.
  const press = (node, key, options) => node.dispatchEvent(new KeyboardEvent("keydown", {
    key, bubbles: true, cancelable: true, ...options,
  }));
  async function edges(view, first, last) {
    view.focus({ preventScroll: true });
    for (const [key, seq] of [["Home", first], ["End", last]]) {
      expect(!press(view, key), "take over native " + key);
      await settle();
      const row = view.querySelector('[data-seq="' + seq + '"]');
      const gap = key === "Home" ? view.scrollTop : view.scrollHeight - view.clientHeight - view.scrollTop;
      expect(Math.abs(gap) <= 1 && row && visible(view, row), view.parentElement.className + " " + key);
    }
  }
  const repeated = Array.from({ length: 10000 }, (_, i) => say(i + 1, "same", false, !!(i % 2)));
  root.style.width = "390px";
  page.show({ ...room, id: "keys", messages: repeated });
  await settle();
  const viewport = list();
  await edges(viewport, 1, 10000);
  for (const modifier of ["shiftKey", "ctrlKey", "metaKey", "altKey", "isComposing"]) {
    expect(press(viewport, "Home", { [modifier]: true }), "leave " + modifier + " alone");
  }
  const button = document.createElement("button");
  viewport.append(button);
  expect(press(button, "Home"), "leave nested controls alone");
  button.remove();
  const selection = getSelection();
  selection.selectAllChildren(viewport.querySelector(".msg-words"));
  expect(press(viewport, "Home") && selection.toString() === "same", "preserve text selection");
  selection.removeAllRanges();
  press(viewport, "Home");
  viewport.scrollTop = 111;
  await settle();
  expect(Math.abs(viewport.scrollTop - 111) <= 1, "manual scroll before paint wins over Home");
  root.style.width = "1280px";
  repeated.push(say(10001, "reply", true));
  page.show({ ...room, id: "keys", messages: repeated });
  await settle();
  await edges(list(), 1, 10001);
  page.show(room);
  page.clear();
  await settle();
  expect(!root.childElementCount, "detach views");
  return mounted;
}
