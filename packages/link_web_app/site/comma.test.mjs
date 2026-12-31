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
  assert.deepEqual(oauthErr, { ok: false, status: 0, error: "oauth_error", detail: "access_denied" });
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
  assert.deepEqual(noCode, { ok: false, status: 0, error: "missing_code" });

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
  assert.deepEqual(badOrigin, { ok: false, status: 0, error: "invalid_origin" });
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
  assert.deepEqual(redir, { ok: false, status: 302, error: "redirect_blocked" });
});

test("completeCommaOAuth maps all auth error codes", async () => {
  const cases = [
    [400, { error: "invalid_afk_id_request" }, "invalid_afk_id_request"],
    [401, { error: "invalid_afk_id_token" }, "invalid_afk_id_token"],
    [403, { error: "email_not_verified" }, "email_not_verified"],
    [403, { error: "disabled" }, "disabled"],
    [503, { error: "afk_id_provider_unavailable" }, "afk_id_provider_unavailable"],
    [503, { error: "workspace_unavailable" }, "workspace_unavailable"],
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
    assert.deepEqual(res, { ok: false, status, error: expected });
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
  assert.deepEqual(netErr, { ok: false, status: 0, error: "network_error" });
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
  const redir = await listCommaSessions({
    commaOrigin: COMMA_API_PROD,
    token: "super_secret_token",
    fetchImpl: async () => new Response("", { status: 302, headers: { Location: "https://evil.example" } }),
  });
  assert.deepEqual(redir, { ok: false, httpStatus: 302, error: "redirect_blocked" });
});
