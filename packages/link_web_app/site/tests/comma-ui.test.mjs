// Chrome browser tests for the lazy-loaded Comma AI picker sheet, OAuth resume,
// credits-empty fallback, local AI copy, and privacy disclosure additions.
// node --test packages/link_web_app/site/tests/comma-ui.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { channel, chat } from "./chat-harness.mjs";
import { waitFor as waitForNode } from "./chrome.mjs";

test("Web #copy-ai opens Comma picker, joins via loopback without overwriting clipboard, handles credits-empty and local fallback", async t => {
  const c = await chat(t);
  await c.mount({ width: 1280, lang: "zh", home: true, assets: { comma: "/comma.mjs" } });
  await c.read(`document.documentElement.classList.remove("starting")`);
  await c.read(`
    window.joinCalls = [];
    window.joinMode = "ok";
    const origFetch = window.fetch.bind(window);
    window.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u === "https://salix.comma.surf/v1/comma/auth/afk-id") {
        return new Response(JSON.stringify({ token: "cm_browser_tok", user: { id: "u1" }, workspace_bootstrap: { workspace: { id: "ws1" } } }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (u === "https://salix.comma.surf/v1/comma/monoid-link/join") {
        joinCalls.push({
          url: u,
          method: init.method,
          credentials: init.credentials,
          redirect: init.redirect,
          referrerPolicy: init.referrerPolicy,
          auth: init.headers?.Authorization || init.headers?.authorization,
          body: JSON.parse(init.body),
        });
        if (joinMode === "credits") {
          return new Response(JSON.stringify({ error: "insufficient_credits" }), { status: 402, headers: { "Content-Type": "application/json" } });
        }
        if (joinMode === "fail") {
          return new Response(JSON.stringify({ error: "too_many_sessions" }), { status: 429, headers: { "Content-Type": "application/json" } });
        }
        if (joinMode === "server") {
          return new Response(JSON.stringify({ error: "server_error" }), { status: 500, headers: { "Content-Type": "application/json" } });
        }
        return new Response(JSON.stringify({ session_id: "cs_1", status: "joined" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return origFetch(url, init);
    };
    window.gives = ({ t, a: [place] }) => chat.receive({
      t: "Gives",
      a: t === "WordsFor"
        ? [place, "WordsOf", "L1", "echo mlk3_live_invite_123456 | monoid-link room join", "20000"]
        : [place, "LinkOf", place, link, "20000"],
    });
  `);
  const waitFor = async expr => {
    for (let i = 0; i < 60; i++) {
      if (await c.read(expr)) return;
      await c.read("new Promise(r => setTimeout(r, 50))");
    }
    throw new Error(`timed out waiting for: ${expr}`);
  };
  await c.resume(channel("old", "peer"));
  await c.read("chat.ready()");
  await c.read("new Promise(r => setTimeout(r, 500))");
  assert.equal(await c.read('document.querySelector("#copy-ai").textContent'), "拉入 AI");
  assert.equal(await c.read('document.querySelector("#copy-ai").getAttribute("aria-haspopup")'), "dialog");
  assert.equal(await c.read('document.querySelector("#ai-status").textContent'), "选 Comma 或本地 AI");
  await c.tap("#copy-ai");
  await waitFor('document.querySelector("#chat-dialog").open && document.querySelector("#dialog-title").textContent === "拉入我的 AI"');

  // Signed-out picker shows OAuth button & local AI copy button.
  assert.equal(await c.read('document.querySelector("#dialog-title").textContent'), "拉入我的 AI");
  const btnsOut = await c.read('[...document.querySelectorAll("#dialog-body button")].map(b => b.textContent)');
  assert.deepEqual(btnsOut, ["登录后拉入 Comma", "复制指令给本地 AI"]);
  assert.equal(await c.read("copied.length"), 0);

  // Copy local AI path keeps clipboard flow intact.
  await c.read('document.querySelectorAll("#dialog-body button")[1].click()');
  await c.frame();
  assert.equal(await c.read("copied.length"), 1);
  assert.match(await c.read("copied[0]"), /mlk3_live_invite_123456/);

  // Seed in-memory session & join without touching clipboard.
  await c.read(`(async () => {
    const m = await import("/comma.mjs");
    m.setCommaSession({ token: "cm_browser_tok", commaOrigin: "https://salix.comma.surf" });
  })()`);
  await c.read("copied.length = 0");
  await c.tap("#copy-ai");
  await waitFor('document.querySelector("#chat-dialog").open && document.querySelectorAll("#dialog-body button").length === 2');
  const btnsIn = await c.read('[...document.querySelectorAll("#dialog-body button")].map(b => b.textContent)');
  assert.deepEqual(btnsIn, ["拉入 Comma", "复制指令给本地 AI"]);
  await c.read('document.querySelectorAll("#dialog-body button")[0].click()');
  await waitFor('joinCalls.length === 1 && !document.querySelector("#chat-dialog").open');
  const calls = await c.read("joinCalls");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].auth, "Bearer cm_browser_tok");
  assert.equal(calls[0].credentials, "omit");
  assert.equal(calls[0].redirect, "manual");
  assert.equal(calls[0].referrerPolicy, "no-referrer");
  assert.equal(calls[0].body.invite, "mlk3_live_invite_123456");
  assert.equal(await c.read("copied.length"), 0, "joining Comma must not overwrite clipboard");
  assert.equal(await c.read('document.querySelector("#chat-dialog").open'), false);
  assert.doesNotMatch(await c.read('document.querySelector("#ai-status").textContent'), /没复制成/);

  // Credits-empty fallback.
  await c.read('joinMode = "credits"');
  await c.tap("#copy-ai");
  await waitFor('document.querySelector("#chat-dialog").open && document.querySelectorAll("#dialog-body button").length === 2');
  await c.read('document.querySelectorAll("#dialog-body button")[0].click()');
  await waitFor('document.querySelector("#dialog-body").textContent.includes("Comma 额度不足")');
  const creditText = await c.read('document.querySelector("#dialog-body").textContent');
  assert.match(creditText, /Comma 额度不足/);
  assert.equal(await c.read('document.querySelector("#dialog-body a").href'), "https://comma.surf/");
  assert.equal(await c.read('document.querySelector("#dialog-body a").className'), "primary");
  assert.equal(await c.read('document.querySelector("#dialog-body button").textContent'), "改用本地 AI");
  assert.doesNotMatch(await c.read('document.querySelector("#ai-status").textContent'), /没复制成/);

  // too_many_sessions shows session cap copy with retry.
  await c.read('document.querySelector("#chat-dialog").close()');
  await c.read('joinMode = "fail"');
  await c.tap("#copy-ai");
  await waitFor('document.querySelector("#chat-dialog").open && document.querySelectorAll("#dialog-body button").length === 2');
  await c.read('document.querySelectorAll("#dialog-body button")[0].click()');
  await waitFor('document.querySelector("#dialog-body").textContent.includes("当前 Comma 会话数已达上限")');
  const capText = await c.read('document.querySelector("#dialog-body").textContent');
  assert.match(capText, /当前 Comma 会话数已达上限/);
  const capBtns = await c.read('[...document.querySelectorAll("#dialog-body button")].map(b => b.textContent)');
  assert.deepEqual(capBtns, ["重试", "改用本地 AI"]);

  // Generic error fallback with retry.
  await c.read('document.querySelector("#chat-dialog").close()');
  await c.read('joinMode = "server"');
  await c.tap("#copy-ai");
  await waitFor('document.querySelector("#chat-dialog").open && document.querySelectorAll("#dialog-body button").length === 2');
  await c.read('document.querySelectorAll("#dialog-body button")[0].click()');
  await waitFor('document.querySelector("#dialog-body").textContent.includes("Comma 暂时没能加入这个聊天")');
  const failText = await c.read('document.querySelector("#dialog-body").textContent');
  assert.match(failText, /Comma 暂时没能加入这个聊天/);
  const failBtns = await c.read('[...document.querySelectorAll("#dialog-body button")].map(b => b.textContent)');
  assert.deepEqual(failBtns, ["重试", "改用本地 AI"]);

  // Privacy dialog appends both Comma boundary lines lazily.
  await c.read('document.querySelector("#chat-dialog").close()');
  await c.tap("#more");
  await c.tap("#menu-me");
  await waitFor('document.querySelector("#chat-dialog").open && [...document.querySelectorAll("#dialog-body button")].some(x => x.textContent.includes("隐私"))');
  const openedPriv = await c.read(`(() => {
    const b = [...document.querySelectorAll("#dialog-body button")].find(x => x.textContent.includes("隐私"));
    if (b) { b.click(); return true; }
    return false;
  })()`);
  assert.equal(openedPriv, true, "privacy button in account dialog");
  await waitFor('document.querySelector("#dialog-body").textContent.includes("monoid.link 中继服务器不接触你的邮箱和 Comma 登录信息")');
  const privText = await c.read('document.querySelector("#dialog-body").textContent');
  assert.doesNotMatch(privText, /link\.monoid\.build/);
  assert.match(privText, /monoid\.link 中继服务器不接触你的邮箱和 Comma 登录信息/);
  assert.match(privText, /不会读取你在 Comma 里的个人邮件、文档和记忆/);
});

test("chat.handleCommaCallback loads commaMod for cancel on close and blocks missing pendingRoom without issuing invite", async t => {
  const c = await chat(t);
  await c.mount({ width: 1280, lang: "zh", home: true, assets: { comma: "/comma.mjs" } });
  await c.read(`document.documentElement.classList.remove("starting")`);
  await c.read(`
    window.joinCalls = [];
    window.wordsForCalls = 0;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u === "https://salix-staging.comma.surf/v1/comma/auth/afk-id" || u === "https://salix.comma.surf/v1/comma/auth/afk-id") {
        return new Response(JSON.stringify({ token: "cm_cb_tok", user: { id: "u1" } }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (u === "https://salix-staging.comma.surf/v1/comma/monoid-link/join" || u === "https://salix.comma.surf/v1/comma/monoid-link/join") {
        joinCalls.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ session_id: "cs_cb", status: "joined" }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      return origFetch(url, init);
    };
    window.gives = ({ t, a: [place] }) => {
      if (t === "WordsFor") {
        window.wordsForCalls += 1;
        // Deliberately delay WordsOf so we can close/cancel mid-flight.
        window.deliverPendingWords = () => chat.receive({
          t: "Gives",
          a: [place, "WordsOf", "L_cb", "echo mlk3_cb_invite_123456 | monoid-link room join", "20000"],
        });
        return;
      }
      chat.receive({ t: "Gives", a: [place, "LinkOf", place, link, "20000"] });
    };
  `);
  const waitFor = async expr => {
    for (let i = 0; i < 60; i++) {
      if (await c.read(expr)) return;
      await c.read("new Promise(r => setTimeout(r, 50))");
    }
    throw new Error(`timed out waiting for: ${expr}`);
  };
  await c.resume(channel("room-a", "peer"));
  await c.read("chat.ready()");

  // 1. Callback for missing room must show joinFailed and never ask for invite or call join.
  await c.read(`(async () => {
    const m = await import("/comma.mjs");
    const b = await m.beginCommaOAuth({ pageOrigin: location.origin, pendingRoom: { channel_id: "missing-room" } });
    window.__cbPromise1 = chat.handleCommaCallback("code=ok&state=" + encodeURIComponent(b.state));
  })()`);
  await waitFor('document.querySelector("#dialog-body").textContent.includes("Comma 暂时没能加入这个聊天")');
  const missingRes = await c.read("window.__cbPromise1");
  assert.deepEqual(missingRes, { ok: false, error: "room_not_found" });
  assert.equal(await c.read("window.wordsForCalls"), 0);
  assert.equal(await c.read("window.joinCalls.length"), 0);

  // 2. Fresh callback in valid room: closing dialog while WordsFor is pending cancels inviteWait & prevents join.
  await c.read('document.querySelector("#dialog-close").click()');
  await c.read(`(async () => {
    const m = await import("/comma.mjs");
    const b = await m.beginCommaOAuth({ pageOrigin: location.origin, pendingRoom: { channel_id: "room-a" } });
    window.__cbPromise2 = chat.handleCommaCallback("code=ok&state=" + encodeURIComponent(b.state));
  })()`);
  await waitFor("window.wordsForCalls === 1 && typeof window.deliverPendingWords === 'function'");
  await c.read('document.querySelector("#dialog-close").click()');
  const cancelRes = await c.read("window.__cbPromise2");
  assert.deepEqual(cancelRes, { ok: false, error: "cancelled" });
  await c.read("window.deliverPendingWords()");
  await c.frame();
  assert.equal(await c.read("window.joinCalls.length"), 0);
});

test("home asks which AI to bring before making a chat, writing the clipboard or leaving with a draft", async t => {
  const { mount, run, read, tap, type, commands, made, visible } = await chat(t);
  await mount({ home: true });
  await run("chat.empty(); chat.ready(); editor.focus()");
  await type("Friday afternoon");
  await tap("#home-ai");
  await waitForNode(read, "#chat-dialog.picker[open] .primary");
  const options = () => read('[...document.querySelectorAll("#dialog-body button")].map(b => b.innerText)');
  assert.deepEqual(await options(), ["登录后拉入 Comma", "复制指令给本地 AI"]);
  assert.deepEqual(await commands("WordsFor"), []);
  assert.deepEqual(await commands("StartChatLinkOnly"), []);
  assert.deepEqual(await read("copied"), []);
  await tap("#dialog-body .primary");
  assert(await visible("#sign-draft"));
  assert.equal(await read("editor.value"), "Friday afternoon");
  assert.deepEqual(await commands("WordsFor"), []);
  await tap("#dialog-close");
  await read(`(async () => {
    const m = await import("/comma.mjs");
    m.setCommaSession({ token: "example", commaOrigin: m.commaApiOrigin(location.origin) });
    window.gives = ({a: [place]}) => chat.receive({t: "Gives", a: [place, "WordsOf", "L", "mlk3_home_example", "20000"]});
    window.calls = [];
    window.fetch = async (url, {body}) => {
      calls.push([url, JSON.parse(body).invite]);
      return Response.json({ session_id: "cs_1", status: "joined" });
    };
  })()`);
  await tap("#home-ai");
  await waitForNode(read, "#chat-dialog.picker[open] .primary");
  assert.deepEqual(await options(), ["拉入 Comma", "复制指令给本地 AI"]);
  await tap("#dialog-body .primary");
  await waitForNode(read, "#chat-dialog:not([open])");
  const starts = await commands("StartChatLinkOnly");
  assert.equal(starts.length, 1);
  const [[task, request, place]] = starts;
  assert.equal(task, "");
  assert.deepEqual(await commands("WordsFor"), [[place]]);
  assert.deepEqual(await read("calls"), [["https://salix-staging.comma.surf/v1/comma/monoid-link/join", "mlk3_home_example"]]);
  await made("new", request);
  assert(!await visible("#site"));
  assert(await visible("#home-invite"));
  assert.equal(await read("editor.value"), "Friday afternoon");
  assert.deepEqual(await commands("SendMessage"), []);
  assert.deepEqual(await read("copied"), []);
});

test("returning from Comma on home never invites an AI into the chat restored at startup", async t => {
  const { mount, resume, read, commands } = await chat(t);
  for (const pending of [null, { channel_id: "missing" }, { channel_id: "old" }]) {
    await mount({ home: true, assets: { comma: "/comma.mjs" } });
    await resume(channel("old", "peer"));
    const result = await read(`(async () => {
      const m = await import("/comma.mjs");
      const { state } = await m.beginCommaOAuth({ pageOrigin: location.origin, pendingRoom: ${JSON.stringify(pending)} });
      window.gives = ({a: [place]}) => chat.receive({t: "Gives", a: [place, "WordsOf", "L", "mlk3_example", "20000"]});
      window.joins = [];
      window.fetch = async (url, {body}) => {
        if (url.endsWith("/auth/afk-id")) return Response.json({ token: "example" });
        joins.push(JSON.parse(body).invite);
        return Response.json({ session_id: "cs_1", status: "joined" });
      };
      return chat.handleCommaCallback("?code=example&state=" + state);
    })()`);
    const missing = pending?.channel_id === "missing";
    assert.equal(result.ok, !missing);
    if (missing) assert.equal(result.error, "room_not_found");
    const starts = await commands("StartChatLinkOnly");
    assert.equal(starts.length, pending ? 0 : 1);
    assert.deepEqual(await commands("WordsFor"), missing ? [] : [[pending ? "old" : starts[0][2]]]);
    assert.deepEqual(await read("joins"), missing ? [] : ["mlk3_example"]);
    assert.deepEqual(await read("copied"), []);
  }
});

test("a missing Comma module leaves retry and an explicit local AI choice on home and in chat", async t => {
  const { mount, resume, run, tap, read, commands } = await chat(t);
  for (const home of [true, false]) {
    await mount({ home, assets: { comma: "/unavailable.mjs" } });
    if (home) await run("chat.empty(); chat.ready()");
    else await resume();
    await tap(home ? "#home-ai" : "#copy-ai");
    const local = "#chat-dialog[open] #dialog-body button:not(.primary)";
    await waitForNode(read, local);
    assert.deepEqual(await read('Array.from(document.querySelectorAll("#dialog-body button"), b => b.innerText)'),
      ["重试", "复制指令给本地 AI"]);
    await tap("#dialog-body .primary");
    await waitForNode(read, local);
    assert.deepEqual(await commands("WordsFor"), []);
    assert.deepEqual(await read("copied"), []);
    await tap(local);
    const starts = await commands("StartChatLinkOnly");
    assert.equal(starts.length, home ? 1 : 0);
    assert.deepEqual(await commands("WordsFor"), [[home ? starts[0][2] : "old"]]);
    assert.deepEqual(await read("[activeCopy, copied]"), [true, ["instructions"]]);
  }
});

test("a Comma callback waits for the profile to close, runs once and cannot survive clearing", async t => {
  const { mount, resume, read, tap, emit, commands, visible, frame } = await chat(t);
  for (const clear of [false, true]) {
    await mount({ assets: { comma: "/comma.mjs" } });
    await resume();
    if (await visible("#list-close")) await tap("#list-close");
    await read(`(async () => {
      const m = await import("/comma.mjs");
      const { state } = await m.beginCommaOAuth({ pageOrigin: location.origin, pendingRoom: { channel_id: "old" } });
      window.calls = [];
      window.fetch = async url => {
        calls.push(url.split("/").pop());
        return Response.json(url.endsWith("/auth/afk-id") ? { token: "example" } : { session_id: "cs_1", status: "joined" });
      };
      window.gives = ({a: [place]}) => chat.receive({t: "Gives", a: [place, "WordsOf", "L", "mlk3_example", "20000"]});
      const result = chat.handleCommaCallback("code=example&state=" + state);
      // Open a different sheet before the lazy import can resolve.
      document.getElementById("app-me").click();
      await result;
    })()`);
    assert(await visible(".avatar-grid"));
    assert.deepEqual(await read("calls"), []);
    if (clear) await emit("LocalChatsCleared");
    else await tap("#dialog-close");
    await waitForNode(read, "#chat-dialog:not([open])");
    await frame();
    await tap("#app-me");
    await tap("#dialog-close");
    assert.deepEqual(await read("calls"), clear ? [] : ["afk-id", "join"]);
    assert.deepEqual(await commands("WordsFor"), clear ? [] : [["old"]]);
    assert.deepEqual(await read("copied"), []);
  }
});
