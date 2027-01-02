import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { test } from "node:test";
import {
  AFK_ISSUER_PROD,
  AFK_ISSUER_STAGING,
  COMMA_API_PROD,
  COMMA_API_STAGING,
  COMMA_CLIENT_ID,
  COMMA_STATE_KEY,
  COMMA_STATE_PREFIX,
  COMMA_STATE_TTL_MS,
  afkIssuerForOrigin,
  beginCommaOAuth,
  commaApiOrigin,
  completeCommaOAuth,
  isCommaCallback,
  joinCommaBot,
  leaveCommaSession,
  listCommaSessions,
} from "./comma.mjs";

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    dump: () => Object.fromEntries(map.entries()),
  };
}

function sha256B64Url(s) {
  return createHash("sha256").update(s, "utf8").digest("base64url");
}

function jsonResp(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("commaApiOrigin and afkIssuerForOrigin allow prod and loopback-with-port only", () => {
  assert.equal(commaApiOrigin("https://monoid.link"), COMMA_API_PROD);
  assert.equal(afkIssuerForOrigin("https://monoid.link"), AFK_ISSUER_PROD);
  assert.equal(commaApiOrigin("http://127.0.0.1:4173"), COMMA_API_STAGING);
  assert.equal(afkIssuerForOrigin("http://127.0.0.1:4173"), AFK_ISSUER_STAGING);
  assert.equal(commaApiOrigin("http://localhost:8788"), COMMA_API_STAGING);
  assert.equal(afkIssuerForOrigin("http://localhost:8788"), AFK_ISSUER_STAGING);

  for (const bad of [
    "http://monoid.link",
    "https://evil.example",
    "http://127.0.0.1",
    "http://127.0.0.1:",
    "http://127.0.0.1:99999",
    "http://127.0.0.1:80/path",
    "https://monoid.link/sub",
    "https://user@monoid.link",
    "",
  ]) {
    assert.equal(commaApiOrigin(bad), null, bad);
    assert.equal(afkIssuerForOrigin(bad), null, bad);
  }
});

test("beginCommaOAuth creates S256 PKCE, cm_ 256-bit state, nonce, and omits resource", async () => {
  const storage = makeMemoryStorage();
  const res = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    inApp: false,
    storage,
    cryptoObj: webcrypto,
    pendingRoom: { room_number: "a1234567" },
    nowMs: 1_000_000,
  });

  const authUrl = new URL(res.url);
  assert.equal(authUrl.origin, AFK_ISSUER_PROD);
  assert.equal(authUrl.pathname, "/oauth2/authorize");
  assert.equal(authUrl.searchParams.get("response_type"), "code");
  assert.equal(authUrl.searchParams.get("client_id"), COMMA_CLIENT_ID);
  assert.equal(authUrl.searchParams.get("scope"), "openid email");
  assert.equal(authUrl.searchParams.has("resource"), false);
  assert.equal(authUrl.searchParams.get("redirect_uri"), "https://monoid.link/signed-in");
  assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
  assert.ok(res.state.startsWith(COMMA_STATE_PREFIX));
  assert.ok(res.state.length >= COMMA_STATE_PREFIX.length + 43);
  assert.equal(authUrl.searchParams.get("state"), res.state);
  assert.equal(authUrl.searchParams.get("nonce"), res.nonce);

  const saved = JSON.parse(storage.getItem(COMMA_STATE_KEY));
  assert.equal(saved.state, res.state);
  assert.equal(saved.nonce, res.nonce);
  assert.equal(saved.created_at_ms, 1_000_000);
  assert.deepEqual(saved.pending_room, { room_number: "a1234567" });
  assert.equal(authUrl.searchParams.get("code_challenge"), sha256B64Url(saved.verifier));

  const appRes = await beginCommaOAuth({
    pageOrigin: "http://127.0.0.1:4173",
    inApp: true,
    storage,
    cryptoObj: webcrypto,
    nowMs: 2_000_000,
  });
  const appUrl = new URL(appRes.url);
  assert.equal(appUrl.origin, AFK_ISSUER_STAGING);
  assert.equal(appUrl.searchParams.get("redirect_uri"), "http://127.0.0.1:4173/app/signed-in");
  assert.equal(appUrl.searchParams.has("resource"), false);

  await assert.rejects(
    () => beginCommaOAuth({ pageOrigin: "https://evil.example", storage, cryptoObj: webcrypto }),
    (err) => err.code === "unsupported_origin",
  );
});

test("isCommaCallback checks cm_ prefix and constant-time state match", async () => {
  const storage = makeMemoryStorage();
  const { state } = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    storage,
    cryptoObj: webcrypto,
    nowMs: 1000,
  });

  assert.equal(isCommaCallback(`?code=abc&state=${encodeURIComponent(state)}`, storage), true);
  assert.equal(isCommaCallback(`code=abc&state=${encodeURIComponent(state)}`, storage), true);
  assert.equal(isCommaCallback(`?code=abc&state=${encodeURIComponent(state + "x")}`, storage), false);
  assert.equal(isCommaCallback("?code=abc&state=plain_state", storage), false);
  assert.equal(isCommaCallback(`?code=abc&state=cm_wrong`, storage), false);
  assert.equal(isCommaCallback(`?code=abc&state=${encodeURIComponent(state)}`, makeMemoryStorage()), false);
});

test("completeCommaOAuth exchanges code with credentials omit, clears state, and blocks replay", async () => {
  const storage = makeMemoryStorage();
  const start = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    storage,
    cryptoObj: webcrypto,
    pendingRoom: { invite: "mlk3_demo" },
    nowMs: 10_000,
  });
  const savedBefore = JSON.parse(storage.getItem(COMMA_STATE_KEY));

  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    return jsonResp(200, {
      token: "comma_tok_example",
      user: { id: "u_1", email: "lin@example.com" },
      workspace_bootstrap: { status: "ready", workspace: { id: "ws_1" } },
    });
  };

  const ok = await completeCommaOAuth({
    queryString: `?code=code_123&state=${encodeURIComponent(start.state)}`,
    pageOrigin: "https://monoid.link",
    storage,
    fetchImpl,
    nowMs: 10_000 + 5000,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.status, 200);
  assert.equal(ok.token, "comma_tok_example");
  assert.deepEqual(ok.user, { id: "u_1", email: "lin@example.com" });
  assert.deepEqual(ok.workspaceBootstrap, { status: "ready", workspace: { id: "ws_1" } });
  assert.deepEqual(ok.pendingRoom, { invite: "mlk3_demo" });
  assert.equal(ok.commaOrigin, COMMA_API_PROD);

  // State cleared and token never written to storage.
  assert.equal(storage.getItem(COMMA_STATE_KEY), null);
  assert.deepEqual(storage.dump(), {});

  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, `${COMMA_API_PROD}/v1/comma/auth/afk-id`);
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.credentials, "omit");
  assert.equal(seen[0].init.redirect, "manual");
  assert.equal(seen[0].init.referrerPolicy, "no-referrer");
  assert.equal(seen[0].init.headers["X-Comma-Session-Transport"], undefined);
  assert.deepEqual(JSON.parse(seen[0].init.body), {
    code: "code_123",
    code_verifier: savedBefore.verifier,
    redirect_uri: "https://monoid.link/signed-in",
    client_id: COMMA_CLIENT_ID,
    nonce: savedBefore.nonce,
  });

  // Replay fails cleanly.
  const replay = await completeCommaOAuth({
    queryString: `?code=code_123&state=${encodeURIComponent(start.state)}`,
    pageOrigin: "https://monoid.link",
    storage,
    fetchImpl,
    nowMs: 10_000 + 6000,
  });
  assert.deepEqual(replay, { ok: false, status: 0, error: "missing_state" });
  assert.equal(seen.length, 1);
});

test("completeCommaOAuth rejects forged state, expired TTL, oauth error, missing code, redirects, and bad origin", async () => {
  const storage = makeMemoryStorage();
  const start = await beginCommaOAuth({
    pageOrigin: "http://127.0.0.1:4173",
    storage,
    cryptoObj: webcrypto,
    nowMs: 1_000_000,
  });
  let fetchCalls = 0;
  const neverFetch = async () => { fetchCalls += 1; throw new Error("should not fetch"); };

  const forged = await completeCommaOAuth({
    queryString: "?code=abc&state=cm_forged",
    pageOrigin: "http://127.0.0.1:4173",
    storage,
    fetchImpl: neverFetch,
    nowMs: 1_000_100,
  });
  assert.deepEqual(forged, { ok: false, status: 0, error: "state_mismatch" });
  assert.ok(storage.getItem(COMMA_STATE_KEY), "forged state must not wipe valid pending state");

  const expired = await completeCommaOAuth({
    queryString: `?code=abc&state=${encodeURIComponent(start.state)}`,
    pageOrigin: "http://127.0.0.1:4173",
    storage,
    fetchImpl: neverFetch,
    nowMs: 1_000_000 + COMMA_STATE_TTL_MS + 1,
  });
  assert.deepEqual(expired, { ok: false, status: 0, error: "state_expired" });
  assert.equal(storage.getItem(COMMA_STATE_KEY), null);

  const oauthErrStart = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    storage,
    cryptoObj: webcrypto,
    nowMs: 2_000_000,
  });
  const oauthErr = await completeCommaOAuth({
    queryString: `?error=access_denied&state=${encodeURIComponent(oauthErrStart.state)}`,
    pageOrigin: "https://monoid.link",
    storage,
    fetchImpl: neverFetch,
    nowMs: 2_001_000,
  });
  assert.deepEqual(oauthErr, { ok: false, status: 0, error: "oauth_error", detail: "access_denied", pendingRoom: null });
  assert.equal(storage.getItem(COMMA_STATE_KEY), null);

  const noCodeStart = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    storage,
    cryptoObj: webcrypto,
    nowMs: 3_000_000,
  });
  const noCode = await completeCommaOAuth({
    queryString: `?state=${encodeURIComponent(noCodeStart.state)}`,
    pageOrigin: "https://monoid.link",
    storage,
    fetchImpl: neverFetch,
    nowMs: 3_001_000,
  });
  assert.deepEqual(noCode, { ok: false, status: 0, error: "missing_code", pendingRoom: null });

  const badOriginStart = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    storage,
    cryptoObj: webcrypto,
    nowMs: 4_000_000,
  });
  const badOrigin = await completeCommaOAuth({
    queryString: `?code=abc&state=${encodeURIComponent(badOriginStart.state)}`,
    pageOrigin: "https://monoid.link",
    commaOrigin: "http://evil.example",
    storage,
    fetchImpl: neverFetch,
    nowMs: 4_001_000,
  });
  assert.deepEqual(badOrigin, { ok: false, status: 0, error: "invalid_origin", pendingRoom: null });
  assert.equal(fetchCalls, 0);

  const redirStart = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    storage,
    cryptoObj: webcrypto,
    nowMs: 5_000_000,
  });
  const redir = await completeCommaOAuth({
    queryString: `?code=abc&state=${encodeURIComponent(redirStart.state)}`,
    pageOrigin: "https://monoid.link",
    storage,
    fetchImpl: async () => new Response("", { status: 302, headers: { Location: "https://evil.example" } }),
    nowMs: 5_001_000,
  });
  assert.deepEqual(redir, { ok: false, status: 302, error: "redirect_blocked", pendingRoom: null });
});

test("completeCommaOAuth maps all auth error codes", async () => {
  const cases = [
    [400, { error: "invalid_afk_id_request" }, "invalid_afk_id_request"],
    [401, { error: "invalid_afk_id_token" }, "invalid_afk_id_token"],
    [403, { error: "email_not_verified" }, "email_not_verified"],
    [403, { error: "disabled" }, "disabled"],
    [503, { error: "afk_id_provider_unavailable" }, "afk_id_provider_unavailable"],
    [503, { error: "workspace_unavailable" }, "workspace_unavailable"],
    [400, { error: "invalid_session_transport" }, "invalid_session_transport"],
    [401, { error: "token_expired" }, "token_expired"],
    [403, { error: "account_locked" }, "account_locked"],
    [503, { error: "maintenance" }, "maintenance"],
    [400, {}, "invalid_afk_id_request"],
    [401, {}, "invalid_afk_id_token"],
    [403, {}, "disabled"],
    [503, {}, "afk_id_provider_unavailable"],
  ];
  for (const [status, body, expected] of cases) {
    const storage = makeMemoryStorage();
    const start = await beginCommaOAuth({
      pageOrigin: "https://monoid.link",
      storage,
      cryptoObj: webcrypto,
      nowMs: 1000,
    });
    const res = await completeCommaOAuth({
      queryString: `?code=c&state=${encodeURIComponent(start.state)}`,
      pageOrigin: "https://monoid.link",
      storage,
      fetchImpl: async () => jsonResp(status, body),
      nowMs: 2000,
    });
    assert.deepEqual(res, { ok: false, status, error: expected, pendingRoom: null });
  }

  const storage = makeMemoryStorage();
  const start = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    storage,
    cryptoObj: webcrypto,
    nowMs: 1000,
  });
  const netErr = await completeCommaOAuth({
    queryString: `?code=c&state=${encodeURIComponent(start.state)}`,
    pageOrigin: "https://monoid.link",
    storage,
    fetchImpl: async () => { throw new TypeError("offline"); },
    nowMs: 2000,
  });
  assert.deepEqual(netErr, { ok: false, status: 0, error: "network_error", pendingRoom: null });

  const badJsonStart = await beginCommaOAuth({
    pageOrigin: "https://monoid.link",
    storage,
    cryptoObj: webcrypto,
    pendingRoom: { channel_id: "ch-a" },
    nowMs: 1000,
  });
  const badJson = await completeCommaOAuth({
    queryString: `?code=c&state=${encodeURIComponent(badJsonStart.state)}`,
    pageOrigin: "https://monoid.link",
    storage,
    fetchImpl: async () => new Response("not-json", { status: 200, headers: { "Content-Type": "application/json" } }),
    nowMs: 2000,
  });
  assert.deepEqual(badJson, {
    ok: false,
    status: 200,
    error: "missing_token",
    pendingRoom: { channel_id: "ch-a" },
  });
  assert.equal(storage.getItem(COMMA_STATE_KEY), null);
});

test("joinCommaBot, listCommaSessions, and leaveCommaSession enforce Bearer, credentials omit, and validation", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url.endsWith("/join")) {
      return jsonResp(200, {
        session_id: "sess_1",
        workspace_id: "ws_1",
        agent_name: "Comma",
        room_number: "a1234567",
        status: "joined",
      });
    }
    if (url.endsWith("/sessions")) {
      return jsonResp(200, { sessions: [{ session_id: "sess_1", status: "joined" }] });
    }
    return jsonResp(200, { left: true });
  };

  const joined = await joinCommaBot({
    commaOrigin: COMMA_API_PROD,
    token: "tok_secret_123",
    invite: "mlk3_exampleinvite",
    serverUrl: "https://link.monoid.build",
    botName: "Comma",
    fetchImpl,
  });
  assert.deepEqual(joined, {
    ok: true,
    httpStatus: 200,
    session_id: "sess_1",
    workspace_id: "ws_1",
    agent_name: "Comma",
    room_number: "a1234567",
    status: "joined",
  });
  assert.equal(seen[0].url, `${COMMA_API_PROD}/v1/comma/monoid-link/join`);
  assert.equal(seen[0].init.method, "POST");
  assert.equal(seen[0].init.credentials, "omit");
  assert.equal(seen[0].init.redirect, "manual");
  assert.equal(seen[0].init.headers.Authorization, "Bearer tok_secret_123");
  assert.deepEqual(JSON.parse(seen[0].init.body), {
    invite: "mlk3_exampleinvite",
    server_url: "https://link.monoid.build",
    bot_name: "Comma",
  });

  const list = await listCommaSessions({
    commaOrigin: COMMA_API_PROD,
    token: "tok_secret_123",
    fetchImpl,
  });
  assert.deepEqual(list, {
    ok: true,
    httpStatus: 200,
    sessions: [{ session_id: "sess_1", status: "joined" }],
  });
  assert.equal(seen[1].init.credentials, "omit");

  const left = await leaveCommaSession({
    commaOrigin: COMMA_API_PROD,
    token: "tok_secret_123",
    sessionId: "sess_1",
    fetchImpl,
  });
  assert.deepEqual(left, { ok: true, httpStatus: 200, left: true });
  assert.equal(seen[2].url, `${COMMA_API_PROD}/v1/comma/monoid-link/sessions/sess_1`);
  assert.equal(seen[2].init.method, "DELETE");
  assert.equal(seen[2].init.credentials, "omit");

  // Input validation rejects bad inputs without calling fetch.
  const before = seen.length;
  assert.deepEqual(
    await joinCommaBot({ commaOrigin: COMMA_API_PROD, token: "t", invite: "mlk2_bad", fetchImpl }),
    { ok: false, httpStatus: 0, error: "invalid_invite" },
  );
  assert.deepEqual(
    await joinCommaBot({ commaOrigin: "http://evil.example", token: "t", invite: "mlk3_ok", fetchImpl }),
    { ok: false, httpStatus: 0, error: "invalid_origin" },
  );
  assert.deepEqual(
    await joinCommaBot({ commaOrigin: COMMA_API_PROD, token: "t", invite: "mlk3_ok", serverUrl: "http://bad.example", fetchImpl }),
    { ok: false, httpStatus: 0, error: "invalid_server_url" },
  );
  assert.deepEqual(
    await leaveCommaSession({ commaOrigin: COMMA_API_PROD, token: "t", sessionId: "../other", fetchImpl }),
    { ok: false, httpStatus: 0, error: "invalid_session_id" },
  );
  assert.equal(seen.length, before);
});

test("bot APIs map 400/401/402/403/429/502/503 and redirect errors without leaking token", async () => {
  const cases = [
    [400, { code: "bad_invite" }, "bad_invite"],
    [401, { error: "unauthorized" }, "unauthorized"],
    [402, { error: "insufficient_credits" }, "insufficient_credits"],
    [402, { error: "billing_refused" }, "billing_refused"],
    [403, { error: "disabled" }, "disabled"],
    [429, { error: "too_many_sessions" }, "too_many_sessions"],
    [502, {}, "service_unavailable"],
    [503, {}, "service_unavailable"],
  ];
  for (const [status, body, expected] of cases) {
    const res = await joinCommaBot({
      commaOrigin: COMMA_API_PROD,
      token: "super_secret_token",
      invite: "mlk3_demo",
      fetchImpl: async () => jsonResp(status, body),
    });
    assert.deepEqual(res, { ok: false, httpStatus: status, error: expected });
    assert.ok(!JSON.stringify(res).includes("super_secret_token"));
  }
  const provCases = [
    [{ error: "workspace_provisioning", retry_after_seconds: 3 }, 3],
    [{ error: "workspace_provisioning" }, 2],
    [{ error: "workspace_provisioning", retry_after_seconds: 0 }, 1],
    [{ error: "workspace_provisioning", retry_after_seconds: 99 }, 5],
    [{ error: "workspace_provisioning", retry_after_seconds: 1.2 }, 2],
  ];
  for (const [body, expectedSecs] of provCases) {
    const res = await joinCommaBot({
      commaOrigin: COMMA_API_PROD,
      token: "super_secret_token",
      invite: "mlk3_demo",
      fetchImpl: async () => jsonResp(503, body),
    });
    assert.deepEqual(res, {
      ok: false,
      httpStatus: 503,
      error: "workspace_provisioning",
      retryAfterSeconds: expectedSecs,
    });
  }
  const redir = await listCommaSessions({
    commaOrigin: COMMA_API_PROD,
    token: "super_secret_token",
    fetchImpl: async () => new Response("", { status: 302, headers: { Location: "https://evil.example" } }),
  });
  assert.deepEqual(redir, { ok: false, httpStatus: 302, error: "redirect_blocked" });
});

test("commaWords, commaPrivacyLines, extractMlk3Invite, and in-memory session lifecycle", async () => {
  const mod = await import("./comma.mjs");
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    const w = mod.commaWords(lang);
    assert.ok(w.title && w.addComma && w.signInAddComma && w.copyLocal && w.useLocal && w.topUp && w.retry && w.pendingAdmit);
    assert.notEqual(w.pendingAdmit, w.joined);
    assert.ok(w.creditsEmpty.includes("Comma") && w.joinFailed.includes("Comma"));
    const p = mod.commaPrivacyLines(lang);
    assert.equal(p.length, 2);
    assert.ok(!p[0].includes("link.monoid.build") && p[0].includes("monoid.link") && p[0].includes("Comma"));
    assert.ok(p[1].includes("Comma"));
  }
  assert.equal(mod.extractMlk3Invite("echo mlk3_abcdef123456 | monoid-link room join"), "mlk3_abcdef123456");
  const trailingDash53 = "mlk3_" + "a".repeat(47) + "-";
  assert.equal(trailingDash53.length, 53);
  assert.equal(mod.extractMlk3Invite(`echo ${trailingDash53} | monoid-link room join`), trailingDash53);
  assert.equal(mod.extractMlk3Invite(`${trailingDash53}\nnext`), trailingDash53);
  assert.equal(mod.extractMlk3Invite(`${trailingDash53}.`), trailingDash53);
  assert.equal(mod.extractMlk3Invite(trailingDash53), trailingDash53);
  assert.equal(mod.extractMlk3Invite(`x${trailingDash53}`), null);
  assert.equal(mod.extractMlk3Invite("mlk2_wrong"), null);
  assert.equal(mod.extractMlk3Invite(""), null);

  mod.clearCommaSession();
  assert.equal(mod.hasCommaSession(), false);
  mod.setCommaSession({ token: "cm_mem_tok", commaOrigin: COMMA_API_PROD });
  assert.equal(mod.hasCommaSession(), true);
  assert.equal(mod.getCommaSession().token, "cm_mem_tok");
  mod.setCommaSession({ token: "cm_mem_tok", commaOrigin: "http://evil.example" });
  assert.equal(mod.hasCommaSession(), false);
  mod.clearCommaSession();
});

test("openCommaSheet and handleCommaCallback cover picker, OAuth resume, 401 re-login, credits-empty, and retry", async () => {
  const mod = await import("./comma.mjs");
  const prevDoc = globalThis.document;
  const makeNode = (tag) => {
    const el = {
      tagName: tag.toUpperCase(),
      textContent: "",
      className: "",
      href: "",
      target: "",
      rel: "",
      attrs: {},
      children: [],
      onclick: null,
      setAttribute(k, v) { this.attrs[k] = v; },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
    };
    return el;
  };
  globalThis.document = { createElement: makeNode };
  try {
    mod.clearCommaSession();
    const storage = makeMemoryStorage();
    let title = "";
    let closed = false;
    let notice = "";
    let selectedRoom = "";
    let currentRoom = "ch-1";
    let selectOk = true;
    let localCopies = 0;
    let invites = 0;
    let navigated = "";
    const body = makeNode("div");
    const hooks = {
      lang: "zh",
      pageOrigin: "https://monoid.link",
      roomId: () => currentRoom,
      selectRoom: (id) => {
        if (!selectOk) return false;
        selectedRoom = id;
        currentRoom = id;
        return true;
      },
      openPanel: (t) => {
        title = t;
        closed = false;
        return { body, setTitle: (nt) => { title = nt; }, close: () => { closed = true; } };
      },
      requestInvite: async () => { invites += 1; return { text: `echo mlk3_inv_${invites} | monoid-link room join` }; },
      copyLocalAi: () => { localCopies += 1; },
      notice: (m) => { notice = m; },
    };

    // Signed-out picker shows OAuth button & local AI button
    const signedOut = mod.openCommaSheet(hooks, {
      storage,
      cryptoObj: webcrypto,
      navigate: (u) => { navigated = u; },
    });
    assert.equal(title, "拉入我的 AI");
    assert.equal(body.children[0].textContent, "登录后拉入 Comma");
    assert.equal(body.children[1].textContent, "复制指令给本地 AI");
    body.children[1].onclick();
    assert.equal(localCopies, 1);

    // Trigger OAuth redirect
    await signedOut.start();
    const authUrl = new URL(navigated);
    assert.equal(authUrl.searchParams.has("resource"), false);
    const state = authUrl.searchParams.get("state");

    // Callback resumes and auto-joins without second click
    const cbRes = await mod.handleCommaCallback(
      `?code=ok_code&state=${encodeURIComponent(state)}`,
      hooks,
      {
        storage,
        fetchImpl: async (url) => {
          if (url.endsWith("/v1/comma/auth/afk-id")) {
            return jsonResp(200, { token: "cm_live_tok", user: { id: "u1" } });
          }
          if (url.endsWith("/v1/comma/monoid-link/join")) {
            return jsonResp(200, { session_id: "s1", status: "joined" });
          }
          return jsonResp(404, {});
        },
      },
    );
    assert.equal(cbRes.ok, true);
    assert.equal(selectedRoom, "ch-1");
    assert.equal(closed, true);
    assert.equal(notice, "Comma 已加入这个聊天。");
    assert.equal(mod.hasCommaSession(), true);

    // Signed-in picker encountering insufficient_credits shows fallback + comma.surf link
    const creditSheet = mod.openCommaSheet(hooks, {
      fetchImpl: async () => jsonResp(402, { error: "insufficient_credits" }),
    });
    assert.equal(body.children[0].textContent, "拉入 Comma");
    const creditRes = await creditSheet.start();
    assert.equal(creditRes.error, "insufficient_credits");
    assert.equal(body.children[0].textContent, "Comma 额度不足。可前往 Comma 补充额度，或改用电脑上的本地 AI。");
    assert.equal(body.children[1].children[0].href, mod.COMMA_HOME_URL);
    assert.equal(body.children[1].children[0].className, "primary");
    assert.equal(body.children[1].children[1].textContent, "改用本地 AI");

    // billing_refused shows billingRefused with billing link (not generic joinFailed)
    const billingSheet = mod.openCommaSheet(hooks, {
      fetchImpl: async () => jsonResp(402, { error: "billing_refused" }),
    });
    const billingRes = await billingSheet.start();
    assert.equal(billingRes.error, "billing_refused");
    assert.equal(body.children[0].textContent, "Comma 计费校验未通过。请前往 Comma 检查账单或订阅状态，或改用本地 AI。");
    assert.equal(body.children[1].children[0].textContent, "前往 Comma 检查账单");
    assert.equal(body.children[1].children[0].href, mod.COMMA_HOME_URL);
    assert.equal(body.children[1].children[1].textContent, "改用本地 AI");

    // too_many_sessions shows cap message with Retry
    const tooManySheet = mod.openCommaSheet(hooks, {
      fetchImpl: async () => jsonResp(429, { error: "too_many_sessions" }),
    });
    const tooManyRes = await tooManySheet.start();
    assert.equal(tooManyRes.error, "too_many_sessions");
    assert.equal(body.children[0].textContent, "当前 Comma 会话数已达上限。请先关闭其他聊天里的 Comma 后重试，或改用本地 AI。");
    assert.equal(body.children[1].children[0].textContent, "重试");
    assert.equal(body.children[1].children[1].textContent, "改用本地 AI");

    // expired / invite_expired / revoked / room_ended show inviteExpired copy
    for (const code of ["expired", "invite_expired", "revoked", "room_ended"]) {
      const expSheet = mod.openCommaSheet(hooks, {
        fetchImpl: async () => jsonResp(410, { error: code }),
      });
      const expRes = await expSheet.start();
      assert.equal(expRes.error, code);
      assert.equal(body.children[0].textContent, "这个邀请链接已失效或聊天已结束。请重新打开聊天再试，或改用本地 AI。");
    }

    // cancelCommaSheet() aborts in-flight join fetch and emits cancelledCheck on AbortError
    let abortedSignal = false;
    notice = "";
    const abortSheet = mod.openCommaSheet(hooks, {
      fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          abortedSignal = true;
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      }),
    });
    const abortPromise = abortSheet.start();
    await new Promise(r => setImmediate(r));
    mod.cancelCommaSheet();
    const abortRes = await abortPromise;
    assert.equal(abortedSignal, true);
    assert.deepEqual(abortRes, { ok: false, error: "cancelled" });
    assert.match(notice, /已取消/);

    // If server returned 200 with session_id after cancel, best-effort DELETE cleans it up
    const deleted = [];
    const lateSheet = mod.openCommaSheet(hooks, {
      fetchImpl: async (url, init) => {
        if (init.method === "DELETE") {
          deleted.push(url);
          return jsonResp(200, { ok: true });
        }
        mod.cancelCommaSheet();
        return jsonResp(200, { session_id: "s_late_1", status: "joined" });
      },
    });
    const lateRes = await lateSheet.start();
    await new Promise(r => setImmediate(r));
    assert.deepEqual(lateRes, { ok: false, error: "cancelled" });
    assert.equal(deleted.length, 1);
    assert.match(deleted[0], /\/v1\/comma\/monoid-link\/sessions\/s_late_1$/);

    // replacing mode: error does NOT call onReplaced; success calls onReplaced(replaceLinkId)
    let replacedIds = [];
    const replaceHooks = {
      ...hooks,
      replacing: true,
      replaceLinkId: "old_lnk_1",
      onReplaced: (id) => replacedIds.push(id),
    };
    const repFail = mod.openCommaSheet(replaceHooks, {
      fetchImpl: async () => jsonResp(500, { error: "server_error" }),
    });
    const repFailRes = await repFail.start();
    assert.equal(repFailRes.ok, false);
    assert.deepEqual(replacedIds, []);
    const repOk = mod.openCommaSheet(replaceHooks, {
      fetchImpl: async () => jsonResp(200, { session_id: "s_rep", status: "joined" }),
    });
    const repOkRes = await repOk.start();
    assert.equal(repOkRes.ok, true);
    assert.deepEqual(replacedIds, ["old_lnk_1"]);

    // status === "pending_admit" shows waiting copy instead of joined copy
    notice = "";
    const pendingSheet = mod.openCommaSheet(hooks, {
      fetchImpl: async () => jsonResp(200, { session_id: "s_p", status: "pending_admit" }),
    });
    const pendingRes = await pendingSheet.start();
    assert.equal(pendingRes.ok, true);
    assert.equal(pendingRes.status, "pending_admit");
    assert.equal(notice, "正在等待 Comma 加入这个聊天。");

    // 503 workspace_provisioning retries with same unconsumed invite (up to 4 retries)
    invites = 0;
    const sleeps = [];
    const seenInvites = [];
    let provAttempt = 0;
    const provSheet = mod.openCommaSheet(hooks, {
      sleepFn: async (ms) => { sleeps.push(ms); },
      fetchImpl: async (_url, init) => {
        provAttempt += 1;
        seenInvites.push(JSON.parse(init.body).invite);
        if (provAttempt === 1) return jsonResp(503, { error: "workspace_provisioning", retry_after_seconds: 3 });
        if (provAttempt === 2) return jsonResp(503, { error: "workspace_provisioning" });
        return jsonResp(200, { session_id: "s_ok", status: "joined" });
      },
    });
    const provRes = await provSheet.start();
    assert.equal(provRes.ok, true);
    assert.equal(invites, 1, "provisioning retry must reuse same invite");
    assert.deepEqual(seenInvites, ["mlk3_inv_1", "mlk3_inv_1", "mlk3_inv_1"]);
    assert.deepEqual(sleeps, [3000, 2000]);

    // 503 workspace_provisioning stops after 4 retries (5 total attempts)
    invites = 0;
    const exhaustSleeps = [];
    let exhaustAttempts = 0;
    const exhaustSheet = mod.openCommaSheet(hooks, {
      sleepFn: async (ms) => { exhaustSleeps.push(ms); },
      fetchImpl: async () => {
        exhaustAttempts += 1;
        return jsonResp(503, { error: "workspace_provisioning", retry_after_seconds: 99 });
      },
    });
    const exhaustRes = await exhaustSheet.start();
    assert.equal(exhaustRes.error, "workspace_provisioning");
    assert.equal(invites, 1);
    assert.equal(exhaustAttempts, 5);
    assert.deepEqual(exhaustSleeps, [5000, 5000, 5000, 5000]);

    // Cancel during provisioning backoff aborts immediately without second join
    let cancelAttempts = 0;
    const cancelSheet = mod.openCommaSheet(hooks, {
      sleepFn: async () => { mod.cancelCommaSheet(); },
      fetchImpl: async () => {
        cancelAttempts += 1;
        return jsonResp(503, { error: "workspace_provisioning", retry_after_seconds: 2 });
      },
    });
    const cancelRes = await cancelSheet.start();
    assert.deepEqual(cancelRes, { ok: false, error: "cancelled" });
    assert.equal(cancelAttempts, 1);

    // Switching room during provisioning backoff aborts immediately without second join
    let switchAttempts = 0;
    currentRoom = "ch-1";
    const switchSheet = mod.openCommaSheet(hooks, {
      sleepFn: async () => { currentRoom = "ch-2"; },
      fetchImpl: async () => {
        switchAttempts += 1;
        return jsonResp(503, { error: "workspace_provisioning", retry_after_seconds: 2 });
      },
    });
    const switchRes = await switchSheet.start();
    assert.deepEqual(switchRes, { ok: false, error: "cancelled" });
    assert.equal(switchAttempts, 1);

    // Draft room (roomId starts "") that gains an id ("ch_new") during requestInvite() succeeds
    currentRoom = "";
    closed = false;
    notice = "";
    let draftJoinAttempts = 0;
    const draftHooks = {
      ...hooks,
      requestInvite: async () => {
        currentRoom = "ch_new";
        return { text: "echo mlk3_draft_new_12345 | monoid-link room join" };
      },
    };
    const draftSheet = mod.openCommaSheet(draftHooks, {
      fetchImpl: async () => {
        draftJoinAttempts += 1;
        return jsonResp(200, { session_id: "s_draft", status: "joined" });
      },
    });
    const draftRes = await draftSheet.start();
    assert.equal(draftRes.ok, true);
    assert.equal(draftJoinAttempts, 1);
    assert.equal(closed, true);
    assert.equal(notice, "Comma 已加入这个聊天。");

    // Draft room latched to "ch_new" still cancels if room switches to "ch_other" during 503 retry wait
    currentRoom = "";
    let draftRetryAttempts = 0;
    const draftRetrySheet = mod.openCommaSheet(draftHooks, {
      sleepFn: async () => { currentRoom = "ch_other"; },
      fetchImpl: async () => {
        draftRetryAttempts += 1;
        return jsonResp(503, { error: "workspace_provisioning", retry_after_seconds: 2 });
      },
    });
    const draftRetryRes = await draftRetrySheet.start();
    assert.deepEqual(draftRetryRes, { ok: false, error: "cancelled" });
    assert.equal(draftRetryAttempts, 1);
    currentRoom = "ch-1";

    // Callback with missing pendingRoom shows joinFailed and NEVER calls requestInvite()
    const missingStart = await beginCommaOAuth({
      pageOrigin: "https://monoid.link",
      storage,
      cryptoObj: webcrypto,
      pendingRoom: { channel_id: "ch-gone" },
      nowMs: Date.now(),
    });
    selectOk = false;
    invites = 0;
    let joinHitMissing = 0;
    const missingRes = await mod.handleCommaCallback(
      `?code=ok_code&state=${encodeURIComponent(missingStart.state)}`,
      hooks,
      {
        storage,
        fetchImpl: async (url) => {
          if (url.endsWith("/v1/comma/auth/afk-id")) return jsonResp(200, { token: "cm_live_tok_2" });
          joinHitMissing += 1;
          return jsonResp(200, { session_id: "bad", status: "joined" });
        },
      },
    );
    assert.deepEqual(missingRes, { ok: false, error: "room_not_found" });
    assert.equal(invites, 0, "missing pendingRoom must never call requestInvite");
    assert.equal(joinHitMissing, 0, "missing pendingRoom must never call join");
    assert.equal(body.children[0].textContent, "Comma 暂时没能加入这个聊天，请重试或改用本地 AI。");
    await body.children[1].children[0].onclick();
    assert.equal(invites, 0, "retrying missing pendingRoom must still never call requestInvite");
    selectOk = true;

    // Callback exchange failure (503 / network_error) from Room A while on Room B:
    // Retry must switch back to Room A before starting a fresh OAuth flow (never Room B).
    mod.clearCommaSession();
    for (const [label, failFetch, expectedError] of [
      ["503", async () => jsonResp(503, { error: "afk_id_provider_unavailable" }), "afk_id_provider_unavailable"],
      ["network_error", async () => { throw new TypeError("offline"); }, "network_error"],
    ]) {
      const startA = await beginCommaOAuth({
        pageOrigin: "https://monoid.link",
        storage,
        cryptoObj: webcrypto,
        pendingRoom: { channel_id: "ch-a" },
        nowMs: Date.now(),
      });
      currentRoom = "ch-b";
      selectedRoom = "";
      navigated = "";
      invites = 0;
      const failRes = await mod.handleCommaCallback(
        `?code=ok_code&state=${encodeURIComponent(startA.state)}`,
        hooks,
        {
          storage,
          cryptoObj: webcrypto,
          navigate: (u) => { navigated = u; },
          fetchImpl: failFetch,
        },
      );
      assert.equal(failRes.ok, false, label);
      assert.equal(failRes.error, expectedError, label);
      assert.deepEqual(failRes.pendingRoom, { channel_id: "ch-a" }, label);
      assert.equal(storage.getItem(COMMA_STATE_KEY), null, `${label} must clear consumed state`);
      assert.equal(body.children[0].textContent, "Comma 暂时没能加入这个聊天，请重试或改用本地 AI。");
      const retryRes = await body.children[1].children[0].onclick();
      assert.equal(retryRes.ok, true, label);
      assert.equal(retryRes.redirecting, true, label);
      assert.equal(selectedRoom, "ch-a", `${label} retry must select ch-a`);
      assert.equal(currentRoom, "ch-a", `${label} retry must switch to ch-a before OAuth`);
      const freshSaved = JSON.parse(storage.getItem(COMMA_STATE_KEY));
      assert.deepEqual(freshSaved.pending_room, { channel_id: "ch-a" }, `${label} retry must bind new OAuth to ch-a`);
      assert.notEqual(freshSaved.state, startA.state, `${label} retry must mint fresh state`);
      assert.ok(navigated.startsWith(`${AFK_ISSUER_PROD}/oauth2/authorize?`), label);
      assert.equal(invites, 0, `${label} retry must not call requestInvite while signed out`);
      storage.removeItem(COMMA_STATE_KEY);
    }

    // Callback exchange failure (503) when Room A no longer exists while on Room B:
    // Retry must fail with room_not_found and never start OAuth or invite in Room B.
    const goneExchangeStart = await beginCommaOAuth({
      pageOrigin: "https://monoid.link",
      storage,
      cryptoObj: webcrypto,
      pendingRoom: { channel_id: "ch-a-gone" },
      nowMs: Date.now(),
    });
    currentRoom = "ch-b";
    selectedRoom = "";
    selectOk = false;
    navigated = "";
    invites = 0;
    let joinHitGoneExchange = 0;
    const goneExchangeRes = await mod.handleCommaCallback(
      `?code=ok_code&state=${encodeURIComponent(goneExchangeStart.state)}`,
      hooks,
      {
        storage,
        cryptoObj: webcrypto,
        navigate: (u) => { navigated = u; },
        fetchImpl: async (url) => {
          if (url.endsWith("/v1/comma/auth/afk-id")) {
            return jsonResp(503, { error: "afk_id_provider_unavailable" });
          }
          joinHitGoneExchange += 1;
          return jsonResp(200, { session_id: "bad", status: "joined" });
        },
      },
    );
    assert.equal(goneExchangeRes.ok, false);
    assert.equal(goneExchangeRes.error, "afk_id_provider_unavailable");
    assert.deepEqual(goneExchangeRes.pendingRoom, { channel_id: "ch-a-gone" });
    assert.equal(storage.getItem(COMMA_STATE_KEY), null);
    assert.equal(body.children[0].textContent, "Comma 暂时没能加入这个聊天，请重试或改用本地 AI。");
    const goneRetryRes = await body.children[1].children[0].onclick();
    assert.deepEqual(goneRetryRes, { ok: false, error: "room_not_found" });
    assert.equal(currentRoom, "ch-b");
    assert.equal(navigated, "", "retry for deleted Room A must not call beginCommaOAuth");
    assert.equal(storage.getItem(COMMA_STATE_KEY), null, "retry for deleted Room A must not write OAuth state");
    assert.equal(invites, 0, "retry for deleted Room A must not call requestInvite");
    assert.equal(joinHitGoneExchange, 0, "retry for deleted Room A must not call join");
    selectOk = true;
    currentRoom = "ch-1";

    // Signed-in picker encountering 401 clears session and reverts to sign-in picker
    mod.setCommaSession({ token: "cm_live_tok_3", commaOrigin: COMMA_API_PROD });
    const unauthSheet = mod.openCommaSheet(hooks, {
      fetchImpl: async () => jsonResp(401, { error: "unauthorized" }),
    });
    await unauthSheet.start();
    assert.equal(mod.hasCommaSession(), false);
    assert.equal(body.children[0].textContent, "登录后拉入 Comma");
  } finally {
    globalThis.document = prevDoc;
    mod.clearCommaSession();
  }
});
