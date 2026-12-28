import { replyPreview } from "./markdown.mjs";

// Presentation data only. The device owns the history, delivery and membership.
export function room(id = "") {
  return {
    id, messages: [], unsent: [], places: new Map(), sent: new Set(), links: new Map(),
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

// The open menu and its button can both refresh during typing or activity.
// A progress report changes independently of the replies in the history.
export function canFold(r) {
  if (r.status) return true;
  if (r.agents < 2) return false;
  if (r.optionsRevision !== r.revision || r.optionsLength !== r.messages.length) {
    r.optionsRevision = r.revision;
    r.optionsLength = r.messages.length;
    r.hasFold = consecutiveReplies(r);
  }
  return r.hasFold;
}

function consecutiveReplies(r) {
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
export function setStatus(r, report) {
  // An unavailable chat can come back at the next sync. Keep the report
  // intact, but only a live chat can ask for a decision, folded or not.
  r.report = report;
  const status = report.waiting.length && ended(r) ? { ...report, waiting: [] } : report;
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

// A roster entry can share a sequence number with a message, and an AI of
// mine is not me. Only the original human row can take over a request.
function takeOver(r, m) {
  if (!m.mine || m.agent || !said(m)) return;
  const receipt = r.places.get(m.seq);
  if (!receipt) return;
  m.receipt = receipt;
  r.unsent = r.unsent.filter(u => u.req_id !== receipt.id);
}

// Pion has already ordered and deduplicated the rows within this chat.
// A moved row's new position counts from the start after removing the old one.
export function putMessage(r, m, previous = m.previous, position = m.position) {
  const rows = r.messages;
  takeOver(r, m);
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

// The device says which message a request became. The same words can come from
// another device of mine as well, so neither they nor the time ever tell.
export function placeMessage(r, req_id, seq) {
  if (!req_id || typeof seq !== "string" || !/^[1-9]\d*$/.test(seq)) return;
  if (r.sent.has(req_id) || r.places.has(seq)) return;
  const item = r.unsent.find(m => m.req_id === req_id);
  if (!item) return;
  // The history is ordered by sequence then row. Look only for row zero,
  // even when an old send is confirmed on reconnect.
  let lo = 0, hi = r.messages.length;
  const at = BigInt(seq);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (BigInt(r.messages[mid].seq) < at) lo = mid + 1;
    else hi = mid;
  }
  const m = r.messages[lo];
  const here = m?.seq === seq && m.row === "0";
  if (here && (!m.mine || m.agent || !said(m))) return;
  // Whichever row is already on screen keeps its key and selection. If
  // both are there, only remove the provisional one. Leave history intact.
  r.places.set(seq, { id: req_id, here });
  r.sent.add(req_id);
  Object.assign(item, { placed: seq, local: false, can_retry: false, can_discard: false,
    state: { t: "Sending", a: [], text: "" } });
  if (here) takeOver(r, m);
}

// Requests stay local until the device acknowledges having them. A snapshot
// for another chat or the previous press cannot remove a more recent press.
export function updateUnsent(rooms, items) {
  const acknowledged = new Map();
  for (const item of items) {
    const id = item.channel_id;
    // A snapshot can still list a request the chat has acknowledged. Check
    // the outbox, without walking the history of earlier receipts.
    if (rooms.get(id)?.sent.has(item.req_id)) continue;
    if (!acknowledged.has(id)) acknowledged.set(id, new Map());
    acknowledged.get(id).set(item.req_id, item);
  }
  for (const r of rooms.values()) {
    const next = acknowledged.get(r.id);
    if (!next && !r.unsent.length) continue;
    // The device can hear about a later send before an earlier retry.
    // Replace each known request in place until its message arrives.
    const pending = [];
    for (const m of r.unsent) {
      const known = next?.get(m.req_id);
      if (known) {
        pending.push(known);
        next.delete(m.req_id);
      } else if (m.local || m.placed) pending.push(m);
    }
    if (next) for (const m of next.values()) pending.push(m);
    r.unsent = pending;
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

export function agentName(link, w) {
  if (link.owner_is_me) return w.myAI;
  return link.label && link.label !== w.myAI ? link.label : w.peerAI;
}

// A presence report can refresh just the copyable words. Keep those on the
// live link, out of the list of names and the controls that use it.
export function putLink(r, link) {
  const old = r.links.get(link.link_id);
  if (!old || old.state !== link.state || old.is_app_link !== link.is_app_link || old.visible !== link.visible ||
      old.may_remove !== link.may_remove || old.owner_is_me !== link.owner_is_me || old.owner !== link.owner ||
      old.label !== link.label || old.agent_label !== link.agent_label) r.ais = null;
  r.links.set(link.link_id, link);
}

// link_core::name_look on the cleaned text supplied by link_event.
function nameLook(name) {
  return name.replace(/[ \u3000\u200d\ufe0f]/gu, "").replace(/[A-Z]/g, c => c.toLowerCase())
    .replaceAll("（", "(").replaceAll("）", ")");
}

export function roomAIs(r, w) {
  const over = ended(r);
  if (r.ais?.over === over && r.ais.words === w) return r.ais;
  const rows = [], members = new Map(), mine = [], theirs = [];
  let coming;
  for (const link of r.links.values()) {
    if (link.is_app_link || link.visible === false || link.state === "DisconnectedBlinded") continue;
    if (link.owner_is_me && link.state === "PendingAdmit") coming ??= link.link_id;
    if (link.may_remove || (!over && link.state === "Connected")) rows.push(link);
  }
  // As in link_core::shown_names, reserve only earlier visible names, in
  // menu order. Read-only rows count. A literal "Claude (2)" takes that number.
  const taken = new Map();
  for (const link of rows.sort((a, b) => Number(a.owner_is_me) - Number(b.owner_is_me))) {
    const { link_id, owner_is_me, owner, agent_label } = link;
    const label = agentName(link, w);
    const product = agent_label && agent_label !== "AI" && agent_label !== label ? agent_label : "";
    const key = nameLook(label) + "\n" + nameLook(product || "AI");
    const first = taken.get(key);
    let suffix = "";
    if (first) {
      first.ai.same = true;
      while (taken.has(key + "(" + first.next + ")")) first.next++;
      suffix = named(w.aiNumber, String(first.next++));
    }
    const short = (product || label) + suffix;
    const ai = { link_id, owner_is_me, owner, label, product, suffix, short, same: !!first };
    taken.set(key + nameLook(suffix), { ai, next: 2 });
    members.set(link_id, ai);
    if (!over && link.state === "Connected") (owner_is_me ? mine : theirs).push(ai);
  }
  return r.ais = { over, words: w, members, mine, theirs, coming };
}
