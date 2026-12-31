import { trackClicks } from "./confirmation.mjs";
import { appLinks } from "./app-link.mjs";

const get = id => document.getElementById(id);

// Wire this once. The chat module can arrive between a press and a release.
export function siteControls(app, words, w) {
  // Parse both labels before the editor so even a response paused at
  // </textarea> can reserve wrapped buttons. Keep the editor first in
  // the tab order without moving the field that may already have focus.
  get("ime").after(get("home-actions"));
  const download = appLinks(app, w, words);
  let clicks;
  function header() {
    if (clicks) return clicks;
    clicks = trackClicks(get("site-bar"));
    const link = get("site-app");
    link.textContent = w.download;
    download?.(link);
    get("mark").onclick = e => {
      e.preventDefault();
      get("ime").focus();
    };
    return clicks;
  }
  return { words, download, header, trackClicks, sendOnEnter };
}

// The same editor accepts Return before and after the chat takes over.
// Some phone keyboards send a paragraph break without an Enter key.
export function sendOnEnter(e, composing) {
  const choosing = composing || e.isComposing;
  if (e.type === "keydown") {
    if (e.key !== "Enter" || e.shiftKey || e.keyCode === 229) return false;
  } else {
    if (!e.cancelable) return false;
    if (e.inputType !== "insertParagraph" && !(choosing && e.inputType === "insertLineBreak")) return false;
  }
  e.preventDefault();
  return !choosing && !e.repeat;
}

// The HTML already contains the actual header and editor. Fill those in
// before uncovering them. Never open a store or construct a second editor.
export function placeEditor(w, app, phone, signal) {
  const editor = get("ime");
  if (editor.hasAttribute("data-touched")) return;
  const mobile = matchMedia("(max-width: 767px)").matches;
  const hero = get("hero"), bar = get("site-bar"), root = get("app");
  for (const node of document.querySelectorAll("#hero [data-site]")) {
    node.textContent = w[node.dataset.site];
  }
  get("home-ai").querySelector("span").textContent = w.bring;
  get("home-invite").querySelector("span").textContent = mobile ? w.inviteShort : w.invite;
  editor.placeholder = mobile ? w.firstLine : w.draft;
  editor.setAttribute("aria-label", w.message);
  get("send")?.setAttribute("aria-label", w.send);
  root.classList.add("reserve");
  // Some devices do not autofocus an editor. If storage is still
  // undecided, the editor may be the only thing to see. Put it in view
  // before the first paint, even at twice the normal font size.
  const field = new ResizeObserver(() => {
    field.disconnect();
    if (root.classList.contains("reserve") && !document.body.scrollTop && document.activeElement === document.body) {
      editor.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  });
  field.observe(editor);
  const actions = siteControls(app, w, w);
  editor.addEventListener("click", e => {
    if (e.pointerType === "touch" || e.pointerType === "pen" || (!e.pointerType && phone)) {
      editor.dataset.touched = "";
      hero.hidden = bar.hidden = true;
      root.classList.remove("front", "reserve");
    }
  }, { signal });
  actions.showSite = () => {
    if (!root.classList.replace("reserve", "front")) return;
    actions.header();
    hero.hidden = bar.hidden = false;
    // At large sizes autofocus can scroll past the headline while the
    // editor is still hidden. Keep the position of an actual press or
    // keystroke. If storage needs opening, leave the editor in view.
    if (document.documentElement.classList.contains("checking")) {
      document.body.scrollTop = 0;
      if (editor.autofocus && document.activeElement === document.body) editor.focus({ preventScroll: true });
    }
  };
  return actions;
}
