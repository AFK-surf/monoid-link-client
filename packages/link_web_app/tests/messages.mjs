// Open messages.html on a local static server. No app, network or fixtures.
import { mountMessages } from "../site/messages.mjs";
import { putMessage, room as createRoom, roomName } from "../site/rooms.mjs";

const root = document.querySelector("main");
const report = document.querySelector("output");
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
  const chat = { ...createRoom("visible"), me: "Lin", peer: "Maya", split: true };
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
  expect(seqs(list()) === "1,3,4,6" && !root.querySelector(".msg-links"), "hidden rows cannot start split");
  put(say(9, "answer", true));
  put({ ...say(10, "hidden", false, true), visible: false, sent_at_ms: String(Date.now()) });
  show();
  await settle();
  const left = root.querySelector(".msg-left"), right = root.querySelector(".msg-right");
  expect(seqs(left) === "1" && seqs(right) === "3" && seqs(list()) === "1,3,4,6,9", "only visible originals");
  page.people();
  await settle();
  const dialog = root.querySelector("dialog");
  expect(seqs(dialog) === "1,3", "visible speakers in the picker");
  put({ ...say(2, "same"), visible: true }, 3);
  put({ ...say(3, "same", false, true), visible: false }, 4);
  show();
  await settle();
  expect(seqs(dialog) === "1,2" && seqs(left) === "1,2" && !seqs(right), "live corrections retain raw positions");
  dialog.querySelector('[data-seq="2"] button').click();
  await settle();
  expect(list().querySelector(".msg-picked")?.dataset.seq === "2", "jump to the restored row");
  // Test the arrival animation on full bubbles. Wide margin marks stay still.
  chat.split = false;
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
  expect(!root.querySelector('[data-seq="2"], .msg-picked'), "clear a hidden selection and its closed picker row");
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
  const show = working => page.show({ ...chat, working, me: "Lin", peer: "Maya", split: true });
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

async function run() {
  const sent = [], copied = [];
  const page = mountMessages({
    root, lang: "zh", send: cmd => sent.push(cmd),
    copy: async text => { copied.push(text); return true; },
  });
  const say = (seq, shown_body, agent = false, mine = false) => ({
    seq: String(seq), row: "0", shown_body, agent, mine,
    author: mine ? "Lin" : "Maya", note: { t: "Said", text: "" },
  });
  const messages = Array.from({ length: 10000 }, (_, i) =>
    say(i + 1, i % 3 ? "Reply ".repeat(1 + i % 52) : "same", !!(i % 3), !!(i % 2)));
  const room = { id: "a", me: "Lin", peer: "Maya", messages, split: true };
  root.style.width = "1280px";
  root.style.height = "630px";
  await visibility(page, say);
  await visibleHistory(page, messages);
  const small = { ...room, id: "pairs", messages: [say(1, "same"), say(2, "same", false, true)] };
  const links = () => root.querySelector(".msg-links");
  page.show(small);
  await settle();
  expect(!links() && list().querySelectorAll(".msg-bubble").length === 2, "no sides before the first reply");
  small.messages.push(say(3, "reply", true));
  page.show(small);
  await settle();
  const checkLinks = () => {
    const bounds = rect(links());
    expect(getComputedStyle(links()).pointerEvents === "none", "curves pass through clicks");
    for (const [side, seq, sign] of [["left", "1", -1], ["right", "2", 1]]) {
      const lane = root.querySelector(".msg-" + side + " .msg-scroll");
      const bubble = rect(lane.querySelector(".msg-bubble"));
      const mark = list().querySelector('[data-seq="' + seq + '"] .msg-mark');
      const name = rect(mark.querySelector("span"));
      const path = links().children[sign < 0 ? 0 : 1];
      const d = path.getAttribute("d");
      const ink = getComputedStyle(path);
      const dark = matchMedia("(prefers-color-scheme: dark)").matches;
      expect(ink.stroke === (dark ? "rgb(248, 248, 248)" : "rgb(37, 37, 37)") &&
        Number(ink.strokeOpacity) === (dark ? .26 : .18) && ink.strokeLinecap === "round", "shared ink");
      expect(d.replace(/[0-9. -]/g, "") === "MC" && parseFloat(ink.strokeWidth) === 2.5 &&
        getComputedStyle(mark.querySelector("svg")).visibility === "hidden", "one stroke replaces the dash");
      const x = (sign < 0 ? name.left : name.right) - bounds.left + sign * 8;
      const y = name.top + name.height / 2 - bounds.top;
      const to = (sign < 0 ? bubble.right : bubble.left) - bounds.left - sign * 8;
      const bottom = bubble.top + bubble.height / 2 - bounds.top;
      const edge = (sign < 0 ? rect(lane).right : rect(lane).left) - bounds.left + sign * 36;
      const a = x + sign * Math.min(Math.abs(edge - x) * .7, Math.abs(to - x) * .6);
      const b = x + sign * Math.min(Math.abs(edge - x), Math.abs(to - x)) * .4;
      const coords = d.slice(1).split(/[C ]/).map(Number);
      expect([x, y, a, y, b, bottom, to, bottom].every((v, i) => Math.abs(v - coords[i]) < .1),
        "horizontal tangents and bounded handles on " + side);
    }
  };
  checkLinks();
  expect(rect(list()).width === 680 && rect(list().querySelector(".msg-agent")).width === 620, "desktop column");
  const tail = root.querySelector(".msg-left .msg-bubble svg");
  const edge = rect(tail.parentElement);
  expect(tail.getAttribute("preserveAspectRatio") === "none" && rect(tail).width === 16 &&
    rect(tail).height === 10 && rect(tail).left === edge.left + 8 && rect(tail).bottom === edge.bottom + 7, "bubble tail");
  // Check the resize frame itself, before the next animation callback.
  await new Promise((resolve, reject) => {
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      try { checkLinks(); resolve(); } catch (error) { reject(error); }
    });
    observer.observe(root);
    root.style.width = "1540px";
  });
  await settle();
  checkLinks();
  const sideButton = root.querySelector(".msg-left .msg-jump");
  sideButton.focus();
  await settle();
  const bright = links().querySelector(".msg-accent");
  const focus = getComputedStyle(bright), normal = getComputedStyle(links().firstChild);
  expect(bright.getTotalLength() && parseFloat(focus.strokeWidth) === 3.5 &&
    focus.stroke === normal.stroke && focus.strokeOpacity === normal.strokeOpacity, "focus changes weight alone");
  sideButton.click();
  await settle();
  expect(!list().querySelector('[data-seq="1"] .msg-mark') && list().querySelector('[data-seq="1"] .msg-bubble') &&
    bright.getTotalLength(), "selected bubble replaces the marker");
  const open = rect(list().querySelector('[data-seq="1"] .msg-bubble'));
  const original = rect(root.querySelector(".msg-left .msg-bubble"));
  expect(Math.abs(open.left - rect(links()).left - bright.getPointAtLength(0).x - 8) < .1 &&
    Math.abs(rect(links()).left + bright.getPointAtLength(bright.getTotalLength()).x - original.right - 8) < .1,
    "leave 8px at both bubbles when opened");
  root.style.width = "1280px";
  page.show({ ...small, split: false });
  await settle();
  expect(!links(), "remove curves with hidden sides");

  // A screenful of marks can represent many screens of long originals.
  const tall = [say(1, "reply", true), ...Array.from({ length: 24 }, (_, i) =>
    say(i + 2, "text ".repeat(95), false, !!(i % 2)))];
  page.show({ ...room, id: "tall", messages: tall });
  await settle();
  list().scrollTop = 0;
  await settle();
  page.latest();
  await settle();
  expect([...root.querySelectorAll(".msg-scroll")].every(v => v.scrollHeight - v.clientHeight - v.scrollTop <= 2),
    "explicit latest wins over following a group of tall bubbles");
  const outer = root.querySelector(".msg-right .msg-scroll");
  outer.scrollTop = 0;
  await settle();
  const lastMark = list().querySelector('[data-seq="25"] .msg-mark');
  lastMark.click();
  await settle();
  const revealed = outer.querySelector('[data-seq="25"] .msg-bubble');
  expect(revealed && visible(outer, revealed) && links().querySelector(".msg-accent").getTotalLength(),
    "opening a mark reveals its offscreen original");

  page.show(room);
  await settle();
  const mounted = root.querySelectorAll(".msg-row").length;
  const atEnd = () => list().scrollHeight - list().scrollTop - list().clientHeight <= 2;
  expect(mounted < 200 && atEnd(), "initial bounded window at latest");
  expect(root.querySelector(".msg-center [data-seq='10000']"), "last mounted");
  const left = root.querySelector(".msg-left .msg-scroll");
  left.scrollTop = 0;
  await settle();
  expect(!links().firstChild.getAttribute("d"), "no curve to an offscreen message");
  const dash = list().querySelector('[data-seq="9997"] .msg-mark svg');
  expect(visible(list(), dash) && getComputedStyle(dash).visibility === "visible", "restore the dash without a visible peer");
  messages.push(say("10001", "incoming"));
  page.show(room);
  await settle();
  expect(atEnd() && left.scrollTop === 0, "incoming messages leave a manually scrolled side alone");
  const jump = root.querySelector(".msg-left [data-seq='7'] button");
  expect(jump && atEnd(), "independent side scrolling");
  jump.click();
  await settle();
  const picked = root.querySelector(".msg-center [data-seq='7'] .msg-bubble");
  expect(picked && visible(list(), picked), "jump by seq, not repeated words");
  const selectedLine = links().querySelector(".msg-accent");
  expect(selectedLine.getAttribute("d"), "reconnect visible pairs after a jump");
  // Only the visible part of a partially scrolled bubble counts.
  list().scrollTop += rect(picked).bottom - top(list()) - 18;
  await settle();
  const clipped = selectedLine.getPointAtLength(0);
  expect(Math.abs(clipped.y - 9) < 1, "connect at the midpoint of the visible part");
  list().scrollTop += 4;
  await settle();
  expect(!selectedLine.getAttribute("d"), "no curve when less than 16 px remains");
  left.scrollTop = 30000;
  await settle();
  const peer = [...left.querySelectorAll(".msg-row")].find(n => visible(left, n));
  const peerSeq = peer.dataset.seq, peerY = top(peer);
  page.show({ ...room, split: false });
  await settle();
  page.show(room);
  await settle();
  const reopened = left.querySelector('[data-seq="' + peerSeq + '"]');
  expect(reopened && Math.abs(top(reopened) - peerY) < 2, "restore collapsed side");
  list().scrollTop = 306000;
  await settle();
  function checkFollow() {
    const seen = new Set();
    for (const mark of list().querySelectorAll(".msg-mark svg")) {
      const box = rect(mark);
      if (Math.min(box.bottom, rect(list()).bottom) - Math.max(box.top, top(list())) < 16) continue;
      const row = mark.closest(".msg-row");
      const side = row.classList.contains("msg-mine") ? "right" : "left";
      const view = root.querySelector(".msg-" + side + " .msg-scroll");
      const original = view.querySelector('[data-seq="' + row.dataset.seq + '"] .msg-bubble');
      expect(original && visible(view, original) && getComputedStyle(mark).visibility === "hidden",
        "scroll the " + side + " original into view by key");
      seen.add(side);
    }
    expect(seen.size === 2, "visible remarks from both sides");
  }
  checkFollow();
  left.scrollTop = 0;
  await settle();
  list().scrollTop += 1;
  await settle();
  expect(left.scrollTop === 0, "a small movement with unchanged marks does not pull the side back");
  list().scrollTop = 445000;
  await settle();
  checkFollow();
  const anchor = [...list().querySelectorAll(".msg-row")].find(n => visible(list(), n));
  expect(anchor && !visible(list(), picked), "a scroll can interrupt a jump");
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
  checkFollow();
  root.style.height = "370px";
  await settle();
  expect(anchored(), "keyboard resize");
  page.clear();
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
  page.show({ ...room, split: false, folded: true });
  await settle();
  const replies = () => [...list().querySelectorAll(".msg-agent")].map(n => n.dataset.seq);
  expect(atEnd() && !links() && replies().length > 1 && replies().at(-1) === "9999" &&
    replies().every(n => Number(n) % 3 === 0),
    "keep the last reply before each person's remark");
  messages.push(say("9007199254740994", "latest answer", true));
  page.show({ ...room, folded: true });
  await settle();
  expect(links() && replies().slice(-2).join() === "9999,9007199254740994" &&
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
  const brief = { ...room, messages: part, unsent: [draft], folded: true, split: false };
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
    list().textContent.includes("TA 进来就能看到"), "waiting for peer under the last message");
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
  const link = list().querySelector("a");
  expect(link?.rel === "noopener noreferrer" && link.target === "_blank" && link.href === "https://example.com/" &&
    list().querySelectorAll("a").length === 1 && !list().querySelector("script, img") &&
    list().querySelector("strong").textContent === "strong" &&
    list().querySelector("blockquote").textContent === "quoted" &&
    list().querySelectorAll("table td").length === 2, "safe Markdown");
  list().querySelector(".msg-code button").click();
  expect(copied[0] === "code", "copy code only");
  root.style.width = "320px";
  await settle();
  expect(list().textContent.includes("hello") && root.scrollWidth <= 320 && !links(), "narrow layout");
  expect(rect(list().querySelector(".msg-agent")).width <= 280 &&
    getComputedStyle(list().querySelector(".msg-bubble")).fontSize === "17px", "phone margins and type");
  page.people();
  await settle();
  root.querySelector("dialog .msg-jump").click();
  await settle();
  expect(!root.querySelector("dialog").open && list().querySelector(".msg-picked"), "people dialog");
  page.show({ ...room, id: "c", messages: [say("9007199254740992", "same"), say("9007199254740993", "same")] });
  page.people();
  await settle();
  root.querySelector('dialog [data-seq="9007199254740993"] .msg-jump').click();
  await settle();
  expect(list().querySelector(".msg-picked")?.dataset.seq === "9007199254740993", "exact seq on mobile");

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
  page.people();
  await settle();
  const popup = root.querySelector("dialog .msg-scroll");
  await edges(popup, 1, 10000);
  for (const modifier of ["shiftKey", "ctrlKey", "metaKey", "altKey", "isComposing"]) {
    expect(press(popup, "Home", { [modifier]: true }), "leave " + modifier + " alone");
  }
  expect(press(popup.querySelector("button"), "Home"), "leave nested controls alone");
  const selection = getSelection();
  selection.selectAllChildren(popup.querySelector(".msg-words"));
  expect(press(popup, "Home") && selection.toString() === "same", "preserve text selection");
  selection.removeAllRanges();
  press(popup, "Home");
  popup.scrollTop = 111;
  await settle();
  expect(Math.abs(popup.scrollTop - 111) <= 1, "manual scroll before paint wins over Home");
  popup.closest("dialog").close();
  await edges(list(), 1, 10000);
  root.style.width = "1280px";
  repeated.push(say(10001, "reply", true));
  page.show({ ...room, id: "keys", messages: repeated });
  await settle();
  await edges(list(), 1, 10001);
  await edges(root.querySelector(".msg-left .msg-scroll"), 1, 9999);
  await edges(root.querySelector(".msg-right .msg-scroll"), 2, 10000);
  page.show(room);
  page.clear();
  await settle();
  expect(!root.childElementCount, "detach views");
  return "PASS · 10000 messages · " + mounted + " rows mounted";
}

try {
  report.textContent = await run();
} catch (error) {
  report.textContent = "FAIL " + error.stack;
  throw error;
}
