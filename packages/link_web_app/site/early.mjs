// Bundle as a synchronous, external head script. Start both requests in the
// same turn, after removing the invitation, without waiting for the DOM.
import { pickShellLang } from "./locale.mjs";

// Only this closure retains the fragment and the in-flight response while
// a module is loading or being retried. Never put either on window.
let pendingHash = location.hash.slice(1);
if (pendingHash) document.documentElement.classList.add("joining");
if (location.hash || location.search) {
  try { history.replaceState(null, "", location.pathname); } catch {}
}

// Share one fetch with the module. A preload can still cause WebKit to
// request the core twice. The network error is handled when boot awaits it.
const script = document.currentScript;
const core = script.dataset.core;
let request = fetch(core, { credentials: "same-origin" });
request.catch(() => {});

const lang = pickShellLang(navigator);
const [htmlLang, opening, title, again] = __LINK_EARLY__[lang];
document.documentElement.lang = htmlLang;
const url = new URL(script.getAttribute("data-boot-" + lang), script.src);
const parsed = new Promise(resolve => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
let attempts = 0;

async function load() {
  // Register before awaiting the language module, including on manual retry.
  // An invitation hides the editor and would otherwise leave a blank page.
  if (pendingHash) parsed.then(() => {
    document.getElementById("boot-et").textContent = opening;
    document.getElementById("boot").hidden = false;
  });
  let page;
  try {
    page = await import(url.href);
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
      url.search = "?retry=" + ++attempts;
      load();
    };
    return;
  }
  await parsed;
  page.mount(pendingHash, request, core);
  pendingHash = "";
  request = null;
}

load();
