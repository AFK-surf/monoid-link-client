// Bundle as a synchronous, external head script. Start the requests in the
// same turn, after removing the invitation, without waiting for the DOM.
import { pickShellLang } from "./locale.mjs";
import { detectOpenedInSafari, pairingInApp } from "./language.mjs";
import { placeEditor, sendOnEnter, siteControls } from "./first.mjs";

const embedded = pairingInApp(location.pathname, navigator.userAgent, navigator.maxTouchPoints, navigator.platform);

// Only this closure retains the fragment and the in-flight response while
// a module is loading or being retried. Never put either on window.
function consumeLink() {
  const hash = location.hash.slice(1);
  if (location.search || location.hash) {
    try { history.replaceState(null, "", location.pathname); } catch {}
  }
  return hash;
}

// Keep even an empty reply. A fragment on this route is never an invitation.
// Remove the whole address before any download or retry can use it again.
let back = location.pathname === "/signed-in" ? location.search.slice(1) : null;
if (back !== null) {
  try { history.replaceState(null, "", "/"); } catch { location.replace("/"); }
  window.addEventListener("pagehide", () => { back = null; }, { once: true });
}
let pendingHash = embedded || back !== null ? "" : consumeLink();

// On a computer even a bare /pair opens a code. Use the same input mode
// for the first paint, the early fetch and the eventual pairing screen.
const visitsPair = !embedded && location.pathname === "/pair";
const phone = matchMedia("(pointer: coarse)").matches;
const joining = back !== null || !!pendingHash || (visitsPair && !phone);
if (embedded || joining) document.documentElement.classList.add("joining");

// Share one fetch with the module. A preload can still cause WebKit to
// request the core twice. The network error is handled when boot awaits it.
const script = document.currentScript;
const assets = script.dataset;
const controller = new AbortController();
let request = embedded ? null : fetch(assets.core, { signal: controller.signal });
request?.catch(() => {});
// A scan or a computer showing a code needs the matching half immediately.
// An ordinary chat never fetches it here, even when the network is idle.
let pairing;
if (assets.pairCore && visitsPair && joining) {
  pairing = fetch(assets.pairCore, { signal: AbortSignal.timeout?.(15000) });
  pairing.catch(() => {});
}

const lang = pickShellLang(navigator);
const [htmlLang, opening, title, again] = __LINK_EARLY__[lang];
document.documentElement.lang = htmlLang;
const pair = script.getAttribute("data-pair-" + lang);
const source = embedded ? pair : script.getAttribute("data-boot-" + lang);
// The text box can be under a finger while the HTML is still arriving.
// Keep the full-size editor in that case, just as on a tap after mount.
function intoEditor(e) {
  if (e.target.id !== "ime") return;
  document.documentElement.classList.remove("checking");
  const root = document.getElementById("app");
  if (!root.matches(".front, .reserve")) e.target.dataset.touched = "";
}
// The keyboard can start a composition before the module arrives. There
// won't be another compositionstart when the chat takes over the field.
const early = new AbortController();
const { signal } = early;
function composition(e) {
  if (e.type === "compositionstart") intoEditor(e);
  if (e.target.id === "ime") e.target.toggleAttribute("data-composing", e.type === "compositionstart");
}
document.addEventListener("compositionstart", composition, { signal });
document.addEventListener("compositionend", composition, { signal });
// The editor can take a keystroke before the chat module is here.
// Keep the request on that editor. Its text can still change.
function rememberSend(e) {
  const field = e.target;
  if (field.id === "ime" && sendOnEnter(e, field.hasAttribute("data-composing"))) {
    field.toggleAttribute("data-send", !!field.value.trim());
  }
}
document.addEventListener("keydown", rememberSend, { signal });
document.addEventListener("beforeinput", rememberSend, { signal });
document.addEventListener("pointerdown", intoEditor, { signal });
document.addEventListener("input", intoEditor, { signal });
// This script runs in the head. All the controls are in place as soon
// as parsing ends, even if a cached module is already available.
const parsed = new Promise(resolve => document.addEventListener("readystatechange", resolve, { once: true }));
let attempt = 0, pending = 0, first;
async function load(id) {
  // Start loading before the editor exists. An import reports no progress,
  // so the timer below only offers another try.
  pending++;
  const loading = import(id ? source + "?retry=" + id : source).catch(() => null);
  const timer = setTimeout(offer, 8000);
  await parsed;
  const panel = document.getElementById("boot");
  const heading = document.getElementById("boot-et");
  const retry = document.getElementById("boot-r");
  panel.hidden = !joining;
  heading.textContent = joining ? opening : "";
  retry.hidden = true;
  retry.textContent = again;
  panel.className = "";

  async function offer() {
    await parsed;
    // Only the latest attempt can offer a retry while any import is
    // pending. Report a load error only when all of them have failed.
    if (attempt < 0 || (pending && id !== attempt)) return;
    if (!pending) heading.textContent = title;
    panel.className = "err retry";
    panel.hidden = retry.hidden = false;
    retry.onclick = () => load(++attempt);
  }

  const page = await loading;
  clearTimeout(timer);
  pending--;
  if (!page) return offer();
  // The first successful download takes the link and the editor.
  if (attempt < 0) return;
  attempt = -1;
  retry.onclick = null;
  early.abort();
  document.documentElement.classList.remove("checking");
  if (embedded) return page.openElsewhere(lang, /MicroMessenger/i.test(navigator.userAgent));
  if (!first) {
    const words = headlines();
    if (words) first = siteControls(assets.app, words, words);
  }
  page.mount(consumeLink, pendingHash, request, { ...assets, pair },
    pairing, controller, phone, detectOpenedInSafari(), back, first);
  back = null;
  pendingHash = "";
  request = null;
  pairing = null;
}

load(0);

function headlines() {
  const words = document.getElementById("hero")?.dataset.words;
  return words && JSON.parse(words)[lang];
}

// Only a prompt, definite absence can skip the wait for the real,
// all-account read. An older installation need not have left a marker.
async function noDatabase() {
  const start = performance.now();
  try {
    const list = await indexedDB.databases();
    return performance.now() - start <= 100 && Array.isArray(list) &&
      list.every(db => typeof db?.name === "string" && db.name !== __LINK_STORE__);
  } catch {
    return false;
  }
}

// The parser may pause right after the textarea. Don't wait for the other
// controls before laying out the field that a finger can already aim at.
function editorReady() {
  return new Promise(resolve => {
    const observer = new MutationObserver(() => {
      if (document.getElementById("ime")) done();
    });
    function done() { observer.disconnect(); resolve(); }
    observer.observe(document, { subtree: true, childList: true });
    parsed.then(done);
  });
}

// Start the read while the parser is filling in the editor. Its result
// controls visibility only. A warm module or a slow database must not
// change the box that a press is aimed at.
async function firstVisit() {
  const html = document.documentElement;
  let timer;
  const empty = Promise.race([
    noDatabase(),
    new Promise(resolve => { timer = setTimeout(resolve, 100, false); }),
  ]);
  html.classList.add("checking");
  try {
    await editorReady();
    const words = headlines();
    if (!words || attempt || location.hash) return;
    first = placeEditor(words, assets.app, phone, signal);
    if (await empty && !attempt && !location.hash && !document.querySelector("#boot:not([hidden])")) first?.showSite();
  } finally {
    clearTimeout(timer);
    html.classList.remove("checking");
  }
}
if (!joining && location.pathname === "/") firstVisit();
