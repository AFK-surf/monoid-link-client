import { mountMessages } from "./messages.mjs";
import { siteWords } from "./site-words.mjs";

const said = (author, body, mine = false, agent = true) => ({ author, body, mine, agent });

// What surrounds the app on the first page, and the examples in its window.
// They are drawn by what draws the real chats, so they are what one gets.
export function mountSite(options) {
  // A returning visitor may never go to the site. Leave the transcript,
  // examples and other sections alone while we restore their chat.
  const { site, root } = options;
  let page, reserved = false;
  const hero = document.getElementById("hero");
  return {
    startPress: target => options.actions.header.startPress(target),
    show(front, ...state) {
      if (!front && !page) {
        reserved = root.classList.contains("reserve");
        // A link pasted while the module loaded supersedes the first paint.
        if (!hero.hidden) document.getElementById("site-bar").hidden = hero.hidden = true;
        return;
      }
      page ??= openSite(options, reserved);
      page.show(front, ...state);
    },
    get room() { return page.room; },
    sign: document.getElementById("site-sign"),
    retrieve: site.querySelector("[data-pair]"),
  };
}

function openSite({ site, root, mobile, w, lang, actions, back, pair, privacy, profile, start }, reserved) {
  const { download, header } = actions;
  const byId = id => document.getElementById(id);
  const bar = byId("site-bar"), hero = byId("hero"), scroller = document.body;
  const copy = { ...actions.words, ...siteWords(lang) };
  for (const node of document.querySelectorAll("[data-site]")) {
    if (node.textContent !== copy[node.dataset.site]) node.textContent = copy[node.dataset.site];
  }
  for (const node of document.querySelectorAll("[data-chat]")) {
    if (node.textContent !== w[node.dataset.chat]) node.textContent = w[node.dataset.chat];
  }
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
  let current = 0, told, working, revision = 0, timer, played = false;
  function add({ author, body, mine, agent }) {
    told.push({ channel_id: "example", seq: String(told.length + 1), row: "0", note: { t: "Said", a: [] },
      shown_body: body, author, mine, agent, sent_at_ms: String(Date.now()) });
  }
  function show(from) {
    window_.show({ id: "example" + current, messages: from ? told.slice(from) : told, revision, unsent: [], me: w.me, peer: w.peer, online: true, ended: false,
      phone: mobile.matches, split: root.clientWidth >= 1000, folded: false, inviting: false, hasAgents: true, status: null,
      working: working ? [{ link: working.mine ? mine : theirs, author: working.author }] : [] }, true);
  }
  // In a low window the earlier turns step back whole. None is cut in half under the bar.
  function draw() {
    // At most five rows. Fit them in the same paint as the new example.
    // Always leave the last two turns. At larger font sizes let the page grow.
    root.style.removeProperty("--turns");
    let from = 0;
    for (;;) {
      show(from);
      const rows = example.querySelector(".msg-center .msg-scroll"), first = rows.querySelector(".msg-row");
      if (!first) return;
      const top = rows.getBoundingClientRect().top;
      const clipped = top - first.getBoundingClientRect().top - parseFloat(getComputedStyle(first).paddingTop);
      // At double size the author’s glyphs can extend a pixel above the line box.
      if (clipped <= -1) return;
      if (told.length - from <= 2) {
        root.style.setProperty("--turns", Math.ceil(rows.scrollHeight) + "px");
        return;
      }
      // Skip whole turns above the window. Measure a partly visible one again
      // when it comes first. Its time label may disappear and scroll offsets round.
      from++;
      for (let row = first.nextElementSibling; row && from < told.length - 2; row = row.nextElementSibling) {
        if (row.getBoundingClientRect().bottom >= top) break;
        from++;
      }
      revision++;
    }
  }
  // The first example is told turn by turn, once. The others are there at once.
  function play(i = 0) {
    const turns = chats[current];
    clearTimeout(timer);
    if (!i) { told = []; working = null; revision++; }
    if (still.matches || played) {
      for (const turn of turns.slice(i)) add(turn);
      draw();
      played = true;
      return;
    }
    if (i === turns.length) { played = true; draw(); return; }
    const turn = turns[i];
    working = turn.agent && turn;
    draw();
    timer = setTimeout(() => {
      working = null;
      add(turn);
      draw();
      timer = setTimeout(() => play(i + 1), turn.agent ? 240 : 640);
    }, turn.agent ? 800 : 640);
  }

  header.attach((i, initial) => {
    current = i;
    transcript.textContent = chats[i].map(m => m.author + " — " + m.body).join("\n");
    if (!initial || i) played = true;
    if (!initial) play();
  });

  const seen = new ResizeObserver(() => {
    if (root.hidden || !root.classList.contains("front")) return;
    header.mark();
    // On startup the header can already be on screen. Fit the first turn
    // once, after the controls have their final sizes.
    if (!told) return play();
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
    const section = byId("app-get");
    section.hidden = false;
    download(section.querySelector(".solid"));
    deferScreens(section, lang);
  }
  scroller.addEventListener("scroll", () => bar.classList.toggle("over", scroller.scrollTop > 8), { passive: true });

  let shown = hero.hidden ? false : null;
  return {
    room,
    show(front, hasChats, hasProfile, canPair) {
      byId("site-chats").hidden = !hasChats;
      byId("site-profile").hidden = !hasProfile || hasChats;
      site.querySelector("[data-pair]").disabled = !canPair;
      if (front === shown) return;
      shown = front;
      // On a short screen the visitor may already have scrolled to the
      // editor while storage was opening. Revealing the header isn't a
      // navigation. Keep the point they aimed at under their finger.
      const reveal = hero.hidden;
      if (!front || (!reserved && reveal)) scroller.scrollTop = 0;
      reserved = false;
      bar.hidden = hero.hidden = site.hidden = !front;
      if (front) {
        header.show();
        // Measure the space left by the controls. The example itself
        // can grow during draw() to fit its last two messages.
        seen.observe(scroller);
        seen.observe(byId("use-tabs"));
        seen.observe(byId("chat-bar"));
        seen.observe(byId("chat-foot"));
        // A transition from a chat captures the new page before resize
        // observers run. Include the selected tab and the example in it.
        if (reveal) {
          header.mark();
          play();
        }
      } else {
        clearTimeout(timer);
        working = null;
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
    [me(w.question), you(w.answer), mine(w.leaveByFour), me(w.result), theirs(w.agreed)],
    exchange(api),
    [you(issue[0]), me(issue[1]), theirs(issue[2]), me(issue[3]), you(issue[4])],
    exchange(handoff),
  ];
}
