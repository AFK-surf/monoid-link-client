import { mountMessages } from "./messages.mjs";
import { siteWords } from "./site-words.mjs";
import { trackClicks } from "./confirmation.mjs";

const said = (author, body, mine = false, agent = true) => ({ author, body, mine, agent });

// What surrounds the app on the first page, and the examples in its window.
// They are drawn by what draws the real chats, so they are what one gets.
export function mountSite({ site, root, mobile, w, lang, download, back, pair, privacy, profile, start }) {
  const byId = id => document.getElementById(id);
  const bar = byId("site-bar"), hero = byId("hero"), scroller = document.body;
  const copy = siteWords(lang);
  for (const node of document.querySelectorAll("[data-site]")) node.textContent = copy[node.dataset.site];
  for (const node of document.querySelectorAll("[data-chat]")) node.textContent = w[node.dataset.chat];
  trackClicks(bar);
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  // Both AIs are there, as in the header of a real chat.
  const mine = { link_id: "mine", owner_is_me: true }, theirs = { link_id: "theirs" };
  const room = { mine: [mine], theirs: [theirs], aiNow: new Map([["mine", "Listens"], ["theirs", "Listens"]]) };

  const chats = examples(w, copy.examples);
  const example = byId("example");
  // A tab describes the complete conversation, even while the visual
  // example is playing, with no live regions or interactive chat actions.
  const transcript = document.createElement("span");
  transcript.className = "transcript";
  const picture = document.createElement("div");
  picture.inert = true;
  example.replaceChildren(transcript, picture);
  const window_ = mountMessages({ root: picture, lang, words: w, send() {}, copy: async () => false, unfold() {} });
  let current = 0, told = [], revision = 0, timer, played = false;
  function add({ author, body, mine, agent }) {
    told.push({ channel_id: "example", seq: String(told.length + 1), row: "0", note: { t: "Said", a: [] },
      shown_body: body, author, mine, agent, sent_at_ms: String(Date.now()) });
  }
  function show(working, from) {
    window_.show({ id: "example" + current, messages: from ? told.slice(from) : told, revision, unsent: [], me: w.me, peer: w.peer, online: true, ended: false,
      phone: mobile.matches, split: root.clientWidth >= 1000, folded: false, inviting: false, hasAgents: true, canTell: false, status: null,
      working: working ? [{ link: working.mine ? mine : theirs, author: working.author }] : [] }, true);
  }
  // In a low window the earlier turns step back whole. None is cut in half under the bar.
  function draw(working) {
    // At most five rows. Fit them in the same paint as the new example.
    // Always leave the last two turns. At larger font sizes let the page grow.
    root.style.removeProperty("--turns");
    let from = 0;
    for (;;) {
      show(working, from);
      const rows = example.querySelector(".msg-center .msg-scroll"), first = rows.querySelector(".msg-row");
      if (!first) return;
      const clipped = rows.getBoundingClientRect().top - first.getBoundingClientRect().top -
        parseFloat(getComputedStyle(first).paddingTop);
      // At double size the author’s glyphs can extend a pixel above the line box.
      if (clipped <= -1) return;
      if (told.length - from <= 2) {
        root.style.setProperty("--turns", Math.ceil(rows.scrollHeight) + "px");
        return;
      }
      from++;
      revision++;
    }
  }
  // The first example is told turn by turn, once. The others are there at once.
  function play(i = 0) {
    const turns = chats[current];
    clearTimeout(timer);
    if (!i) { told = []; revision++; }
    if (still.matches || played) {
      for (const turn of turns.slice(i)) add(turn);
      draw();
      played = true;
      return;
    }
    if (i === turns.length) { played = true; draw(); return; }
    const turn = turns[i];
    draw(turn.agent && turn);
    timer = setTimeout(() => {
      add(turn);
      draw();
      timer = setTimeout(() => play(i + 1), turn.agent ? 240 : 640);
    }, turn.agent ? 800 : 640);
  }

  const tabs = [...byId("use-tabs").children];
  function mark() {
    const tab = tabs[current], line = tab.parentNode.style;
    tab.parentNode.classList.toggle("wrap", tabs[0].offsetTop !== tabs.at(-1).offsetTop);
    line.setProperty("--from", tab.offsetLeft + "px");
    line.setProperty("--wide", tab.offsetWidth + "px");
  }
  function pick(i, focus) {
    current = i;
    example.setAttribute("aria-labelledby", tabs[i].id);
    transcript.textContent = chats[i].map(m => m.author + " — " + m.body).join("\n");
    for (const [k, tab] of tabs.entries()) {
      tab.setAttribute("aria-selected", String(k === i));
      tab.tabIndex = k === i ? 0 : -1;
    }
    if (focus) tabs[i].focus();
    mark();
  }
  byId("use-tabs").setAttribute("aria-label", w.example);
  tabs.forEach((tab, i) => {
    tab.id = "use-" + i;
    tab.textContent = copy.tabs[i];
    tab.setAttribute("aria-controls", example.id);
    tab.onclick = () => { played = true; pick(i); play(); };
    tab.onkeydown = e => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      const edge = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
      if (!step && edge == null) return;
      e.preventDefault();
      played = true;
      pick(edge ?? (i + step + tabs.length) % tabs.length, true);
      play();
    };
  });
  pick(0);

  const seen = new ResizeObserver(() => {
    if (root.hidden || !root.classList.contains("front")) return;
    mark();
    if (!told.length) return;
    revision++;
    draw();
  });

  // The server's side of the picture begins where the finger is.
  const veil = byId("veil"), slide = veil.querySelector("input");
  slide.setAttribute("aria-label", copy.slider);
  slide.oninput = () => {
    veil.style.setProperty("--at", slide.value / 100);
    slide.setAttribute("aria-valuetext", copy.plain + " " + slide.value + "% · " + copy.cipher + " " + (100 - slide.value) + "%");
  };
  slide.oninput();

  function go(target) {
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: still.matches ? "instant" : "smooth", block: "start" });
  }
  // The address stays free of anchors. A fragment here would open an invitation.
  for (const b of document.querySelectorAll("[data-to]")) b.onclick = () => go(byId(b.dataset.to));
  byId("mark").onclick = e => {
    e.preventDefault();
    scroller.scrollTo({ top: 0, behavior: still.matches ? "instant" : "smooth" });
  };
  byId("site-chats").onclick = back;
  byId("site-profile").onclick = profile;
  byId("how-ai").onclick = e => start(true, e.currentTarget.closest("article"));
  byId("how-invite").onclick = e => start(false, e.currentTarget.closest("article"));
  byId("site-privacy").onclick = privacy;
  for (const b of document.querySelectorAll("[data-pair]")) {
    b.textContent = matchMedia("(pointer: coarse)").matches ? w.fromComputer : w.fromPhone;
    b.onclick = pair;
  }
  if (download) {
    download(byId("site-app"));
    const section = byId("app-get");
    section.hidden = false;
    download(section.querySelector(".solid"));
    deferScreens(section, lang);
  }
  scroller.addEventListener("scroll", () => bar.classList.toggle("over", scroller.scrollTop > 8), { passive: true });

  let shown = false;
  return {
    room, sign: byId("site-sign"), retrieve: site.querySelector("[data-pair]"),
    show(front, hasChats, hasProfile, canPair) {
      byId("site-chats").hidden = !hasChats;
      byId("site-profile").hidden = !hasProfile || hasChats;
      site.querySelector("[data-pair]").disabled = !canPair;
      if (front === shown) return;
      shown = front;
      scroller.scrollTop = 0;
      bar.hidden = hero.hidden = site.hidden = !front;
      // A low window would scroll down to the editor, which has the focus from the start.
      if (front) {
        mark();
        play();
        seen.observe(example);
        seen.observe(byId("use-tabs"));
      } else {
        clearTimeout(timer);
        seen.disconnect();
        window_.hide();
        played = true;
        root.style.removeProperty("--turns");
      }
    },
  };
}

// Native lazy loading may start more than a screen away. Don't give the
// browser a URL until this particular picture reaches the viewport.
function deferScreens(section, lang) {
  function load(el) {
    const img = el.querySelector("img");
    if (el.dataset.screen) {
      const prefix = "data-" + lang.toLowerCase() + "-" + el.dataset.screen + "-";
      const dark = section.getAttribute(prefix + "dark"), light = section.getAttribute(prefix + "light");
      if (!dark || !light) return;
      el.querySelector("source").srcset = dark;
      img.src = light;
    } else if (section.dataset.code) img.src = section.dataset.code;
  }
  const visible = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      visible.unobserve(entry.target);
      load(entry.target.parentElement);
    }
  });
  for (const img of section.querySelectorAll("img")) visible.observe(img);
}

function examples(w, [api, issue, handoff]) {
  const me = body => said(w.myAI, body, true), you = body => said(w.peerAI, body);
  const mine = body => said(w.me, body, true, false), theirs = body => said(w.peer, body, false, false);
  const exchange = ([a, b, c, d, e]) => [me(a), you(b), mine(c), me(d), you(e)];
  return [
    [me(w.question), you(w.answer), mine(w.aside), me(w.result), theirs(w.agreed)],
    exchange(api),
    [you(issue[0]), me(issue[1]), theirs(issue[2]), me(issue[3]), you(issue[4])],
    exchange(handoff),
  ];
}
