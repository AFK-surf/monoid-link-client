import assert from "node:assert/strict";
import { test } from "node:test";
import { avatarFor } from "../avatar.mjs";
import { chatWords } from "../chat-words.mjs";
import { locales } from "../locale.mjs";
import { channel, chat, myAI } from "./chat-harness.mjs";

const saved = 'localStorage.getItem("monoid.link.avatar.v1")';
const source = selector => 'document.querySelector("' + selector + ' img.face").src';
const selected = source(".avatar-grid button[aria-pressed=true]");

test("a preset changes my home, preview and message avatars immediately and survives a new page", async t => {
  const { mount, run, resume, emit, tap, read, type, enter, frame, commands, visible, openHistory } = await chat(t);
  await mount({ home: true, assets: { app: "/app" } });
  await run("chat.empty(); chat.ready()");
  assert.equal(await read(saved), null);
  const guest = await read(source("#site-profile"));
  await tap("#site-profile");
  assert(await visible("#account-privacy"));
  assert(!await visible("#account-pair"));
  assert.equal(await read("document.activeElement.id"), "dialog-title");
  assert.equal(await read(selected), guest);
  assert.equal(await read('document.querySelector(".profile-name input").placeholder'), "名字（选填）");
  const choices = await read(`Promise.all([...document.querySelectorAll(".avatar-grid button img.face")].map(async img => {
    await img.decode();
    if (img.alt !== "" || img.decoding !== "async" || img.naturalWidth !== 128 || img.naturalHeight !== 128) return null;
    return img.src;
  }))`);
  assert.deepEqual(choices, Array.from({ length: 12 }, (_, i) => new URL("/avatars/" + i + ".webp", guest).href));
  assert.equal(guest, choices[avatarFor("guest")]);
  await tap(".profile-name input");
  await type("Lin");
  for (const n of [0, 11, 2]) {
    await tap(".avatar-grid button:nth-child(" + (n + 1) + ")");
    assert.equal(await read(saved), String(n));
    for (const at of ["#site-profile", ".profile-name", "#app-me"]) {
      assert.equal(await read(source(at)), choices[n]);
    }
    assert.equal(await read(selected), choices[n]);
    assert.equal(await read('document.querySelectorAll(".avatar-grid button[aria-pressed=true]").length'), 1);
    assert.equal(await read('document.querySelector(".profile-name input").value'), "Lin");
    assert.deepEqual(await commands("SetDisplayName"), []);
  }
  await tap("#save-name");
  assert.deepEqual(await commands("SetDisplayName"), [["Lin"]]);
  await emit("HydrateProfile", "owner", "Lin");
  await emit("DisplayNameSaveDone", true);
  assert(!await visible("#chat-dialog"));

  await mount();
  await resume();
  await emit("HydrateProfile", "owner", "Lin");
  assert.equal(await read(source("#app-me")), choices[2]);
  assert.equal(await read(source("#peer-avatar")), choices[avatarFor("peer")]);
  await tap("#ime");
  for (const message of ["One", "Two"]) {
    await type(message);
    await enter();
    await frame();
  }
  const mine = ".msg-mine button.my-avatar";
  assert.equal(await read('document.querySelectorAll(".msg-mine .msg-bubble").length'), 2);
  assert.equal(await read('getComputedStyle(document.querySelector(".msg-continued .my-avatar")).visibility'), "hidden");
  await tap(mine);
  assert(await visible(".avatar-grid"));
  await tap(".avatar-grid button:nth-child(9)");
  assert.equal(await read(source(mine)), choices[8]);
  assert.equal(await read(source("#app-me")), choices[8]);
  await tap("#dialog-close");
  if (await visible("#list-close")) await tap("#list-close");
  await tap("#app-me");
  assert.equal(await read(selected), choices[8]);
  await tap("#dialog-close");
  await openHistory();
  assert.equal(await read(source("#rooms .room-avatar")), choices[avatarFor("peer")]);
  assert.equal(await read('document.querySelector("#rooms .face").getBoundingClientRect().width'), 32);
});

test("account actions use the last confirmed login and erase the choice only after clearing succeeds", async t => {
  const { mount, resume, emit, event, tap, read, commands, visible } = await chat(t);
  await mount({ assets: { app: "/app" } });
  await resume();
  await emit("SignIn", "In", "", false);
  await emit("Pair", "Off");
  await tap("#more");
  for (const entry of ["#menu-me", "#menu-pair", "#menu-app"]) assert(await visible(entry), entry);
  assert(!await visible("#menu-privacy"));
  await tap("#menu-me");
  assert(await visible(".account .avatar-grid"));
  assert(await visible("#account-pair:enabled"));
  assert(await visible("#account-info"));
  await tap(".avatar-grid button:nth-child(3)");
  const clear = "#dialog-body .danger";
  assert.equal(await read('document.querySelector("#dialog-body .danger").innerText'), chatWords("zh").signOutClear);
  await tap(clear);
  assert(await read('document.querySelector("#dialog-body p").innerText.includes("这台设备也会退出登录。")'));
  assert.equal(await read(saved), "2");
  assert.deepEqual(await commands("ClearLocalChats"), []);
  await tap(".choices .danger");
  assert.deepEqual(await commands("ClearLocalChats"), [[false, false]]);
  await event({ t: "ClearChatsFailed", a: ["Later"], clear_text: "Later", retry_force: false });
  assert.equal(await read(saved), "2");
  await tap("#dialog-body > .primary");
  assert.deepEqual(await commands("ClearLocalChats"), [[false, false], [false, false]]);
  await emit("LocalChatsCleared");
  assert.equal(await read(saved), null);
});

test("all five languages keep twelve named targets in two rows on desktop and phone", async t => {
  const { mount, resume, tap, cdp, read, visible, frame } = await chat(t);
  for (const width of [390, 1280]) {
    const mobile = width === 390;
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: mobile });
    for (const lang of locales) {
      await mount({ width, lang });
      await resume();
      if (!mobile && await visible("#list-close")) await tap("#list-close");
      await tap("#app-me", null, null, mobile);
      const geometry = await read('Array.from(document.querySelectorAll(".avatar-grid button"), e => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height, e.ariaLabel, e.contains(document.elementFromPoint(b.x + b.width/2, b.y + b.height/2))]; })');
      assert.equal(geometry.length, 12);
      assert.equal(new Set(geometry.map(g => g[0])).size, 6);
      assert.equal(new Set(geometry.map(g => g[1])).size, 2);
      assert(geometry.every(g => g[2] === (mobile ? 48 : 44) && g[3] === g[2] && g[5]), lang);
      assert.deepEqual(geometry.map(g => g[4]), chatWords(lang).presets.split(" "));
      assert(await read(`[...document.querySelectorAll(".avatar-grid button")].every(button => {
        const image = button.querySelector("img.face");
        const outer = button.getBoundingClientRect(), inner = image.getBoundingClientRect();
        const ring = getComputedStyle(button).boxShadow !== "none";
        return ring === (button.ariaPressed === "true") && getComputedStyle(image).borderRadius === "50%" &&
          ["left", "right", "top", "bottom"].every(edge => Math.abs(outer[edge] - inner[edge]) === 4);
      })`), lang);
      assert.equal(await read('document.querySelector(".profile-name .face").getBoundingClientRect().width'), 48);
      assert.equal(await visible("#dialog-close"), !mobile);
      assert(await read('document.querySelector("#chat-dialog").scrollWidth <= document.querySelector("#chat-dialog").clientWidth'));
      if (mobile) {
        await tap(".avatar-grid button:last-child", null, null, true);
        assert.equal(await read(saved), "11");
        const y = await read('document.querySelector("#chat-dialog").getBoundingClientRect().top + 12');
        await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 195, y }] });
        await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 195, y: y + 68 }] });
        await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await frame();
      } else await tap("#dialog-close");
      assert(!await visible("#chat-dialog"));
    }
  }
});

test("either step can finish first without leaving an empty line or a stale online dot", async t => {
  const { mount, resume, emit, say, tap, visible, read, openHistory } = await chat(t);
  for (const aiFirst of [false, true]) {
    await mount({ width: aiFirst ? 390 : 1280 });
    await resume(channel("old"));
    await say("1", 0);
    const divider = () => read('getComputedStyle(document.querySelector("#step-link"), "::before").content !== "none"');
    assert(await divider());
    assert(!await visible("#peer-avatar"));
    assert.equal(await read('document.querySelector("#chat-title").innerText'), "新聊天");
    const ai = () => emit("HydrateLink", myAI);
    const peer = () => emit("HydrateChannel", channel("old", "peer"));
    await (aiFirst ? ai() : peer());
    assert.equal(await visible("#step-ai"), !aiFirst);
    assert.equal(await visible("#step-link"), aiFirst);
    assert(!await divider());
    await (aiFirst ? peer() : ai());
    assert(!await visible("#setup"));
    assert(!await divider());
    await emit("ChatHere", "old", ["peer"], []);
    assert(await visible("#peer-avatar.present"));
    assert.equal(await read('document.querySelector("#peer-avatar .face").getBoundingClientRect().width'), 28);
    assert.equal(await read('getComputedStyle(document.querySelector("#peer-avatar"), "::after").width'), "8px");
    await emit("ChatHere", "old", [], []);
    assert(!await visible("#peer-avatar.present"));
    await openHistory();
    assert.equal(await read(source("#rooms .room-avatar")), await read(source("#peer-avatar")));
  }
});

test("the invitation uses the sender or room avatar and a tap on my pending message keeps joining", async t => {
  const { mount, run, emit, tap, read, type, enter, commands, visible, frame } = await chat(t);
  for (const inviter of ["", "peer"]) {
    await mount({ joining: true, width: 390 });
    await run("chat.ready()");
    await emit("LinkOpened", { channel_id: "next", inviter_user_id: inviter, name: "Maya" });
    await tap("#dialog-body .primary");
    const [[request]] = await commands("EnterByLink");
    const peer = await read(source("#peer-avatar"));
    const index = avatarFor(inviter || "next");
    assert.equal(new URL(peer).pathname, "/avatars/" + index + ".webp");
    await type("Friday");
    await enter();
    await frame();
    await tap("#messages .msg-mine button.my-avatar");
    assert(!await visible("#chat-dialog"));
    assert.deepEqual(await commands("SendMessage"), []);
    await emit("HydrateChannel", channel("next", "peer"));
    await emit("LinkPreview", request, { t: "SelectChannel", a: ["next"] });
    assert.deepEqual((await commands("SendMessage")).map(([id, , text]) => [id, text]), [["next", "Friday"]]);
    if (inviter) assert.equal(await read(source("#peer-avatar")), peer);
  }
});
