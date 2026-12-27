// Bundle as a synchronous, external head script. Start the requests in the
// same turn, after removing the invitation, without waiting for the DOM.
import { pickShellLang } from "./locale.mjs";
import { pairingInApp } from "./language.mjs";

const embedded = pairingInApp(location.pathname, navigator.userAgent, navigator.maxTouchPoints, navigator.platform);

// Only this closure retains the fragment and the in-flight response while
// a module is loading or being retried. Never put either on window.
let pendingHash = embedded ? "" : location.hash.slice(1);
if (embedded || pendingHash) document.documentElement.classList.add("joining");
if (!embedded && (location.hash || location.search)) {
  try { history.replaceState(null, "", location.pathname); } catch {}
}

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
if (!embedded && assets.pairCore && location.pathname === "/pair" &&
    (pendingHash || !matchMedia("(pointer: coarse)").matches)) {
  pairing = fetch(assets.pairCore, { signal: AbortSignal.timeout?.(15000) });
  pairing.catch(() => {});
}

const lang = pickShellLang(navigator);
const [htmlLang, opening, title, again] = __LINK_EARLY__[lang];
document.documentElement.lang = htmlLang;
const pair = script.getAttribute("data-pair-" + lang);
const source = embedded ? pair : script.getAttribute("data-boot-" + lang);
const parsed = new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
async function load(attempt = 0) {
  // Register before awaiting the language module, including on manual retry.
  // An invitation hides the editor and would otherwise leave a blank page.
  if (pendingHash) parsed.then(() => {
    document.getElementById("boot-et").textContent = opening;
    document.getElementById("boot").hidden = false;
  });
  let page;
  try {
    page = await import(attempt ? source + "?retry=" + attempt : source);
  } catch {
    // A module load failure may be cached for this document. Keep both the
    // pending invitation and anything already typed across a manual retry.
    await parsed;
    const panel = document.getElementById("boot");
    const retry = document.getElementById("boot-r");
    document.getElementById("boot-et").textContent = title;
    panel.className = "err retry";
    panel.hidden = retry.hidden = false;
    retry.textContent = again;
    retry.onclick = () => {
      retry.onclick = null;
      panel.className = "";
      panel.hidden = retry.hidden = true;
      load(attempt + 1);
    };
    return;
  }
  await parsed;
  if (embedded) return page.openElsewhere(lang, /MicroMessenger/i.test(navigator.userAgent));
  page.mount(pendingHash, request, { ...assets, pair }, pairing, controller);
  pendingHash = "";
  request = null;
  pairing = null;
}

load();
