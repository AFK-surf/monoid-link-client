import { trackClicks } from "./confirmation.mjs";
import { appLinks } from "./app-link.mjs";

const get = id => document.getElementById(id);

export function fillSiteFooter(w) {
  const privacy = get("site-privacy");
  if (privacy && w.privacy) privacy.textContent = w.privacy;
  const source = get("source");
  if (source && w.source) source.textContent = w.source;
}

export function releaseReturningControls() {
  for (const id of ["chat-bar", "home-actions", "chat-list"]) {
    const node = get(id);
    if (node) node.inert = false;
  }
}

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
    if (root.classList.contains("reserve") && !editor.hasAttribute("data-touched") && !document.body.scrollTop &&
        (document.activeElement === document.body || document.activeElement === editor)) {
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
    const footer = get("site");
    if (footer) {
      fillSiteFooter(w);
      footer.inert = true;
      footer.hidden = false;
    }
    // At large sizes autofocus can scroll past the headline while the
    // editor is still hidden. Keep the position of an actual press or
    // keystroke. If storage needs opening, leave the editor in view.
    if (document.documentElement.classList.contains("checking")) {
      document.body.scrollTop = 0;
    }
  };
  return actions;
}

// Lay out the blank new-chat skeleton for returning users with existing rooms
// so frame 0 matches ready() with zero background, sidebar, or composer jump.
export function placeReturning(w, collapsed) {
  const editor = get("ime");
  if (!editor) return;
  const actions = get("home-actions");
  if (actions) editor.after(actions);
  for (const id of ["chat-bar", "home-actions", "chat-list"]) {
    const node = get(id);
    if (node) node.inert = true;
  }
  const mobile = matchMedia("(max-width: 767px)").matches;
  const conv = get("conversation");
  const title = get("blank-title");
  if (conv) conv.classList.add("blank");
  if (title) {
    title.textContent = w.newChat;
    title.hidden = false;
  }
  const aiSpan = get("home-ai")?.querySelector("span");
  if (aiSpan) aiSpan.textContent = w.bring;
  const invSpan = get("home-invite")?.querySelector("span");
  if (invSpan) invSpan.textContent = mobile ? w.inviteShort : w.invite;
  editor.placeholder = mobile ? w.firstLine : w.draft;
  editor.setAttribute("aria-label", w.message);
  get("send")?.setAttribute("aria-label", w.send);
  const listBrand = get("list-brand");
  if (listBrand) {
    const img = listBrand.firstElementChild;
    if (img && !img.getAttribute("src")) {
      const src = get("mark")?.firstElementChild?.getAttribute("src") || img.dataset.src;
      if (src) img.src = src;
    }
    listBrand.hidden = false;
  }
  const listTitle = get("list-title");
  if (listTitle) listTitle.textContent = w.history;
  const listNewSpan = get("list-new")?.querySelector("span");
  if (listNewSpan) listNewSpan.textContent = w.newChat;
  const profileSpan = get("profile")?.querySelector("span");
  if (profileSpan) profileSpan.textContent = w.me;
  const list = get("chat-list");
  const tall = window.innerHeight >= 10 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
  if (list && !mobile && !collapsed && tall && !list.open) {
    list.open = true;
  }
}
