import assert from "node:assert/strict";
import { test } from "node:test";
import { waitFor } from "./chrome.mjs";
import { chat, channel } from "./chat-harness.mjs";
import { pairWords } from "../pair-words.mjs";
import { chatWords } from "../chat-words.mjs";

async function account(tap, touch = false) {
  await tap("#site-profile", null, null, touch);
  await tap("#account-privacy", null, null, touch);
}

test("only the core can offer sign-in, on the empty home or in Me", async t => {
  const { mount, run, emit, visible, tap, commands, resume, read } = await chat(t);
  await mount({ home: true });
  await emit("Pair", "Off");
  await run("chat.empty(); chat.ready()");
  assert(!await visible("#sign-in"));
  await emit("SignIn", "Out", "", false);
  assert(await visible("#site-sign #sign-in"));
  assert.equal(await read('document.querySelector("#sign-in").innerText'), "登录");
  await tap("#sign-in");
  assert.deepEqual(await commands("SignIn"), [[]]);
  await emit("SignIn", "Going", "", false);
  await emit("SignIn", "Back", "", false);
  assert(!await visible("#sign-in:enabled"));
  await emit("SignIn", "In", "", false);
  assert(!await visible("#chat-dialog"));
  assert(!await visible("#site-sign #sign-in"));
  await account(tap);
  assert.equal(await read('document.querySelector("#first-device").innerText'), chatWords("zh").firstDevice);
  assert(!await visible("#sign-in"));
  assert(await read('document.querySelector("#dialog-body").innerText.includes("已登录")'));
  await emit("SignIn", "In", "", true);
  assert.equal(await read('document.querySelector("#dialog-body #sign-in").innerText'), "取回聊天");
  assert(await read('document.querySelector("#dialog-body").innerText.includes("另一台设备上的聊天还没同步到这里。")'));
  await tap("#dialog-close");
  assert(!await visible("#site-sign #sign-in"));
  await account(tap);
  assert.equal(await read('document.querySelector("#sign-in").innerText'), "取回聊天");
  assert(!await visible("#first-device"));
  await emit("SignIn", "In", "", false);
  await emit("Devices", [{}, {}]);
  assert(!await visible("#first-device"));
  await emit("Devices", [{}]);
  assert(await visible("#first-device"));
  await emit("Pair", "Done", true, false);
  assert(!await visible("#first-device"));

  await mount({ home: true, width: 390 });
  await emit("SignIn", "Out", "", false);
  await resume();
  assert(!await visible("#chat-bar #sign-in"));
  await tap("#history");
  await tap("#profile");
  assert(await visible("#dialog-body #sign-in"));
  await tap("#sign-in");
  assert.deepEqual(await commands("SignIn"), [[]]);
});

test("an incoming request leaves the editor and its selection alone", async t => {
  const { mount, emit, resume, type, tap, run, read, visible, commands } = await chat(t);
  await mount();
  await emit("SignIn", "In", "", false);
  await resume();
  await tap("#ime");
  await type("Friday afternoon");
  await run('editor.setSelectionRange(2, 8, "backward")');
  await emit("Pair", "Rung", "003 456", false);
  await waitFor(read, "#ring #pair-check strong");
  assert.deepEqual(await read("[document.activeElement === editor, editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
    [true, "Friday afternoon", 2, 8, "backward"]);
  assert(await visible("#pair-check strong"));
  assert.deepEqual(await read('[...document.querySelectorAll(".pair-answers button")].map(b => b.textContent).sort()'),
    ["不是我", "是", "今天别再问"].sort());
  assert.deepEqual(await commands("PairYes"), []);
});

for (const [lang, word] of [["zh", "登录"], ["zh-TW", "登入"], ["en", "Sign in"], ["ja", "ログイン"], ["ko", "로그인"]]) {
  test("sign-in labels fit across from the brand and above the invitation in " + lang, { timeout: 30000 }, async t => {
    const { mount, run, emit, read, cdp, tap } = await chat(t);
    await mount({ home: true, lang, assets: { app: "/app" } });
    await run(`document.documentElement.lang = ${JSON.stringify(lang)}; chat.empty(); chat.ready()`);
    await emit("SignIn", "Out", "", false);
    const widths = [1240, 480, 466, 430, 418, 390, 386, 375, 370, 360, 354, 340, 320];
    for (const [step, label] of [["Out", word], ["In", null], ["Failed", chatWords(lang).tryAgain]]) {
      await emit("SignIn", step, step === "Failed" ? "Offline" : "", step === "In");
      if (step === "Failed") {
        await waitFor(read, "#dialog-body .primary");
        await tap("#dialog-close");
      }
      for (const width of widths) {
        await cdp("Emulation.setDeviceMetricsOverride", { width, height: 844, mobile: width < 768, deviceScaleFactor: 1 });
        const snap = await read(`(() => {
          const positions = ["mark", "sign-in", "site-profile", "site-app", "home-invite"].map(id => {
            const node = document.getElementById(id);
            if (!node) return null;
            const box = node.getBoundingClientRect();
            const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return [box.left, box.right, box.height, node.innerText, node.contains(hit), box.top, box.bottom];
          });
          return {
            enabled: !!document.querySelector("#site-sign #sign-in:enabled"),
            positions,
            markW: document.querySelector("#mark img").offsetWidth,
          };
        })()`);
        const [brand, sign, avatar, app, invite] = snap.positions;
        const context = lang + " " + width + " " + JSON.stringify(snap.positions);
        assert.equal(snap.enabled, !!label, context);
        assert.equal(sign?.[3] ?? null, label, context);
        const header = [brand, sign, avatar, app].filter(Boolean);
        assert(header.every((p, i) => p[0] >= (header[i - 1]?.[1] ?? 0) && p[1] <= width &&
          p[6] <= invite[5] && p[2] <= 50 && p[4]), context);
        assert(invite[1] <= width && invite[4], context);
        if (width < 768) assert([invite, ...header].every(p => p[2] >= 44), context);
        assert.equal(snap.markW, 24, context);
      }
    }
    await emit("SignIn", "In", "", false);
    await account(tap);
    const first = chatWords(lang).firstDevice;
    assert.equal(await read('document.querySelector("#first-device").innerText'), first);
    assert(await read(`(() => {
      const box = id => document.getElementById(id).getBoundingClientRect();
      const pair = document.getElementById("account-pair");
      pair.scrollIntoView({ block: "center" });
      const action = pair.getBoundingClientRect();
      return box("first-device").bottom <= action.top && action.bottom <= innerHeight + 1;
    })()`));
  });

  test("large text keeps the sign-in label and edge taps inside their buttons in " + lang, async t => {
    const { mount, run, emit, read, cdp, tap } = await chat(t);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await mount({ home: true, width: 320, lang });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, mobile: true, deviceScaleFactor: 1 });
    await run(`document.documentElement.lang = ${JSON.stringify(lang)}; chat.empty(); chat.ready()`);
    for (const [step, label] of [["Out", word], ["Failed", chatWords(lang).tryAgain]]) {
      await emit("SignIn", step, step === "Failed" ? "Offline" : "", false);
      if (step === "Failed") {
        await waitFor(read, "#dialog-body .primary");
        await tap("#dialog-close", null, null, true);
      }
      for (const size of [20.8, 32]) {
        const row = await read(`(() => {
          document.documentElement.style.fontSize = "${size}px";
          document.getElementById("site-bar").scrollIntoView();
          const [brand, sign, invite] = ["mark", "sign-in", "site-profile"].map(id =>
            document.getElementById(id).getBoundingClientRect());
          // A centered, non-wrapping label can spill out of a shrinking button.
          const range = document.createRange();
          range.selectNodeContents(document.getElementById("sign-in"));
          const text = range.getBoundingClientRect();
          const hit = (box, x) => document.elementFromPoint(x, box.top + box.height / 2)?.closest("button, a")?.id;
          return {
            label: range.toString(), left: sign.left, right: sign.right, textLeft: text.left, textRight: text.right,
            hits: [hit(brand, brand.right - 2), hit(sign, sign.left + 2), hit(sign, sign.right - 2), hit(invite, invite.left + 2)],
          };
        })()`);
        const context = lang + " " + size + "px " + JSON.stringify(row);
        assert.equal(row.label, label, context);
        assert(row.left <= row.textLeft && row.textRight <= row.right, context);
        assert.deepEqual(row.hits, ["mark", "sign-in", "sign-in", "site-profile"], context);
      }
    }
  });
}

test("a new device waits for a six-digit Ask before accepting, and for In after Done", async t => {
  const { mount, run, emit, read, tap, visible, commands } = await chat(t);
  await mount({ home: true });
  await emit("SignIn", "Out", "", false);
  await run("chat.ready()");
  await tap("#sign-in");
  await emit("SignIn", "Going", "", false);
  await emit("SignIn", "Back", "", false);
  await emit("Pair", "Code", "sample");
  await emit("SignIn", "Rings", "", true);
  await waitFor(read, ".pair-skip");
  assert.equal(await read('document.querySelector("#dialog-title").innerText'), "去另一台设备上查看登录请求。");
  assert(await visible(".pair-code"));
  assert(!await visible(".pair-answers"));
  assert(!await visible("#dialog-body > .primary"));
  await run('window.code = document.querySelector(".pair-code")');
  await emit("SignIn", "Rings", "", true);
  await emit("Pair", "Code", "sample");
  await emit("SignIn", "Rings", "", false);
  assert(await read("code.isConnected"));
  await emit("SignIn", "Rings", "", true);
  assert(await read("code.isConnected"));
  for (const [digits, phone] of [["123456", true], ["11 222", false], ["123 456", "phone"], ["123 45x", true]]) {
    await emit("Pair", "Ask", digits, phone);
    assert(!await visible(".pair-answers"));
  }
  assert.deepEqual(await commands("PairYes"), []);
  await emit("Pair", "Ask", "003 456", true);
  await waitFor(read, ".pair-answers button:enabled");
  assert(!await read("code.isConnected"));
  await tap(".pair-answers button:last-child");
  await emit("Pair", "Ask", "003 456", true);
  assert(!await visible(".pair-answers button:enabled"));
  await emit("Pair", "Digits", "003 456", true);
  assert(!await visible(".pair-answers"));
  await emit("Pair", "Moving", false, 1, 2);
  await emit("Pair", "Done", false, true);
  assert(!await visible("#chat-dialog"));
  assert(await visible("#sign-in:disabled"));
  assert(!await visible("#first-device"));
  await emit("SignIn", "In", "", false);
  assert(!await visible("#sign-in"));
  assert(!await visible("#first-device"));
  assert.deepEqual(await commands("PairYes"), [["003 456"]]);
  assert.deepEqual(await commands("PairStop"), []);
});

for (const [action, phase] of [["Close", "click"], ["backdrop", "pointerup"], ["Space", "keyup"], ["Escape", "keydown"]]) {
  test("a press on the old code cannot dismiss the new question via " + action, async t => {
    const { mount, emit, run, read, cdp, tap, key, frame, commands } = await chat(t);
    const touch = action === "Close";
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await mount({ home: true, width: touch ? 390 : 1240 });
    await run("chat.ready()");
    await emit("SignIn", "Back", "", false);
    await emit("Pair", "Code", "sample");
    await emit("SignIn", "Rings", "", true);
    await waitFor(read, ".pair-skip");
    async function press() {
      if (touch) return tap("#dialog-close", null, null, true);
      if (action === "Escape") return key("Escape", 27);
      if (action === "backdrop") {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await cdp("Input.dispatchMouseEvent", { type, x: 8, y: 8, button: "left", clickCount: 1 });
        }
      } else {
        await read('document.getElementById("dialog-close").focus()');
        for (const type of ["keyDown", "keyUp"]) {
          await cdp("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
        }
      }
    }
    if (action === "Escape") {
      // Replacing a focused control can leave the key targeted at the body.
      await read('document.getElementById("dialog-close").focus(); document.activeElement.blur()');
      assert(await read("document.activeElement === document.body"));
    }
    // Close and the backdrop survive the change, unlike the old answers.
    await read(`addEventListener("${phase}", () => {
      chat.receive({ t: "Pair", a: ["Ask", "007 320", true] });
    }, { capture: true, once: true })`);
    await press();
    assert.deepEqual(await commands("PairStop"), []);
    await waitFor(read, "#chat-dialog[open] #pair-check strong");
    assert.equal(await read('document.querySelector("#pair-check strong").textContent'), "007 320");
    if (action === "Escape") await frame();
    await press();
    assert.deepEqual(await commands("PairStop"), [[]]);
  });
}

// Only the encoder is a stand-in. Exercise the real canvas and sheet.
function stubEncoder(run) {
  return run(`window.fetch = async () => new Response();
    WebAssembly.compile = async () => ({});
    WebAssembly.instantiate = async (_, { web }) => ({
      exports: { memory: new WebAssembly.Memory({ initial: 1 }), ml_qr_encode(n) {
        web.ml_qr_read(0, n);
        web.ml_qr_draw(0, 37);
      } },
    })`);
}

function delayPairStyle(run) {
  return run(`chat.ready();
    const append = document.head.append.bind(document.head);
    document.head.append = link => {
      if (link.href?.endsWith("/pair.css")) window.loadStyle = () => append(link);
      else append(link);
    }`);
}
const waitLoadStyle = read => read('new Promise((yes, no) => { let n = 0; const tick = () => window.loadStyle ? yes() : ++n > 200 ? no(new Error("Timed out waiting for loadStyle")) : setTimeout(tick, 10); tick(); }).then(() => window.loadStyle())');

test("Escape cannot stop a question while its stylesheet is still loading", async t => {
  const { mount, run, emit, read, key, frame, commands, visible } = await chat(t);
  await mount({ home: true });
  await delayPairStyle(run);
  await emit("Pair", "Ask", "007 320", true);
  assert(!await visible("#pair-check"));
  await key("Escape", 27);
  assert.deepEqual(await commands("PairStop"), []);
  await waitLoadStyle(read);
  await waitFor(read, "#chat-dialog[open] #pair-check strong");
  await frame();
  await key("Escape", 27);
  assert.deepEqual(await commands("PairStop"), [[]]);
});

test("a backdrop press on the placeholder cannot stop the loaded question", async t => {
  const { mount, run, emit, read, cdp, frame, commands, tap } = await chat(t);
  await mount({ home: true });
  await delayPairStyle(run);
  await emit("Pair", "Ask", "007 320", true);
  const outside = type => cdp("Input.dispatchMouseEvent", { type, x: 8, y: 8, button: "left", clickCount: 1 });
  await outside("mousePressed");
  await waitLoadStyle(read);
  await waitFor(read, "#pair-check strong");
  await frame();
  await outside("mouseReleased");
  assert.deepEqual(await commands("PairStop"), []);
  assert.equal(await read('document.querySelector("#chat-dialog[open] #pair-check strong").innerText'), "007 320");
  await outside("mousePressed");
  await outside("mouseReleased");
  assert.deepEqual(await commands("PairStop"), [[]]);

  await mount({ home: true });
  await delayPairStyle(run);
  await emit("Pair", "Ask", "123 456", true);
  await tap("#dialog-close");
  await waitLoadStyle(read);
  assert(!await read('document.querySelector("#chat-dialog").open'));
  assert.deepEqual(await commands("PairStop"), [[]]);
});

for (const sheet of ["SignIn", "Code", "Failed"]) {
  test("a tap aimed at the previous Close cannot activate " + sheet + " actions", { timeout: 20000 }, async t => {
    const { mount, run, read, cdp, emit, tap, frame, commands } = await chat(t);
    const sizes = [[480, 844], [320, 568], [568, 320], [844, 390]];
    if (sheet === "Failed") sizes.push([768, 844, false], [1240, 820, false]);
    for (const [width, height, touch = true] of sizes) {
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
      await mount({ home: true, width });
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: touch, deviceScaleFactor: 1 });
      await delayPairStyle(run);
      if (sheet === "Code") await stubEncoder(run);
      assert.equal(await read('matchMedia("(pointer: coarse)").matches'), touch);
      if (sheet === "SignIn") await emit("SignIn", "Failed", "Full", true);
      else {
        await emit("SignIn", "Rings", "", false);
        await emit("Pair", sheet, sheet === "Code" ? "sample" : "SaidNo");
      }
      await waitFor(read, "#chat-dialog[open]");
      const { left, x, y } = await read(`(() => {
        const r = document.getElementById("dialog-close").getBoundingClientRect();
        return { left: r.left, x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      await waitLoadStyle(read);
      await waitFor(read, "#dialog-body > .primary");
      await frame();
      const context = JSON.stringify({ width, height, x, y });
      if (touch) {
        await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
        await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } else {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
        }
      }
      await frame();
      assert.deepEqual(await read("sent.map(c => c.t)"), [], context);
      const buttons = await read(`[...document.querySelectorAll("#dialog-body > button")].map(b => {
        const { right, width, height } = b.getBoundingClientRect();
        return { right, width, height };
      })`);
      assert.equal(buttons.length, sheet === "SignIn" ? 1 : 2, context);
      assert(buttons.every(b => b.right < left && b.width >= 44 && b.height >= 44), context + JSON.stringify(buttons));
      if (sheet === "Code") await read('document.querySelector(".pair-skip").scrollIntoView({ block: "nearest" })');
      await tap(sheet === "Code" ? ".pair-skip" : "#dialog-body > .primary", null, null, touch);
      assert.deepEqual(await commands(sheet === "Code" ? "PairStop" : sheet === "Failed" ? "PairShow" : "SignIn"), [[]]);
    }
  });
}

test("a held Escape cannot dismiss the next question even after it has painted", async t => {
  const { mount, run, emit, read, cdp, key, frame, commands } = await chat(t);
  const escape = (type, autoRepeat = false) => cdp("Input.dispatchKeyEvent", {
    type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27, autoRepeat,
  });
  await mount({ home: true });
  await run("chat.ready()");
  await emit("Pair", "Ask", "707 770", false);
  await waitFor(read, "#pair-check");
  await frame();
  await read(`window.keys = [];
    for (const type of ["keydown", "cancel", "keyup"]) addEventListener(type, e => {
      if (e.isTrusted) keys.push(e.repeat ? "repeat" : type);
    }, true)`);
  await escape("keyDown");
  assert.deepEqual(await commands("PairStop"), [[]]);
  await emit("Pair", "Ask", "007 320", true);
  await escape("keyDown", true);
  await escape("keyUp");
  assert.deepEqual(await commands("PairStop"), [[]]);
  assert.deepEqual(await read("keys"), ["keydown", "cancel", "repeat", "keyup"]);
  assert.equal(await read('document.querySelector("#chat-dialog[open] #pair-check strong").textContent'), "007 320");
  await key("Escape", 27);
  assert.deepEqual(await commands("PairStop"), [[], []]);
});

test("Escape waits for the digits on reopening the same login request", async t => {
  const { mount, run, emit, read, key, tap, commands, visible } = await chat(t);
  await mount({ width: 390, home: true });
  await run(`chat.ready(); Object.defineProperty(visualViewport, "height", { value: 560 })`);
  await emit("SignIn", "In", "", false);
  await emit("Pair", "Rung", "007 320", true);
  await waitFor(read, "#ring > button");
  await tap("#ring > button");
  await key("Escape", 27);
  await waitFor(read, "#ring > button");
  // Hold the frame after the number has been inserted. The first opening
  // must not make the second one immediately dismissible.
  await read(`window.resumeFrames = requestAnimationFrame;
    window.heldFrames = [];
    window.requestAnimationFrame = fn => heldFrames.push(fn);
    document.querySelector("#ring > button").click()`);
  await waitFor(read, "#chat-dialog[open] #pair-check strong");
  await key("Escape", 27);
  assert(await visible("#chat-dialog[open] #pair-check strong"));
  await run(`window.requestAnimationFrame = resumeFrames;
    for (const fn of heldFrames) requestAnimationFrame(fn)`);
  await key("Escape", 27);
  await waitFor(read, "#ring > button");
  assert(!await visible("#chat-dialog"));
  assert.deepEqual(await commands("PairStop"), []);
});

test("Enter, assistive activation and Escape can each dismiss a pairing question", async t => {
  const { mount, run, emit, read, key, enter, commands } = await chat(t);
  for (const close of [enter, () => read('document.getElementById("dialog-close").click()'), () => key("Escape", 27)]) {
    await mount({ home: true });
    await run("chat.ready()");
    await emit("Pair", "Ask", "003 456", true);
    await waitFor(read, "#pair-check");
    await run('document.getElementById("dialog-close").focus()');
    await close();
    assert.deepEqual(await commands("PairStop"), [[]]);
  }
});

test("no other device and SaidNo both allow another ring or a single skip", async t => {
  const { mount, run, emit, read, tap, visible, commands } = await chat(t);
  await mount({ width: 390, home: true });
  await run("chat.ready()");
  await emit("SignIn", "Back", "", false);
  await emit("Pair", "Code", "first");
  await emit("SignIn", "Rings", "", false);
  await waitFor(read, ".pair-skip");
  assert.equal(await read('document.querySelector("#dialog-title").innerText'), "还没连上其他设备。");
  assert(await visible(".pair-code"));
  assert(!await visible(".pair-answers"));
  await run('window.again = document.querySelector("#dialog-body > .primary")');
  assert.equal(await read("again.innerText"), "再试一次");
  await tap("#dialog-body > .primary");
  await run("again.click()");
  await emit("Pair", "Code", "second");
  await emit("SignIn", "Rings", "", true);
  await run("again.click()");
  assert.deepEqual(await commands("PairShow"), [[]]);
  await emit("Pair", "Failed", "SaidNo");
  await emit("SignIn", "Rings", "", false);
  assert(!await visible(".pair-code"));
  assert(!await visible(".pair-answers"));
  await tap("#dialog-body > .primary");
  await emit("Pair", "Code", "third");
  await run('window.skip = document.querySelector(".pair-skip")');
  assert.equal(await read("skip.innerText"), "不等了，直接用");
  await tap(".pair-skip");
  await run("skip.click()");
  assert(!await visible("#chat-dialog"));
  assert.deepEqual(await commands("PairShow"), [[], []]);
  assert.deepEqual(await commands("PairStop"), [[]]);
  assert.deepEqual(await commands("PairYes"), []);
  await emit("Pair", "Off");
  await emit("SignIn", "In", "", false);
  assert(!await visible("#sign-in"));
});

for (const first of ["failure", "request"]) {
  test("a login request takes priority when the " + first + " arrives first", async t => {
    const { mount, run, emit, tap, read, commands, visible } = await chat(t);
    await mount({ home: true });
    await run("chat.ready()");
    await emit("SignIn", "In", "", false);
    const fail = () => emit("SignIn", "Failed", "Full", true);
    if (first === "failure") {
      await fail();
      await waitFor(read, "#dialog-body .primary");
      await run('window.retry = document.querySelector("#dialog-body .primary")');
      await emit("Pair", "Rung", "bad", true);
      assert(await read("retry.isConnected"));
    }
    await emit("Pair", "Rung", "111 222", true);
    if (first === "request") {
      await waitFor(read, "#ring #pair-check strong");
      await fail();
    }
    assert(!await visible("#chat-dialog"));
    await waitFor(read, "#ring .incoming button:enabled");
    assert.equal(await read('document.querySelector("#ring #pair-check strong").innerText'), "111 222");
    await run("window.retry?.click()");
    await tap("#ring .incoming button:first-child");
    assert.deepEqual(await commands("PairNo"), [[]]);
    assert.deepEqual(await commands("PairStop"), []);
    assert.deepEqual(await commands("SignIn"), []);
    await emit("Pair", "Off");
    assert(!await visible("#site-sign #sign-in"));
    await account(tap);
    assert.equal(await read('document.querySelector("#dialog-body #sign-in:enabled").innerText'), "再试一次");
    await tap("#sign-in");
    assert.deepEqual(await commands("SignIn"), [[]]);
  });
}

test("a login request waits for the current departure and takes priority over its failure", async t => {
  const { mount, run, read, emit, tap, commands, visible } = await chat(t);
  await mount({ home: true });
  await run("chat.ready()");
  await emit("SignIn", "In", "", true);
  await account(tap);
  await tap("#sign-in");
  await emit("SignIn", "Going", "", false);
  await emit("Pair", "Rung", "111 222", true);
  assert(await visible("#chat-dialog[open]"));
  assert(!await visible("#ring"));
  await emit("SignIn", "Failed", "Full", true);
  await waitFor(read, "#ring #pair-check strong");
  assert(!await visible("#chat-dialog"));
  assert.deepEqual(await commands("PairStop"), []);
  assert.deepEqual(await commands("SignIn"), [[]]);
});

test("an expired sign-in replaces a pairing failure, but a fresh code still works", async t => {
  const { mount, run, read, emit, tap, cdp, commands, visible } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await mount({ home: true, width: 390 });
  await run("chat.ready()");
  await stubEncoder(run);
  await emit("SignIn", "Back", "", false);
  await emit("Pair", "Code", "sample");
  await emit("SignIn", "Rings", "", true);
  await waitFor(read, ".pair-skip");
  await emit("Pair", "Failed", "SaidNo");
  await emit("SignIn", "Rings", "", false);
  await waitFor(read, "#dialog-body > .primary");
  await run('window.again = document.querySelector("#dialog-body > .primary")');
  await emit("SignIn", "Failed", "Again", false);
  assert.equal(await read('document.querySelector("#dialog-title").innerText'), pairWords("zh").Again);
  assert(!await visible(".pair-code, .pair-skip"));
  await run("again.click()");
  assert.deepEqual(await commands("PairShow"), []);
  await tap("#dialog-body > .primary", null, null, true);
  assert.deepEqual(await commands("SignIn"), [[]]);
  await emit("SignIn", "Going", "", false);
  await emit("SignIn", "Back", "", false);
  await emit("Pair", "Code", "fresh");
  await emit("SignIn", "Rings", "", false);
  await waitFor(read, ".pair-code canvas");
  await tap("#dialog-body > .primary", null, null, true);
  assert.deepEqual(await commands("PairShow"), [[]]);
  assert.deepEqual(await commands("PairStop"), []);
});

test("a second request can follow Done without Off, In, a stale answer or a late progress panel", async t => {
  const { mount, resume, emit, read, tap, run, visible, commands, say } = await chat(t);
  await mount();
  await emit("SignIn", "In", "", false);
  await resume();
  await say("1", 0);
  const ask = (digits = "003 456") => emit("Pair", "Rung", digits, true);
  const allow = () => waitFor(read, "#ring .pair-answers button:enabled");
  const yes = "#ring .pair-answers button:nth-child(2)";
  for (const bad of [["123456", true], ["123 456", 1], ["123 4567", false], ["", true]]) {
    await emit("Pair", "Rung", ...bad);
    assert(!await visible("#ring"));
  }
  await ask();
  await allow();
  assert(await read(`document.querySelector("#messages .msg-bubble").getBoundingClientRect().top -
    document.querySelector("#ring").getBoundingClientRect().bottom >= 12`));
  await run(`window.first = document.querySelector("${yes}")`);
  await tap(yes);
  await ask();
  assert(await read("first.isConnected && first.disabled"));
  await emit("Pair", "Digits", "003 456", true);
  await emit("Pair", "Moving", true, 0, 0);
  await emit("Pair", "Done", true, true);
  assert(await visible("#chat-note"));
  await ask();
  await allow();
  assert(!await visible("#chat-note"));
  assert(!await visible("#chat-dialog"));
  await run("first.click()");
  await tap(yes, () => ask("999 000"), null, true);
  await allow();
  assert(!await visible("#chat-dialog"));
  assert.deepEqual(await commands("PairYes"), [["003 456"]]);
  await tap("#ring .pair-answers button:first-child");
  await emit("Pair", "Off");
  await ask();
  await allow();
  await tap("#ring .pair-answers button:last-child");
  await emit("Pair", "Off");
  assert.deepEqual(await commands("PairNo"), [[]]);
  assert.deepEqual(await commands("RingsOff"), [[]]);
  assert.deepEqual(await commands("PairStop"), []);
  assert(!await visible("#ring"));
});

test("a touch held on sign-in cannot activate a shifted header button", { timeout: 20000 }, async t => {
  const { mount, run, emit, tap, cdp, read, visible, commands } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  for (const width of [390, 375, 430]) {
    await mount({ home: true, width });
    await emit("SignIn", "Out", "", false);
    await run("chat.ready()");
    await tap("#sign-in", async () => {
      await emit("Pair", "Rung", "111 000", true);
      await waitFor(read, "#ring #pair-check");
      assert(!await visible("#sign-in"));
    }, null, true);
    assert.deepEqual(await read(`[document.body.scrollTop, scrollY, document.activeElement.matches("#site-profile, #site-app, #home-invite"),
      copied, sent.map(c => c.t)]`), [0, 0, false, [], []], "width " + width);
    const yes = "#ring .pair-answers button:nth-child(2)";
    await waitFor(read, yes + ":enabled");
    await tap(yes, null, null, true);
    assert.deepEqual(await commands("PairYes"), [["111 000"]]);
    await emit("Pair", "Off");
    await tap("#site-profile", null, null, true);
    assert(await visible(".avatar-grid"));
  }
});

for (const [width, touch] of [[390, true], [1240, false]]) {
  test("a change during the same press revokes the old action at " + width, { timeout: 30000 }, async t => {
    const { mount, run, read, tap, cdp, emit, resume, commands } = await chat(t);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
    const press = selector => tap(selector, null, null, touch);
    // Deliver the event during capture, before the button's handler and
    // before the next frame can redraw the page.
    async function replace(selector, phase, t, ...a) {
      await read(`window.received = false;
        addEventListener("${phase}", e => {
          window.received = e.isTrusted;
          chat.receive(${JSON.stringify({ t, a })});
        }, { capture: true, once: true })`);
      await press(selector);
      assert(await read("received"), selector);
      assert.deepEqual(await read('sent.filter(c => ["SignIn", "PairYes", "PairNo", "RingsOff", "ClearLocalChats"].includes(c.t))'), [], selector);
    }

    await mount({ width, home: true });
    await emit("SignIn", "Out", "", false);
    await run("chat.ready()");
    await replace("#sign-in", touch ? "pointerup" : "click", "Pair", "Rung", "111 000", true);
    for (const [kind, host] of [["Rung", "#ring"], ["Ask", "#chat-dialog"]]) {
      if (kind === "Ask") {
        await mount({ width, home: true });
        await run("chat.ready()");
        await emit("Pair", "Ask", "111 000", false);
      }
      const yes = host + " .pair-answers button:nth-child(2)";
      await waitFor(read, yes + ":enabled");
      for (const [phase, digits] of [["pointerup", "555 999"], ["click", "012 000"]]) {
        await replace(yes, phase, "Pair", kind, digits, kind === "Rung");
        await waitFor(read, yes + ":enabled");
        assert.equal(await read('document.querySelector("#pair-check strong").textContent'), digits);
      }
      await press(yes);
      assert.deepEqual(await commands("PairYes"), [["012 000"]]);
    }

    await mount({ width, home: true });
    await emit("SignIn", "In", "", false);
    await resume();
    if (width < 768) await press("#history");
    await press("#profile");
    await press("#dialog-body .danger");
    const leaving = () => read('document.querySelector("#dialog-body p").innerText.includes("这台设备也会退出登录。")');
    assert(await leaving());
    // Give each press its own double-click window.
    const pause = () => read("new Promise(resolve => setTimeout(resolve, 550))");
    await pause();
    await replace(".choices .danger", "pointerup", "SignIn", "Out", "", false);
    assert(!await leaving());
    await pause();
    await replace(".choices .danger", "click", "SignIn", "Failed", "Full", true);
    assert(await leaving());
    await pause();
    await press(".choices .danger");
    assert.deepEqual(await commands("ClearLocalChats"), [[false, false]]);
  });
}

test("a keyboard or a short viewport requires an explicit review, preserving the draft", async t => {
  const { mount, resume, emit, tap, read, run, cdp, commands, type, visible } = await chat(t);
  await mount({ width: 390 });
  await emit("SignIn", "In", "", false);
  await resume();
  await tap("#ime");
  await type("unsent");
  await run(`editor.setSelectionRange(1, 4, "backward");
    Object.defineProperty(visualViewport, "height", { value: 700, configurable: true })`);
  await emit("Pair", "Rung", "111 000", true);
  await waitFor(read, "#ring > button");
  assert.equal(await read('document.querySelector("#ring").innerText'), "查看登录请求");
  assert(!await visible("#pair-check"));
  assert(await read("editor === document.activeElement"));
  await tap("#ring > button");
  await waitFor(read, "#chat-dialog #pair-check");
  assert(!await visible("#ring"));
  assert(!await read('document.activeElement.closest(".pair-answers") !== null'));
  await tap("#dialog-close");
  await waitFor(read, "#ring > button");
  assert.deepEqual(await commands("PairStop"), []);
  assert.deepEqual(await read("[editor.value, editor.selectionStart, editor.selectionEnd, editor.selectionDirection]"),
    ["unsent", 1, 4, "backward"]);
  await run("delete visualViewport.height");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, mobile: true, deviceScaleFactor: 1 });
  await run("visualViewport.dispatchEvent(new Event('resize'))");
  assert(await visible("#ring > button"));
  assert(!await visible(".pair-answers"));
  await tap("#ring > button");
  await waitFor(read, "#chat-dialog .pair-answers button:enabled");
  await tap("#chat-dialog .pair-answers button:last-child");
  await emit("Pair", "Off");
  assert.deepEqual(await commands("RingsOff"), [[]]);
  assert.deepEqual(await commands("PairYes"), []);
  await emit("Pair", "Rung", "004 005", false);
  await waitFor(read, "#ring > button");
  await tap("#ring > button");
  const yes = "#chat-dialog .pair-answers button:nth-child(2)";
  await waitFor(read, yes + ":enabled");
  await tap(yes);
  assert.deepEqual(await commands("PairYes"), [["004 005"]]);
  assert.equal(await read("editor.value"), "unsent");
});

test("an incoming request for the chats kept here survives the removal notice", async t => {
  const { mount, resume, emit, read, run, tap, visible } = await chat(t);
  await mount({ width: 390 });
  await emit("SignIn", "In", "", false);
  await resume();
  await run(`sent.length = 0;
    chat.receive({ t: "RemovedHere", a: ["Computer"] });
    chat.receive({ t: "HydrateChannel", a: [${JSON.stringify(channel("kept", "peer"))}] });
    chat.receive({ t: "SignIn", a: ["In", "", false] });
    chat.receive({ t: "Pair", a: ["Rung", "003 456", true] })`);
  await waitFor(read, "#chat-list #ring > button");
  assert(await visible("#rooms #removed-here"));
  // The request between the header and the notice must leave the title room to wrap.
  assert.deepEqual(await read(`[getComputedStyle(document.querySelector("#chat-list header")).flexWrap,
    getComputedStyle(document.getElementById("list-title")).flexBasis]`), ["wrap", "max-content"]);
  assert(!await visible("#chat-dialog"));
  await tap("#chat-list #ring > button");
  const yes = "#chat-dialog .pair-answers button:nth-child(2)";
  await waitFor(read, yes + ":enabled");
  assert.equal(await read('document.querySelector("#pair-check strong").textContent'), "003 456");
  assert.deepEqual(await read('sent.filter(c => c.t !== "ChatUp")'), []);
  await tap(yes);
  assert.deepEqual(await read('sent.filter(c => c.t !== "ChatUp")'), [
    { t: "StartAnew", a: [] }, { t: "PairYes", a: ["003 456"] },
  ]);
});

test("a request waits behind Me and stays reachable from the room list", async t => {
  const { mount, emit, read, run, tap, key, visible, commands } = await chat(t);
  await mount({ width: 390 });
  await emit("SignIn", "In", "", false);
  await emit("HydrateChannel", channel("old", "peer"));
  await run("chat.ready()");
  await tap("#history");
  await tap("#profile");
  await run(`const nameField = document.querySelector("#dialog-body input");
    nameField.value = "Lin"; nameField.focus(); nameField.setSelectionRange(1, 2)`);
  await emit("Pair", "Rung", "777 222", false);
  assert.deepEqual(await read("[nameField.isConnected, document.activeElement === nameField, nameField.value, nameField.selectionStart, nameField.selectionEnd]"),
    [true, true, "Lin", 1, 2]);
  assert(!await visible("#pair-check"));
  await key("Escape", 27);
  await waitFor(read, "#chat-list #ring > button");
  await tap("#chat-list #ring > button");
  await waitFor(read, "#chat-dialog .pair-answers button:enabled");
  await tap("#chat-dialog .pair-answers button:first-child");
  await emit("Pair", "Off");
  assert.deepEqual(await commands("PairNo"), [[]]);
  assert(await visible("#chat-list"));
  assert(!await visible("#ring"));
});

for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
  test("each login failure explains itself, preserves an existing login and retries only once in " + lang, { timeout: 30000 }, async t => {
    const { mount, emit, run, read, tap, commands, visible } = await chat(t);
    const words = chatWords(lang);
    await mount({ home: true, width: 320, lang, assets: { app: "/app" } });
    await emit("SignIn", "Out", "", false);
    await run("chat.ready()");
    await tap("#sign-in");
    await read('new Promise((yes, no) => { let n = 0; const tick = () => sent.some(c => c.t === "SignIn") ? yes() : ++n > 200 ? no(new Error("Timed out waiting for SignIn")) : setTimeout(tick, 10); tick(); })');
    for (const [why, already] of [["Offline", false], ["Later", true], ["Again", false], ["Full", true]]) {
      await emit("SignIn", "Going", "", false);
      await emit("SignIn", "Failed", why, already);
      await waitFor(read, "#dialog-body > .primary");
      assert.equal(await read('document.querySelector("#dialog-title").innerText'), pairWords(lang)[why]);
      const text = await read('document.querySelector("#dialog-body").innerText');
      assert.equal(text.includes(words.signedIn), already);
      assert(!text.includes(words.missingChats));
      assert(!text.includes(words.bringChats));
      assert(await read('document.querySelector("#chat-dialog").scrollWidth <= document.querySelector("#chat-dialog").clientWidth'));
      await run('window.retry = document.querySelector("#dialog-body > .primary")');
      await emit("SignIn", "Failed", why, already);
      assert(await read("retry.isConnected"));
      if (why === "Full") break;
      await tap("#dialog-body > .primary");
      await run("retry.click()");
    }
    await tap("#dialog-close");
    assert.deepEqual(await commands("SignIn"), [[], [], [], []]);
    assert.deepEqual(await commands("PairStop"), []);
    assert(!await visible("#first-device"));
    assert(!await visible("#site-sign #sign-in"));
    assert(await visible("#site-app"));
    await account(tap);
    assert(await visible("#dialog-body #sign-in:enabled"));
    const me = await read('document.querySelector("#dialog-body").innerText');
    assert(me.includes(words.signedIn) && !me.includes(words.missingChats) && !me.includes(words.bringChats));
  });
}

test("Get my chats comes only from In(true) and does not discard an edit", async t => {
  const { mount, emit, resume, tap, read, run, commands, visible } = await chat(t);
  await mount();
  await emit("SignIn", "In", "", false);
  await resume();
  await tap("#profile");
  assert(!await visible("#sign-in"));
  await emit("SignIn", "In", "", true);
  assert(!await visible("#chat-bar #sign-in"));
  assert.equal(await read('document.querySelector("#sign-in").innerText'), "取回聊天");
  await run('window.field = document.querySelector("#dialog-body input"); field.value = "Lin"');
  await tap("#sign-in");
  assert.equal(await read("field.value"), "Lin");
  assert(await visible("#sign-draft"));
  assert.deepEqual(await commands("SignIn"), []);
  await run('field.value = ""');
  await tap("#sign-in");
  await emit("SignIn", "Going", "", false);
  assert(!await visible("#sign-in:enabled"));
  assert.deepEqual(await commands("SignIn"), [[]]);
});

test("a draft stays in the editor even when the home offers to get missing chats", async t => {
  const { mount, emit, run, tap, type, read, commands } = await chat(t);
  await mount({ width: 390, home: true });
  await emit("SignIn", "In", "", true);
  await run("chat.ready()");
  await tap("#ime");
  await type("unsent");
  await account(tap);
  await tap("#sign-in");
  assert.equal(await read("editor.value"), "unsent");
  assert.equal(await read('document.getElementById("sign-draft").innerText'), chatWords("zh").signDraft);
  assert.deepEqual(await commands("SignIn"), []);
});

test("an old unlock timer and a detached answer cannot unlock the next request, even with the same digits", async t => {
  const { mount, resume, emit, read, run, visible, commands } = await chat(t);
  await mount();
  await resume();
  const ask = () => emit("Pair", "Rung", "111 000", true);
  await ask();
  assert(!await visible("#ring"));
  await emit("SignIn", "In", "", false);
  await run(`window.guards = [];
    const timeout = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => ms === 500 ? guards.push(fn) : timeout(fn, ms, ...args)`);
  await ask();
  await waitFor(read, "#ring .pair-answers");
  await run('window.old = document.querySelector("#ring .pair-answers button")');
  await emit("Pair", "Off");
  await ask();
  await waitFor(read, "#ring .pair-answers");
  await run(`guards.shift()(); old.click();
    document.querySelectorAll(".pair-answers button").forEach(button => button.click())`);
  assert.equal(await read('document.querySelectorAll(".pair-answers button:disabled").length'), 3);
  assert.deepEqual(await commands("PairNo"), []);
  await run('guards.shift()(); window.last = document.querySelector("#ring .pair-answers button")');
  assert(!await read("last.disabled"));
  await run("chat.lock(); last.click()");
  assert(!await visible("#ring"));
  assert.deepEqual(await commands("PairNo"), []);
  assert.deepEqual(await commands("PairYes"), []);
  assert.deepEqual(await commands("RingsOff"), []);
});

test("the incoming question and the first real message stay apart in all five languages", { timeout: 30000 }, async t => {
  const { mount, resume, emit, say, read, cdp, frame } = await chat(t);
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    const words = pairWords(lang);
    await mount({ lang, width: 390 });
    await emit("SignIn", "In", "", false);
    await resume();
    await say("1", 0);
    await emit("Pair", "Rung", "003 456", false);
    await waitFor(read, "#ring .pair-answers");
    for (const width of [390, 320, 1240]) {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height: 844, mobile: width < 768, deviceScaleFactor: 1 });
      await frame();
      assert.deepEqual(await read(`[...document.querySelectorAll("#ring > strong, #ring #pair-check strong, #ring #pair-warning, #ring button")]
        .map(n => n.textContent)`), [words.ring_computer, "003 456", words.ring_warn, words.ring_no, words.ask_yes, words.ring_quiet]);
      const boxes = await read(`["#chat-bar", "#ring", "#messages .msg-bubble", "#ime"].map(selector => {
        const node = document.querySelector(selector);
        const box = node.getBoundingClientRect();
        return [box.top, box.bottom, box.left, box.right, node.scrollWidth - node.clientWidth];
      })`);
      const [bar, ring, message, editor] = boxes;
      assert(bar[1] <= ring[0] && ring[1] + 12 <= message[0] && message[1] <= editor[0] &&
        ring[2] >= 0 && ring[3] <= width && ring[4] <= 0, lang + " " + width + " " + JSON.stringify(boxes));
    }
  }
});

test("the 44px Close target aligns with the first line of a wrapped pairing title", async t => {
  const { mount, resume, emit, read, cdp, tap, frame } = await chat(t);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await mount({ width: 320 });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 320, height: 568, mobile: true, deviceScaleFactor: 1 });
  await emit("SignIn", "In", "", false);
  await resume();
  await emit("Pair", "Rung", "268 493", false);
  await waitFor(read, "#ring > button");
  await tap("#ring > button", null, null, true);
  await waitFor(read, "#chat-dialog .pair-answers");
  await frame();
  const geometry = await read(`(() => {
    const title = document.querySelector("#dialog-title"), close = document.querySelector("#dialog-close");
    const text = title.getBoundingClientRect(), line = parseFloat(getComputedStyle(title).lineHeight);
    const box = close.getBoundingClientRect(), icon = close.querySelector("svg").getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const hit = [[x - 21, y], [x + 21, y], [x, y - 21], [x, y + 21]].every(([a, b]) =>
      close.contains(document.elementFromPoint(a, b)));
    return { lines: Math.round(text.height / line), offset: icon.top + icon.height / 2 - text.top - line / 2,
      width: box.width, height: box.height, hit };
  })()`);
  assert(geometry.lines >= 2 && geometry.width >= 44 && geometry.height >= 44 && geometry.hit, JSON.stringify(geometry));
  assert(Math.abs(geometry.offset) <= 1, JSON.stringify(geometry));
});

test("joining hides a pending request and restores only the current one without taking the editor", async t => {
  const { mount, run, read, emit, tap, resume, visible, type, commands } = await chat(t);
  await mount();
  await emit("SignIn", "In", "", false);
  await resume();
  await tap("#ime");
  await type("original");
  const ring = code => emit("Pair", "Rung", code, true);
  const join = async () => {
    await run("chat.opening()");
    await emit("LinkOpened", { channel_id: "new", name: "Lin" });
    assert(!await visible("#ring"));
    await tap("#dialog-body button.primary");
    assert(await visible("#notice"));
  };
  await ring("111 000");
  await waitFor(read, "#ring .incoming button:enabled");
  await run('window.previous = document.querySelector("#ring .incoming button")');
  await join();
  assert(!await visible("#ring"));
  await type("reply");
  await ring("222 000");
  await run("previous.click()");
  assert(!await visible("#ring"));
  assert.deepEqual(await read("[editor.value, document.activeElement === editor]"), ["reply", true]);
  const [[request]] = await commands("EnterByLink");
  await emit("HydrateChannel", channel("new", "peer"));
  await emit("LinkPreview", request, { t: "SelectChannel", a: ["new"] });
  await waitFor(read, "#ring .incoming button:enabled");
  assert.deepEqual(await read('[document.querySelector("#pair-check strong").innerText, editor.value, document.activeElement === editor]'),
    ["222 000", "reply", true]);
  await run("previous.click()");
  assert.deepEqual(await commands("PairNo"), []);
  await tap("#ring .incoming button:first-child");
  assert.deepEqual(await commands("PairNo"), [[]]);
  await emit("Pair", "Off");
  for (const result of [["Off"], ["Failed", "Lost"]]) {
    await join();
    await ring("333 000");
    assert(!await visible("#ring"));
    await emit("Pair", ...result);
    await tap("#notice button");
    assert(!await visible("#ring"));
    assert.equal(await read("editor.value"), "reply");
  }
  await join();
  await ring("444 000");
  await tap("#notice button");
  await waitFor(read, "#ring .incoming button:enabled");
  assert.equal(await read('document.querySelector("#pair-check strong").innerText'), "444 000");
});

test("Me opened during a request keeps the account and name, disabling the pairing action", async t => {
  const { mount, emit, run, read, tap, visible, commands } = await chat(t);
  await mount({ home: true });
  await emit("Pair", "Off");
  await emit("SignIn", "In", "", false);
  await run("chat.ready()");
  await emit("Pair", "Rung", "111 000", false);
  await waitFor(read, "#ring .incoming");
  await account(tap);
  assert(!await visible("#ring"));
  assert.equal(await read('document.querySelector("#dialog-body .account")?.innerText'), "已登录");
  await run(`window.field = document.querySelector("#dialog-body input");
    window.pairButton = document.getElementById("account-pair");
    field.value = "Lin"; field.focus(); field.setSelectionRange(1, 2)`);
  assert(await read("pairButton.disabled"));
  await emit("Pair", "Rung", "222 000", false);
  await run("pairButton.click()");
  assert.deepEqual(await commands("PairShow"), []);
  await emit("Pair", "Off");
  assert.deepEqual(await read("[pairButton.isConnected, pairButton.disabled, field === document.activeElement, field.value, field.selectionStart, field.selectionEnd]"),
    [true, false, true, "Lin", 1, 2]);
  await tap("#dialog-close");
  assert(!await visible("#ring"));
});

test("closing an interrupted departure restores the original action but never cancels Back or Rings", async t => {
  const { mount, emit, run, read, tap, visible, commands } = await chat(t);
  for (const [step, missing, action] of [["Out", false, "登录"], ["In", true, "取回聊天"]]) {
    await mount({ width: 390, home: true });
    await emit("SignIn", step, "", missing);
    await run("chat.ready()");
    if (missing) await account(tap);
    await tap("#sign-in");
    await emit("SignIn", "Going", "", false);
    await emit("SignIn", "Going", "", false);
    assert(await visible("#chat-dialog"));
    assert(!await visible("#sign-in:enabled"));
    await tap("#dialog-close");
    if (missing) await account(tap);
    assert.equal(await read('document.querySelector("#sign-in:enabled")?.innerText'), action);
    await tap("#sign-in");
    await run('document.querySelector("#sign-in")?.click()');
    assert.deepEqual(await commands("SignIn"), [[], []]);
    await emit("SignIn", "Going", "", false);
    await emit("SignIn", "Back", "", false);
    await tap("#dialog-close");
    assert(!await visible("#sign-in:enabled"));
    await emit("SignIn", "Rings", "", true);
    assert(!await visible("#sign-in:enabled"));
    assert.deepEqual(await commands("PairStop"), []);
  }
});

test("a failed retry explains a draft inside the active dialog", async t => {
  const { mount, emit, run, read, tap, type, commands } = await chat(t);
  await mount({ home: true, width: 390 });
  await emit("SignIn", "Out", "", false);
  await run("chat.ready()");
  await tap("#ime");
  await type("unsent");
  await emit("SignIn", "Failed", "Later", true);
  await waitFor(read, "#dialog-body .primary");
  await tap("#dialog-body .primary");
  await tap("#dialog-body .primary");
  assert.deepEqual(await read('[...document.querySelectorAll("#chat-dialog[open] #sign-draft")].map(p => p.innerText)'),
    [chatWords("zh").signDraft]);
  assert.deepEqual(await commands("SignIn"), []);
  await tap("#dialog-close");
  assert.equal(await read("editor.value"), "unsent");
});

test("the last confirmed account controls clearing and the sign-out warning, even mid-press", async t => {
  const { mount, run, read, tap, emit, visible, commands, cdp } = await chat(t);
  await mount({ home: true, width: 390 });
  await run("chat.ready()");
  await emit("SignIn", "In", "", false);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await account(tap, true);
  await run(`window.field = document.querySelector("#dialog-body input");
    field.value = "Lin"; field.focus(); field.setSelectionRange(1, 2)`);
  for (const [step, flag, inside] of [["Out", false, false], ["Rings", true, false], ["In", false, true],
    ["Going", false, true], ["Back", false, true], ["Rings", false, true], ["Failed", false, false],
    ["Failed", true, true], ["Out", false, false], ["In", true, true]]) {
    await emit("SignIn", step, step === "Failed" ? "Offline" : "", flag);
    assert.equal(await visible("#dialog-body .danger"), inside, step);
    assert.equal(await visible("#dialog-body .account"), inside, step);
    assert.deepEqual(await read("[field === document.activeElement, field.value, field.selectionStart, field.selectionEnd]"),
      [true, "Lin", 1, 2]);
  }
  assert.equal(await read('document.querySelector("#dialog-body .danger").innerText'), "退出并清空本机记录");
  await emit("SignIn", "Going", "", false);
  await tap("#dialog-body .danger");
  const detail = () => read('document.querySelector("#dialog-body p").innerText');
  const leaving = "这台设备也会退出登录。";
  assert((await detail()).endsWith(leaving));
  await emit("SignIn", "Rings", "", false);
  await emit("KeptElsewhere", true);
  assert((await detail()).includes("别的设备上的聊天不动。"));
  assert((await detail()).endsWith(leaving));
  for (const touch of [false, true]) {
    if (touch) await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
    await tap(".choices .danger", () => emit("SignIn", "Out", "", false), null, touch);
    assert.deepEqual(await commands("ClearLocalChats"), []);
    assert(!(await detail()).includes(leaving));
    assert(!(await detail()).includes("AFK"));
    await tap(".choices .danger", () => emit("SignIn", "Failed", "Full", true), null, touch);
    assert.deepEqual(await commands("ClearLocalChats"), []);
    assert((await detail()).endsWith(leaving));
  }
  await run('document.querySelector(".choices .danger").click()');
  assert.deepEqual(await commands("ClearLocalChats"), [[false, true]]);
});

test("clearing keeps the core's Out and resets the previous transfer and departure", async t => {
  const { mount, emit, run, tap, visible } = await chat(t);
  await mount({ home: true });
  await emit("SignIn", "In", "", true);
  await run("chat.ready()");
  await account(tap);
  await tap("#sign-in");
  await emit("SignIn", "Going", "", false);
  await emit("Pair", "Done", false, false);
  await run(`chat.receive({ t: "SignIn", a: ["Out", "", false] });
    chat.receive({ t: "LocalChatsCleared", a: [] });
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))`);
  assert(await visible("#site-sign #sign-in:enabled"));
  await emit("SignIn", "In", "", false);
  await account(tap);
  assert(await visible("#first-device"));
});

test("privacy only mentions sign-in when supported, with sign-out text in each language and no AFK jargon", async t => {
  const { mount, emit, run, read, tap } = await chat(t);
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    const words = chatWords(lang);
    assert(!words.signIn.includes("AFK") && !words.signedIn.includes("AFK") &&
      !words.afkLeaving.includes("AFK") && !words.firstDevice.includes("AFK"), lang);
    await mount({ width: 390, home: true, lang });
    await run("chat.ready()");
    await run(`document.getElementById("site-privacy").scrollIntoView()`);
    await tap("#site-privacy");
    const text = () => read('document.querySelector("#dialog-body").innerText');
    const before = await text();
    assert(!before.includes("AFK"));
    await emit("SignIn", "Out", "", false);
    assert((await text()).length > before.length);
    assert((await text()).endsWith(words.afkPrivacy), lang);
    assert(!(await text()).includes("AFK"), lang);
    await tap("#dialog-close");
    await emit("SignIn", "In", "", false);
    await account(tap);
    await tap("#dialog-body .danger");
    assert((await text()).includes(words.afkLeaving), lang);
    assert(!(await text()).includes("AFK"), lang);
  }
});

for (const device of ["phone", "desktop"]) {
  test("sign-in failure leaves a scannable code and a moving transfer alone on " + device, async t => {
    const { mount, run, emit, read, tap, visible, commands, cdp } = await chat(t);
    const phone = device === "phone";
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: phone });
    await mount({ home: true, width: phone ? 390 : 1240, deviceScaleFactor: 3 });
    assert.equal(await read('matchMedia("(pointer: coarse)").matches'), phone);
    await run("chat.ready()");
    await stubEncoder(run);
    await emit("SignIn", "Back", "", false);
    await emit("Pair", "Code", "sample");
    await emit("SignIn", "Rings", "", true);
    await waitFor(read, ".pair-code canvas");
    await run(`window.canvas = document.querySelector(".pair-code canvas");
      window.pixels = canvas.toDataURL(); window.skip = document.querySelector(".pair-skip")`);
    await emit("SignIn", "Failed", "Again", false);
    await run("skip.click()");
    assert(await read('canvas.isConnected && canvas.toDataURL() === pixels && canvas.width === 225'));
    assert.equal(await read('document.querySelector("#dialog-title").innerText'), pairWords("zh")[phone ? "scan_phone" : "code_title"]);
    assert(!await visible(".pair-skip"));
    assert(!await visible("#dialog-body button"));
    await emit("Pair", "Ask", "003 456", true);
    await waitFor(read, ".pair-answers button:enabled");
    await run('window.yes = document.querySelector(".pair-answers button:last-child")');
    await emit("SignIn", "Rings", "", true);
    await emit("SignIn", "Failed", "Again", false);
    assert(await read("yes.isConnected && !yes.disabled"));
    await tap(".pair-answers button:last-child", null, null, phone);
    assert.deepEqual(await commands("PairYes"), [["003 456"]]);
    await emit("Pair", "Digits", "003 456", true);
    await emit("Pair", "Moving", false, 1, 2);
    await emit("SignIn", "Failed", "Later", true);
    assert(await read('document.querySelector("#chat-dialog").open && document.querySelector("#dialog-close").disabled'));
    assert(!await visible("#dialog-body button"));
    await emit("Pair", "Done", false, true);
    assert(!await visible("#chat-dialog"));
    assert.deepEqual(await commands("SignIn"), []);
    assert.deepEqual(await commands("PairStop"), []);
  });
}

test("a late failure sheet never reads a ring result as account status", async t => {
  const { mount, run, read, commands } = await chat(t);
  for (const already of [false, true]) {
    await mount({ home: true });
    // Deliver both events before the lazy sheet can finish loading.
    await run(`chat.ready();
      chat.receive({ t: "SignIn", a: ["Failed", "Later", ${already}] });
      chat.receive({ t: "SignIn", a: ["Rings", "", ${!already}] })`);
    await waitFor(read, "#dialog-body .primary");
    assert.equal(await read('document.querySelector("#dialog-body").innerText.includes("已登录")'), already);
    await run('document.querySelector("#dialog-body .primary").click()');
    assert.deepEqual(await commands("SignIn"), []);
  }
});

test("cross-room draft blocking sign-in names the room and offers a jump button", async t => {
  const { mount, run, read, tap, emit, visible } = await chat(t);
  await mount({ width: 1280 });
  await run(`chat.ready();
    chat.receive({ t: "HydrateChannel", a: [{ channel_id: "room-a", peer_user_id: "p1", peer_display_name: "Alice", people: [], over: { t: "GoesOn", a: [] }, can_send: true, waits: false }] });
    chat.receive({ t: "HydrateChannel", a: [{ channel_id: "room-b", peer_user_id: "p2", peer_display_name: "Bob", people: [], over: { t: "GoesOn", a: [] }, can_send: true, waits: false }] });
    chat.receive({ t: "GoOnWith", a: ["room-a"] });`);
  await run('editor.value = "unsent secret"; editor.dispatchEvent(new Event("input"))');
  await tap('#rooms button[aria-label="Bob"]');
  await emit("SignIn", "Out", "", false);
  await tap("#profile");
  await tap("#sign-in");
  assert(await visible("#sign-draft"));
  assert.match(await read('document.querySelector("#sign-draft").textContent'), /Alice/);
  assert(await visible("#sign-draft-go"));
  await tap("#sign-draft-go");
  assert(!await visible("#chat-dialog"));
  assert.equal(await read("editor.value"), "unsent secret");
});
