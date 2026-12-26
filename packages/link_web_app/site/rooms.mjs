// Presentation data only. The device owns the history, delivery and membership.
export function room(id = "") {
  return {
    id, messages: [], unsent: [], links: new Map(),
    here: [], aiNow: new Map(), sides: true, agents: 0, humans: 0,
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

export function said(m) {
  return m.row === "0" && m.note.t === "Said" && m.speaker_role !== "SystemNote";
}

function count(r, m, delta) {
  if (!said(m)) return;
  if (m.agent) r.agents += delta;
  else if (m.seq !== "0") r.humans += delta;
}

// Pion has already ordered and deduplicated the rows within this chat.
// A moved row's new position counts from the start after removing the old one.
export function putMessage(r, m, previous, position) {
  const rows = r.messages;
  if (previous >= 0 && rows[previous]) {
    const old = rows[previous];
    count(r, old, -1);
    if (previous !== position) rows.splice(previous, 1);
  }
  if (position === previous) rows[position] = m;
  else if (position === rows.length) rows.push(m);
  else rows.splice(position, 0, m);
  count(r, m, 1);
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

export function peerName(r, w) {
  return r.channel?.peer_display_name || r.channel?.people?.find(p => !p.me && p.here)?.name || w.peer;
}

export function roomName(r, w) {
  const peer = peerName(r, w);
  if (peer !== w.peer) return peer;
  return r.task || r.messages.find(said)?.shown_body || r.unsent[0]?.shown_body || (waiting(r) ? w.newChat : peer);
}

export function liveLinks(r) {
  return [...r.links.values()].filter(l => !l.is_app_link && l.state === "Connected");
}
