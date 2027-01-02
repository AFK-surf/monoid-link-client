import { avatar as makeAvatar, avatarCount, avatarFor, chosenAvatar, icon, robot, saveAvatar } from "./avatar.mjs";
import { mountMessages, sending, showAgentName, speechBubble } from "./messages.mjs";
import { mountSite } from "./site.mjs";
import { siteWords } from "./site-words.mjs";
import { chatWords } from "./chat-words.mjs";
import { siteControls } from "./first.mjs";
import { nearTap } from "./confirmation.mjs";
import { agentName, canFold, ended, listText, named, peerName, placeMessage, putLink, putMessage, room, roomAIs, roomName, updateUnsent, waiting, writable } from "./rooms.mjs";

function element(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function button(text, click, cls) {
  const b = element("button", text, cls);
  b.onclick = click;
  return b;
}

function label(button, value) {
  button.setAttribute("aria-label", value);
  button.title = value;
}

function setText(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function invitation(text) {
  if (/\s/.test(text)) return false;
  try {
    const url = new URL(text);
    return (url.origin === "https://monoid.link" || url.origin === "https://app.monoid.build" || url.origin === location.origin)
      && url.pathname === "/join" && !url.search && !url.username && !url.password && url.hash.length > 1;
  } catch { return false; }
}

export function mountChat({ locale, root, composer, lang, send, loadPair, copy: writeClipboard, armClipboardPromise, cancelCopies,
  assets = {}, site, first: actions, startOnSite = !!site, joining = false, safari = false, openPrivacy = false, bareJoin = false }) {
  // The bundle receives its labels and the live controls from the first
  // script. An unbundled page can construct them here instead.
  if (typeof __LINK_WEB__ === "undefined") {
    locale = { chat: chatWords(lang), site: siteWords(lang) };
    actions = siteControls(assets.app, locale.site, locale.chat);
  }
  const { trackClicks, sendOnEnter } = actions;
  const w = { ...actions.words, ...locale.chat };
  const byId = id => root.querySelector("#" + id);
  const mobile = matchMedia("(max-width: 767px)");
  const phone = matchMedia("(pointer: coarse)").matches;
  const syncLabel = phone ? w.fromComputer : w.fromPhone;
  // Some keyboards change only the visible area and pan it to the caret.
  // Work in page coordinates: the browser can also scroll the document
  // while keeping the layout as tall as it was before the keyboard opened.
  const viewport = window.visualViewport;
  function fitWindow() {
    const { height, pageTop, scale } = viewport;
    const inset = Math.abs(scale - 1) < .001 && height > 0;
    root.style.setProperty("--chat-height", inset ? height + "px" : "");
    root.style.setProperty("--chat-pan", inset && pageTop > 0 ? pageTop + "px" : "");
  }
  if (viewport) {
    window.addEventListener("resize", fitWindow);
    window.addEventListener("scroll", fitWindow, { passive: true });
    viewport.addEventListener("resize", fitWindow);
    viewport.addEventListener("scroll", fitWindow);
    fitWindow();
  }
  const sizesItself = CSS.supports("field-sizing", "content");
  const dialog = byId("chat-dialog"), body = byId("dialog-body"), list = byId("chat-list");
  const clicks = trackClicks(dialog);
  const bar = trackClicks(byId("chat-bar"));
  trackClicks(byId("notice"));
  const rows = byId("rooms");
  const pane = byId("messages"), title = byId("chat-title"), interruption = byId("interruption");
  const conversation = byId("conversation"), blankTitle = byId("blank-title"), blankStatus = byId("blank-status");
  const setup = byId("setup"), stepAI = byId("step-ai"), stepLink = byId("step-link"), status = byId("ai-status");
  const invite = byId("invite"), ai = byId("copy-ai"), submit = byId("send");
  const homeAI = byId("home-ai"), homeInvite = byId("home-invite");
  const chain = () => icon("M10 14a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2m2 5a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2");
  homeAI.prepend(robot());
  homeInvite.prepend(chain());
  stepAI.firstElementChild.append(robot());
  stepLink.firstElementChild.append(chain());
  const buttons = [homeAI, homeInvite, ai, invite];
  const badge = activityDot();
  byId("history").append(badge);
  for (const mark of document.querySelectorAll(".brand")) label(mark, "monoid.link");
  const avatar = index => makeAvatar(index, assets["avatar" + index]);
  const messages = mountMessages({ root: pane, lang, send: pendingAction, copy, words: w, setup, avatar, myAvatar });
  const state = {
    mode: "starting", rooms: new Map(), drafts: new Map(), fresh: room(), hasRooms: false, joining, preview: 0,
    seq: 0, name: "", readyRoom: "", up: "", doubts: new Set(), activity: new Set(), composing: false, receipt: false,
  };
  state.current = state.fresh;
  state.opened = state.touched = composer.hasAttribute("data-touched");
  state.composing = composer.hasAttribute("data-composing");
  composer.removeAttribute("data-composing");
  let chosen = chosenAvatar(), currentAvatar;
  const peerAvatar = r => avatarFor(r === state.enter ? state.from.inviter_user_id || state.from.channel_id
    : r.channel?.peer_user_id || r.id);
  function refreshAvatar() {
    const next = chosen ?? avatarFor(state.identity || "guest");
    if (next === currentAvatar) return;
    currentAvatar = next;
    for (const slot of document.querySelectorAll(".my-avatar")) slot.replaceChildren(avatar(next));
    for (const [i, choice] of body.querySelectorAll(".avatar-grid button").entries()) {
      choice.setAttribute("aria-pressed", String(i === next));
    }
  }
  function myAvatar() {
    const slot = button("", quickProfile, "my-avatar");
    label(slot, w.avatar);
    slot.setAttribute("aria-haspopup", "dialog");
    slot.append(avatar(currentAvatar));
    return slot;
  }
  function quickProfile() {
    if (state.enter || state.joining || state.clearing) return;
    profile(false);
  }

  const sign = button("", startSignIn);
  sign.id = "sign-in";
  const signed = element("p", w.signedIn, "account");
  const firstDevice = element("div", w.firstDevice);
  firstDevice.id = "first-device";
  for (const node of root.querySelectorAll("[data-word]")) node.textContent = w[node.dataset.word];
  for (const slot of document.querySelectorAll("button.my-avatar")) label(slot, w.avatar);
  refreshAvatar();
  composer.setAttribute("aria-label", w.message);
  label(submit, w.send);
  label(byId("more"), w.more);
  label(byId("dialog-close"), w.close);
  label(byId("list-close"), w.close);

  function activityDot() {
    const dot = element("i", "", "activity");
    dot.setAttribute("role", "status");
    dot.setAttribute("aria-label", w.activity);
    dot.hidden = true;
    return dot;
  }

  function get(id) {
    if (!state.rooms.has(id)) state.rooms.set(id, room(id));
    return state.rooms.get(id);
  }

  // Reading the notice or typing a draft does not acknowledge removal.
  // Keep the first action in the same gesture, including a clipboard write.
  function startAnew() {
    if (!state.removed) return true;
    if (send({ t: "StartAnew", a: [] }) === false) return false;
    state.removed.remove();
    state.removed = null;
    schedule();
    return true;
  }

  function command(t, ...a) {
    return state.mode === "ready" && (t === "ChatUp" || startAnew()) && send({ t, a }) !== false;
  }

  function request() {
    return "m-" + Date.now() + "-" + ++state.seq;
  }

  function tell(text, receipt = false, arrival = null) {
    const note = byId("chat-note");
    state.arrival = arrival;
    setText(note, text);
    // Link receipts appear inside the action that made the copy.
    note.hidden = !text || receipt;
    if (receipt !== state.receipt) {
      state.receipt = receipt;
      schedule();
    }
    clearTimeout(state.timer);
    if (text) state.timer = setTimeout(() => tell(""), 3500);
  }

  function schedule() {
    if (state.frame || state.mode !== "ready") return;
    state.frame = requestAnimationFrame(() => { state.frame = 0; draw(); });
  }

  // The browser can report network loss well before a socket times out.
  // Keep the roster and draft, but don't present the last report as live.
  function disconnected() {
    return !navigator.onLine || state.offline || state.ws === false;
  }
  window.addEventListener("offline", () => { stopActivity(); schedule(); });
  window.addEventListener("online", schedule);

  // The link went out before the server could be told of it. The core goes on
  // trying, and until then nobody can come in by it.
  function early(r) {
    return waiting(r) && !!r.given && !!r.linkWaits;
  }

  function online(r) {
    return !disconnected() && !ended(r) && !!r.channel?.peer_user_id && r.here.includes(r.channel.peer_user_id);
  }

  function reportChat() {
    const id = state.joining || modalList() ? "" : state.current.id;
    if (id !== state.up && command("ChatUp", id)) {
      if (!id) stopActivity();
      state.up = id;
    }
  }

  function draft() {
    return [composer.value, composer.selectionStart, composer.selectionEnd, composer.selectionDirection];
  }

  function edit([text, start, end, direction] = ["", 0, 0, "none"]) {
    composer.value = text;
    state.width = 0;
    composer.setSelectionRange(start, end, direction);
  }

  // A cancelled invitation may have no room yet. Keep its draft separate
  // from the room's own draft, without any permission to send.
  function takeDraft(id) {
    const saved = state.drafts.get(id);
    state.drafts.delete(id);
    return saved;
  }

  function recover(r) {
    const [tail, start, end, direction] = draft();
    const prefix = r.lines.length ? r.lines.join("\n") + (tail ? "\n" : "") : "";
    r.lines.length = 0;
    return [prefix + tail, start + prefix.length, end + prefix.length, direction];
  }

  function restoreDraft(r) {
    edit(r.draft?.[0] ? r.draft : takeDraft(r.id));
    r.draft = null;
  }

  // A phone can dispatch click to the button that moved under the finger.
  // Keep the button and chat from the start of the press.
  let press, space;
  function pressed(button) {
    const room = state.enter || state.current;
    return { room, button };
  }
  function unchanged(start, button, room) {
    return start?.button === button && room === start.room;
  }
  root.addEventListener("pointerdown", e => {
    if (e.isPrimary) press = pressed(e.target.closest("button"));
  }, true);
  root.addEventListener("pointercancel", () => { press = null; });
  // Space activates a focused button on release. Cancel that native click
  // if the action changed, without intercepting Enter or assistive clicks.
  const spaceAction = e => e.key === " " && e.target.matches("#send, .msg-actions button");
  root.addEventListener("keydown", e => {
    if (!e.repeat && spaceAction(e)) space = pressed(e.target);
  });
  root.addEventListener("keyup", e => {
    if (e.key !== " ") return;
    const r = state.enter || state.current;
    if (spaceAction(e) && !unchanged(space, e.target, r)) e.preventDefault();
    space = null;
  });
  function samePress(e, room) {
    // A canceled pointerdown can produce a touch click with zero detail too.
    if (!e.pointerType && !e.detail) return true;
    const start = press;
    press = null;
    return unchanged(start, e.currentTarget, room);
  }

  // The editor is never re-mounted, not even when the new card gets its id.
  function select(next) {
    const r = state.current;
    if (r !== next) {
      callBtnClickSeq++;
      stopActivity();
      r.draft = draft();
      restoreDraft(next);
      state.current = next;
      takeTabDraft();
      finishInvite(null);
      cancelCopy();
      tell("");
    }
    if (modalList()) list.close();
    draw();
    afterDraw(() => {
      if (!mobile.matches && writable(next) && !dialog.open && !modalList() && state.current === next) composer.focus({ preventScroll: true });
    });
  }

  function input(changed = false) {
    const r = state.enter || state.current;
    submit.disabled = !composer.value.trim() || !writable(r) ||
      !!state.enter?.error || state.composing || state.clearing;
    if (!sizesItself && composer.clientWidth && (changed || state.width !== composer.clientWidth)) {
      state.width = composer.clientWidth;
      composer.rows = 1;
      const css = getComputedStyle(composer);
      const height = composer.scrollHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
      composer.rows = Math.max(1, Math.round(height / parseFloat(css.lineHeight)));
    }
  }

  // A browser selection can split a UTF-16 pair. Encode the remaining
  // character as the same replacement the browser shows in the editor.
  function userText(value) {
    return value.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
  }

  function compose() {
    const r = state.enter || state.current;
    const text = userText(composer.value.trim());
    if (!text || !writable(r) || state.enter?.error || state.composing || state.clearing || dialog.open || modalList() || state.mode === "blocked") return;
    if (invitation(text)) {
      composer.value = "";
      input(true);
      preview(text);
      return;
    }
    const item = { channel_id: r.id || "new-chat", req_id: request(), shown_body: text, at_ms: String(Date.now()),
      state: { t: "Sending", a: [], text: "" }, local: true, can_retry: false, can_discard: false };
    if (state.enter) {
      item.state.text = w.sending;
      r.lines.push(composer.value);
    }
    if (front) state.opened = true;
    r.unsent.push(item);
    if (r.id && state.drafts.has(r.id)) edit(takeDraft(r.id));
    else composer.value = "";
    input(true);
    if (!state.enter && state.mode === "ready") {
      if (r.id) deliver(r, item);
      else start();
    }
    draw();
    afterDraw(() => {
      if (dialog.open || modalList() || state.mode === "blocked") return;
      messages.latest();
      composer.focus({ preventScroll: true });
    });
  }

  function failed(item, why) {
    item.state = { t: "NotSent", text: why, a: [] };
    item.can_retry = item.can_discard = true;
  }

  function deliver(r, item) {
    item.channel_id = r.id;
    if (!writable(r) || !command("SendMessage", r.id, item.req_id, item.shown_body)) failed(item, w.blocked);
  }

  function pendingAction({ t, a: [id, key] }, e) {
    const r = state.current;
    if (state.enter || id !== (r.id || "new-chat") || state.mode === "blocked" || state.clearing) return;
    const item = r.unsent.find(m => m.req_id === key);
    if (!item || !(t === "DiscardPendingSend" && item.can_discard || t === "SendAgain" && item.can_retry)) return;
    if (!samePress(e, r)) return;
    if (!item.local) command(t, r.id, key);
    else if (t === "DiscardPendingSend") r.unsent.splice(r.unsent.indexOf(item), 1);
    else if (writable(r) && state.mode === "ready") {
      item.state = { t: "Sending", text: "", a: [] };
      item.can_retry = item.can_discard = false;
      if (r.id) deliver(r, item);
      else start();
    }
    draw();
  }

  // A new chat has one card and one in-flight request, whether the first
  // press was Enter, Copy link or Copy for my AI. Only its own reply can bind it.
  function start() {
    const r = state.fresh;
    if (r.making || state.mode !== "ready" || state.joining) return;
    r.card ??= request();
    r.making = request();
    // A refused message must not become the preview of a later invitation.
    const first = r.unsent.find(sending);
    if (!command("StartChatLinkOnly", first?.shown_body || "", r.making, r.card)) hold();
  }

  function hold() {
    const r = state.fresh;
    // What was copied for this card leads there, not into the next one.
    r.card = r.words = null;
    r.given = false;
    startFailed(w.blocked);
  }

  function startFailed(why) {
    const r = state.fresh;
    r.making = null;
    for (const m of r.unsent) if (sending(m)) failed(m, why);
    const clip = state.clip;
    if (clip?.room === r) {
      if (clip.ai) r.aiError = why || w.tryAgain;
      cancelCopy();
      tell(why);
      openFrom(clip);
    }
  }

  function made(key, id) {
    const card = state.fresh;
    if (!key || key !== card.making || !id || state.mode !== "ready") return;
    const { firstVisit, given, linkError, words, aiError } = card;
    const r = Object.assign(get(id), { given, linkError, words, aiError });
    if (state.clip?.room === card) {
      Object.assign(r, { firstVisit, madeBy: state.clip });
      state.clip.room = r;
    }
    // A held invitation is still for this same chat as it gets its id.
    if (press?.room === card && buttons.includes(press.button)) press.room = r;
    state.fresh = room();
    if (state.current !== card) r.draft = card.draft;
    else if (returnTo === card && !state.opened && !state.clip) {
      // They went back to the site while the first message was on its way.
      // Keep that chat and its draft together, without taking over the site.
      returnTo = r;
      r.draft = draft();
      state.current = state.fresh;
      restoreDraft(state.fresh);
    } else {
      messages.identify(id);
      state.current = r;
    }
    for (const item of card.unsent) {
      // Failed messages belong to this chat too. Only their own Retry can send them.
      r.unsent.push(item);
      if (sending(item)) deliver(r, item);
      else item.channel_id = id;
    }
    if (given) linkIsOut(r);
  }

  function cancelCopy() {
    if (state.clip) {
      // The manual bar can return focus to the button on the next frame.
      for (const b of buttons) b.disabled = false;
      schedule();
    }
    state.clip = state.directCopy = null;
    cancelCopies?.();
  }

  // Code blocks and recalls already have their text. A superseded press
  // must leave the newer receipt alone, even in the same chat.
  async function copy(text) {
    cancelCopy();
    const intent = state.directCopy = {};
    const ok = await writeClipboard(text).catch(() => false);
    if (intent !== state.directCopy) return null;
    state.directCopy = null;
    return ok;
  }

  let inviteWait = null, commaMod = null, commaBack = null, privacyMark = null;
  let meetingMod = null, meetingUI = null, meetingLoadPromise = null, meetingReqSeq = 0;
  let meetingInCall = false, meetingCollapsed = false, meetingActiveRoomId = "";
  let callBtnClickSeq = 0, callBtnLoading = false, callBtnLoadingRoomId = "";
  let meetingLoadErrEl = null, meetingLoadErrKeyOff = null;
  const meetingPending = new Map();
  const meetingRooms = new Map();
  const meetingAuthoritative = new Set();
  const meetingEventBuffer = new Map();
  const MEETING_BUFFER_LIMIT = 200;
  const callLabels = ({
    zh: ["发起通话", "加入通话"],
    "zh-TW": ["發起通話", "加入通話"],
    "zh-HK": ["發起通話", "加入通話"],
    "zh-Hant": ["發起通話", "加入通話"],
    en: ["Start call", "Join call"],
    ja: ["通話を開始", "通話に参加"],
    ko: ["통화 시작", "통화 참여"],
  })[lang] || ["发起通话", "加入通话"];
  const loadComma = () => (commaMod ? Promise.resolve(commaMod) : import(assets.comma || new URL("comma.mjs", import.meta.url).href).then(m => (commaMod = m)));
  const loadMeeting = () => (meetingMod ? Promise.resolve(meetingMod) : import(assets.meeting || new URL("meeting.mjs", import.meta.url).href).then(m => (meetingMod = m)));

  function clearMeetingLoadError() {
    meetingLoadErrKeyOff?.();
    meetingLoadErrKeyOff = null;
    meetingLoadErrEl?.remove();
    meetingLoadErrEl = null;
  }

  function showMeetingLoadError(onRetry) {
    clearMeetingLoadError();
    const box = element("div", "", "ml-load-err");
    box.setAttribute("role", "alert");
    box.append(element("span", w.bad));
    if (typeof onRetry === "function") {
      const retry = button(w.retry, () => { clearMeetingLoadError(); onRetry(); }, "ml-load-err-retry");
      retry.type = "button";
      box.append(retry);
    }
    const close = button("×", clearMeetingLoadError, "ml-load-err-close");
    close.type = "button";
    label(close, w.close);
    box.append(close);
    root.append(box);
    meetingLoadErrEl = box;
    const onKey = e => { if (e.key === "Escape") clearMeetingLoadError(); };
    document.addEventListener("keydown", onKey, true);
    meetingLoadErrKeyOff = () => document.removeEventListener("keydown", onKey, true);
  }

  function roomHasComma(r) {
    if (!r) return false;
    for (const l of r.links.values()) {
      if (l.is_app_link || l.visible === false || l.state !== "Connected") continue;
      if (/comma/i.test(`${l.label || ""} ${l.agent_label || ""}`)) return true;
    }
    const ais = roomAIs(r, w);
    return [...ais.mine, ...ais.theirs].some(ai => /comma/i.test(`${ai.label || ""} ${ai.product || ""}`));
  }

  function makeCallSvg() {
    const ns = "http://www.w3.org/2000/svg";
    const s = document.createElementNS(ns, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M15 10l4.55-2.28A1 1 0 0 1 21 8.62v6.76a1 1 0 0 1-1.45.9L15 14v-4ZM5 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z");
    s.append(p);
    return s;
  }

  let callBtn = null;
  function syncCallBtnBusy() {
    if (!callBtn) return;
    const busyHere = callBtnLoading && !!state.current?.id && callBtnLoadingRoomId === state.current.id;
    callBtn.disabled = busyHere;
    if (busyHere) callBtn.setAttribute("aria-busy", "true");
    else callBtn.removeAttribute("aria-busy");
  }
  function updateCallButton(showInRoom = false) {
    if (!assets.meeting) return;
    if (!callBtn) {
      const actions = byId("chat-bar")?.querySelector(".chat-actions");
      if (!actions) return;
      callBtn = element("button", "", "ml-call-btn tool");
      callBtn.id = "ml-call-btn";
      callBtn.type = "button";
      callBtn.onclick = () => {
        const r = state.current;
        if (!r?.id || meetingInCall || callBtnLoading) return;
        const activeInfo = meetingRooms.get(r.id);
        const captured = {
          roomId: r.id,
          activeCallId: activeInfo?.call_id || "",
          wasActive: !!activeInfo?.call_id,
          clickSeq: ++callBtnClickSeq,
        };
        callBtnLoading = true;
        callBtnLoadingRoomId = captured.roomId;
        syncCallBtnBusy();
        const runRetry = () => {
          if (state.current?.id === captured.roomId && !meetingInCall) callBtn?.onclick?.();
        };
        ensureMeeting().then(ui => {
          callBtnLoading = false;
          callBtnLoadingRoomId = "";
          syncCallBtnBusy();
          if (state.current?.id !== captured.roomId || meetingInCall || front || state.enter || captured.clickSeq !== callBtnClickSeq) {
            return;
          }
          clearMeetingLoadError();
          ui.syncRoom();
          ui.openEntryPopover(captured);
        }, () => {
          callBtnLoading = false;
          callBtnLoadingRoomId = "";
          syncCallBtnBusy();
          if (state.current?.id === captured.roomId && !meetingInCall && !front && !state.enter && captured.clickSeq === callBtnClickSeq) {
            showMeetingLoadError(runRetry);
          }
        });
      };
      const me = byId("app-me");
      if (me) actions.insertBefore(callBtn, me);
      else actions.prepend(callBtn);
    }
    const r = state.current;
    const canShow = showInRoom && !meetingInCall && !!r?.id && writable(r);
    callBtn.hidden = !canShow;
    const active = !!(r?.id && meetingRooms.get(r.id));
    callBtn.classList.toggle("is-active", active);
    callBtn.classList.toggle("tool", !active);
    callBtn.replaceChildren(makeCallSvg());
    if (active) {
      callBtn.append(element("span", callLabels[1]));
      label(callBtn, callLabels[1]);
    } else {
      label(callBtn, callLabels[0]);
    }
    syncCallBtnBusy();
  }

  function clearMeetingState() {
    callBtnClickSeq++;
    callBtnLoading = false;
    callBtnLoadingRoomId = "";
    clearMeetingLoadError();
    meetingRooms.clear();
    meetingAuthoritative.clear();
    meetingEventBuffer.clear();
    for (const [reqId, pending] of meetingPending) {
      clearTimeout(pending.timer);
      meetingPending.delete(reqId);
      pending.reject?.(new Error("cleared"));
    }
    meetingInCall = false;
    meetingCollapsed = false;
    meetingActiveRoomId = "";
    meetingUI?.leaveCall(false);
    meetingUI?.clearMeetings?.();
    updateCallButton(false);
  }

  function bufferMeetingEvent(args) {
    const cid = args[0];
    if (!cid) return;
    let list = meetingEventBuffer.get(cid);
    if (!list) { list = []; meetingEventBuffer.set(cid, list); }
    list.push(args);
    if (list.length > MEETING_BUFFER_LIMIT) list.shift();
  }

  function resolveMeetingAvatarIdx({ fromMe = false, senderId = "", speaker = "", pid = "" } = {}) {
    const r = state.current;
    const normSpeaker = String(speaker || "").trim();
    const myDisp = String(state.name || "").trim();
    if (fromMe || (myDisp && normSpeaker && normSpeaker === myDisp)) return currentAvatar ?? 0;
    const peerDisp = r ? String(peerName(r, w) || "").trim() : "";
    if (r?.channel?.peer_user_id && ((senderId && senderId === r.channel.peer_user_id) || (peerDisp && normSpeaker && normSpeaker === peerDisp))) {
      return peerAvatar(r);
    }
    return avatarFor(normSpeaker || String(senderId || pid || "guest"));
  }

  function ensureMeeting() {
    if (meetingUI) return Promise.resolve(meetingUI);
    if (meetingLoadPromise) return meetingLoadPromise;
    meetingLoadPromise = loadMeeting().then(m => {
      meetingUI ||= m.mountMeeting({
        root,
        assets,
        lang,
        resolveAvatarIdx: resolveMeetingAvatarIdx,
        getRoom: () => {
          const r = state.current;
          return r?.id
            ? {
                id: r.id,
                name: roomName(r, w),
                writable: writable(r),
                madeByMe: !!r.channel?.made_by_me,
                hasComma: roomHasComma(r),
                isHome: front,
              }
            : { id: "", name: "", writable: false, madeByMe: false, hasComma: false, isHome: front };
        },
        getRoomName: id => {
          const r = state.rooms.get(id);
          return r ? roomName(r, w) : "";
        },
        onReturnToRoom: id => {
          const target = id && state.rooms.get(id);
          if (!target) return;
          returnTo = null;
          state.opened = true;
          if (front) closeSite();
          select(target);
        },
        getMyRootId: () => state.me?.root_id || "",
        myName: () => state.name || "",
        initialMeetings: meetingRooms,
        initialAuthoritative: meetingAuthoritative,
        onRoomMeetingChange: (cid, info) => {
          if (!cid) return;
          if (info && info.call_id) meetingRooms.set(cid, info);
          else meetingRooms.delete(cid);
          updateCallButton(state.mode === "ready" && !front && !state.enter);
        },
        onInCallChange: (active, meta) => {
          const wasActive = meetingInCall;
          const wasCollapsed = meetingCollapsed;
          const wasRoomId = meetingActiveRoomId;
          meetingInCall = !!active;
          meetingCollapsed = !!meta?.collapsed;
          meetingActiveRoomId = String(meta?.roomId || "");
          updateCallButton(state.mode === "ready" && !front && !state.enter);
          if (wasActive !== meetingInCall || wasCollapsed !== meetingCollapsed || wasRoomId !== meetingActiveRoomId) {
            schedule();
          }
        },
        sendMeetingEvent: (cid, cmid, bodyJson) => command("SendMeetingEvent", cid, cmid, bodyJson),
        meetingRequest: (cid, op, payloadJson) => new Promise((resolve, reject) => {
          const reqId = ++meetingReqSeq;
          const timer = setTimeout(() => { meetingPending.delete(reqId); reject(new Error("timeout")); }, 20000);
          meetingPending.set(reqId, { resolve, reject, timer });
          if (!command("MeetingRequest", reqId, cid, op, payloadJson)) {
            clearTimeout(timer);
            meetingPending.delete(reqId);
            reject(new Error("unavailable"));
          }
        }),
      });
      for (const [, list] of meetingEventBuffer) {
        for (const args of list) meetingUI.receiveMeetingEvent(...args);
      }
      meetingEventBuffer.clear();
      return meetingUI;
    }, err => {
      meetingLoadPromise = null;
      throw err;
    });
    return meetingLoadPromise;
  }
  function openCallHandoff(call) {
    if (!call || !assets.meeting) return;
    clearMeetingLoadError();
    ensureMeeting().then(ui => {
      clearMeetingLoadError();
      if (call.kind === "token") ui.redeemAndJoin(call.value);
      else if (call.kind === "room") ui.joinRoomCall(call.value);
    }, () => {
      showMeetingLoadError(() => openCallHandoff(call));
    });
  }
  function finishInvite(value) {
    const wait = inviteWait;
    if (!wait) return;
    inviteWait = null;
    clearTimeout(wait.timer);
    wait.resolve(value);
  }
  function requestInvite() {
    const r = state.current;
    if (!writable(r) || state.joining || state.mode !== "ready" || state.clearing || state.clip) {
      return Promise.resolve(null);
    }
    finishInvite(null);
    if (!r.id) r.card ??= request();
    const place = r.id || r.card;
    return new Promise(resolve => {
      inviteWait = { room: r, place, resolve, timer: setTimeout(() => finishInvite(null), 15000) };
      if (!command("WordsFor", place)) return finishInvite(null);
      if (!r.id) start();
    });
  }
  function copyLocalAi(replacing) {
    closePanel();
    if (replacing) {
      if (replacing.ok()) want(true, replacing.remove);
    } else fromWindow(true);
  }
  function commaHooks(replacing = null) {
    return {
      lang,
      pageOrigin: location.origin,
      replacing: !!replacing,
      replaceLinkId: replacing?.linkId || "",
      onReplaced: id => {
        if (replacing) {
          if (replacing.ok()) replacing.remove();
        } else if (id) {
          const link = state.current.links.get(id);
          if (link?.may_remove) command("DisconnectLink", state.current.id, id);
        }
      },
      roomId: () => state.current.id || "",
      selectRoom: id => {
        if (!id || !state.rooms.has(id) || !writable(state.rooms.get(id)) || state.joining || state.clearing) return false;
        select(get(id));
        return state.current.id === id;
      },
      selectDraft() {
        // Returning from a home login must not invite an AI into a restored room.
        if (state.joining || state.clearing || !writable(state.fresh)) return false;
        select(state.fresh);
        return state.current === state.fresh;
      },
      openPanel(title) {
        panel(title);
        sheet("picker");
        return { body, dialog, setTitle: t => setText(byId("dialog-title"), t), close: () => dismiss() };
      },
      allowLogin() {
        if (!unsent()) return true;
        if (!byId("sign-draft")) body.append(draftWarn(draftSpot()));
        return false;
      },
      icons: () => [robot(), icon("M8 11q0-3 3-3h7q3 0 3 3v7q0 3-3 3h-7q-3 0-3-3ZM4 16q-2 0-2-3V5q0-3 3-3h8q3 0 3 2")],
      requestInvite,
      copyLocalAi: () => copyLocalAi(replacing),
      notice: text => tell(text),
    };
  }
  async function openAiSheet(replacing = null) {
    if (state.clip || state.clearing || state.joining || dialog.open || modalList()) return;
    const r = state.current;
    const current = () => state.current === r && state.mode !== "blocked" && !state.clip && !state.joining &&
      !dialog.open && !modalList() && writable(r) && (replacing ? replacing.ok() : !roomAIs(r, w).mine.length);
    let module;
    try { module = await loadComma(); }
    catch {
      if (current()) panel(w.bad, answer(w.retry, () => { closePanel(); openAiSheet(replacing); }, "primary"),
        answer(w.copyLocal, () => copyLocalAi(replacing)));
      return;
    }
    if (current()) module.openCommaSheet(commaHooks(replacing));
  }
  function handleCommaCallback(query) {
    if (!assets.comma) return Promise.resolve(null);
    commaBack = query;
    return loadComma().then(resumeComma, () => commaBack = null);
  }
  // Loading the picker can take longer than opening a different sheet.
  function resumeComma() {
    if (!commaBack || !commaMod || state.mode !== "ready" || state.joining || state.clearing || dialog.open) return null;
    const query = commaBack;
    commaBack = null;
    return commaMod.handleCommaCallback(query, commaHooks());
  }

  // `then`: what is to happen once it is copied, and only then.
  function want(ai, then) {
    const r = state.current;
    if (!writable(r) || state.joining || state.mode === "blocked" || state.clearing || state.clip) return;
    if (state.receipt) tell("");
    if (state.directCopy) cancelCopy();
    const clip = state.clip = { room: r, ai, then, source: front };
    if (state.mode === "ready") ask();
    else {
      // Only the core can make it. Keep this press until that has loaded.
      clip.armed = true;
      armClipboardPromise?.(clip);
    }
    setTimeout(() => {
      if (clip !== state.clip || clip.hint != null) return;
      clip.hint = w.preparing;
      draw();
    }, 200);
  }

  // The device makes the words and the link itself, without the server. They
  // arrive during the press, so an older copy can't be pasted in their place.
  function ask() {
    const { room: r, ai } = state.clip;
    if (!r.id) r.card ??= request();
    const sent = command(ai ? "WordsFor" : "LinkFor", r.id || r.card);
    if (!sent) cancelCopy();
    // Without anything to give, no chat is made for it either.
    if (!r.id && (state.clip || !sent)) start();
  }

  // It may have gone out before its chat had a name.
  function linkIsOut(r) {
    r.given = true;
    if (r.id) command("GaveOut", { t: "LinkOf", a: [r.id] });
  }

  function forgetAI(r, id) {
    if (!id || r.words?.id === id) r.words = null;
  }

  async function give(place, kind, id, text, until) {
    if (kind === "WordsOf" && inviteWait && !state.clip && place === inviteWait.place) {
      const r = inviteWait.room;
      r.words = { id, until };
      r.aiError = r.aiWait = null;
      command("GaveOut", { t: kind, a: [id] });
      finishInvite({ id, text, until, roomId: r.id || "" });
      return;
    }
    const clip = state.clip, r = clip?.room, ai = kind === "WordsOf";
    if (!clip || clip.writing || clip.ai !== ai || place !== (r.id || r.card)) return;
    clip.writing = true;
    if (ai) {
      // Only a completed write can report failure. A redraw may happen
      // while the browser is still asking for clipboard permission.
      const previous = r.words;
      clip.words = r.words = { id, until };
      if (previous?.id === id && previous.copied) clip.words.copied = true;
      // An earlier knock or refusal says nothing about these.
      r.aiError = r.aiWait = null;
    }
    const allowed = state.mode === "ready" && !state.joining && !dialog.open && !modalList()
      && r === state.current && writable(r) && (ai || waiting(r));
    const ok = allowed && await writeClipboard(text, clip.armed && clip, () => {
      // The manual bar now tells the user what to do, even on a fast refusal.
      clip.hint = "";
      if (clip === state.clip) openFrom(clip);
      draw();
    }).catch(() => false);
    const mine = clip === state.clip;
    if (ai) clip.words.copied = ok && mine;
    if (!mine) return;
    cancelCopy();
    if (!ok) {
      if (!ai || (blank ? homeAI.hidden : stepAI.hidden) && !front) tell(w.copyFailed);
    } else if (ai) {
      command("GaveOut", { t: kind, a: [id] });
      clip.words.at = Date.now();
      setTimeout(schedule, 3100);
      if ((blank ? homeAI.hidden : stepAI.hidden) && !front) tell(w.copiedWaiting);
      clip.then?.();
    } else {
      // The new chat can have got its id meanwhile.
      clip.room.linkError = "";
      linkIsOut(clip.room);
      tell(w.sent, true);
    }
    openFrom(clip);
  }

  // The server doesn't have it and won't: whoever got it can't come in.
  function notGiven(place, kind, id, why) {
    const r = state.rooms.get(place) || (place === state.fresh.card && state.fresh);
    const ai = kind === "WordsOf";
    if (!r || (ai && id && id !== r.words?.id)) return;
    if (ai && inviteWait && inviteWait.room === r) { finishInvite(null); return; }
    const clip = state.clip;
    const mine = clip?.room === r && clip.ai === ai;
    // A press that got nothing copied nothing: only its reason is told.
    const dead = !(mine && !clip.writing) && (ai ? r.words?.copied : r.given);
    if (mine) cancelCopy();
    const text = (dead ? w.copyDead : "") + (why || (ai ? w.tryAgain : ""));
    if (ai) {
      r.words = r.aiWait = null;
      r.aiError = text;
      if (r === state.current && (blank ? homeAI.hidden : stepAI.hidden) && !front) tell(text);
    } else {
      r.given = false;
      r.linkError = text;
      // It may still say that the link is copied and can be sent.
      if (r === state.current && state.receipt) tell("");
    }
    if (mine) openFrom(clip);
  }

  const mark = byId("list-brand");
  const { download } = actions;
  download?.(byId("list-app"));
  mark.firstElementChild.src = mark.firstElementChild.dataset.src;
  mark.hidden = !site;
  // Only an explicit trip from History can return to the previous room.
  const page = site && mountSite({ site, w, labels: locale.site, actions, back: leaveSite,
    pair: startPair, syncLabel, privacy: showPrivacy, profile: quickProfile });
  let front = false, blank = false, returnTo = null, sidebarCollapsed = false, pointerDown = false;
  const tallEnough = () => {
    const h = root.clientHeight || window.innerHeight;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return h >= 10 * rem;
  };
  const canDock = () => !mobile.matches && tallEnough() && state.mode === "ready" && state.hasRooms && !front && !state.enter;
  const docked = () => canDock() && !sidebarCollapsed;
  const modalList = () => list.open && list.matches(":modal");
  new ResizeObserver(() => {
    if (state.mode === "ready" && !mobile.matches && state.hasRooms && !front && !state.enter) draw();
  }).observe(root);
  document.addEventListener("pointerdown", e => { if (e.isPrimary) pointerDown = true; }, true);
  const releasePointer = e => {
    if (!e.isPrimary || !pointerDown) return;
    pointerDown = false;
    if (docked() && !list.open) schedule();
  };
  document.addEventListener("pointerup", releasePointer, true);
  document.addEventListener("pointercancel", releasePointer, true);
  function syncSidebar() {
    const wasOpen = list.open;
    const wasModal = modalList();
    if (docked()) {
      if (!wasOpen && pointerDown) return;
      if (wasModal) list.close();
      if (!list.open) list.open = true;
    } else if (wasOpen && (!wasModal || !state.hasRooms || front || state.enter)) {
      list.close();
    }
    if (list.open !== wasOpen || modalList() !== wasModal) state.ring?.place?.();
  }
  function atHome() {
    const r = state.current;
    if (!page || state.opened || state.enter || state.joining || state.removed) return false;
    // Back and the logo are explicit. Even a failed first send can be
    // left in the chat and reached again through Open chats.
    if (returnTo && r === state.fresh) return true;
    return !r.unsent.length && !r.given && !r.words?.copied &&
      ((r === state.fresh && !r.making && r.firstVisit && !state.hasRooms) ||
        (state.clip?.source && state.clip.room === r));
  }
  function leaveSite() {
    const previous = returnTo;
    if (!previous) return;
    returnTo = null;
    state.opened = true;
    if (previous === state.fresh || state.rooms.get(previous.id) === previous) select(previous);
    else {
      draw();
      if (state.hasRooms) showList();
    }
  }
  mark.onclick = e => {
    if (!page || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (state.composing || state.joining || state.removed || state.mode !== "ready") return;
    visitSite();
  };
  function visitSite() {
    callBtnClickSeq++;
    returnTo = state.current;
    state.fresh.firstVisit = !state.hasRooms;
    state.opened = state.touched = false;
    meetingUI?.collapseForHome?.();
    select(state.fresh);
  }
  function backFromRoom() {
    if (mobile.matches && page && !state.hasRooms && !state.enter && state.current === state.fresh) visitSite();
    else showList();
  }
  function closeSite() {
    front = false;
    returnTo = null;
    root.classList.remove("front", "reserve");
    page?.show(false);
  }
  function fromWindow(forAI) {
    if (state.clip || state.clearing || dialog.open || modalList()) return;
    // Ask within the press. The card stays still until there is something
    // to show (a receipt, an error or the manual copy bar), even if the room arrives first.
    want(forAI);
  }

  function openFrom(clip) {
    if (!clip.source || !front || state.opened || clip.room !== state.current) return;
    const follow = document.activeElement === (clip.ai ? homeAI : homeInvite);
    state.opened = true;
    draw();
    if (follow) afterDraw(() => {
      if (!front && document.activeElement === document.body) {
        (blank ? (clip.ai ? homeAI : homeInvite) : (clip.ai ? ai : invite)).focus({ preventScroll: true });
      }
    });
  }

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let growing = false;
  let click, openedBy, moving;
  if (page) {
    // Remember the click that changes pages, even if a copy has to finish first.
    document.addEventListener("click", e => {
      click = e.isTrusted && (e.detail || e.pointerType) && { x: e.clientX, y: e.clientY, at: e.timeStamp };
    }, true);
    document.addEventListener("keydown", () => { click = null; }, true);
    document.addEventListener("pointerdown", e => {
      if (!e.isTrusted || !e.isPrimary || e.button !== 0) return;
      const covered = moving && e.target === document.documentElement;
      moving?.skipTransition();
      moving = null;
      // A double tap on Open chats can land on More, even just after
      // the snapshots have gone. Consume both the press and its click.
      if (nearTap(e, openedBy)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        reachThrough(e, true);
      } else {
        openedBy = null;
        if (covered) reachThrough(e, false);
      }
    }, true);
  }
  const afterPaint = [];
  function draw() {
    if (growing) return;
    if (!page || front === !!atHome() || (!front && !returnTo) || state.mode !== "ready" ||
        state.composing) return paint();
    openedBy = click;
    click = null;
    if (!document.startViewTransition || still.matches || document.hidden) return paint();
    growing = true;
    const turn = document.startViewTransition(() => {
      growing = false;
      paint();
      for (const finish of afterPaint.splice(0)) finish();
    });
    turn.ready.catch(() => {});
    moving = turn;
    const done = () => { if (moving === turn) moving = null; };
    turn.finished.then(done, done);
  }

  // A snapshot can cover the whole page. After it goes away, let the
  // browser finish this very gesture on the live control. Never forward
  // a press to Send, a dialog or a new sign-in request.
  function reachThrough(e, repeated) {
    const at = p => document.elementFromPoint(p.clientX, p.clientY);
    const hit = growing || repeated ? null : at(e)?.closest(
      "#ime, #app-me, #history, #more, #invite, #copy-ai, #home-ai, #home-invite, #mark, #site-chats, #site-app, #source, #site-profile");
    const target = hit?.disabled ? null : hit;
    const start = press = pressed(target);
    if (target === composer) {
      e.preventDefault();
      composer.focus({ preventScroll: true });
    } else if (target) {
      target.setPointerCapture(e.pointerId);
      bar.start(target);
      page.startPress(target);
      if (!mobile.matches && document.activeElement === composer) e.preventDefault();
    }

    // Pointer capture also delivers a click after a drag off the button.
    // A touch can also click whatever replaced the snapshot, even
    // without capture. Require the same action on release either way.
    const hold = new AbortController();
    const options = { capture: true, signal: hold.signal };
    // A canceled tap or a scroll can end without a click. Touch ids are
    // not reused, so any new primary press takes over.
    document.addEventListener("pointerdown", p => { if (p.isPrimary) hold.abort(); }, options);
    document.addEventListener("pointercancel", p => { if (p.pointerId === e.pointerId) hold.abort(); }, options);
    document.addEventListener("click", up => {
      if (!up.pointerType && !up.detail) return;
      if (up.pointerType && up.pointerId !== e.pointerId) return;
      hold.abort();
      // Going to the site and back is still the same action if the chat gets its id.
      const inChat = buttons.includes(target) || target === byId("more");
      if (!target || target.disabled || press !== start || !target.contains(up.target) || !target.contains(at(up)) ||
          (inChat && !unchanged(start, target, state.enter || state.current))) {
        up.preventDefault();
        up.stopImmediatePropagation();
      }
    }, options);
  }

  function afterDraw(finish) {
    if (growing) afterPaint.push(finish);
    else finish();
  }

  // The device makes the chat within the press, before the browser has copied
  // what it is for. The screen changes once, when that is done.
  function beingMade(r) {
    return !!r.making || (!!r.madeBy && r.madeBy === state.clip);
  }

  function showStart(r) {
    front = !!atHome();
    if (!front) returnTo = null;
    root.classList.toggle("front", front);
    if (front || state.mode !== "starting" || state.opened || state.joining || state.enter) root.classList.remove("reserve");
    syncSidebar();
    const start = !r.unsent.length && !r.lastVisible;
    const removed = state.removed && r === state.fresh && start && !list.open;
    interruption.hidden = !removed && !(state.enter && state.from.task && start);
    if (removed && state.removed.parentNode !== interruption) interruption.append(state.removed, setup);
    const meetingCoversBlank = meetingInCall && !meetingCollapsed && (!meetingActiveRoomId || meetingActiveRoomId === r.id);
    blank = state.mode === "ready" && !front && !root.classList.contains("reserve") && !state.touched &&
      (state.hasRooms || startOnSite) && !state.enter && !state.joining && !state.pair &&
      !meetingCoversBlank && writable(r) && interruption.hidden && start && waiting(r);
    conversation.classList.toggle("blank", blank);
    blankTitle.hidden = !blank;
    pane.hidden = !interruption.hidden || front || blank;
  }

  function memberName(ai) {
    if (!ai) return w.gone;
    if (!ai.product) return ai.short;
    if (!ai.same) return ai.label + named(w.aiProduct, ai.product);
    // Keep the product with its number, without two pairs of parentheses.
    return ai.owner_is_me ? named(w.myProduct, ai.short) : ai.label + " · " + ai.short;
  }

  // Keep the action and the number in view, even for an unbroken product name.
  function showAIAction(node, ai, call) {
    if (!ai.same) {
      node.removeAttribute("aria-label");
      node.textContent = call ? w.recall : named(w.removeNamed, ai.label);
      return;
    }
    const words = call ? w.recallNamed : w.removeNamed;
    const name = call ? ai.short : memberName(ai);
    const text = named(words, name);
    const start = text.indexOf(name, words.indexOf("{}"));
    const end = start + name.length - ai.suffix.length;
    const line = element("span", "", "ai-action");
    line.append(text.slice(0, start), element("span", text.slice(start, end)), text.slice(end));
    node.replaceChildren(line);
    node.setAttribute("aria-label", text);
  }

  // These are room-wide activity reports, not a read receipt or a
  // typing signal. Only animate an observed transition, never a snapshot.
  const signals = new Map();
  let haveReport = false;
  function stopSignal(id) {
    clearTimeout(signals.get(id));
    signals.delete(id);
  }

  function stopActivity() {
    haveReport = false;
    for (const id of signals.keys()) stopSignal(id);
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopActivity();
    else schedule();
  });

  function presence(r, people, ai) {
    const next = new Map(ai);
    if (r === state.current && state.mode === "ready" && !disconnected() && !ended(r) &&
        !document.hidden && !state.joining && !(mobile.matches && list.open)) {
      for (const id of signals.keys()) if (next.get(id) !== "Works") stopSignal(id);
      if (haveReport) {
        for (const [id, now] of next) {
          const link = r.links.get(id);
          if (now === "Works" && r.aiNow.get(id) === "Listens" && link?.state === "Connected" &&
              !link.is_app_link && link.visible !== false) {
            signals.set(id, setTimeout(() => { signals.delete(id); schedule(); }, 120000));
          }
        }
      }
      haveReport = true;
    }
    r.here = people;
    r.aiNow = next;
  }

  function paint() {
    if (state.mode === "blocked") return;
    const r = state.enter || state.current;
    const { members, mine, theirs, coming } = roomAIs(r, w);
    const hasAgents = !!(mine.length || theirs.length);
    if (state.arrival && (ended(r) || !members.has(state.arrival) || r.links.get(state.arrival).state !== "Connected" ||
        r.aiNow.get(state.arrival) === "Away" || disconnected())) tell("");
    const peer = state.enter ? state.from.name || w.peer : peerName(r, w);
    const on = online(r);
    const open = writable(r);
    showStart(r);
    page?.show(front, showChats(), canPair(), !!state.signedIn);
    signEntry();
    const history = state.enter ? r.history : state.mode === "ready" && !front;
    byId("history").hidden = !history || (!!state.removed && !state.hasRooms) || (list.open && !modalList());
    label(byId("history"), mobile.matches ? w.back : w.history);
    badge.hidden = !state.activity.size;
    byId("more").hidden = !history || !!state.enter;
    byId("app-me").hidden = !history || !!state.enter || (list.open && !modalList());
    updateCallButton(history && !state.enter);
    if (meetingUI) meetingUI.syncRoom();
    state.updateOptions?.();
    refreshAvatar();
    const peerSlot = title.firstElementChild;
    peerSlot.hidden = !state.enter && waiting(r);
    setText(title.lastElementChild, peerSlot.hidden ? w.newChat : peer);
    const face = peerAvatar(r);
    if (!peerSlot.hidden && peerSlot.index !== face) {
      peerSlot.index = face;
      peerSlot.replaceChildren(avatar(face));
    }
    peerSlot.classList.toggle("present", on);
    if (on) title.setAttribute("aria-description", w.online);
    else title.removeAttribute("aria-description");
    showActions(r, open && !front && !state.enter && !state.joining, mine, coming);
    byId("compose").hidden = !open;
    composer.placeholder = front || blank || root.classList.contains("reserve")
      ? (mobile.matches ? w.firstLine : w.draft) : w.message + "…";
    if (front) byId("notice").hidden = true;
    else if (!state.enter) showNotice(r, mine);
    input();
    if (pane.hidden) messages.hide();
    else messages.show({ id: state.enter ? "joining" : r.id || "new-chat", messages: r.messages, revision: r.revision, unsent: r.unsent,
      me: w.me, peer, peerAvatar: face, ended: ended(r), folded: r.folded, hasAgents,
      working: signals.size && !disconnected() ? [...theirs, ...mine].filter(l => signals.has(l.link_id))
        .map(link => ({ link, author: link.label + link.suffix })) : [] });
    if (list.open) fillList();
    if (state.mode === "ready") {
      historyLevel();
      reportChat();
    }
  }

  function showActions(r, open, mine, coming) {
    const clip = state.clip?.room === r && state.clip.hint != null && state.clip;
    for (const b of buttons) b.disabled = !!clip;
    const inviteDefault = mobile.matches ? w.inviteShort : w.invite;
    const inviteLabel = blank && (clip && !clip.ai && clip.hint || (state.receipt && w.copied)) || inviteDefault;
    homeInvite.lastElementChild.dataset.caption = blank ? (state.receipt ? inviteDefault : w.copied) : "";
    setText(homeInvite.lastElementChild, inviteLabel);
    if (blank && state.receipt) homeInvite.setAttribute("aria-description", early(r) ? w.copiedLink : w.sent);
    else homeInvite.removeAttribute("aria-description");
    stepAI.hidden = !open || !!mine.length;
    stepLink.hidden = !open || !waiting(r);
    setup.hidden = stepAI.hidden && stepLink.hidden;
    setup.classList.toggle("empty", !r.lastVisible && !r.unsent.length);
    homeAI.hidden = blank && (!open || !!mine.length);
    homeInvite.hidden = blank && (!open || !waiting(r));
    ai.disabled ||= !!coming;
    homeAI.disabled ||= !!coming;
    setText(invite.firstElementChild, clip && !clip.ai && clip.hint || (state.receipt ? w.copied : w.inviteShort));
    invite.dataset.caption = state.receipt ? w.inviteShort : w.copied;
    if (state.receipt) invite.setAttribute("aria-description", early(r) ? w.copiedLink : w.sent);
    else invite.removeAttribute("aria-description");
    // An AI can use manually copied words even if the clipboard refused.
    // A late retry for an older invitation must not hide this copy's result.
    const id = coming || r.words?.id;
    const wait = (!id || id === r.aiWait?.id) && r.aiWait?.text;
    const error = r.aiError || (!wait && r.words?.copied === false && w.copyFailed);
    const aiLabel = error && !coming ? w.tryAgain : w.bring;
    setText(ai, aiLabel);
    homeAI.lastElementChild.dataset.caption = blank && error && !coming ? w.bring : "";
    setText(homeAI.lastElementChild, blank ? aiLabel : w.bring);
    const late = r.words?.copied && !r.links.has(id) && Date.now() - r.words.at >= 3000;
    const hint = r.words?.before ? w.pending : late ? w.copiedLate : r.words?.copied ? w.copiedWaiting : w.bringHint;
    const aiStatus = coming ? wait || w.pending : clip?.ai ? clip.hint : error || wait || hint;
    setText(status, aiStatus);
    if (blank && mine.length) {
      const joined = named(w.joined, mine[0].label);
      if (blankStatus.dataset.joined !== joined) {
        blankStatus.dataset.joined = joined;
        const dot = element("i", "", "online");
        dot.setAttribute("aria-hidden", "true");
        blankStatus.replaceChildren(dot, document.createTextNode(joined));
      }
      blankStatus.classList.add("joined");
      blankStatus.hidden = false;
    } else if (blank && (coming || clip?.ai || error || wait || r.words?.copied || r.words?.before)) {
      delete blankStatus.dataset.joined;
      blankStatus.classList.remove("joined");
      setText(blankStatus, aiStatus);
      blankStatus.hidden = false;
    } else {
      delete blankStatus.dataset.joined;
      blankStatus.classList.remove("joined");
      setText(blankStatus, "");
      blankStatus.hidden = true;
    }
  }

  function showNotice(r, mine) {
    const area = byId("notice");
    const reconnecting = r.id && !beingMade(r) && disconnected();
    const away = mine.length && !reconnecting && mine.every(l => r.aiNow.get(l.link_id) === "Away") && mine[0];
    const warning = r.doubt?.peer || state.doubts.has(r.channel?.peer_user_id)
      ? named(w.peerWarning, peerName(r, w)) : r.doubt?.order ? w.orderWarning : "";
    const link = waiting(r) && r.linkError || (early(r) ? w.linkWaits + "\n" + w.linkRetry : reconnecting && w.reconnecting);
    const text = ended(r) ? r.channel.over.text || w.ended : r.undone?.text || (r.out && w.outOfReach) || warning
      || link || (away && w.away) || "";
    const call = away && canRecall(r, r.links.get(away.link_id)) ? away : null;
    area.hidden = !text && !ended(r) && !r.undone && !call;
    const key = [r.id, text, ended(r), !!r.undone, call?.link_id, call?.short, call?.same];
    if (key.some((value, i) => value !== state.noticeKey?.[i])) {
      state.noticeKey = key;
      area.replaceChildren(text && lines(text));
      if (ended(r)) area.append(button(w.newChat, newChat));
      else if (r.undone) area.append(button(w.retry, () => command("GoOn", r.id)));
      else if (call) {
        const action = button("", () => recall(r, call.link_id));
        showAIAction(action, call, true);
        area.append(action);
      }
    }
  }

  function canRecall(r, link) {
    return state.mode === "ready" && !state.clearing && r === state.current && !disconnected() && writable(r) &&
      link?.owner_is_me && !link.is_app_link && link.visible !== false && link.state === "Connected" &&
      r.aiNow.get(link.link_id) === "Away" && !!link.call_back;
  }

  async function recall(r, id) {
    const current = r.links.get(id);
    if (!canRecall(r, current)) return;
    const ok = await copy(current.call_back);
    if (ok !== null && state.mode === "ready" && r === state.current) tell(ok ? w.recallCopied : w.copyFailed);
  }

  // Navigation state is just depth. There are no room ids, drafts or links in
  // the address, browser history or Web Storage.
  function depth() {
    // A phone can turn wider than the chat layout breakpoint while transferring.
    if (!mobile.matches) return Number(state.pair?.t === "Moving" || !!state.devicePage);
    const inRoom = !list.open && !state.enter?.fromList && !byId("history").hidden;
    return Number(inRoom) + Number(!!state.enter || dialog.open);
  }

  function historyLevel() {
    if ((!mobile.matches && !phone) || state.mode !== "ready" || state.traversing || location.hash) return;
    try {
      const at = history.state?.mlChat || 0, next = depth();
      for (let n = at + 1; n <= next; n++) history.pushState({ mlChat: n }, "");
      if (next < at) {
        history.go(next - at);
        state.traversing = true;
      }
    } catch {
      // The visible back and close buttons still work without history access.
      state.traversing = false;
    }
  }

  window.addEventListener("popstate", event => {
    if (location.hash || state.mode !== "ready") return;
    const layer = event.state?.mlChat || 0;
    if (state.traversing) state.traversing = false;
    else if (state.devicePage) { state.devicePage.back(); historyLevel(); return; }
    else if (mobile.matches && !state.clearing && state.pair?.t !== "Moving") {
      if (dialog.open && layer === 1 && byId("menu-back")) byId("menu-back").click();
      else if (dialog.open || state.enter) closePanel(true);
      if (layer === 0 && !byId("history").hidden) backFromRoom();
      else if (layer === 1 && list.open) list.close();
    }
    draw();
  });

  function showList() {
    if (state.enter) dismiss();
    cancelCopy();
    if (!mobile.matches) sidebarCollapsed = false;
    fillList();
    if (canDock()) {
      if (modalList()) list.close();
      if (!list.open) list.open = true;
      draw();
      return;
    }
    if (!list.open) list.showModal();
    historyLevel();
    reportChat();
  }

  function fillList() {
    setText(byId("profile").lastElementChild, state.name === w.me ? "" : state.name);
    // A phone can capture a touch without setting :active. Keep the
    // order still through the click, even when another chat gets a reply.
    if (rows.matches(":active") || rowClick || press?.holdsRow?.()) return;
    if (state.removed && rows.firstChild !== state.removed) rows.prepend(state.removed);
    const all = [...state.rooms.values()].filter(r => r.channel);
    const when = r => Number(r.unsent.at(-1)?.at_ms || r.lastVisible?.sent_at_ms || 0) || Infinity;
    all.sort((a, b) => Number(ended(a)) - Number(ended(b)) || when(b) - when(a));
    for (const [i, r] of all.entries()) {
      if (!r.item) {
        r.item = element("div", "", "room-item");
        r.row = button("", () => select(r), "room-row");
        r.row.append(element("span", "", "room-avatar"), element("span"), activityDot(), element("small"));
        const del = button("", () => askDelete(r), "room-del");
        del.append(menuIcon("M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"));
        label(del, w.deleteChat);
        r.item.append(r.row, del);
      }
      const name = roomName(r, w);
      const last = r.unsent.at(-1)?.shown_body || listText(r.lastVisible, w);
      const link = early(r) ? w.linkWaits : "";
      const hint = ended(r) ? r.channel.over.text || w.ended : link || (last !== name ? last : "");
      r.row.toggleAttribute("aria-current", state.current === r);
      r.row.setAttribute("aria-label", name);
      const slot = r.row.firstElementChild;
      const face = peerAvatar(r);
      if (slot.index !== face) {
        slot.index = face;
        slot.replaceChildren(avatar(face));
      }
      slot.classList.toggle("present", online(r));
      setText(r.row.children[1], name);
      r.row.children[2].hidden = !state.activity.has(r.id);
      if (link || online(r)) r.row.setAttribute("aria-description", link || w.online);
      else r.row.removeAttribute("aria-description");
      const caption = hint || (waiting(r) ? w.waitPeer : r.task || peerName(r, w));
      const preview = caption === name ? "" : caption;
      setText(r.row.lastElementChild, preview);
      const at = rows.children[state.removed ? i + 1 : i];
      if (at !== r.item) rows.insertBefore(r.item, at || null);
    }
  }

  function panel(title, ...children) {
    privacyMark = null;
    state.deleteRoom = null;
    finishInvite(null);
    commaMod?.cancelCommaSheet?.();
    state.devicePage = null;
    cancelCopy();
    state.updateOptions = null;
    byId("menu-back")?.remove();
    dialog.className = "";
    const heading = byId("dialog-title");
    heading.removeAttribute("aria-label");
    heading.textContent = title;
    body.replaceChildren(...children);
    if (dialog.open) clicks.shown();
    else {
      clicks.reset();
      dialog.showModal();
    }
    historyLevel();
  }

  // The first line says what is wrong with the link, the rest what to do.
  function badLink() {
    const [title, help] = state.linkError.split(/\n(.*)/s);
    panel(title, element("p", help || w.retryLink));
    quietFocus(byId("dialog-close"));
  }

  function closePanel(cancel = false) {
    privacyMark = null;
    finishInvite(null);
    commaMod?.cancelCommaSheet?.();
    state.devicePage = null;
    const pair = state.pair;
    if (cancel && pair?.login) cancelDeparture();
    const stop = cancel && pair && !["Phone", "Loading", "SignIn", "Rung"].includes(pair.t);
    state.pair = null;
    state.pairEntry = null;
    dialog.removeAttribute("closedby");
    byId("dialog-close").disabled = false;
    if (state.enter) {
      if (state.enter.before) {
        state.enter.selected = false;
        if (state.composing) composer.blur();
        const saved = recover(state.enter);
        if (saved[0]) state.drafts.set(state.from.channel_id, saved);
        edit(state.enter.before);
        if (state.enter.fromList && state.mode === "ready") {
          if (canDock()) list.open = true;
          else list.showModal();
        }
      }
      state.enter.offer.remove();
      pane.classList.remove("joining");
      state.noticeKey = null;
    }
    state.joining = false;
    state.preview = 0;
    state.from = state.into = state.linkError = state.paste = state.enter = null;
    state.updateOptions = null;
    // Closing the dialog can reset the caret as the editor regains focus.
    // Take the selection after restoring any draft borrowed for a reply.
    const selection = dialog.open && composer.value &&
      [composer.selectionStart, composer.selectionEnd, composer.selectionDirection];
    dialog.close();
    const heading = byId("dialog-title");
    if (heading.autofocus) {
      heading.autofocus = false;
    }
    heading.removeAttribute("tabindex");
    if (selection && document.activeElement === composer) composer.setSelectionRange(...selection);
    byId("menu-back")?.remove();
    body.replaceChildren();
    if (stop && installed && pair?.t !== "NeedSignIn") command("PairStop");
    if (cancel && pair?.t === "Rung") incoming(pair);
    // Joining can end without closing a dialog: the editor held the reply.
    state.ring?.place?.();
    if (commaBack) queueMicrotask(resumeComma);
  }

  function dismiss() {
    if (state.clearing || state.pair?.t === "Moving") return;
    closePanel(true);
    draw();
  }

  function canPair() {
    return !!state.signedIn && state.canPair && state.mode === "ready" && !state.pair && !state.ring && !state.clearing && !state.joining;
  }

  function startPair() {
    if (!canPair()) return;
    if (phone) {
      if (startAnew()) pairPanel({ t: "Phone" });
    } else beginPair({ t: "PairShow", a: [] }, true);
  }

  function showChats() {
    return !!returnTo && (state.hasRooms || !!returnTo.id || !!returnTo.unsent.length || !!returnTo.making);
  }

  function signEntry() {
    const [step, , flag] = state.sign || [];
    const show = step && state.mode === "ready" && !state.removed && !state.joining && !state.enter;
    const busy = step === "Going" || step === "Back" || step === "Rings";
    const missing = step === "In" && flag;
    const retry = step === "Failed" || (step === "Going" && state.beforeSign?.[0] === "Failed");
    const me = show && dialog.open && dialog.classList.contains("account");
    const before = body.querySelector(".account-group") || body.querySelector("#account-pair");
    sign.disabled = busy || !!state.pair || !!state.ring || !!state.clearing;
    if (me && state.signedIn) {
      setText(signed, missing ? w.signedIn + "\n" + w.missingChats : w.signedIn);
      if (!body.contains(signed)) body.insertBefore(signed, before);
    } else signed.remove();
    if (me && step === "In" && !missing && !state.pairDone && !(state.devices?.length > 1)) {
      if (firstDevice.previousElementSibling !== signed) signed.after(firstDevice);
    } else firstDevice.remove();
    if (me && (step !== "In" || missing)) {
      if (sign.parentNode !== body) body.insertBefore(sign, before);
      setText(sign, busy ? w.signingIn : retry ? w.tryAgain : missing ? w.bringChats : w.signIn);
      sign.removeAttribute("aria-label");
      sign.removeAttribute("title");
    } else if (front && show && !me && !state.signedIn && !state.ring && state.pair?.t !== "Rung") {
      if (sign.parentNode !== page.sign) page.sign.prepend(sign);
      setText(sign, retry ? w.tryAgain : busy ? "…" : w.login);
      label(sign, busy ? w.signingIn : retry ? w.tryAgain : w.signIn);
    } else sign.remove();
  }

  const TD = "mlk_td";
  let tabDraft = null;
  function saveDraft() {
    const t = composer.value;
    if (!t) return;
    try {
      sessionStorage.setItem(TD, JSON.stringify({
        u: state.identity || "guest",
        r: state.enter ? "" : state.current.id || "",
        t,
      }));
    } catch {}
  }
  function takeTabDraft() {
    if (!tabDraft) {
      try {
        const raw = sessionStorage.getItem(TD);
        if (!raw) return;
        sessionStorage.removeItem(TD);
        const p = JSON.parse(raw);
        if (p && typeof p.t === "string" && p.t && typeof p.r === "string" && typeof p.u === "string") tabDraft = p;
      } catch { return; }
    }
    if (!tabDraft) return;
    const { u, r, t } = tabDraft;
    if (u !== (state.identity || "guest")) { tabDraft = null; return; }
    if (r === (state.current.id || "")) {
      tabDraft = null;
      if (!composer.value && !state.composing && writable(state.current)) {
        edit([t, t.length, t.length, "none"]);
        input();
      }
    }
  }

  function draftSpot() {
    const dirty = r => r.draft?.[0] || r.unsent.some(m => !m.placed);
    if (occupied() || dirty(state.fresh)) return state.fresh;
    for (const r of state.rooms.values()) if (dirty(r)) return r;
    if (state.drafts.size) return state.rooms.get(state.drafts.keys().next().value) || true;
    return null;
  }
  const unsent = () => !!draftSpot();
  const tr5 = m => m[lang] || m.en;
  const goSee = { zh: "去看看", "zh-TW": "去看看", en: "View", ja: "見る", ko: "보기" };
  const hasDraftIn = {
    zh: n => `「${n}」还有未发草稿。`,
    "zh-TW": n => `「${n}」還有未發草稿。`,
    en: n => `Unsent draft in “${n}”. `,
    ja: n => `「${n}」に未送信の下書きがあります。`,
    ko: n => `‘${n}’에 보내지 않은 초안이 있어요. `,
  };
  function draftWarn(spot) {
    const other = spot && spot !== true && (spot !== state.fresh || state.current !== state.fresh);
    const p = element("p", other ? (tr5(hasDraftIn)(spot === state.fresh ? w.newChat : roomName(spot, w)) + w.signDraft) : w.signDraft);
    p.id = "sign-draft";
    p.setAttribute("role", "alert");
    if (other) {
      const go = button(tr5(goSee), () => {
        dismiss();
        select(spot);
        composer.focus({ preventScroll: true });
      });
      go.id = "sign-draft-go";
      p.append(" ", go);
    }
    return p;
  }

  function startSignIn(click) {
    if (!state.sign || state.ring || state.mode !== "ready" || state.clearing || state.joining ||
        (click && (!sign.isConnected || state.pair)) || ["Going", "Back", "Rings"].includes(state.sign[0])) return false;
    // This click will navigate away. Keep unfinished work in its editor.
    const field = body.querySelector("input");
    const spot = draftSpot();
    const nameDirty = field && field.value !== state.name;
    if (spot || nameDirty) {
      if (dialog.open) {
        if (!byId("sign-draft")) {
          body.insertBefore(draftWarn(nameDirty && !spot ? null : spot), field ? sign : body.querySelector("button"));
        }
      } else tell(w.signDraft);
      return false;
    }
    beginPair({ t: "SignIn", a: [] });
    return true;
  }

  // Share the in-flight compilation with the dialog. Never cache the code,
  // the instance or its memory. A failed immutable response needs a new fetch.
  const encoder = {
    load() {
      if (!this.pending) {
        this.pending = fetch(new URL(assets.qr || "link_web_qr.wasm", import.meta.url), {
          cache: this.cache, signal: AbortSignal.timeout?.(15000),
        }).then(async response => {
          if (!response.ok) throw response;
          return WebAssembly.compile(await response.arrayBuffer());
        });
        this.pending.catch(() => { this.failed = true; });
      }
      return this.pending;
    },
    forget() {
      this.pending = null;
      this.failed = false;
      this.cache = "reload";
    },
  };

  function warmPair() {
    if (state.mode !== "ready" || state.removed || !state.canPair || state.pair || navigator.connection?.saveData) return;
    return Promise.allSettled([loadSheet("pair"), encoder.load().catch(() => encoder.forget())]);
  }

  // Only an explicit command or a live pairing can require the second half.
  // Warming the sheet and the QR encoder must never fetch it.
  let installed = !loadPair;
  async function install() {
    if (!installed) {
      await loadPair();
      installed = true;
    }
  }

  // The navigation may be stopped or the page restored from history.
  // Back and Rings are already being handled by the core.
  function cancelDeparture() {
    if (state.sign?.[0] !== "Going") return;
    state.sign = state.beforeSign;
    state.beforeSign = null;
  }

  // Storage may finish after Close, or after a fresh press that shares
  // the same pending departure and gets no second Going event.
  function awaitingSignIn() {
    return state.pairEntry === "SignIn" && state.pair?.login && state.pair.t === "SignIn" && dialog.open;
  }

  // Leaving invalidates a pending download or departure, even in the back/forward cache.
  window.addEventListener("pagehide", () => {
    if (state.pair?.login && (state.pair.t === "Loading" || awaitingSignIn())) closePanel();
  });
  window.addEventListener("pageshow", e => {
    if (e.persisted && state.sign?.[0] === "Going") {
      cancelDeparture();
      if (state.pair?.login) closePanel();
      schedule();
    }
  });

  async function beginPair(cmd, clicked = false) {
    if (state.mode !== "ready" || state.clearing || state.joining) return;
    // A supporting core announces SignIn before ready. Older ones must
    // not open a sheet or download code for an unrecognized callback.
    if (cmd.t === "SignInBack" && !state.sign) return;
    state.pairEntry = clicked ? "menu" : cmd.t;
    const login = cmd.t === "SignIn" || cmd.t === "SignInBack";
    if (!login && !state.signedIn) {
      const now = state.pair = { t: "NeedSignIn", login: false };
      showStart(state.current);
      const items = [element("p", w.pairSignInBody, "hint")];
      if (state.sign) items.push(answer(w.signIn, () => {
        if (state.pair !== now) return;
        closePanel(false);
        startSignIn(false);
      }, "primary"));
      panel(w.pairSignInTitle, ...items);
      sheet("pair-signin");
      return;
    }
    if (!loadPair && !login) return command(cmd.t, ...cmd.a);
    // The scan stays in this call, never in the dialog or the browser's
    // history. A closed or replaced dialog must not enter pairing later.
    const now = state.pair = { t: "Loading", login };
    showStart(state.current);
    // On a fresh redirect there was no press in this document. Announce
    // the status first, then let Tab reach Close normally.
    if (cmd.t === "SignInBack") {
      const heading = byId("dialog-title");
      heading.tabIndex = -1;
      heading.autofocus = true;
    }
    panel(login ? w.signingIn : w.preparing);
    try {
      loadSheet("pair").catch(() => {});
      if (cmd.t === "PairShow") {
        if (encoder.failed) encoder.forget();
        encoder.load();
      }
      if (!installed) await install();
    } catch (error) {
      if (state.pair !== now) return;
      // Reloading a callback would discard its single-use reply.
      if (cmd.t !== "SignInBack" && (error?.status === 404 || error instanceof WebAssembly.LinkError)) return offerRefresh(now);
      panel(w.bad, answer(w.retry, () => beginPair(cmd, clicked), "primary"));
      return;
    }
    if (state.pair !== now) return;
    // Only a current pairing can acknowledge a previous removal.
    now.t = login ? "SignIn" : "Starting";
    if (!command(cmd.t, ...cmd.a) && state.pair === now) closePanel(false);
  }

  // Keep each successful load for the lifetime of this page. In particular,
  // a stylesheet failure must not discard a module from the previous release.
  const sheets = {};
  function loadSheet(name) {
    const sheet = sheets[name] ??= { attempt: 0 };
    if (!sheet.module) {
      const url = new URL(assets[name] || name + ".mjs", import.meta.url);
      if (sheet.attempt) url.search = "?retry=" + sheet.attempt;
      sheet.module = import(url.href).catch(() => {
        sheet.module = null;
        sheet.attempt++;
        throw url;
      });
    }
    sheet.style ??= new Promise((resolve, reject) => {
      const css = element("link");
      css.rel = "stylesheet";
      const url = new URL(assets[name + "Css"] || name + ".css", import.meta.url);
      css.href = url.href;
      css.onload = resolve;
      css.onerror = () => {
        sheet.style = null;
        css.remove();
        reject(url);
      };
      document.head.append(css);
    });
    return Promise.all([sheet.module, sheet.style]);
  }

  // import() and link.onerror do not expose an HTTP status. Check only
  // the failed file, and only when the person actually tried to open it.
  async function missing(url) {
    if (!(url instanceof URL)) return false;
    const reply = await fetch(url, {
      method: "HEAD", cache: "no-store", signal: AbortSignal.timeout?.(3000),
    }).catch(() => null);
    return reply?.status === 404;
  }

  // Keep the open sheet and its history entry until the user decides.
  function offerRefresh(now) {
    const current = () => state.pair === now || state.devicePage === now;
    if (!current()) return;
    dialog.className = "";
    setText(byId("dialog-title"), state.devicePage ? w.devicesUpdate : w.pairUpdate);
    if (state.devicePage || now.login) {
      const warn = now.edited || unsent();
      const refresh = () => {
        if (!current()) return;
        if (!warn && unsent()) return offerRefresh(now);
        location.reload();
      };
      if (warn) {
        body.replaceChildren(element("p", w.refreshDraft));
        const cancel = button(w.cancel, now.back || dismiss);
        const choices = element("div", "", "choices");
        choices.append(cancel, answer(w.refresh, refresh, "danger", cancel));
        body.append(choices);
        dialog.className = "confirm";
        clicks.shown();
        quietFocus(cancel);
      } else body.replaceChildren(button(w.refresh, refresh, "primary"));
      return;
    }
    // Only a click may take a clean page to /pair automatically. A missing
    // file on /pair itself must not loop. Never put a scan back in the URL.
    if (unsent()) {
      const cancel = button(w.cancel, dismiss);
      panel(w.pairUpdate, element("p", w.pairDraft), cancel);
      cancel.focus();
    } else if (state.pairEntry === "PairScan") panel(w.pairAgain);
    else if (state.pairEntry === "menu") location.replace("/pair");
    else panel(w.pairUpdate, answer(w.refresh, () => {
      state.pairEntry = "menu";
      offerRefresh(now);
    }, "primary"));
  }

  function clearRing() {
    state.ring?.stop?.();
    state.ring = null;
  }

  async function incoming(now) {
    const ring = state.ring = { now };
    let show;
    try {
      const [[{ showRing }]] = await Promise.all([loadSheet("pair"), install()]);
      show = showRing;
    } catch {
      // The retry must work even when the stylesheet itself was unavailable.
    }
    if (state.ring !== ring) return;
    const conversation = byId("conversation");
    const target = () => state.joining || state.clearing || root.querySelector("dialog[open]:not(#chat-list)")
      ? null : modalList() ? list : conversation;
    let host, hide;
    function place() {
      const next = target();
      if (state.ring !== ring || next === host) return;
      hide?.();
      host = next;
      if (!host) return;
      // A fresh slot revokes any press or unlock timer from before a sheet
      // or invitation, even if the request itself is still current.
      const slot = element("section");
      slot.id = "ring";
      if (host === list) rows.before(slot);
      else host.append(slot);
      const current = () => state.ring === ring && slot.isConnected && slot.parentNode === target();
      const review = () => {
        if (!current()) return;
        clearRing();
        if (show) pairPanel(now);
        else incoming(now);
      };
      if (show) hide = show({
        slot, now, lang, review, inList: host === list,
        send: (t, ...a) => current() && !modalList() && command(t, ...a),
      });
      else {
        slot.append(button(w.retry, review));
        hide = () => slot.remove();
      }
    }
    const sheets = new MutationObserver(place);
    sheets.observe(root, { subtree: true, attributeFilter: ["open"] });
    ring.stop = () => { sheets.disconnect(); hide?.(); };
    ring.place = place;
    place();
  }

  async function pairPanel(now) {
    const moving = now.t === "Moving";
    if (moving && state.pair?.t === "Moving") return;
    // Reopening the same Rung needs its own frame, even if a callback
    // from the previous opening is still pending.
    const question = now.t === "Ask" || now.t === "Rung" ? { shown: false } : null;
    now.question = question;
    state.pair = now;
    showStart(state.current);
    // Revoke the old answers and pixels at once. The modal blocks interaction
    // even for a short transfer that needs no visible progress message.
    // Escape can dispatch a non-cancelable close request without user activation.
    if (moving) dialog.setAttribute("closedby", "none");
    else dialog.removeAttribute("closedby");
    byId("dialog-close").disabled = moving;
    if (now.t === "Phone") {
      panel(w.pairToPhone, element("p", w.phoneHow));
      dialog.className = "pair";
      return;
    }
    panel(moving ? "" : "…");
    if (moving) {
      dialog.className = "pair-wait";
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (state.pair !== now) return;
    }
    dialog.className = "pair";
    const signingIn = now.t === "SignIn" || now.t === "Rung" || ["Back", "Rings"].includes(state.sign?.[0]);
    try {
      const [[{ showPair }]] = await Promise.all([loadSheet("pair"), install()]);
      if (state.pair !== now) return;
      function paint() {
        // The placeholder and the finished sheet share Close and the backdrop.
        clicks.shown();
        const title = showPair({
          body, now, lang, phone, retry: w.retry, again: w.tryAgain, encoder,
          stale: signingIn ? null : () => offerRefresh(now),
          rings: state.sign?.[0] === "Rings" ? state.sign[2] : undefined,
          send(t, ...a) {
            if (state.pair !== now || !dialog.open) return false;
            if (t === "PairStop") { dismiss(); return true; }
            if (t === "SignIn") return startSignIn();
            return command(t, ...a);
          },
        });
        setText(byId("dialog-title"), title || w.pairToComputer);
      }
      if (now.t === "Code" || now.t === "Failed") now.paint = paint;
      paint();
      if (question) requestAnimationFrame(() => { question.shown = true; });
      if (now.t === "SignIn" && state.signedIn) body.prepend(element("p", w.signedIn));
    } catch (url) {
      if (state.pair !== now) return;
      now.question = null;
      if (moving) return panel(w.opening);
      if (!signingIn && await missing(url)) return offerRefresh(now);
      if (state.pair === now) panel(w.bad, answer(w.retry, () => pairPanel(now), "primary"));
    }
  }

  function answer(text, action, cls, cancel = byId("dialog-close")) {
    return button(text, e => {
      if (!dialog.open || !body.contains(e.currentTarget)) return;
      if (clicks.repeated(e)) return cancel.focus();
      action();
    }, cls);
  }

  function quietFocus(el) {
    dialog.classList.add("quiet-focus");
    el.focus({ preventScroll: true });
    const wake = () => dialog.classList.remove("quiet-focus");
    el.addEventListener("keydown", wake, { once: true });
    el.addEventListener("blur", wake, { once: true });
  }

  function confirm(title, name, detail, yes, action) {
    const value = item => typeof item === "function" ? item() : item;
    const who = value(name), warning = value(detail);
    // A rename or a change to the last copy of a chat can arrive during
    // the press. Replace the buttons too, and check again before acting.
    const current = () => {
      if (who === value(name) && warning === value(detail)) return true;
      confirm(title, name, detail, yes, action);
    };
    const choices = element("div", "", "choices");
    const cancel = button(w.cancel, dismiss);
    choices.append(cancel, answer(yes, () => { if (current()) action(); }, "danger", cancel));
    const items = who ? [element("strong", who), element("p", warning), choices] : [element("p", warning), choices];
    panel(title, ...items);
    dialog.className = "confirm";
    state.updateOptions = current;
    quietFocus(cancel);
  }

  // Reuse the header's Invar chevron and the icon next to the AI invitation.
  function menuIcon(d) {
    const svg = byId("history").querySelector("svg + svg").cloneNode(true);
    if (d) svg.firstElementChild.setAttribute("d", d);
    return svg;
  }

  function menu(focusId) {
    const r = state.current;
    const buttons = [], updates = [];
    let focus;
    for (const id of roomAIs(r, w).members.keys()) {
      const link = r.links.get(id);
      const row = button("", () => manage(r, link, row), "member");
      const icon = element("span", "", "avatar");
      const dot = element("i", "", "online");
      icon.setAttribute("aria-hidden", "true");
      icon.classList.toggle("mine", !!link.owner_is_me);
      icon.append(robot(), dot);
      const info = element("span", "", "identity");
      const product = element("small");
      const owner = element("bdi");
      const note = element("small");
      note.dataset.away = w.inactive;
      info.append(owner, product, note);
      row.append(icon, info, menuIcon());
      if (link.link_id === focusId) focus = row;
      // Presence and permissions can change under a finger. Keep these rows
      // in place until the menu closes. Never retarget one to another link.
      updates.push(() => {
        const now = r.links.get(link.link_id);
        const here = roomAIs(r, w).members.get(id);
        const active = here && !ended(r) && now.state === "Connected" && !disconnected() && r.aiNow.get(link.link_id);
        dot.hidden = active !== "Listens" && active !== "Works";
        row.disabled = !here || !now.may_remove || now.state !== link.state || now.owner_is_me !== link.owner_is_me;
        row.lastElementChild.hidden = row.disabled;
        const who = here ? here.label + (here.product ? "" : here.suffix) : agentName(link, w);
        showAgentName(owner, who, here || link);
        setText(product, here?.product ? here.short : "");
        setText(note, !here ? w.gone : active === "Away" ? w.inactive : now.state !== "Connected" ? now.state_text || w.pending : "");
        // Flex items keep the suffix visible, but can split “Maya’s” in the accessible name.
        row.setAttribute("aria-label", [!dot.hidden && w.recentlyActive, owner.textContent,
          product.textContent, note.textContent].filter(Boolean).join(" "));
      });
      buttons.push(row);
    }
    const members = buttons.length;
    if (r.folded || canFold(r)) {
      const collapse = !r.folded;
      const fold = button(collapse ? w.foldAI : w.unfoldAI, () => {
        // A missing human remark can arrive while the menu is open.
        if (state.current === r) r.folded = collapse && canFold(r);
        dismiss();
      });
      fold.id = "fold-ai";
      updates.push(() => { fold.disabled = collapse ? r.folded || !canFold(r) : !r.folded; });
      fold.prepend(menuIcon(collapse ? "M7.35 4.26L12 8.9L16.65 4.26M7.35 19.74L12 15.1L16.65 19.74" : "M7.35 8.52L12 3.87L16.65 8.52M7.35 15.48L12 20.13L16.65 15.48"));
      buttons.push(fold);
    }
    const account = button(w.account, () => profile(), "next");
    account.id = "menu-me";
    account.prepend(avatar(currentAvatar));
    account.append(menuIcon());
    const pair = button(syncLabel, startPair);
    pair.id = "menu-pair";
    pair.prepend(menuIcon("M8 3h8q2 0 2 2v14q0 2-2 2H8q-2 0-2-2V5q0-2 2-2Zm3 15h2"));
    updates.push(() => { pair.hidden = !state.signedIn; pair.disabled = !canPair(); });
    buttons.push(account, pair);
    if (download) {
      const app = download(Object.assign(element("a", w.download), { id: "menu-app" }));
      app.prepend(menuIcon("M12 3v12m-5-5 5 5 5-5M4 16v3q0 2 2 2h12q2 0 2-2v-3"));
      buttons.push(app);
    }
    if (members) buttons[members].classList.add("separate");
    // The invitation can outlive a discarded draft. Its contents remain inspectable.
    if (waiting(r) && r.task) {
      const preview = element("details");
      const task = element("p", r.task);
      task.dir = "auto";
      preview.append(element("summary", w.preview), task);
      updates.push(() => {
        preview.hidden = !waiting(r) || !r.task;
        setText(task, r.task);
      });
      buttons.push(preview);
    }
    const hasExit = !!(r.channel?.may_remove || r.channel?.may_leave);
    if (hasExit) {
      const id = r.channel.peer_user_id, end = r.channel.may_remove;
      // An expired invitation may still be left, as indicated by the runtime.
      const allowed = () => state.current === r && !state.clearing &&
        (end ? r.channel.may_remove && id === r.channel.peer_user_id : r.channel.may_leave);
      const exit = button(end ? w.end : w.leaveChat, () => {
        if (!allowed()) return dismiss();
        confirm(end ? w.confirmEnd : w.confirmLeave, () => end ? peerName(r, w) : roomName(r, w),
          end ? w.removePerson : w.leaveDetail, end ? w.end : w.leave, () => {
            if (allowed()) {
              if (end) command("RemovePerson", r.id, id);
              else command("LeaveChat", r.id);
            }
            dismiss();
          });
      }, "exit");
      exit.prepend(menuIcon("M9.32 2.42H5.87A3.443 3.443 0 0 0 2.42 5.87V18.13A3.443 3.443 0 0 0 5.87 21.58H9.32M7.78 12H20.2M16.98 7.4L21.58 12L16.98 16.6"));
      updates.push(() => { exit.disabled = !allowed(); });
      buttons.push(exit);
    }
    if (r.id && r.channel) {
      const allowed = () => state.current === r && !state.clearing && state.rooms.get(r.id) === r && !!r.channel;
      const del = button(w.deleteChat, () => {
        if (!allowed()) return dismiss();
        askDelete(r);
      }, hasExit ? "" : "separate");
      del.id = "menu-delete";
      del.prepend(menuIcon("M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3"));
      updates.push(() => { del.disabled = !allowed(); });
      buttons.push(del);
    }
    const title = () => {
      const peer = peerName(r, w);
      return peer !== w.peer ? named(w.chatWith, peer) : w.details;
    };
    panel(title(), ...buttons);
    updates.push(() => setText(byId("dialog-title"), title()));
    dialog.className = "options";
    dialog.scrollTop = 0;
    state.updateOptions = () => { for (const update of updates) update(); };
    state.updateOptions();
    if (focusId) (focus && !focus.disabled ? focus : byId("dialog-close")).focus();
  }

  function manage(r, link, row) {
    const current = () => r.links.get(link.link_id);
    const member = () => roomAIs(r, w).members.get(link.link_id);
    const allowed = () => {
      const now = current();
      return state.current === r && !state.clearing && member() && now.may_remove &&
        now.owner_is_me === link.owner_is_me && now.state === link.state;
    };
    if (!allowed()) return menu(link.link_id);
    const name = () => memberName(member());
    const remove = () => { if (allowed()) command("DisconnectLink", r.id, link.link_id); };
    function ask(change) {
      if (!allowed()) return menu(link.link_id);
      confirm(change ? w.change : w.removeWhat, name, w.removeAI, change ? w.change : w.remove, () => {
        const yes = allowed();
        dismiss();
        // The one that is here stays until the words for another one are copied.
        if (yes) change ? want(true, remove) : remove();
      });
    }
    const actions = [];
    const call = canRecall(r, current()) && button("", () => {
      if (!allowed() || !canRecall(r, current())) return menu(link.link_id);
      dismiss();
      recall(r, link.link_id);
    });
    if (call) actions.push(call);
    if (link.owner_is_me && link.state === "Connected") {
      actions.push(button(w.change, () => {
        if (!allowed()) return menu(link.link_id);
        dismiss();
        openAiSheet({ linkId: link.link_id, ok: allowed, remove });
      }));
    }
    const disconnect = button("", () => ask(false), "danger");
    actions.push(disconnect);
    // On wide screens the header takes the clicked row's place so a second
    // press at the same point can't select Remove.
    dialog.style.setProperty("--member-top", row.getBoundingClientRect().top + "px");
    panel(name(), ...actions);
    dialog.className = "options managing";
    // Let only the name elide in the single-line heading, never its number.
    const heading = byId("dialog-title");
    let shown;
    function showNames(ai) {
      if (shown === ai) return;
      shown = ai;
      const name = memberName(ai), suffix = ai.suffix;
      if (!suffix) {
        heading.removeAttribute("aria-label");
        heading.textContent = name;
      } else {
        heading.replaceChildren(element("span", name.slice(0, -suffix.length)), suffix);
        heading.setAttribute("aria-label", name);
      }
      showAIAction(disconnect, ai, false);
      if (call) showAIAction(call, ai, true);
    }
    showNames(member());
    const back = button("", () => menu(link.link_id), "tool");
    back.id = "menu-back";
    label(back, w.back);
    back.append(menuIcon());
    heading.before(back);
    state.updateOptions = () => {
      const here = allowed();
      if (here) showNames(member());
      for (const action of actions) action.disabled = !here || (action === call && !canRecall(r, current()));
    };
    back.focus();
  }

  // Loading a list must never replace a later prompt, or revive a closed one.
  async function openDevices() {
    const field = body.querySelector("input");
    if (!field || !(state.devices?.length > 1)) return;
    if (state.save?.disabled && body.contains(state.save)) return;
    const draft = field.value;
    panel(w.devices);
    const back = () => {
      if (state.devicePage !== page) return;
      profile(true, true);
      body.querySelector("input").value = draft;
      (byId("open-devices") || byId("dialog-close")).focus({ preventScroll: true });
    };
    const page = state.devicePage = { back, edited: draft !== state.name };
    historyLevel();
    async function show() {
      if (state.devicePage !== page) return;
      body.replaceChildren();
      setText(byId("dialog-title"), w.devices);
      byId("dialog-close").focus();
      try {
        const [{ showDevices }] = await loadSheet("devices");
        if (state.devicePage !== page) return;
        Object.assign(page, showDevices({
          body, lang, words: w, rows: state.devices, back, clicks, quietFocus,
          remove: id => state.devicePage === page && command("PutOut", id),
        }));
      } catch (url) {
        if (state.devicePage !== page) return;
        if (await missing(url)) return offerRefresh(page);
        if (state.devicePage !== page) return;
        setText(byId("dialog-title"), w.bad);
        body.append(button(w.retry, show, "primary"));
      }
    }
    await show();
  }

  function accountRow(node, iconPath) {
    const labelSpan = element("span", node.textContent);
    node.replaceChildren(menuIcon(iconPath), labelSpan, menuIcon());
    return node;
  }

  function deviceEntry() {
    const entry = byId("open-devices");
    if (state.devices?.length > 1) {
      if (entry || !dialog.classList.contains("account") || !body.querySelector("input")) return;
      const manage = accountRow(button(w.devices, openDevices), "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 13.5v-7ZM8.5 20h7M12 16v4");
      manage.id = "open-devices";
      const group = body.querySelector(".account-group");
      if (group) group.insertBefore(manage, byId("get-app"));
      else body.insertBefore(manage, body.querySelector(".danger"));
      state.updateOptions?.();
    } else if (entry) {
      entry.remove();
      state.updateOptions?.();
    }
  }

  const commaPrivacyErr = {
    zh: "未能加载 Comma 隐私补充说明。",
    "zh-TW": "未能載入 Comma 隱私補充說明。",
    en: "Couldn't load Comma privacy details.",
    ja: "Comma のプライバシー詳細を読み込めませんでした。",
    ko: "Comma 개인정보 추가 안내를 불러오지 못했어요.",
  };
  const incompleteLink = {
    zh: "这个链接不完整。\n请让对方再发一个链接。",
    "zh-TW": "這個連結不完整。\n請對方再傳一個連結。",
    en: "This link is incomplete.\nAsk them to send a new one.",
    ja: "このリンクは不完全です。\n相手に新しいリンクを送ってもらってください。",
    ko: "이 링크가 불완전해요.\n상대방에게 새 링크를 보내 달라고 하세요.",
  };

  function showPrivacy() {
    panel(w.privacy, ...[safari ? w.safari : w.local, w.guestKeep, w.metadata, w.server].map(text => element("p", text)));
    const account = element("p", w.afkPrivacy);
    state.updateOptions = () => { if (state.sign && !account.isConnected) body.append(account); };
    state.updateOptions();
    if (assets.comma) {
      const mark = privacyMark = {};
      const extra = element("div");
      extra.id = "privacy-comma";
      body.append(extra);
      const loadExtra = () => {
        extra.replaceChildren();
        loadComma().then(m => {
          if (privacyMark !== mark || !dialog.open) return;
          extra.replaceChildren(...m.commaPrivacyLines(lang).map(text => element("p", text)));
        }, () => {
          if (privacyMark !== mark || !dialog.open) return;
          const msg = element("p", tr5(commaPrivacyErr));
          msg.setAttribute("role", "alert");
          extra.replaceChildren(msg, button(w.retry, loadExtra));
        });
      };
      loadExtra();
    }
  }

  // Both root sheets dismiss on the backdrop, Escape, Back or a downward drag.
  const handle = dialog.querySelector("header");
  let drag;
  handle.onpointerdown = e => {
    if (mobile.matches && e.isPrimary && dialog.classList.contains("sheet")) {
      handle.setPointerCapture(e.pointerId);
      drag = e.clientY;
    }
  };
  handle.onpointercancel = () => { drag = null; };
  handle.onpointerup = e => {
    if (e.isPrimary && drag != null && e.clientY - drag > 36 && dialog.classList.contains("sheet")) dismiss();
    drag = null;
  };
  function sheet(kind) {
    dialog.className = "sheet " + kind;
    dialog.scrollTop = 0;
    const heading = byId("dialog-title");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }

  function profile(full = true, restoring = false) {
    const preview = element("span", "", "my-avatar");
    preview.append(avatar(currentAvatar));
    const field = element("input");
    field.autocomplete = "off";
    field.value = state.name;
    field.placeholder = w.optional;
    field.setAttribute("aria-label", w.name);
    const name = element("div", "", "profile-name");
    name.append(preview, field);
    const grid = element("div", "", "avatar-grid");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", w.avatar);
    const presets = w.presets.split(" ");
    for (let i = 0; i < avatarCount; i++) {
      const choice = button("", () => {
        chosen = i;
        saveAvatar(i);
        refreshAvatar();
        state.updateOptions?.();
      });
      choice.setAttribute("aria-label", presets[i]);
      choice.setAttribute("aria-pressed", String(i === currentAvatar));
      choice.append(avatar(i));
      grid.append(choice);
    }
    const save = button(w.save, () => {
      if (save.disabled) return;
      save.disabled = true;
      state.save = save;
      if (!command("SetDisplayName", userText(field.value))) save.disabled = false;
    });
    save.id = "save-name";
    const syncDirty = () => save.classList.toggle("dirty", field.value !== state.name);
    field.oninput = syncDirty;
    field.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) save.click(); };
    name.append(save);
    panel(w.avatar, name, grid, element("p", w.visible, "hint"));
    sheet("profile");
    const more = button("", account);
    more.id = "account-privacy";
    more.append(element("span", w.accountPrivacy), menuIcon());
    if (full) account();
    else body.append(more);

    function account() {
      clicks.shown();
      more.remove();
      dialog.classList.add("account");
      setText(byId("dialog-title"), w.account);
      const group = element("div", "", "account-group");
      const pair = accountRow(button(syncLabel, startPair), "M7 7h10l-2.5-2.5M17 17H7l2.5 2.5");
      pair.id = "account-pair";
      group.append(pair);
      if (download) {
        const appLink = download(Object.assign(element("a", w.download), { id: "get-app" }));
        accountRow(appLink, "M12 4.5v10m0 0l-3.5-3.5M12 14.5l3.5-3.5M5.5 18.5h13");
        group.append(appLink);
      }
      const erase = button("", confirmClear, "danger");
      const privacy = button(w.privacy, showPrivacy, "account-footnote");
      privacy.id = "account-info";
      body.append(group, erase, privacy);
      // Keep the input and its selection through account and device changes.
      state.updateOptions = () => {
        syncDirty();
        pair.hidden = !state.signedIn;
        pair.disabled = !canPair();
        group.hidden = ![...group.children].some(el => !el.hidden);
        erase.hidden = !(state.rooms.size || state.name || state.signedIn || chosen != null);
        setText(erase, state.signedIn ? w.signOutClear : w.clearDevice);
      };
      state.updateOptions();
      signEntry();
      deviceEntry();
    }
  }

  function clearDetail() {
    let n = state.fresh.unsent.length;
    for (const r of state.rooms.values()) n += r.unsent.filter(m => !m.placed).length;
    const detail = n ? (state.elsewhere ? w.clearHereUnsent : w.clearUnsent).replace("{}", n)
      : state.elsewhere ? w.clearHere : w.clearDetail;
    return state.signedIn ? detail + "\n" + w.afkLeaving : detail;
  }

  function confirmClear() {
    confirm(state.signedIn ? w.confirmSignOut : w.confirmClear, "", clearDetail, w.clear, () => clear(false, !!state.elsewhere));
  }

  // What the question said of their other devices holds for every retry.
  function clear(force, elsewhere) {
    if (state.clearing || state.mode !== "ready") return;
    state.clearing = { elsewhere };
    panel(w.clearing);
    byId("dialog-close").disabled = true;
    if (!command("ClearLocalChats", force, elsewhere)) {
      state.clearing = false;
      byId("dialog-close").disabled = false;
      dismiss();
    }
  }

  function askDelete(r) {
    const allowed = () => !state.clearing && state.rooms.get(r.id) === r && !!r.channel;
    if (!allowed()) return;
    confirm(w.confirmDelete, () => roomName(r, w), () => ended(r) ? w.deleteEndedDetail : w.deleteActiveDetail,
      w.deleteWord, () => {
        if (allowed()) command("DeleteChat", r.id);
        dismiss();
      });
    state.deleteRoom = r;
  }

  function deleted(cid) {
    if (!cid) return;
    meetingRooms.delete(cid);
    meetingAuthoritative.delete(cid);
    meetingEventBuffer.delete(cid);
    meetingUI?.setChannelMeeting(cid, null);
    const ms = meetingUI?.getState?.();
    if (ms && (ms.inCall || ms.connecting) && ms.activeRoomId === cid) meetingUI.leaveCall(false);
    const r = state.rooms.get(cid);
    if (r) {
      forgetAI(r);
      r.item?.remove();
      state.rooms.delete(cid);
    }
    state.drafts.delete(cid);
    state.activity.delete(cid);
    state.hasRooms = [...state.rooms.values()].some(it => it.channel);
    if (returnTo === r) returnTo = null;
    if (state.into === cid) state.into = "";
    if (state.readyRoom === cid) state.readyRoom = "";
    const wasCurrent = r && state.current === r;
    if (dialog.open && (state.deleteRoom === r || (wasCurrent && dialog.classList.contains("options")))) closePanel();
    if (wasCurrent) {
      cancelCopy();
      finishInvite(null);
      stopActivity();
      messages.clear();
      press = space = null;
      composer.value = "";
      state.width = 0;
      state.current = state.fresh = room();
      state.fresh.firstVisit = !state.hasRooms && !!page;
      state.opened = state.touched = false;
    }
    if (!state.hasRooms) {
      sidebarCollapsed = false;
      list.close();
      if (state.current === state.fresh && !state.touched) state.fresh.firstVisit = !!page;
    }
    meetingUI?.syncRoom?.();
  }

  function cleared(removed = false, by = "") {
    finishInvite(null);
    tabDraft = null;
    commaBack = null;
    commaMod?.clearCommaSession?.();
    clearMeetingState();
    stopActivity();
    clearRing();
    state.pairDone = false;
    state.beforeSign = null;
    state.clearing = state.elsewhere = state.composing = false;
    state.save = null;
    byId("dialog-close").disabled = false;
    closePanel();
    sidebarCollapsed = false;
    list.close();
    messages.clear();
    press = space = null;
    state.rooms.clear();
    state.drafts.clear();
    state.devices = null;
    state.hasRooms = false;
    state.opened = state.touched = false;
    returnTo = null;
    state.current = state.fresh = room();
    state.fresh.firstVisit = !removed && !!page;
    // Drawing the empty page tells the core that the chat it was told of
    // is not open any more. It may still be there, in the list.
    state.name = state.readyRoom = state.identity = "";
    chosen = undefined;
    saveAvatar(null);
    refreshAvatar();
    state.ws = undefined;
    state.doubts.clear();
    state.activity.clear();
    cancelCopy();
    composer.value = "";
    state.width = 0;
    rows.replaceChildren();
    setText(byId("profile").lastElementChild, "");
    setText(byId("dialog-title"), "");
    tell(removed ? "" : w.cleared);
    state.removed?.remove();
    state.removed = null;
    if (removed) {
      const note = state.removed = element("section");
      note.id = "removed-here";
      note.setAttribute("role", "status");
      const detail = element("p");
      detail.id = "removed-detail";
      if (by.trim()) {
        const [before, after] = w.removedBy.split("{}");
        detail.append(before, element("bdi", by), after, "\n");
      }
      detail.append(w.removedElsewhere);
      note.append(element("h1", w.removedHere), detail);
    }
    draw();
    if (!mobile.matches) composer.focus();
  }

  function opening() {
    if (state.pair?.t === "Moving") return false;
    if (state.pair) closePanel(true);
    if (state.enter) closePanel();
    if (state.fresh.making) hold();
    state.joining = true;
    closeSite();
    state.preview = 0;
    state.from = state.into = state.linkError = state.paste = state.enter = null;
    state.guest = false;
    if (state.mode === "ready") {
      panel(w.opening);
      reportChat();
    } else cancelCopy();
  }

  function preview(text) {
    opening();
    state.preview = ++state.seq;
    text = userText(text);
    if (state.mode === "ready") command("PreviewLink", state.preview, text);
    else state.paste = text;
  }

  function invitationPage(from) {
    state.joining = true;
    state.from = from;
    const name = from.name;
    const offer = element("section");
    offer.id = "offer";
    if (from.task) {
      const details = element("details");
      details.append(element("summary", from.task));
      offer.append(speechBubble(details, "div"));
    }
    if (from.ai) {
      offer.append(element("small", name ? named(w.theirAI, name) : w.peerAI));
    }
    const note = element("p", w.joinNote);
    note.id = "join-note";
    offer.append(note);
    const enter = answer("", () => {
      if (from !== state.from || state.enter || !from.channel_id) return;
      // Borrow only the editor. Neither the open room nor the new-chat
      // card owns anything typed while this invitation is pending.
      state.enter = { ...room(), before: draft(), history: !byId("history").hidden, fromList: modalList(), offer, lines: [] };
      dialog.close();
      list.close();
      tell("");
      edit(takeDraft(from.channel_id));
      interruption.append(offer);
      pane.classList.add("joining");
      join();
    }, "primary");
    enter.setAttribute("aria-describedby", note.id);
    enter.append(submit.firstElementChild.cloneNode(true), w.joinAction);
    panel(name ? named(w.invitedBy, name) : w.invited, offer, enter);
    dialog.className = "join";
    if (state.guest) offer.setAttribute("aria-description", w.guest);
    quietFocus(enter);
    reportChat();
  }

  function join() {
    const r = state.enter;
    r.error = "";
    r.request = ++state.seq;
    joinHelp(r);
    // Let the browser bring the reply above the keyboard before the first keystroke.
    composer.focus();
    if (!command("EnterByLink", r.request) && state.enter === r && r.request) joinFailed(w.bad);
  }

  /** A text of one line or more, each of them broken evenly. */
  function lines(text) {
    const node = element("span");
    node.append(...text.split("\n").map(line => element("span", line)));
    return node;
  }

  function joinHelp(r) {
    const area = byId("notice");
    const status = lines(r.error || w.joining);
    status.setAttribute("role", "status");
    const actions = element("div", "", "chat-actions");
    actions.append(button(w.cancel, dismiss));
    if (r.error && !r.closed) actions.append(button(w.retry, () => {
      if (state.enter === r && r.error && !r.closed && !state.composing) join();
    }, "primary"));
    area.hidden = false;
    area.replaceChildren(status, actions);
    draw();
  }

  function joinFailed(why, closed = false) {
    const r = state.enter;
    r.request = 0;
    r.selected = false;
    r.closed = closed;
    r.error = why || w.bad;
    r.unsent.length = 0;
    if (r.lines.length && !state.composing) edit(recover(r));
    joinHelp(r);
  }

  function joinResult({ t, a: [result] }) {
    const r = state.enter;
    r.request = 0;
    if (t === "StatusNotice") return joinFailed(result);
    if (t === "LinkOpenFailed") return joinFailed(result.text, true);
    if (t !== "SelectChannel" || result !== state.from.channel_id) return joinFailed(w.bad);
    r.selected = true;
    joined(state.rooms.get(result));
  }

  // Selection and the first writable snapshot can arrive in either order.
  function joined(target) {
    if (!target?.channel) return;
    if (!writable(target)) return joinFailed(target.channel.over?.text || w.bad, true);
    const r = state.enter;
    state.current.draft = r.before;
    r.before = null;
    state.current = target;
    if (target.draft?.[0]) {
      if (composer.value || state.composing) state.drafts.set(target.id, target.draft);
      else edit(target.draft);
    }
    target.draft = null;
    closePanel();
    for (const item of r.unsent) {
      target.unsent.push(item);
      deliver(target, item);
    }
    draw();
    if (r.unsent.length) messages.latest();
  }

  function selected(id) {
    closePanel();
    select(get(id));
  }

  function admit(r, link, confirmed = false) {
    const before = r.links.get(link.link_id);
    if (r === state.current && !state.joining && state.mode === "ready" && !ended(r) &&
        !link.is_app_link && link.visible !== false && !disconnected() &&
        (confirmed || before?.state === "PendingAdmit" || r.words?.id === link.link_id) &&
        !modalList() && !dialog.open && (state.receipt || !byId("chat-note").textContent)) {
      tell(named(w.joined, agentName(link, w)), false, link.link_id);
    }
    link.state = "Connected";
  }

  function receive({ t, a, previous, position, clear_text, retry_force, can_force, ask_again }) {
    if (state.locked) return;
    const [x, y, z, last] = a;
    // Keep old prompts off the removal notice. A new request for the
    // chats kept here can arrive as soon as the device replays them.
    if (state.removed && (t === "StatusNotice" || t === "GoOnWith" ||
        (t === "Pair" && x !== "Off" && x !== "Rung"))) return;
    switch (t) {
      case "RemovedHere": cleared(true, x); return;
      case "SignIn": {
        if (!["Out", "Going", "Back", "Rings", "In", "Failed"].includes(x) || typeof z !== "boolean") return;
        const [step, why, flag] = state.sign || [];
        if (x === "Going" && step !== x) state.beforeSign = state.sign;
        // Rings reports reachability, not account status. Only terminal
        // results change the sign-out warning and the account in Me.
        if (x === "Out" || x === "In" || x === "Failed") {
          state.signedIn = x === "In" || (x === "Failed" && z);
          state.beforeSign = null;
        }
        state.sign = a;
        const pair = state.pair;
        if (step === x && why === y && flag === z && !pair?.login) return;
        // Closing on Going can run history.go(-1) after location.assign,
        // cancelling the navigation on a phone. Wait for a result or Back.
        if (pair?.t === "SignIn" && (x === "In" || x === "Out" || (x === "Failed" && state.ring))) closePanel();
        // An expired login can replace a failed pairing, but never a
        // scannable code, a pending request, a question or a transfer.
        const expired = step === "Rings" && y === "Again" && pair?.t === "Failed";
        if (x === "Failed" && state.mode === "ready" && !state.joining && !state.ring &&
            (!dialog.open || pair?.t === "SignIn" || expired)) {
          pairPanel({ t: "SignIn", a: [y] });
        } else if (x === "Rings" || step === "Rings") pair?.paint?.();
        break;
      }
      case "Devices":
        state.devices = x;
        if (state.devicePage) state.devicePage.update?.(x);
        else if (dialog.open) deviceEntry();
        if (front) break;
        if (state.sign) signEntry();
        return;
      case "Pair": {
        const current = state.ring?.now || state.pair;
        if (current?.t === x && current.a?.[0] === y && current.a?.[1] === z) return;
        state.pairDone = x === "Done";
        clearRing();
        if (x === "Rung") {
          if (!state.sign || state.mode !== "ready" || state.clearing || typeof y !== "string" ||
              !/^[0-9]{3} [0-9]{3}$/.test(y) || typeof z !== "boolean") break;
          // A failure can be retried after this request. Leave an active
          // login or the phone instructions in front until they finish.
          if (state.pair && !state.pair.login && state.pair.t !== "Phone") closePanel();
          if ([w.alsoOnPhone, w.alsoOnComputer].includes(byId("chat-note").textContent)) tell("");
          incoming({ t: x, a: [y, z] });
          break;
        }
        if (x === "Off" || x === "Done") {
          if (x === "Off") state.canPair = true;
          if (state.pair && !state.pair.login && state.pair.t !== "SignIn") {
            closePanel();
            if (x === "Done") {
              if (modalList()) list.close();
              if (y) tell(z ? w.alsoOnPhone : w.alsoOnComputer);
            }
          }
        } else if (state.mode === "ready" && !state.clearing && !state.joining) {
          pairPanel({ t: x, a: a.slice(1) });
        }
        break;
      }
      case "HydrateProfile": state.name = y; state.identity = x || state.identity; break;
      case "DisplayNameSaveDone":
        if (body.contains(state.save)) {
          if (x) { dismiss(); tell(w.saved); }
          else { state.save.disabled = false; body.append(element("p", y)); }
        }
        state.save = null;
        break;
      case "HydrateChannel": {
        const kept = state.removed && !state.hasRooms;
        state.hasRooms = true;
        const r = get(x.channel_id);
        r.channel = x;
        state.identity ||= x.people?.find(p => p.me)?.user_id;
        if (kept) {
          state.removed.querySelector("p").append("\n", w.keptHere);
          if (state.mode === "ready" && !dialog.open && !occupied()) showList();
        }
        if (ended(r) || !writable(r)) forgetAI(r);
        if (state.enter?.selected && x.channel_id === state.from.channel_id) joined(r);
        break;
      }
      case "RoomTask": get(x).task = y; break;
      case "HydrateMessage": {
        const r = get(x.channel_id);
        const prev = previous ?? x.previous;
        if (r === state.current && x.visible !== false && x.agent && x.note.t === "Said" && prev < 0) {
          for (const id of signals.keys()) if (r.links.get(id)?.owner_is_me === x.mine) stopSignal(id);
        }
        putMessage(r, x, prev, position ?? x.position);
        break;
      }
      case "GoOnWith":
        state.readyRoom = x;
        // Report even an empty selection if early input kept the old chat closed.
        state.up = null;
        // A join recovered from the server can arrive after the initial
        // local snapshot. Leave a new draft, invitation or choice alone.
        if (state.mode === "ready" && state.current === state.fresh && state.rooms.has(x) && !state.drafts.has(x) &&
            !returnTo && !state.joining && !modalList() && !dialog.open && !occupied()) select(get(x));
        break;
      case "SelectChannel":
        if (!x || !state.joining || state.from || state.preview || state.linkError || state.mode === "blocked") return;
        if (state.mode !== "ready") state.into = x;
        else selected(x);
        break;
      case "ChatHere": presence(get(x), y, z); break;
      // Pion decides which rooms have activity, including after a replay.
      case "DesktopActivity":
        if (!x) state.activity.clear();
        else if (y) state.activity.add(x);
        else state.activity.delete(x);
        break;
      case "AccountSwitched": state.identity = ""; tabDraft = null; state.activity.clear(); state.drafts.clear(); break;
      case "ChatPeople":
        get(x).channel.people = y;
        state.identity ||= y.find(p => p.me)?.user_id;
        break;
      case "ChatOver": {
        const r = get(x);
        r.channel.over = y;
        if (ended(r)) forgetAI(r);
        break;
      }
      case "ChatUndone": get(x).undone = y.t === "Nothing" ? null : y; break;
      case "OutOfReach": get(x).out = y; break;
      case "RoomDoubted": {
        const r = get(x);
        r.doubt = z ? y : { peer: r.doubt?.peer || y.peer, order: r.doubt?.order || y.order };
        break;
      }
      case "PeopleDoubted": state.doubts = new Set(x); break;
      case "PersonDoubted": state.doubts.add(x); break;
      case "ConnectionStateChanged":
        state.offline = (x.t || x) === "Offline";
        if (state.offline) stopActivity();
        break;
      case "WsConnectionState": state.ws = x; if (!x) stopActivity(); break;
      case "MessageAt":
        if (state.rooms.has(y)) placeMessage(state.rooms.get(y), x, z);
        break;
      case "UnsentMessages": updateUnsent(state.rooms, x); break;
      case "MessageSendResult": {
        const r = get(y);
        const item = r.unsent.find(m => m.req_id === x);
        if (z) r.unsent = r.unsent.filter(m => m !== item || m.placed);
        else if (item?.local) {
          failed(item, a[4]);
          if (last) {
            item.state.t = "Unsure";
            item.can_retry = false;
          }
        }
        break;
      }
      case "Gives": give(...a); break;
      case "GivesNot": notGiven(...a); break;
      case "LinkReadyFor": made(x, y); break;
      case "LinkAgainFailed":
        if (x === state.fresh.making) startFailed(y);
        break;
      case "LinkPreview":
        if (!x) return;
        // A retry and a pasted invitation each have their own number.
        if (x === state.enter?.request) joinResult(y);
        else if (x === state.preview) { state.preview = 0; receive(y); }
        return;
      case "LinkOpened":
        if (!state.joining || state.preview || state.from) return;
        if (state.mode === "ready") invitationPage(x);
        else state.from = x;
        break;
      case "LinkAccountType":
        state.guest = x === "Guest";
        if (state.from && byId("offer")) byId("offer").setAttribute("aria-description", state.guest ? w.guest : "");
        break;
      case "LinkOpenFailed":
        if (!state.joining || state.preview || state.from) return;
        state.linkError = x.text || w.bad;
        if (state.mode === "ready") badLink();
        break;
      case "LinkWaits": get(x).linkWaits = y; break;
      case "GivenBefore": {
        const r = get(x);
        r.given = y;
        if (z && r.words?.id !== z) r.words = { id: z, until: last, before: true };
        break;
      }
      case "HydrateClock":
        for (const r of state.rooms.values()) {
          if (r.words?.until && r.words.until !== "0" && BigInt(r.words.until) <= BigInt(x)) r.words = null;
        }
        break;
      case "HydrateLink": {
        const r = get(x.channel_id);
        if (x.state === "Connected") admit(r, x);
        if (!x.owner_is_me || x.is_app_link || x.visible === false || x.state !== "WaitingRedeem") forgetAI(r, x.link_id);
        putLink(r, x);
        break;
      }
      case "LinkAdmitted": {
        const r = get(x);
        const l = r.links.get(y);
        if (l) {
          if (l.state !== "Connected") r.ais = null;
          admit(r, l, true);
        }
        forgetAI(r, y);
        break;
      }
      case "LinkDisconnected": {
        const r = get(x);
        if (r === state.current) stopSignal(y);
        if (r.links.delete(y)) r.ais = null;
        forgetAI(r, y);
        break;
      }
      case "AiIn": {
        const r = get(x);
        r.words = r.aiWait = null;
        r.aiError = "";
        break;
      }
      case "AiWaits": {
        const r = get(x);
        if (r.words && r.words.id !== y) break;
        r.aiWait = z.t === "Nothing" ? null : { id: y, text: z.text };
        if (z.t === "Stopped") { forgetAI(r, y); r.aiError = z.text; }
        break;
      }
      case "ClearChatsFailed": {
        if (!state.clearing) return;
        const { elsewhere } = state.clearing;
        state.clearing = false;
        byId("dialog-close").disabled = false;
        if (ask_again) return confirmClear();
        panel(w.clearFailed, element("p", clear_text || x), answer(w.retry, () => clear(retry_force, elsewhere), "primary"));
        if (can_force) body.append(answer(w.force, () => clear(true, elsewhere), "danger"));
        break;
      }
      case "LocalChatsCleared": cleared(); break;
      case "ChatDeleted": deleted(x); break;
      case "ChannelMeeting":
        if (x) {
          meetingAuthoritative.add(x);
          if (y && y.call_id) meetingRooms.set(x, y);
          else meetingRooms.delete(x);
          updateCallButton(state.mode === "ready" && !front && !state.enter);
          meetingUI?.setChannelMeeting(x, y || null);
        }
        break;
      case "MeetingEvent":
        if (meetingUI) meetingUI.receiveMeetingEvent(...a);
        else bufferMeetingEvent(a);
        break;
      case "MeetingResult": {
        const pending = meetingPending.get(x);
        if (pending) {
          clearTimeout(pending.timer);
          meetingPending.delete(x);
          pending.resolve({ ok: !!y, status: z, body: last });
        }
        break;
      }
      case "KeptElsewhere": state.elsewhere = x; break;
      case "StatusNotice":
        if (!x || state.mode === "blocked") return;
        if (state.joining && !state.preview && !state.from && !state.linkError) panel(w.bad, element("p", x));
        else tell(x);
        break;
      default: return;
    }
    const clip = state.clip;
    if (clip && (ended(clip.room) || !writable(clip.room) || (!clip.ai && !waiting(clip.room)) ||
        (clip.words && clip.words !== clip.room.words))) cancelCopy();
    schedule();
  }

  function occupied() {
    return composer.value || state.fresh.unsent.length || state.clip || state.composing || state.fresh.making;
  }

  // Only an empty store may show the site before the core is ready.
  function empty() {
    if (startOnSite && state.mode === "starting" && !state.joining) {
      state.fresh.firstVisit = true;
      draw();
    }
    document.documentElement.classList.remove("starting");
  }

  function ready(scanning = false, syncing = false) {
    if (state.locked || state.mode === "ready") return;
    const retry = state.mode === "blocked";
    state.mode = "ready";
    root.hidden = root.inert = false;
    document.documentElement.classList.remove("starting");
    const fresh = state.fresh;
    const { hasRooms } = state;
    const busy = occupied();
    fresh.firstVisit = startOnSite && !scanning && !state.joining && !state.into && !hasRooms && !state.removed && !retry;
    if (state.joining || state.into || hasRooms || retry) {
      if (fresh.unsent.length || state.clip) hold();
      if (state.into) selected(state.into);
      else if (state.paste) {
        panel(w.opening);
        command("PreviewLink", state.preview, state.paste);
        state.paste = null;
      } else if (state.from) invitationPage(state.from);
      else if (state.linkError) badLink();
      else if (state.joining) opening();
      else if (busy && hasRooms && state.current === fresh) tell(w.blocked);
      else if (!retry && hasRooms && state.removed) showList();
    } else if (state.clip) ask();
    else if (fresh.unsent.length) start();
    // Enter pressed before mount belongs to the new chat only.
    else if (!scanning && !state.removed && state.current === fresh && composer.hasAttribute("data-send")) compose();
    composer.removeAttribute("data-send");
    takeTabDraft();
    draw();
    if (bareJoin) {
      bareJoin = false;
      state.linkError = tr5(incompleteLink);
      badLink();
    } else if (openPrivacy) {
      openPrivacy = false;
      showPrivacy();
    }
    // A returning device already needs the sync module. Leave the QR
    // encoder and pairing UI on demand for that visit.
    if (!phone && !scanning && !syncing && state.canPair && !navigator.connection?.saveData) {
      setTimeout(() => {
        if (window.requestIdleCallback) window.requestIdleCallback(warmPair);
        else warmPair();
      }, 2000);
    }
  }

  function block(locked) {
    closeSite();
    stopActivity();
    clearRing();
    state.sign = null;
    state.signedIn = false;
    state.beforeSign = null;
    state.locked ||= locked;
    state.mode = "blocked";
    state.canPair = false;
    state.devices = null;
    state.activity.clear();
    cancelCopy();
    finishInvite(null);
    tabDraft = null;
    commaBack = null;
    commaMod?.clearCommaSession?.();
    clearMeetingState();
    hold();
    state.clearing = false;
    state.save = null;
    byId("dialog-close").disabled = false;
    closePanel();
    sidebarCollapsed = false;
    list.close();
    root.hidden = root.inert = true;
    for (const r of state.rooms.values()) r.words = null;
  }

  composer.oninput = input;
  composer.addEventListener("pointerdown", e => {
    if (!front && !root.classList.contains("reserve") && state.mode === "starting" &&
        (e.pointerType === "touch" || e.pointerType === "pen")) state.opened = state.touched = true;
  });
  // The keyboard would leave the window no room between the site and itself.
  // So the app takes the whole page as a finger goes into its editor.
  composer.addEventListener("click", e => {
    if ((!front && !root.classList.contains("reserve")) || e.pointerType === "mouse" || (!e.pointerType && !phone)) return;
    state.opened = state.touched = true;
    paint();
  });
  if (!sizesItself) new ResizeObserver(() => input()).observe(composer);
  composer.addEventListener("compositionstart", () => { state.composing = true; input(); });
  composer.addEventListener("compositionend", () => {
    state.composing = false;
    // Replacing the value during composition would commit the phonetic input.
    if (state.enter?.error && state.enter.lines.length) edit(recover(state.enter));
    if (state.enter?.selected) joined(state.rooms.get(state.from.channel_id));
    input(true);
  });
  composer.onkeydown = composer.onbeforeinput = e => {
    if (sendOnEnter(e, state.composing)) compose();
  };
  composer.onpaste = e => {
    const text = e.clipboardData?.getData("text/plain").trim();
    if (!text || !invitation(text)) return;
    e.preventDefault();
    preview(text);
  };
  submit.onpointerdown = e => e.preventDefault();
  for (const b of buttons) b.onpointerdown = e => {
    if (!mobile.matches && e.button === 0 && document.activeElement === composer) e.preventDefault();
  };
  submit.onclick = e => {
    const r = state.enter || state.current;
    if (samePress(e, r)) compose();
  };
  homeInvite.onclick = invite.onclick = e => {
    if (samePress(e, state.current) && waiting(state.current)) fromWindow(false);
  };
  homeAI.onclick = ai.onclick = e => { if (samePress(e, state.current)) openAiSheet(); };
  byId("history").onclick = backFromRoom;

  let rowClick;
  function releaseRows() {
    clearTimeout(rowClick);
    rowClick = null;
    schedule();
  }
  // Release even a click that trackClicks stops after the list scrolls.
  rows.addEventListener("click", () => { if (rowClick) releaseRows(); }, true);
  trackClicks(rows);
  rows.onpointerdown = ({ isPrimary, target, pointerId }) => {
    if (isPrimary) press.holdsRow = () => target.hasPointerCapture(pointerId);
  };
  rows.onpointercancel = releaseRows;
  rows.onpointerup = e => {
    if (!e.isPrimary) return;
    if (e.pointerType === "mouse") return releaseRows();
    // A paint can fall between touchend and the native click. Fall back
    // after a long press or drag that never sends a click.
    clearTimeout(rowClick);
    rowClick = setTimeout(releaseRows, 500);
  };

  function newChat() { meetingUI?.collapseStage?.(); state.touched = false; select(state.fresh); }
  byId("list-new").onclick = newChat;
  byId("app-me").onclick = quickProfile;
  byId("profile").onclick = () => profile();
  byId("more").onclick = () => menu();
  byId("list-close").onclick = () => {
    if (!mobile.matches) sidebarCollapsed = true;
    list.close();
    draw();
  };
  byId("dialog-close").onclick = dismiss;
  // Escape can target the body and fire a non-cancelable dialog cancel
  // before keyup. Only a fresh press after the digits appear can dismiss.
  window.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !dialog.open) return;
    const question = state.pair?.question;
    if (question && (e.repeat || !question.shown)) e.preventDefault();
  });
  window.addEventListener("keydown", e => {
    if (front && !dialog.open && !modalList() && !e.ctrlKey && !e.metaKey && !e.altKey &&
        document.activeElement === document.body &&
        (e.key?.length === 1 || e.key === "Process") &&
        !document.querySelector("#boot:not([hidden]), #tab-lock:not([hidden])")) {
      composer.focus({ preventScroll: true });
    }
  }, true);
  dialog.oncancel = e => {
    e.preventDefault();
    if (state.devicePage) state.devicePage.back();
    else if (byId("menu-back")) byId("menu-back").click();
    else dismiss();
  };
  list.oncancel = e => { e.preventDefault(); if (modalList()) select(state.current); };
  for (const node of [dialog, list]) {
    // Check the previous click before trackClicks records this one on bubble.
    node.addEventListener("click", e => {
      if (e.target !== node || (node === list && !modalList())) return;
      const rect = node.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        if ((node.classList.contains("confirm") || node.classList.contains("unlink")) && clicks.repeated(e)) {
          // A real pointer press moves focus off Cancel before click.
          return body.querySelector(".choices button:not(.danger)")?.focus();
        }
        if (node === dialog) dismiss();
        else select(state.current);
      }
    }, true);
  }
  mobile.onchange = draw;
  // If the first paint already has the site, storage has positively
  // reported no chat database. Mount its actions in the same turn.
  if (startOnSite && root.classList.contains("front")) empty();
  else draw();
  if (!joining && !state.composing && invitation(composer.value.trim())) {
    const text = composer.value.trim();
    composer.value = "";
    input(true);
    preview(text);
  }
  return { receive, empty, ready, beginPair, awaitingSignIn, opening, cancelCopy, handleCommaCallback, openCallHandoff, saveDraft, lock: () => block(true), fail: () => block(false) };
}
