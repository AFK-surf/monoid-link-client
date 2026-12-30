import { chatWords } from "./chat-words.mjs";
import { inline, markdown } from "./markdown.mjs";

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function privateAuthor(author, visibility) {
  const line = el("div", "msg-author", author + " ");
  line.append(el("span", "", visibility));
  return line;
}

function button(label, action, cls) {
  const node = el("button", cls, label);
  node.type = "button";
  node.onclick = action;
  return node;
}

// Invar icons and Comma's chat_message_tail (MIT, © 2026 AFK-surf contributors).
const paths = {
  down: "M12 4.3v15.4m-5.9-6 5.9 6 5.9-6",
  close: "M6.2 6.2l11.6 11.6M17.8 6.2 6.2 17.8",
  minus: "M4.8 12h14.4",
  left: "M15 5.8l-5.65 5.65q-.55.55 0 1.1L15 18.2",
  right: "M9 5.8l5.65 5.65q.55.55 0 1.1L9 18.2",
  tail: "M21.8078 0C20.0078 1 19.7594 6.40089 23.4997 12.4998C24.2565 13.7338 23.6023 13.9471 21.4402 13.7338C13.9997 12.9998 9.00268 3.99981 0 3.99981C0.00810194 3.99979 13.0078 0.499757 13.0078 0.499757C15.5075 1.01693 21.8078 0 21.8078 0Z",
};

const svgNode = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);

function glyph(name) {
  const svg = svgNode("svg");
  const path = svgNode("path");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("viewBox", name === "tail" ? "0 0 24 14" : "0 0 24 24");
  if (name === "tail") svg.setAttribute("preserveAspectRatio", "none");
  path.setAttribute("d", paths[name]);
  svg.append(path);
  return svg;
}

function iconButton(name, label, action) {
  const b = button("", action, "msg-icon");
  b.setAttribute("aria-label", label);
  b.title = label;
  b.append(glyph(name));
  return b;
}

// One normal-flow window between two spacers. Each row stores its measured
// height and the Fenwick sum ending there, so an edit or seek costs O(log n).
class Lane {
  constructor(label, draw, schedule) {
    this.rows = [];
    this.index = new Map();
    this.mounted = new Map();
    this.before = el("div");
    this.after = el("div");
    this.body = el("div", "msg-window");
    this.reading = null; // null follows the end. Otherwise pin a key and its offset.
    this.top = 0;
    this.extent = 0; // Height of the last rendered rows and spacers, excluding animation.
    this.draw = draw;
    this.view = el("div", "msg-scroll");
    this.view.setAttribute("role", "region");
    this.view.setAttribute("aria-label", label);
    this.view.tabIndex = 0;
    // The list can grow and shrink again before either scroll or
    // ResizeObserver runs. Let the browser clamp a second copy of the
    // old end through those same changes, without any reader input.
    this.limit = el("div", "msg-scroll-limit");
    this.limit.inert = true;
    this.view.append(this.before, this.body, this.after, this.limit);
    this.view.onkeydown = e => {
      if ((e.key !== "Home" && e.key !== "End") || e.target !== this.view || e.defaultPrevented ||
          e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || !getSelection()?.isCollapsed) return;
      // Native key scrolling targets the estimated height. Keep the logical
      // edge through measurement, just like a jump to the latest message.
      e.preventDefault();
      this.toEdge(e.key);
      schedule();
    };
    this.view.onscroll = () => {
      if (this.readScroll()) {
        this.scrolling = "onscrollend" in this.view;
        schedule();
      }
    };
    if ("onscrollend" in this.view) this.view.onscrollend = () => { this.scrolling = false; };
    this.observer = new ResizeObserver(schedule);
    this.observer.observe(this.view);
    this.observer.observe(this.body);
  }

  height(i = this.rows.length) {
    let total = 0;
    for (; i > 0; i -= i & -i) total += this.rows[i - 1].sum;
    return total;
  }

  first(y) {
    let i = 0;
    for (let bit = 1 << (31 - Math.clz32(this.rows.length)); bit > 0; bit >>= 1) {
      const row = this.rows[i + bit - 1];
      if (row && row.sum <= y) {
        y -= row.sum;
        i += bit;
      }
    }
    return i;
  }

  push(key, message, time = false, continued = false) {
    const i = this.rows.length + 1;
    const h = message.agent ? 96 : 68;
    const sum = h + this.height(i - 1) - this.height(i - (i & -i));
    this.index.set(key, i - 1);
    this.rows.push({ key, message, time, continued, h, sum });
  }

  truncate(n) {
    while (this.rows.length > n) this.index.delete(this.rows.pop().key);
  }

  // Folding or a correction can hide the top row. Keep the following
  // surviving turn at its old screen position, unless it was out of view.
  restore(previous, start = 0) {
    const at = this.reading;
    if (!at || !previous.length || !this.rows.length || this.index.has(at.key)) return;
    let offset = at.offset;
    for (let i = Math.max(0, at.i - start); i < previous.length; i++) {
      const { key, h } = previous[i];
      if (this.index.has(key)) {
        const visible = -offset < this.view.clientHeight * .8;
        this.reading = { key, i: this.index.get(key), offset: visible ? offset : 0 };
        return;
      }
      offset -= h;
    }
    this.reading = null;
  }

  // A wheel or scrollbar move can precede its scroll event. Read it
  // against the layout the reader saw, before changing the columns.
  readScroll() {
    const top = this.view.scrollTop;
    if (top === this.top || !this.view.clientHeight) return false;
    this.spring = null;
    if (!this.reading && top < this.top && Math.abs(top - this.limit.scrollTop) <= 1) this.top = top;
    else this.remember();
    return true;
  }

  // The keyboard can take half the window in a single frame. Keep the
  // mounted rows at the end until paint can measure the new window.
  // Leave any reader scroll (even one still awaiting its event) alone.
  followResize() {
    if (this.reading || this.spring || this.view.scrollTop !== this.top) return;
    const h = this.view.clientHeight;
    if (!h || this.extent - h <= this.top + .5) return;
    this.view.scrollTop = this.extent - h;
    this.top = this.view.scrollTop;
    this.limit.scrollTop = this.top;
  }

  remember() {
    const { scrollTop, clientHeight, scrollHeight } = this.view;
    // A translated arrival can extend scrollHeight past the laid-out rows.
    // Before repaint a resize can also clamp the view to a shorter end.
    const bottom = Math.min(this.extent, scrollHeight);
    this.top = scrollTop;
    const i = this.first(scrollTop);
    this.reading = i < this.rows.length && bottom - clientHeight - scrollTop > 2
      ? { key: this.rows[i].key, offset: scrollTop - this.height(i), i } : null;
  }

  toEdge(key) {
    this.spring = null;
    this.top = this.view.scrollTop;
    this.reading = key === "Home" && this.rows.length
      ? { key: this.rows[0].key, offset: 0, i: 0 } : null;
  }

  get away() {
    return this.extent - this.view.clientHeight - this.view.scrollTop > 64;
  }

  hide() {
    // Keep the logical position. Hiding the side can clamp its scrollTop.
    this.window(0, 0);
    this.before.style.height = this.after.style.height = "0px";
    this.extent = this.top = 0;
  }

  // Reuse nodes in place. In particular, an unrelated arrival must not
  // disturb a native text selection or a focused button.
  window(start, end) {
    const keep = new Map();
    const fit = [];
    // Reflow at the normal cap when changing columns, font size or orientation.
    const board = this.view.closest(".msg-board");
    const shape = this.view.clientWidth + board.className + getComputedStyle(board).fontSize;
    for (let i = start; i < end; i++) {
      const row = this.rows[i];
      const old = this.mounted.get(row.key);
      const node = this.draw(row, old);
      node.classList.toggle("msg-first", i === 0);
      node.classList.toggle("msg-last", i === this.rows.length - 1);
      node.classList.toggle("msg-continued", row.continued);
      if (node !== old || this.shape !== shape) {
        const bubble = node.querySelector(".msg-bubble");
        if (bubble) {
          bubble.style.width = "";
          fit.push(bubble);
        }
      }
      keep.set(row.key, node);
    }
    for (const [key, node] of this.mounted) {
      if (keep.get(key) !== node) node.remove();
    }
    this.shape = shape;
    this.mounted = keep;
    let next = this.body.firstChild;
    for (const node of keep.values()) {
      if (next !== node) this.body.insertBefore(node, next);
      else next = next.nextSibling;
    }
    // Balanced wrapping shortens lines without shrinking their container.
    // The inline span bounds all lines, including embedded links. Batch the
    // geometry reads, then shrink only new or resized multiline bubbles.
    const widths = fit.map(b => {
      const words = b.querySelector(".msg-words");
      return words.getClientRects().length > 1 ? Math.ceil(words.getBoundingClientRect().width) : 0;
    });
    for (let j = 0; j < fit.length; j++) {
      if (widths[j]) fit[j].style.width = `calc(${widths[j]}px + 2 * var(--msg-inset))`;
    }
    let i = start;
    for (const node of keep.values()) {
      const h = node.getBoundingClientRect().height;
      const delta = h - this.rows[i].h;
      if (delta && h > 0) {
        this.rows[i].h = h;
        for (let j = i + 1; j <= this.rows.length; j += j & -j) this.rows[j - 1].sum += delta;
      }
      i++;
    }
  }

  paint({ target, clear = 28, follow, opening } = {}) {
    const h = this.view.clientHeight;
    if (!h) {
      this.spring = null;
      return;
    }
    const seek = this.index.get(target ?? this.spring?.key);
    const anchor = this.reading;
    let inset = 0;
    const position = () => {
      const end = Math.max(0, this.height() - h);
      if (follow) {
        const first = this.height(follow.first);
        const i = follow.center;
        if (i === undefined) return Math.min(first, end);
        // When centering the last remark, keep the first one if both fit.
        const y = this.height(i) - Math.max(0, (h - this.rows[i].h) / 2);
        const limit = this.height(i + 1) - first <= h ? first : end;
        return Math.max(0, Math.min(end, limit, y));
      }
      if (seek !== undefined) {
        const room = h - this.rows[seek].h + inset;
        const after = this.rows[seek + 1]?.h;
        let gap = room * .41;
        if (after && room >= after + 2 * clear) gap = Math.min(gap, room - after - clear);
        return Math.max(0, Math.min(end, this.height(seek) + inset - Math.max(clear, gap)));
      }
      if (!anchor) return end;
      const i = this.index.get(anchor.key) ?? Math.min(anchor.i, this.rows.length);
      return Math.max(0, Math.min(end, this.height(i) + Math.min(anchor.offset, this.rows[i]?.h ?? 0)));
    };
    let start = 0, end = 0;
    // If estimates were too large, fill the viewport after measuring. The
    // destination is mounted directly, even when it is thousands of rows away.
    do {
      const y = position();
      start = this.first(y - h);
      end = Math.min(this.rows.length, this.first(y + h * 2) + 1);
      this.window(start, end);
      const node = seek === undefined ? null : this.mounted.get(this.rows[seek].key);
      if (node) inset = parseFloat(getComputedStyle(node).paddingTop);
    } while (this.height(start) > position() ||
      (end < this.rows.length && this.height(end) < position() + h));
    this.extent = this.height();
    // Keep the opening sentence next to the invitation. When the controls
    // leave, their space can hold replies without moving the first line.
    let lead = this.height(start) + "px";
    // A keyboard can hide even a short exchange. Keep its position until
    // the reader scrolls or the first row leaves the mounted window.
    if (start || this.reading || !this.rows.length) this.firstY = null;
    else if (opening || this.firstY != null) {
      const { top, height } = this.view.getBoundingClientRect();
      if (opening) this.firstY = top + Math.max(0, height - this.extent);
      lead = opening ? "100%" : Math.max(0, this.firstY - top) + "px";
    }
    this.before.style.height = lead;
    // Let the browser fill or reclaim the space as the keyboard moves,
    // even before the next paint. Never cap a spacer for unmounted rows.
    this.before.style.maxHeight = this.firstY == null ? "" : `max(0px, 100% - ${this.extent}px)`;
    this.after.style.height = this.extent - this.height(end) + "px";
    this.limit.style.setProperty("--extent", this.extent + "px");
    let top = position();
    // Browser scroll positions can round past the fractional last row.
    // Only animate inside the mounted buffer, never through a spacer.
    const from = this.view.scrollTop;
    if (target && seek !== undefined && Math.abs(top - from) < h &&
        from >= this.height(start) - 1 && from + h <= this.height(end) + 1 &&
        !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.spring = { key: target, from, start: performance.now() };
    }
    if (this.spring) {
      const t = (performance.now() - this.spring.start) / 38;
      const delta = (this.spring.from - top) * (1 + t) * Math.exp(-t);
      if (seek === undefined || Math.abs(delta) < .5 || t > 10) this.spring = null;
      else top += delta;
    }
    if (Math.abs(this.view.scrollTop - top) > .5) this.view.scrollTop = top;
    if (!this.rows.length) {
      this.top = 0;
      return;
    }
    const limit = this.extent - h;
    if (follow || seek !== undefined || !anchor || !this.index.has(anchor.key) || top <= 0 || limit - top <= 2) this.remember();
    else {
      this.top = this.view.scrollTop;
      anchor.i = this.index.get(anchor.key);
    }
    if (!this.reading) this.limit.scrollTop = this.top;
  }

  dispose() {
    this.observer.disconnect();
    this.view.onkeydown = null;
    this.view.onscroll = null;
    this.view.onscrollend = null;
  }
}

function bubble(body) {
  const words = el("span", "msg-words");
  inline(words, body);
  return speechBubble(words);
}

export function speechBubble(words, tag = "span") {
  const b = el(tag, "msg-bubble");
  const tail = glyph("tail");
  tail.classList.add("msg-tail");
  b.append(el("span", "msg-surface"), tail, words);
  return b;
}

function endpoint(node, clip) {
  if (!node) return;
  const { left, right, top, bottom } = node.getBoundingClientRect();
  const a = Math.max(top, clip.top), b = Math.min(bottom, clip.bottom);
  if (b - a >= 16) return { left, right, y: (a + b) / 2 };
}

// Mounted rows are already in transcript order, including local keys.
function visibleMarks(main, lane, board) {
  const marks = new Map();
  for (const [key, row] of main.mounted) {
    if (!lane.index.has(key)) continue;
    const mark = endpoint(row.querySelector(".msg-mark svg, .msg-bubble"), board);
    if (mark) marks.set(key, { row, mark });
    else row.classList.remove("msg-linked");
  }
  return marks;
}

function bubbleEnd(lane, key, clip) {
  return endpoint(lane.mounted.get(key)?.querySelector(".msg-bubble"), clip);
}

// React to the visible keys, not a moving line. A side can be read
// independently while the transcript follows incoming messages at the foot.
function followMarks(side, marks, foot, picked, current) {
  const { lane, group } = side;
  const keys = lane.index.has(current) ? [current] : [...marks.keys()];
  const first = keys[0], last = keys.at(-1);
  const opened = marks.has(picked) ? picked : null;
  side.group = { first, last, opened, foot };
  if (!first || (group && first === group.first && last === group.last && opened === group.opened)) return;
  const clip = lane.view.getBoundingClientRect();
  if (opened && opened !== group?.opened) {
    const i = lane.index.get(opened);
    if (!bubbleEnd(lane, opened, clip)) return { first: i, center: i };
    return;
  }
  if ((foot && (group?.foot ?? true)) || (!group && lane.reading) ||
      lane.scrolling || lane.view.matches(":active") || lane.view.scrollTop !== lane.top) return;
  const start = lane.index.get(first);
  if (!bubbleEnd(lane, first, clip)) return { first: start };
  if (!bubbleEnd(lane, last, clip)) return { first: start, center: lane.index.get(last) };
}

// One cubic per pair. The hidden tick still occupies its 20px slot, so
// the near edge is exactly 8px from the name. Keep both handles in the gap.
function connect(marks, { lane, mine, path }, board, current) {
  const clip = lane.view.getBoundingClientRect();
  const sign = mine ? 1 : -1;
  const edge = (mine ? clip.left : clip.right) - board.left + sign * 36;
  let d = "", active = "";
  for (const [key, { row, mark }] of marks) {
    const side = bubbleEnd(lane, key, clip);
    row.classList.toggle("msg-linked", !!side);
    if (!side) continue;
    const tick = row.styleKey === "mark";
    const x = (mine === tick ? mark.left : mark.right) - board.left + (tick ? 0 : sign * 8);
    const to = (mine ? side.left : side.right) - board.left - sign * 8;
    const dx = Math.abs(to - x), gap = Math.min(Math.abs(edge - x), dx);
    const a = x + sign * Math.min(gap * .70, dx * .60);
    const b = x + sign * gap * .40;
    const y = mark.y - board.top, bottom = side.y - board.top;
    const curve = `M${x} ${y}C${a} ${y} ${b} ${bottom} ${to} ${bottom}`;
    const other = lane.mounted.get(key);
    if (row.matches(".msg-picked,:hover,:focus-within") || other.matches(":hover,:focus-within")) active += curve;
    else d += curve;
  }
  for (const [key, other] of lane.mounted) {
    other.classList.toggle("msg-linked", marks.has(key));
    const jump = other.firstChild;
    if (jump.hasAttribute("aria-current") !== (key === current)) {
      if (key === current) jump.setAttribute("aria-current", "true");
      else jump.removeAttribute("aria-current");
    }
  }
  if (path.getAttribute("d") !== d) path.setAttribute("d", d);
  return active;
}

function event(m) {
  return m.speaker_role === "SystemNote" || (m.row != null && m.row !== "0") ||
    (m.note && m.note.t !== "Said");
}

// A failed or paused send still needs its explanation and controls in the transcript.
export function sending(m) {
  return m.state.t === "Sending" && !m.can_retry && !m.can_discard;
}

// A request and the message it became are one row, so it never leaves and enters again.
function keyOf(m) {
  const request = m.req_id ?? (m.receipt?.here ? null : m.receipt?.id);
  return request != null ? "pending:" + request : m.seq + ":" + (m.row ?? "0");
}

// Shorten a long name without losing the AI suffix, in both the header and the chat.
export function showAgentName(node, name, link) {
  if (node.textContent === name) return;
  node.className = "agent-name";
  if (!link.owner_is_me && link.owner && name.startsWith(link.owner)) {
    node.replaceChildren(el("span", "", link.owner), name.slice(link.owner.length));
  } else node.textContent = name;
  node.title = name;
}

function unchanged(node, row, style) {
  if (!node || node.styleKey !== style || node.time !== row.time) return false;
  const a = node.message, b = row.message;
  return a.alone === b.alone && a.mine === b.mine && a.agent === b.agent && a.author === b.author &&
    a.shown_body === b.shown_body && a.sent_at_ms === b.sent_at_ms &&
    a.note?.t === b.note?.t && a.note?.text === b.note?.text &&
    a.can_retry === b.can_retry && a.can_discard === b.can_discard && a.placed === b.placed &&
    a.state?.t === b.state?.t && a.state?.text === b.state?.text;
}

function slot(row, style, cls) {
  const node = el("div", "msg-row " + cls);
  remember(node, row, style);
  const m = row.message;
  if (m.mine || m.req_id != null) node.classList.add("msg-mine");
  if (m.alone) node.classList.add("msg-private");
  return node;
}

function remember(node, row, style) {
  node.styleKey = style;
  node.time = row.time;
  const m = row.message;
  // Only mounted rows snapshot display fields. A pending object can receive
  // a new send state in place while the button is on screen.
  node.message = { ...m, note: { ...m.note }, state: { ...m.state } };
  if (m.seq != null) {
    node.dataset.seq = m.seq;
    node.dataset.row = m.row ?? "0";
  }
}

// The lane has matched the row by request, never by its contents. Check the
// visible fields only to decide whether its text and button can stay mounted.
function sameRemark(a, b) {
  return a.mine === b.mine && a.author === b.author &&
    a.alone === b.alone && a.shown_body === b.shown_body;
}

export function mountMessages({ root, lang, send, copy, unfold, words: w = chatWords(lang) }) {
  const { history: historyLabel, people: peopleLabel, latest: latestLabel, online: onlineLabel,
    copy: copyLabel, notSent, discard, resend: retry } = w;
  const saved = new Map();
  let room;

  function copyButton(text) {
    const b = button(copyLabel, async () => {
      let ok = false;
      try { ok = await copy(text); } catch { /* The browser refused the copy. */ }
      if (ok === null) return; // Another press or a different chat took over.
      b.textContent = ok ? w.copied : w.copyFailed;
      b.onblur = () => { b.textContent = copyLabel; };
    });
    return b;
  }

  function delivery(node, id, m, { ended, privateRetry }, hideHint) {
    const state = m.state.t;
    const blocked = m.alone && !privateRetry;
    const action = (label, t) => button(label, e => send({ t, a: [id, m.req_id] }, e));
    const status = el("div", "msg-status", m.state.text);
    const controls = el("div", "msg-actions");
    let forget = discard;
    if (state === "Unsure") {
      forget = w.forget;
    } else if (ended) {
      status.textContent = notSent;
      controls.append(copyButton(m.shown_body));
      forget = w.deleteMsg;
    } else if (state === "WaitsForPeer") {
      status.textContent ||= w.later;
    } else if (state === "NotSent") {
      status.textContent ||= notSent;
    } else if (state === "Sending") {
      status.classList.add("msg-sending");
    }
    if (m.can_discard) controls.append(action(forget, "DiscardPendingSend"));
    if (m.can_retry && !ended) {
      const again = action(m.alone && privateRetry || retry, "SendAgain");
      if (blocked) status.textContent = w.retryPrivate;
      again.disabled = blocked;
      controls.append(again);
    }
    if (status.textContent && (!hideHint || blocked)) node.append(status);
    if (controls.childElementCount) node.append(controls);
  }

  function open(id) {
    const board = el("div", "msg-board");
    const links = svgNode("svg");
    const accent = svgNode("path");
    accent.classList.add("msg-accent");
    links.append(accent);
    links.classList.add("msg-links");
    links.setAttribute("aria-hidden", "true");
    const center = el("div", "msg-center");
    const back = iconButton("down", latestLabel, latest);
    const main = new Lane(historyLabel, message, schedule);
    main.observer.observe(board);
    const sides = [];
    const received = [];
    const places = saved.get(id) ?? {};
    main.reading = places.history ?? null;
    center.append(main.view, back);
    board.append(center);
    root.replaceChildren(board);
    let state, source, frame, picked = places.picked, target, dialog, both, folded, split, wide, dirty, tap;
    const arrivals = new Set();
    let sent = 0, rightSent = 0, hasAI = false, joined = false, last = 0, told = 0;
    const opened = Date.now();
    const zone = new Date().getTimezoneOffset() * 60000;
    const day = ms => Math.floor((ms - zone) / 86400000);

    function schedule(resized) {
      frame ??= requestAnimationFrame(paint);
      // ResizeObserver runs after animation callbacks, but before the frame
      // is shown. Follow the end and move the links with the reflowed text.
      if (!resized) return;
      if (target == null && resized.some(entry => entry.target === main.view)) main.followResize();
      if (split) alignLinks();
    }

    function alignLinks(paintSides = false) {
      if (!split || board.clientWidth < 1000) {
        links.remove();
        return;
      }
      if (!links.parentNode) board.prepend(links);
      const bounds = board.getBoundingClientRect();
      let d = "";
      const visible = sides.map(side => visibleMarks(main, side.lane, bounds));
      // When the whole screen is between two remarks, identify the one
      // preceding these replies. Never draw a curve to an unrelated row.
      const current = visible.some(m => m.size) ? null : precedingRemark();
      for (const [i, side] of sides.entries()) {
        const marks = visible[i];
        if (paintSides) {
          const follow = followMarks(side, marks, !main.reading, picked, current);
          side.lane.readScroll();
          side.lane.paint({ follow });
        }
        d += connect(marks, side, bounds, current);
      }
      if (accent.getAttribute("d") !== d) accent.setAttribute("d", d);
    }

    function precedingRemark() {
      const top = main.view.scrollTop, end = main.first(top + main.view.clientHeight - 1);
      for (let i = main.first(top + 1); i <= end && i < main.rows.length; i++) {
        const row = main.rows[i];
        if (row.message.summary || (row.message.agent && !event(row.message))) return row.remark;
      }
    }

    for (const type of ["pointerover", "pointerout", "focusin", "focusout"]) {
      board.addEventListener(type, e => {
        if (split && e.target.closest(".msg-human")) schedule();
      });
    }
    // Touch can synthesize a click after a long press, even without a
    // context menu. Implicit pointer capture can also mask a release outside.
    let press, canceled;
    board.addEventListener("pointerdown", e => {
      clearTimeout(tap);
      const start = e.target.closest(".msg-jump, .msg-jump ~ .msg-bubble");
      press = start && { start, id: e.pointerId, time: e.timeStamp };
      canceled = false;
    });
    for (const type of ["wheel", "keydown", "pointercancel", "contextmenu"]) {
      board.addEventListener(type, () => {
        clearTimeout(tap);
        if (press) canceled = true;
        press = null;
      }, { passive: true });
    }
    board.addEventListener("pointerup", e => {
      if (!press) return;
      canceled = press.id !== e.pointerId || (e.pointerType !== "mouse" && e.timeStamp - press.time >= 500) ||
        !press.start.contains(document.elementFromPoint(e.clientX, e.clientY));
      press = null;
    });

    // Keep an actual button for keyboard and whitespace taps. Its sibling
    // bubble owns native links and selection, including double-click to select.
    function remark(node, m, label, active, action, arrow) {
      const b = button("", e => { if (!e.detail || !canceled) action(); }, "msg-jump");
      b.setAttribute("aria-label", label);
      b.setAttribute("aria-pressed", String(active));
      const text = bubble(m.shown_body);
      if (arrow) {
        const cue = glyph(arrow);
        cue.classList.add("msg-cue");
        text.append(cue);
      }
      text.onclick = e => {
        const selection = getSelection();
        if (e.target.closest("a") || e.detail > 1 || (e.detail && canceled) ||
            (selection && !selection.isCollapsed && selection.containsNode(text, true))) return;
        if (e.detail && (e.pointerType || "mouse") === "mouse" && e.target.closest(".msg-words")) {
          tap = setTimeout(() => {
            if (text.isConnected && getSelection()?.isCollapsed) action();
          }, 500);
        } else action();
      };
      node.prepend(b);
      node.append(text);
    }

    function cancelSeek() { target = main.spring = null; }
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      main.view.addEventListener(type, cancelSeek, { passive: true });
    }

    function latest() {
      clearTimeout(tap);
      picked = target = null;
      main.toEdge("End");
      for (const side of sides) {
        // A screenful of marks may be taller than the margin when expanded.
        // Explicitly going to the end takes precedence over the first mark.
        side.group = null;
        side.lane.toEdge("End");
      }
      schedule();
    }

    function seek(key) {
      if (!main.index.has(key)) return;
      main.spring = null;
      picked = target = key;
      dialog?.close();
      if (state.folded) unfold?.(id);
      schedule();
    }

    function stamp(node, row) {
      if (row.time) {
        const date = new Date(Number(row.message.sent_at_ms));
        const today = date.toDateString() === new Date().toDateString();
        const t = date.toLocaleString(lang, {
          dateStyle: today ? undefined : "medium", timeStyle: "short", hour12: false,
        });
        node.prepend(el("time", "", t));
      }
    }

    function message(row, old) {
      const { key, message: m } = row;
      if (m.summary) {
        if (old?.message.summary === m.summary) return old;
        const node = slot(row, "", "msg-summary");
        const { waiting, done, open } = m.summary;
        node.append(privateAuthor(w.myAI, w.onlyYou));
        for (const [title, lines] of [[w.waitsForYou, waiting], [w.done, done], [w.unfinished, open]]) {
          if (!lines.length) continue;
          const list = el("ul");
          for (const line of lines) list.append(el("li", "", line));
          node.append(el("h3", "", title), list);
        }
        return node;
      }
      if (m.working) {
        if (unchanged(old, row, "working")) return old;
        const node = slot(row, "working", "msg-working");
        node.setAttribute("aria-hidden", "true");
        const label = el("bdi");
        showAgentName(label, m.author, m.link);
        node.append(label);
        return node;
      }
      const selected = picked === key;
      const pending = m.req_id != null;
      const mark = split && (pending ? sides[1].lane.index.has(key) : spoken(m));
      // The waiting hint belongs only under the last outgoing message.
      const waiting = pending && !state.ended && m.state.t === "WaitsForPeer" &&
        (state.hasAgents || m !== state.unsent.at(-1));
      const privateRetry = pending && m.alone && m.can_retry && !state.ended;
      const inFlight = pending && !state.ended && sending(m);
      const style = mark ? (selected ? "open" : "mark") :
        privateRetry ? state.privateRetry || "blocked" :
        pending && !inFlight ? (waiting ? "waiting" : state.ended) :
        selected ? "picked" : "";
      if (unchanged(old, row, style)) {
        if (m.receipt && !old.message.receipt) {
          old.message.receipt = m.receipt;
          old.classList.remove("msg-new");
        }
        return old;
      }
      // A receipt can precede the history by several frames. Keep native
      // selection and keyboard focus while the time and send hint change.
      if (!state.ended && old?.message.req_id != null && old.styleKey === style && sending(old.message) &&
          (inFlight || (m.receipt && !m.agent && !event(m))) && sameRemark(old.message, m)) {
        if (old.time !== row.time || (row.time && old.message.sent_at_ms !== m.sent_at_ms)) {
          old.querySelector("time")?.remove();
          stamp(old, row);
        }
        const tag = old.querySelector(".msg-mark");
        if (m.placed || m.receipt) {
          tag?.removeAttribute("aria-description");
          old.querySelector(".msg-sending")?.remove();
        } else if (!tag && !old.querySelector(".msg-status")) {
          delivery(old, id, m, state, waiting);
        }
        remember(old, row, style);
        return old;
      }
      const node = slot(row, style, event(m) ? "msg-note" : m.agent ? "msg-agent" : "msg-human");
      if (!mark && arrivals.has(key)) node.classList.add("msg-new");
      if (event(m)) {
        node.textContent = m.note?.text || m.shown_body || "";
        return node;
      }
      const author = m.author || (m.mine || pending ? state.me : state.peer);
      node.setAttribute("role", "group");
      if (author) node.setAttribute("aria-label", author);
      stamp(node, row);
      if (m.agent) {
        node.append(m.alone ? privateAuthor(author, w.onlyYou) : el("div", "msg-author", author));
        const text = el("div", "msg-body");
        markdown(text, m.shown_body, copyButton);
        node.append(text);
      } else {
        if (m.alone && (!mark || selected)) node.append(el("span", "msg-author", w.onlyAI));
        if (mark && !selected) {
          const tag = button("", () => seek(key), "msg-mark");
          const speaker = m.alone ? w.onlyAI : author;
          tag.setAttribute("aria-label", speaker + "  " + m.shown_body);
          tag.setAttribute("aria-expanded", "false");
          tag.append(glyph("minus"), el("span", "", m.alone ? w.me + " " + w.asideMark : author));
          if (pending && !m.placed) {
            tag.setAttribute("aria-description", w.sending);
            tag.append(el("span", "msg-sending", m.state.text || w.sending));
          }
          node.append(tag);
        } else if (mark) {
          remark(node, m, (m.alone ? w.onlyAI : author) + "  " + m.shown_body, true, () => {
            picked = null;
            schedule();
          });
        } else node.append(bubble(m.shown_body));
        if (pending && !m.placed && (!mark || selected)) delivery(node, id, m, state, waiting);
        node.classList.toggle("msg-picked", selected);
      }
      return node;
    }

    function comment(row, old, combined) {
      const active = picked === row.key;
      // Neither the timestamp nor the delivery hint is drawn on the
      // side. Keep its selection and focus when the outbox echoes a send.
      const m = row.message, was = old?.message;
      if (was && sameRemark(was, m)) {
        if (was.req_id != null && !was.placed && (m.req_id == null || m.placed)) {
          old.firstChild.removeAttribute("aria-description");
        }
        if (was.req_id !== m.req_id || was.placed !== m.placed) remember(old, row, combined);
        if (old.firstChild.getAttribute("aria-pressed") !== String(active)) {
          old.firstChild.setAttribute("aria-pressed", String(active));
        }
        return old;
      }
      const node = slot(row, combined, "msg-human");
      const jump = w.locate;
      const speaker = m.alone ? w.onlyAI : m.author;
      if (combined || m.alone) node.append(el("span", "msg-author", speaker));
      remark(node, m, speaker + "  " + m.shown_body + "  " + jump, active,
        () => seek(row.key), m.mine ? "left" : "right");
      if (m.req_id != null && !m.placed) node.firstChild.setAttribute("aria-description", w.sending);
      return node;
    }

    function side(mine) {
      const panel = el("div", mine ? "msg-right" : "msg-left");
      const title = el("h2", "msg-title");
      const lane = new Lane(peopleLabel, comment, schedule);
      lane.reading = places[mine ? "right" : "left"] ?? null;
      panel.append(title, lane.view);
      board.append(panel);
      const path = svgNode("path");
      links.insertBefore(path, accent);
      sides.push({ panel, title, lane, mine, path });
    }

    function people() {
      if (dirty) {
        cancelAnimationFrame(frame);
        paint();
      }
      if (!dialog) {
        dialog = el("dialog", "msg-dialog");
        dialog.setAttribute("aria-label", peopleLabel);
        const head = el("div", "msg-head", peopleLabel);
        head.append(iconButton("close", w.close, () => dialog.close()));
        both = new Lane(peopleLabel, (row, old) => comment(row, old, true), schedule);
        for (const m of received) if (spoken(m)) both.push(keyOf(m), m);
        dialog.append(head, both.view);
        dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
        board.append(dialog);
      }
      if (both.rows.length && !dialog.open) {
        const count = both.rows.length;
        const short = innerHeight < 700 || parseFloat(getComputedStyle(document.documentElement).fontSize) > 17.6;
        dialog.classList.toggle("msg-large", count >= (short ? 2 : 3));
        dialog.style.setProperty("--msg-height", Math.min(500, Math.max(212, 64 + 100 * count)) + "px");
        dialog.showModal();
        schedule();
      }
    }

    function spoken(m) {
      return !event(m) && !m.agent && m.seq !== "0";
    }

    function append(m) {
      const ms = Number(m.sent_at_ms);
      let time = false;
      if (!event(m) && ms > 0 && ms <= 8640000000000000) {
        const gap = last ? ms - last : opened - ms;
        time = (gap >= 300000 && (last ? ms - told : gap) >= 1800000) ||
          day(last || opened) !== day(ms);
        if (time || !last) told = ms;
        last = ms;
      }
      const previous = main.rows.at(-1);
      const prev = previous?.message;
      const continued = !time && prev && !event(prev) && !event(m) && m.agent === prev.agent &&
        !!m.alone === !!prev.alone && m.mine === prev.mine && m.author === prev.author && ms - Number(prev.sent_at_ms) < 300000;
      main.push(keyOf(m), m, time, continued);
      const row = main.rows.at(-1);
      row.remark = spoken(m) ? row.key : previous?.remark;
    }

    // Positions and the input cursor count every row, including suppressed
    // ones. Everything downstream (including folding) uses visible rows only.
    let consumed = 0, revision, newest, through, tail;
    function project(nextWide) {
      const { messages, unsent = [], status } = state;
      const collapse = !!state.folded;
      const boundary = status ? BigInt(status.up_to) : undefined;
      const reveal = status && ((collapse && folded === false) || (!main.reading && !main.index.has("summary")));
      // A replacement can share both the array and a frame with an append.
      const snapshot = messages !== source;
      const reset = snapshot || state.revision !== revision || messages.length < consumed;
      const known = main.index;
      const previous = [];
      function rebuild(lane) {
        previous.push([lane, lane.rows]);
        lane.rows = [];
        lane.index = new Map();
      }
      let from = received.length;
      // As the report catches up, only the replies after its old position
      // can change. A folded report with no boundary goes at the end.
      const forward = through && status && (boundary === 0n || boundary > through);
      if (reset || folded !== collapse || (boundary !== through && !forward)) {
        rebuild(main);
        from = sent = last = told = 0;
        hasAI = joined = false;
        tail = newest = null;
      } else if (forward && tail) {
        ({ from, sent, last, told } = tail);
        if (main.reading) previous.push([main, main.rows.slice(sent), sent]);
        tail = newest = null;
      }
      through = boundary;
      // Like the center, the right side has a temporary tail. Replace it
      // before appending confirmed remarks, without revisiting the history.
      sides[1]?.lane.truncate(rightSent);
      if (reset) {
        received.length = 0;
        if (both) rebuild(both);
        for (const side of sides) rebuild(side.lane);
      }
      folded = collapse;
      wide = nextWide;
      if (wide && !sides.length) {
        side(false);
        side(true);
        for (const m of received) if (spoken(m)) sides[m.mine ? 1 : 0].lane.push(keyOf(m), m);
      }
      for (let i = reset ? 0 : consumed; i < messages.length; i++) {
        const m = messages[i];
        if (m.visible === false) continue;
        received.push(m);
        // Even a hidden insertion can push a known row past the old cursor.
        if (!snapshot && i >= consumed && Number(m.sent_at_ms) >= opened) {
          const key = keyOf(m);
          if (!m.receipt && !known.has(key)) arrivals.add(key);
        }
        if (spoken(m)) {
          sides[m.mine ? 1 : 0]?.lane.push(keyOf(m), m);
          both?.push(keyOf(m), m);
        }
      }
      consumed = messages.length;
      source = messages;
      revision = state.revision;
      main.truncate(sent);
      // A snapshot can precede its history. Until we actually pass its
      // boundary, place it at the end of the received rows, before drafts.
      if (tail) main.rows[tail.sent].message.summary = status;
      const addSummary = () => {
        main.push("summary", { summary: status });
        main.rows.at(-1).remark = main.rows.at(-2)?.remark;
      };
      // Keep the final reply in each run the snapshot doesn't cover.
      for (let i = from; i < received.length; i++) {
        const m = received[i];
        // A folded report covers what the AI read. In the full transcript
        // keep its question last until my first reply, including on reload.
        if (status && !tail && (folded ? boundary !== 0n : m.mine && spoken(m)) && BigInt(m.seq) > boundary) {
          tail = { from: i, sent: main.rows.length, last, told };
          addSummary();
        }
        if (event(m)) {
          if (m.note?.t === "PersonIn") joined = true;
          if (folded && (m.note?.t === "AiIn" || m.note?.t === "AiLeft")) continue;
        } else if (m.agent) {
          hasAI = true;
          if (m.alone) {
            newest = null;
            append(m);
            continue;
          }
          if (folded && status && !tail) continue;
          if (folded && newest) {
            const notices = main.rows.slice(newest.index + 1);
            main.truncate(newest.index);
            last = newest.last;
            told = newest.told;
            for (const row of notices) append(row.message);
          }
          if (folded) newest = { index: main.rows.length, last, told };
        } else newest = null;
        append(m);
      }
      sent = main.rows.length;
      if (status && !tail) addSummary();
      const right = sides[1]?.lane;
      rightSent = right?.rows.length ?? 0;
      // Render its marker and time in the same place as on delivery. A
      // pending timestamp must not affect the next confirmed message.
      const lastSent = last, lastShown = told;
      for (const u of unsent) {
        // Its message can arrive between the draw that listed it and this paint.
        if (main.index.has(keyOf(u)) || (u.placed && main.index.has(u.placed + ":0"))) continue;
        if (!state.ended && sending(u)) {
          const m = { ...u, author: w.me, mine: true, agent: false, sent_at_ms: u.at_ms };
          append(m);
          if (wide) right.push(keyOf(m), m);
        } else main.push(keyOf(u), u);
      }
      last = lastSent;
      told = lastShown;
      // Only a live part of the window, never a message, history entry or jump target.
      for (const { link, author } of state.working ?? []) {
        main.push("working:" + link.link_id, { working: true, link, author });
      }
      for (const [lane, rows, start] of previous) lane.restore(rows, start);
      // Start a long report with its first question. Later updates should
      // respect the reader's scroll position just like ordinary replies.
      if (reveal) {
        main.spring = null;
        main.reading = { key: "summary", i: main.index.get("summary"), offset: 0 };
      }
      if (picked && !main.index.has(picked)) {
        picked = null;
        cancelSeek();
      }
      split = wide && hasAI;
      board.classList.toggle("msg-solo", !hasAI);
      for (const { title, lane, mine, panel } of sides) {
        const name = mine ? state.me : state.peer;
        const online = !mine && state.online && !state.ended;
        // The middle header gives way to the AIs. Keep the person's name
        // visible even before they speak, without an empty tab stop.
        lane.view.hidden = !lane.rows.length;
        panel.hidden = !split || (lane.view.hidden && (mine || !state.hasAgents));
        if ((panel.hidden || lane.view.hidden) && lane.mounted.size) lane.hide();
        if (title.textContent !== name) title.textContent = name;
        title.classList.toggle("msg-online", !!online);
        const label = online ? name + " " + onlineLabel : name;
        title.setAttribute("aria-label", label);
        lane.view.setAttribute("aria-label", label);
      }
      if (dialog?.open && !both.rows.length) dialog.close();
      if (reset && both && !dialog.open) both.hide();
    }

    function paint() {
      frame = null;
      const width = board.clientWidth;
      // The site's example shares the page's layout even inside an inset window.
      const phone = state.phone ?? (width < 768);
      // Widening can clamp the scroller to a shorter end. The desktop
      // margins can then wrap the same text onto more lines again.
      main.readScroll();
      if (dialog?.open) both.readScroll();
      board.classList.toggle("msg-phone", phone);
      const nextWide = !!state.split && width >= 1000 && !phone;
      if (dirty || nextWide !== wide) project(nextWide);
      dirty = false;
      // When human messages move to the sides, all lanes start together.
      if (split) main.firstY = null;
      // On phones let the notice and replies fill the space the copy
      // receipt and keyboard leave. Desktop keeps the first line still.
      const opening = joined ? phone && main.firstY != null : state.inviting && !hasAI && !state.status;
      main.paint({ target, clear: phone ? 16 : 28, opening });
      arrivals.clear();
      if (main.spring) schedule();
      target = null;
      alignLinks(true);
      // Leave the last report clear while reading it. A later reply (or
      // an unread part of either side) still offers the jump to the end.
      const readingLast = main.reading?.key === "summary" && main.rows.at(-1)?.key === "summary";
      back.hidden = (readingLast || !main.away) && !(split && sides.some(s => s.lane.away));
      if (dialog?.open) both.paint();
    }

    return {
      id, latest, people,
      show(next, sync) {
        // The real room replaces the provisional one in draw(). Fill the
        // new board in that frame so the first bubble never disappears.
        // The list reads a live array. Paint with the invitation controls
        // so a join arriving next frame cannot use the old footer's height.
        const now = !state || sync || state.inviting || next.inviting;
        state = next;
        dirty = true;
        if (now) {
          cancelAnimationFrame(frame);
          paint();
        } else schedule();
      },
      close() {
        clearTimeout(tap);
        if (dialog?.open) dialog.close();
        if (main.rows.length) places.history = main.reading;
        places.picked = picked;
        main.dispose();
        for (const { lane, mine } of sides) {
          if (lane.rows.length) places[mine ? "right" : "left"] = lane.reading;
          lane.dispose();
        }
        both?.dispose();
        saved.set(id, places);
        cancelAnimationFrame(frame);
        board.remove();
      },
    };
  }

  function clear() {
    room?.close();
    room = null;
  }

  return {
    // Drop private text from the document when the start page takes its
    // place. Keep the reading positions for a return to the same chats.
    hide: clear,
    show(next, sync = false) {
      if (next.id !== room?.id) {
        clear();
        room = open(next.id);
      }
      room.show(next, sync);
    },
    latest() { room?.latest(); },
    people() { room?.people(); },
    clear() { clear(); saved.clear(); },
  };
}
