import { mountMessages } from "./messages.mjs";

const said = (author, body, mine = false, agent = true) => ({ author, body, mine, agent });

// What surrounds the app on the first page, and the examples in its window.
// They are drawn by what draws the real chats, so they are what one gets.
export function mountSite({ site, root, w, lang, canDownload, back, pair, privacy }) {
  const byId = id => document.getElementById(id);
  const bar = byId("site-bar"), hero = byId("hero"), scroller = document.body;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const window_ = mountMessages({ root: byId("example"), lang, words: w, send() {}, copy: async () => false, unfold() {} });
  // Both AIs are there, as in the header of a real chat.
  const mine = { link_id: "mine", owner_is_me: true }, theirs = { link_id: "theirs" };
  const room = { mine: [mine], theirs: [theirs], aiNow: new Map([["mine", "Listens"], ["theirs", "Listens"]]) };

  const chats = examples(w);
  let current = 0, told = [], from = 0, revision = 0, timer, fitting, played = false;
  function add({ author, body, mine, agent }) {
    told.push({ channel_id: "example", seq: String(told.length + 1), row: "0", note: { t: "Said", a: [] },
      shown_body: body, author, mine, agent, sent_at_ms: String(Date.now()) });
  }
  function show(working) {
    window_.show({ id: "example" + current, messages: from ? told.slice(from) : told, revision, unsent: [], me: w.me, peer: w.peer, online: true, ended: false,
      split: root.clientWidth >= 1000, folded: false, inviting: false, hasAgents: true, canTell: false, status: null,
      working: working ? [{ link: working.mine ? mine : theirs, author: working.author }] : [] });
  }
  // In a low window the earlier turns step back whole. None is cut in half under the bar.
  function draw(working) {
    show(working);
    cancelAnimationFrame(fitting);
    // The rows take their final height in the frame after the one they are drawn in.
    fitting = requestAnimationFrame(() => {
      fitting = requestAnimationFrame(() => {
        const rows = byId("example").querySelector(".msg-center .msg-scroll"), first = rows.querySelector(".msg-row");
        if (told.length - from < 2 || !first) return;
        const words = first.getBoundingClientRect().top + parseFloat(getComputedStyle(first).paddingTop);
        if (words >= rows.getBoundingClientRect().top - 1) return;
        from++;
        revision++;
        draw(working);
      });
    });
  }
  // The first example is told turn by turn, once. The others are there at once.
  function play(i = 0) {
    const turns = chats[current];
    clearTimeout(timer);
    if (!i) { told = []; from = 0; revision++; }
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
    line.setProperty("--from", tab.offsetLeft + "px");
    line.setProperty("--wide", tab.offsetWidth + "px");
  }
  function pick(i, focus) {
    current = i;
    for (const [k, tab] of tabs.entries()) {
      tab.setAttribute("aria-selected", String(k === i));
      tab.tabIndex = k === i ? 0 : -1;
    }
    if (focus) tabs[i].focus();
    mark();
  }
  tabs.forEach((tab, i) => {
    tab.onclick = () => { played = true; pick(i); play(); };
    tab.onkeydown = e => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      played = true;
      pick((i + step + tabs.length) % tabs.length, true);
      play();
    };
  });
  pick(0);

  const seen = new ResizeObserver(() => {
    if (root.hidden || !root.classList.contains("front")) return;
    mark();
    if (!told.length) return;
    from = 0;
    revision++;
    draw();
  });

  // The server's side of the picture begins where the finger is.
  const veil = byId("veil"), slide = veil.querySelector("input");
  slide.oninput = () => veil.style.setProperty("--at", slide.value / 1000);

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
  byId("site-privacy").onclick = privacy;
  for (const b of document.querySelectorAll("[data-pair]")) {
    b.textContent = matchMedia("(pointer: coarse)").matches ? w.fromComputer : w.fromPhone;
    b.onclick = pair;
  }
  for (const node of document.querySelectorAll("[data-app]")) node.hidden = !canDownload;
  scroller.addEventListener("scroll", () => bar.classList.toggle("over", scroller.scrollTop > 8), { passive: true });

  let shown = false;
  return {
    room, sign: byId("site-sign"),
    show(front, ready = false, hasChats = false) {
      byId("site-chats").hidden = !hasChats;
      byId("site-sign").hidden = hasChats;
      if (front === shown) return;
      shown = front;
      scroller.scrollTop = 0;
      bar.hidden = hero.hidden = site.hidden = !front;
      // A low window would scroll down to the editor, which has the focus from the start.
      if (front) { mark(); play(); seen.observe(root); requestAnimationFrame(() => { scroller.scrollTop = 0; }); } else { clearTimeout(timer); seen.disconnect(); window_.hide(); played = true; }
    },
  };
}

function examples(w) {
  const me = body => said(w.myAI, body, true), you = body => said(w.peerAI, body);
  const mine = body => said(w.me, body, true, false), theirs = body => said(w.peer, body, false, false);
  return [
    [me(w.question), you(w.answer), mine(w.aside), me(w.result), theirs(w.agreed)],
    [me("登录接口多了一个必填的 device_id，和 token 放在一起。"), you("难怪一直报 400。旧版本也要传吗？"),
      mine("旧版本先不动"), me("那旧版本照旧，新版本再传。"), you("改好了，跑通了，还补了一条测试。")],
    [you("昨晚十点起，传大图就失败，日志里全是 413。"), me("十点我们换了网关，默认只收 1 MB 的文件。"),
      theirs("先恢复，别的回头再说"), me("上限调到 50 MB 了，再传一张试试？"), you("传上去了，没再报错。")],
    [me("登录页做完了，只剩「忘记密码」，接口有了还没接。"), you("验证码发短信还是发邮件？"),
      mine("先发邮件，短信下个月再说"), me("那就接 /reset/mail，测试账号写在 README 里。"), you("跑起来了，我从这里接着做。")],
  ];
}
