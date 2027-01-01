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

test("sidebar keeps outer card edges, icon centers, and text starts aligned on desktop and mobile", { timeout: 30000 }, async t => {
  const { mount, run, read, tap, emit, frame } = await chat(t);
  const measure = `(() => {
    const r = sel => {
      const b = document.querySelector(sel).getBoundingClientRect();
      return { left: b.left, right: b.right, cx: (b.left + b.right) / 2 };
    };
    return {
      brand: r("#list-brand"),
      title: r("#list-title"),
      close: r("#list-close"),
      newBtn: r("#list-new"),
      newSvg: r("#list-new svg"),
      newTxt: r("#list-new span"),
      roomSel: r("#rooms > button[aria-current]"),
      roomIdle: r("#rooms > button:not([aria-current])"),
      roomAv: r("#rooms > button[aria-current] .room-avatar"),
      roomTxt: r("#rooms > button[aria-current] > span:nth-child(2)"),
      profile: r("#profile"),
      profAv: r("#profile .my-avatar"),
      profTxt: r("#profile span"),
      listApp: r("#list-app"),
    };
  })()`;
  const eq = (a, b, label) => assert(Math.abs(a - b) < 0.5, `${label}: ${a} vs ${b}`);

  // Desktop 280px docked sidebar (with selected + idle rows and download link).
  await mount({ home: true, width: 1280, assets: { app: "/app" } });
  await emit("HydrateChannel", { ...channel("r1", "p1"), peer_display_name: "Maya" });
  await emit("HydrateChannel", { ...channel("r2", "p2"), peer_display_name: "Lin" });
  await emit("GoOnWith", "r1");
  await run("chat.ready()");
  await tap('#rooms button[aria-label="Maya"]');
  await frame();
  const d = await read(measure);
  eq(d.newBtn.left, d.roomSel.left, "desktop outer left (new vs selected room)");
  eq(d.newBtn.left, d.roomIdle.left, "desktop outer left (new vs idle room)");
  eq(d.newBtn.left, d.profile.left, "desktop outer left (new vs profile)");
  eq(d.newBtn.right, d.roomSel.right, "desktop outer right (new vs selected room)");
  eq(d.newBtn.right, d.roomIdle.right, "desktop outer right (new vs idle room)");
  eq(d.newBtn.right, d.close.right, "desktop outer right (new vs close)");
  eq(d.newBtn.right, d.listApp.right, "desktop outer right (new vs app link)");
  eq(d.brand.cx, d.roomAv.cx, "desktop icon cx (brand vs room avatar)");
  eq(d.newSvg.cx, d.roomAv.cx, "desktop icon cx (+ vs room avatar)");
  eq(d.profAv.cx, d.roomAv.cx, "desktop icon cx (profile vs room avatar)");
  eq(d.title.left, d.roomTxt.left, "desktop text left (title vs room)");
  eq(d.newTxt.left, d.roomTxt.left, "desktop text left (new vs room)");
  eq(d.profTxt.left, d.roomTxt.left, "desktop text left (profile vs room)");

  // Mobile 390px full-screen list (with selected + idle rows and download link).
  await mount({ home: true, width: 390, joining: true, assets: { app: "/app" } });
  await emit("HydrateChannel", { ...channel("r1", "p1"), peer_display_name: "Maya" });
  await emit("HydrateChannel", { ...channel("r2", "p2"), peer_display_name: "Lin" });
  await emit("SelectChannel", "r1");
  await run("chat.ready()");
  await tap("#history");
  await frame();
  const m = await read(measure);
  eq(m.newBtn.left, m.roomSel.left, "mobile outer left (new vs selected room)");
  eq(m.newBtn.left, m.roomIdle.left, "mobile outer left (new vs idle room)");
  eq(m.newBtn.left, m.profile.left, "mobile outer left (new vs profile)");
  eq(m.newBtn.right, m.roomSel.right, "mobile outer right (new vs selected room)");
  eq(m.newBtn.right, m.roomIdle.right, "mobile outer right (new vs idle room)");
  eq(m.newBtn.right, m.listApp.right, "mobile outer right (new vs app link)");
  eq(m.brand.cx, m.roomAv.cx, "mobile icon cx (brand vs room avatar)");
  eq(m.profAv.cx, m.roomAv.cx, "mobile icon cx (profile vs room avatar)");
  eq(m.title.left, m.roomTxt.left, "mobile text left (title vs room)");
  eq(m.profTxt.left, m.roomTxt.left, "mobile text left (profile vs room)");
});
