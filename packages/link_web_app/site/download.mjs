// The page at /app has a part for each kind of device. Only the one for this device stays.
import { deviceKind, inAppBrowser } from "./language.mjs";
import { pickShellLang } from "./locale.mjs";
import { downloadWords } from "./download-words.mjs";

const lang = pickShellLang(navigator);
const words = downloadWords(lang);
const kind = deviceKind(navigator.userAgent, navigator.maxTouchPoints, navigator.platform,
  matchMedia("(pointer: coarse)").matches);
const page = document.getElementById("download");

document.documentElement.lang = lang;
for (const part of page.querySelectorAll("section")) if (part.id !== kind) part.remove();
if (!inAppBrowser(navigator.userAgent)) page.querySelector('[data-word="browser"]')?.remove();
for (const node of page.querySelectorAll("[data-word]")) node.textContent = words[node.dataset.word];
// Only a computer asks for the code. The address below it can be read without it.
const code = page.querySelector("[data-src]");
if (code) {
  code.alt = words.code;
  code.src = code.dataset.src;
}
document.getElementById("stay").onclick = event => {
  // The chat that opened this tab still has what was typed there. A second one would take the chats over from it.
  const chat = window.opener;
  if (!chat || chat.closed) return;
  try {
    if (!chat.document.getElementById("app")) return;
  } catch {
    // The other tab has since left the site.
    return;
  }
  window.close();
  if (window.closed) event.preventDefault();
};
page.hidden = false;
