// Press the actual window while the browser is still showing its snapshots.
// Pause the animations, so the result does not depend on the speed of CI.
import assert from "node:assert/strict";
import { test } from "node:test";
import { waitFor } from "./chrome.mjs";
import { chat } from "./chat-harness.mjs";

async function during(t) {
  const page = await chat(t);
  const { cdp, mount, read, run, tap, type, resume, openHistory } = page;
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  async function begin(back, touch, sign = false) {
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await mount({ home: true, width: touch && !back ? 390 : 1280, assets: { app: "/app" } });
    if (back) await resume();
    else await run("chat.empty(); chat.ready()");
    if (sign) await page.emit("SignIn", "Out", "", false);
    await run(`
      editor.focus({ preventScroll: true });
      const start = document.startViewTransition.bind(document);
      document.startViewTransition = draw => {
        const turn = window.turn = start(draw);
        turn.ready.then(() => {
          if (${back}) {
            window.siteReady = editor.offsetWidth > 0 && document.querySelector("#home-actions").offsetWidth > 0 &&
              !!document.querySelector("#site-profile img.face");
          }
          for (const a of document.getAnimations()) {
            if (a.effect.pseudoElement?.startsWith("::view-transition")) a.pause();
          }
        });
        return turn;
      };`);
    await type("Meet Friday");
    if (back) await openHistory();
    await tap(back ? "#list-brand" : "#send");
    await read("turn.ready.then(() => true)");
    if (back) assert(await read("siteReady"));
  }
  async function press(id, touch, hold, away = false) {
    const at = await read(`(() => {
      const button = document.getElementById("${id}");
      const { x, y, width, height } = button.getBoundingClientRect();
      if (!width || !height) return null;
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    assert(at, id);
    const mouse = (type, where) => cdp("Input.dispatchMouseEvent", { type, ...where, button: "left", clickCount: 1 });
    if (touch) await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    else await mouse("mousePressed", at);
    await hold?.();
    if (touch) await cdp("Input.dispatchTouchEvent", { type: away ? "touchCancel" : "touchEnd", touchPoints: [] });
    else await mouse("mouseReleased", away ? { x: 120, y: 170 } : at);
  }
  return { ...page, begin, press };
}

test("a second press as the chat expands copies once, even if the chat gets its id while held", async t => {
  const { begin, press, tap, made, read, commands } = await during(t);
  for (const touch of [false, true]) {
    for (const ai of [false, true]) {
      await begin(false, touch);
      const [[, request]] = await commands("StartChatLinkOnly");
      await press(ai ? "copy-ai" : "invite", touch, () => made("new", request));
      if (ai) {
        const local = ".picker #dialog-body > button:nth-child(2)";
        await waitFor(read, local);
        assert.deepEqual(await read("copied"), []);
        await tap(local, null, null, touch);
      }
      assert.deepEqual(await read("[copied, window.activeCopy]"), [[ai ? "instructions" : "link"], true]);
      assert.deepEqual(await commands(ai ? "WordsFor" : "LinkFor"), [["new"]]);
      assert.equal((await commands("StartChatLinkOnly")).length, 1);
      assert.equal((await commands("SendMessage")).length, 1);
    }
  }
});

test("cancel, drag off, move the button or switch chats while holding an invitation", async t => {
  const { begin, press, made, commands, read, run, emit } = await during(t);
  for (const how of ["cancel", "away", "move", "other", "clear"]) {
    const touch = how === "cancel";
    await begin(false, touch);
    const [[, request]] = await commands("StartChatLinkOnly");
    await press("invite", touch, async () => {
      if (how === "move") await run("document.getElementById('invite').style.translate='0px 100px'");
      if (how === "other") {
        await made("new", request);
        await run("if (!document.getElementById('chat-list').open) document.getElementById('history').click(); document.getElementById('list-new').click()");
      }
      if (how === "clear") await emit("LocalChatsCleared");
    }, touch || how === "away");
    assert.deepEqual(await read("copied"), [], how);
    assert.deepEqual(await commands("LinkFor"), [], how);
    assert.equal((await commands("StartChatLinkOnly")).length, 1);
  }
});

test("a press on the way back to the site can return to the same draft or start typing", async t => {
  const { begin, press, type, read, run, commands } = await during(t);
  for (const touch of [false, true]) {
    await begin(true, touch);
    await press("site-chats", touch);
    await read("turn.updateCallbackDone.then(() => true)");
    assert.deepEqual(await read("[document.getElementById('site').hidden, editor.value]"), [true, "Meet Friday"]);
    await begin(true, touch);
    await run("editor.blur()");
    await press("ime", touch);
    await type("K");
    assert.deepEqual(await read("[document.activeElement === editor, editor.value]"), [true, "K"]);
    assert.deepEqual(await commands("StartChatLinkOnly"), []);
  }
});
test("a snapshot cannot start sign-in or send another message, but the site links still work", async t => {
  const { begin, press, run, read, type, commands } = await during(t);
  for (const touch of [false, true]) {
    for (const id of ["sign-in", "send", "site-app", "source"]) {
      const link = id === "site-app" || id === "source";
      await begin(link || id === "sign-in", touch, id === "sign-in");
      if (id === "send") await type("K");
      await run(`
        window.called = [];
        document.getElementById("${id}").addEventListener("click", e => {
          if (e.currentTarget.href) e.preventDefault();
          called.push([e.currentTarget.id, e.isTrusted]);
        });
      `);
      await press(id, touch);
      assert.deepEqual(await read("called"), link ? [[id, true]] : []);
      assert.deepEqual(await commands("SignIn"), []);
      if (id === "send") assert.equal(await read("editor.value"), "K");
    }
  }
});

test("typing can continue as soon as the first message expands the chat", async t => {
  const { begin, press, type, read, run, commands } = await during(t);
  for (const touch of [false, true]) {
    await begin(false, touch);
    await run("editor.blur()");
    await press("ime", touch);
    await type("K");
    assert.deepEqual(await read("[document.activeElement === editor, editor.value]"), [true, "K"]);
    assert.equal((await commands("StartChatLinkOnly")).length, 1);
  }
});

test("pressing History or Open chats still works when the chat gets its id while held", async t => {
  const { begin, press, made, read, commands } = await during(t);
  for (const home of [true, false]) {
    await begin(false, false);
    const [[, request]] = await commands("StartChatLinkOnly");
    const arrive = () => made("new", request);
    await press("history", false, home ? arrive : undefined);
    await press("list-brand", false);
    await read("turn.ready.then(() => true)");
    assert.equal(await read("document.getElementById('site').hidden"), false);
    await press("site-chats", false, home ? undefined : arrive);
    await read("turn.updateCallbackDone.then(() => true)");
    assert.equal(await read("document.getElementById('site').hidden"), true);
    assert.deepEqual((await commands("SendMessage")).map(([id]) => id), ["new"]);
  }
});

test("double tapping Open chats does not open More, but a tap elsewhere still works", async t => {
  const { cdp, mount, read, tap, resume, frame } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  const point = id => read(`(() => {
    const { x, y, width, height } = document.getElementById("${id}").getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  })()`);
  async function touch(hit, timestamp) {
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [hit], timestamp });
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: timestamp + 0.04 });
  }
  for (const value of ["no-preference", "reduce"]) for (const repeat of [true, false]) {
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
    await mount({ home: true, width: 390, assets: { app: "/app" } });
    await resume();
    await tap("#history");
    await tap("#list-brand");
    await read("document.activeViewTransition?.finished");
    const open = await point("site-chats");
    // Give the browser two taps 200 ms apart even if the snapshots take longer.
    const first = Date.now() / 1000;
    await touch(open, first);
    // Let this transition run at its natural speed.
    await read("document.activeViewTransition?.ready");
    await touch(repeat ? open : await point("history"), first + 0.2);
    await frame();
    assert.deepEqual(await read(`[document.getElementById("site").hidden,
      document.getElementById("chat-dialog").open, document.getElementById("chat-list").open]`), [true, false, !repeat]);
    if (repeat) {
      // The menu must still work on a later tap.
      await touch(await point("more"), first + 1);
      await frame();
      assert.equal(await read('document.getElementById("chat-dialog").open'), true);
    }
  }
});
