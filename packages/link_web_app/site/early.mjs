// Bundle as a synchronous, external head script. Start the requests in the
// same turn, after removing the invitation, without waiting for the DOM.
import { pickShellLang } from "./locale.mjs";
import { detectOpenedInSafari, pairingInApp } from "./language.mjs";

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
  if (e.target.id === "ime" && (e.pointerType === "touch" || e.pointerType === "pen")) e.target.dataset.touched = "";
}
document.addEventListener("pointerdown", intoEditor);
const parsed = new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
let attempt = 0, pending = 0;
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
  document.removeEventListener("pointerdown", intoEditor);
  if (embedded) return page.openElsewhere(lang, /MicroMessenger/i.test(navigator.userAgent));
  page.mount(consumeLink, pendingHash, request, { ...assets, pair },
    pairing, controller, phone, detectOpenedInSafari(), back);
  back = null;
  pendingHash = "";
  request = null;
  pairing = null;
}

load(0);
