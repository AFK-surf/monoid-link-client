// Strict external boot shell for monoid.link Web standalone.
// - Immediately consumes `#<S>` captured synchronously by `/wipe-hash.js` before any network request.
// - Zero inline scripts, zero inline styles, zero third-party scripts, zero `?wasm=` override.
// - Uses atomic IndexedDB v2 + non-extractable WebCrypto AES-GCM-256 keystore (`store_core.mjs`)
//   with single-active-tab ownership (`BroadcastChannel` + in-transaction owner check).
// - Uses Safari-safe ClipboardItem promise arming + manual-copy fallback bar.

import { createPionRuntime } from "./pion_wasm_rt_web.min.mjs";
import { attachHostBridge } from "./pion_host_bridge.mjs";
import {
  openStoreDb,
  claimOwner,
  loadEncryptedState,
  saveEncryptedState,
  clearEncryptedStore,
} from "./store_core.mjs";

const WASM_URL = new URL("./link_web_app.wasm", import.meta.url).href;
const FONT_URL = new URL("./inter.woff2", import.meta.url).href;
const TAB_CHANNEL_NAME = "monoid_link_web_tab_v1";

function makeTabOwnerId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const buf = new Uint8Array(16);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

const TAB_OWNER_ID = makeTabOwnerId();

// Step 0: Consume `#<S>` captured synchronously by `/wipe-hash.js` before any fetch started.
let pendingBootHash = "";
if (typeof window.__mlPendingHash === "string") {
  pendingBootHash = window.__mlPendingHash;
  try {
    delete window.__mlPendingHash;
  } catch {
    window.__mlPendingHash = "";
  }
} else {
  const raw = location.hash;
  if (raw && raw.length > 0) {
    if (raw.length > 1) pendingBootHash = raw.slice(1);
    try {
      history.replaceState(null, "", location.pathname);
    } catch {}
  } else if (location.search && location.search.length > 0) {
    try {
      history.replaceState(null, "", location.pathname);
    } catch {}
  }
}

const Y = window;
const D = document;
const W = WebAssembly;
const G = (id) => D.getElementById(id);
const bootEl = G("boot");
const bootTitle = G("boot-t");
const bootBar = G("boot-p");
const bootErr = G("boot-e");
const bootReload = G("boot-r");
const bootClear = G("boot-clear");
const bootClearCancel = G("boot-clear-cancel");
const bootClearConfirm = G("boot-clear-confirm");
const bootTrack = bootEl?.querySelector(".bt-tr");
const imeEl = G("ime");
const tabLockEl = G("tab-lock");
const tabLockTitleEl = G("tab-lock-t");
const tabTakeBtn = G("tab-take");
const copyBarEl = G("copy-bar");
const copyInputEl = G("copy-input");
const copyBtnEl = G("copy-btn");
const copyCloseEl = G("copy-close");
const copyStatusEl = G("copy-status");
const now = () => performance.now();
const round2 = (n) => +n.toFixed(2);
const enc = new TextEncoder();

// ---- 5-language shell copy (follows browser language) ----

const I18N = {
  zh: {
    htmlLang: "zh-CN",
    opening: "正在打开聊天…",
    openingLink: "正在打开链接…",
    linkSlowTitle: "打不开链接",
    linkSlowBody: "请检查网络后再试一次。",
    progressLabel: "加载进度",
    imeLabel: "输入",
    reload: "再试一次",
    clearBtn: "清掉，重新开始",
    cancel: "取消",
    clearConfirmBtn: "确认清掉",
    loadErrTitle: "打不开页面",
    loadErrBody: "请检查网络后再试一次。",
    cannotOpenTitle: "这个浏览器打不开 monoid.link",
    cannotOpenBody: "请换最新版的 Chrome、Edge 或 Safari。已经是最新版的话，在浏览器设置里打开「图形加速」，再重开浏览器。",
    stoppedTitle: "页面出了点问题",
    stoppedBody: "再试一次。",
    storeErrTitle: "打不开这个浏览器里的聊天",
    storeErrBody: "先再试一次。还是不行可以清掉，重新开始，但原来的聊天就没了。",
    clearConfirmTitle: "确认清掉这个浏览器里的所有聊天？",
    clearConfirmBody: "清掉后无法恢复。",
    clearFailBody: "没清干净。关掉 monoid.link 的其他标签页，再试一次。",
    tabLockTitle: "聊天在另一个标签页里开着",
    tabTake: "在这里继续",
    copyRegionLabel: "手动复制",
    copyInputLabel: "待复制内容",
    copyReady: "准备好了，再点一下「复制」",
    copyFallback: "请长按或按 Ctrl/Cmd+C 复制",
    copyBtn: "复制",
    closeBtn: "关闭",
  },
  "zh-TW": {
    htmlLang: "zh-Hant",
    opening: "正在開啟聊天…",
    openingLink: "正在開啟連結…",
    linkSlowTitle: "打不開連結",
    linkSlowBody: "請檢查網路後再試一次。",
    progressLabel: "載入進度",
    imeLabel: "輸入",
    reload: "再試一次",
    clearBtn: "清掉，重新開始",
    cancel: "取消",
    clearConfirmBtn: "確認清掉",
    loadErrTitle: "打不開頁面",
    loadErrBody: "請檢查網路後再試一次。",
    cannotOpenTitle: "這個瀏覽器打不開 monoid.link",
    cannotOpenBody: "請換最新版的 Chrome、Edge 或 Safari。已經是最新版的話，在瀏覽器設定裡開啟「圖形加速」，再重開瀏覽器。",
    stoppedTitle: "頁面出了點問題",
    stoppedBody: "再試一次。",
    storeErrTitle: "打不開這個瀏覽器裡的聊天",
    storeErrBody: "先再試一次。還是不行可以清掉，重新開始，但原來的聊天就沒了。",
    clearConfirmTitle: "確認清掉這個瀏覽器裡的所有聊天？",
    clearConfirmBody: "清掉後無法恢復。",
    clearFailBody: "沒清乾淨。關掉 monoid.link 的其他分頁，再試一次。",
    tabLockTitle: "聊天在另一個分頁裡開著",
    tabTake: "在這裡繼續",
    copyRegionLabel: "手動複製",
    copyInputLabel: "待複製內容",
    copyReady: "準備好了，再點一下「複製」",
    copyFallback: "請長按或按 Ctrl/Cmd+C 複製",
    copyBtn: "複製",
    closeBtn: "關閉",
  },
  en: {
    htmlLang: "en",
    opening: "Opening chat…",
    openingLink: "Opening link…",
    linkSlowTitle: "Couldn't open link",
    linkSlowBody: "Check your connection and try again.",
    progressLabel: "Loading progress",
    imeLabel: "Message input",
    reload: "Try again",
    clearBtn: "Clear and start over",
    cancel: "Cancel",
    clearConfirmBtn: "Clear chats",
    loadErrTitle: "Couldn't open this page",
    loadErrBody: "Check your connection and try again.",
    cannotOpenTitle: "This browser can't open monoid.link",
    cannotOpenBody: "Use the latest Chrome, Edge or Safari. If you already do, turn on graphics acceleration in its settings and restart it.",
    stoppedTitle: "Something went wrong",
    stoppedBody: "Try again.",
    storeErrTitle: "Couldn't open chats in this browser",
    storeErrBody: "Try again first. If it still won't open, you can clear and start over, but your chats here will be gone.",
    clearConfirmTitle: "Clear all chats in this browser?",
    clearConfirmBody: "This can't be undone.",
    clearFailBody: "Couldn't clear everything. Close other monoid.link tabs and try again.",
    tabLockTitle: "Chat is open in another tab",
    tabTake: "Continue here",
    copyRegionLabel: "Copy manually",
    copyInputLabel: "Text to copy",
    copyReady: "Ready. Tap Copy again.",
    copyFallback: "Press and hold, or press Ctrl/Cmd+C to copy.",
    copyBtn: "Copy",
    closeBtn: "Close",
  },
  ja: {
    htmlLang: "ja",
    opening: "チャットを開いています…",
    openingLink: "リンクを開いています…",
    linkSlowTitle: "リンクを開けません",
    linkSlowBody: "ネットワークを確認して、もう一度試してください。",
    progressLabel: "読み込み状況",
    imeLabel: "入力",
    reload: "もう一度試す",
    clearBtn: "消去してやり直す",
    cancel: "キャンセル",
    clearConfirmBtn: "消去する",
    loadErrTitle: "ページを開けませんでした",
    loadErrBody: "ネットワークを確認して、もう一度試してください。",
    cannotOpenTitle: "このブラウザでは monoid.link を開けません",
    cannotOpenBody: "最新の Chrome、Edge、Safari で開いてください。すでに最新なら、ブラウザの設定で「グラフィック アクセラレーション」をオンにして、開き直してください。",
    stoppedTitle: "ページで問題が起きました",
    stoppedBody: "もう一度試してください。",
    storeErrTitle: "このブラウザのチャットを開けません",
    storeErrBody: "まずはもう一度試してください。それでも開けない場合は消去してやり直せますが、これまでのチャットは消えます。",
    clearConfirmTitle: "このブラウザのチャットをすべて消去しますか？",
    clearConfirmBody: "消去後は元に戻せません。",
    clearFailBody: "消去できませんでした。monoid.link のほかのタブを閉じてから、もう一度試してください。",
    tabLockTitle: "チャットは別のタブで開いています",
    tabTake: "ここで続ける",
    copyRegionLabel: "手動コピー",
    copyInputLabel: "コピーする内容",
    copyReady: "準備ができました。もう一度「コピー」を押してください。",
    copyFallback: "長押し、または Ctrl/Cmd+C でコピーしてください。",
    copyBtn: "コピー",
    closeBtn: "閉じる",
  },
  ko: {
    htmlLang: "ko",
    opening: "대화를 여는 중…",
    openingLink: "링크를 여는 중…",
    linkSlowTitle: "링크를 열 수 없습니다",
    linkSlowBody: "네트워크를 확인한 뒤 다시 시도해 주세요.",
    progressLabel: "불러오는 중",
    imeLabel: "입력",
    reload: "다시 시도",
    clearBtn: "지우고 다시 시작",
    cancel: "취소",
    clearConfirmBtn: "지우기",
    loadErrTitle: "페이지를 열 수 없습니다",
    loadErrBody: "네트워크를 확인한 뒤 다시 시도해 주세요.",
    cannotOpenTitle: "이 브라우저에서는 monoid.link를 열 수 없습니다",
    cannotOpenBody: "최신 Chrome, Edge 또는 Safari로 열어 주세요. 이미 최신이라면 브라우저 설정에서 그래픽 가속을 켠 뒤 다시 실행해 주세요.",
    stoppedTitle: "페이지에 문제가 생겼습니다",
    stoppedBody: "다시 시도해 주세요.",
    storeErrTitle: "이 브라우저의 대화를 열 수 없습니다",
    storeErrBody: "먼저 다시 시도해 주세요. 그래도 안 되면 지우고 다시 시작할 수 있지만, 원래 대화는 사라집니다.",
    clearConfirmTitle: "이 브라우저의 모든 대화를 지울까요?",
    clearConfirmBody: "지운 뒤에는 되돌릴 수 없습니다.",
    clearFailBody: "다 지우지 못했습니다. monoid.link의 다른 탭을 닫고 다시 시도해 주세요.",
    tabLockTitle: "다른 탭에서 대화가 열려 있습니다",
    tabTake: "여기서 계속하기",
    copyRegionLabel: "직접 복사",
    copyInputLabel: "복사할 내용",
    copyReady: "준비되었습니다. ‘복사’를 다시 눌러 주세요.",
    copyFallback: "길게 누르거나 Ctrl/Cmd+C로 복사해 주세요.",
    copyBtn: "복사",
    closeBtn: "닫기",
  },
};

function pickShellLang() {
  const list = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : [navigator.language || "zh-CN"];
  for (const raw of list) {
    const tag = String(raw || "").toLowerCase();
    if (!tag) continue;
    if (tag.startsWith("zh-tw") || tag.startsWith("zh-hk") || tag.startsWith("zh-mo") || tag.includes("hant")) {
      return "zh-TW";
    }
    if (tag.startsWith("zh")) return "zh";
    if (tag.startsWith("ja")) return "ja";
    if (tag.startsWith("ko")) return "ko";
    if (tag.startsWith("en")) return "en";
  }
  return "en";
}

const shellLang = pickShellLang();
const i18n = I18N[shellLang] || I18N.zh;
D.documentElement.lang = i18n.htmlLang;

function detectOpenedInSafari() {
  const ua = String(navigator.userAgent || "");
  const plat = String(navigator.platform || "");
  const touch = Number(navigator.maxTouchPoints || 0);
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  if ((/Macintosh/i.test(ua) || /Mac/i.test(plat)) && touch > 1) return true;
  return /Safari\//i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|Edg\/|OPR\/|Opera|Firefox|DuckDuckGo/i.test(ua);
}
let bootLinkPending = pendingBootHash.length > 0;
let bootLinkTimedOut = false;
let bootHashConsumed = false;
let runtimeBootHashSent = false;
let bootLinkTimer = 0;
const initBootText = bootLinkPending ? i18n.openingLink : i18n.opening;
if (bootTitle) bootTitle.textContent = initBootText;
if (bootTrack) {
  bootTrack.setAttribute("aria-label", i18n.progressLabel);
  bootTrack.setAttribute("aria-valuetext", initBootText);
}
if (imeEl) imeEl.setAttribute("aria-label", i18n.imeLabel);
if (bootReload) bootReload.textContent = i18n.reload;
if (bootClear) bootClear.textContent = i18n.clearBtn;
if (bootClearCancel) bootClearCancel.textContent = i18n.cancel;
if (bootClearConfirm) bootClearConfirm.textContent = i18n.clearConfirmBtn;
if (tabLockTitleEl) tabLockTitleEl.textContent = i18n.tabLockTitle;
if (tabTakeBtn) tabTakeBtn.textContent = i18n.tabTake;
if (copyBarEl) copyBarEl.setAttribute("aria-label", i18n.copyRegionLabel);
if (copyInputEl) copyInputEl.setAttribute("aria-label", i18n.copyInputLabel);
if (copyStatusEl) copyStatusEl.textContent = i18n.copyReady;
if (copyBtnEl) copyBtnEl.textContent = i18n.copyBtn;
if (copyCloseEl) copyCloseEl.textContent = i18n.closeBtn;

// ---- Single-tab ownership & BroadcastChannel ----

let idbPromise = null;
let tabOwned = true;
let persistRequested = false;
let tabChannel = null;

function ensureDb() {
  if (!idbPromise) {
    idbPromise = openStoreDb(indexedDB).catch((err) => {
      idbPromise = null;
      throw err;
    });
  }
  return idbPromise;
}

function handleTabTakenOver() {
  if (!tabOwned) return;
  tabOwned = false;
  cancelBootLinkTimer();
  cancelAllHttpTimers();
  cancelWsRetry();
  cancelWsPing();
  cancelWsPong();
  cancelAdmitRetry();
  cancelArmedCopy();
  settlePendingManualCopy(false);
  sayNews(0);
  postBridge({ t: "tab_taken_over" });
  if (tabLockEl) {
    tabLockEl.classList.add("show");
    tabLockEl.setAttribute("aria-hidden", "false");
  }
}

try {
  if (typeof BroadcastChannel !== "undefined") {
    tabChannel = new BroadcastChannel(TAB_CHANNEL_NAME);
    tabChannel.onmessage = (ev) => {
      const msg = ev?.data;
      if (msg && msg.type === "takeover" && msg.owner && msg.owner !== TAB_OWNER_ID) {
        handleTabTakenOver();
      }
    };
  }
} catch {}

tabTakeBtn?.addEventListener("click", async () => {
  try {
    const db = await ensureDb();
    await claimOwner(db, TAB_OWNER_ID);
    tabChannel?.postMessage({ type: "takeover", owner: TAB_OWNER_ID });
  } catch {}
  location.reload();
});

// ---- Manual-copy fallback bar + Safari-safe ClipboardItem promise ----

let armedCopy = null;
let pendingManualCopy = null;

function settlePendingManualCopy(ok) {
  if (!pendingManualCopy) return;
  const done = pendingManualCopy;
  pendingManualCopy = null;
  hideManualCopyBar();
  done(!!ok);
}

function cancelArmedCopy() {
  if (!armedCopy) return;
  const old = armedCopy;
  armedCopy = null;
  if (old.timer) clearTimeout(old.timer);
  if (!old.settled) {
    old.settled = true;
    old.reject(new Error("copy cancelled"));
  }
}

function armClipboardPromise() {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
  cancelArmedCopy();
  let resolveFn = null;
  let rejectFn = null;
  const textPromise = new Promise((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  const slot = {
    settled: false,
    resolve: resolveFn,
    reject: rejectFn,
    writePromise: null,
    timer: 0,
  };
  slot.timer = setTimeout(() => {
    if (armedCopy === slot) cancelArmedCopy();
  }, 15000);
  try {
    const item = new ClipboardItem({
      "text/plain": textPromise.then((t) => new Blob([t], { type: "text/plain" })),
    });
    slot.writePromise = navigator.clipboard.write([item]);
    slot.writePromise.catch(() => {});
    armedCopy = slot;
  } catch {
    clearTimeout(slot.timer);
    armedCopy = null;
  }
}

function execCommandCopyFallback(text) {
  try {
    const ta = D.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.className = "ml-offscreen-copy";
    D.body.appendChild(ta);
    ta.select();
    const ok = D.execCommand("copy");
    ta.remove();
    return !!ok;
  } catch {
    return false;
  }
}

function showManualCopyBar(text) {
  if (!copyBarEl || !copyInputEl) return false;
  copyInputEl.value = text;
  if (copyStatusEl) copyStatusEl.textContent = i18n.copyReady;
  copyBarEl.classList.add("show");
  copyBarEl.setAttribute("aria-hidden", "false");
  return true;
}

function hideManualCopyBar() {
  if (!copyBarEl) return;
  copyBarEl.classList.remove("show");
  copyBarEl.setAttribute("aria-hidden", "true");
}

copyBtnEl?.addEventListener("click", async () => {
  const val = copyInputEl?.value || "";
  if (!val) {
    settlePendingManualCopy(false);
    return;
  }
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(val);
      ok = true;
    }
  } catch {}
  if (!ok) ok = execCommandCopyFallback(val);
  if (ok) {
    settlePendingManualCopy(true);
    return;
  }
  if (copyStatusEl) {
    copyStatusEl.textContent = i18n.copyFallback;
  }
  if (copyInputEl) {
    try {
      copyInputEl.focus();
      copyInputEl.select();
    } catch {}
  }
});

copyCloseEl?.addEventListener("click", () => {
  settlePendingManualCopy(false);
});

async function clipboardSetThen(text) {
  if (!text) return false;
  if (armedCopy && !armedCopy.settled) {
    const slot = armedCopy;
    armedCopy = null;
    if (slot.timer) clearTimeout(slot.timer);
    slot.settled = true;
    slot.resolve(text);
    try {
      await slot.writePromise;
      return true;
    } catch {}
  }
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  if (execCommandCopyFallback(text)) {
    return true;
  }
  if (pendingManualCopy) {
    const prev = pendingManualCopy;
    pendingManualCopy = null;
    prev(false);
  }
  if (!showManualCopyBar(text)) return false;
  return new Promise((resolve) => {
    pendingManualCopy = resolve;
  });
}

// ---- Boot UI state helpers ----

let bootHideTimer = 0;

// The bar. On a slow line the program is nearly all there is to wait for: the bar goes with its bytes as they come in, up to
// `LOADED_PCT`, and has the rest for what comes after. It never goes back. Till anything is known it only moves (`ind`).
const LOADED_PCT = 80;
const STAGE_PCT = { compile: 82, font: 84, start: 86, graphics: 88, firstFrame: 90, shaders: 92, draw: 98, ready: 100 };
let barPct = 0;
let barStopped = false;

function setBar(pct) {
  if (!bootBar || barStopped || pct <= barPct) return;
  barPct = Math.min(100, pct);
  bootBar.className = "";
  bootBar.style.transform = `translateX(${barPct - 100}%)`;
  bootTrack?.setAttribute("aria-valuenow", String(Math.floor(barPct)));
}

// Told by this page, and by the host once it is there (`shaders`: `ready` of `total`).
function setStage(stage, ready = 0, total = 0) {
  const at = STAGE_PCT[stage];
  if (at === undefined) return;
  const part = stage === "shaders" && total > 0 ? Math.max(0, Math.min(1, ready / total)) : 0;
  setBar(at + (STAGE_PCT.draw - at) * part);
}

function cancelBootLinkTimer() {
  if (bootLinkTimer) {
    clearTimeout(bootLinkTimer);
    bootLinkTimer = 0;
  }
}

function setBootOpeningText(text) {
  if (bootTitle) bootTitle.textContent = text;
  if (bootTrack) bootTrack.setAttribute("aria-valuetext", text);
}

function startBootLinkTimer() {
  cancelBootLinkTimer();
  bootLinkTimer = setTimeout(() => {
    bootLinkTimer = 0;
    if (bootHidden || bootStoreFailed || !tabOwned || !bootLinkPending) return;
    bootLinkTimedOut = true;
    showBootError(i18n.linkSlowTitle, i18n.linkSlowBody);
  }, 15000);
}

let bootStoreErrorMsg = i18n.storeErrBody;
let bootClearing = false;

function showBootError(title, msg) {
  if (!bootEl) return;
  bootEl.classList.add("err");
  bootEl.setAttribute("role", "alert");
  if (bootErr) {
    bootErr.textContent = "";
    const h = D.createElement("span");
    h.id = "boot-et";
    h.textContent = title;
    bootErr.append(h, D.createTextNode(msg));
  }
}

function setBootClearButtonsDisabled(disabled) {
  if (bootReload) bootReload.disabled = disabled;
  if (bootClear) bootClear.disabled = disabled;
  if (bootClearCancel) bootClearCancel.disabled = disabled;
  if (bootClearConfirm) bootClearConfirm.disabled = disabled;
}

function resetStoreCorruptView(msg) {
  bootStoreErrorMsg = msg || i18n.storeErrBody;
  if (bootEl) {
    bootEl.classList.add("store-err");
    bootEl.classList.remove("confirm-clear");
  }
  setBootClearButtonsDisabled(false);
  showBootError(i18n.storeErrTitle, bootStoreErrorMsg);
}

// A few bytes of program with SIMD in it, as the page's own has (build-dist.mjs): a browser that cannot read this one
// is too old for that one.
const LIKE_OURS = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

// `cannotDraw`: the host found nothing to draw with. Trying again helps neither that nor a browser that is too old.
function handleBootError(err, cannotDraw = false) {
  if (Y.__invarReady) return;
  barStopped = true;
  console.error("monoid.link boot failed", err);
  Y.__bootError = String(err?.stack || err?.message || err || "Unknown error");
  if (cannotDraw || !W.validate(LIKE_OURS)) {
    bootEl?.classList.add("cannot");
    showBootError(i18n.cannotOpenTitle, i18n.cannotOpenBody);
  } else if (!bootEl?.classList.contains("cannot")) {
    showBootError(i18n.loadErrTitle, i18n.loadErrBody);
  }
}

function handleFatal(err) {
  if (!bootEl || (bootEl.isConnected && !bootEl.classList.contains("out"))) return;
  clearTimeout(bootHideTimer);
  console.error("monoid.link runtime stopped", err);
  bootEl.classList.remove("out");
  showBootError(i18n.stoppedTitle, i18n.stoppedBody);
  D.body.append(bootEl);
}

const isWasmErr = (x) => [W.RuntimeError, W.CompileError, W.LinkError].some((C) => x instanceof C);
const isOwnScript = (s) => {
  if (!s) return false;
  try {
    const u = new URL(s, location.href);
    return u.origin === location.origin && /\/(?:host\.js|boot\.mjs|store_core\.mjs|pion_host_bridge\.mjs|pion_wasm_rt_web(?:\.min)?\.mjs)$/.test(u.pathname);
  } catch {
    return false;
  }
};
const onErr = (e) => {
  if (isWasmErr(e.error) || isOwnScript(e.filename)) handleBootError(e.error || e.message || e);
};
const onRej = (e) => {
  if (isWasmErr(e.reason)) handleBootError(e.reason);
};

Y.addEventListener("error", onErr);
Y.addEventListener("unhandledrejection", onRej);
Y.addEventListener("invar:fatal", (e) => {
  if (Y.__invarReady) {
    queueMicrotask(() => {
      if (!e.defaultPrevented) handleFatal(e.detail?.error);
    });
  } else {
    handleBootError(e.detail?.error, e.detail?.backend === "none");
  }
});
bootReload?.addEventListener("click", () => {
  if (bootLinkPending && bootLinkTimedOut && !bootStoreFailed && runtimeBootHashSent && tabOwned) {
    bootLinkTimedOut = false;
    bootEl?.classList.remove("err");
    bootEl?.setAttribute("role", "status");
    setBootOpeningText(i18n.openingLink);
    startBootLinkTimer();
    postBridge({ t: "retry_boot_link" });
    return;
  }
  location.reload();
});
bootClear?.addEventListener("click", () => {
  if (!bootEl || bootClearing) return;
  bootEl.classList.add("confirm-clear");
  showBootError(i18n.clearConfirmTitle, i18n.clearConfirmBody);
});
bootClearCancel?.addEventListener("click", () => {
  if (bootClearing) return;
  resetStoreCorruptView(bootStoreErrorMsg);
});
bootClearConfirm?.addEventListener("click", async () => {
  if (bootClearing) return;
  bootClearing = true;
  cancelAllHttpTimers();
  cancelWsRetry();
  cancelWsPing();
  cancelWsPong();
  cancelAdmitRetry();
  cancelArmedCopy();
  settlePendingManualCopy(false);
  setBootClearButtonsDisabled(true);
  try {
    await writeChain.catch(() => {});
    const openDb = idbPromise ? await idbPromise.catch(() => null) : null;
    idbPromise = null;
    const res = await clearEncryptedStore(indexedDB, openDb);
    if (res.ok) {
      location.reload();
      return;
    }
    bootClearing = false;
    resetStoreCorruptView(i18n.clearFailBody);
  } catch (err) {
    console.error("monoid.link clear store failed", err);
    bootClearing = false;
    resetStoreCorruptView(i18n.clearFailBody);
  }
});

// ---- Start streaming Wasm fetch immediately in parallel with runtime setup ----

const t0 = now();
let wasmBytes = 0;
let wasmFetchMs = 0;
let wasmCompileMs = 0;

// Its size as it is unpacked: `build-dist.mjs` writes it in.
const WASM_SIZE = 0;

// Reads a copy of the program along as it comes in: what is compiled stays the browser's own answer, which it keeps the
// compiled program with for the next time.
async function followLoad(copy) {
  const reader = copy.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    got += value.byteLength;
    // (in steps of 2 %: each has the page work a little)
    setBar(2 * Math.floor((LOADED_PCT * got) / WASM_SIZE / 2));
  }
}

const request = Y.__mlWasmRequest ?? fetch(WASM_URL, { credentials: "same-origin" });
delete Y.__mlWasmRequest;
const wasmRespPromise = request.then((resp) => {
  if (!resp.ok) throw new Error("HTTP " + resp.status);
  wasmFetchMs = now() - t0;
  wasmBytes = +resp.headers.get("content-length") || 0;
  // (it is there at once where the browser has this build from before, as it has the page's own script)
  const before = performance.getEntriesByName(import.meta.url, "resource")[0]?.transferSize === 0;
  if (WASM_SIZE > 0 && !before && resp.body) followLoad(resp.clone()).catch(() => {});
  return resp;
});

const wasmModPromise = wasmRespPromise.then((resp) => {
  const ct = resp.headers.get("content-type") || "";
  const tc = now();
  const p = W.compileStreaming && /^\s*application\/wasm\b/i.test(ct)
    ? W.compileStreaming(resp)
    : resp.arrayBuffer().then((buf) => {
        wasmBytes = buf.byteLength;
        return W.compile(buf);
      });
  return p.then((mod) => {
    wasmCompileMs = now() - tc;
    return mod;
  });
});

wasmRespPromise.catch(() => {});
wasmModPromise.catch(() => {});

// ---- Pion runtime + Invar host bridge + custom `ml_web_*` imports ----

const perf = (Y.__perf = {
  wasmUrl: WASM_URL,
  wasmFetchMs: 0,
  compileInstantiateMs: 0,
  firstFrameMs: 0,
  navToFirstFrameMs: 0,
  wasmBytes: 0,
  memoryMB: 0,
  frameCount: 0,
  frameTimesMs: [],
});
Y.__invarReady = false;

const rt = (Y.__pionRt = createPionRuntime({
  print: console.log,
  println: console.log,
  eprintln: console.error,
}));

const getMemMB = () => round2((rt.getMemory()?.buffer.byteLength || 0) / (1 << 20));

const postBridge = (obj) => {
  try {
    Y.__mbhost?.post?.("link_web", JSON.stringify(obj), null);
  } catch (err) {
    console.error("monoid.link bridge post failed", err);
  }
};

// Serialize state writes to avoid out-of-order IndexedDB puts. One at most waits for its turn, `nextWrite`, and takes what
// comes meanwhile: a state that was changed again before it could be written is not written, nor one from before the chats
// were last cleared (`clears`).
let writeChain = Promise.resolve();
let nextWrite = null;
let clears = 0;
// The parts of the messages that changed, by number: they go with the next write.
let changedParts = new Map();
const numbered = (arg) => {
  const at = arg.indexOf(":");
  return [Number(arg.slice(0, at)), arg.slice(at + 1)];
};
let wsRetryTimer = 0;
let wsPingTimer = 0;
let wsPongTimer = 0;
let admitRetryTimer = 0;
let bootStoreFailed = false;
let bootStoreLoaded = false;
let bootStoreHandled = false;
let firstFrameDone = false;
let runtimeBootReady = false;
const httpTimers = new Map();

// Kick off IndexedDB open + ownership claim + encrypted load immediately in parallel with WASM download.
const bootStorePromise = (async () => {
  const db = await ensureDb();
  await claimOwner(db, TAB_OWNER_ID);
  tabChannel?.postMessage({ type: "takeover", owner: TAB_OWNER_ID });
  return loadEncryptedState(db, crypto.subtle);
})();
bootStorePromise.catch(() => {});

function cancelHttpTimer(id) {
  const timer = httpTimers.get(id);
  if (timer) {
    clearTimeout(timer);
    httpTimers.delete(id);
  }
}

function cancelAllHttpTimers() {
  for (const timer of httpTimers.values()) {
    clearTimeout(timer);
  }
  httpTimers.clear();
}

function showStoreCorrupt(msg) {
  bootStoreFailed = true;
  bootHidden = false;
  cancelBootLinkTimer();
  clearTimeout(bootHideTimer);
  cancelAllHttpTimers();
  cancelWsRetry();
  cancelWsPing();
  cancelWsPong();
  cancelAdmitRetry();
  cancelArmedCopy();
  settlePendingManualCopy(false);
  sayNews(0);
  if (!bootEl) return;
  bootEl.classList.remove("out");
  resetStoreCorruptView(msg || i18n.storeErrBody);
  if (!bootEl.isConnected) D.body.append(bootEl);
}

function cancelWsRetry() {
  if (wsRetryTimer) {
    clearTimeout(wsRetryTimer);
    wsRetryTimer = 0;
  }
}

function cancelWsPing() {
  if (wsPingTimer) {
    clearTimeout(wsPingTimer);
    wsPingTimer = 0;
  }
}

function cancelWsPong() {
  if (wsPongTimer) {
    clearTimeout(wsPongTimer);
    wsPongTimer = 0;
  }
}

function cancelAdmitRetry() {
  if (admitRetryTimer) {
    clearTimeout(admitRetryTimer);
    admitRetryTimer = 0;
  }
}

// What came while nobody was looking stands in the tab's title, as a number and nothing more: a browser keeps titles in
// its history, and carries that to a person's other machines.
let news = 0;
function sayNews(n) {
  news = n;
  D.title = n > 0 ? `(${n}) monoid.link` : "monoid.link";
}

// Whether somebody looks at the page: it is in front, and was touched not long ago. The others in the chat that is up are
// told. (A window left open on a desk all day is nobody.)
const LEFT_ALONE_MS = 300000;
let touchedAt = Date.now();
let lookedAt = null;
let aloneTimer = 0;
function sayLookedAt() {
  if (!tabOwned || bootStoreFailed || !runtimeBootReady) return;
  clearTimeout(aloneTimer);
  const left = touchedAt + LEFT_ALONE_MS - Date.now();
  const on = D.visibilityState !== "hidden" && left > 0;
  if (on) aloneTimer = setTimeout(sayLookedAt, left);
  if (on === lookedAt) return;
  lookedAt = on;
  postBridge({ t: "here", on });
}
function touched() {
  touchedAt = Date.now();
  if (!lookedAt) sayLookedAt();
}
for (const kind of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "focus"]) {
  Y.addEventListener(kind, touched, { capture: true, passive: true });
}

// Wake WS immediately on mobile unlock / return to tab / reconnect.
let wasHidden = D.visibilityState === "hidden";
function wakeRealtime() {
  if (!tabOwned || bootStoreFailed || !runtimeBootReady) return;
  postBridge({ t: "ws_wake" });
}
D.addEventListener("visibilitychange", () => {
  if (D.visibilityState === "hidden") {
    wasHidden = true;
    sayLookedAt();
  } else if (wasHidden) {
    wasHidden = false;
    if (news > 0) sayNews(0);
    touched();
    wakeRealtime();
  }
});
Y.addEventListener("pageshow", (e) => {
  if (!e.persisted) return;
  touched();
  wakeRealtime();
});
Y.addEventListener("online", wakeRealtime);
Y.addEventListener("hashchange", () => {
  const raw = location.hash || "";
  if (!(raw.charAt(0) === "#" && raw.length > 1)) return;
  const h = raw.slice(1);
  try {
    history.replaceState(null, "", location.pathname);
  } catch {}
  if (bootStoreFailed || !tabOwned) return;
  if (!bootHashConsumed) {
    pendingBootHash = h;
    bootLinkPending = true;
    setBootOpeningText(i18n.openingLink);
    return;
  }
  postBridge({ t: "open_hash", hash: h });
});

function handleWebOp(kind, arg) {
  if (kind === "store_get") {
    if (bootStoreHandled) return;
    bootStoreHandled = true;
    bootStorePromise
      .then(({ value, parts }) => {
        if (bootStoreFailed || !tabOwned) {
          postBridge({ t: "store_get_err", error: "store unavailable or tab lost ownership" });
          return;
        }
        bootStoreLoaded = true;
        postBridge({ t: "store_get_ok", value, parts });
      })
      .catch((err) => {
        console.error("monoid.link store_get failed", err);
        showStoreCorrupt(i18n.storeErrBody);
        postBridge({ t: "store_get_err", error: String(err?.message || err || "store read failed") });
      });
    return;
  }
  if (kind === "store_corrupt") {
    bootStoreLoaded = false;
    showStoreCorrupt(i18n.storeErrBody);
    return;
  }
  if (kind === "store_part") {
    changedParts.set(...numbered(arg));
    return;
  }
  if (kind === "store_put") {
    if (!bootStoreLoaded || bootStoreFailed || !tabOwned) {
      console.error("monoid.link refused store_put (boot store not loaded, corrupt, or lost tab ownership)");
      return;
    }
    if (nextWrite) {
      nextWrite.state = arg;
      return;
    }
    const write = (nextWrite = { state: arg, parts: changedParts, clears });
    writeChain = writeChain
      .then(async () => {
        if (nextWrite === write) {
          nextWrite = null;
          changedParts = new Map();
        }
        if (write.clears !== clears || !bootStoreLoaded || !tabOwned || bootStoreFailed) return;
        const db = await ensureDb();
        const [count, text] = numbered(write.state);
        const res = await saveEncryptedState(db, TAB_OWNER_ID, crypto.subtle, crypto, text, count, write.parts);
        if (res.ok) {
          write.parts.clear();
        } else {
          if (res.reason === "owner_lost") {
            handleTabTakenOver();
          } else {
            console.error("monoid.link store_put failed", res.error);
            postBridge({ t: "store_put_err", error: res.error || "write failed" });
          }
        }
      })
      .catch((err) => {
        console.error("monoid.link store_put threw", err);
        postBridge({ t: "store_put_err", error: String(err?.message || err || "write failed") });
      })
      .then(() => {
        // (what could not be written goes with the next one, but where that has something newer)
        if (write.clears === clears) for (const [n, part] of write.parts) if (!changedParts.has(n)) changedParts.set(n, part);
      });
    return;
  }
  if (kind === "store_clear") {
    cancelAllHttpTimers();
    cancelWsRetry();
    cancelWsPing();
    cancelWsPong();
    cancelAdmitRetry();
    cancelArmedCopy();
    settlePendingManualCopy(false);
    // (what comes from here on is written after it)
    clears += 1;
    nextWrite = null;
    changedParts = new Map();
    writeChain = writeChain
      .then(async () => {
        // (the chats are another tab's by now)
        if (!tabOwned) {
          postBridge({ t: "store_clear_err", reason: "owner_lost", error: "lost tab ownership" });
          return;
        }
        const openDb = idbPromise ? await idbPromise.catch(() => null) : null;
        idbPromise = null;
        const res = await clearEncryptedStore(indexedDB, openDb);
        if (res.ok) {
          postBridge({ t: "store_clear_ok" });
        } else {
          postBridge({ t: "store_clear_err", reason: res.reason || "error", error: res.error || "clear failed" });
        }
      })
      .catch((err) => {
        postBridge({ t: "store_clear_err", reason: "error", error: String(err?.message || err || "clear threw") });
      });
    return;
  }
  if (kind === "http_timeout_set") {
    const sep = String(arg || "").indexOf(":");
    if (sep <= 0) return;
    const reqId = Number(arg.slice(0, sep)) | 0;
    const delayMs = Math.max(100, Math.min(120000, Number(arg.slice(sep + 1)) | 0 || 15000));
    if (reqId <= 0) return;
    cancelHttpTimer(reqId);
    if (!tabOwned || bootStoreFailed) return;
    const timer = setTimeout(() => {
      httpTimers.delete(reqId);
      if (tabOwned && !bootStoreFailed) {
        postBridge({ t: "http_timeout", req_id: reqId });
      }
    }, delayMs);
    httpTimers.set(reqId, timer);
    return;
  }
  if (kind === "http_timeout_cancel") {
    const raw = String(arg || "").trim();
    if (!raw) {
      cancelAllHttpTimers();
    } else {
      const reqId = Number(raw) | 0;
      if (reqId > 0) cancelHttpTimer(reqId);
    }
    return;
  }
  if (kind === "news") {
    if (tabOwned && !bootStoreFailed && D.visibilityState === "hidden") sayNews(news + 1);
    return;
  }
  if (kind === "request_persist") {
    if (!persistRequested) {
      persistRequested = true;
      try {
        navigator.storage?.persist?.().catch?.(() => {});
      } catch {}
    }
    return;
  }
  if (kind === "ws_retry_after") {
    cancelWsRetry();
    if (!tabOwned) return;
    const delayMs = Math.max(250, Math.min(30000, Number(arg) | 0 || 1000));
    wsRetryTimer = setTimeout(() => {
      wsRetryTimer = 0;
      if (tabOwned) postBridge({ t: "ws_retry" });
    }, delayMs);
    return;
  }
  if (kind === "ws_retry_cancel") {
    cancelWsRetry();
    return;
  }
  if (kind === "ws_ping_arm_next") {
    cancelWsPing();
    if (!tabOwned || bootStoreFailed) return;
    const delayMs = Math.max(100, Math.min(120000, Number(arg) | 0 || 25000));
    wsPingTimer = setTimeout(() => {
      wsPingTimer = 0;
      if (tabOwned && !bootStoreFailed) postBridge({ t: "ws_ping_tick" });
    }, delayMs);
    return;
  }
  if (kind === "ws_ping_stop") {
    cancelWsPing();
    return;
  }
  if (kind === "ws_pong_wait") {
    cancelWsPong();
    if (!tabOwned || bootStoreFailed) return;
    const delayMs = Math.max(100, Math.min(60000, Number(arg) | 0 || 10000));
    wsPongTimer = setTimeout(() => {
      wsPongTimer = 0;
      if (tabOwned && !bootStoreFailed) postBridge({ t: "ws_pong_timeout" });
    }, delayMs);
    return;
  }
  if (kind === "ws_pong_cancel") {
    cancelWsPong();
    return;
  }
  if (kind === "admit_retry_after") {
    cancelAdmitRetry();
    if (!tabOwned) return;
    const delayMs = Math.max(500, Math.min(30000, Number(arg) | 0 || 3000));
    admitRetryTimer = setTimeout(() => {
      admitRetryTimer = 0;
      if (tabOwned) postBridge({ t: "admit_retry" });
    }, delayMs);
    return;
  }
  if (kind === "admit_retry_cancel") {
    cancelAdmitRetry();
    return;
  }
  if (kind === "boot_take_hash") {
    const h = pendingBootHash;
    pendingBootHash = "";
    bootHashConsumed = true;
    if (h.length > 0) {
      runtimeBootHashSent = true;
      bootLinkPending = true;
      setBootOpeningText(i18n.openingLink);
    }
    postBridge({ t: "boot_hash", hash: h });
    return;
  }
  if (kind === "link_open_pending") {
    bootLinkPending = true;
    bootLinkTimedOut = false;
    runtimeBootHashSent = true;
    bootEl?.classList.remove("err");
    bootEl?.setAttribute("role", "status");
    setBootOpeningText(i18n.openingLink);
    startBootLinkTimer();
    return;
  }
  if (kind === "link_open_error") {
    cancelBootLinkTimer();
    bootLinkPending = true;
    bootLinkTimedOut = true;
    if (!bootHidden && !bootStoreFailed && tabOwned) {
      showBootError(i18n.linkSlowTitle, i18n.linkSlowBody);
    }
    return;
  }
  if (kind === "replace_root") {
    if (location.pathname !== "/" || location.search !== "" || location.hash !== "") {
      try {
        history.replaceState(null, "", "/");
      } catch {}
    }
    return;
  }
  if (kind === "copy_arm") {
    armClipboardPromise();
    return;
  }
  if (kind === "copy_cancel") {
    cancelArmedCopy();
    return;
  }
  if (kind === "log_error") {
    console.error(String(arg || ""));
    return;
  }
  if (kind === "open_url") {
    try {
      const u = new URL(arg);
      if (u.protocol === "https:" || u.protocol === "http:") {
        window.open(u.href, "_blank", "noopener,noreferrer");
      }
    } catch {}
    return;
  }
  if (kind === "ready") {
    cancelBootLinkTimer();
    bootLinkPending = false;
    bootLinkTimedOut = false;
    runtimeBootReady = true;
    sayLookedAt();
    maybeHideBoot();
  }
}

function attachWebImports() {
  const imp = rt.imports.pion_rt;
  imp.ml_web_rand_fill = (ptr, len) => {
    const n = Number(len) | 0;
    const p = Number(ptr) >>> 0;
    if (n <= 0 || !p || !globalThis.crypto?.getRandomValues) return 0;
    const mem = rt.getMemory();
    if (!mem) return 0;
    const dst = new Uint8Array(mem.buffer, p, n);
    for (let off = 0; off < n; off += 65536) {
      const end = Math.min(off + 65536, n);
      crypto.getRandomValues(dst.subarray(off, end));
    }
    return 1;
  };
  imp.ml_web_wall_ms = () => Date.now();
  imp.ml_web_viewport_w = () => window.innerWidth | 0;
  imp.ml_web_opened_in_safari = () => (detectOpenedInSafari() ? 1 : 0);
  imp.ml_web_lang = (outPtr, cap) => {
    const p = Number(outPtr) >>> 0;
    const c = Number(cap) | 0;
    const mem = rt.getMemory();
    if (!mem || !p || c <= 0) return 0;
    const bytes = enc.encode(shellLang);
    if (bytes.byteLength >= c) return 0;
    new Uint8Array(mem.buffer, p, bytes.byteLength).set(bytes);
    return bytes.byteLength;
  };
  imp.ml_web_origin = (outPtr, cap) => {
    const p = Number(outPtr) >>> 0;
    const c = Number(cap) | 0;
    const mem = rt.getMemory();
    if (!mem || !p || c <= 0) return 0;
    const bytes = enc.encode(location.origin || "");
    if (bytes.byteLength >= c) return 0;
    new Uint8Array(mem.buffer, p, bytes.byteLength).set(bytes);
    return bytes.byteLength;
  };
  imp.ml_web_op = (kindPtr, kindLen, argPtr, argLen) => {
    const kind = rt.readUtf8(kindPtr, kindLen);
    const arg = rt.readUtf8(argPtr, argLen);
    handleWebOp(kind, arg);
  };
}

let bootHidden = false;
function maybeHideBoot() {
  if (!firstFrameDone || !runtimeBootReady || bootHidden || bootStoreFailed || !bootEl) return;
  bootHidden = true;
  // Wait one frame after runtime readiness so hydrated home/invite pixels paint before fading out `#boot`.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (bootStoreFailed || !bootEl) return;
      bootEl.classList.remove("err");
      if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
        bootEl.remove();
      } else {
        bootEl.classList.add("out");
        bootHideTimer = setTimeout(() => bootEl.remove(), 240);
      }
    });
  });
}

const hb = (Y.__hostBridge = attachHostBridge(rt, {
  onFirstFrame(ms) {
    perf.firstFrameMs = ms;
    perf.navToFirstFrameMs = round2(now());
    perf.memoryMB = getMemMB();
    firstFrameDone = true;
    Y.__invarReady = true;
    delete Y.__bootError;
    Y.removeEventListener("error", onErr);
    Y.removeEventListener("unhandledrejection", onRej);
    setStage("ready");
    maybeHideBoot();
  },
  onFrame() {
    perf.frameCount++;
    perf.frameTimesMs = hb.frameTimes;
    perf.memoryMB = getMemMB();
  },
}));

attachWebImports();

const waitForHost = (timeoutMs = 10_000) => {
  if (Y.__mbhost) return Promise.resolve(Y.__mbhost);
  return new Promise((resolve, reject) => {
    const start = now();
    const tick = () => {
      if (Y.__mbhost) return resolve(Y.__mbhost);
      if (now() - start >= timeoutMs) return reject(new Error("Failed to initialize host.js"));
      setTimeout(tick, 16);
    };
    tick();
  });
};

(async () => {
  await waitForHost();
  Y.__mbhost.clipboardSetThen = clipboardSetThen;
  Y.__mbhost.setBootStage?.(setStage);
  let fontDone = false;
  const fontPromise = Promise.resolve()
    .then(() => Y.__mbhost?.faceAddAsync?.(1, FONT_URL, 0))
    .then(() => { fontDone = true; }, () => { fontDone = true; });
  const mod = await wasmModPromise;
  setStage("compile");
  perf.wasmFetchMs = round2(wasmFetchMs);
  perf.wasmBytes = wasmBytes;
  const ti = now();
  const inst = await W.instantiate(mod, rt.imports);
  perf.compileInstantiateMs = round2(wasmCompileMs + (now() - ti));
  if (!fontDone) {
    setStage("font");
    let timer = 0;
    await Promise.race([fontPromise, new Promise((r) => { timer = setTimeout(r, 180); })]);
    clearTimeout(timer);
  }
  if (!Y.__mbhost) throw new Error("Failed to initialize host.js");
  setStage("start");
  const exports = inst.exports;
  rt.bindExports(exports);
  perf.memoryMB = getMemMB();
  Y.__pionInstance = inst;
  const entry = exports.main || exports._start;
  if (entry) hb.enter(entry, 0, 0n);
})().catch(handleBootError);
