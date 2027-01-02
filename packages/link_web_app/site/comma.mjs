// Standalone lazy-loaded Comma & AFK ID OAuth + bot control module.
// Loaded only on demand (never statically imported by early.mjs, boot.mjs, chat.mjs, or first.mjs)
// so initial page load budget increases by 0 bytes.
//
// Security invariants:
// - AFK ID OAuth for Comma omits `resource` so AFK ID returns a standard OIDC `id_token` with email claims.
// - All requests to Comma send `credentials: "omit"`, `redirect: "manual"`, and `referrerPolicy: "no-referrer"`.
// - Comma bearer tokens are never persisted to Web storage, never logged, and never sent to non-Comma origins.
// - OAuth `state` uses `cm_` prefix + 256-bit CSPRNG entropy, constant-time comparison, 15m TTL, and single-use deletion.

import { copyLocalLabel } from "./chat-words.mjs";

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
  if (status === 400) return bodyCode || "invalid_afk_id_request";
  if (status === 401) return bodyCode || "invalid_afk_id_token";
  if (status === 403) return bodyCode || "disabled";
  if (status === 503) return bodyCode || "afk_id_provider_unavailable";
  return bodyCode || "comma_auth_error";
}

function parseRetryAfterSeconds(data) {
  const val = data && typeof data === "object" ? data.retry_after_seconds : undefined;
  if (val === null || val === undefined || val === "") return 2;
  const raw = Number(val);
  if (!Number.isFinite(raw)) return 2;
  return Math.min(5, Math.max(1, Math.ceil(raw)));
}

function mapCommaBotError(status, bodyCode) {
  switch (bodyCode) {
    case "insufficient_credits":
    case "billing_refused":
    case "disabled":
    case "too_many_sessions":
    case "expired":
    case "invite_expired":
    case "revoked":
    case "invite_revoked":
    case "room_ended":
    case "invalid_invite":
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

  const pendingRoom = saved.pending_room ?? null;

  const oauthError = params.get("error");
  if (oauthError) {
    return { ok: false, status: 0, error: "oauth_error", detail: oauthError, pendingRoom };
  }

  const code = params.get("code") ?? "";
  if (!code) {
    return { ok: false, status: 0, error: "missing_code", pendingRoom };
  }

  if (pageOrigin && saved.page_origin && pageOrigin !== saved.page_origin) {
    return { ok: false, status: 0, error: "origin_mismatch", pendingRoom };
  }

  const targetOrigin =
    commaOrigin !== undefined && commaOrigin !== null && commaOrigin !== ""
      ? validateHttpsOrLoopbackOrigin(commaOrigin)
      : commaApiOrigin(pageOrigin || saved.page_origin);
  if (!targetOrigin) {
    return { ok: false, status: 0, error: "invalid_origin", pendingRoom };
  }

  if (typeof saved.verifier !== "string" || !saved.verifier || typeof saved.nonce !== "string" || !saved.nonce) {
    return { ok: false, status: 0, error: "invalid_state", pendingRoom };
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
    return { ok: false, status: 0, error: "network_error", pendingRoom };
  }

  if (isRedirectResponse(resp)) {
    return { ok: false, status: resp.status || 0, error: "redirect_blocked", pendingRoom };
  }

  const data = await readJsonSafe(resp);
  if (!resp.ok) {
    return {
      ok: false,
      status: resp.status,
      error: mapCommaAuthError(resp.status, extractBodyCode(data)),
      pendingRoom,
    };
  }

  const token = typeof data?.token === "string" ? data.token : "";
  if (!token) {
    return { ok: false, status: resp.status, error: "missing_token", pendingRoom };
  }

  return {
    ok: true,
    status: resp.status,
    token,
    user: data.user ?? null,
    workspaceBootstrap: data.workspace_bootstrap ?? null,
    pendingRoom,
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

async function commaAuthedFetch({ commaOrigin, token, method, path, body, fetchImpl, signal }) {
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
  if (signal) init.signal = signal;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let resp;
  try {
    resp = await fetchImpl(`${origin}${path}`, init);
  } catch (err) {
    if (signal?.aborted || err?.name === "AbortError") {
      return { ok: false, status: 0, error: "aborted", data: null };
    }
    return { ok: false, status: 0, error: "network_error", data: null };
  }
  if (isRedirectResponse(resp)) {
    return { ok: false, status: resp.status || 0, error: "redirect_blocked", data: null };
  }
  const data = await readJsonSafe(resp);
  if (!resp.ok) {
    const code = extractBodyCode(data);
    const out = {
      ok: false,
      status: resp.status,
      error: mapCommaBotError(resp.status, code),
      data: null,
    };
    if (resp.status === 503 && code === "workspace_provisioning") {
      out.retryAfterSeconds = parseRetryAfterSeconds(data);
    }
    return out;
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
  signal,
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
    signal,
  });
  if (!res.ok) {
    const out = { ok: false, httpStatus: res.status, error: res.error };
    if (res.retryAfterSeconds !== undefined) {
      out.retryAfterSeconds = res.retryAfterSeconds;
    }
    return out;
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
  signal,
} = {}) {
  const res = await commaAuthedFetch({
    commaOrigin,
    token,
    method: "GET",
    path: "/v1/comma/monoid-link/sessions",
    fetchImpl,
    signal,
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
  signal,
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
    signal,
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

// --- In-memory Comma session & lazy UI (loaded only on demand) ---

export const COMMA_HOME_URL = "https://comma.surf";

let activeSession = null;
let pagehideBound = false;
let sheetSeq = 0;
let activeJoinAbort = null;

function ensurePagehideCleanup() {
  if (pagehideBound || typeof globalThis.addEventListener !== "function") return;
  pagehideBound = true;
  globalThis.addEventListener("pagehide", () => {
    activeSession = null;
  });
}

export function setCommaSession(session) {
  if (!session || typeof session.token !== "string" || !validateToken(session.token)) {
    activeSession = null;
    return;
  }
  const origin = validateHttpsOrLoopbackOrigin(session.commaOrigin);
  if (!origin) {
    activeSession = null;
    return;
  }
  ensurePagehideCleanup();
  activeSession = {
    token: session.token,
    commaOrigin: origin,
    user: session.user ?? null,
    workspaceBootstrap: session.workspaceBootstrap ?? null,
  };
}

export function getCommaSession() {
  return activeSession;
}

export function hasCommaSession() {
  return Boolean(activeSession && validateToken(activeSession.token));
}

export function clearCommaSession() {
  activeSession = null;
}

export function extractMlk3Invite(text) {
  if (typeof text !== "string" || !text) return null;
  const match = /(?<![A-Za-z0-9_-])(mlk3_[A-Za-z0-9_-]{5,})(?![A-Za-z0-9_-])/.exec(text);
  if (!match) return null;
  return validateInvite(match[1]) ? match[1] : null;
}

function pickCommaLang(lang) {
  if (lang === "zh" || lang === "zh-TW" || lang === "en" || lang === "ja" || lang === "ko") {
    return lang;
  }
  return "en";
}

export function commaWords(lang) {
  const l = pickCommaLang(lang);
  const tr = (zh, zhTW, en, ja, ko) =>
    l === "zh" ? zh : l === "zh-TW" ? zhTW : l === "ja" ? ja : l === "ko" ? ko : en;
  return {
    title: tr("拉入我的 AI", "拉入我的 AI", "Add my AI", "自分の AI を追加", "내 AI 추가"),
    replaceTitle: tr("更换 AI", "更換 AI", "Change AI", "AI を変える", "AI 바꾸기"),
    replacingNote: tr("换入新 AI 后会断开当前 AI。", "換入新 AI 後會斷開目前 AI。", "Switching disconnects your current AI after the new one is ready. ",
      "新しい AI の準備ができたら、現在の AI を切断します。", "새 AI가 준비되면 현재 AI 연결을 끊어요. "),
    addComma: tr("拉入 Comma", "拉入 Comma", "Add Comma", "Comma を追加", "Comma 추가"),
    signInAddComma: tr("登录后拉入 Comma", "登入後拉入 Comma", "Sign in to add Comma", "ログインして Comma を追加", "로그인하고 Comma 추가"),
    free: tr("Comma 新账号自带免费额度。", "Comma 新帳號附有免費額度。", "New Comma accounts include free credits. ",
      "Comma の新規アカウントには無料枠があります。", "Comma 신규 계정에는 무료 크레딧이 제공돼요. "),
    local: tr("登录信息仅保存在本机，", "登入資訊只保存在本機，", "Sign-in details stay on this device. ",
      "ログイン情報はこの端末にのみ保存されます。", "로그인 정보는 이 기기에만 저장돼요. "),
    encrypted: tr("聊天内容端到端加密。", "聊天內容端對端加密。", "Chats are end-to-end encrypted.",
      "会話はエンドツーエンドで暗号化されます。", "대화는 종단 간 암호화돼요."),
    copyLocal: copyLocalLabel(tr),
    useLocal: tr("改用本地 AI", "改用本機 AI", "Use local AI", "ローカル AI を使う", "로컬 AI 사용"),
    openingLogin: tr("正在打开登录…", "正在開啟登入…", "Opening sign-in…", "ログイン画面を開いています…", "로그인 여는 중…"),
    joining: tr("正在拉入 Comma…", "正在拉入 Comma…", "Adding Comma…", "Comma を追加しています…", "Comma 추가 중…"),
    completing: tr("正在完成登录…", "正在完成登入…", "Completing sign-in…", "ログインを完了しています…", "로그인 완료 중…"),
    joined: tr("Comma 已加入这个聊天。", "Comma 已加入這個聊天。", "Comma joined this chat.", "Comma がこのチャットに参加しました。", "Comma가 이 대화에 참여했어요."),
    pendingAdmit: tr(
      "正在等待 Comma 加入这个聊天。",
      "正在等待 Comma 加入這個聊天。",
      "Waiting for Comma to join this chat.",
      "Comma がこのチャットに参加するのを待っています。",
      "Comma가 이 대화에 참여하기를 기다리는 중이에요.",
    ),
    cancelledCheck: tr(
      "已取消等待。若 Comma 随后加入，可在聊天成员中将其移出。",
      "已取消等待。若 Comma 隨後加入，可在聊天成員中將其移出。",
      "Cancelled. If Comma still joins, you can remove it from chat details.",
      "キャンセルしました。後で Comma が参加した場合は、チャット詳細から外せます。",
      "취소했어요. 잠시 후 Comma가 참여하면 대화 정보에서 내보낼 수 있어요.",
    ),
    creditsEmpty: tr(
      "Comma 额度不足。可前往 Comma 补充额度，或改用电脑上的本地 AI。",
      "Comma 額度不足。可前往 Comma 補充額度，或改用電腦上的本機 AI。",
      "Insufficient Comma credits. Top up on Comma, or use a local AI on your computer.",
      "Comma のクレジットが不足しています。Comma で追加するか、パソコン上のローカル AI を使ってください。",
      "Comma 크레딧이 부족해요. Comma에서 충전하거나 컴퓨터의 로컬 AI를 사용해 주세요.",
    ),
    billingRefused: tr(
      "Comma 计费校验未通过。请前往 Comma 检查账单或订阅状态，或改用本地 AI。",
      "Comma 計費驗證未通過。請前往 Comma 檢查帳單或訂閱狀態，或改用本機 AI。",
      "Comma couldn't verify billing. Check your billing status on Comma, or use a local AI.",
      "Comma のお支払いを確認できませんでした。Comma で請求状況を確認するか、ローカル AI を使ってください。",
      "Comma 결제 상태를 확인하지 못했어요. Comma에서 결제 상태를 확인하거나 로컬 AI를 사용해 주세요.",
    ),
    tooManySessions: tr(
      "当前 Comma 会话数已达上限。请先关闭其他聊天里的 Comma 后重试，或改用本地 AI。",
      "目前 Comma 工作階段數已達上限。請先關閉其他聊天裡的 Comma 後重試，或改用本機 AI。",
      "Too many active Comma sessions. Remove Comma from another chat and try again, or use a local AI.",
      "同時に参加できる Comma の上限に達しました。ほかのチャットから外して再試行するか、ローカル AI を使ってください。",
      "동시에 참여할 수 있는 Comma 대화 한도에 도달했어요. 다른 대화에서 Comma를 내보낸 뒤 다시 시도하거나 로컬 AI를 사용해 주세요.",
    ),
    inviteExpired: tr(
      "这个邀请链接已失效或聊天已结束。请重新打开聊天再试，或改用本地 AI。",
      "這個邀請連結已失效或聊天已結束。請重新開啟聊天再試，或改用本機 AI。",
      "This invitation is no longer valid or the chat has ended. Reopen the chat and try again, or use a local AI.",
      "この招待リンクは無効か、チャットが終了しています。チャットを開き直すか、ローカル AI を使ってください。",
      "이 초대 링크가 만료되었거나 대화가 종료되었어요. 대화를 다시 열거나 로컬 AI를 사용해 주세요.",
    ),
    topUp: tr("前往 Comma 补充额度", "前往 Comma 補充額度", "Top up on Comma", "Comma でクレジットを追加", "Comma에서 크레딧 충전"),
    billingLink: tr("前往 Comma 检查账单", "前往 Comma 檢查帳單", "Check billing on Comma", "Comma で請求を確認", "Comma에서 결제 확인"),
    joinFailed: tr(
      "Comma 暂时没能加入这个聊天，请重试或改用本地 AI。",
      "Comma 暫時沒能加入這個聊天，請重試或改用本機 AI。",
      "Comma couldn't join this chat right now. Try again, or use a local AI.",
      "Comma は今このチャットに参加できませんでした。もう一度試すか、ローカル AI を使ってください。",
      "Comma가 지금은 이 대화에 참여하지 못했어요. 다시 시도하거나 로컬 AI를 사용해 주세요.",
    ),
    retry: tr("重试", "重試", "Retry", "再試行", "다시 시도"),
  };
}

export function commaPrivacyLines(lang) {
  const l = pickCommaLang(lang);
  if (l === "zh") {
    return [
      "monoid.link 中继服务器不接触你的邮箱和 Comma 登录信息。",
      "拉入 Comma 只开放当前聊天和你手动允许的电脑操作，不会读取你在 Comma 里的个人邮件、文档和记忆。",
    ];
  }
  if (l === "zh-TW") {
    return [
      "monoid.link 中繼伺服器不接觸你的信箱和 Comma 登入資訊。",
      "拉入 Comma 只開放目前聊天和你手動允許的電腦操作，不會讀取你在 Comma 裡的個人郵件、文件和記憶。",
    ];
  }
  if (l === "ja") {
    return [
      "monoid.link の中継サーバーはメールアドレスや Comma のログイン情報に触れません。",
      "Comma を追加しても、このチャットと手動で許可した PC 操作だけが開き、Comma 内の個人メール・文書・記憶は読み取りません。",
    ];
  }
  if (l === "ko") {
    return [
      "monoid.link 중계 서버는 이메일이나 Comma 로그인 정보에 접근하지 않습니다.",
      "Comma를 추가해도 현재 대화와 직접 허용한 컴퓨터 작업만 열리며, Comma의 개인 이메일·문서·기억은 읽지 않습니다.",
    ];
  }
  return [
    "The monoid.link relay never sees your email or Comma sign-in.",
    "Adding Comma only opens this chat and computer actions you allow manually. It cannot read your personal emails, documents, or memory in Comma.",
  ];
}

function makeEl(tag, text, cls) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function makeBtn(text, onClick, cls) {
  const b = makeEl("button", text, cls);
  b.type = "button";
  b.onclick = onClick;
  return b;
}

function isCreditsError(code) {
  return code === "insufficient_credits";
}

function isExpiredError(code) {
  return code === "expired" || code === "invite_expired" || code === "revoked" ||
    code === "invite_revoked" || code === "room_ended" || code === "invalid_invite";
}

function renderPicker(view, hooks, w, onStartComma) {
  view.setTitle(hooks.replacing ? w.replaceTitle : w.title);
  const primaryLabel = hasCommaSession() ? w.addComma : w.signInAddComma;
  const primary = makeBtn(primaryLabel, onStartComma, "primary");
  const secondary = makeBtn(w.copyLocal, () => hooks.copyLocalAi());
  if (hooks.icons) {
    const [bot, copy] = hooks.icons();
    primary.prepend(bot);
    secondary.prepend(copy);
  }
  const note = makeEl("p", "", "hint");
  note.append(hooks.replacing ? w.replacingNote : "", hasCommaSession() ? "" : w.free, makeEl("span", w.local), w.encrypted);
  view.body.replaceChildren(primary, secondary, note);
}

function renderBusy(view, w, label, replacing = false) {
  view.setTitle(replacing ? w.replaceTitle : w.title);
  const note = makeEl("p", label, "hint");
  note.setAttribute("role", "status");
  view.body.replaceChildren(note);
}

function renderError(view, hooks, w, code, onRetry) {
  view.setTitle(hooks.replacing ? w.replaceTitle : w.title);
  const credits = isCreditsError(code);
  const billing = code === "billing_refused";
  const tooMany = code === "too_many_sessions";
  const expired = isExpiredError(code);
  const text = credits ? w.creditsEmpty
    : billing ? w.billingRefused
      : tooMany ? w.tooManySessions
        : expired ? w.inviteExpired
          : w.joinFailed;
  const msg = makeEl("p", text);
  const actions = makeEl("div", "", "choices");
  if (credits || billing) {
    const link = makeEl("a", credits ? w.topUp : w.billingLink, "primary");
    link.href = COMMA_HOME_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const localBtn = makeBtn(w.useLocal, () => hooks.copyLocalAi());
    actions.append(link, localBtn);
  } else {
    const retryBtn = makeBtn(w.retry, onRetry, "primary");
    const localBtn = makeBtn(w.useLocal, () => hooks.copyLocalAi());
    actions.append(retryBtn, localBtn);
  }
  view.body.replaceChildren(msg, actions);
}

function waitAbortable(ms, signal) {
  return new Promise(resolve => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

async function runJoinFlow(view, hooks, w, mySeq, { fetchImpl, commaOrigin, serverUrl, storage, cryptoObj, navigate, sleepFn, replaceLinkId = "" }) {
  const options = { fetchImpl, commaOrigin, serverUrl, storage, cryptoObj, navigate, sleepFn, replaceLinkId };
  const targetReplaceId = replaceLinkId || hooks.replaceLinkId || "";
  let targetRoomId = hooks.roomId?.() || "";
  const stale = () => mySeq !== sheetSeq;
  const aborted = () => stale() || (targetRoomId !== "" && (hooks.roomId?.() || "") !== targetRoomId);
  if (!hasCommaSession()) {
    if (hooks.allowLogin?.() === false) return { ok: false, error: "draft" };
    renderBusy(view, w, w.openingLogin, hooks.replacing);
    try {
      const origin = hooks.pageOrigin || globalThis.location?.origin;
      const roomId = hooks.roomId?.() || "";
      const pendingRoom = roomId ? { channel_id: roomId, ...(targetReplaceId ? { replace_link_id: targetReplaceId } : {}) } : null;
      const began = await beginCommaOAuth({
        pageOrigin: origin,
        inApp: false,
        storage,
        cryptoObj,
        pendingRoom,
      });
      if (stale()) return { ok: false, error: "cancelled" };
      const go = navigate || (url => globalThis.location.assign(url));
      go(began.url);
      return { ok: true, redirecting: true, url: began.url };
    } catch {
      if (!stale()) renderError(view, hooks, w, "oauth_error", () => runJoinFlow(view, hooks, w, mySeq, options));
      return { ok: false, error: "oauth_error" };
    }
  }

  renderBusy(view, w, w.joining, hooks.replacing);
  const inviteData = await hooks.requestInvite();
  if (aborted()) return { ok: false, error: "cancelled" };
  if (!targetRoomId) targetRoomId = hooks.roomId?.() || "";
  const invite = inviteData ? extractMlk3Invite(inviteData.text) : null;
  if (!invite) {
    renderError(view, hooks, w, "invalid_invite", () => runJoinFlow(view, hooks, w, mySeq, options));
    return { ok: false, error: "invalid_invite" };
  }

  const sess = getCommaSession();
  const targetOrigin = commaOrigin || sess.commaOrigin;
  const ac = new AbortController();
  activeJoinAbort?.abort();
  activeJoinAbort = ac;
  const sleep = sleepFn || (ms => waitAbortable(ms, ac.signal));
  let joined;
  let provisioningRetries = 0;
  let joinSent = false;
  try {
    for (;;) {
      joinSent = true;
      joined = await joinCommaBot({
        commaOrigin: targetOrigin,
        token: sess.token,
        invite,
        serverUrl: serverUrl || DEFAULT_SERVER_URL,
        botName: DEFAULT_BOT_NAME,
        fetchImpl,
        signal: ac.signal,
      });
      if (aborted()) {
        if (joined.ok && joined.session_id) {
          leaveCommaSession({ commaOrigin: targetOrigin, token: sess.token, sessionId: joined.session_id, fetchImpl }).catch(() => {});
        } else if (joinSent && joined.error === "aborted") {
          hooks.notice?.(w.cancelledCheck);
        }
        return { ok: false, error: "cancelled" };
      }
      if (
        !joined.ok &&
        joined.httpStatus === 503 &&
        joined.error === "workspace_provisioning" &&
        provisioningRetries < 4
      ) {
        provisioningRetries += 1;
        await sleep((joined.retryAfterSeconds ?? 2) * 1000);
        if (aborted()) return { ok: false, error: "cancelled" };
        continue;
      }
      break;
    }
  } finally {
    if (activeJoinAbort === ac) activeJoinAbort = null;
  }
  if (joined.ok) {
    if (targetReplaceId) hooks.onReplaced?.(targetReplaceId);
    else hooks.onReplaced?.();
    view.close();
    hooks.notice?.(joined.status === "pending_admit" ? w.pendingAdmit : w.joined);
    return joined;
  }
  if (joined.httpStatus === 401 || joined.error === "unauthorized") {
    clearCommaSession();
    renderPicker(view, hooks, w, () => runJoinFlow(view, hooks, w, mySeq, options));
    return joined;
  }
  renderError(view, hooks, w, joined.error, () => runJoinFlow(view, hooks, w, mySeq, options));
  return joined;
}

export function cancelCommaSheet() {
  sheetSeq++;
  if (activeJoinAbort) {
    activeJoinAbort.abort();
    activeJoinAbort = null;
  }
}

export function openCommaSheet(hooks, options = {}) {
  const w = commaWords(hooks.lang);
  const view = hooks.openPanel(hooks.replacing ? w.replaceTitle : w.title);
  const mySeq = ++sheetSeq;
  const start = () => runJoinFlow(view, hooks, w, mySeq, options);
  renderPicker(view, hooks, w, start);
  return { view, start };
}

export async function handleCommaCallback(queryString, hooks, options = {}) {
  const w = commaWords(hooks.lang);
  const view = hooks.openPanel(w.title);
  const mySeq = ++sheetSeq;
  renderBusy(view, w, w.completing);
  const pageOrigin = hooks.pageOrigin || globalThis.location?.origin;
  const res = await completeCommaOAuth({
    queryString,
    pageOrigin,
    commaOrigin: options.commaOrigin,
    storage: options.storage,
    fetchImpl: options.fetchImpl,
    nowMs: options.nowMs,
  });
  if (mySeq !== sheetSeq) return { ok: false, error: "cancelled" };
  const pendingRoom = typeof res.pendingRoom === "string"
    ? res.pendingRoom
    : typeof res.pendingRoom?.channel_id === "string"
      ? res.pendingRoom.channel_id
      : "";
  const replaceLinkId = typeof res.pendingRoom?.replace_link_id === "string"
    ? res.pendingRoom.replace_link_id
    : "";
  const flowExtra = replaceLinkId ? { replaceLinkId } : {};
  const makeRetry = (flowOptions) => {
    if (!pendingRoom) {
      return () => runJoinFlow(view, hooks, w, mySeq, { ...flowOptions, ...flowExtra });
    }
    const retryForRoom = () => {
      if (mySeq !== sheetSeq) return { ok: false, error: "cancelled" };
      if (hooks.selectRoom?.(pendingRoom) === true && hooks.roomId?.() === pendingRoom) {
        return runJoinFlow(view, hooks, w, mySeq, { ...flowOptions, ...flowExtra });
      }
      renderError(view, hooks, w, "room_not_found", retryForRoom);
      return { ok: false, error: "room_not_found" };
    };
    return retryForRoom;
  };
  if (!res.ok) {
    renderError(view, hooks, w, res.error, makeRetry(options));
    return res;
  }
  setCommaSession({
    token: res.token,
    commaOrigin: res.commaOrigin,
    user: res.user,
    workspaceBootstrap: res.workspaceBootstrap,
  });
  if (!pendingRoom && hooks.selectDraft?.() === false) {
    view.close();
    return { ok: false, error: "cancelled" };
  }
  if (pendingRoom) {
    const retryMissing = makeRetry({ ...options, commaOrigin: res.commaOrigin });
    if (hooks.selectRoom?.(pendingRoom) !== true || hooks.roomId?.() !== pendingRoom) {
      renderError(view, hooks, w, "room_not_found", retryMissing);
      return { ok: false, error: "room_not_found" };
    }
  }
  return runJoinFlow(view, hooks, w, mySeq, { ...options, commaOrigin: res.commaOrigin, ...flowExtra });
}
