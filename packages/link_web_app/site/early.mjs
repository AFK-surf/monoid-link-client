// Bundle as a synchronous, external head script. Start the requests in the
// same turn, after removing the invitation, without waiting for the DOM.
import { pickShellLang } from "./locale.mjs";
import { detectOpenedInSafari, pairingInApp } from "./language.mjs";
import { fillSiteFooter, placeEditor, placeReturning, releaseReturningControls, sendOnEnter, siteControls } from "./first.mjs";
import { readLayoutHint } from "./layout.mjs";

// A sign-in reply becomes "/" when its address is cleared. Only a
// navigation to the home page can skip waiting for a full restore.
const route = location.pathname;
const embedded = pairingInApp(route, navigator.userAgent, navigator.maxTouchPoints, navigator.platform);

// Only this closure retains the fragment and the in-flight response while
// a module is loading or being retried. Never put either on window.
function consumeLink() {
  const hash = location.hash.slice(1);
  if (location.search || location.hash) {
    // Always wipe `#call=` / `#call-room=` handoff links to root `/` immediately.
    const next = /^(?:call|call-room)=/.test(hash) ? "/" : location.pathname;
    try { history.replaceState(null, "", next); } catch { try { location.hash = ""; } catch {} }
  }
  return hash;
}

// Keep even an empty reply. A fragment on this route is never an invitation.
// Remove the whole address before any download or retry can use it again.
let back = route === "/signed-in" ? location.search.slice(1) : null;
if (back !== null) {
  try { history.replaceState(null, "", "/"); } catch { location.replace("/"); }
  window.addEventListener("pagehide", () => { back = null; }, { once: true });
}
let pendingHash = embedded || back !== null ? "" : consumeLink();

// Start the storage check just after consuming the address. It can run
// alongside the first media query, requests and editor setup.
const layoutHint = route === "/" && !pendingHash && !embedded && back === null ? readLayoutHint() : null;
let returning = !!layoutHint?.hasRooms;
if (returning) {
  document.documentElement.classList.remove("starting");
  document.documentElement.classList.add("returning");
  if (layoutHint.collapsed) document.documentElement.classList.add("sidebar-collapsed");
}
const listing = route === "/" && !pendingHash ? noDatabase() : null;

// On a computer even a bare /pair opens a code. Use the same input mode
// for the first paint, the early fetch and the eventual pairing screen.
const visitsPair = !embedded && route === "/pair";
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
const [htmlLang, opening, title, again] = JSON.parse(assets.early)[lang];
document.documentElement.lang = htmlLang;
const pair = script.getAttribute("data-pair-" + lang);
// The text box can be under a finger while the HTML is still arriving.
// Keep the full-size editor in that case, just as on a tap after mount.
function intoEditor(e) {
  if (e.target.id !== "ime") return;
  document.documentElement.classList.remove("checking");
  const root = document.getElementById("app");
  if (!returning && !root.matches(".front, .reserve")) e.target.dataset.touched = "";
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
// Before stylesheets arrive, move focus on the first printable or IME key
// so the browser delivers that keystroke straight into the composer without
// paying a focus cost on idle opens. Keep it alive if a cached module mounts
// before the first frame, and remove it once the first frame runs so Space
// scrolling works normally afterward.
function focusOnKey(e) {
  if (joining || embedded || location.hash || document.activeElement !== document.body ||
      e.ctrlKey || e.metaKey || e.altKey || !(e.key?.length === 1 || e.key === "Process")) return;
  const editor = document.getElementById("ime");
  if (editor?.autofocus && !document.querySelector("#boot:not([hidden]), #tab-lock:not([hidden])")) {
    editor.focus({ preventScroll: true });
  }
}
document.addEventListener("keydown", focusOnKey, true);
requestAnimationFrame(() => document.removeEventListener("keydown", focusOnKey, true));
document.addEventListener("keydown", rememberSend, { signal });
document.addEventListener("beforeinput", rememberSend, { signal });
document.addEventListener("pointerdown", intoEditor, { signal });
document.addEventListener("input", intoEditor, { signal });
// This script runs in the head. All the controls are in place as soon
// as parsing ends, even if a cached module is already available.
const parsed = new Promise(resolve => document.addEventListener("readystatechange", resolve, { once: true }));
// Only the embedded pairing handoff can skip the chat. Each part belongs
// to this document. Keep it even if a different download needs a retry.
const page = { url: embedded ? pair : assets.room, pending: 0 };
const labels = { url: script.getAttribute("data-boot-" + lang), pending: 0 };
const files = embedded ? [page] : [page, labels];

let attempt = 0, first;
async function load(id) {
  // Start the requests in the head, before the editor exists.
  const missing = files.filter(file => !file.loaded);
  const requests = missing.map(file => {
    file.pending++;
    const url = id ? file.url + "?retry=" + id : file.url;
    return import(url).catch(() => null);
  });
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
    // A slow import cannot be cancelled. A late reply can still help
    // until some required file has no way to arrive.
    const failed = files.some(file => !file.loaded && !file.pending);
    if (attempt < 0 || (!failed && id !== attempt)) return;
    if (failed) heading.textContent = title;
    panel.className = "err retry";
    panel.hidden = retry.hidden = false;
    retry.onclick = () => {
      retry.onclick = null;
      load(++attempt);
    };
  }

  await Promise.all(requests.map(async (request, index) => {
    const file = missing[index], part = await request;
    file.pending--;
    if (file.loaded) return;
    if (!part) return offer();
    file.loaded = part;
    if (files.every(file => file.loaded)) start(retry);
  }));
  clearTimeout(timer);
}

function start(retry) {
  // Cached modules can beat both the first frame and the database list.
  // Leave the field where an empty restore will put it, even then.
  if (!returning && document.documentElement.classList.contains("checking")) reserveEditor();
  attempt = -1;
  retry.onclick = null;
  early.abort();
  document.documentElement.classList.remove("checking");
  if (embedded) return page.loaded.openElsewhere(lang, /MicroMessenger/i.test(navigator.userAgent));
  if (!first) {
    const words = headlines();
    if (words) first = siteControls(assets.app, words, words);
  }
  page.loaded.mount(labels.loaded.default, consumeLink, pendingHash, request, { ...assets, pair },
    pairing, controller, phone, detectOpenedInSafari(), back, first);
  back = null;
  pendingHash = "";
  request = null;
  pairing = null;
}

function headlines() {
  const words = document.getElementById("hero")?.dataset.words;
  return words && JSON.parse(words)[lang];
}

// Only a definite absence can skip the wait for the real, all-account
// read. An older installation need not have left a marker.
async function noDatabase() {
  try {
    const list = await indexedDB.databases();
    return Array.isArray(list) && list.every(db => typeof db?.name === "string" && db.name !== __LINK_STORE__);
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

function reserveEditor() {
  if (returning || first || attempt || location.hash) return;
  const words = headlines();
  if (words) first = placeEditor(words, assets.app, phone, signal);
}

function revealSite() {
  if (!returning && !attempt && !location.hash && !document.querySelector("#boot:not([hidden])")) {
    first?.showSite();
    parsed.then(() => {
      const app = document.getElementById("app"), footer = document.getElementById("site");
      const words = headlines();
      if (footer && app?.classList.contains("front") && footer.hidden) {
        if (words) fillSiteFooter(words);
        footer.inert = true;
        footer.hidden = false;
      }
    });
  }
}

async function returningVisit() {
  const emptyCheck = listing?.then(async ok => {
    if (!ok || attempt < 0 || location.hash || !returning) return;
    await editorReady();
    if (attempt < 0 || location.hash || !returning) return;
    returning = false;
    document.documentElement.classList.remove("returning", "sidebar-collapsed");
    document.documentElement.classList.add("starting");
    releaseReturningControls();
    const list = document.getElementById("chat-list");
    if (list?.open) list.close();
    document.getElementById("conversation")?.classList.remove("blank");
    const title = document.getElementById("blank-title");
    if (title) title.hidden = true;
    reserveEditor();
    revealSite();
  });
  await editorReady();
  if (!returning || attempt || location.hash) { await emptyCheck; return; }
  const words = headlines();
  if (words) placeReturning(words, layoutHint.collapsed);
  await parsed;
  if (!returning || attempt || location.hash) { await emptyCheck; return; }
  if (words) placeReturning(words, layoutHint.collapsed);
}

// Give the database list a chance to arrive before laying out the
// controls. A slow read may hide the title but never delays a frame.
async function firstVisit() {
  const html = document.documentElement;
  let timer;
  const empty = Promise.race([
    listing,
    new Promise(resolve => { timer = setTimeout(resolve, 100, false); }),
  ]);
  html.classList.add("checking");
  try {
    await editorReady();
    if (attempt || location.hash) return;
    const frame = requestAnimationFrame(reserveEditor);
    const show = await empty;
    cancelAnimationFrame(frame);
    if (attempt || location.hash) return;
    reserveEditor();
    if (show) revealSite();
    else listing.then(ok => { if (ok) revealSite(); });
    const editor = document.getElementById("ime");
    if (editor?.autofocus && document.activeElement === document.body &&
        !attempt && !location.hash && !document.querySelector("#boot:not([hidden])")) {
      editor.focus({ preventScroll: true });
    }
  } finally {
    clearTimeout(timer);
    html.classList.remove("checking");
  }
}
if (returning) returningVisit();
else if (listing) firstVisit();
load(0);
