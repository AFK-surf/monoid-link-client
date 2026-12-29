import { trackClicks } from "./confirmation.mjs";
import { appLinks } from "./app-link.mjs";

const get = id => document.getElementById(id);

// Wire the header and the tabs only once. The rest of the site can arrive
// between a press and a release, or after a choice has already been made.
function controls(copy, w, download) {
  const bar = get("site-bar"), list = get("use-tabs"), tabs = [...list.children];
  const clicks = trackClicks(bar);
  if (download) {
    const link = get("site-app");
    link.textContent = w.download;
    download(link);
  }
  const motion = () => matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  get("mark").onclick = e => {
    e.preventDefault();
    document.body.scrollTo({ top: 0, behavior: motion() });
  };
  let requested;
  function go(button) {
    const target = get(button.dataset.to);
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: motion(), block: "start" });
  }
  for (const b of bar.querySelectorAll("[data-to]")) b.onclick = () => {
    if (get("site")?.hidden === false) return go(b);
    requested = b;
    b.focus({ preventScroll: true });
  };

  let current, change;
  function mark() {
    const tab = tabs[current];
    // Measure before moving the indicator. The tabs inherit both properties.
    const left = tab.offsetLeft, width = tab.offsetWidth;
    list.classList.toggle("wrap", tabs[0].offsetTop !== tabs.at(-1).offsetTop);
    list.style.setProperty("--from", left + "px");
    list.style.setProperty("--wide", width + "px");
  }
  function pick(i, focus) {
    if (current != null) list.classList.add("picked");
    current = i;
    get("example").setAttribute("aria-labelledby", tabs[i].id);
    for (const [k, tab] of tabs.entries()) {
      tab.setAttribute("aria-selected", String(k === i));
      tab.tabIndex = k === i ? 0 : -1;
    }
    if (focus) tabs[i].focus();
    // ResizeObserver measures the first choice before paint. Avoid
    // laying out an incomplete page or measuring unstyled buttons.
    if (list.classList.contains("picked")) mark();
    change?.(i);
  }
  list.setAttribute("aria-label", w.example);
  tabs.forEach((tab, i) => {
    tab.id = "use-" + i;
    if (tab.textContent !== copy.tabs[i]) tab.textContent = copy.tabs[i];
    tab.setAttribute("aria-controls", "example");
    tab.onclick = () => pick(i);
    tab.onkeydown = e => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      const edge = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
      if (!step && edge == null) return;
      e.preventDefault();
      pick(edge ?? (i + step + tabs.length) % tabs.length, true);
    };
  });
  pick(0);
  return {
    startPress: clicks.start,
    mark,
    attach(select) {
      change = select;
      select(current, true);
    },
    show() {
      if (requested && requested === document.activeElement) go(requested);
      requested = null;
    },
  };
}

// The published page passes these from its head script to the selected
// language module. A standalone chat can mount them directly instead.
export function siteControls(app, copy, w) {
  const download = appLinks(app, w, copy);
  // Do not install the tab and header handlers just to restore a chat.
  let header;
  return { words: copy, download, get header() { return header ??= controls(copy, w, download); } };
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
  for (const [i, tab] of [...get("use-tabs").children].entries()) tab.textContent = w.tabs[i];

  // Starting keeps the actions hidden until they can work. Reserve the
  // same space as the live controls, including when a caption wraps.
  const invite = get("invite"), ai = get("copy-ai"), hint = get("ai-hint");
  get("example-mark").textContent = w.example;
  invite.querySelector("span").textContent = w.inviteShort;
  invite.lastElementChild.textContent = mobile ? w.linkAgain : w.linkOut;
  invite.dataset.caption = mobile ? w.copyAgain : w.sent;
  ai.lastElementChild.textContent = ai.dataset.caption = w.bring;
  ai.dataset.again = mobile ? w.aiAgain : w.copyAgain;
  hint.firstElementChild.textContent = hint.dataset.tip = w.bringHint;
  hint.classList.add("tip");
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
    for (const node of bar.querySelectorAll("nav [data-site]")) node.textContent = w[node.dataset.site];
    hero.hidden = bar.hidden = false;
    // The stylesheet downloads alongside this script. Size the indicator
    // with the actual fonts and padding, also on an early rotation.
    const seen = new ResizeObserver(actions.header.mark);
    seen.observe(get("use-tabs"));
    signal.addEventListener("abort", () => seen.disconnect(), { once: true });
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
