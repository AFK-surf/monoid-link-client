// Shown by a phone's browser at the end of signing in for the app, where the phone did not open the app by itself. The page
// hands the app what stands in the address: once by itself, and at each press. That is of use to nobody but the app that asked
// for it, and is kept nowhere.
import { pickShellLang } from "./locale.mjs";

const [htmlLang, done, failed, back] = __LINK_SIGNED_IN__[pickShellLang(navigator)];
const asked = new URLSearchParams(location.search);
const opensApp = () => {
  location.href = "intent://monoid.link/app/signed-in" + location.search + "#Intent;scheme=https;package=surf.afk.monoidlink;end";
};
document.documentElement.lang = htmlLang;
document.getElementById("boot-et").textContent = asked.has("code") ? done : failed;
const button = document.getElementById("boot-r");
button.textContent = back;
button.onclick = opensApp;
document.getElementById("boot").hidden = false;
// (not where the browser only shows an old tab again)
if (performance.getEntriesByType("navigation")[0]?.type === "navigate") opensApp();
