import { replyPreview } from "./markdown.mjs";

// Presentation data only. The device owns the history, delivery and membership.
export function room(id = "") {
  return {
    id, messages: [], unsent: [], links: new Map(),
    revision: 0, visibleCount: 0, lastVisible: null, firstSaid: null,
    here: [], aiNow: new Map(), sides: true, folded: false, agents: 0, humans: 0,
  };
}

export function ended(r) {
  return !!r.channel?.over && r.channel.over.t !== "GoesOn";
}

export function writable(r) {
  return !r.id || !!r.channel?.can_send;
}

export function waiting(r) {
  return !r.id || !!r.channel?.waits;
}

function visible(m) {
  return m.visible !== false;
}

export function said(m) {
  return visible(m) && m.row === "0" && m.note.t === "Said" && m.speaker_role !== "SystemNote";
}

// Check on opening the menu, not on every new message or keystroke.
export function canFold(r) {
  if (r.status) return true;
  if (r.agents < 2) return false;
  let agent = false;
  for (const m of r.messages) {
    if (!said(m)) continue;
    const reply = m.agent && !m.alone;
    if (agent && reply) return true;
    agent = reply;
  }
  return false;
}

// Private progress belongs to this room only. It never becomes a message
// (or a title, preview, notification or suggestion for the public editor).
export function setStatus(r, status) {
  r.status = status.waiting.length || status.done.length || status.open.length ? status : null;
  // Reuse the question, but place it according to what the AI has read now.
  const { waiting, up_to } = status;
  if (!waiting.length) r.question = null;
  else if (waiting.length !== r.question?.waiting.length || waiting.some((text, i) => text !== r.question.waiting[i])) {
    r.question = { waiting, up_to, done: [], open: [] };
  } else r.question.up_to = up_to;
  if (r.folded && !canFold(r)) r.folded = false;
}

function count(r, m, delta) {
  if (!visible(m)) return;
  r.visibleCount += delta;
  if (!said(m)) return;
  if (m.agent) r.agents += delta;
  else if (m.seq !== "0") r.humans += delta;
}

// Pion has already ordered and deduplicated the rows within this chat.
// A moved row's new position counts from the start after removing the old one.
export function putMessage(r, m, previous = m.previous, position = m.position) {
  const rows = r.messages;
  // Suppressed rows still occupy a position. Only a pure append leaves the
  // already rendered prefix intact, even if more rows arrive in this frame.
  if (previous < 0 && position === rows.length) {
    rows.push(m);
    count(r, m, 1);
    if (!m.alone && visible(m)) r.lastVisible = m;
    if (!m.alone && !r.firstSaid && said(m)) r.firstSaid = m;
    return;
  }
  r.revision++;
  const old = previous < 0 ? null : rows[previous];
  if (old) {
    count(r, old, -1);
    if (previous !== position) rows.splice(previous, 1);
  }
  if (position === previous) rows[position] = m;
  else rows.splice(position, 0, m);
  count(r, m, 1);
  // A correction can split the last remaining run or hide one of its replies.
  if (r.folded && (!old || previous !== position || said(old) !== said(m) ||
      old.agent !== m.agent || old.alone !== m.alone) && !canFold(r)) r.folded = false;
  // A rename or an unread count update can replace a row in place.
  if (old && previous === position && old.alone === m.alone && visible(old) === visible(m) && said(old) === said(m)) {
    if (r.lastVisible === old) r.lastVisible = m;
    if (r.firstSaid === old) r.firstSaid = m;
  } else {
    r.lastVisible = rows.findLast(m => !m.alone && visible(m)) ?? null;
    r.firstSaid = rows.find(m => !m.alone && said(m)) ?? null;
  }
}

// Requests stay local until the device acknowledges having them. A snapshot
// for another chat or the previous press cannot remove a more recent press.
export function updateUnsent(rooms, items) {
  const acknowledged = new Map();
  for (const item of items) {
    const id = item.channel_id;
    if (!acknowledged.has(id)) acknowledged.set(id, new Map());
    acknowledged.get(id).set(item.req_id, item);
  }
  for (const r of rooms.values()) {
    const next = acknowledged.get(r.id) || new Map();
    for (const m of r.unsent) if (m.local && !next.has(m.req_id)) next.set(m.req_id, m);
    r.unsent = [...next.values()];
  }
}

// Puts a name into a sentence. Chinese words stand a space off a Latin
// letter or a digit, also inside the sentences link_model makes.
const latin = String.raw`[\p{Script=Latin}0-9]`;
const meet = new RegExp(String.raw`\p{Script=Han}\n${latin}|${latin}\n\p{Script=Han}`, "u");
export function named(words, name) {
  const [before, after] = words.split("{}");
  const join = (a, b) => a + (meet.test(a.slice(-2) + "\n" + b.slice(0, 2)) ? " " : "") + b;
  return join(join(before, name), after);
}

export function peerName(r, w) {
  return r.channel?.peer_display_name || r.channel?.people?.find(p => !p.me && p.here)?.name || w.peer;
}

// Corrected rows arrive as new objects. Reopening the list or changing an
// online dot should not parse unchanged replies again.
const previews = new WeakMap();
export function listText(m) {
  if (!m?.agent || !said(m) || !m.shown_body) return m?.shown_body;
  if (!previews.has(m)) previews.set(m, replyPreview(m.shown_body));
  return previews.get(m);
}

export function roomName(r, w) {
  const peer = peerName(r, w);
  if (peer !== w.peer) return peer;
  return r.task || listText(r.firstSaid) || r.unsent.find(m => !m.alone)?.shown_body || (waiting(r) ? w.newChat : peer);
}

export function liveLinks(r) {
  return [...r.links.values()].filter(l => !l.is_app_link && l.state === "Connected");
}
