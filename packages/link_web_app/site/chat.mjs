import { mountMessages, sending, showAgentName, speechBubble } from "./messages.mjs";
import { mountSite } from "./site.mjs";
import { siteWords } from "./site-words.mjs";
import { chatWords } from "./chat-words.mjs";
import { sendOnEnter, siteControls } from "./first.mjs";
import { nearTap, trackClicks } from "./confirmation.mjs";
import { agentName, canFold, ended, listText, named, peerName, placeMessage, putLink, putMessage, room, roomAIs, roomName, setStatus, updateUnsent, waiting, writable } from "./rooms.mjs";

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
    return (url.origin === "https://monoid.link" || url.origin === location.origin)
      && url.pathname === "/join" && !url.search && !url.username && !url.password && url.hash.length > 1;
  } catch { return false; }
}

export function mountChat({ root, composer, lang, send, loadPair, copy: writeClipboard, armClipboardPromise, cancelCopies,
  assets = {}, site, first, startOnSite = !!site, joining = false, safari = false, privateComposer = false }) {
  // The shipped editor only writes shared drafts. A private message from
  // another device keeps its own audience, including when retried.
  const canChooseAudience = typeof __LINK_LANG__ !== "string" && privateComposer;
  // The head script already has the words on the first screen. The
  // language module only carries what is still missing.
  const w = { ...first?.words, ...chatWords(lang, canChooseAudience) };
  const byId = id => root.querySelector("#" + id);
  const mobile = matchMedia("(max-width: 767px)");
  const phone = matchMedia("(pointer: coarse)").matches;
  const wide = matchMedia("(min-width: 1000px)");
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
  // A login request can move Invite under a held finger.
  const bar = trackClicks(byId("chat-bar"));
  // Another AI can take the departing one's place under a held finger.
  trackClicks(byId("chat-help"));
  const rows = byId("rooms");
  const pane = byId("messages"), title = byId("chat-title"), sample = byId("sample");
  const agents = byId("chat-agents");
  const setup = byId("setup");
  const invite = byId("invite"), ai = byId("copy-ai"), split = byId("split"), submit = byId("send");
  const badge = activityDot();
  byId("history").append(badge);
  for (const mark of document.querySelectorAll(".brand")) label(mark, "monoid.link");
  const messages = mountMessages({ root: pane, lang, send: pendingAction, copy, words: w, unfold });
  const state = {
    mode: "starting", rooms: new Map(), drafts: new Map(), fresh: room(), hasRooms: false, joining, preview: 0,
    seq: 0, name: "", readyRoom: "", up: "", doubts: new Set(), activity: new Set(), composing: false, receipt: false,
  };
  state.current = state.fresh;
  state.opened = composer.hasAttribute("data-touched");
  state.composing = composer.hasAttribute("data-composing");
  composer.removeAttribute("data-composing");
  const pairStart = byId("pair-start");
  pairStart.textContent = phone ? w.fromComputer : w.fromPhone;
  pairStart.onclick = startPair;
  const sign = button("", startSignIn);
  sign.id = "sign-in";
  const signed = element("p", w.signedIn, "account");
  const firstDevice = element("div", w.firstDevice);
  firstDevice.id = "first-device";
  for (const node of root.querySelectorAll("[data-word]")) node.textContent = w[node.dataset.word];
  byId("ai-hint").dataset.tip = w.bringHint;
  composer.setAttribute("aria-label", w.message);
  label(submit, w.send);
  label(byId("more"), w.more);
  label(byId("dialog-close"), w.close);
  label(byId("list-close"), w.close);
  title.querySelector("i").setAttribute("aria-hidden", "true");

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
    // Show the copy receipt in the same frame that takes down the hint.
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
    const id = state.joining || (list.open && mobile.matches) ? "" : state.current.id;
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

  // The device supplies a full list every time. Until the matching links
  // have arrived we cannot name the audience or offer this route.
  function recipient(r) {
    if (!r.asides?.length || ended(r)) return "";
    for (const id of r.asides) {
      const l = r.links.get(id);
      if (!l?.owner_is_me || l.state !== "Connected" || l.is_app_link || l.visible === false) return "";
    }
    if (r.asides.length !== 1) return w.myAI;
    const ai = roomAIs(r, w).members.get(r.asides[0]);
    return ai.same ? ai.short : r.links.get(ai.link_id).agent_label || w.myAI;
  }

  function storeDraft(r, value) {
    if (canChooseAudience && r.alone) r.privateDraft = value;
    else r.draft = value;
  }

  function restoreDraft(r) {
    edit(canChooseAudience && r.alone ? r.privateDraft : r.draft?.[0] ? r.draft : takeDraft(r.id));
    storeDraft(r, null);
  }

  // A phone can dispatch click to the button that moved under the finger.
  // Remember both the button and the audience visible at the start of the press.
  let shownTo, press, space;
  function pressed(button) {
    const room = state.enter || state.current;
    return { room, alone: room.alone, button, to: shownTo };
  }
  function unchanged(start, button, room, checkAudience) {
    return start?.button === button && room === start.room && room.alone === start.alone &&
      (!checkAudience || start.to === shownTo);
  }
  root.addEventListener("pointerdown", e => {
    if (e.isPrimary) press = pressed(e.target.closest("button"));
  }, true);
  root.addEventListener("pointercancel", () => { press = null; });
  // Space activates a focused button on release. Cancel that native click
  // if the action changed, without intercepting Enter or assistive clicks.
  const spaceAction = e => e.key === " " && e.target.matches("#send, #audience, .msg-actions button");
  root.addEventListener("keydown", e => {
    if (!e.repeat && spaceAction(e)) space = pressed(e.target);
  });
  root.addEventListener("keyup", e => {
    if (e.key !== " ") return;
    const r = state.enter || state.current;
    if (spaceAction(e) && !unchanged(space, e.target, r, e.target !== submit || r.alone)) e.preventDefault();
    space = null;
  });
  function samePress(e, room, checkAudience) {
    // A canceled pointerdown can produce a touch click with zero detail too.
    if (!e.pointerType && !e.detail) return true;
    const start = press;
    press = null;
    return unchanged(start, e.currentTarget, room, checkAudience);
  }
  function stillShown(r) {
    return shownTo && shownTo.ids === r.asides && shownTo.name === recipient(r);
  }
  if (canChooseAudience) {
    const audience = byId("audience");
    audience.onpointerdown = e => e.preventDefault();
    audience.onclick = e => {
      const r = state.current;
      if (!samePress(e, r, true)) return;
      if (state.enter || state.composing || !writable(r) || (!r.alone && !stillShown(r))) return;
      storeDraft(r, draft());
      r.alone = !r.alone;
      restoreDraft(r);
      draw();
      composer.focus({ preventScroll: true });
    };
  }

  function showAudience(r, name, shared) {
    // A click can fall between a new recipient list and the next paint.
    if (!name) shownTo = null;
    else if (shownTo?.ids !== r.asides || shownTo.name !== name) {
      const retry = r.asides.length === 1 ? named(w.resendTo, name) : named(w.resendToMany, String(r.asides.length));
      shownTo = { ids: r.asides, name, retry };
    }
    // Keep tracking the recipient for retries of existing private messages.
    if (canChooseAudience) {
      const audience = byId("audience");
      const caption = name ? (r.alone ? w.private : w.toAI) : w.unavailable;
      audience.hidden = !writable(r) || (!name && !r.alone);
      audience.setAttribute("aria-pressed", String(!!r.alone));
      setText(audience, audience.hidden ? "" : caption);
      if (r.alone) audience.setAttribute("aria-label", caption + ", " + w.share);
      else audience.removeAttribute("aria-label");
      if (r.alone) {
        composer.placeholder = w.privateMessage;
        composer.setAttribute("aria-label", caption);
        label(submit, w.send + ", " + caption);
        return;
      }
    }
    composer.placeholder = !state.enter && !r.id && (front || !r.unsent.length) ? (mobile.matches ? w.firstLine : w.draft)
      : waiting(r) ? w.message : shared ? w.sharedMessage : w.note;
    composer.setAttribute("aria-label", shared ? w.sharedMessage : w.message);
    label(submit, w.send);
  }

  // The editor is never re-mounted, not even when the new card gets its id.
  function select(next) {
    const r = state.current;
    if (r !== next) {
      stopActivity();
      storeDraft(r, draft());
      restoreDraft(next);
      state.current = next;
      cancelCopy();
      tell("");
    }
    list.close();
    draw();
    afterDraw(() => {
      if (!mobile.matches && writable(next) && !dialog.open && !list.open && state.current === next) composer.focus({ preventScroll: true });
    });
  }

  function input(changed = false) {
    const r = state.enter || state.current;
    submit.disabled = !composer.value.trim() || !writable(r) || (canChooseAudience && r.alone && !recipient(r)) ||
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
    if (!text || !writable(r) || state.enter?.error || state.composing || state.clearing || dialog.open || list.open || state.mode === "blocked") return;
    const alone = canChooseAudience && r.alone;
    if (alone && !stillShown(r)) return;
    if (!alone && invitation(text)) {
      composer.value = "";
      input(true);
      preview(text);
      return;
    }
    const item = { channel_id: r.id || "new-chat", req_id: request(), shown_body: text, at_ms: String(Date.now()),
      state: { t: "Sending", a: [], text: "" }, local: true, can_retry: false, can_discard: false };
    if (alone) Object.assign(item, { alone, to: shownTo.ids });
    if (state.enter) {
      item.state.text = w.sending;
      r.lines.push(composer.value);
    }
    if (front) state.opened = true;
    r.unsent.push(item);
    if (!alone && r.id && state.drafts.has(r.id)) edit(takeDraft(r.id));
    else composer.value = "";
    input(true);
    if (!state.enter && state.mode === "ready") {
      if (r.id) deliver(r, item);
      else start();
    }
    draw();
    afterDraw(() => {
      if (dialog.open || list.open || state.mode === "blocked") return;
      messages.latest();
      composer.focus({ preventScroll: true });
    });
  }

  function failed(item, why) {
    item.state = { t: "NotSent", text: why, a: [] };
    item.can_retry = item.can_discard = true;
  }

  // A private message is for the AIs that were on screen at the press.
  function post({ channel_id, req_id, shown_body, alone, to }) {
    return alone ? command("TellMyAi", channel_id, req_id, shown_body, to) : command("SendMessage", channel_id, req_id, shown_body);
  }

  function deliver(r, item) {
    item.channel_id = r.id;
    if (!writable(r) || (item.alone && !recipient(r)) || !post(item)) failed(item, w.blocked);
  }

  function pendingAction({ t, a: [id, key] }, e) {
    const r = state.current;
    if (state.enter || id !== (r.id || "new-chat") || state.mode === "blocked" || state.clearing) return;
    const item = r.unsent.find(m => m.req_id === key);
    if (!item || !(t === "DiscardPendingSend" && item.can_discard || t === "SendAgain" && item.can_retry)) return;
    const retryPrivate = t === "SendAgain" && item.alone;
    if (!samePress(e, r, retryPrivate) || (retryPrivate && !stillShown(r))) return;
    if (retryPrivate) item.to = shownTo.ids;
    if (!item.local) retryPrivate ? post(item) : command(t, r.id, key);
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
    r.firstAI = !state.hasRooms && state.clip?.ai;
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
    const { firstAI, firstVisit, given, linkError, words, aiError } = card;
    const r = Object.assign(get(id), { firstAI, given, linkError, words, aiError });
    if (state.clip?.room === card) {
      Object.assign(r, { firstVisit, madeBy: state.clip });
      state.clip.room = r;
    }
    // A held invitation is still for this same chat as it gets its id.
    if (press?.room === card && (press.button === invite || press.button === ai)) press.room = r;
    state.fresh = room();
    if (state.current !== card) r.draft = card.draft;
    else if (returnTo === card && !state.opened && !state.clip) {
      // They went back to the site while the first message was on its way.
      // Keep that chat and its draft together, without taking over the site.
      returnTo = r;
      storeDraft(r, draft());
      state.current = state.fresh;
      restoreDraft(state.fresh);
    } else state.current = r;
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
      invite.disabled = ai.disabled = false;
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

  // `then`: what is to happen once it is copied, and only then.
  function want(ai, then, source) {
    const r = state.current;
    if (!writable(r) || state.joining || state.mode === "blocked" || state.clearing || state.clip) return;
    if (state.receipt) tell("");
    if (state.directCopy) cancelCopy();
    const clip = state.clip = { room: r, ai, then, source };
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
    const allowed = state.mode === "ready" && !state.joining && !dialog.open && !list.open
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
      if (!ai || byId("ai-actions").hidden) tell(w.copyFailed);
    } else if (ai) {
      command("GaveOut", { t: kind, a: [id] });
      clip.words.at = Date.now();
      setTimeout(schedule, 3100);
      if (byId("ai-actions").hidden) tell(w.copiedWaiting);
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
    const clip = state.clip;
    const mine = clip?.room === r && clip.ai === ai;
    // A press that got nothing copied nothing: only its reason is told.
    const dead = !(mine && !clip.writing) && (ai ? r.words?.copied : r.given);
    if (mine) cancelCopy();
    const text = (dead ? w.copyDead : "") + (why || (ai ? w.tryAgain : ""));
    if (ai) {
      r.words = r.aiWait = null;
      r.aiError = text;
      if (r === state.current && byId("ai-actions").hidden) tell(text);
    } else {
      r.given = false;
      r.linkError = text;
      // It may still say that the link is copied and can be sent.
      if (r === state.current && state.receipt) tell("");
    }
    // The failed action may have come from How, a screen below the reason.
    if (mine) openFrom(clip);
  }

  const marks = [byId("brand"), byId("list-brand")];
  const actions = typeof __LINK_LANG__ === "string" ? first : siteControls(assets.app, siteWords(lang), w);
  const { download } = actions;
  download?.(byId("list-app"));
  for (const mark of marks) {
    const img = mark.firstElementChild;
    img.src = img.dataset.src;
  }

  // This is the same editor in both sizes. Remember the old room only for
  // an explicit trip to the site, never when recovering a chat at launch.
  const page = site && mountSite({ site, root, mobile, w, lang, actions, back: leaveSite,
    pair: () => startPair({ currentTarget: pairStart }), privacy: showPrivacy,
    profile: () => profile(), start: fromWindow });
  let front = false, returnTo = null;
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
  for (const mark of marks) mark.onclick = e => {
    if (!page || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (state.composing || state.joining || state.removed || state.mode !== "ready") return;
    visitSite();
  };
  function visitSite() {
    returnTo = state.current;
    state.fresh.firstVisit = !state.hasRooms;
    state.opened = false;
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
  function fromWindow(forAI, card) {
    if (state.clip || state.clearing || dialog.open || list.open) return;
    // Ask within the press. The card stays still until there is something
    // to show (a receipt, an error or the manual copy bar), even if the room arrives first.
    want(forAI, null, front ? card || root : null);
  }

  function openFrom(clip) {
    if (!clip.source || !front || state.opened || clip.room !== state.current) return;
    const card = clip.source === root ? null : clip.source;
    const follow = card?.contains(document.activeElement);
    state.opened = true;
    draw(card);
    // When How disappears, keep Tab on the same path as a press in the
    // window. Leave any new focus (e.g. a manual copy) where it is.
    if (follow) afterDraw(() => {
      if (!front && (document.activeElement === document.body || card.contains(document.activeElement))) {
        (clip.ai ? ai : invite).focus({ preventScroll: true });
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
  function draw(card) {
    if (growing) return;
    if (!page || front === !!atHome() || (!front && !returnTo) || state.mode !== "ready" ||
        state.composing) return paint();
    openedBy = click;
    click = null;
    if (!document.startViewTransition || still.matches || document.hidden) return paint();
    growing = true;
    // The editor can be a whole screen away when the press came from How.
    if (card?.tagName === "ARTICLE") card.classList.add("expand");
    const turn = document.startViewTransition(() => {
      card?.classList?.remove("expand");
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
      "#ime, #brand, #app-me, #history, #new-chat, #split, #more, #invite, #copy-ai, " +
      "#mark, #site-chats, #site-app, #site-profile, #site-bar nav a, #site-bar [data-to], #use-tabs button");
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
      // Going to the site and back is still the same action if the
      // chat gets its id or a private recipient changes under the finger.
      const inChat = target === invite || target === ai || target === split || target === byId("more");
      if (!target || target.disabled || press !== start || !target.contains(up.target) || !target.contains(at(up)) ||
          (inChat && !unchanged(start, target, state.enter || state.current, false))) {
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

  function showStart(r, mine) {
    const alone = waiting(r);
    byId("chat-foot").classList.toggle("solo", alone);
    const start = alone && !r.folded && !r.question && !r.unsent.length && !r.visibleCount && (!state.enter || !!state.from.task);
    front = !!atHome();
    if (!front) returnTo = null;
    root.classList.toggle("front", front);
    if (front || state.mode !== "starting" || state.opened || state.joining || state.enter) root.classList.remove("reserve");
    sample.hidden = !front && !start;
    pane.hidden = start || front;
    byId("example").hidden = byId("example-mark").hidden = !front;
    if (front) setup.hidden = true;
    if (!start) return;
    if (state.enter) {
      setup.hidden = true;
      return;
    }
    if (state.removed && r === state.fresh) {
      setup.hidden = true;
      if (!list.open && state.removed.parentNode !== sample) sample.append(state.removed);
      return;
    }
    const agent = mine.find(l => r.aiNow.get(l.link_id) !== "Away");
    setup.hidden = front || state.mode === "starting";
    if (setup.hidden) return;
    const [heading, retry] = setup.children;
    retry.hidden = !early(r);
    setText(heading, early(r) ? w.linkWaits : r.words?.copied && !agent ? w.pasteShort : r.given ? w.waitPeer : agent ? w.inviteNext : r.id && !beingMade(r) ? w.connect : w.headline);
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

  function showAgents(r, mine, theirs) {
    // Match the app: one name per side. Take its activity from the same
    // link, the last connected AI on that side. The menu shows all of them.
    function side(node, link) {
      node.hidden = !link;
      let line = node.firstElementChild;
      if (!link) {
        line?.remove();
        return;
      }
      if (!line) {
        line = element("span", "", "agent");
        line.append(element("bdi"), element("span", w.recentlyActive, "agent-status"));
        if (state.arrival === link.link_id) line.classList.add("arriving");
        node.append(line);
      }
      const now = disconnected() ? null : r.aiNow.get(link.link_id);
      showAgentName(line.firstElementChild, agentName(link, w), link);
      line.lastElementChild.hidden = now !== "Listens" && now !== "Works";
    }
    agents.hidden = !mine.length && !theirs.length;
    side(agents.firstElementChild, theirs.at(-1));
    side(agents.lastElementChild, mine.at(-1));
  }

  function paint() {
    if (state.mode === "blocked") return;
    const r = state.enter || state.current;
    const { members, mine, theirs, coming } = roomAIs(r, w);
    const hasAgents = !!(mine.length || theirs.length);
    if (state.arrival && (ended(r) || !members.has(state.arrival) || r.links.get(state.arrival).state !== "Connected" ||
        r.aiNow.get(state.arrival) === "Away" || disconnected())) tell("");
    const peer = state.enter ? state.from.name || w.peer : peerName(r, w);
    const dual = r.agents > 0 && !waiting(r) && (r.humans > 0 || (wide.matches && !ended(r) && r.unsent.some(sending)));
    const canSplit = dual && wide.matches;
    const on = online(r);
    const open = writable(r);
    showStart(r, mine);
    const history = state.enter ? r.history : state.mode === "ready" && (state.hasRooms || state.opened) && !front;
    pairStart.hidden = front || !!state.enter || state.hasRooms || sample.hidden;
    pairStart.disabled = !state.canPair || state.mode !== "ready" || state.joining || !!state.pair || !!state.ring;
    page?.show(front, showChats(), profileInBar(), !pairStart.disabled);
    signEntry();
    const showBrand = !front && !state.enter && state.mode === "ready";
    byId("brand").hidden = !showBrand || (mobile.matches && !!history);
    byId("app-me").hidden = !showBrand || !!history;
    byId("list-brand").hidden = false;
    byId("history").hidden = !history;
    label(byId("history"), mobile.matches ? w.back : w.history);
    badge.hidden = !state.activity.size;
    byId("new-chat").hidden = !history || r === state.fresh || !!state.enter;
    // A silent first invitation to my AI still has no conversation to manage.
    const firstAI = r.firstAI && !r.given && !sample.hidden && state.rooms.size === 1 &&
      (r.words || state.clip?.ai) && !mine.some(l => r.aiNow.get(l.link_id) !== "Away");
    byId("more").hidden = !history || !!firstAI || !hasOptions(r);
    if (firstAI) byId("new-chat").hidden = true;
    split.hidden = mobile.matches || !dual;
    if (canSplit) split.setAttribute("aria-pressed", String(r.sides));
    else split.removeAttribute("aria-pressed");
    setText(split, canSplit ? (r.sides ? w.hideSides : w.showSides) : w.showBoth);
    const canBrowse = mobile.matches ? r.humans > 0 : dual && !wide.matches;
    if (!canBrowse) state.people?.close();
    if (front) showAgents(page.room, page.room.mine, page.room.theirs);
    else showAgents(r, mine, theirs);
    state.updateOptions?.();
    // With the sides open, show presence beside the remarks only while
    // the AIs take the middle. Their old messages can outlast their links.
    title.hidden = !state.enter && (!r.id || waiting(r) || (canSplit && r.sides && hasAgents));
    setText(title.firstElementChild, peer);
    title.querySelector("i").hidden = !on;
    if (on) title.setAttribute("aria-description", w.online);
    else title.removeAttribute("aria-description");
    showActions(r, open && !state.enter, mine, coming);
    byId("compose").hidden = !open;
    const name = recipient(r);
    // My AI can join before it offers private replies. Keep the public
    // editor unchanged while the private option becomes available.
    const shared = mine.length && !waiting(r);
    showAudience(r, name, shared);
    if (front) byId("chat-help").hidden = true;
    else if (!state.enter) showHelp(r, mine, hasAgents || coming);
    input();
    if (pane.hidden) messages.hide();
    else messages.show({ id: state.enter ? "joining" : r.id || "new-chat", messages: r.messages, revision: r.revision, unsent: r.unsent,
      me: w.me, peer, online: on && title.hidden, ended: ended(r), split: canSplit && r.sides, folded: r.folded,
      inviting: open && !state.enter && waiting(r) && !hasAgents && !coming,
      hasAgents, privateRetry: shownTo?.retry, status: r.folded ? r.status : r.question,
      working: signals.size && !disconnected() ? [...theirs, ...mine].filter(l => signals.has(l.link_id))
        .map(link => ({ link, author: link.label + link.suffix })) : [] });
    if (list.open) fillList();
    if (state.mode === "ready") {
      historyLevel();
      reportChat();
    }
  }

  function showActions(r, open, mine, coming) {
    const actions = byId("ai-actions");
    const inline = !mobile.matches && !waiting(r);
    const home = root.classList.contains("front");
    const receipt = (home || !mobile.matches) && waiting(r) && state.receipt;
    // Nobody is to be told to send a link that opens nothing yet.
    const copied = early(r) ? w.copiedLink : w.sent;
    if (state.receipt) {
      setText(byId("chat-note"), copied);
      byId("chat-note").hidden = !waiting(r) || home || !mobile.matches;
    }
    invite.hidden = !waiting(r) || !open;
    // A room can arrive between pointerdown and click. Keep the same text
    // and the same rightmost button until we actually finish copying.
    setText(invite.querySelector("span"), home || mobile.matches ? w.inviteShort : w.inviteFirst);
    const again = mobile.matches ? w.linkAgain : receipt && mine.length ? copied : w.linkOut;
    // Reserve room for the third caption too, regardless of which is widest.
    const reserve = mobile.matches ? w.copyAgain : again === w.linkOut ? w.sent : w.linkOut;
    if (invite.dataset.caption !== reserve) invite.dataset.caption = reserve;
    setText(invite.lastElementChild, again);
    invite.classList.toggle("given", !!r.given);
    // Let the visible caption name each button.
    if (r.given && again === w.linkOut) invite.removeAttribute("aria-description");
    else invite.setAttribute("aria-description", w.invite);
    const clip = state.clip?.room === r && state.clip.hint != null && state.clip;
    invite.disabled = ai.disabled = !!clip;
    // Do not put an invitation and copy instructions between a private
    // draft and its audience when the last AI leaves.
    actions.hidden = !open || !!mine.length || (canChooseAudience && !!r.alone);
    actions.classList.toggle("invited", !home && !!receipt);
    ai.hidden = !!coming;
    const repeat = mobile.matches ? w.aiAgain : w.copyAgain;
    const copying = clip && clip.ai;
    // An AI can use manually copied words even if the clipboard refused.
    // A late retry for an older invitation must not hide this copy's result.
    const id = coming || r.words?.id;
    const wait = (!id || id === r.aiWait?.id) && r.aiWait?.text;
    const error = r.aiError || (!wait && r.words?.copied === false && w.copyFailed);
    const late = r.words?.copied && !r.links.has(id) && Date.now() - r.words.at >= 3000;
    const action = copying ? w.ai : r.words?.copied ? repeat : error ? w.tryAgain : w.ai;
    const short = inline || mobile.matches;
    // Entering the empty editor on a phone still offers the same first action.
    const first = home || (r === state.fresh && r.firstVisit && !state.hasRooms && !state.enter &&
      !r.unsent.length && !r.given && !r.words?.copied);
    const prompt = first || receipt ? w.bring : short ? w.ai : w.copyAI;
    if (home || mobile.matches) {
      ai.dataset.caption = first ? w.bring : w.ai;
      ai.dataset.again = repeat;
    } else delete ai.dataset.caption;
    setText(ai.lastElementChild, action === w.ai ? prompt : action);
    if (action === repeat || action === w.tryAgain || ((home || receipt || mobile.matches) && action === w.ai)) {
      ai.setAttribute("aria-description", w.copyAI);
    } else ai.removeAttribute("aria-description");
    const hint = r.words?.before ? w.pending : late ? w.copiedLate : r.words?.copied ? w.copiedWaiting : first ? w.bringHint : short ? w.pasteShort : w.paste;
    const status = coming ? wait || w.pending : copying ? clip.hint : error || wait || hint;
    const help = byId("ai-hint");
    help.classList.toggle("tip", !receipt && status === w.bringHint);
    setText(help.firstElementChild, receipt ? early(r) ? copied : w.linkCopied : status);
  }

  function showHelp(r, mine, hasAgents) {
    const area = byId("chat-help");
    const reconnecting = r.id && !beingMade(r) && disconnected();
    const away = mine.length && !reconnecting && mine.every(l => r.aiNow.get(l.link_id) === "Away") && mine[0];
    const warning = r.doubt?.peer || state.doubts.has(r.channel?.peer_user_id)
      ? named(w.peerWarning, peerName(r, w)) : r.doubt?.order ? w.orderWarning : "";
    // The invitation is made before the first send. Dropping a failed send does not change its preview.
    const preview = waiting(r) ? r.task : "";
    // On a phone the copy confirmation takes the place of the hint.
    const guide = !(canChooseAudience && r.alone) && !hasAgents && waiting(r) &&
      !(state.receipt && mobile.matches) && (r.unsent.length || r.visibleCount)
      ? r.words?.copied ? w.pasteShort : r.words || preview ? "" : w.later : "";
    // In an empty chat its title says so, and it says more than that there is no network.
    const link = waiting(r) && r.linkError || (early(r) ? sample.hidden && w.linkWaits + "\n" + w.linkRetry : reconnecting && w.reconnecting);
    const text = ended(r) ? r.channel.over.text || w.ended : r.undone?.text || (r.out && w.outOfReach) || warning
      || link || (away && w.away) || guide;
    const call = away && canRecall(r, r.links.get(away.link_id)) ? away : null;
    area.hidden = !text && !ended(r) && !r.undone && !call && !preview;
    const key = [r.id, text, ended(r), !!r.undone, call?.link_id, call?.short, call?.same, preview];
    if (key.some((value, i) => value !== state.help?.[i])) {
      state.help = key;
      area.replaceChildren(text && lines(text));
      if (ended(r)) area.append(button(w.newChat, newChat));
      else if (r.undone) area.append(button(w.retry, () => command("GoOn", r.id)));
      else if (call) {
        const action = button("", () => recall(r, call.link_id));
        showAIAction(action, call, true);
        area.append(action);
      }
      if (preview) {
        const details = element("details");
        const task = element("p", preview);
        task.dir = "auto";
        details.append(element("summary", w.preview), task);
        area.append(details);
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
    return Number(inRoom) + Number(!!state.enter || dialog.open || !!state.people?.open);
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
      if (state.people?.open) state.people.close();
      else if (dialog.open && layer === 1 && byId("menu-back")) byId("menu-back").click();
      else if (dialog.open || state.enter) closePanel(true);
      if (layer === 0 && !byId("history").hidden) backFromRoom();
      else if (layer === 1 && list.open) list.close();
    }
    draw();
  });

  function unfold(id) {
    if (state.current.id !== id) return;
    state.current.folded = false;
    draw();
  }

  function showPeople() {
    messages.people();
    const sheet = pane.querySelector("dialog[open]");
    if (!sheet) return;
    cancelCopy();
    state.people = sheet;
    sheet.addEventListener("close", () => {
      if (sheet === state.people && !sheet.open) {
        state.people = null;
        historyLevel();
      }
    }, { once: true });
    historyLevel();
  }

  function showList() {
    if (state.enter) dismiss();
    cancelCopy();
    fillList();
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
    const when = r => Number(r.unsent.findLast(m => !m.alone)?.at_ms || r.lastVisible?.sent_at_ms || 0) || Infinity;
    all.sort((a, b) => Number(ended(a)) - Number(ended(b)) || when(b) - when(a));
    for (const [i, r] of all.entries()) {
      if (!r.row) {
        r.row = button("", () => select(r));
        const dot = element("i", "", "online");
        dot.setAttribute("aria-label", w.online);
        const preview = element("small");
        preview.append(element("strong"), "");
        r.row.append(element("span"), dot, activityDot(), preview);
      }
      const name = roomName(r, w);
      const last = r.unsent.findLast(m => !m.alone)?.shown_body || listText(r.lastVisible);
      const link = early(r) ? w.linkWaits : "";
      const hint = ended(r) ? r.channel.over.text || w.ended : link || (last !== name ? last : "");
      r.row.toggleAttribute("aria-current", state.current === r);
      r.row.setAttribute("aria-label", name);
      setText(r.row.firstElementChild, name);
      r.row.children[1].hidden = !online(r);
      r.row.children[2].hidden = !state.activity.has(r.id);
      const pending = r.question;
      const description = pending ? w.waitsForYou : link;
      if (description) r.row.setAttribute("aria-description", description);
      else r.row.removeAttribute("aria-description");
      const caption = hint || (waiting(r) ? w.waitPeer : r.task || peerName(r, w));
      const preview = caption === name ? "" : caption;
      const line = r.row.lastElementChild;
      setText(line.firstChild, pending ? w.waitsForYou : "");
      setText(line.lastChild, pending && preview ? " " + preview : preview);
      const at = rows.children[state.removed ? i + 1 : i];
      if (at !== r.row) rows.insertBefore(r.row, at || null);
    }
  }

  function panel(title, ...children) {
    state.devicePage = null;
    cancelCopy();
    state.people?.close();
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
  }

  function closePanel(cancel = false) {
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
        if (state.enter.fromList && state.mode === "ready") list.showModal();
      }
      state.enter.offer.remove();
      pane.classList.remove("joining");
      state.help = null;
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
      heading.removeAttribute("tabindex");
    }
    if (selection && document.activeElement === composer) composer.setSelectionRange(...selection);
    byId("menu-back")?.remove();
    body.replaceChildren();
    if (stop && installed) command("PairStop");
    if (cancel && pair?.t === "Rung") incoming(pair);
    // Joining can end without closing a dialog: the editor held the reply.
    state.ring?.place?.();
  }

  function dismiss() {
    if (state.clearing || state.pair?.t === "Moving") return;
    closePanel(true);
    draw();
  }

  function startPair(e) {
    if (!state.canPair || state.mode !== "ready" || state.pair || state.ring || state.clearing || state.joining) return;
    if (phone) {
      if (startAnew()) pairPanel({ t: "Phone", fromComputer: e.currentTarget === pairStart });
    } else beginPair({ t: "PairShow", a: [] }, true);
  }

  function showChats() {
    return !!returnTo && (state.hasRooms || !!returnTo.id || !!returnTo.unsent.length || !!returnTo.making);
  }

  function localProfile() {
    return !!state.name || state.devices?.length > 1;
  }

  // A failed attempt can leave the previous account intact. Keep Me
  // accessible alongside Retry. Get my chats has its own place instead.
  function profileInBar() {
    const [step, , flag] = state.sign || [];
    return step === "In" ? !flag : state.signedIn || localProfile();
  }

  function signEntry() {
    const [step, , flag] = state.sign || [];
    if (!step && !sign.isConnected && !firstDevice.isConnected) return;
    const show = step && state.mode === "ready" && !state.removed && !state.joining && !state.enter;
    const home = show && !state.hasRooms && !showChats() && !state.ring && state.pair?.t !== "Rung";
    const busy = step === "Going" || step === "Back" || step === "Rings";
    const missing = step === "In" && flag;
    const retry = step === "Failed" || (step === "Going" && state.beforeSign?.[0] === "Failed");
    if (home && step === "In" && !missing && !state.pairDone && !(state.devices?.length > 1)) {
      const link = front ? page.retrieve : pairStart;
      if (firstDevice.previousElementSibling !== link) link.after(firstDevice);
    } else firstDevice.remove();
    const me = show && (state.hasRooms || state.signedIn || localProfile()) && body.querySelector("input");
    sign.disabled = busy || !!state.pair || !!state.ring || state.clearing;
    if (me && state.signedIn) {
      setText(signed, missing ? w.signedIn + "\n" + w.missingChats : w.signedIn);
      if (!body.contains(signed)) body.insertBefore(signed, body.querySelector("#sign-in, #open-devices, .danger"));
    } else signed.remove();
    const plainLogin = step === "Out" && !(front && localProfile());
    if (home && !me && (plainLogin || retry || busy || missing)) {
      const place = front ? page.sign : invite.parentNode;
      if (sign.parentNode !== place) front ? place.append(sign) : invite.before(sign);
      setText(sign, retry ? w.tryAgain : busy ? "…" : missing ? w.bringChats : w.login);
      sign.classList.toggle("bring", missing || (retry && lang !== "ja"));
      label(sign, busy ? w.signingIn : retry ? w.tryAgain : missing ? w.bringChats : w.signIn);
    } else if (me && (step !== "In" || missing)) {
      if (sign.parentNode !== body) body.insertBefore(sign, body.querySelector("#open-devices, .danger"));
      setText(sign, busy ? w.signingIn : retry ? w.tryAgain : missing ? w.bringChats : w.signIn);
      sign.removeAttribute("aria-label");
      sign.removeAttribute("title");
    } else sign.remove();
  }

  function unsent() {
    const dirty = r => r.draft?.[0] || (canChooseAudience && r.privateDraft?.[0]) || r.unsent.some(m => !m.placed);
    return occupied() || state.drafts.size || dirty(state.fresh) || [...state.rooms.values()].some(dirty);
  }

  function startSignIn(click) {
    if (!state.sign || state.ring || state.mode !== "ready" || state.clearing || state.joining ||
        (click && (!sign.isConnected || state.pair)) || ["Going", "Back", "Rings"].includes(state.sign[0])) return false;
    // This click will navigate away. Keep unfinished work in its editor.
    const field = body.querySelector("input");
    if (unsent() || (field && field.value !== state.name)) {
      if (dialog.open) {
        if (!byId("sign-draft")) {
          const warning = element("p", w.signDraft);
          warning.id = "sign-draft";
          body.insertBefore(warning, field ? sign : body.querySelector("button"));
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
    if (!loadPair && !login) return command(cmd.t, ...cmd.a);
    // The scan stays in this call, never in the dialog or the browser's
    // history. A closed or replaced dialog must not enter pairing later.
    const now = state.pair = { t: "Loading", login };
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
        choices.append(answer(w.refresh, refresh, "danger", cancel), cancel);
        body.append(choices);
        clicks.shown();
        cancel.focus();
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
      ? null : list.open ? list : conversation;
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
        send: (t, ...a) => current() && !list.open && command(t, ...a),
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
    // Revoke the old answers and pixels at once. The modal blocks interaction
    // even for a short transfer that needs no visible progress message.
    // Escape can dispatch a non-cancelable close request without user activation.
    if (moving) dialog.setAttribute("closedby", "none");
    else dialog.removeAttribute("closedby");
    byId("dialog-close").disabled = moving;
    if (now.t === "Phone") {
      panel(now.fromComputer ? w.pairToPhone : w.pairToComputer, element("p", w.phoneHow));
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
    choices.append(answer(yes, () => { if (current()) action(); }, "danger", cancel), cancel);
    panel(title, element("strong", who), element("p", warning), choices);
    if (name) dialog.className = "confirm";
    state.updateOptions = current;
    cancel.focus();
  }

  // Reuse the header's Invar chevron and the icon next to the AI invitation.
  function menuIcon(d) {
    const svg = byId("history").querySelector("svg + svg").cloneNode(true);
    if (d) svg.firstElementChild.setAttribute("d", d);
    return svg;
  }

  function hasOptions(r) {
    if (!r.channel) return false;
    if (r.channel.may_remove || r.channel.may_leave || (mobile.matches && r.humans) || r.folded || r.status) return true;
    return !!roomAIs(r, w).members.size || canFold(r);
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
      icon.append(ai.querySelector(".bot").cloneNode(true), dot);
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
    const people = buttons.length;
    if (mobile.matches && r.humans) {
      const show = byId("people-action").content.querySelector("button").cloneNode(true);
      show.append(w.showBoth, menuIcon());
      show.onclick = () => {
        // Replace the menu in the same history entry so Back returns to the chat.
        closePanel();
        showPeople();
      };
      buttons.push(show);
    }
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
    if (people && buttons.length > people) buttons[people].classList.add("separate");
    if (r.channel?.may_remove || r.channel?.may_leave) {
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
    if (!buttons.length) return dismiss();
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
    if (link.owner_is_me && link.state === "Connected") actions.push(button(w.change, () => ask(true)));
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
      profile(true);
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
          body, lang, words: w, rows: state.devices, back, clicks,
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

  function deviceEntry() {
    const entry = byId("open-devices");
    if (state.devices?.length > 1) {
      if (entry || !body.querySelector("input")) return;
      const manage = button(w.devices, openDevices);
      manage.id = "open-devices";
      body.insertBefore(manage, body.querySelector(".danger"));
    } else entry?.remove();
  }

  function showPrivacy() {
    panel(w.privacy, ...[safari ? w.safari : w.local, w.guestKeep, w.metadata, w.server].map(text => element("p", text)));
    const account = element("p", w.afkPrivacy);
    state.updateOptions = () => { if (state.sign && !account.isConnected) body.append(account); };
    state.updateOptions();
  }

  function profile(restoring = false) {
    const field = element("input");
    field.autocomplete = "off";
    field.value = state.name;
    field.placeholder = w.optional;
    field.setAttribute("aria-label", w.name);
    const save = button(w.save, () => {
      if (save.disabled) return;
      save.disabled = true;
      state.save = save;
      if (!command("SetDisplayName", userText(field.value))) save.disabled = false;
    }, "primary");
    field.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) save.click(); };
    const privacy = button(w.privacy, showPrivacy);
    panel(w.name, field, element("p", w.visible, "hint"), save, privacy);
    const pair = button(phone ? w.pairToComputer : w.pairToPhone, startPair);
    if (download) privacy.after(download(Object.assign(element("a", w.getApp), { id: "get-app" })));
    const erase = button(w.clearDevice, confirmClear, "danger");
    // Keep the same input, focus and selection through account and device changes.
    state.updateOptions = () => {
      if (state.canPair && !pair.isConnected) privacy.after(pair);
      pair.disabled = !!state.ring;
      if (state.rooms.size || state.name || state.signedIn) {
        if (!erase.isConnected) body.append(erase);
      } else erase.remove();
    };
    state.updateOptions();
    signEntry();
    deviceEntry();
    if (!phone && !restoring) {
      field.focus();
      field.select();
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
    confirm(w.confirmClear, "", clearDetail, w.clear, () => clear(false, !!state.elsewhere));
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

  function cleared(removed = false, by = "") {
    stopActivity();
    clearRing();
    state.pairDone = false;
    state.beforeSign = null;
    state.clearing = state.elsewhere = state.composing = false;
    state.save = null;
    byId("dialog-close").disabled = false;
    closePanel();
    list.close();
    messages.clear();
    press = space = shownTo = null;
    state.rooms.clear();
    state.drafts.clear();
    state.devices = null;
    state.hasRooms = false;
    state.opened = false;
    returnTo = null;
    state.current = state.fresh = room();
    state.fresh.firstVisit = !removed && !!page;
    // Drawing the empty page tells the core that the chat it was told of
    // is not open any more. It may still be there, in the list.
    state.name = state.readyRoom = "";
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
      state.enter = { ...room(), before: draft(), history: !byId("history").hidden, fromList: list.open, offer, lines: [] };
      dialog.close();
      list.close();
      tell("");
      edit(takeDraft(from.channel_id));
      sample.append(offer);
      pane.classList.add("joining");
      join();
    }, "primary");
    enter.setAttribute("aria-describedby", note.id);
    enter.append(submit.firstElementChild.cloneNode(true), w.joinAction);
    panel(name ? named(w.invitedBy, name) : w.invited, offer, enter);
    dialog.className = "join";
    if (state.guest) offer.setAttribute("aria-description", w.guest);
    enter.focus({ preventScroll: true });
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
    const area = byId("chat-help");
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
    // Finish the invitation’s public text before swapping in a private draft.
    if (canChooseAudience && target.alone && state.composing) return;
    if (!writable(target)) return joinFailed(target.channel.over?.text || w.bad, true);
    const r = state.enter;
    storeDraft(state.current, r.before);
    r.before = null;
    state.current = target;
    if (canChooseAudience && target.alone) {
      if (composer.value) state.drafts.set(target.id, draft());
      restoreDraft(target);
    } else {
      if (target.draft?.[0]) {
        if (composer.value || state.composing) state.drafts.set(target.id, target.draft);
        else edit(target.draft);
      }
      target.draft = null;
    }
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
        !list.open && !dialog.open && (state.receipt || !byId("chat-note").textContent)) {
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
              list.close();
              if (y) tell(z ? w.alsoOnPhone : w.alsoOnComputer);
            }
          }
        } else if (state.mode === "ready" && !state.clearing && !state.joining) {
          pairPanel({ t: x, a: a.slice(1) });
        }
        break;
      }
      case "HydrateProfile": state.name = y; break;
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
        const wasOver = ended(r);
        r.channel = x;
        if (wasOver !== ended(r) && r.report?.waiting.length) setStatus(r, r.report);
        if (kept) {
          state.removed.querySelector("p").append("\n", w.keptHere);
          if (state.mode === "ready" && !dialog.open && !occupied()) showList();
        }
        if (ended(r) || !writable(r)) forgetAI(r);
        if (state.enter?.selected && x.channel_id === state.from.channel_id) joined(r);
        break;
      }
      case "RoomTask": get(x).task = y; break;
      case "StatusSaid":
        if (state.rooms.has(x)) setStatus(state.rooms.get(x), y);
        break;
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
            !returnTo && !state.joining && !list.open && !dialog.open && !occupied()) select(get(x));
        break;
      case "SelectChannel":
        if (!x || !state.joining || state.from || state.preview || state.linkError || state.mode === "blocked") return;
        if (state.mode !== "ready") state.into = x;
        else selected(x);
        break;
      case "TakesAsides": {
        const r = get(x);
        // Replaying the same set must not interrupt a deliberate send.
        if (r.asides?.length !== y.length || y.some(id => !r.asides.includes(id))) r.asides = y;
        break;
      }
      case "ChatHere": presence(get(x), y, z); break;
      // Pion decides which rooms have activity, including after a replay.
      case "DesktopActivity":
        if (!x) state.activity.clear();
        else if (y) state.activity.add(x);
        else state.activity.delete(x);
        break;
      case "AccountSwitched": state.activity.clear(); state.drafts.clear(); break;
      case "ChatPeople": get(x).channel.people = y; break;
      case "ChatOver": {
        const r = get(x);
        const wasOver = ended(r);
        r.channel.over = y;
        if (wasOver !== ended(r) && r.report?.waiting.length) setStatus(r, r.report);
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

  function ready(scanning = false) {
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
      else if (!retry && state.rooms.has(state.readyRoom)) select(get(state.readyRoom));
      else if (!retry && hasRooms && (mobile.matches || state.removed)) showList();
    } else if (state.clip) ask();
    else if (fresh.unsent.length) start();
    // Enter pressed before mount belongs to the new chat only.
    else if (!scanning && !state.removed && state.current === fresh && composer.hasAttribute("data-send")) compose();
    composer.removeAttribute("data-send");
    draw();
    if (!phone && !scanning && state.canPair && !navigator.connection?.saveData) {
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
    hold();
    state.clearing = false;
    state.save = null;
    byId("dialog-close").disabled = false;
    state.people?.close();
    closePanel();
    list.close();
    root.hidden = root.inert = true;
    for (const r of state.rooms.values()) r.words = null;
  }

  composer.oninput = input;
  composer.addEventListener("pointerdown", e => {
    if (!front && !root.classList.contains("reserve") && state.mode === "starting" &&
        (e.pointerType === "touch" || e.pointerType === "pen")) state.opened = true;
  });
  // The keyboard would leave the window no room between the site and itself.
  // So the app takes the whole page as a finger goes into its editor.
  composer.addEventListener("click", e => {
    if ((!front && !root.classList.contains("reserve")) || e.pointerType === "mouse" || (!e.pointerType && !phone)) return;
    state.opened = true;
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
    if (canChooseAudience && (state.enter || state.current).alone) return;
    const text = e.clipboardData?.getData("text/plain").trim();
    if (!text || !invitation(text)) return;
    e.preventDefault();
    preview(text);
  };
  submit.onpointerdown = e => e.preventDefault();
  invite.onpointerdown = ai.onpointerdown = e => {
    if (!mobile.matches && e.button === 0 && document.activeElement === composer) e.preventDefault();
  };
  submit.onclick = e => {
    const r = state.enter || state.current;
    if (samePress(e, r, r.alone)) compose();
  };
  invite.onclick = () => fromWindow(false);
  ai.onclick = () => fromWindow(true);
  split.onclick = () => {
    if (!wide.matches) return showPeople();
    state.current.sides = !state.current.sides;
    draw();
  };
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

  function newChat() { select(state.fresh); }
  byId("new-chat").onclick = byId("list-new").onclick = newChat;
  byId("app-me").onclick = byId("profile").onclick = () => profile();
  byId("more").onclick = () => menu();
  byId("list-close").onclick = () => { list.close(); draw(); };
  byId("dialog-close").onclick = dismiss;
  // Escape can target the body and fire a non-cancelable dialog cancel
  // before keyup. Only a fresh press after the digits appear can dismiss.
  window.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !dialog.open) return;
    const question = state.pair?.question;
    if (question && (e.repeat || !question.shown)) e.preventDefault();
  });
  dialog.oncancel = e => {
    e.preventDefault();
    if (state.devicePage) state.devicePage.back();
    else if (byId("menu-back")) byId("menu-back").click();
    else dismiss();
  };
  list.oncancel = e => { e.preventDefault(); select(state.current); };
  for (const node of [dialog, list]) {
    // Check the previous click before trackClicks records this one on bubble.
    node.addEventListener("click", e => {
      if (e.target !== node) return;
      const rect = node.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        if ((node.className === "confirm" || node.className === "unlink") && clicks.repeated(e)) {
          // A real pointer press moves focus off Cancel before click.
          return body.querySelector(".choices").lastElementChild.focus();
        }
        if (node === dialog) dismiss();
        else select(state.current);
      }
    }, true);
  }
  mobile.onchange = wide.onchange = draw;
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
  return { receive, empty, ready, beginPair, awaitingSignIn, opening, cancelCopy, lock: () => block(true), fail: () => block(false) };
}
