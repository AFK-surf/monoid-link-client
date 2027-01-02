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
  assert.equal(await read('document.querySelectorAll("#rooms .room-row").length'), 2);
  assert.equal(await read('document.querySelectorAll("#rooms .room-row[aria-current]").length'), 0);
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));
  assert(!await visible("#history"));

  // Clicking a history room opens it on the right while keeping sidebar open and highlighting it.
  await tap('#rooms button[aria-label="Maya"]');
  await frame();
  assert(!await read('document.getElementById("conversation").classList.contains("blank")'));
  assert.equal(await read('document.getElementById("chat-title").innerText'), "Maya");
  assert(!await visible("#app-me"));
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
  assert.equal(await read('document.querySelectorAll("#rooms .room-row[aria-current]").length'), 0);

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
      roomSel: r("#rooms .room-row[aria-current]"),
      roomIdle: r("#rooms .room-row:not([aria-current])"),
      roomAv: r("#rooms .room-row[aria-current] .room-avatar"),
      roomTxt: r("#rooms .room-row[aria-current] > span:nth-child(2)"),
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

test("single-chat delete works from desktop sidebar hover and chat menu, resets current room, and hides sidebar when empty", { timeout: 30000 }, async t => {
  const { mount, run, read, tap, type, emit, commands, visible, frame, cdp } = await chat(t);
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await mount({ home: true, width: 1280, assets: { app: "/app" } });
  const endedRoom = { ...channel("r2", "p2"), peer_display_name: "Lin", over: { t: "Closed", a: [], text: "已结束" }, can_send: false, may_remove: false, may_leave: false };
  await emit("HydrateChannel", { ...channel("r1", "p1"), peer_display_name: "Maya" });
  await emit("HydrateChannel", endedRoom);
  await emit("GoOnWith", "r1");
  await run("chat.ready()");
  await tap('#rooms .room-row[aria-label="Maya"]');
  await type("keep maya draft");
  await frame();

  // Desktop hover on non-current ended row reveals .room-del; clicking it does NOT switch room.
  const linBox = await read(`(() => { const b = document.querySelector('#rooms .room-row[aria-label="Lin"]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: linBox.x, y: linBox.y });
  await frame();
  assert.equal(await read(`getComputedStyle(document.querySelector('#rooms .room-row[aria-label="Lin"] + .room-del')).opacity`), "1");
  await tap('#rooms .room-row[aria-label="Lin"] + .room-del');
  await frame();
  assert.equal(await read('document.getElementById("chat-title").innerText'), "Maya");
  assert.match(await read('document.querySelector("#dialog-body p").innerText'), /将从本机删除此对话记录/);
  // Confirm dialog: Cancel on left (neutral fill, focused silently without blue ring), Danger on right (solid red), equal height/radius, Tab restores focus ring.
  const confirmDesk = await read(`(() => {
    const dlg = document.getElementById("chat-dialog");
    const [cancel, danger] = [...dlg.querySelectorAll(".choices button")];
    const cr = cancel.getBoundingClientRect(), dr = danger.getBoundingClientRect(), box = dlg.querySelector(".choices").getBoundingClientRect();
    const cs = getComputedStyle(cancel), ds = getComputedStyle(danger);
    return {
      isConfirm: dlg.classList.contains("confirm"),
      activeText: document.activeElement.textContent,
      initialOutline: cs.outlineStyle,
      cancelLeftOfDanger: cr.right < dr.left,
      rightAligned: Math.abs(box.right - dr.right) < 1,
      heightDelta: Math.abs(cr.height - dr.height),
      height: Math.round(cr.height),
      sameRadius: cs.borderTopLeftRadius === ds.borderTopLeftRadius,
      cancelFilled: cs.backgroundColor !== "rgba(0, 0, 0, 0)",
      dangerText: ds.color,
    };
  })()`);
  assert.deepEqual(confirmDesk, {
    isConfirm: true,
    activeText: "取消",
    initialOutline: "none",
    cancelLeftOfDanger: true,
    rightAligned: true,
    heightDelta: 0,
    height: 36,
    sameRadius: true,
    cancelFilled: true,
    dangerText: "rgb(255, 255, 255)",
  });
  await cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await frame();
  assert.equal(await read("document.activeElement.textContent"), "删除");
  assert.equal(await read('getComputedStyle(document.activeElement).outlineStyle'), "solid");
  await tap(".choices .danger");
  assert.deepEqual(await commands("DeleteChat"), [["r2"]]);

  // Receiving ChatDeleted("r2") removes only r2 while keeping Maya and her draft intact.
  await emit("ChatDeleted", "r2");
  assert.equal(await read('document.querySelectorAll("#rooms .room-row").length'), 1);
  assert.equal(await read('document.getElementById("chat-title").innerText'), "Maya");
  assert.equal(await read("editor.value"), "keep maya draft");
  assert(await read('document.getElementById("chat-list").open && !document.getElementById("chat-list").matches(":modal")'));

  // Deleting the current active room from the chat ... menu uses active detail copy and closes sidebar once empty.
  await tap("#more");
  await frame();
  assert(await visible("#menu-delete"));
  await tap("#menu-delete");
  await frame();
  assert.match(await read('document.querySelector("#dialog-body p").innerText'), /删除后将退出此对话并从本机移除记录/);
  await tap(".choices .danger");
  assert.deepEqual(await commands("DeleteChat"), [["r2"], ["r1"]]);

  await emit("ChatDeleted", "r1");
  assert.equal(await read('document.querySelectorAll("#rooms .room-row").length'), 0);
  assert(!await read('document.getElementById("chat-list").open'));
  assert(!await visible("#chat-list"));
  assert(await visible("#site"));
  assert.equal(await read("editor.value"), "");

  // Mobile 390px: sidebar hides .room-del; chat ... menu shows #menu-delete on ended room too.
  await mount({ home: true, width: 390, joining: true, assets: { app: "/app" } });
  await emit("HydrateChannel", endedRoom);
  await emit("SelectChannel", "r2");
  await run("chat.ready()");
  await tap("#history");
  await frame();
  assert(!await visible("#rooms .room-del"));
  await tap('#rooms .room-row[aria-label="Lin"]');
  await tap("#more");
  await frame();
  assert(await visible("#menu-delete"));
  assert(await read('document.getElementById("menu-delete").classList.contains("separate")'));
  await tap("#menu-delete");
  await frame();
  const confirmMob = await read(`(() => {
    const dlg = document.getElementById("chat-dialog");
    const [cancel, danger] = [...dlg.querySelectorAll(".choices button")];
    const cr = cancel.getBoundingClientRect(), dr = danger.getBoundingClientRect(), box = dlg.querySelector(".choices").getBoundingClientRect();
    return {
      activeText: document.activeElement.textContent,
      initialOutline: getComputedStyle(cancel).outlineStyle,
      cancelLeftOfDanger: cr.right < dr.left,
      rightAligned: Math.abs(box.right - dr.right) < 1,
      heightDelta: Math.abs(cr.height - dr.height),
      height: Math.round(cr.height),
    };
  })()`);
  assert.deepEqual(confirmMob, {
    activeText: "取消",
    initialOutline: "none",
    cancelLeftOfDanger: true,
    rightAligned: true,
    heightDelta: 0,
    height: 36,
  });
  await tap(".choices .danger");
  assert.deepEqual(await commands("DeleteChat"), [["r2"]]);
  await emit("ChatDeleted", "r2");
  assert.equal(await read('document.querySelectorAll("#rooms .room-row").length'), 0);
  assert(await visible("#site"));
});
