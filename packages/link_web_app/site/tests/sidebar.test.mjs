// Desktop persistent non-modal sidebar & default-to-new-chat behavior.
// Node 24 and Chrome. Set CHROME to the browser executable if needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { channel, chat } from "./chat-harness.mjs";

test("desktop: 0 chats hides sidebar; creating first chat docks it non-modally and never auto-closes", { timeout: 30000 }, async t => {
  const { mount, run, read, tap, type, enter, key, commands, visible, made, emit, frame, cdp } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await mount({ home: true, width: 1280 });
  await run("chat.empty(); chat.ready()");
  // 0 chats: no sidebar at all, clean front home.
  assert(!await read('document.getElementById("chat-list").open'));
  assert(!await visible("#chat-list"));
  assert(!await visible("#history"));
  assert(await visible("#site"));

  // Creating first chat auto-expands the non-modal 280px docked sidebar.
  await tap("#ime");
  await type("Hello first chat");
  await enter();
  const [[task, req]] = await commands("StartChatLinkOnly");
  assert.equal(task, "Hello first chat");
  await made("room-1", req);
  await emit("HydrateMessage", {
    channel_id: "room-1", seq: "1", row: "0", previous: -1, position: 0,
    note: { t: "Said", a: [] }, shown_body: "Hello first chat", author: "Me",
    mine: true, agent: false, sent_at_ms: "1000",
  });
  await frame();

  const layout = await read(`(() => {
    const list = document.getElementById("chat-list");
    const conv = document.getElementById("conversation");
    const lr = list.getBoundingClientRect(), cr = conv.getBoundingClientRect();
    return {
      open: list.open,
      modal: list.matches(":modal"),
      listW: Math.round(lr.width),
      convLeft: Math.round(cr.left),
      convW: Math.round(cr.width),
      historyHidden: document.getElementById("history").hidden,
      activeId: document.activeElement?.id,
    };
  })()`);
  assert.deepEqual(layout, {
    open: true,
    modal: false,
    listW: 280,
    convLeft: 280,
    convW: 1000,
    historyHidden: true,
    activeId: "ime",
  });

  // Escape and clicking the right pane never auto-close the docked desktop sidebar.
  await key("Escape", 27);
  await tap("#ime");
  await frame();
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));
});

test("opening / with existing chats defaults to New Chat on both desktop and mobile without creating empty rooms", { timeout: 30000 }, async t => {
  const { mount, run, read, tap, type, enter, emit, commands, visible, frame, cdp } = await chat(t);
  await mount({ home: true, width: 1280 });
  await emit("HydrateChannel", { ...channel("r1", "p1"), peer_display_name: "Maya" });
  await emit("HydrateChannel", { ...channel("r2", "p2"), peer_display_name: "Lin" });
  await emit("HydrateMessage", {
    channel_id: "r1", seq: "1", row: "0", previous: -1, position: 0,
    note: { t: "Said", a: [] }, shown_body: "See you at 3", author: "Maya",
    mine: false, agent: false, sent_at_ms: "2000",
  });
  await emit("GoOnWith", "r1");
  await run("chat.ready()");

  // Lands on centered blank New Chat (not r1), zero StartChatLinkOnly, docked sidebar open with 2 rooms.
  assert.equal(await read('document.getElementById("blank-title").innerText'), "新聊天");
  assert(await read('document.getElementById("conversation").classList.contains("blank")'));
  assert(await visible("#blank-title"));
  assert(await visible("#home-ai") && await visible("#home-invite"));
  assert(!await visible("#setup"));
  assert(!await visible("#app-me"));
  assert.equal(await read('getComputedStyle(document.getElementById("chat-title")).visibility'), "hidden");
  assert.deepEqual(await commands("StartChatLinkOnly"), []);
  assert.equal(await read('document.querySelectorAll("#rooms > button").length'), 2);
  assert.equal(await read('document.querySelectorAll("#rooms > button[aria-current]").length'), 0);
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));
  assert(!await visible("#history"));

  // Clicking a history room opens it on the right while keeping sidebar open and highlighting it.
  await tap('#rooms button[aria-label="Maya"]');
  await frame();
  assert(!await read('document.getElementById("conversation").classList.contains("blank")'));
  assert.equal(await read('document.getElementById("chat-title").innerText'), "Maya");
  assert(await visible("#app-me"));
  assert.match(await read('document.getElementById("messages").innerText'), /See you at 3/);
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));
  assert.equal(await read('document.querySelector("#rooms button[aria-current]")?.getAttribute("aria-label")'), "Maya");

  // Composer works directly while sidebar is open.
  await type("On my way");
  await enter();
  await frame();
  assert.deepEqual((await commands("SendMessage")).map(([id, , body]) => [id, body]), [["r1", "On my way"]]);
  assert(await read('document.getElementById("chat-list").open'));

  // Clicking "+ 新聊天" returns to centered New Chat and keeps sidebar open.
  await tap("#list-new");
  await frame();
  assert.equal(await read('document.getElementById("blank-title").innerText'), "新聊天");
  assert(await read('document.getElementById("conversation").classList.contains("blank")'));
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));
  assert.equal(await read('document.querySelectorAll("#rooms > button[aria-current]").length'), 0);

  // Manual collapse hides sidebar and reveals #history + #app-me; clicking #history re-expands non-modally.
  await tap("#list-close");
  await frame();
  assert(!await read('document.getElementById("chat-list").open'));
  assert(await visible("#history"));
  assert(await visible("#app-me"));
  await tap("#history");
  await frame();
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));
  assert(!await visible("#history"));
  assert(!await visible("#app-me"));

  // Resizing desktop -> mobile collapses sidebar; mobile -> desktop restores docked sidebar.
  await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, mobile: true, deviceScaleFactor: 1 });
  await frame();
  assert(!await read('document.getElementById("chat-list").open'));
  assert(await visible("#history"));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, mobile: false, deviceScaleFactor: 1 });
  await frame();
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));

  // Mobile fresh boot with existing chats: lands on centered New Chat, sidebar collapsed by default, modal when opened.
  await mount({ home: true, width: 390 });
  await emit("HydrateChannel", { ...channel("r1", "p1"), peer_display_name: "Maya" });
  await emit("GoOnWith", "r1");
  await run("chat.ready()");
  assert.equal(await read('document.getElementById("blank-title").innerText'), "新聊天");
  assert(await visible("#home-ai") && await visible("#home-invite"));
  assert(!await read('document.getElementById("chat-list").open'));
  assert(await visible("#history"));
  await tap("#history");
  await frame();
  assert(await read('document.getElementById("chat-list").open && document.getElementById("chat-list").matches(":modal")'));
  await tap('#rooms button[aria-label="Maya"]');
  await frame();
  assert.equal(await read('document.getElementById("chat-title").innerText'), "Maya");
  assert(!await read('document.getElementById("chat-list").open'));
});

test("account sheet keeps focus off name input, highlights Sign in, and groups secondary actions", { timeout: 30000 }, async t => {
  const { mount, run, read, tap, type, emit, visible, frame } = await chat(t);
  await mount({ home: true, width: 1280, assets: { app: "/app" } });
  await emit("HydrateChannel", { ...channel("r1", "p1"), peer_display_name: "Maya" });
  await emit("SignIn", "Out", "", false);
  await emit("GoOnWith", "r1");
  await run("chat.ready()");
  await tap("#profile");
  await frame();
  assert.equal(await read('document.activeElement?.id'), "dialog-title");
  assert(!await read('document.getElementById("save-name").classList.contains("dirty")'));
  assert(await visible("#dialog-body #sign-in"));
  assert.equal(await read('document.querySelectorAll(".account-group > :is(button, a):not([hidden])").length'), 1);
  assert(await read('!document.querySelector(".account-group #account-info") && document.getElementById("account-info").getBoundingClientRect().top >= document.querySelector("#dialog-body .danger").getBoundingClientRect().bottom'));
  await tap("#dialog-body input");
  await type("Lin");
  await frame();
  assert(await read('document.getElementById("save-name").classList.contains("dirty")'));
});

test("deep links (SelectChannel / LinkOpened) still bypass New Chat directly", { timeout: 30000 }, async t => {
  const { mount, run, read, emit, frame } = await chat(t);
  await mount({ home: true, width: 1280, joining: true });
  await emit("HydrateChannel", { ...channel("r1", "p1"), peer_display_name: "Maya" });
  await emit("SelectChannel", "r1");
  await run("chat.ready()");
  await frame();
  assert.equal(await read('document.getElementById("chat-title").innerText'), "Maya");
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));
});
