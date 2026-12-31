import test from "node:test";
import assert from "node:assert/strict";
import { canFold, named, placeMessage, putMessage, room, roomName, updateUnsent } from "./rooms.mjs";

const visible = r => r.messages.filter(m => m.visible !== false);
const humans = r => visible(r).filter(m => !m.agent && m.note.t === "Said");
const words = { peer: "Peer", newChat: "New chat" };
const line = (seq, shown_body, changes) => ({
  seq: String(seq), row: "0", note: { t: "Said" }, shown_body, ...changes,
});

test("new rooms start in the centered single-column layout", () => {
  assert(!("sides" in room()));
  assert(!("sides" in room("chat")));
});

test("Chinese words stand a space off a Latin name, and off nothing else", () => {
  assert.deepEqual([
    ["移出{}", "Ada 的 AI"], ["移出{}", "陈远"], ["和{}的聊天", "Lin"], ["和{}的聊天", "𠮷野"], ["{}邀请你加入聊天", "Lin2"],
    ["{}邀請你加入聊天", "對方"], ["{} 已加入", "我的 AI"], ["{}さんの AI", "Maya"], ["{}님의 AI", "Maya"], ["Remove {}", "陈远"],
  ].map(([words, name]) => named(words, name)), [
    "移出 Ada 的 AI", "移出陈远", "和 Lin 的聊天", "和𠮷野的聊天", "Lin2 邀请你加入聊天",
    "對方邀請你加入聊天", "我的 AI 已加入", "Mayaさんの AI", "Maya님의 AI", "Remove 陈远",
  ]);
});

test("a chat named from the first AI reply shows the introduction or the column names", () => {
  const r = room("table");
  const table = "Period | Diff\n:--- | ---:\nOct | 1,600";
  const reply = line(1, "Two refunds.\n\n" + table, { agent: true });
  putMessage(r, reply, -1, 0);
  assert.equal(roomName(r, words), "Two refunds.");
  assert.equal(reply.shown_body, "Two refunds.\n\n" + table);
  putMessage(r, { ...reply, shown_body: table }, 0, 0);
  assert.equal(roomName(r, words), "Period · Diff");
  putMessage(r, { ...reply, shown_body: "**October**\r\n" + table }, 0, 0);
  assert.equal(roomName(r, words), "October");
  putMessage(r, { ...reply, shown_body: "\n```text\n" + table + "\n```" }, 0, 0);
  assert.equal(roomName(r, words), table);
  putMessage(r, { ...reply, shown_body: table, agent: false }, 0, 0);
  assert.equal(roomName(r, words), table);
});

test("the list follows the first visible message, corrections and pending sends", () => {
  const r = room("room");
  r.unsent = [{ shown_body: "pending" }];
  assert.equal(roomName(r, words), "pending");
  putMessage(r, line(1, "hello"), -1, 0);
  putMessage(r, line(2, "reply", { agent: true }), -1, 1);
  assert.equal(roomName(r, words), "hello");
  assert.equal(r.lastVisible.shown_body, "reply");
  putMessage(r, line(1, "old", { visible: false }), 0, 0);
  assert.equal(roomName(r, words), "reply");
  putMessage(r, line(2, "updated", { agent: true }), 1, 1);
  assert.equal(roomName(r, words), "updated");
  assert.equal(r.lastVisible.shown_body, "updated");
});

test("the fold action follows visible replies on both sides, including corrections", () => {
  const r = room("fold");
  putMessage(r, line(1, "first", { agent: true }), -1, 0);
  putMessage(r, line(2, "notice", { speaker_role: "SystemNote" }), -1, 1);
  putMessage(r, line(3, "one more thing"), -1, 2);
  putMessage(r, line(4, "next", { agent: true, mine: true }), -1, 3);
  assert(!canFold(r));
  putMessage(r, line(3, "hidden", { visible: false }), 2, 2);
  assert(canFold(r));
  r.folded = true;
  putMessage(r, line(4, "edited", { agent: true, mine: true }), 3, 3);
  assert(r.folded);
  putMessage(r, line(3, "restored"), 2, 2);
  assert(!canFold(r) && !r.folded);
});

test("suppressed rows keep their positions but never name or count towards a chat", () => {
  const r = room("a");
  const put = (m, previous = -1, position = r.messages.length) =>
    putMessage(r, { ...m, previous, position }, previous, position);
  const join = line(0, "Joined", { row: "1", note: { t: "PersonIn" }, visible: false });
  put(join);
  put(line(1, "Hidden", { visible: false }));
  put(line(3, "Silent", { agent: true, visible: false }));
  assert.equal(r.messages.length, 3);
  assert.equal(roomName(r, words), words.peer);
  assert.deepEqual([visible(r).length, r.agents, humans(r).length, r.lastVisible, r.revision], [0, 0, 0, null, 0]);
  put(line(2, "First"), -1, 2);
  put(line(3, "Reply", { agent: true, visible: true }), 3, 3);
  put({ ...join, seq: "3", visible: true }, 0, 3);
  assert.deepEqual(r.messages.map(m => m.shown_body), ["Hidden", "First", "Reply", "Joined"]);
  assert.deepEqual([visible(r).length, r.agents, humans(r).length, r.revision], [3, 1, 1, 3]);
  assert.equal(r.lastVisible, r.messages[3]);
  assert.equal(roomName(r, words), "First");
  put(join, 3, 0);
  put(line(2, "Hidden too", { visible: false }), 2, 2);
  assert.equal(r.lastVisible, r.messages[3]);
  assert.equal(roomName(r, words), "Reply");
  put(line(3, "Silent", { agent: true, visible: false }), 3, 3);
  assert.deepEqual([visible(r).length, r.agents, humans(r).length, r.lastVisible], [0, 0, 0, null]);
  r.unsent.push({ shown_body: "Pending" });
  assert.equal(roomName(r, words), "Pending");
});

test("the message itself carries the full-list indexes", () => {
  const r = room("a");
  putMessage(r, line(2, "Later", { previous: -1, position: 0 }));
  putMessage(r, line(1, "Before", { previous: -1, position: 0, visible: false }));
  putMessage(r, line(2, "Corrected", { previous: 1, position: 1 }));
  assert.deepEqual(r.messages.map(m => m.shown_body), ["Before", "Corrected"]);
  assert.equal(r.lastVisible, r.messages[1]);
  assert.equal(roomName(r, words), "Corrected");
});

test("a corrected unread count precedes a hidden tail and can split around an insertion", () => {
  const r = room("a");
  const unread = (seq, count) => line(seq, String(count), {
    speaker_role: "SystemNote", note: { t: "Unread", a: [count] }, visible: count > 0,
  });
  putMessage(r, unread(1, 1), -1, 0);
  putMessage(r, unread(3, 0), -1, 1);
  putMessage(r, unread(1, 2), 0, 0);
  assert.equal(visible(r).length, 1);
  assert.equal(r.lastVisible.shown_body, "2");
  putMessage(r, line(2, "Middle"), -1, 1);
  putMessage(r, unread(1, 1), 0, 0);
  putMessage(r, unread(3, 1), 2, 2);
  assert.deepEqual(r.messages.map(m => m.seq), ["1", "2", "3"]);
  assert.deepEqual([visible(r).length, humans(r).length, r.agents], [3, 1, 0]);
  assert.equal(r.lastVisible, r.messages[2]);
  assert.equal(roomName(r, words), "Middle");
});

const out = (channel_id, req_id) => ({ channel_id, req_id, shown_body: "Tuesday", at_ms: "10",
  state: { t: "NotSent" }, can_retry: true, can_discard: true });

test("only the request in its own room can take the row, even across a stale outbox snapshot", () => {
  const a = room("a"), b = room("b");
  const rooms = new Map([["a", a], ["b", b]]);
  const snapshot = () => [out("a", "first"), out("a", "second"), out("b", "second")];
  const seq = "9007199254740993";
  updateUnsent(rooms, snapshot());
  putMessage(a, line("9007199254740992", "Tuesday", { mine: true }), -1, 0);
  putMessage(b, line(seq, "Tuesday", { mine: true }), -1, 0);
  placeMessage(a, "second", seq);
  updateUnsent(rooms, snapshot());
  assert.deepEqual(a.unsent.map(m => m.placed), [undefined, seq]);
  assert.deepEqual(b.unsent, [out("b", "second")]);
  putMessage(a, line(seq, "Joined", { row: "1", note: { t: "PersonIn" } }), -1, 1);
  assert.equal(a.unsent.length, 2, "a roster row is not a message");
  putMessage(a, line(seq, "Tuesday", { mine: true }), -1, 1);
  placeMessage(a, "second", seq);
  placeMessage(a, "first", seq);
  updateUnsent(rooms, snapshot());
  assert.deepEqual(a.unsent, [out("a", "first")]);
  assert.deepEqual(b.unsent, [out("b", "second")]);
  placeMessage(b, "second", seq);
  updateUnsent(rooms, snapshot());
  assert.deepEqual(b.unsent, []);
  assert.deepEqual(a.unsent, [out("a", "first")]);
});

test("neither another speaker nor a missing request can acknowledge an outgoing message", () => {
  const r = room("a");
  r.unsent = [out("a", "mine")];
  putMessage(r, line(1, "Tuesday", { mine: false }), -1, 0);
  putMessage(r, line(2, "Tuesday", { mine: true, agent: true }), -1, 1);
  for (const seq of ["1", "2", "0", "-1"]) placeMessage(r, "mine", seq);
  placeMessage(r, "someone else", "3");
  assert.deepEqual(r.unsent, [out("a", "mine")]);
  putMessage(r, line(3, "Tuesday", { mine: true }), -1, 2);
  assert.deepEqual(r.unsent, [out("a", "mine")]);
  placeMessage(r, "mine", "3");
  assert.deepEqual(r.unsent, []);
});
