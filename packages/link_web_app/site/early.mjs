// Bundle as a synchronous, external head script. Start both requests in the
// same turn, after removing the invitation, without waiting for the DOM.
import { pickShellLang } from "./locale.mjs";
import { pairingInApp } from "./language.mjs";

const embedded = pairingInApp(location.pathname, navigator.userAgent);

// Only this closure retains the fragment and the in-flight response while
// a module is loading or being retried. Never put either on window.
let pendingHash = embedded ? "" : location.hash.slice(1);
if (embedded || pendingHash) document.documentElement.classList.add("joining");
if (!embedded && (location.hash || location.search)) {
  try { history.replaceState(null, "", location.pathname); } catch {}
}

// Share one fetch with the module. A preload can still cause WebKit to
// request the core twice. The network error is handled when boot awaits it.
let request = embedded ? null : fetch(__LINK_WASM__, { credentials: "same-origin" });
request?.catch(() => {});

const lang = pickShellLang(navigator);
const url = new URL(embedded ? "pair.mjs" : "boot-" + lang + ".mjs", document.currentScript.src);
const parsed = new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
let attempts = 0;

async function load() {
  let page;
  try {
    page = await import(url.href);
  } catch {
    // A module load failure may be cached for this document. Keep both the
    // pending invitation and anything already typed across a manual retry.
    await parsed;
    const panel = document.getElementById("boot");
    const retry = document.getElementById("boot-r");
    const [title, again] = __LINK_RETRY__[lang];
    document.getElementById("boot-et").textContent = title;
    panel.className = "err retry";
    panel.hidden = retry.hidden = false;
    retry.textContent = again;
    retry.onclick = () => {
      retry.onclick = null;
      panel.hidden = true;
      url.search = "?retry=" + ++attempts;
      load();
    };
    return;
  }
  await parsed;
  if (embedded) return page.openElsewhere(lang, /MicroMessenger/i.test(navigator.userAgent));
  page.mount(pendingHash, request);
  pendingHash = "";
  request = null;
}

load();
