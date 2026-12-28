// Node 24 and Chrome. Set CHROME to the browser executable if needed.
// node --test packages/link_web_app/site/tests/chat-ai.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { myAI, theirAI, channel, chat } from "./chat-harness.mjs";

test("native chat: confirmations", { timeout: 60000 }, async t => {
  const { read, frame, tap, type, cdp, enter, key, commands, visible, run, event, emit, say, mount, resume, speech } = await chat(t);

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
    assert(await visible("#show-people"));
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
    assert(!await visible("#chat-help button"));
    await emit("WsConnectionState", true);
    await emit("HydrateLink", { ...link, call_back: "updated" });
    await tap("#chat-help button");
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
    await emit("HydrateLink", { ...link, may_remove: false });
    await tap(".choices .danger");
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert(!await visible("#chat-dialog"));
    assert.deepEqual(await read("copied"), ["updated", "latest"]);
  });

  await t.test("changing the AI copies words for another one in the same press, and leaves the one there without them", async () => {
    await mount();
    await resume();
    await emit("HydrateLink", { ...myAI, may_remove: true });
    const change = async () => {
      await tap("#more");
      await tap("#dialog-body .member");
      await tap("#dialog-body button:first-child");
      await tap(".choices .danger");
    };
    await run('window.yes = gives; gives = ({ a: [place] }) => chat.receive({ t: "GivesNot", a: [place, "WordsOf", "", "try later"] })');
    await change();
    assert.deepEqual(await read("copied"), []);
    assert.deepEqual(await commands("DisconnectLink"), []);
    assert.equal(await read("document.querySelector('#chat-note').innerText"), "try later");
    await run('gives = cmd => { yes({ t: cmd.t, a: cmd.a }); }');
    await change();
    assert.deepEqual(await read("[copied, activeCopy]"), [["instructions"], true]);
    assert.deepEqual(await commands("DisconnectLink"), [["old", "L"]]);
    await emit("LinkDisconnected", "old", "L");
    assert(await visible("#copy-ai"));
    assert.deepEqual(await read("copied"), ["instructions"]);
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
    assert(!await visible("#more"), "no empty menu");
  });

  await t.test("web privacy explains the shared editor and copies on other devices", async () => {
    for (const safari of [false, true]) {
      await mount({ width: 390, safari });
      await resume();
      await emit("KeptElsewhere", true);
      await tap("#history");
      await tap("#profile");
      await tap("#dialog-body button.primary + button");
      assert.equal(await read('document.getElementById("dialog-title").innerText'), "隐私说明");
      const text = await read('document.getElementById("dialog-body").innerText');
      assert.match(text, /清除浏览器数据.*其他设备/);
      assert.equal(text.includes("七天"), safari);
      assert.match(text, /在这里发的话，双方和加入的 AI 都能看到/);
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
    await tap("#history");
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
    assert(!await visible("#history"));
    assert(await visible("#brand"));
  });

  await t.test("what another device of theirs has as well is not said to be gone", async () => {
    for (const elsewhere of [false, true]) {
      await mount();
      await resume();
      if (elsewhere) await emit("KeptElsewhere", true);
      await tap("#history");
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
    await tap("#history");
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
    assert.deepEqual(await read('[...document.querySelectorAll(".choices button")].map(b => b.innerText)'), ["清除", "取消"]);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true]]);
    await emit("KeptElsewhere", true);
    assert.match(await detail(), /别的设备上的聊天不动/);
    await emit("KeptElsewhere", false);
    assert.match(await detail(), /找不回来/);
    await run(`pressAndClick(document.querySelector(".choices .danger"), again)`);
    assert.deepEqual(await commands("ClearLocalChats"), [[false, true]]);
    assert.equal(await read("document.activeElement.textContent"), "取消");
    await key("Tab", 9, 8);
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
    assert.equal(await text("#chat-help button"), "叫我的 AI 回来");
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
    assert.equal((await speech("#chat-help button"))[0], "叫 Claude（2）回来");
    await tap("#chat-help button", () => links({ ...second, call_back: "new words for the second" }));
    assert.deepEqual(await read("copied"), ["new words for the second"]);
    await emit("LinkAdmitted", "old", "L");
    assert.deepEqual(await read('[...document.querySelectorAll("#chat-agents bdi")].map(b => b.textContent)'),
      ["我的 AI"]);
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
      assert.equal(await text("#chat-help button"), "叫 Claude 回来");
      await touch("#chat-help button", () => emit("LinkDisconnected", "old", "L"));
      assert.deepEqual(await read("copied"), []);
      assert.equal(await text("#chat-help button"), "叫它回来");
      await touch("#chat-help button");
      assert.deepEqual(await read("copied"), ["bring back the second"]);
    } finally {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});

test("same-name AIs require a fresh press if the sole private recipient loses its number", async t => {
  const { mount, resume, emit, tap, type, commands, read } = await chat(t, { privateComposer: true });
  await mount({ width: 390 });
  await resume();
  await emit("HydrateLink", myAI);
  await emit("HydrateLink", { ...myAI, link_id: "second" });
  await emit("TakesAsides", "old", ["second"]);
  await tap("#audience");
  await type("for the second");
  await tap("#send", () => emit("LinkDisconnected", "old", "L"));
  assert.deepEqual(await commands("TellMyAi"), []);
  assert.equal(await read("editor.value"), "for the second");
  await tap("#send");
  assert.deepEqual((await commands("TellMyAi")).map(([id, , words, ids]) => [id, words, ids]),
    [["old", "for the second", ["second"]]]);
  assert.deepEqual(await commands("SendMessage"), []);
});

test("the web editor stays shared while private messages from another device stay private", async t => {
  const { read, run, commands, emit, event, mount, resume, tap, type, visible } = await chat(t);
  for (const width of [390, 1280]) {
    await mount({ width });
    await resume();
    await emit("HydrateLink", myAI);
    await tap("#ime");
    await type("Tuesday");
    await run('editor.setSelectionRange(1, 4, "backward")');
    await emit("TakesAsides", "old", ["L"]);
    assert(!await visible("#audience"));
    await event({ t: "HydrateMessage", previous: -1, position: 0, a: [{
      channel_id: "old", row: "0", seq: "1", agent: true, alone: true, mine: true,
      note: { t: "Said", a: [] }, author: "我的 AI", shown_body: "Only for Lin", sent_at_ms: "500",
    }] });
    await run('document.querySelector("#audience").click()');
    assert.match(await read('document.querySelector(".msg-private .msg-author").innerText'), /^我的 AI\s+仅你可见$/);
    assert.match(await read('document.querySelector("#messages").innerText'), /仅你可见[\s\S]*Only for Lin/);
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection, editor.placeholder]"),
      ["Tuesday", 1, 4, "backward", "双方都能看到"]);
    await tap("#send");
    assert.deepEqual((await commands("SendMessage")).map(a => a[2]), ["Tuesday"]);
    assert.deepEqual(await commands("TellMyAi"), []);
    await tap("#history");
    assert.doesNotMatch(await read('document.querySelector("#rooms").innerText'), /Only for Lin/);
  }
});

test("retrying a private message on the web keeps the original request separate from the shared draft", async t => {
  const { read, run, commands, emit, mount, resume, tap, type } = await chat(t);
  const retry = ".msg-actions button:last-child";
  const label = () => read('document.querySelector(".msg-actions button:last-child").innerText');
  for (const width of [390, 1280]) {
    await mount({ width });
    await resume();
    await emit("HydrateLink", myAI);
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Other" });
    await emit("TakesAsides", "old", ["L"]);
    await emit("UnsentMessages", [{ channel_id: "old", req_id: "private", shown_body: "Only for my AI",
      alone: true, at_ms: "500", state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
    assert.match(await read('document.querySelector("#messages").innerText'), /只有你的 AI 看得到/);
    await tap("#ime");
    await type("Tuesday");
    await run('editor.setSelectionRange(1, 4, "backward")');
    assert.equal(await label(), "再发给 Claude");
    await tap(retry, () => emit("TakesAsides", "old", ["B"]), null, width === 390);
    assert.deepEqual(await commands("TellMyAi"), []);
    assert.equal(await label(), "再发给 Other");
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Helper" });
    assert.equal(await label(), "再发给 Helper");
    await emit("HydrateLink", { ...myAI, link_id: "B" });
    assert.equal(await label(), "再发给 Claude（2）");
    await tap(retry, () => emit("HydrateLink", { ...myAI, agent_label: "Other" }), null, width === 390);
    assert.deepEqual(await commands("TellMyAi"), []);
    assert.equal(await label(), "再发给 Claude");
    await emit("HydrateLink", myAI);
    await emit("TakesAsides", "old", ["B", "L"]);
    assert.equal(await label(), "再发给我的 2 个 AI");
    await emit("TakesAsides", "old", []);
    assert(await read('document.querySelector(".msg-actions button:last-child").disabled'));
    assert.equal(await label(), "再发一次");
    await emit("TakesAsides", "old", ["L"]);
    assert.equal(await label(), "再发给 Claude");
    await tap(retry);
    assert.deepEqual(await commands("TellMyAi"), [["old", "private", "Only for my AI", ["L"]]]);
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
      ["Tuesday", 1, 4, "backward"]);
    assert.deepEqual(await commands("SendMessage"), []);
    assert.deepEqual(await commands("SendAgain"), []);
  }
});

test("native chat: speaking to my AI only", { timeout: 45000 }, async t => {
  const { read, run, commands, frame, emit, event, mount, resume, tap, enter, type, visible, cdp } =
    await chat(t, { privateComposer: true });
  const own = async (id = "old") => {
    await emit("TakesAsides", id, ["L"]);
    await emit("HydrateLink", { ...myAI, channel_id: id });
  };
  const writes = async () => (await commands("TellMyAi")).map(([id, , text]) => [id, text]);
  const choose = async name => {
    await tap("#history");
    await tap('#rooms button[aria-label="' + name + '"]');
  };
  const status = () => read('document.querySelector("#audience")?.innerText');
  const line = (position, shown_body, agent = false, alone = true, previous = -1) =>
    event({ t: "HydrateMessage", previous, position, a: [{
      channel_id: "old", row: "0", seq: String(position + 1), agent, alone, mine: true,
      note: { t: "Said", a: [] }, author: agent ? "我的 AI" : "Lin", shown_body, sent_at_ms: "500",
    }] });

  await t.test("the full recipient list and my connected links must agree", async () => {
    await mount({ width: 390 });
    await emit("HydrateChannel", channel("old", "peer"));
    await emit("HydrateLink", theirAI);
    await emit("GoOnWith", "old");
    await run("chat.ready()");
    assert(!await visible("#audience"));
    await emit("TakesAsides", "old", ["R"]);
    assert(!await visible("#audience"));
    await emit("HydrateLink", myAI);
    assert(!await visible("#audience"));
    await emit("TakesAsides", "old", ["L"]);
    assert.equal(await status(), "改为只跟我的 AI 说");
    await emit("TakesAsides", "old", []);
    assert(!await visible("#audience"));
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    await emit("TakesAsides", "old", ["B", "L"]);
    assert.equal(await status(), "改为只跟我的 AI 说");
    await emit("TakesAsides", "old", ["B"]);
    assert.equal(await status(), "改为只跟我的 AI 说");
  });

  await t.test("late support for private replies leaves the public editor and its selection in place", async () => {
    await mount({ width: 320 });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 1 });
    await run('document.documentElement.style.fontSize = "32px"');
    await resume();
    await emit("HydrateLink", myAI);
    const editorState = async () => {
      await frame();
      return read(`[editor.placeholder, editor.value, editor.selectionStart, editor.selectionEnd,
        document.activeElement === editor, editor.offsetHeight, editor.getBoundingClientRect().bottom]`);
    };
    for (const draft of ["", "one\ntwo\nthree\nfour\nfive\nsix"]) {
      await emit("TakesAsides", "old", []);
      assert(!await visible("#audience"));
      await run("editor.focus()");
      if (draft) {
        await type(draft);
        await run("editor.setSelectionRange(1, 5)");
      }
      const before = await editorState();
      await emit("TakesAsides", "old", ["L"]);
      assert(await visible("#audience"));
      assert.deepEqual(await editorState(), before);
      assert.equal(await read("editor.placeholder"), "双方都能看到");
    }
    assert.deepEqual(await writes(), []);
  });

  await t.test("both audience hints fit the empty editor on a short phone at double text size", async () => {
    await mount({ width: 320, lang: "en" });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 320, mobile: true, deviceScaleFactor: 2 });
    await run('document.documentElement.style.fontSize = "32px"');
    await resume();
    await own();
    const fits = () => read("editor.scrollHeight <= editor.clientHeight + 1");
    const shared = await read("editor.placeholder");
    const sharedFits = await fits();
    await tap("#audience");
    assert.notEqual(await read("editor.placeholder"), shared);
    assert.deepEqual([sharedFits, await fits()], [true, true]);
  });

  await t.test("losing the device while pressing Send discards both drafts and never confirms a new send", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    await own();
    await type("old public");
    await tap("#audience", null, null, true);
    await type("old private");
    await tap("#send", async () => {
      await emit("RemovedHere", "Mac · Safari");
      assert.equal(await read("editor.value"), "");
      await type("new draft");
    }, null, true);
    assert.deepEqual(await writes(), []);
    assert.deepEqual(await commands("SendMessage"), []);
    assert.deepEqual(await commands("StartAnew"), []);
    assert(!await visible("#audience"));
    assert(await visible("#removed-here"));
    assert.equal(await read("editor.value"), "new draft");
    await tap("#send", null, null, true);
    assert.deepEqual(await commands("StartAnew"), [[]]);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });


  await t.test("each chat keeps its two drafts and selections, even after sending", async () => {
    await mount();
    await resume();
    await own();
    await emit("HydrateChannel", { ...channel("next", "other"), peer_display_name: "Yun" });
    await own("next");
    await type("for both");
    await run("editor.setSelectionRange(1, 4)");
    await tap("#audience");
    assert.equal(await read("editor.value"), "");
    assert.equal(await status(), "只跟我的 AI 说，对方看不到");
    assert.equal(await read("editor.placeholder"), "只跟我的 AI 说");
    await type("only here");
    await enter();
    assert.deepEqual(await writes(), [["old", "only here"]]);
    assert.deepEqual(await commands("SendMessage"), []);
    assert.match(await status(), /对方看不到/);
    await type("keep this");
    await run("editor.setSelectionRange(2, 5)");
    await choose("Yun");
    assert.equal(await read("editor.value"), "");
    assert.doesNotMatch(await status(), /对方看不到/);
    await type("for Yun");
    await choose("Maya");
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd]"), ["keep this", 2, 5]);
    assert.match(await status(), /对方看不到/);
    await tap("#audience");
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd]"), ["for both", 1, 4]);
    await enter();
    assert.deepEqual((await commands("SendMessage")).map(a => a[2]), ["for both"]);
    await tap("#audience");
    assert.equal(await read("editor.value"), "keep this");
    await mount();
    await resume();
    await own();
    assert.equal(await read("editor.value"), "");
    assert.doesNotMatch(await status(), /对方看不到/);
  });

  await t.test("a disappearing AI cannot turn a private message into a public send", async () => {
    await mount({ width: 390 });
    await resume();
    await own();
    await tap("#audience");
    await type("not for Maya");
    await tap("#send", () => emit("TakesAsides", "old", []));
    await enter();
    assert.deepEqual(await writes(), []);
    assert.deepEqual(await commands("SendMessage"), []);
    assert.equal(await read("editor.value"), "not for Maya");
    assert(await read('document.querySelector("#send").disabled'));
    assert.match(await status(), /不能发/);
    await tap("#audience");
    assert.equal(await read("editor.value"), "");
    assert(!await visible("#audience"));
    await emit("TakesAsides", "old", ["L"]);
    await tap("#audience");
    assert.equal(await read("editor.value"), "not for Maya");
    await run('chat.receive({t:"LinkDisconnected", a:["old","L"]}); document.querySelector("#send").click()');
    assert.deepEqual(await writes(), []);
    await own();
    await enter();
    assert.deepEqual(await writes(), [["old", "not for Maya"]]);
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("the private audience cannot change underneath a Send press", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    await own();
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    await tap("#audience", null, null, true);
    await type("for the named AI");
    await tap("#send", () => emit("TakesAsides", "old", ["B"]), null, true);
    assert.deepEqual(await writes(), []);
    assert.equal(await status(), "只跟我的 AI 说，对方看不到");
    assert.equal(await read("editor.value"), "for the named AI");
    await run('chat.receive({t:"TakesAsides",a:["old",["L"]]});document.querySelector("#send").click()');
    assert.deepEqual(await writes(), []);
    assert.equal(await status(), "只跟我的 AI 说，对方看不到");
    await tap("#send", () => emit("HydrateLink", { ...myAI, agent_label: "Codex" }), null, true);
    assert.deepEqual(await writes(), []);
    assert.equal(await status(), "只跟我的 AI 说，对方看不到");
    await emit("HydrateLink", myAI);
    await tap("#send", () => emit("TakesAsides", "old", ["L"]), null, true);
    assert.deepEqual(await writes(), [["old", "for the named AI"]]);
    assert.deepEqual(await commands("SendMessage"), []);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  await t.test("one of two recipients replaced during a press needs a new press, and gets the new pair", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    for (const id of ["A", "B", "C"]) await emit("HydrateLink", { ...myAI, link_id: id });
    await emit("TakesAsides", "old", ["A", "B"]);
    await tap("#audience", null, null, true);
    await type("for these two");
    // The change arrives with the release, before the next paint.
    const press = selector => run(`{
      const b = document.querySelector("${selector}");
      const at = { pointerType: "touch", pointerId: 7, isPrimary: true, bubbles: true };
      b.dispatchEvent(new PointerEvent("pointerdown", at));
      window.release = () => { b.dispatchEvent(new PointerEvent("pointerup", at)); b.dispatchEvent(new PointerEvent("click", at)); };
    }`);
    const replaced = ids => run(`chat.receive({ t: "TakesAsides", a: ["old", ${JSON.stringify(ids)}] }); release()`);
    await press("#send");
    await replaced(["A", "C"]);
    assert.deepEqual(await writes(), []);
    assert.equal(await read("editor.value"), "for these two");
    await tap("#send", null, null, true);
    const [[id, req_id, shown_body, to]] = await commands("TellMyAi");
    assert.deepEqual([shown_body, to], ["for these two", ["A", "C"]]);
    await emit("UnsentMessages", [{ channel_id: id, req_id, shown_body, alone: true, at_ms: "500",
      state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
    const retry = ".msg-actions button:last-child";
    await press(retry);
    await replaced(["B", "C"]);
    assert.equal((await commands("TellMyAi")).length, 1);
    await tap(retry, null, null, true);
    assert.deepEqual((await commands("TellMyAi"))[1], [id, req_id, shown_body, ["B", "C"]]);
    assert.deepEqual(await commands("SendMessage"), []);
    assert.deepEqual(await commands("SendAgain"), []);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  await t.test("holding Space cannot send or retry a private message to a replacement AI", async () => {
    await mount({ width: 1280 });
    await resume();
    await own();
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    await tap("#audience");
    await type("only my AI");
    const space = async (target, during) => {
      await run(`document.querySelector("${target}").focus()`);
      assert(await read(`document.activeElement.matches("${target}")`));
      const key = type => cdp("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
      await key("keyDown");
      if (during) await during();
      await key("keyUp");
      await frame();
    };
    await space("#send", () => emit("TakesAsides", "old", ["B"]));
    assert.deepEqual(await writes(), []);
    assert.equal(await read("editor.value"), "only my AI");
    await space("#send");
    const [[, req_id]] = await commands("TellMyAi");
    assert.deepEqual(await commands("TellMyAi"), [["old", req_id, "only my AI", ["B"]]]);
    await emit("UnsentMessages", [{ channel_id: "old", req_id, shown_body: "only my AI", alone: true,
      at_ms: "500", state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
    const retry = ".msg-actions button:last-child";
    await space(retry, () => emit("TakesAsides", "old", ["L"]));
    assert.equal((await commands("TellMyAi")).length, 1);
    await space(retry);
    assert.deepEqual((await commands("TellMyAi")).slice(1), [["old", req_id, "only my AI", ["L"]]]);
    await tap("#audience");
    await tap("#ime");
    await type("shared");
    await space("#send", () => emit("TakesAsides", "old", ["B"]));
    assert.deepEqual((await commands("SendMessage")).map(([, , text]) => text), ["shared"]);
    await tap("#audience");
    await type("on the old device");
    await space("#send", async () => {
      await emit("RemovedHere", "Mac · Safari");
      await run('editor.value = "on a new device"; editor.dispatchEvent(new Event("input"))');
    });
    assert.deepEqual(await commands("StartAnew"), []);
    assert.equal((await commands("TellMyAi")).length, 2);
    assert.equal(await read("editor.value"), "on a new device");
  });

  await t.test("a touch click with zero detail still needs its original audience, unlike Enter", async () => {
    await mount({ width: 390 });
    await resume();
    await own();
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    await tap("#audience");
    await type("save this");
    await run(`window.press = (type, id) => document.querySelector("#send").dispatchEvent(
      new PointerEvent(type, { pointerType: "touch", pointerId: id, isPrimary: true, bubbles: true }));
      press("pointerdown", 7)`);
    await emit("TakesAsides", "old", ["B"]);
    await run('press("pointerup", 7); press("click", 7)');
    assert.deepEqual(await writes(), []);
    assert.equal(await read("editor.value"), "save this");
    await run('document.querySelector("#send").focus()');
    await enter();
    assert.deepEqual(await writes(), [["old", "save this"]]);
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("an invitation borrows only the public editor and leaves both drafts in their places", async () => {
    await mount();
    await resume();
    await own();
    await type("saved for both");
    await tap("#audience");
    await type("personal");
    for (const join of [false, true]) {
      await run("chat.opening()");
      await emit("LinkOpened", { channel_id: "old", name: "Maya", task: "Friday?", ai: "" });
      await tap("#dialog-body button.primary");
      assert(!await visible("#audience"));
      if (!join) {
        assert.equal(await read("editor.value"), "");
        await type("for this invitation");
        await tap("#chat-help button");
      } else {
        assert.equal(await read("editor.value"), "for this invitation");
        await enter();
        await type("tail");
        const [request] = (await commands("EnterByLink")).at(-1);
        await emit("LinkPreview", request, { t: "SelectChannel", a: ["old"] });
      }
      assert.equal(await read("editor.value"), "personal");
      assert.match(await status(), /对方看不到/);
    }
    await enter();
    await tap("#audience");
    assert.equal(await read("editor.value"), "saved for both");
    await enter();
    assert.equal(await read("editor.value"), "tail");
    assert.deepEqual(await writes(), [["old", "personal"]]);
    assert.deepEqual((await commands("SendMessage")).map(a => a[2]), ["for this invitation", "saved for both"]);
  });

  await t.test("joining never moves ongoing public composition into a private draft", async () => {
    await mount();
    await resume();
    await own();
    await tap("#audience");
    await type("my note");
    await run("chat.opening()");
    await emit("LinkOpened", { channel_id: "old", name: "Maya", task: "Friday?", ai: "" });
    await tap("#dialog-body button.primary");
    await type("to both ");
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    const [request] = (await commands("EnterByLink")).at(-1);
    await emit("LinkPreview", request, { t: "SelectChannel", a: ["old"] });
    assert.equal(await read("editor.value"), "to both ni");
    await type("你");
    await frame();
    assert.match(await status(), /对方看不到/);
    assert.equal(await read("editor.value"), "my note");
    await enter();
    await tap("#audience");
    assert.equal(await read("editor.value"), "to both 你");
    assert.deepEqual(await writes(), [["old", "my note"]]);
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("switching audience cannot take an unfinished composition or undo into the other draft", async () => {
    await mount();
    await resume();
    await own();
    await type("public");
    await tap("#audience");
    await cdp("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 });
    await tap("#audience");
    assert.match(await status(), /对方看不到/);
    await type("你");
    await tap("#audience");
    assert.equal(await read("editor.value"), "public");
    await run('document.execCommand("undo")');
    assert.equal(await read("editor.value"), "public");
    await tap("#audience");
    assert.equal(await read("editor.value"), "你");
    await enter();
    assert.deepEqual(await writes(), [["old", "你"]]);
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("private links stay plain input and a shared send stays separate", async () => {
    await mount();
    await resume();
    await own();
    await tap("#audience");
    const link = "https://monoid.link/join#private";
    await run(`(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "${link}");
      window.allowed = editor.dispatchEvent(new ClipboardEvent("paste", { cancelable: true, clipboardData: data }));
    })()`);
    assert(await read("allowed"));
    await type(link);
    await enter();
    assert.deepEqual(await commands("PreviewLink"), []);
    assert.deepEqual(await writes(), [["old", link]]);
    await tap("#audience");
    await type("shared");
    await tap("#send");
    assert.deepEqual((await commands("SendMessage")).map(a => a[2]), ["shared"]);
  });

  await t.test("a press on Retry cannot move to another message or a different AI", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    await own();
    await emit("HydrateLink", { ...myAI, link_id: "B", agent_label: "Codex" });
    const restore = req_id => emit("UnsentMessages", [{ channel_id: "old", req_id, shown_body: "personal", alone: true,
      at_ms: "500", state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
    const retry = ".msg-actions button:last-child";
    await restore("first");
    await tap(retry, () => emit("TakesAsides", "old", ["B"]), null, true);
    assert.deepEqual(await commands("TellMyAi"), []);
    await tap(retry, () => restore("second"), null, true);
    assert.deepEqual(await commands("TellMyAi"), []);
    await run('chat.receive({t:"TakesAsides",a:["old",["L"]]});document.querySelector(".msg-actions button:last-child").click()');
    assert.deepEqual(await commands("TellMyAi"), []);
    await tap(retry, null, null, true);
    assert.deepEqual(await commands("TellMyAi"), [["old", "second", "personal", ["L"]]]);
    assert.deepEqual(await commands("SendAgain"), []);
    assert.deepEqual(await commands("SendMessage"), []);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  await t.test("a new press can retry a local private send with my current AI, even after the link changed", async () => {
    await mount({ width: 390 });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await resume();
    await own();
    await tap("#audience");
    await type("only my AI");
    await enter();
    const [[id, req, body, first]] = await commands("TellMyAi");
    assert.deepEqual(first, ["L"]);
    await emit("MessageSendResult", req, id, false, false, "offline");
    const retry = ".msg-actions button:last-child";
    // Before the device reports its outbox, a retry uses the original
    // request id. Only a fresh press can send to the reconnected AI.
    await emit("HydrateLink", { ...myAI, link_id: "B" });
    await tap(retry, () => emit("TakesAsides", id, ["B"]), null, true);
    assert.deepEqual(await writes(), [[id, body]]);
    await tap(retry, null, null, true);
    assert.deepEqual(await commands("TellMyAi"), [[id, req, body, ["L"]], [id, req, body, ["B"]]]);
    assert.deepEqual(await commands("SendMessage"), []);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  });

  await t.test("retry follows the original request, including pending sends restored by the device", async () => {
    await mount();
    await resume();
    await own();
    await tap("#audience");
    await type("not shared");
    await enter();
    const [[id, req_id, shown_body]] = await commands("TellMyAi");
    await tap("#audience");
    await emit("MessageSendResult", req_id, id, false, false, "offline");
    const retry = ".msg-actions button:last-child";
    await tap(retry);
    assert.deepEqual(await writes(), [["old", shown_body], ["old", shown_body]]);
    assert((await commands("TellMyAi")).every(a => a[1] === req_id));
    await emit("UnsentMessages", [{ channel_id: id, req_id, shown_body, alone: true, at_ms: "500",
      state: { t: "NotSent", text: "offline" }, can_retry: true, can_discard: true }]);
    assert.match(await read('document.querySelector("#messages").innerText'), /只有你的 AI 看得到/);
    await emit("TakesAsides", "old", []);
    assert.equal(await read('document.querySelectorAll(".msg-actions button:enabled").length'), 1);
    assert.match(await read('document.querySelector(".msg-status").innerText'), /你的 AI 暂时收不到/);
    await emit("HydrateLink", { ...myAI, link_id: "B" });
    await emit("TakesAsides", id, ["B"]);
    assert.equal(await read('document.querySelector(".msg-status").innerText'), "offline");
    await tap(retry);
    assert.deepEqual((await commands("TellMyAi")).map(a => a[3]), [["L"], ["L"], ["B"]]);
    assert.deepEqual((await commands("TellMyAi")).at(-1), [id, req_id, shown_body, ["B"]]);
    assert.deepEqual(await commands("SendAgain"), []);
    await tap(".msg-actions button");
    assert.deepEqual(await commands("DiscardPendingSend"), [[id, req_id]]);
    await emit("MessageSendResult", req_id, id, true, false, "");
    assert(!await visible(".msg-actions"));
    assert.deepEqual(await commands("SendMessage"), []);
  });

  await t.test("both lines of the private label follow the right edge of my bubble", async () => {
    await mount({ width: 195, lang: "ja" });
    await resume();
    await line(0, "Friday afternoon");
    const gaps = await read(`(() => {
      const row = document.querySelector(".msg-center .msg-human.msg-private");
      const label = row.querySelector(".msg-author");
      const right = row.querySelector(".msg-bubble").getBoundingClientRect().right;
      const text = document.createRange();
      text.selectNodeContents(label);
      return Array.from(text.getClientRects(), r => right - r.right);
    })()`);
    assert(gaps.length > 1 && gaps.every(d => Math.abs(d) < 1), String(gaps));
  });

  await t.test("the private bubble keeps its own text and tail colors while sending and after delivery", async () => {
    await mount({ width: 390 });
    await resume();
    await own();
    await line(0, "to both", false, false);
    await line(1, "to my AI");
    await tap("#audience");
    await type("also private");
    await enter();
    await frame();
    // Read the painted background rather than relying on a class name.
    for (const scheme of ["light", "dark"]) {
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      const colors = await read(`[...document.querySelectorAll(".msg-center .msg-bubble")].map(b => [
        getComputedStyle(b).color, getComputedStyle(b.querySelector(".msg-surface"), "::before").backgroundColor,
        getComputedStyle(b.querySelector(".msg-tail")).fill,
      ])`);
      assert.equal(colors.length, 3);
      const [shared, privateLine, pending] = colors;
      assert.notEqual(privateLine[0], shared[0]);
      assert.notEqual(privateLine[1], shared[1]);
      assert.equal(privateLine[1], privateLine[2]);
      assert.equal(shared[1], shared[2]);
      assert.deepEqual(pending, privateLine);
    }
    await cdp("Emulation.setEmulatedMedia", { features: [] });
  });

  await t.test("a question without a reply lights the chat without putting the question in its preview", async () => {
    await mount();
    await emit("HydrateChannel", { ...channel("other", "peer2"), peer_display_name: "Lin" });
    await resume();
    const row = '#rooms button[aria-label="Lin"]';
    const question = { waiting: ["Change the time?"], done: [], open: [], up_to: "0" };
    await emit("StatusSaid", "other", question);
    assert(!await visible("#history .activity"));
    await emit("DesktopActivity", "other", true);
    await tap("#history");
    assert(await visible(row + " .activity"));
    assert.match(await read('document.querySelector("#rooms").innerText'), /等你定/);
    assert(await read(`(() => {
      const room = document.querySelector('${row}');
      const marker = room.querySelector("small strong");
      return marker?.textContent === "等你定" && getComputedStyle(marker).color === getComputedStyle(room).color &&
        getComputedStyle(marker).color !== getComputedStyle(room.querySelector("small")).color;
    })()`), "the waiting label stands out from the preview");
    assert.doesNotMatch(await read('document.querySelector("#rooms").innerText'), /Change the time/);
    await tap(row);
    await emit("DesktopActivity", "other", false);
    await emit("StatusSaid", "other", question);
    assert(!await visible("#history .activity"));
    const questionText = () => read('document.querySelector("#messages").innerText');
    assert.match(await questionText(), /Change the time/);
    await tap("#history");
    const description = () => read(`document.querySelector('${row}').getAttribute("aria-description")`);
    assert.equal(await description(), "等你定");
    await emit("StatusSaid", "other", { ...question, waiting: [], done: ["Checked"] });
    assert.doesNotMatch(await read('document.querySelector("#rooms").innerText'), /等你定|Checked/);
    assert.equal(await description(), null);
    await tap(row);
    assert.doesNotMatch(await questionText(), /Change the time|Checked/);
    await emit("StatusSaid", "other", question);
    await tap("#more");
    await tap("#fold-ai");
    assert.match(await read('document.querySelector("#messages").innerText'), /Change the time/);
    assert.equal(await read("editor.value"), "");
  });

  await t.test("private rows stay labelled through folding, but out of the list and the invitation", async () => {
    await mount({ width: 390 });
    await resume();
    await own();
    await line(0, "shared first", false, false);
    await line(1, "private note");
    await line(2, "private reply", true);
    await line(3, "private follow-up", true);
    await emit("StatusSaid", "old", { waiting: ["time?"], done: [], open: [], up_to: "4" });
    await tap("#more");
    await tap("#fold-ai");
    await frame();
    const transcript = await read('document.querySelector("#messages").innerText');
    for (const text of ["private reply", "private follow-up", "private note", "time?", "只有你的 AI 看得到", "仅你可见"]) {
      assert(transcript.includes(text), text);
    }
    await tap("#audience");
    await type("private pending");
    await enter();
    await tap("#history");
    const summary = await read('document.querySelector("#rooms").innerText');
    assert.doesNotMatch(summary, /private|time\?/);
    assert.match(summary, /shared first/);
    assert.match(summary, /等你定\s+shared first/);
    assert.match(transcript, /我的 AI\s+仅你可见/);
  });
});

test("native chat: folded progress", { timeout: 45000 }, async t => {
  const { read, run, frame, event, emit, type, enter, commands, say, mount, resume, tap, visible } = await chat(t);
  const status = (up_to, changes, id = "old") => emit("StatusSaid", id, {
    waiting: [], done: [], open: [], at_ms: "1798328000000", up_to, ...changes,
  });
  const toggle = async () => {
    await tap("#more");
    await tap("#fold-ai");
    await frame();
  };
  const rows = () => read(`[...document.querySelectorAll(".msg-center .msg-row")].map(n =>
    n.classList.contains("msg-summary") ? "progress" : n.dataset.seq || "pending")`);
  const lines = () => read(`[...document.querySelectorAll(".msg-summary :is(h3, li)")].map(n => n.textContent)`);

  await t.test("progress can precede the history and only covers what the AI read", async () => {
    const question = "<b>Keep the old name?</b> **or** https://example.com";
    for (const width of [390, 1280]) {
      await mount({ width });
      await emit("HydrateChannel", channel("old", "peer"));
      await emit("RoomTask", "old", "Names");
      await status("9007199254740992", { waiting: [question], done: ["Checked"], open: ["Review"] });
      await emit("GoOnWith", "old");
      await run("chat.ready()");
      await say("1", 0);
      await say("2", 1, true);
      await say("9007199254740992", 2, true);
      await say("9007199254740993", 3);
      await say("9007199254740994", 4, true);
      assert.deepEqual(await rows(), ["1", "2", "9007199254740992", "9007199254740993", "9007199254740994", "progress"]);
      assert.deepEqual(await lines(), ["等你定", question]);
      assert(!await read('!!document.querySelector(".msg-summary :is(b, a, strong, button, input)")'));
      await toggle();
      assert.deepEqual(await rows(), ["1", "progress", "9007199254740993", "9007199254740994"]);
      assert.deepEqual(await lines(), ["等你定", question, "做好了", "Checked", "还没做完", "Review"]);
      assert(!await read('document.querySelector(".msg-summary :is(b, a, strong, button, input)") !== null'));
      if (width === 390) {
        await tap("#more");
        assert.equal(await read('document.querySelector("#show-people").innerText'), "查看双方发言");
        assert.deepEqual(await read(`[...document.querySelectorAll('#show-people svg[aria-hidden="true"]')]
          .map(icon => icon.getBoundingClientRect().width > 0)`), [true, true]);
        await tap("#show-people");
        await tap('#messages dialog[open] [data-seq="1"] button');
      } else await tap('.msg-left [data-seq="1"] button');
      assert.deepEqual(await rows(), ["1", "2", "9007199254740992", "9007199254740993", "9007199254740994", "progress"]);
      assert.deepEqual(await lines(), ["等你定", question]);
      assert(await visible('.msg-picked[data-seq="1"]'));
    }
  });

  await t.test("a reply stays below its question from the press through delivery", async () => {
    for (const width of [390, 1280]) {
      await mount({ width });
      await resume();
      const time = await read("String(Date.now())");
      const message = (seq, position, changes) => ({
        t: "HydrateMessage", previous: -1, position, a: [{
          channel_id: "old", seq, row: "0", note: { t: "Said" }, author: "Maya",
          mine: false, agent: true, shown_body: "Checking", sent_at_ms: time, ...changes,
        }],
      });
      const first = message("1", 0, { mine: true, agent: false, author: "Lin", shown_body: "Take a look" });
      await event(first);
      await status("1", { waiting: ["Change the time?"] });
      await event(message("2", 1, { mine: true }));
      await event(message("3", 2, { agent: false }));
      assert.deepEqual(await rows(), ["1", "2", "3", "progress"]);
      await type("Tomorrow");
      await enter();
      const [[, request]] = await commands("SendMessage");
      const position = () => read(`[
        ".msg-center .msg-summary li", ".msg-center .msg-row:last-child :is(.msg-mark, .msg-bubble)",
        ".msg-right .msg-row:last-child .msg-bubble"
      ].map(s => Math.round(document.querySelector(s)?.getBoundingClientRect().top))`);
      await frame();
      const pressed = await position();
      assert.deepEqual(await rows(), ["1", "2", "3", "progress", "pending"]);
      assert(pressed[0] < pressed[1] && pressed[0] > 0, `${width}: ${pressed}`);
      const answer = message("4", 3, { mine: true, agent: false, author: "Lin", shown_body: "Tomorrow" });
      await run(`chat.receive(${JSON.stringify(answer)});
        chat.receive({ t: "MessageSendResult", a: [${JSON.stringify(request)}, "old", true, false, ""] })`);
      assert.deepEqual(await rows(), ["1", "2", "3", "progress", "4"], width);
      assert.deepEqual(await position(), pressed, width);
      await event(message("5", 4));
      assert.deepEqual(await rows(), ["1", "2", "3", "progress", "4", "5"]);
      // Replaying the same data must agree with the live chat.
      const reopen = async upTo => {
        await mount({ width });
        await resume();
        await run(`for (const m of ${JSON.stringify([first, message("2", 1, { mine: true }),
          message("3", 2, { agent: false }), answer, message("5", 4)])}) chat.receive(m)`);
        await status(upTo, { waiting: ["Change the time?"], done: ["Checked"] });
      };
      const before = ["1", "2", "3", "progress", "4", "5"];
      const last = ["1", "2", "3", "4", "5", "progress"];
      await status("3", { waiting: ["Change the time?"], done: ["Checked"] });
      assert.deepEqual(await rows(), before);
      await reopen("3");
      assert.deepEqual(await rows(), before);
      await run('window.questionRow = document.querySelector(".msg-center .msg-summary li")');
      await status("5", { waiting: ["Change the time?"], done: ["Checked"] });
      assert.deepEqual(await rows(), last);
      assert(await read('questionRow === document.querySelector(".msg-center .msg-summary li")'));
      await reopen("5");
      assert.deepEqual(await rows(), last);
      await status("5", { waiting: ["Change the place?"] });
      assert.deepEqual(await rows(), ["1", "2", "3", "4", "5", "progress"]);
      await status("5", { done: ["Sent"] });
      assert.deepEqual(await rows(), ["1", "2", "3", "4", "5"]);
      assert.deepEqual(await lines(), []);
    }
  });

  await t.test("a first question takes the place of setup before anyone has spoken", async () => {
    await mount({ width: 390 });
    await emit("HydrateChannel", channel("old"));
    await emit("HydrateLink", myAI);
    await status("0", { waiting: ["Change the time?"], open: ["Looking"] });
    await emit("GoOnWith", "old");
    await run("chat.ready()");
    assert(await visible(".msg-summary"));
    assert.deepEqual(await lines(), ["等你定", "Change the time?"]);
    assert(!await visible("#sample"));
    await status("0", { open: ["Looking"] });
    assert(!await visible(".msg-summary"));
    assert(await visible("#sample"));
  });

  await t.test("an ended chat keeps its closing note instead of asking for a decision", async () => {
    await mount({});
    await resume();
    await say("1", 0);
    await status("1", { waiting: ["Continue?"] });
    assert.deepEqual(await lines(), ["等你定", "Continue?"]);
    await emit("HydrateChannel", { ...channel("old", "peer"), over: { t: "Over", text: "Closed" }, can_send: false });
    assert.deepEqual(await lines(), []);
    await tap("#history");
    assert.match(await read('document.querySelector("#rooms").textContent'), /Closed/);
    assert.doesNotMatch(await read('document.querySelector("#rooms").textContent'), /等你定|Continue/);
  });

  await t.test("folding never asks for a decision after a chat closes", async () => {
    for (const width of [390, 1280]) {
      await mount({ width });
      await resume();
      await say("1", 0, true);
      const report = { waiting: ["Continue?"], done: ["Checked"], open: ["Review"] };
      const finished = ["做好了", "Checked", "还没做完", "Review"];
      await status("1", report);
      if (width === 390) await toggle();
      await emit("HydrateChannel", { ...channel("old", "peer"), over: { t: "Over", text: "Closed" }, can_send: false });
      if (width === 1280) await toggle();
      assert.deepEqual(await lines(), finished);
      await status("1", { ...report, waiting: ["Later?"] });
      assert.deepEqual(await lines(), finished);
      await toggle();
      assert.deepEqual(await lines(), []);
      assert.deepEqual(await rows(), ["1"]);
    }
  });

  await t.test("a question alone cannot hide a reply once a chat stops", async () => {
    await mount({});
    await resume();
    await say("1", 0, true);
    await status("1", { waiting: ["Continue?"] });
    await toggle();
    assert.deepEqual(await rows(), ["progress"]);
    await tap("#more");
    await emit("ChatOver", "old", { t: "Unusable", text: "Not available" });
    assert(await read('document.querySelector("#fold-ai").disabled'));
    await tap("#dialog-close");
    assert.deepEqual(await rows(), ["1"]);
    assert.deepEqual(await lines(), []);
    if (await visible("#more")) {
      await tap("#more");
      assert(!await visible("#fold-ai"));
      await tap("#dialog-close");
    }
    await status("1", { waiting: ["Still there?"] });
    assert.deepEqual(await lines(), []);
    await emit("ChatOver", "old", { t: "GoesOn", text: "" });
    assert.deepEqual(await lines(), ["等你定", "Still there?"]);
    assert.deepEqual(await rows(), ["1", "progress"]);
  });

  await t.test("the open conversation keeps its place and shows only outstanding questions", async () => {
    await mount({ width: 390 });
    await resume();
    for (let i = 1; i <= 16; i++) await say(String(i), i - 1, true);
    await run('window.list = document.querySelector(".msg-center .msg-scroll"); list.scrollTop = 73');
    await frame();
    const before = await read("list.scrollTop");
    assert(before > 0);
    await status("8", { waiting: ["Continue?"], done: ["Checked"] });
    assert(Math.abs(await read("list.scrollTop") - before) <= 1);
    await run("list.scrollTop = list.scrollHeight");
    await frame();
    assert.deepEqual(await lines(), ["等你定", "Continue?"]);
    await status("16", { waiting: ["What time?"], open: ["Review"] });
    assert.deepEqual(await lines(), ["等你定", "What time?"]);
    await status("16", {});
    assert.deepEqual(await lines(), []);
    assert(await visible('.msg-center [data-seq="16"]'));
  });

  await t.test("a snapshot replaces all three groups, even with no later message", async () => {
    await mount({});
    await resume();
    await say("1", 0, true);
    await status("4", { waiting: ["Continue?"] });
    await toggle();
    assert.deepEqual(await rows(), ["progress"]);
    await say("4", 1);
    await say("6", 2);
    assert.deepEqual(await rows(), ["4", "progress", "6"]);
    await say("3", 1);
    assert.deepEqual(await rows(), ["3", "4", "progress", "6"]);
    await status("4", { done: ["Sent", "Saved"] });
    assert.deepEqual(await lines(), ["做好了", "Sent", "Saved"]);
    await status("0", { open: ["Tomorrow"] });
    await say("7", 4);
    assert.deepEqual(await rows(), ["3", "4", "6", "7", "progress"]);
    assert.deepEqual(await lines(), ["还没做完", "Tomorrow"]);
    await status("0", {});
    assert.deepEqual(await rows(), ["1", "3", "4", "6", "7"]);
    await tap("#more");
    assert(!await visible("#fold-ai"));
  });

  await t.test("a report can catch up with later replies without reading the whole history again", async () => {
    await mount({ width: 390 });
    await resume();
    await run(`window.reads = 0;
      for (let i = 1; i <= 100; i++) {
        chat.receive({ t: "HydrateMessage", previous: -1, position: i - 1, a: [{
          channel_id: "old", get seq() { reads++; return String(i); }, row: "0", note: { t: "Said" },
          agent: true, author: "AI", shown_body: "reply", sent_at_ms: "500",
        }] });
      }`);
    await status("100", { done: ["Checked"] });
    await toggle();
    await say("101", 100, true);
    await say("102", 101);
    await say("103", 102, true);
    await say("104", 103, true);
    assert.deepEqual(await rows(), ["progress", "101", "102", "104"]);
    await run("reads = 0");
    await status("102", { open: ["Planning"] });
    assert.deepEqual(await rows(), ["102", "progress", "104"]);
    await status("104", { done: ["Planned"] });
    assert.deepEqual(await rows(), ["102", "progress"]);
    assert.equal(await read("reads"), 0);
    await status("100", { waiting: ["Continue?"] });
    assert.deepEqual(await rows(), ["progress", "101", "102", "104"]);
    await status("0", { done: ["All done"] });
    assert.deepEqual(await rows(), ["102", "progress"]);
  });

  await t.test("folding reveals the first question even when progress is taller than the phone", async () => {
    await mount({ width: 390 });
    await resume();
    await say("1", 0);
    await say("2", 1, true);
    const lines = Array.from({ length: 8 }, (_, i) => String(i) + "x".repeat(119));
    await status("2", { waiting: ["First question?"], done: lines, open: lines });
    await toggle();
    await run(`window.view = document.querySelector(".msg-center .msg-scroll");
      window.box = selector => view.querySelector(selector).getBoundingClientRect()`);
    const question = await read(`[box(".msg-summary li").top - view.getBoundingClientRect().top,
      view.getBoundingClientRect().bottom - box(".msg-summary li").bottom]`);
    assert(question.every(gap => gap >= -1), JSON.stringify(question));
    assert(await read("view.scrollWidth <= view.clientWidth + 1"));
    await run("view.scrollTop += 410");
    const top = () => read('box(".msg-summary").top');
    const before = await top();
    await say("3", 2, true);
    await status("3", { waiting: ["Next question?"], done: lines, open: lines });
    assert(Math.abs(await top() - before) <= 1, "preserve a reader's place");
    await tap("#history");
    await tap("#list-new");
    assert(!await read('!!document.querySelector(".msg-summary")'));
  });

  await t.test("the first report arrives while folded, before or after a chat has messages", async () => {
    await mount({ width: 390 });
    await emit("HydrateChannel", { ...channel("old", "peer"), may_remove: false, can_send: false });
    await emit("GoOnWith", "old");
    await run("chat.ready()");
    assert(!await visible("#more"));
    await status("0", { done: ["Plan made"] });
    await toggle();
    assert.deepEqual(await rows(), ["progress"]);
    await status("0", {});
    assert(!await visible("#more"));
    await say("1", 0, true);
    await say("2", 1, true);
    await toggle();
    assert.deepEqual(await rows(), ["2"]);
    const done = Array(8).fill("昨晚和今天下午都讨论过这件事。".repeat(7));
    await status("2", { waiting: ["Change the time?"], done });
    const first = await read(`(() => {
      const area = document.querySelector(".msg-center .msg-scroll").getBoundingClientRect();
      const line = document.querySelector(".msg-summary li").getBoundingClientRect();
      return [line.top - area.top, area.bottom - line.bottom];
    })()`);
    assert(first.every(gap => gap >= -1), JSON.stringify(first));
    assert(!await visible(".msg-center > .msg-icon"), "read the final report without a button over its words");
    await say("3", 2, true);
    assert(await visible(".msg-center > .msg-icon"), "a reply below the report is still one tap away");
    await tap(".msg-center > .msg-icon");
    assert(await read(`(() => {
      const area = document.querySelector(".msg-center .msg-scroll");
      return area.scrollHeight - area.clientHeight - area.scrollTop <= 1;
    })()`));
  });

  await t.test("clearing progress restores per-run replies and keeps notices and drafts", async () => {
    await mount({});
    await resume();
    await say("1", 0, true);
    await say("2", 1, true);
    await emit("HydrateMessage", { channel_id: "old", previous: -1, position: 2,
      seq: "3", row: "0", note: { t: "PersonIn", text: "Maya joined" } });
    await status("2", { done: ["Checked it"] });
    await toggle();
    assert.deepEqual(await rows(), ["progress", "3"]);
    assert.equal(await read('document.querySelector(".msg-note").textContent'), "Maya joined");
    await run('editor.value = "draft"');
    await status("2", {});
    assert.deepEqual(await rows(), ["2", "3"]);
    assert.equal(await read("editor.value"), "draft");
    await toggle();
    assert.deepEqual(await rows(), ["1", "2", "3"]);
  });

  await t.test("private progress stays in its chat and out of shared text", async () => {
    await mount({});
    await emit("HydrateChannel", { ...channel("work", "peer"), peer_display_name: "Lin" });
    await status("1", { waiting: ["Private question"] }, "work");
    await resume();
    await say("1", 0, true);
    await say("2", 1, true);
    await toggle();
    await run('editor.value = "draft"; editor.setSelectionRange(1, 4, "backward")');
    await status("2", { done: ["Only here"] });
    assert.deepEqual(await lines(), ["做好了", "Only here"]);
    assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
      ["draft", 1, 4, "backward"]);
    await tap("#history");
    assert.doesNotMatch(await read('document.querySelector("#rooms").textContent'), /Only here|Private question/);
    await tap('#rooms button[aria-label="Lin"]');
    assert.deepEqual(await lines(), ["等你定", "Private question"]);
    assert.equal(await read("editor.value"), "");
    await toggle();
    assert.deepEqual(await lines(), ["等你定", "Private question"]);
    await status("3", { open: ["Only here later"] });
    assert.deepEqual(await lines(), ["等你定", "Private question"]);
    assert.doesNotMatch(await read("JSON.stringify([sent, copied, editor.value])"), /Only here|Private question/);
    await tap("#new-chat");
    assert.deepEqual(await lines(), []);
    await emit("LocalChatsCleared");
    await status("1", { waiting: ["Obsolete"] });
    await resume();
    assert.deepEqual(await lines(), []);
    await tap("#more");
    assert(!await visible("#fold-ai"));
  });
});
