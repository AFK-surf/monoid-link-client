import { batch, effect, signal } from "@preact/signals-core";
import { avatar as makeAvatar, avatarFor } from "./avatar.mjs";
import { mountJumpButton, renderWindow, unmountHost } from "./messages-view.jsx";

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

// One normal-flow window between two spacers. Each row stores its measured
// height and the Fenwick sum ending there, so an edit or seek costs O(log n).
// Rendering of the visible slice is delegated to Preact + Signals.
class Transcript {
  constructor(label, drawItem, schedule, setup) {
    this.rows = [];
    this.index = new Map();
    this.mounted = new Map();
    this.before = el("div");
    this.after = el("div");
    this.body = el("div", "msg-window");
    this.reading = null; // null follows the end. Otherwise pin a key and its offset.
    this.top = 0;
    this.extent = 0; // Height to follow, excluding animation.
    this.pastEnd = 0;
    this.drawItem = drawItem;
    this.beforeH = signal(0);
    this.afterH = signal(0);
    this.extentSig = signal(0);
    this.awaySig = signal(false);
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
    this.stopEffects = effect(() => {
      this.before.style.height = this.beforeH.value + "px";
      this.after.style.height = this.afterH.value + "px";
      this.limit.style.setProperty("--extent", this.extentSig.value + "px");
    });
    this.setup = setup;
    if (setup) this.view.append(setup);
    this.view.onkeydown = (e) => {
      if (
        (e.key !== "Home" && e.key !== "End") ||
        e.target !== this.view ||
        e.defaultPrevented ||
        e.isComposing ||
        e.shiftKey ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        !getSelection()?.isCollapsed
      )
        return;
      // Native key scrolling targets the estimated height. Keep the logical
      // edge through measurement, just like a jump to the latest message.
      e.preventDefault();
      this.toEdge(e.key);
      schedule();
    };
    this.view.onscroll = () => {
      if (this.readScroll()) schedule();
    };
    this.observer = new ResizeObserver(schedule);
    this.observer.observe(this.view);
    this.observer.observe(this.body);
    if (setup) this.observer.observe(setup);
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
  restore(previous) {
    const at = this.reading;
    if (!at || !previous.length || !this.rows.length || this.index.has(at.key)) return;
    let offset = at.offset;
    for (let i = at.i; i < previous.length; i++) {
      const { key, h } = previous[i];
      if (this.index.has(key)) {
        const visible = -offset < this.view.clientHeight * 0.8;
        this.reading = { key, i: this.index.get(key), offset: visible ? offset : 0 };
        return;
      }
      offset -= h;
    }
    this.reading = null;
  }

  // A wheel or scrollbar move can precede its scroll event. Read it
  // against the layout the reader saw, before changing the rows.
  readScroll() {
    const top = this.view.scrollTop;
    if (top === this.top || !this.view.clientHeight) return false;
    if (!this.reading && top < this.top && Math.abs(top - this.limit.scrollTop) <= 1) this.top = top;
    else this.remember();
    return true;
  }

  // Keep the most recent message visible when large text or a keyboard
  // leaves too little room for both it and the invitation. The steps stay
  // in normal flow, reachable by scrolling past the end of the messages.
  followHeight(h, tail) {
    const last = this.rows.at(-1);
    return this.height() + (tail + Math.min(last?.h ?? 0, 120) <= h ? tail : 0);
  }

  // The keyboard can take half the window in a single frame. Keep the
  // mounted rows at the end until paint can measure the new window.
  // Leave any reader scroll (even one still awaiting its event) alone.
  followResize() {
    if (this.reading || this.pastEnd || this.view.scrollTop !== this.top) return;
    const h = this.view.clientHeight;
    const end = this.followHeight(h, this.setup?.offsetHeight ?? 0) - h;
    if (!h || end <= this.top + 0.5) return;
    this.view.scrollTop = end;
    this.top = this.view.scrollTop;
    this.limit.scrollTop = this.top;
  }

  remember() {
    const { scrollTop, clientHeight, scrollHeight } = this.view;
    // A translated arrival can extend scrollHeight past the laid-out rows.
    // Before repaint a resize can also clamp the view to a shorter end.
    const bottom = Math.min(this.extent, scrollHeight);
    this.top = scrollTop;
    this.pastEnd = Math.max(0, scrollTop - Math.max(0, Math.round(bottom - clientHeight)));
    const i = this.first(scrollTop);
    this.reading =
      i < this.rows.length && bottom - clientHeight - scrollTop > 2
        ? { key: this.rows[i].key, offset: scrollTop - this.height(i), i }
        : null;
  }

  toEdge(key) {
    this.top = this.view.scrollTop;
    this.pastEnd = 0;
    this.reading = key === "Home" && this.rows.length ? { key: this.rows[0].key, offset: 0, i: 0 } : null;
  }

  get away() {
    return this.extent - this.view.clientHeight - this.view.scrollTop > 64;
  }

  // Render the visible window declaratively via Preact, reusing mounted DOM
  // nodes by key so selections, focus, and animations are never disturbed.
  window(start, end) {
    const board = this.view.closest(".msg-board");
    const shape = this.view.clientWidth + board.className + getComputedStyle(board).fontSize;
    const nextMounted = new Map();
    const items = [];
    const onMountRow = (key, node, row, item) => {
      nextMounted.set(key, node);
      node.styleKey = item.styleKey;
      node.time = row.time;
      const m = row.message;
      node.message = { ...m, note: { ...m.note }, state: { ...m.state } };
    };
    const needFit = new Set();

    for (let i = start; i < end; i++) {
      const row = this.rows[i];
      const oldNode = this.mounted.get(row.key);
      const item = this.drawItem(row, oldNode, i === 0, i === this.rows.length - 1, onMountRow);
      if (!oldNode || this.shape !== shape || item.refit) needFit.add(row.key);
      items.push(item);
    }

    renderWindow(items, this.body);
    this.mounted = nextMounted;

    // Reflow multiline bubbles only when newly mounted or shape changed.
    const fit = [];
    for (const key of needFit) {
      const node = this.mounted.get(key);
      const bubble = node?.querySelector(".msg-bubble");
      if (bubble) {
        bubble.style.width = "";
        fit.push(bubble);
      }
    }
    this.shape = shape;

    // Batch geometry reads before writing widths to avoid layout thrashing.
    const widths = fit.map((b) => {
      const words = b.querySelector(".msg-words");
      return words.getClientRects().length > 1 ? Math.ceil(words.getBoundingClientRect().width) : 0;
    });
    for (let j = 0; j < fit.length; j++) {
      if (widths[j]) fit[j].style.width = `calc(${widths[j]}px + 2 * var(--msg-inset))`;
    }

    for (let i = start; i < end; i++) {
      const row = this.rows[i];
      const node = this.mounted.get(row.key);
      if (!node) continue;
      const h = node.getBoundingClientRect().height;
      const delta = h - row.h;
      if (delta && h > 0) {
        row.h = h;
        for (let j = i + 1; j <= this.rows.length; j += j & -j) this.rows[j - 1].sum += delta;
      }
    }
  }

  paint() {
    const h = this.view.clientHeight;
    if (!h) return;
    // The two invitation steps follow the virtual rows in normal flow.
    // Count them once in the scroll range, never in a row or spacer.
    const tail = this.setup?.offsetHeight ?? 0;
    if (tail !== this.tail) this.pastEnd = 0;
    this.tail = tail;
    const anchor = this.reading;
    const position = () => {
      const end = Math.max(0, this.followHeight(h, tail) - h);
      if (!anchor) return end + Math.min(this.pastEnd, Math.max(0, this.height() + tail - h - end));
      const i = this.index.get(anchor.key) ?? Math.min(anchor.i, this.rows.length);
      return Math.max(0, Math.min(end, this.height(i) + Math.min(anchor.offset, this.rows[i]?.h ?? 0)));
    };
    let start = 0,
      end = 0;
    // If estimates were too large, fill the viewport after measuring. The
    // destination is mounted directly, even when it is thousands of rows away.
    do {
      const y = position();
      start = this.first(y - h);
      end = Math.min(this.rows.length, this.first(y + h * 2) + 1);
      this.window(start, end);
    } while (this.height(start) > position() || (end < this.rows.length && this.height(end) < position() + h));
    this.extent = this.followHeight(h, tail);
    batch(() => {
      this.beforeH.value = this.height(start);
      this.afterH.value = this.height() - this.height(end);
      this.extentSig.value = this.extent;
    });
    const top = position();
    if (Math.abs(this.view.scrollTop - top) > 0.5) this.view.scrollTop = top;
    const limit = this.extent - h;
    if (!anchor || !this.index.has(anchor.key) || top <= 0 || limit - top <= 2) this.remember();
    else {
      this.top = this.view.scrollTop;
      anchor.i = this.index.get(anchor.key);
    }
    if (!this.reading) this.limit.scrollTop = this.top;
    this.awaySig.value = this.away;
  }

  dispose() {
    this.stopEffects?.();
    this.observer.disconnect();
    this.view.onkeydown = null;
    this.view.onscroll = null;
    renderWindow(null, this.body);
  }
}

export function speechBubble(words, tag = "span") {
  const b = el(tag, "msg-bubble");
  b.append(words);
  return b;
}

function event(m) {
  return m.speaker_role === "SystemNote" || (m.row != null && m.row !== "0") || (m.note && m.note.t !== "Said");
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

// Shorten a long name without losing the AI suffix, in the member list and the chat.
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
  const a = node.message,
    b = row.message;
  return (
    a.mine === b.mine &&
    a.agent === b.agent &&
    a.author === b.author &&
    a.shown_body === b.shown_body &&
    a.sent_at_ms === b.sent_at_ms &&
    a.note?.t === b.note?.t &&
    a.note?.text === b.note?.text &&
    a.can_retry === b.can_retry &&
    a.can_discard === b.can_discard &&
    a.placed === b.placed &&
    a.state?.t === b.state?.t &&
    a.state?.text === b.state?.text
  );
}

export function mountMessages({ root, lang, send, copy, setup, avatar = makeAvatar, myAvatar, words: w }) {
  const { history: historyLabel, latest: latestLabel } = w;
  const saved = new Map();
  let room;

  function open(id) {
    const board = el("div", "msg-board");
    const center = el("div", "msg-center");
    const main = new Transcript(historyLabel, drawItem, schedule, setup);
    const backHost = el("div");
    const backNode = mountJumpButton(latestLabel, latest, backHost);
    const stopAway = effect(() => {
      backNode.hidden = !main.awaySig.value;
    });
    // Keep jump button as direct child of .msg-center to match CSS selector `.msg-center > .msg-icon`.
    center.append(main.view, backNode);
    board.append(center);
    root.replaceChildren(board);

    let state, source, frame, folded, dirty;
    const arrivals = new Set();
    let sent = 0,
      last = 0,
      told = 0;
    const opened = Date.now();
    const zone = new Date().getTimezoneOffset() * 60000;
    const day = (ms) => Math.floor((ms - zone) / 86400000);

    function schedule(resized) {
      frame ??= requestAnimationFrame(paint);
      if (resized?.some((entry) => entry.target === main.view)) main.followResize();
    }

    function latest() {
      main.toEdge("End");
      schedule();
    }

    const getRoomId = () => id;

    function drawItem(row, oldNode, first, lastRow, onMountRow) {
      const { key, message: m } = row;
      if (m.working) {
        return {
          row,
          first,
          last: lastRow,
          continued: row.continued,
          isNew: false,
          waiting: false,
          ended: false,
          author: m.author,
          roomId: id,
          getRoomId,
          peerAvatarIdx: state.peerAvatar ?? avatarFor(id),
          lang,
          words: w,
          send,
          copy,
          makeAvatar: avatar,
          myAvatar,
          styleKey: "working",
          refit: false,
          onMountRow,
        };
      }
      const pending = m.req_id != null;
      // The waiting hint belongs only under the last outgoing message.
      const waiting =
        pending &&
        !state.ended &&
        m.state.t === "WaitsForPeer" &&
        (state.hasAgents || m.req_id !== state.unsent.at(-1)?.req_id);
      const inFlight = pending && !state.ended && sending(m);
      const styleKey = pending && !inFlight ? (waiting ? "waiting" : state.ended) : "";
      const isSame = unchanged(oldNode, row, styleKey);
      const author = m.author || (m.mine || pending ? state.me : state.peer);
      const clearedNew = isSame && m.receipt && !oldNode.message.receipt;
      if (clearedNew) {
        oldNode.message.receipt = m.receipt;
        oldNode.classList.remove("msg-new");
      }
      return {
        row,
        first,
        last: lastRow,
        continued: row.continued,
        isNew: isSame ? !clearedNew && oldNode.classList.contains("msg-new") : arrivals.has(key),
        waiting,
        ended: state.ended,
        author,
        roomId: id,
        getRoomId,
        peerAvatarIdx: state.peerAvatar ?? avatarFor(id),
        lang,
        words: w,
        send,
        copy,
        makeAvatar: avatar,
        myAvatar,
        styleKey,
        refit: !isSame,
        onMountRow,
      };
    }

    function append(m) {
      const ms = Number(m.sent_at_ms);
      let time = false;
      if (!event(m) && ms > 0 && ms <= 8640000000000000) {
        const gap = last ? ms - last : opened - ms;
        time = (gap >= 300000 && (last ? ms - told : gap) >= 1800000) || day(last || opened) !== day(ms);
        if (time || !last) told = ms;
        last = ms;
      }
      const previous = main.rows.at(-1);
      const prev = previous?.message;
      const continued =
        !time &&
        prev &&
        !event(prev) &&
        !event(m) &&
        m.agent === prev.agent &&
        m.mine === prev.mine &&
        (!m.agent || m.author === prev.author) &&
        ms - Number(prev.sent_at_ms) < 300000;
      main.push(keyOf(m), m, time, continued);
    }

    // Positions and the input cursor count every row, including suppressed
    // ones. Everything downstream (including folding) uses visible rows only.
    let consumed = 0,
      revision,
      newest;
    function project() {
      const { messages, unsent = [] } = state;
      const snapshot = messages !== source;
      const reset = snapshot || state.revision !== revision || messages.length < consumed || folded !== state.folded;
      const known = main.index;
      let previous;
      if (reset) {
        previous = main.rows;
        main.rows = [];
        main.index = new Map();
        sent = last = told = 0;
        newest = null;
      }
      folded = state.folded;
      main.truncate(sent);
      // Keep the final reply in each run when folded.
      for (let i = reset ? 0 : consumed; i < messages.length; i++) {
        const m = messages[i];
        if (m.visible === false) continue;
        // Even a hidden insertion can push a known row past the old cursor.
        if (!snapshot && i >= consumed && Number(m.sent_at_ms) >= opened && !m.receipt && !known.has(keyOf(m))) {
          arrivals.add(keyOf(m));
        }
        if (event(m)) {
          if (folded && (m.note?.t === "AiIn" || m.note?.t === "AiLeft")) continue;
        } else if (m.agent) {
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
      consumed = messages.length;
      source = messages;
      revision = state.revision;
      // A pending timestamp must not affect the next confirmed message.
      const lastSent = last,
        lastShown = told;
      for (const u of unsent) {
        // Its message can arrive between the draw that listed it and this paint.
        if (main.index.has(keyOf(u)) || (u.placed && main.index.has(u.placed + ":0"))) continue;
        append({ ...u, author: w.me, mine: true, agent: false, sent_at_ms: u.at_ms });
      }
      last = lastSent;
      told = lastShown;
      // Only a live part of the window, never a message, history entry or jump target.
      for (const { link, author } of state.working ?? []) {
        main.push("working:" + link.link_id, { working: true, link, author });
      }
      // A room can reopen with an empty snapshot before its history arrives.
      // Consume its saved position only once there are rows to anchor it to.
      if (main.rows.length && saved.has(id)) {
        main.reading = saved.get(id);
        saved.delete(id);
      } else if (previous) main.restore(previous);
    }

    function paint() {
      frame = null;
      main.readScroll();
      board.classList.toggle("msg-phone", board.clientWidth < 768);
      if (dirty) project();
      dirty = false;
      main.paint();
      arrivals.clear();
    }

    return {
      get id() {
        return id;
      },
      identify(value) {
        id = value;
      },
      latest,
      show(next, sync) {
        // Fill the new board immediately when a provisional room gets its id.
        const now = !state || sync;
        state = next;
        dirty = true;
        if (now) {
          cancelAnimationFrame(frame);
          paint();
        } else schedule();
      },
      close() {
        if (main.rows.length) saved.set(id, main.reading);
        main.dispose();
        stopAway();
        unmountHost(backHost);
        backNode.remove();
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
    // The first send can receive a room id while a finger is holding the
    // invitation button. Keep its node and pointer capture on the same board.
    identify(id) {
      if (room?.id === "new-chat") room.identify(id);
    },
    show(next, sync = false) {
      if (next.id !== room?.id) {
        clear();
        room = open(next.id);
      }
      room.show(next, sync);
    },
    latest() {
      room?.latest();
    },
    clear() {
      clear();
      saved.clear();
    },
  };
}
