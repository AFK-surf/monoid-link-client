import { saveAvatar } from "./avatar.mjs";
import { installUiRuntime } from "./ui-runtime.mjs";
import { clearLayoutHint } from "./layout.mjs";
import { clipboard } from "./clipboard.mjs";
import { trackClicks } from "./confirmation.mjs";
import { deviceName } from "./device.mjs";
import { mountChat } from "./chat.mjs";
import { openSession } from "./session.mjs";
import { timers } from "./timers.mjs";
import { makeTransport } from "./transport.mjs";

installUiRuntime();

// Validated `#call=` / `#call-room=` parser matching `meeting.mjs` (zero static import).
function parseCallHash(raw) {
  const s = String(raw || "").replace(/^#/, "");
  if (!s) return null;
  if (s.startsWith("call=")) {
    const token = s.slice(5);
    return !token || token.length > 512 || /[\s#?&]/.test(token) ? null : { kind: "token", value: token };
  }
  if (s.startsWith("call-room=")) {
    const roomId = s.slice(10);
    return !roomId || roomId.length > 128 || /[\s/#?&\\]/.test(roomId) || roomId.includes("..") ? null : { kind: "room", value: roomId };
  }
  return null;
}

export function mount(locale, consumeLink, pendingHash, request, assets, pairRequest, download, phone, safari, back = null, first) {
  const { lang: shellLang, shell } = locale;
  const copies = clipboard(shell.clipboard);
  const get = id => document.getElementById(id);
  const app = get("app");
  const boot = get("boot");
  const clicks = (typeof __LINK_WEB__ === "undefined" ? trackClicks : first.trackClicks)(boot);
  const retry = get("boot-r");
  const clear = get("boot-clear");
  const cancel = get("boot-clear-cancel");
  const confirm = get("boot-clear-confirm");
  const take = get("tab-take");

  // A new invitation pasted while loading takes precedence over the first.
  pendingHash = back === null ? consumeLink() || pendingHash : "";
  // Intercept `#call=<handoff_token>` / `#call-room=<room_id>` into closure memory only.
  // Never pass call handoff tokens to `boot_hash` or expose them on `window` / query string.
  let pendingCall = null;
  if (/^(?:call|call-room)=/.test(pendingHash)) {
    pendingCall = parseCallHash(pendingHash);
    pendingHash = "";
  }
  if (pendingCall) window.addEventListener("pagehide", () => { pendingCall = null; }, { once: true });
  // Remember how we arrived before /pair replaces its address with /.
  const openPrivacy = location.pathname === "/privacy";
  const bareJoin = location.pathname === "/join" && !pendingHash;
  const startOnSite = location.pathname === "/" && !pendingHash && !pendingCall;
  if (openPrivacy || bareJoin) {
    try { history.replaceState(null, "", "/"); } catch {}
  }
  // `/pair#…` is the code another device of mine shows; `/pair` alone, on a computer, is to show one. Neither is a way into
  // a chat, nor in the address any more.
  let pairs = back === null || /(?:^|&)state=cm_/.test(back) ? null : { t: "SignInBack", a: [back] };
  let commaBack = back !== null && /(?:^|&)state=cm_/.test(back) ? back : null;
  back = null;
  if (pairs || commaBack) window.addEventListener("pagehide", () => { pairs = commaBack = null; }, { once: true });
  if (location.pathname === "/pair") {
    if (pendingHash) pairs = { t: "PairScan", a: [pendingHash] };
    else if (!phone) pairs = { t: "PairShow", a: [] };
    pendingHash = "";
    try { history.replaceState(null, "", "/"); } catch {}
  }
  // The core can take the link before the database opens. Keep just the
  // fact that this is an invitation for the waiting and retry panels.
  let joining = !!pendingHash;
  let askedForHash = false;
  let ready = false;
  let syncAfterReady = false;
  let stopped = false;
  let locked = false;
  let linkTimeout;
  let wire, chat, session, core, pairing;
  let persisted = false;
  const allowed = () => !locked && !stopped;
  const post = obj => { if (allowed()) wire?.post(obj); };
  const clock = timers(post);

  get("tab-lock-t").textContent = shell.tabLockTitle;
  take.textContent = shell.tabTake;
  clear.textContent = shell.clearBtn;
  cancel.textContent = shell.cancel;
  confirm.textContent = shell.clearConfirmBtn;

  // A network error should leave a draft editable. While opening an invitation
  // or handling an unreadable store, never expose a different room underneath.
  function panel(mode, title = "", body = "") {
    const block = mode !== "" && (mode !== "retry" || joining || !!pairs || !!pendingCall);
    app.toggleAttribute("inert", block || locked);
    document.documentElement.classList.remove("joining");
    boot.hidden = !mode || locked;
    boot.className = mode === "opening" ? mode : mode ? "err " + mode : "";
    boot.setAttribute("role", mode === "opening" ? "status" : "alert");
    const heading = get("boot-et");
    if (heading.textContent !== title) heading.textContent = title;
    get("boot-body").textContent = body;
    retry.hidden = !["retry", "reload", "store-err", "link-error"].includes(mode);
    clear.hidden = mode !== "store-err";
    cancel.hidden = confirm.hidden = mode !== "confirm-clear";
    clicks.shown();
    if (block && !locked) {
      if (!retry.hidden) retry.focus();
      if (!cancel.hidden) cancel.focus();
    }
  }

  function stop(keepStore = false) {
    download.abort();
    if (!keepStore) session?.stop();
    ready = false;
    stopped = true;
    pendingHash = "";
    pairs = null;
    core = pairRequest = pairing = null;
    clearTimeout(linkTimeout);
    clearTimeout(idleTimer);
    clock.stop();
    copies.cancelCopies(true);
    wire?.close();
    wire = null;
    sayNews(0);
  }

  function onTaken() {
    if (locked) return;
    locked = true;
    wire?.post({ t: "tab_taken_over" });
    stop();
    chat?.lock();
    panel("");
    get("tab-lock").hidden = false;
    take.focus();
  }

  function onFailure() {
    if (!allowed()) return;
    stop(true); // Keep the connection for an explicit, confirmed clear.
    chat?.fail();
    panel("store-err", shell.storeErrTitle, shell.storeErrBody);
  }

  function fatal() {
    if (!allowed()) return;
    console.error("monoid.link: chat stopped");
    stop();
    chat?.fail();
    panel("reload", shell.stoppedTitle, shell.stoppedBody);
  }

  function linkSlow() {
    clearTimeout(linkTimeout);
    if (allowed() && !ready) panel("link-error", shell.linkSlowTitle, shell.linkSlowBody);
  }

  function opening() {
    clearTimeout(linkTimeout);
    panel("opening", shell.openingLink);
    linkTimeout = setTimeout(linkSlow, 15000);
  }

  take.addEventListener("click", () => {
    chat?.saveDraft?.();
    location.reload();
  });
  clear.addEventListener("click", () => panel("confirm-clear", shell.clearConfirmTitle, shell.clearConfirmBody));
  cancel.addEventListener("click", () => panel("store-err", shell.storeErrTitle, shell.storeErrBody));
  confirm.addEventListener("click", async e => {
    if (locked || !stopped || boot.hidden || confirm.hidden || confirm.disabled) return;
    if (clicks.repeated(e)) return cancel.focus();
    confirm.disabled = cancel.disabled = true;
    if (await session?.clear()) {
      saveAvatar(null);
      clearLayoutHint();
      return location.reload();
    }
    confirm.disabled = cancel.disabled = false;
    panel("store-err", shell.storeErrTitle, shell.clearFailBody);
  });
  retry.addEventListener("click", () => {
    if (retry.hidden) return;
    if (!allowed()) return location.reload();
    if (boot.classList.contains("link-error")) {
      opening();
      post({ t: "retry_boot_link" });
    } else if (wire) {
      waiting();
      session.retry();
    } else start();
  });

  // Keep titles free of names and messages, including in browser history.
  let news = 0;
  function sayNews(n) {
    news = n;
    document.title = n > 0 ? "(" + n + ") monoid.link" : "monoid.link";
  }

  const idleMs = 300000;
  let touchedAt = Date.now();
  let looking = null;
  let idleTimer;
  function sayLooking() {
    if (!ready) return;
    clearTimeout(idleTimer);
    const remaining = touchedAt + idleMs - Date.now();
    const on = !document.hidden && remaining > 0;
    if (on) idleTimer = setTimeout(sayLooking, remaining);
    if (looking === on) return;
    looking = on;
    post({ t: "here", on });
  }
  function touch() {
    touchedAt = Date.now();
    if (!looking) sayLooking();
  }
  for (const kind of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"]) {
    window.addEventListener(kind, touch, { capture: true, passive: true });
  }

  function wake() {
    if (ready) post({ t: "ws_wake" });
  }
  async function resume() {
    await session?.checkOwner();
    if (news) sayNews(0);
    touch();
    wake();
  }
  document.addEventListener("visibilitychange", () => document.hidden ? sayLooking() : resume());
  window.addEventListener("pageshow", e => { if (e.persisted) resume(); });
  window.addEventListener("online", () => retryOnline ? start() : wake());
  window.addEventListener("hashchange", () => {
    const hash = consumeLink();
    if (!hash || !allowed() || pairs?.t === "SignInBack") return;
    if (/^(?:call|call-room)=/.test(hash)) {
      const parsed = parseCallHash(hash);
      if (parsed && assets.meeting) {
        if (ready) chat.openCallHandoff(parsed);
        else pendingCall = parsed;
      }
      return;
    }
    pairs = null;
    if (!ready && !joining) {
      joining = true;
      if (retry.hidden) waiting();
      else showRetry();
    }
    if (!askedForHash) pendingHash = hash;
    else if (chat.opening() !== false) post({ t: "open_hash", hash });
  });

  function handle(kind, arg) {
    if (!allowed()) return;
    switch (kind) {
      case "ui": {
        const event = JSON.parse(arg);
        if (event.t === "OpenUrl") {
          const url = Array.isArray(event.a) && event.a.length === 1 && event.a[0];
          try {
            if (ready && chat.awaitingSignIn() && typeof url === "string" && /^https:\/\/[^/]/i.test(url) &&
                !/[\s\\\x00-\x1f\x7f]/.test(url) && new URL(url).protocol === "https:") location.assign(url);
          } catch {}
          return;
        }
        if (event.t === "RemovedHere") sayNews(0);
        return chat.receive(event);
      }
      // Never forward runtime text. It can contain private data.
      case "log_error": return console.warn("monoid.link: chat operation failed");
      case "store_get": return session.read();
      case "store_part": return session.part(arg);
      case "store_put": return session.put(arg);
      case "store_drop": return session.drop(arg);
      case "store_told":
        session.told().then(ok => post({ t: "stored", ok }));
        return;
      case "store_corrupt": return onFailure();
      // This person has other devices, and the core keeps in step with them:
      // that is in the same half as pairing, and never comes before the chat.
      case "second_half":
        if (ready) prepareSync();
        else syncAfterReady = true;
        return;
      case "store_clear":
        clock.stop();
        chat.cancelCopy();
        session.clear().then(ok => post(ok
          ? { t: "store_clear_ok" }
          : { t: "store_clear_err", error: "clear failed" }));
        return;
      case "request_persist":
        if (!persisted) {
          persisted = true;
          try { navigator.storage?.persist?.().catch(() => {}); } catch {}
        }
        return;
      case "news":
        if (document.hidden) sayNews(news + 1);
        return;
      case "boot_take_hash":
        askedForHash = true;
        post({ t: "boot_hash", hash: pendingHash, phone, name: deviceName(navigator) });
        pendingHash = "";
        return;
      case "link_open_pending": chat.opening(); return opening();
      case "link_open_error": return linkSlow();
      case "replace_root":
        if (location.pathname !== "/" || location.search || location.hash) {
          try { history.replaceState(history.state, "", "/"); } catch {}
        }
        return;
      case "ready":
        if (ready) return;
        clearTimeout(linkTimeout);
        panel("");
        ready = true;
        sayNews(news);
        chat.ready(pairs?.t === "PairScan", syncAfterReady);
        sayLooking();
        performance.mark("chat-ready");
        if (syncAfterReady) prepareSync();
        if (pairs) chat.beginPair(pairs);
        pairs = null;
        if (commaBack && assets.comma) {
          const query = commaBack;
          commaBack = null;
          chat.handleCommaCallback(query);
        }
        if (pendingCall && assets.meeting) {
          const call = pendingCall;
          pendingCall = null;
          chat.openCallHandoff(call);
        }
        return;
      default: clock.handle(kind, arg);
    }
  }

  // The socket may connect while a pending invitation still covers the chat.
  function prepareSync() {
    const install = async () => {
      if (!allowed()) return;
      const ok = !assets.pairCore || await loadPair().then(() => true, () => false);
      post({ t: "second_half", ok });
    };
    if (window.requestIdleCallback) window.requestIdleCallback(install, { timeout: 5000 });
    else setTimeout(install);
  }

  // The second instance installs functions into this core's table. Share
  // an in-flight installation across closing and reopening the dialog.
  let pairCache = "default";
  function loadPair() {
    return pairing ??= installPair().catch(error => {
      // Even a broken response can already be in the immutable cache.
      pairCache = "reload";
      pairing = null;
      throw error;
    });
  }

  async function installPair() {
    const request = pairRequest ?? fetch(assets.pairCore, {
      cache: pairCache, signal: AbortSignal.timeout?.(15000),
    });
    pairRequest = null;
    const response = await request;
    if (!response.ok) throw response;
    // Even an empty Wasm module would instantiate successfully. Check the
    // same eight bytes of SHA-256 as build-dist before touching the table.
    const bytes = await response.arrayBuffer();
    const digest = new DataView(await crypto.subtle.digest("SHA-256", bytes));
    const hash = digest.getBigUint64(0).toString(16).padStart(16, "0");
    if (!assets.pairCore.includes("/" + hash + "/")) throw new Error("Wrong pairing file");
    if (allowed()) await WebAssembly.instantiate(bytes, { core });
  }

  function showRetry() {
    if (allowed()) panel("retry", joining ? shell.inviteHere : shell.waitingTitle);
  }

  function waiting() {
    if (joining || pairs || pendingCall) panel("opening", shell.openingLink);
    else panel("");
  }

  let retryOnline = false;
  let badModule = false;
  async function start(first) {
    if (wire || !allowed()) return;
    retryOnline = false;
    if (!first) {
      download.abort();
      download = new AbortController();
    }
    const { signal } = download;
    // Silence offers a choice. Only an explicit retry cancels a live download.
    // A resumed stream may finish while the retry button is on screen.
    let timer;
    signal.onabort = () => clearTimeout(timer);
    function progress(done = false) {
      if (signal.aborted) return;
      if (!retry.hidden) waiting();
      clearTimeout(timer);
      if (!done) timer = setTimeout(showRetry, 8000);
    }
    progress();
    let module;
    try {
      const response = await (first ?? fetch(assets.core, { signal, cache: "reload" }));
      if (!response.ok) throw response;
      // Give the compiler the network response, including its code cache.
      // Watch the other branch only until the last byte, not through compilation.
      const stream = response.body && response.clone().body;
      async function watch() {
        if (!stream) return;
        progress();
        const reader = stream.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return progress(true);
          if (value.byteLength) progress();
        }
      }
      [module] = await Promise.all([
        WebAssembly.compileStreaming && response.headers.get("Content-Type") === "application/wasm"
          ? WebAssembly.compileStreaming(response)
          : response.arrayBuffer().then(bytes => WebAssembly.compile(bytes)),
        watch(),
      ]);
    } catch (error) {
      if (signal.aborted) return;
      download.abort();
      // A truncated or invalid cached response can also fail compilation.
      // Let a supported browser try a fresh download before giving up.
      if (!globalThis.WebAssembly || (badModule && error instanceof WebAssembly.CompileError)) {
        stop();
        chat.fail();
        panel("cannot", shell.cannotOpenTitle, shell.cannotOpenBody);
      } else {
        badModule ||= error instanceof WebAssembly.CompileError;
        retryOnline = error instanceof TypeError;
        showRetry();
      }
      return;
    } finally {
      clearTimeout(timer);
    }
    if (signal.aborted) return;
    try {
      wire = makeTransport(handle, allowed, {
        lang: shellLang, safari, onError: fatal,
      });
      const instance = await WebAssembly.instantiate(module, { web: wire.web });
      if (!allowed()) return;
      core = instance.exports;
      wire.bind(core);
    } catch {
      fatal();
    }
  }

  function send(cmd) {
    if (!allowed() || !ready) return false;
    wire.command(cmd);
    return true;
  }

  try {
    waiting();
    chat = mountChat({ locale, root: app, composer: get("ime"), lang: shellLang, safari, send, ...copies, assets,
      loadPair: assets.pairCore ? loadPair : null, joining, site: get("site"), startOnSite, openPrivacy, bareJoin, first });
    performance.mark("composer-mounted");
    session = openSession({
      post, onTaken, onFailure,
      onEmpty: chat.empty,
      onSlow: showRetry,
      onOpen: waiting,
    });
    start(request);
  } catch {
    fatal();
  }
}
