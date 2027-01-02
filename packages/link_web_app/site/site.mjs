// The first visit and the trip back from History share one live composer.
export function mountSite({ site, w, labels, actions, back, pair, syncLabel, privacy, profile }) {
  const get = id => document.getElementById(id);
  const bar = get("site-bar"), hero = get("hero"), chats = get("site-chats"), sync = get("site-pair");
  const words = { ...actions.words, ...labels };
  for (const node of document.querySelectorAll("[data-site]")) node.textContent = words[node.dataset.site];
  for (const node of document.querySelectorAll("[data-chat]")) node.textContent = w[node.dataset.chat];
  chats.onclick = back;
  get("site-profile").onclick = profile;
  get("site-privacy").onclick = privacy;
  sync.textContent = syncLabel;
  sync.onclick = pair;
  site.inert = false;
  return {
    sign: get("site-sign"),
    startPress: target => actions.header().start(target),
    show(front, hasChats, canPair, showPair) {
      if (front) {
        actions.header();
        chats.hidden = !hasChats;
        sync.hidden = !showPair;
        sync.disabled = !canPair;
      } else if (!hero.hidden) document.body.scrollTop = 0;
      bar.hidden = hero.hidden = site.hidden = !front;
    },
  };
}
