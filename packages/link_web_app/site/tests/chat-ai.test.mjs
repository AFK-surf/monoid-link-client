// Node 24 and Chrome. Set CHROME to the browser executable if needed.
// node --test packages/link_web_app/site/tests/chat-ai.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { myAI, theirAI, channel, chat } from "./chat-harness.mjs";

test("native chat: confirmations", { timeout: 60000 }, async t => {
  const { read, frame, tap, type, cdp, enter, key, commands, visible, run, event, emit, say, mount, resume, speech, openHistory } = await chat(t);

  await t.test("ending a chat requires confirming the name now shown, even before the next paint", async () => {
    await mount({ width: 1280 });
    await resume();
    await tap("#more");
    await tap(".exit");
    const name = () => read('document.querySelector("#dialog-body strong").textContent');
    assert.equal(await name(), "Maya");
    const renamed = { ...channel("old", "peer"), peer_display_name: "Lin" };
    await run(`chat.receive({ t: "HydrateChannel", a: [${JSON.stringify(renamed)}] });
      document.querySelector(".choices .danger").click()`);
    assert.deepEqual(await commands("RemovePerson"), []);
    assert.equal(await name(), "Lin");
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await tap(".choices .danger", () => emit("HydrateChannel", channel("old", "peer")));
    assert.deepEqual(await commands("RemovePerson"), []);
    assert.equal(await name(), "Maya");
    await tap(".choices .danger");
    assert.deepEqual(await commands("RemovePerson"), [["old", "peer"]]);
  });

  await t.test("a touch finishing on a replacement warning cannot answer it", async () => {
    const touch = (selector, change) => tap(selector, change, null, true);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await mount({ width: 320 });
      await resume();
      await emit("HydrateLink", { ...theirAI, may_remove: true });
      const held = async (change, command) => {
        await touch(".choices .danger", change);
        assert.deepEqual(await commands(command), []);
        assert.equal(await read("document.activeElement.textContent"), "取消");
        await enter();
        assert.deepEqual(await commands(command), []);
        assert(!await visible("#chat-dialog"));
      };
      await touch("#more");
      await touch(".member");
      await touch(".managing .danger");
      await held(() => emit("HydrateLink", { ...theirAI, may_remove: true, owner: "Lin", label: "Lin 的 AI" }),
        "DisconnectLink");
      await touch("#more");
      await touch(".exit");
      await held(() => emit("HydrateChannel", { ...channel("old", "peer"), peer_display_name: "Lin" }),
        "RemovePerson");
      await emit("KeptElsewhere", true);
      await touch("#history");
      await touch("#profile");
      await touch("#dialog-body .danger");
      await held(() => emit("KeptElsewhere", false), "ClearLocalChats");
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });

  await t.test("a repeated tap cannot answer the confirmation it just opened", async () => {
    await mount({ width: 320 });
    await resume();
    await tap("#more");
    assert(await visible(".exit"));
    // At large text sizes the new button can be under the same finger.
    // Replay both native click counts, including a touch adjusted to the
    // edge of the replacement button. Keep this independent of font metrics.
    await run(`
      window.clickAt = (selector, y, detail = 1) => {
        const button = document.querySelector(selector);
        button.focus();
        pressAndClick(button, new PointerEvent("click", {
          bubbles: true, clientX: 160, clientY: y, pointerType: "touch", detail,
        }));
      };
      clickAt(".exit", 523);
      clickAt(".choices .danger", 516);
      if (document.querySelector(".choices .danger")) clickAt(".choices .danger", 523, 3);
    `);
    assert.deepEqual(await commands("RemovePerson"), []);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await enter();
    assert(!await visible("#chat-dialog"));
    await tap("#more");
    await run('clickAt(".exit", 523); clickAt(".choices .danger", 340)');
    assert.deepEqual(await commands("RemovePerson"), [["old", "peer"]]);
  });

  await t.test("a repeated tap on the backdrop keeps the new question open", async () => {
    await mount({ width: 390 });
    await resume();
    await tap("#more");
    // On a phone the menu sits at the bottom, but the question is centred.
    // The second tap can now land outside it, with a new click count.
    await run(`
      const box = document.querySelector(".exit").getBoundingClientRect();
      window.pressAt = (x, y) => pressAndClick(document.elementFromPoint(x, y),
        new PointerEvent("click", { bubbles: true, clientX: x, clientY: y, detail: 1 }));
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      pressAt(x, y);
      document.activeElement.blur();
      pressAt(x, y);
      document.activeElement.blur();
      pressAt(x, y);
    `);
    assert(await visible(".confirm .choices"));
    assert.deepEqual(await commands("RemovePerson"), []);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await run("pressAt(16, 16)");
    assert(!await visible("#chat-dialog"));
    assert.deepEqual(await commands("RemovePerson"), []);
  });

  await t.test("a dismissed answer cannot act on a later confirmation", async () => {
    await mount();
    await resume();
    await emit("HydrateLink", { ...theirAI, may_remove: true });
    await tap("#more");
    await tap(".member");
    await tap(".managing .danger");
    await run('window.previous = document.querySelector(".choices .danger")');
    await enter();
    await tap("#more");
    await tap(".exit");
    await run("previous.click()");
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert(await visible(".choices .danger"));
    await run('document.querySelector(".choices .danger").click()');
    assert.deepEqual(await commands("RemovePerson"), [["old", "peer"]]);
  });

  await t.test("a late absence or loss of permission cannot retarget a press", async () => {
    await mount({ width: 390 });
    await resume();
    await emit("HydrateLink", { ...myAI, may_remove: true });
    await emit("HydrateLink", theirAI);
    await emit("HydrateLink", { ...myAI, link_id: "hidden", visible: false, may_remove: true });
    await emit("HydrateLink", { ...myAI, link_id: "app", is_app_link: true, may_remove: true });
    await say("1", 0);
    await tap("#more");
    const mine = "#dialog-body .member:nth-child(2)";
    assert.deepEqual(await read('[...document.querySelectorAll(".member")].map(b => b.disabled)'), [true, false]);
    await emit("ChatHere", "old", [], [["L", "Works"]]);
    assert(await read(`!document.querySelector("${mine} i").hidden`));
    await tap(mine, () => emit("LinkDisconnected", "old", "L"));
    assert(await visible("#chat-title"));
    assert(await read(`document.querySelector("${mine}").disabled`));
    assert.deepEqual(await commands("DisconnectLink"), []);
    await tap("#dialog-close");
    await tap("#more");
    assert.deepEqual(await read('[...document.querySelectorAll(".member bdi")].map(b => b.textContent)'), ["Maya 的 AI"]);
    await tap("#dialog-body .exit");
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await enter();
    assert.deepEqual(await commands("RemovePerson"), []);
    await tap("#more");
    await tap("#dialog-body .exit");
    await emit("HydrateChannel", { ...channel("old", "peer"), may_remove: false });
    await tap(".choices .danger");
    assert.deepEqual(await commands("RemovePerson"), []);
  });

  await t.test("reconnection and revoked permission while confirming an AI change", async () => {
    await mount();
    await resume();
    const link = { channel_id: "old", link_id: "L", owner_is_me: true,
      state: "Connected", agent_label: "Codex", may_remove: true, call_back: "return" };
    await emit("HydrateLink", link);
    await emit("ChatHere", "old", ["peer"], [["L", "Away"]]);
    // With an AI in the bar the heading still reports the peer's
    // presence, without drawing a second status indicator.
    const online = () => speech("#chat-title", "heading");
    assert.deepEqual(await online(), ["Maya", "在线"]);
    await emit("WsConnectionState", false);
    assert.deepEqual(await online(), ["Maya", undefined]);
    assert(!await visible("#notice button"));
    await emit("WsConnectionState", true);
    await emit("HydrateLink", { ...link, call_back: "updated" });
    await tap("#notice button");
    assert.deepEqual(await read("copied"), ["updated"]);
    const note = () => read("document.querySelector('#chat-note').innerText");
    assert.equal(await note(), "已复制，粘贴给原来的 AI");
    await tap("#more");
    await tap("#dialog-body .member");
    assert.equal(await read("document.querySelector('#dialog-body button').textContent"), "叫它回来");
    await emit("HydrateLink", { ...link, call_back: "latest" });
    await tap("#dialog-body button:first-child");
    assert.deepEqual(await read("copied"), ["updated", "latest"]);
    assert.equal(await note(), "已复制，粘贴给原来的 AI");
    assert(!await visible("#chat-dialog"));
    await tap("#more");
    await tap("#dialog-body .member");
    await emit("ChatHere", "old", ["peer"], [["L", "Listens"]]);
    assert(await read('document.querySelector("#dialog-body button").disabled'));
    await tap("#dialog-body button:nth-child(2)");
    await read(`new Promise((ok, no) => {
      let n = 0;
      const f = () => document.querySelector("#dialog-title")?.textContent === "更换 AI" ? ok()
        : ++n > 120 ? no(Error("picker timeout")) : setTimeout(f, 20);
      f();
    })`);
    await emit("HydrateLink", { ...link, may_remove: false });
    await tap("#dialog-body button:nth-child(2)");
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert(!await visible("#chat-dialog"));
    assert.deepEqual(await read("copied"), ["updated", "latest"]);
  });

  await t.test("changing the AI opens the picker and only disconnects the old AI after copy or Comma succeeds", async () => {
    await mount({ assets: { comma: "/comma.mjs" } });
    await resume();
    await emit("HydrateLink", { ...myAI, may_remove: true });
    await run(`gives = ({ t, a: [place] }) => chat.receive({ t: "Gives", a: t === "WordsFor"
      ? [place, "WordsOf", "L", "echo mlk3_rep_123456 | monoid-link room join", "20000"]
      : [place, "LinkOf", place, link, "20000"] })`);
    const openPicker = async () => {
      await tap("#more");
      await tap("#dialog-body .member");
      await tap("#dialog-body button:first-child");
      await read(`new Promise((ok, no) => {
        let n = 0;
        const step = () => document.querySelector("#dialog-title")?.textContent === "更换 AI" ? ok(true)
          : ++n > 120 ? no(Error(document.querySelector("#chat-dialog")?.textContent || "timeout"))
          : requestAnimationFrame(step);
        step();
      })`);
    };
    // Cancelling the picker keeps old AI intact
    await openPicker();
    await tap("#dialog-close");
    assert.deepEqual(await commands("DisconnectLink"), []);
    // Local AI copy failure keeps old AI intact
    await run('window.yes = gives; gives = ({ a: [place] }) => chat.receive({ t: "GivesNot", a: [place, "WordsOf", "", "try later"] })');
    await openPicker();
    await tap("#dialog-body button:nth-child(2)");
    assert.deepEqual(await read("copied"), []);
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert.equal(await read("document.querySelector('#chat-note').innerText"), "try later");
    // Comma join failure keeps old AI intact
    await run(`(async () => {
      const m = await import("/comma.mjs");
      m.setCommaSession({ token: "cm_tok_rep", commaOrigin: "https://salix.comma.surf" });
      window.origFetch = window.fetch.bind(window);
      window.commaFail = true;
      window.fetch = async (url, init) => {
        if (String(url).endsWith("/v1/comma/monoid-link/join")) {
          if (window.commaFail) return new Response(JSON.stringify({ error: "server_error" }), { status: 500, headers: { "Content-Type": "application/json" } });
          return new Response(JSON.stringify({ session_id: "s_rep", status: "joined" }), { status: 200, headers: { "Content-Type": "application/json" } });
        }
        return window.origFetch(url, init);
      };
    })()`);
    await run('gives = cmd => { yes({ t: cmd.t, a: cmd.a }); }');
    await openPicker();
    await tap("#dialog-body button:first-child");
    await read(`new Promise((ok, no) => {
      let n = 0;
      const f = () => document.querySelector("#dialog-body")?.textContent.includes("暂时没能加入") ? ok()
        : ++n > 150 ? no(Error("comma fail timeout: " + document.querySelector("#chat-dialog")?.textContent))
        : setTimeout(f, 20);
      f();
    })`);
    assert.deepEqual(await commands("DisconnectLink"), []);
    await tap("#dialog-close");
    // Local AI copy success disconnects old AI
    await openPicker();
    await tap("#dialog-body button:nth-child(2)");
    assert.deepEqual(await read("[copied, activeCopy]"), [["echo mlk3_rep_123456 | monoid-link room join"], true]);
    assert.deepEqual(await commands("DisconnectLink"), [["old", "L"]]);
    await emit("LinkDisconnected", "old", "L");
    // Comma join success also disconnects old AI
    await emit("HydrateLink", { ...myAI, link_id: "L2", may_remove: true });
    await run('window.commaFail = false');
    await openPicker();
    await tap("#dialog-body button:first-child");
    await read(`new Promise((ok, no) => {
      let n = 0;
      const f = () => !document.querySelector("#chat-dialog").open ? ok()
        : ++n > 150 ? no(Error("comma ok timeout: " + document.querySelector("#chat-dialog")?.textContent))
        : setTimeout(f, 20);
      f();
    })`);
    assert.deepEqual(await commands("DisconnectLink"), [["old", "L"], ["old", "L2"]]);
    await emit("LinkDisconnected", "old", "L2");
    assert(await visible("#copy-ai"));
    assert.deepEqual(await read("copied"), ["echo mlk3_rep_123456 | monoid-link room join"]);
  });

  await t.test("an expired invitation still permits leaving when the room allows it", async () => {
    await mount({ width: 390 });
    await resume();
    const expired = { ...channel("old"), can_send: false, over: { t: "LinkRanOut" } };
    await emit("HydrateChannel", expired);
    await tap("#more");
    await tap("#dialog-body .exit");
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await enter();
    assert.deepEqual(await commands("LeaveChat"), []);
    await tap("#more");
    await tap("#dialog-body .exit");
    await tap(".choices .danger");
    assert.deepEqual(await commands("LeaveChat"), [["old"]]);
    await emit("HydrateChannel", { ...expired, may_leave: false, over: { t: "ILeft" } });
    await tap("#more");
    assert(!await visible("#dialog-body .exit"));
    assert(await visible("#menu-me"));
  });

  await t.test("web privacy explains who can read messages and copies on other devices", async () => {
    for (const safari of [false, true]) {
      await mount({ width: 390, safari });
      await resume();
      await emit("KeptElsewhere", true);
      await tap("#history");
      await tap("#profile");
      await tap("#account-info");
      assert.equal(await read('document.getElementById("dialog-title").innerText'), "隐私说明");
      const text = await read('document.getElementById("dialog-body").innerText');
      assert.match(text, /清除浏览器数据.*其他设备/);
      assert.equal(text.includes("七天"), safari);
      assert.match(text, /对方和聊天里的 AI 能读到你发的消息/);
      assert.doesNotMatch(text, /App|私聊|私下/);
      assert.match(text, /对方的同事也可能看到。\s+服务器看不到消息内容/);
      assert.match(text, /服务器看不到消息内容.*连了几台设备.*什么时候连的/);
    }
  });

  await t.test("a repeated click cannot retry or force clearing after a failure", async () => {
    for (const force of [false, true]) {
      await mount({ width: 390 });
      await resume();
      await type("keep this");
      await tap("#history");
      await tap("#profile");
      await tap("#dialog-body .danger");
      await run(`
        const click = b => {
          b.focus();
          pressAndClick(b, new MouseEvent("click", {
            bubbles: true, clientX: 44, clientY: 802, detail: 1,
          }));
        };
        click(document.querySelector(".choices .danger"));
        chat.receive({ t: "ClearChatsFailed", a: ["Offline"], retry_force: false, can_force: ${force} });
        window.retry = document.querySelector("#dialog-body .${force ? "danger" : "primary"}");
        click(retry);
      `);
      assert.deepEqual(await commands("ClearLocalChats"), [[false, false]]);
      assert.equal(await read("document.activeElement.id"), "dialog-close");
      await enter();
      assert(!await visible("#chat-dialog"));
      await run("retry.click()");
      assert.deepEqual(await commands("ClearLocalChats"), [[false, false]]);
      assert.equal(await read("editor.value"), "keep this");
    }
  });

  await t.test("only Pion authorizes clearing after a failure", async () => {
    await mount();
    await resume();
    await type("kept until cleared");
    await openHistory();
    await tap("#profile");
    await tap("#dialog-body .danger");
    await tap(".choices .danger");
    const failure = { t: "ClearChatsFailed", a: ["short"], clear_text: "detail",
      retry_force: false, can_force: false };
    await event(failure);
    assert.equal(await read("document.querySelector('#dialog-body p').textContent"), "detail");
    assert.equal(await read("editor.value"), "kept until cleared");
    assert(!await visible("#dialog-body .danger"));
    await tap("#dialog-body .primary");
    await event({ ...failure, can_force: true });
    // Its center can replace Retry under the pointer. Choose a different
    // spot on Clear anyway, then go back to the center for the last retry.
    await tap("#dialog-body .danger", null, 56);
    await event({ ...failure, retry_force: true });
    await tap("#dialog-body .primary");
    assert.deepEqual(await commands("ClearLocalChats"), [[false, false], [false, false], [true, false], [true, false]]);
    await emit("LocalChatsCleared");
    assert.equal(await read("editor.value"), "");
    assert(await visible("#history"));
    assert(await visible("#copy-ai") && await visible("#invite"));
  });

  await t.test("what another device of theirs has as well is not said to be gone", async () => {
    for (const elsewhere of [false, true]) {
      await mount();
      await resume();
      if (elsewhere) await emit("KeptElsewhere", true);
      await openHistory();
      await tap("#profile");
      await tap("#dialog-body .danger");
      const said = await read("document.querySelector('#dialog-body p').textContent");
      assert.equal(said.includes("找不回来"), !elsewhere);
      if (!elsewhere) assert.match(said, /只存在这台设备上的聊天/);
      assert.equal(said.includes("别的设备上的聊天不动"), elsewhere);
    }
  });

  await t.test("a press cannot clear chats under an outdated warning", async () => {
    await mount();
    await resume();
    await type("in flight");
    await enter();
    const [[id, request]] = await commands("SendMessage");
    await openHistory();
    await tap("#profile");
    await tap("#dialog-body .danger");
    const detail = () => read("document.querySelector('#dialog-body p').innerText");
    assert.match(await detail(), /1 条消息.*只存在这里的聊天.*找不回来/);
    await emit("KeptElsewhere", true);
    assert.match(await detail(), /1 条消息.*别的设备上的聊天不动/);
    await tap(".choices .danger", () => emit("KeptElsewhere", false));
    assert.deepEqual(await commands("ClearLocalChats"), []);
    assert.match(await detail(), /1 条消息.*找不回来/);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await emit("MessageSendResult", request, id, true, false, "");
    assert.doesNotMatch(await detail(), /没确定发出/);
    await run(`chat.receive({ t: "KeptElsewhere", a: [true] });
      document.querySelector(".choices .danger").click()`);
    assert.deepEqual(await commands("ClearLocalChats"), [], "check again before the next paint");
    assert.match(await detail(), /别的设备上的聊天不动/);
    // Queue the second click now so even a slow test runner delivers a
    // double click's timestamps after the last-copy warning is redrawn.
    await run(`document.addEventListener("click", e => {
      window.again = new MouseEvent("click", {
        bubbles: true, clientX: e.clientX, clientY: e.clientY, detail: 1,
      });
    }, { once: true })`);
    await tap(".choices .danger");
    await emit("KeptElsewhere", false);
    const lastCopy = { t: "ClearChatsFailed", a: ["Only here"], ask_again: true,
      retry_force: false, can_force: false };
    await event(lastCopy);
    assert.match(await detail(), /找不回来/);
    assert.deepEqual(await read('[...document.querySelectorAll(".choices button")].map(b => b.innerText)'), ["取消", "清除"]);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true]]);
    await emit("KeptElsewhere", true);
    assert.match(await detail(), /别的设备上的聊天不动/);
    await emit("KeptElsewhere", false);
    assert.match(await detail(), /找不回来/);
    await run(`pressAndClick(document.querySelector(".choices .danger"), again)`);
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true]]);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await key("Tab", 9);
    assert.equal(await read("document.activeElement.textContent"), "清除");
    await enter();
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true], [false, false]]);
  });

  await t.test("a late warning about the last copy needs a fresh click", async () => {
    await mount({ width: 390, lang: "en" });
    await resume();
    await emit("KeptElsewhere", true);
    await tap("#history");
    await tap("#profile");
    await tap("#dialog-body .danger");
    await run(`
      window.press = () => {
        const b = document.querySelector(".choices .danger");
        b.focus();
        pressAndClick(b, new MouseEvent("click", { bubbles: true, clientX: 44, clientY: 802, detail: 1 }));
      };
      press();
    `);
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true]]);
    // The reply is late, but the next click lands as the warning changes.
    await read("new Promise(resolve => setTimeout(resolve, 1500))");
    await run(`
      chat.receive({ t: "KeptElsewhere", a: [false] });
      chat.receive({ t: "ClearChatsFailed", a: ["Only here"], ask_again: true });
      press();
    `);
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true]]);
    assert.equal(await read("document.activeElement.textContent"), "Cancel");
    await read("new Promise(resolve => setTimeout(resolve, 550))");
    await run("press()");
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true], [false, false]]);
  });

  await t.test("each retry counts on what the question said of my other devices", async () => {
    const failure = { t: "ClearChatsFailed", a: ["short"], retry_force: false, can_force: true };
    const last = async command => assert.deepEqual((await commands("ClearLocalChats")).at(-1), command);
    for (const force of [false, true]) {
      // Clear anyway takes the center of Retry. Press off its center.
      const again = () => force ? tap("#dialog-body .danger", null, 56) : tap("#dialog-body .primary");
      await mount({ width: 390 });
      await resume();
      await emit("KeptElsewhere", true);
      await tap("#history");
      await tap("#profile");
      await tap("#dialog-body .danger");
      await tap(".choices .danger");
      await last([false, true]);
      // The other device let go of them. This page still shows the failure.
      await event(failure);
      await emit("KeptElsewhere", false);
      await again();
      await last([force, true]);
      await event({ ...failure, a: ["Only here"], ask_again: true, can_force: false });
      assert.match(await read("document.querySelector('#dialog-body p').innerText"), /找不回来/);
      // A copy that is there again by the press is on screen by then, too.
      await tap(".choices .danger", () => emit("KeptElsewhere", true));
      assert.equal((await commands("ClearLocalChats")).length, 2);
      await emit("KeptElsewhere", false);
      await tap(".choices .danger");
      await last([false, false]);
      await event(failure);
      await emit("KeptElsewhere", true);
      await again();
      await last([force, false]);
    }
  });

  await t.test("a warning about the last copy can be cancelled without losing a draft", async () => {
    await mount({ width: 390, lang: "en" });
    await resume();
    await emit("KeptElsewhere", true);
    await type("keep this");
    await tap("#history");
    await tap("#profile");
    await tap("#dialog-body .danger");
    await tap(".choices .danger");
    await emit("KeptElsewhere", false);
    await event({ t: "ClearChatsFailed", a: ["Only here"], ask_again: true });
    assert.equal(await read("document.activeElement.textContent"), "Cancel");
    await enter();
    assert(!await visible(".choices"));
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true]]);
    assert.equal(await read("editor.value"), "keep this");
  });
});

test("same-name AIs in one chat", { timeout: 60000 }, async t => {
  const { read, tap, cdp, commands, visible, event, emit, mount, resume, speech } = await chat(t);
  const first = { ...myAI, may_remove: true };
  const second = { ...first, link_id: "second", call_back: "bring back the second" };
  const third = { ...first, link_id: "third" };
  const links = (...rows) => event(...rows.map(link => ({ t: "HydrateLink", a: [link] })));
  const text = s => read(`document.querySelector("${s}").textContent`);
  const row = ".member:nth-child(2)";
  const remove = ".managing .danger", yes = ".confirm .danger";
  const touch = (selector, change) => tap(selector, change, null, true);

  for (const width of [390, 1280]) {
    await t.test("the second row, its actions and the actual removal agree at " + width, async () => {
      await mount({ width });
      await resume();
      await links(first, second);
      await emit("ChatHere", "old", [], [["L", "Listens"], ["second", "Listens"]]);
      await tap("#more");
      assert.equal((await speech(".member"))[0], "最近有活动 我的 AI Claude");
      assert.equal((await speech(row))[0], "最近有活动 我的 AI Claude（2）");
      assert.equal(await text(row + " small"), "Claude（2）");
      await tap(row);
      const name = "我的 Claude（2）";
      assert.equal(await text("#dialog-title"), name);
      assert.equal((await speech("#dialog-title", "heading"))[0], name);
      assert.equal((await speech(remove))[0], "移出" + name);
      await tap(remove);
      assert.equal(await text("#dialog-title"), "移出 AI？");
      assert.equal((await speech("#dialog-title", "heading"))[0], "移出 AI？");
      assert.equal(await text(".confirm strong"), name);
      assert.deepEqual(await commands("DisconnectLink"), []);
      await tap(yes);
      assert.deepEqual(await commands("DisconnectLink"), [["old", "second"]]);
    });
  }

  await t.test("only earlier visible names of this owner count, including read-only rows", async () => {
    for (const [lang, number] of [["zh", "（3）"], ["zh-TW", "（3）"], ["ja", "（3）"], ["en", " (3)"], ["ko", "(3)"]]) {
      await mount({ width: 390, lang });
      await resume();
      await links(
        { ...first, link_id: "hidden", visible: false },
        { ...first, link_id: "other", channel_id: "other" },
        { ...first, link_id: "app", is_app_link: true },
        { ...first, link_id: "gone", state: "DisconnectedBlinded" },
        { ...myAI, link_id: "waiting", state: "WaitingRedeem" },
        myAI, { ...theirAI, agent_label: "Claude" },
        { ...second, agent_label: "Claude (2)" }, { ...third, agent_label: "c　LAUDE" },
      );
      await tap("#more");
      assert.deepEqual(await read(`[...document.querySelectorAll(".member")].map(b =>
        [b.querySelector("small").textContent, b.disabled])`), [
        ["Claude", true], ["Claude", true], ["Claude (2)", false], ["c　LAUDE" + number, false],
      ], lang);
      await tap(".member:nth-child(4)");
      assert((await text("#dialog-title")).endsWith(number));
      await tap(remove);
      assert((await text(".confirm strong")).endsWith(number));
    }
  });

  await t.test("long names leave the number on screen and the full name in the question", async () => {
    const owner = "Maya ".repeat(14).trim(), app = "Translation".repeat(7);
    const peer = { ...theirAI, may_remove: true, owner, label: owner + "'s AI", agent_label: app };
    const fits = selector => read(`(() => {
      const node = document.querySelector("${selector}"), dialog = document.querySelector("#chat-dialog");
      const bounds = node.getBoundingClientRect(), box = dialog.getBoundingClientRect();
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let t; (t = walker.nextNode());) {
        const i = t.data.search(/[(（]2[)）]/);
        if (i < 0) continue;
        const range = new Range();
        range.setStart(t, i);
        range.setEnd(t, i + 3);
        const r = range.getBoundingClientRect();
        return r.width > 0 && r.left >= bounds.left - 1 && r.right <= bounds.right + 1 &&
          r.top >= box.top && r.bottom <= box.bottom && dialog.scrollWidth <= dialog.clientWidth + 1;
      }
    })()`);
    for (const width of [320, 1280]) {
      await mount({ width, lang: "en" });
      await resume();
      await links(peer, { ...peer, link_id: "second" });
      await tap("#more");
      assert.equal(await text(row + " small"), app + " (2)");
      assert(await fits(row + " small"));
      await tap(row);
      assert(await fits("#dialog-title"));
      assert((await text(remove)).endsWith(" (2)"));
      assert(await fits(remove));
      await tap(remove);
      assert.equal(await text(".confirm strong"), peer.label + " · " + app + " (2)");
      assert(await fits(".confirm strong"));
      assert.deepEqual(await commands("DisconnectLink"), []);

      await mount({ width });
      await resume();
      const agent_label = "翻译".repeat(40);
      await links({ ...first, agent_label }, { ...second, agent_label });
      await emit("ChatHere", "old", [], [["L", "Away"], ["second", "Away"]]);
      await tap("#more");
      await tap(row);
      assert(await fits(".managing #dialog-body button"));
      assert(await fits(remove));
      await tap(remove);
      assert.equal(await text(".confirm strong"), "我的" + agent_label + "（2）");
    }
  });

  await t.test("an empty product and AI share a name, and calling back follows the chosen AI", async () => {
    await mount({ width: 320 });
    await resume();
    await links({ ...first, agent_label: "" }, { ...second, agent_label: "AI" });
    await emit("ChatHere", "old", [], [["L", "Away"], ["second", "Away"]]);
    assert.equal(await text("#notice button"), "叫我的 AI 回来");
    await tap("#more");
    assert.equal(await text(".member bdi"), "我的 AI");
    assert.equal(await text(row + " bdi"), "我的 AI（2）");
    await tap(row);
    assert.equal(await text("#dialog-title"), "我的 AI（2）");
    assert.equal(await text(".managing #dialog-body button"), "叫我的 AI（2）回来");
    await tap(".managing #dialog-body button");
    assert.deepEqual(await read("copied"), ["bring back the second"]);
    assert.deepEqual(await commands("DisconnectLink"), []);
  });

  await t.test("the only one to call back can still be second in the menu", async () => {
    await mount({ width: 320 });
    await resume();
    await links({ ...first, state: "PendingAdmit" }, second);
    await emit("ChatHere", "old", [], [["second", "Away"]]);
    assert.equal((await speech("#notice button"))[0], "叫 Claude（2）回来");
    await tap("#notice button", () => links({ ...second, call_back: "new words for the second" }));
    assert.deepEqual(await read("copied"), ["new words for the second"]);
    await emit("LinkAdmitted", "old", "L");
    assert(!await visible("#step-ai"));
    await tap("#more");
    assert.equal((await speech(row))[0], "我的 AI Claude（2） 没在看聊天");
  });

  await t.test("neither a held choice nor a held answer can move to the next AI", async () => {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await mount({ width: 390 });
      await resume();
      await links(first, second, third);
      await touch("#more");
      await touch(row, () => emit("LinkDisconnected", "old", "second"));
      assert(!await visible(remove));
      assert(await read(`document.querySelector("${row}").disabled`));
      assert.equal(await text(".member:nth-child(3) small"), "Claude（2）");
      await touch(".member:nth-child(3)");
      await touch(remove);
      await touch(yes, () => emit("LinkDisconnected", "old", "L"));
      assert.deepEqual(await commands("DisconnectLink"), []);
      assert.equal(await text(".confirm strong"), "我的 AI（Claude）");
      assert.equal(await read("document.activeElement.textContent"), "取消");
      // Start a new tap outside the guard against double-tapping a warning.
      await read("new Promise(resolve => setTimeout(resolve, 550))");
      await touch(yes);
      assert.deepEqual(await commands("DisconnectLink"), [["old", "third"]]);
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });

  await t.test("a replacement with the same number cannot inherit a confirmation", async () => {
    await mount({ width: 1280 });
    await resume();
    await links(first, second, third);
    await tap("#more");
    await tap(row);
    await tap(remove);
    assert.equal(await text(".confirm strong"), "我的 Claude（2）");
    await tap(yes, () => emit("LinkDisconnected", "old", "second"));
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert.equal(await text(".confirm strong"), "已离开");
    assert.equal(await read("document.activeElement.textContent"), "取消");
  });

  await t.test("a call back cannot move under a finger as the first AI leaves", async () => {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    try {
      await mount({ width: 390 });
      await resume();
      await links(first, second);
      await emit("ChatHere", "old", [], [["L", "Away"], ["second", "Away"]]);
      assert.equal(await text("#notice button"), "叫 Claude 回来");
      await touch("#notice button", () => emit("LinkDisconnected", "old", "L"));
      assert.deepEqual(await read("copied"), []);
      assert.equal(await text("#notice button"), "叫它回来");
      await touch("#notice button");
      assert.deepEqual(await read("copied"), ["bring back the second"]);
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});

test("an AI joining or leaving keeps one editor, draft, selection and send action", async t => {
  const { read, run, commands, emit, mount, resume, tap, type, speech } = await chat(t);
  for (const [width, lang, message] of [
    [320, "zh", "发消息"], [390, "zh-TW", "傳訊息"], [1280, "en", "Message"],
    [390, "ja", "メッセージ"], [1280, "ko", "메시지"],
  ]) {
    await mount({ width, lang });
    await resume();
    const check = async () => {
      assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection, editor.placeholder]"),
        ["Tuesday", 1, 4, "backward", message + "…"]);
      assert.equal((await speech("#ime", "textbox"))[0], message);
    };
    await tap("#ime");
    await type("Tuesday");
    await run('editor.setSelectionRange(1, 4, "backward")');
    await check();
    await emit("HydrateLink", myAI);
    await check();
    await emit("HydrateLink", { ...myAI, state: "DisconnectedBlinded" });
    await check();
    await tap("#send");
    assert.deepEqual((await commands("SendMessage")).map(([id, , text]) => [id, text]), [["old", "Tuesday"]]);
  }
});

test("losing the device during a press cannot confirm a new send", async t => {
  const { read, frame, cdp, tap, type, commands, visible, emit, mount, resume } = await chat(t);
  await mount({ width: 390 });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await resume();
  await emit("HydrateLink", myAI);
  await tap("#ime", null, null, true);
  await type("old draft");
  await tap("#send", async () => {
    await emit("RemovedHere", "Mac · Safari");
    assert.equal(await read("editor.value"), "");
    await type("new draft");
  }, null, true);
  assert.deepEqual(await commands("SendMessage"), []);
  assert.deepEqual(await commands("StartAnew"), []);
  assert(await visible("#removed-here"));
  assert.equal(await read("editor.value"), "new draft");
  await tap("#send", null, null, true);
  await frame();
  assert.deepEqual(await commands("StartAnew"), [[]]);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
});

test("a press on Retry cannot move to another message", async t => {
  const { mount, resume, tap, cdp, emit, commands } = await chat(t);
  await mount({ width: 390 });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await resume();
  const restore = req_id => emit("UnsentMessages", [{ channel_id: "old", req_id, shown_body: "Tuesday",
    at_ms: "500", state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
  const retry = ".msg-actions button:last-child";
  await restore("first");
  await tap(retry, () => restore("second"), null, true);
  assert.deepEqual(await commands("SendAgain"), []);
  await tap(retry, null, null, true);
  assert.deepEqual(await commands("SendAgain"), [["old", "second"]]);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
});

test("folding consecutive AI replies keeps the latest reply, notices and drafts", async t => {
  const { mount, resume, read, run, frame, emit, say, tap } = await chat(t);
  const toggle = async () => {
    await tap("#more");
    await tap("#fold-ai");
    await frame();
  };
  const rows = () => read('[...document.querySelectorAll(".msg-center .msg-row")].map(n => n.dataset.seq)');
  await mount({});
  await resume();
  await say("1", 0, true);
  await say("2", 1, true);
  await emit("HydrateMessage", { channel_id: "old", previous: -1, position: 2,
    seq: "3", row: "0", note: { t: "PersonIn", text: "Maya joined" } });
  await run('editor.value = "draft"');
  await toggle();
  assert.deepEqual(await rows(), ["2", "3"]);
  assert.equal(await read('document.querySelector(".msg-note").textContent'), "Maya joined");
  await say("4", 3, true);
  assert.deepEqual(await rows(), ["3", "4"]);
  assert.equal(await read("editor.value"), "draft");
  await toggle();
  assert.deepEqual(await rows(), ["1", "2", "3", "4"]);
});

test("privacy dialog surfaces Comma module failure with retry instead of dropping paragraphs", async t => {
  const { mount, resume, tap, read, visible } = await chat(t);
  await mount({ width: 390, assets: { comma: "/missing-comma.mjs" } });
  await resume();
  await tap("#history");
  await tap("#profile");
  await tap("#account-info");
  await read(`new Promise((ok, no) => {
    let n = 0;
    const step = () => document.querySelector("#privacy-comma [role=alert]") ? ok()
      : ++n > 120 ? no(Error("missing retry alert")) : requestAnimationFrame(step);
    step();
  })`);
  assert(await visible("#privacy-comma [role=alert]"));
  assert.equal(await read('document.querySelector("#privacy-comma button").textContent'), "重试");
});

test("legacy app.monoid.build invitation links are intercepted and not sent as plaintext", async t => {
  const { mount, resume, run, enter, commands } = await chat(t);
  await mount({ width: 1280 });
  await resume();
  await run('editor.value = "https://app.monoid.build/join#legacytoken123"; editor.dispatchEvent(new Event("input"))');
  await enter();
  assert.deepEqual(await commands("SendMessage"), []);
});

test("desktop expanded sidebar hides duplicate #app-me button and shows it when collapsed", async t => {
  const { mount, resume, read, tap } = await chat(t);
  await mount({ width: 1280 });
  await resume();
  assert.equal(await read('document.querySelector("#app-me").hidden'), true);
  await tap("#list-close");
  assert.equal(await read('document.querySelector("#app-me").hidden'), false);
  await tap("#history");
  assert.equal(await read('document.querySelector("#app-me").hidden'), true);
});

test("bare /join and /privacy flags open the expected dialogs on ready", async t => {
  const { mount, run, read, visible } = await chat(t);
  await mount({ home: true, bareJoin: true });
  await run("chat.ready()");
  assert(await visible("#chat-dialog"));
  assert.match(await read('document.querySelector("#dialog-title").textContent'), /链接不完整/);
  assert(await read('document.querySelector("#chat-dialog").classList.contains("quiet-focus")'));

  await mount({ home: true, openPrivacy: true });
  await run("chat.ready()");
  assert(await visible("#chat-dialog"));
  assert.equal(await read('document.querySelector("#dialog-title").textContent'), "隐私说明");
});

test("typing on front focuses #ime and saveDraft restores once for same account and room only", async t => {
  const { mount, run, read, key } = await chat(t);
  await mount({ home: true });
  await run("chat.ready(); document.activeElement?.blur()");
  await key("a", 65);
  assert.equal(await read("document.activeElement.id"), "ime");
  await run('editor.value = "tab draft"; editor.dispatchEvent(new Event("input")); chat.saveDraft()');
  const saved = await read('JSON.parse(sessionStorage.getItem("mlk_td"))');
  assert.equal(saved.t, "tab draft");
  assert.equal(saved.u, "guest");
  // Same account & home target restores once and deletes key
  await run('editor.value = ""; editor.dispatchEvent(new Event("input"))');
  await mount({ home: true });
  await run(`sessionStorage.setItem("mlk_td", ${JSON.stringify(JSON.stringify(saved))}); chat.ready()`);
  assert.equal(await read("editor.value"), "tab draft");
  assert.equal(await read('sessionStorage.getItem("mlk_td")'), null);
  // Different account does NOT restore
  await mount({ home: true });
  await run(`sessionStorage.setItem("mlk_td", ${JSON.stringify(JSON.stringify({ u: "other-user", r: "", t: "secret" }))}); chat.ready()`);
  assert.equal(await read("editor.value"), "");
  assert.equal(await read('sessionStorage.getItem("mlk_td")'), null);
});
