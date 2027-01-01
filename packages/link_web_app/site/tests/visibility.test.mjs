import assert from "node:assert/strict";
import { test } from "node:test";
import { browser } from "./chrome.mjs";

test("setup, transcript and history use the same visible rows", async t => {
  const { open, read, frame, tap } = await browser(t);
  await open(390);
  await read(`(async () => {
    const { mountChat } = await import("/chat.mjs");
    const chat = mountChat({ root: document.querySelector("#app"), composer: document.querySelector("#ime"),
      lang: "zh", send: () => true, copy: async () => true });
    const emit = (t, ...a) => chat.receive({ t, a });
    const channel = channel_id => emit("HydrateChannel", {
      channel_id, peer_user_id: "", peer_display_name: "", people: [], can_send: true, waits: true,
    });
    let count = 0;
    window.put = (shown_body, visible, previous = -1) => {
      const position = previous < 0 ? count++ : previous;
      const note = position === 0 ? { t: "AiIn", text: shown_body } : { t: "Said" };
      emit("HydrateMessage", { channel_id: "a", seq: String(position), row: position ? "0" : "1",
        previous, position, note, author: "Lin", shown_body, visible, sent_at_ms: String(position * 100) });
    };
    channel("a");
    emit("HydrateLink", { channel_id: "a", link_id: "l", owner_is_me: true, state: "Connected" });
    put("hidden arrival", false);
    emit("GoOnWith", "a");
    chat.ready();
    channel("b");
    emit("HydrateMessage", { channel_id: "b", seq: "1", row: "0", previous: -1, position: 0,
      note: { t: "Said" }, author: "Maya", shown_body: "other room", visible: true, sent_at_ms: "350" });
  })()`);
  await frame();
  await tap("#history");
  await tap('#rooms button[aria-label="新聊天"]');
  await frame();
  assert(await read("document.getElementById('conversation').classList.contains('blank')"));
  assert(await read("document.querySelector('#home-ai').hidden"));
  assert(!await read("document.querySelector('#home-invite').hidden"));
  assert.equal(await read("document.querySelector('#blank-status').innerText.trim()"), "我的 AI 已加入");
  assert.equal(await read("document.querySelectorAll('#messages .msg-window > *').length"), 0);
  assert(!await read("document.querySelector('#messages').textContent.includes('hidden arrival')"));
  await read('put("hidden opening", false); put("old", true); put("last", true)');
  await frame();
  assert.equal(await read("document.querySelector('#setup').innerText.trim()"), "发链接邀请对方\n对方打开即可加入对话\n复制链接");
  assert(await read("document.querySelector('#step-ai').hidden"));
  await read('put("new", true, 2); put("hidden end", false)');
  await frame();
  assert.deepEqual(await read(`[...document.querySelectorAll(".msg-words")].map(e => e.textContent)`), ["new", "last"]);
  await tap("#history");
  assert.deepEqual(await read(`[...document.querySelectorAll("#rooms .room-row")].map(b =>
    [b.getAttribute("aria-label"), b.lastElementChild.textContent])`).then(a => [a[0][0], ...a[1]]),
    ["other room", "new", "last"]);
  assert(!await read("document.querySelector('#rooms').textContent.includes('hidden')"));
});
