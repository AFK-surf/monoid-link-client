// Standalone lazy-loaded Comma & AFK ID OAuth + bot control module.
// Loaded only on demand (never statically imported by early.mjs, boot.mjs, chat.mjs, or first.mjs)
// so initial page load budget increases by 0 bytes.
//
// Security invariants:
// - AFK ID OAuth for Comma omits `resource` so AFK ID returns a standard OIDC `id_token` with email claims.
// - All requests to Comma send `credentials: "omit"`, `redirect: "manual"`, and `referrerPolicy: "no-referrer"`.
// - Comma bearer tokens are never persisted to Web storage, never logged, and never sent to non-Comma origins.
// - OAuth `state` uses `cm_` prefix + 256-bit CSPRNG entropy, constant-time comparison, 15m TTL, and single-use deletion.

export const COMMA_CLIENT_ID = "comma-monoid-link";
export const COMMA_STATE_PREFIX = "cm_";
export const COMMA_STATE_KEY = "monoid_link_comma_oauth";
export const COMMA_STATE_TTL_MS = 15 * 60 * 1000;
const CLOCK_SLIP_MS = 5 * 60 * 1000;

export const COMMA_API_PROD = "https://salix.comma.surf";
export const COMMA_API_STAGING = "https://salix-staging.comma.surf";
export const AFK_ISSUER_PROD = "https://auth.afk.surf";
export const AFK_ISSUER_STAGING = "https://auth-staging.afk.surf";
export const DEFAULT_SERVER_URL = "https://link.monoid.build";
export const DEFAULT_BOT_NAME = "Comma";

function isLoopbackWithPort(origin) {
  if (typeof origin !== "string") return false;
  let prefixLen = 0;
  if (origin.startsWith("http://127.0.0.1:")) prefixLen = 17;
  else if (origin.startsWith("http://localhost:")) prefixLen = 17;
  else return false;
  if (origin.length <= prefixLen) return false;
  for (let i = prefixLen; i < origin.length; i++) {
    const c = origin.charCodeAt(i);
    if (c < 48 || c > 57) return false;
  }
  const port = Number(origin.slice(prefixLen));
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function validateHttpsOrLoopbackOrigin(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || trimmed.includes("@") || trimmed.includes("?") || trimmed.includes("#")) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (parsed.pathname !== "/" && parsed.pathname !== "") return null;
  if (parsed.protocol === "https:") return parsed.origin;
  if (parsed.protocol === "http:" && (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")) {
    return parsed.origin;
  }
  return null;
}

export function commaApiOrigin(pageOrigin) {
  if (pageOrigin === "https://monoid.link") return COMMA_API_PROD;
  if (isLoopbackWithPort(pageOrigin)) return COMMA_API_STAGING;
  return null;
}

export function afkIssuerForOrigin(pageOrigin) {
  if (pageOrigin === "https://monoid.link") return AFK_ISSUER_PROD;
  if (isLoopbackWithPort(pageOrigin)) return AFK_ISSUER_STAGING;
  return null;
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function constantTimeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length === 0 || ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) {
    diff |= ab[i] ^ bb[i];
  }
  return diff === 0;
}

async function sha256Base64Url(text, cryptoObj) {
  const bytes = new TextEncoder().encode(text);
  const digest = await cryptoObj.subtle.digest("SHA-256", bytes);
  return bytesToBase64Url(new Uint8Array(digest));
}

function randomBase64Url(byteLen, cryptoObj) {
  const bytes = new Uint8Array(byteLen);
  cryptoObj.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function parseQuery(queryString) {
  const raw = typeof queryString === "string" ? queryString : "";
  return new URLSearchParams(raw.startsWith("?") ? raw.slice(1) : raw);
}

function readPendingRecord(storage) {
  if (!storage || typeof storage.getItem !== "function") return null;
  let raw;
  try {
    raw = storage.getItem(COMMA_STATE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.state !== "string" || !parsed.state.startsWith(COMMA_STATE_PREFIX)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function clearPendingRecord(storage) {
  if (!storage || typeof storage.removeItem !== "function") return;
  try {
    storage.removeItem(COMMA_STATE_KEY);
  } catch {
    // Ignore storage cleanup failures.
  }
}

function hasControlOrWhitespace(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 0x20 || c === 0x7f) return true;
  }
  return false;
}

function extractBodyCode(data) {
  if (!data || typeof data !== "object") return "";
  if (typeof data.error === "string" && data.error) return data.error;
  if (typeof data.code === "string" && data.code) return data.code;
  return "";
}

function mapCommaAuthError(status, bodyCode) {
  switch (bodyCode) {
    case "invalid_afk_id_request":
    case "invalid_afk_id_token":
    case "email_not_verified":
    case "disabled":
    case "afk_id_provider_unavailable":
    case "workspace_unavailable":
      return bodyCode;
    default:
      break;
  }
  if (status === 400) return "invalid_afk_id_request";
  if (status === 401) return "invalid_afk_id_token";
  if (status === 403) return "disabled";
  if (status === 503) return "afk_id_provider_unavailable";
  return bodyCode || "comma_auth_error";
}

function mapCommaBotError(status, bodyCode) {
  switch (bodyCode) {
    case "insufficient_credits":
    case "billing_refused":
    case "disabled":
    case "too_many_sessions":
      return bodyCode;
    default:
      break;
  }
  if (status === 400) return bodyCode || "invalid_request";
  if (status === 401) return bodyCode || "unauthorized";
  if (status === 402) return bodyCode || "insufficient_credits";
  if (status === 403) return bodyCode || "disabled";
  if (status === 429) return bodyCode || "too_many_sessions";
  if (status === 502 || status === 503) return bodyCode || "service_unavailable";
  return bodyCode || "comma_error";
}

async function readJsonSafe(resp) {
  try {
    return await resp.json();
  } catch {
    return null;
  }
}

function isRedirectResponse(resp) {
  return resp.type === "opaqueredirect" || (resp.status >= 300 && resp.status < 400);
}

export async function beginCommaOAuth({
  pageOrigin,
  inApp = false,
  storage = globalThis.sessionStorage,
  cryptoObj = globalThis.crypto,
  pendingRoom = null,
  nowMs = Date.now(),
} = {}) {
  const afkIssuer = afkIssuerForOrigin(pageOrigin);
  if (!afkIssuer) {
    const err = new Error("unsupported_origin");
    err.code = "unsupported_origin";
    throw err;
  }
  if (!storage || typeof storage.setItem !== "function") {
    const err = new Error("storage_unavailable");
    err.code = "storage_unavailable";
    throw err;
  }
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function" || !cryptoObj.subtle) {
    const err = new Error("crypto_unavailable");
    err.code = "crypto_unavailable";
    throw err;
  }

  const state = COMMA_STATE_PREFIX + randomBase64Url(32, cryptoObj);
  const verifier = randomBase64Url(32, cryptoObj);
  const nonce = randomBase64Url(32, cryptoObj);
  const challenge = await sha256Base64Url(verifier, cryptoObj);
  const redirectUri = pageOrigin + (inApp ? "/app/signed-in" : "/signed-in");

  storage.setItem(
    COMMA_STATE_KEY,
    JSON.stringify({
      state,
      verifier,
      nonce,
      redirect_uri: redirectUri,
      page_origin: pageOrigin,
      created_at_ms: nowMs,
      pending_room: pendingRoom ?? null,
    }),
  );

  // Do NOT pass `resource`: AFK ID must issue a standard OIDC id_token with email claims.
  const authUrl = new URL(afkIssuer + "/oauth2/authorize");
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", COMMA_CLIENT_ID);
  authUrl.searchParams.set("scope", "openid email");
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("nonce", nonce);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  return {
    url: authUrl.toString(),
    state,
    redirectUri,
    nonce,
    commaOrigin: commaApiOrigin(pageOrigin),
  };
}

export function isCommaCallback(queryString, storage = globalThis.sessionStorage) {
  const params = parseQuery(queryString);
  const state = params.get("state") ?? "";
  if (!state.startsWith(COMMA_STATE_PREFIX)) return false;
  const saved = readPendingRecord(storage);
  if (!saved) return false;
  return constantTimeEqual(saved.state, state);
}

export async function completeCommaOAuth({
  queryString,
  pageOrigin,
  commaOrigin,
  storage = globalThis.sessionStorage,
  fetchImpl = globalThis.fetch,
  nowMs = Date.now(),
} = {}) {
  const params = parseQuery(queryString);
  const state = params.get("state") ?? "";
  const saved = readPendingRecord(storage);
  if (!saved) {
    return { ok: false, status: 0, error: "missing_state" };
  }
  if (!state.startsWith(COMMA_STATE_PREFIX) || !constantTimeEqual(saved.state, state)) {
    const age = nowMs - saved.created_at_ms;
    if (!Number.isFinite(age) || age > COMMA_STATE_TTL_MS) {
      clearPendingRecord(storage);
    }
    return { ok: false, status: 0, error: "state_mismatch" };
  }

  // Single-use: remove immediately once state matches, before any validation or network call.
  clearPendingRecord(storage);

  const age = nowMs - saved.created_at_ms;
  if (!Number.isFinite(age) || age < -CLOCK_SLIP_MS || age > COMMA_STATE_TTL_MS) {
    return { ok: false, status: 0, error: "state_expired" };
  }

  const oauthError = params.get("error");
  if (oauthError) {
    return { ok: false, status: 0, error: "oauth_error", detail: oauthError };
  }

  const code = params.get("code") ?? "";
  if (!code) {
    return { ok: false, status: 0, error: "missing_code" };
  }

  if (pageOrigin && saved.page_origin && pageOrigin !== saved.page_origin) {
    return { ok: false, status: 0, error: "origin_mismatch" };
  }

  const targetOrigin =
    commaOrigin !== undefined && commaOrigin !== null && commaOrigin !== ""
      ? validateHttpsOrLoopbackOrigin(commaOrigin)
      : commaApiOrigin(pageOrigin || saved.page_origin);
  if (!targetOrigin) {
    return { ok: false, status: 0, error: "invalid_origin" };
  }

  if (typeof saved.verifier !== "string" || !saved.verifier || typeof saved.nonce !== "string" || !saved.nonce) {
    return { ok: false, status: 0, error: "invalid_state" };
  }

  let resp;
  try {
    resp = await fetchImpl(`${targetOrigin}/v1/comma/auth/afk-id`, {
      method: "POST",
      credentials: "omit",
      redirect: "manual",
      referrerPolicy: "no-referrer",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        code,
        code_verifier: saved.verifier,
        redirect_uri: saved.redirect_uri,
        client_id: COMMA_CLIENT_ID,
        nonce: saved.nonce,
      }),
    });
  } catch {
    return { ok: false, status: 0, error: "network_error" };
  }

  if (isRedirectResponse(resp)) {
    return { ok: false, status: resp.status || 0, error: "redirect_blocked" };
  }

  const data = await readJsonSafe(resp);
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      error: mapCommaAuthError(resp.status, extractBodyCode(data)),
    };
  }

  const token = typeof data?.token === "string" ? data.token : "";
  if (!token) {
    return { ok: false, status: resp.status, error: "missing_token" };
  }

  return {
    ok: true,
    status: resp.status,
    token,
    user: data.user ?? null,
    workspaceBootstrap: data.workspace_bootstrap ?? null,
    pendingRoom: saved.pending_room ?? null,
    commaOrigin: targetOrigin,
  };
}

function validateInvite(invite) {
  if (typeof invite !== "string") return false;
  if (!invite.startsWith("mlk3_") || invite.length <= 5) return false;
  return !hasControlOrWhitespace(invite);
}

function validateSessionId(sessionId) {
  if (typeof sessionId !== "string" || sessionId.length === 0) return false;
  if (sessionId === "." || sessionId === "..") return false;
  if (sessionId.includes("/") || sessionId.includes("\\") || sessionId.includes("?") || sessionId.includes("#")) {
    return false;
  }
  return !hasControlOrWhitespace(sessionId);
}

function validateToken(token) {
  return typeof token === "string" && token.length > 0 && !hasControlOrWhitespace(token);
}

async function commaAuthedFetch({ commaOrigin, token, method, path, body, fetchImpl }) {
  const origin = validateHttpsOrLoopbackOrigin(commaOrigin);
  if (!origin) {
    return { ok: false, status: 0, error: "invalid_origin", data: null };
  }
  if (!validateToken(token)) {
    return { ok: false, status: 0, error: "missing_token", data: null };
  }
  const headers = {
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
  };
  const init = {
    method,
    credentials: "omit",
    redirect: "manual",
    referrerPolicy: "no-referrer",
    headers,
  };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let resp;
  try {
    resp = await fetchImpl(`${origin}${path}`, init);
  } catch {
    return { ok: false, status: 0, error: "network_error", data: null };
  }
  if (isRedirectResponse(resp)) {
    return { ok: false, status: resp.status || 0, error: "redirect_blocked", data: null };
  }
  const data = await readJsonSafe(resp);
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      error: mapCommaBotError(resp.status, extractBodyCode(data)),
      data: null,
    };
  }
  return { ok: true, status: resp.status, error: null, data };
}

export async function joinCommaBot({
  commaOrigin,
  token,
  invite,
  serverUrl = DEFAULT_SERVER_URL,
  botName = DEFAULT_BOT_NAME,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!validateInvite(invite)) {
    return { ok: false, httpStatus: 0, error: "invalid_invite" };
  }
  const validServer = validateHttpsOrLoopbackOrigin(serverUrl);
  if (!validServer) {
    return { ok: false, httpStatus: 0, error: "invalid_server_url" };
  }
  const res = await commaAuthedFetch({
    commaOrigin,
    token,
    method: "POST",
    path: "/v1/comma/monoid-link/join",
    body: {
      invite,
      server_url: validServer,
      bot_name: typeof botName === "string" && botName.trim() ? botName.trim() : DEFAULT_BOT_NAME,
    },
    fetchImpl,
  });
  if (!res.ok) {
    return { ok: false, httpStatus: res.status, error: res.error };
  }
  return {
    ok: true,
    httpStatus: res.status,
    session_id: res.data?.session_id ?? "",
    workspace_id: res.data?.workspace_id ?? "",
    agent_name: res.data?.agent_name ?? "",
    room_number: res.data?.room_number ?? "",
    status: res.data?.status ?? "",
  };
}

export async function listCommaSessions({
  commaOrigin,
  token,
  fetchImpl = globalThis.fetch,
} = {}) {
  const res = await commaAuthedFetch({
    commaOrigin,
    token,
    method: "GET",
    path: "/v1/comma/monoid-link/sessions",
    fetchImpl,
  });
  if (!res.ok) {
    return { ok: false, httpStatus: res.status, error: res.error };
  }
  return {
    ok: true,
    httpStatus: res.status,
    sessions: Array.isArray(res.data?.sessions) ? res.data.sessions : [],
  };
}

export async function leaveCommaSession({
  commaOrigin,
  token,
  sessionId,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!validateSessionId(sessionId)) {
    return { ok: false, httpStatus: 0, error: "invalid_session_id" };
  }
  const res = await commaAuthedFetch({
    commaOrigin,
    token,
    method: "DELETE",
    path: `/v1/comma/monoid-link/sessions/${encodeURIComponent(sessionId)}`,
    fetchImpl,
  });
  if (!res.ok) {
    return { ok: false, httpStatus: res.status, error: res.error };
  }
  return {
    ok: true,
    httpStatus: res.status,
    left: Boolean(res.data?.left),
  };
}
