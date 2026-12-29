// The corners of what the other tests come by only in passing. Each of them
// looks at those it leaves on the screen, too (wrongCorners).
import assert from "node:assert/strict";
import { test } from "node:test";
import { chat, myAI, theirAI } from "./chat-harness.mjs";
import { waitFor, wrongCorners } from "./chrome.mjs";

for (const width of [1280, 390]) test("every corner is smooth at " + width, { timeout: 60000 }, async t => {
  const { cdp, mount, resume, run, read, emit, event, tap, type, frame, visible } = await chat(t);
  const check = async where => assert.deepEqual(await read(`(${wrongCorners})()`), [], where);
  const start = async options => {
    await mount({ width, home: true, ...options });
    await run('document.documentElement.classList.remove("starting")');
  };
  const close = () => run('document.querySelector("dialog:modal").close()');

  // In an app's own browser the way to the package is a dialog.
  await cdp("Network.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/141 MicroMessenger/8.0" });
  await start({ assets: { app: "/app" } });
  await run("chat.empty(); chat.ready()");
  assert(await visible("#how article"));
  await check("the site");
  await tap("#site-app");
  assert(await visible("#app-address"));
  await check("the app's address");

  await start();
  await resume();
  await emit("HydrateLink", myAI);
  await emit("HydrateLink", theirAI);
  const say = (position, shown_body, who) => event({ t: "HydrateMessage", previous: -1, position, a: [{
    channel_id: "old", seq: String(position + 1), row: "0", note: { t: "Said", a: [] }, shown_body,
    author: "Maya", mine: false, agent: false, sent_at_ms: "500", ...who,
  }] });
  await say(0, "Hi");
  await say(1, "One line\nand another\nand one more", { author: "Lin", mine: true });
  await say(2, "Use `status`:\n\n```\npaid\n```", { author: "Maya 的 AI", agent: true });
  await check("a chat");
  await read('document.querySelector("#ime").focus()');
  await type("one\ntwo\nthree");
  await frame();
  await check("a longer message");

  await tap("#more");
  await check("the menu");
  await tap(".exit");
  await check("a question");
  await close();
  if (width < 768) {
    await tap("#more");
    await run('[...document.querySelectorAll("#dialog-body button")].find(b => b.innerText === "查看双方发言").click()');
    assert(await visible(".msg-dialog"));
    await check("what both people said");
    await close();
  }

  await event({ t: "Devices", a: [["here", "there"].map(id => ({
    id, name: id, this: id === "here", kind: "Phone", state: "In", added_at_ms: "500" }))] });
  await tap("#history");
  await check("the list");
  await tap("#profile");
  await check("my name");
  await tap("#open-devices");
  await waitFor(read, ".device-rows");
  await check("my devices");
  await tap(".device-rows li:last-child button");
  await check("removing a device");
  await close();

  await emit("Pair", "Ask", "003 456", true);
  await waitFor(read, ".pair-answers");
  await check("the same digits");
});
