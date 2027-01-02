// Lazy-loaded monoid.link Meeting Phase 1 module (WebRTC audio/video, screen share, call stage).
// Zero static imports from early.mjs / boot.mjs / chat.mjs / first.mjs.

const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;
const CALL_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

const WORDS = {
  zh: {
    startCall: "发起通话",
    joinCall: "加入通话",
    callTitle: "发起通话",
    callDisclosure: "音视频经会议服务器中转、不自动录像；文字聊天仍端到端加密。",
    beginCall: "开始通话",
    peopleInCall: n => `${n} 人在会`,
    weakNet: "弱网",
    migrating: "正在切换节点",
    reconnecting: "正在重新连接通话…",
    connectionLost: "通话连接已断开",
    retry: "重试",
    audioBlocked: "点击开启通话声音",
    mic: "麦克风",
    cam: "摄像头",
    share: "共享屏幕",
    sharing: "共享中",
    collapse: "收起",
    expand: "展开",
    hangup: "挂断",
    leaveOnly: "仅自己离开",
    endForAll: "全员结束通话",
    endAll: "结束通话",
    guestExpired: "通话链接已失效，请回原应用重新点击「加入通话」",
    callFailed: "暂时无法建立通话",
    endFailed: "结束通话失败，请稍后重试",
    inCall: "正在通话",
    connecting: "正在连接…",
    me: "我",
    member: "成员",
    close: "关闭",
    joinOngoingTitle: "当前房间已有通话",
    joinOngoingDesc: "你点击时房间尚未开始通话，现在已有进行中的通话，是否加入？",
    commaDisclosure: "房间内有 Comma 助手，通话期间可能会按其主人的额度自动收听并生成纪要。",
    guestNetworkFailed: "网络连接失败，请检查网络后重试",
    inCallInRoom: name => `在「${name}」通话中`,
    returnToCall: "返回通话",
  },
  "zh-Hant": {
    startCall: "發起通話",
    joinCall: "加入通話",
    callTitle: "發起通話",
    callDisclosure: "音視訊經會議伺服器中轉、不自動錄影；文字聊天仍端對端加密。",
    beginCall: "開始通話",
    peopleInCall: n => `${n} 人在會`,
    weakNet: "弱網",
    migrating: "正在切換節點",
    reconnecting: "正在重新連線通話…",
    connectionLost: "通話連線已中斷",
    retry: "重試",
    audioBlocked: "點擊開啟通話聲音",
    mic: "麥克風",
    cam: "攝影機",
    share: "共享螢幕",
    sharing: "共享中",
    collapse: "收起",
    expand: "展開",
    hangup: "掛斷",
    leaveOnly: "僅自己離開",
    endForAll: "全員結束通話",
    endAll: "結束通話",
    guestExpired: "通話連結已失效，請回原應用重新點擊「加入通話」",
    callFailed: "暫時無法建立通話",
    endFailed: "結束通話失敗，請稍後重試",
    inCall: "正在通話",
    connecting: "正在連線…",
    me: "我",
    member: "成員",
    close: "關閉",
    joinOngoingTitle: "目前房間已有通話",
    joinOngoingDesc: "你點擊時房間尚未開始通話，現在已有進行中的通話，是否加入？",
    commaDisclosure: "房間內有 Comma 助手，通話期間可能會按其主人的額度自動收聽並產生紀要。",
    guestNetworkFailed: "網路連線失敗，請檢查網路後重試",
    inCallInRoom: name => `在「${name}」通話中`,
    returnToCall: "返回通話",
  },
  en: {
    startCall: "Start call",
    joinCall: "Join call",
    callTitle: "Start call",
    callDisclosure: "Audio and video relay through the meeting server without automatic recording. Chat text stays end-to-end encrypted.",
    beginCall: "Start call",
    peopleInCall: n => `${n} in call`,
    weakNet: "Poor network",
    migrating: "Switching relay",
    reconnecting: "Reconnecting call…",
    connectionLost: "Call connection lost",
    retry: "Retry",
    audioBlocked: "Tap to enable call audio",
    mic: "Mic",
    cam: "Camera",
    share: "Share",
    sharing: "Sharing",
    collapse: "Collapse",
    expand: "Expand",
    hangup: "Leave",
    leaveOnly: "Leave only",
    endForAll: "End for everyone",
    endAll: "End call",
    guestExpired: "This call link expired. Re-open Join call in the app.",
    callFailed: "Unable to connect call",
    endFailed: "Failed to end call. Please retry.",
    inCall: "In call",
    connecting: "Connecting…",
    me: "Me",
    member: "Member",
    close: "Close",
    joinOngoingTitle: "Call already in progress",
    joinOngoingDesc: "A call started in this room after you clicked. Join it now?",
    commaDisclosure: "Comma assistant is in this room and may automatically listen and generate notes using its owner's quota during calls.",
    guestNetworkFailed: "Network connection failed. Check your connection and try again.",
    inCallInRoom: name => `Call in ${name}`,
    returnToCall: "Return to call",
  },
  ja: {
    startCall: "通話を開始",
    joinCall: "通話に参加",
    callTitle: "通話を開始",
    callDisclosure: "音声・映像は会議サーバー経由で中継され、自動録画されません。テキストチャットは E2E 暗号化されます。",
    beginCall: "開始する",
    peopleInCall: n => `${n} 人参加中`,
    weakNet: "回線不安定",
    migrating: "ノード切替中",
    reconnecting: "通話に再接続しています…",
    connectionLost: "通話接続が切断されました",
    retry: "再試行",
    audioBlocked: "タップして通話音声を有効化",
    mic: "マイク",
    cam: "カメラ",
    share: "画面共有",
    sharing: "共有中",
    collapse: "折りたたむ",
    expand: "展開",
    hangup: "退出",
    leaveOnly: "自分だけ退出",
    endForAll: "全員の通話を終了",
    endAll: "通話を終了",
    guestExpired: "通話リンクの有効期限が切れました。アプリから再度開いてください。",
    callFailed: "通話に接続できません",
    endFailed: "通話を終了できませんでした",
    inCall: "通話中",
    connecting: "接続中…",
    me: "自分",
    member: "メンバー",
    close: "閉じる",
    joinOngoingTitle: "このルームで通話が進行中です",
    joinOngoingDesc: "クリック後に通話が開始されました。参加しますか？",
    commaDisclosure: "このルームには Comma アシスタントがおり、通話中に所有者の枠で自動的に聴取して議事録を作成する場合があります。",
    guestNetworkFailed: "ネットワーク接続に失敗しました。接続を確認して再試行してください。",
    inCallInRoom: name => `「${name}」で通話中`,
    returnToCall: "通話に戻る",
  },
  ko: {
    startCall: "통화 시작",
    joinCall: "통화 참여",
    callTitle: "통화 시작",
    callDisclosure: "오디오·비디오는 회의 서버를 통해 중계되며 자동 녹화되지 않습니다. 텍스트 채팅은 종단간 암호화됩니다.",
    beginCall: "통화 시작",
    peopleInCall: n => `${n}명 참여 중`,
    weakNet: "네트워크 약함",
    migrating: "노드 전환 중",
    reconnecting: "통화에 다시 연결하는 중…",
    connectionLost: "통화 연결이 끊겼습니다",
    retry: "다시 시도",
    audioBlocked: "탭하여 통화 오디오 켜기",
    mic: "마이크",
    cam: "카메라",
    share: "화면 공유",
    sharing: "공유 중",
    collapse: "접기",
    expand: "펼치기",
    hangup: "나가기",
    leaveOnly: "나만 나가기",
    endForAll: "모두를 위해 종료",
    endAll: "통화 종료",
    guestExpired: "통화 링크가 만료되었습니다. 앱에서 다시 열어 주세요.",
    callFailed: "통화를 연결할 수 없습니다",
    endFailed: "통화를 종료하지 못했습니다",
    inCall: "통화 중",
    connecting: "연결 중…",
    me: "나",
    member: "멤버",
    close: "닫기",
    joinOngoingTitle: "이 방에서 이미 통화가 진행 중입니다",
    joinOngoingDesc: "클릭한 뒤 통화가 시작되었습니다. 참여하시겠습니까?",
    commaDisclosure: "이 방에는 Comma 어시스턴트가 있으며, 통화 중 소유자의 할당량으로 자동 청취 및 요약을 생성할 수 있습니다.",
    guestNetworkFailed: "네트워크 연결에 실패했습니다. 연결을 확인한 후 다시 시도해 주세요.",
    inCallInRoom: name => `"${name}" 통화 중`,
    returnToCall: "통화로 돌아가기",
  },
};

export function wordsFor(lang) {
  if (lang === "zh-TW" || lang === "zh-HK" || lang === "zh-Hant") return WORDS["zh-Hant"];
  return WORDS[lang] || WORDS.zh;
}

const ICONS = {
  video: "M15 10l4.55-2.28A1 1 0 0 1 21 8.62v6.76a1 1 0 0 1-1.45.9L15 14v-4ZM5 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z",
  mic: "M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8",
  micOff: "M1 1l22 22M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23M12 19v4M8 23h8",
  camOff: "M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5.66 0H14a2 2 0 0 1 2 2v3.34l1 1L23 7v10M1 1l22 22",
  share: "M13 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3M8 21h8M12 17v4M17 8l5-5m0 0h-5m5 0v5",
  chevronDown: "M6 9l6 6 6-6",
  chevronUp: "M18 15l-6-6-6 6",
  phoneOff: "M12 7.2c-4.1 0-7.5 1.3-9.5 3.6-.6.7-.7 1.7-.1 2.5l1.3 1.9c.5.8 1.5 1 2.3.5l2.3-1.2c.6-.3 1-.9 1-1.6v-1.2c.9-.2 1.8-.3 2.7-.3s1.8.1 2.7.3v1.2c0 .7.4 1.3 1 1.6l2.3 1.2c.8.5 1.8.3 2.3-.5l1.3-1.9c.6-.8.5-1.8-.1-2.5-2-2.3-5.4-3.6-9.5-3.6Z",
  stopCircle: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM9 9h6v6H9Z",
  wave: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4",
};

const FILLED_ICONS = new Set(["phoneOff"]);

function svgIcon(name, extraClass = "") {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("data-ml-icon", name);
  const cls = [FILLED_ICONS.has(name) ? "ml-icon-fill" : "", extraClass].filter(Boolean).join(" ");
  if (cls) svg.setAttribute("class", cls);
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", ICONS[name] || ICONS.video);
  svg.append(p);
  return svg;
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

export function formatDuration(totalSec) {
  const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = n => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function parseCallHash(hash) {
  const raw = String(hash || "").replace(/^#/, "");
  if (!raw) return null;
  if (raw.startsWith("call=")) {
    const token = raw.slice(5);
    if (!token || token.length > 512 || /[\s#?&]/.test(token)) return null;
    return { kind: "token", value: token };
  }
  if (raw.startsWith("call-room=")) {
    const roomId = raw.slice(10);
    if (!roomId || roomId.length > 128 || /[\s/#?&\\]/.test(roomId) || roomId.includes("..")) return null;
    return { kind: "room", value: roomId };
  }
  return null;
}

export function buildMeetingLifecycleBody({ kind, callId, durationSec = 0, text = "", aiTranscribing = false }) {
  if (!["started", "ended"].includes(kind)) throw new Error("invalid kind");
  if (!CALL_ID_RE.test(String(callId || ""))) throw new Error("invalid call_id");
  const dur = Math.max(0, Math.floor(Number(durationSec) || 0));
  const fallback = text || (
    kind === "started" ? "发起了通话" :
    dur >= 60 ? `通话已结束，历时 ${Math.floor(dur / 60)} 分钟` : dur > 0 ? `通话已结束，历时 ${dur} 秒` : "通话已结束"
  );
  if (fallback.includes("·") || CONTROL_CHARS_RE.test(fallback)) throw new Error("invalid fallback text");
  const meeting = { kind, call_id: callId, ai_transcribing: !!aiTranscribing };
  if (dur > 0 || kind !== "started") meeting.duration_sec = dur;
  return JSON.stringify({ text: fallback, meeting });
}

export function parseMeetingEventBody(bodyJson) {
  if (typeof bodyJson !== "string" || !bodyJson || bodyJson.length > 8192) return null;
  if (!bodyJson.includes('"meeting"')) return null;
  let obj;
  try { obj = JSON.parse(bodyJson); } catch { return null; }
  // Reject only when "computer" is a parsed top-level JSON key, never substring match.
  if (!obj || typeof obj !== "object" || Object.prototype.hasOwnProperty.call(obj, "computer")) return null;
  const m = obj.meeting;
  if (!m || typeof m !== "object" || !CALL_ID_RE.test(String(m.call_id || ""))) return null;
  if (m.kind === "transcript") {
    if (obj.text !== "") return null;
    if (typeof m.words !== "string" || !m.words.trim() || CONTROL_CHARS_RE.test(m.words)) return null;
    return {
      kind: "transcript",
      call_id: m.call_id,
      seq: Number(m.seq) || 0,
      start_ms: Number(m.start_ms) || 0,
      end_ms: Number(m.end_ms) || 0,
      speaker: typeof m.speaker === "string" ? m.speaker : "",
      words: m.words,
    };
  }
  if (["started", "ended", "minutes_request"].includes(m.kind)) {
    if (typeof obj.text !== "string" || !obj.text.trim() || obj.text.includes("·")) return null;
    return {
      kind: m.kind,
      call_id: m.call_id,
      duration_sec: Math.max(0, Number(m.duration_sec) || 0),
      text: obj.text,
    };
  }
  return null;
}

function normalizePopBase(pop) {
  const raw = typeof pop === "string" ? pop : pop?.public_signaling_url || pop?.url || "";
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol === "wss:") u.protocol = "https:";
    else if (u.protocol === "ws:") u.protocol = "http:";
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    return u.origin;
  } catch {
    return "";
  }
}

export function toSignalingWsUrl(pop, ticket) {
  const base = normalizePopBase(pop);
  if (!base || !ticket) return "";
  const u = new URL(base);
  u.protocol = u.protocol === "http:" ? "ws:" : "wss:";
  u.pathname = "/ws/meeting";
  u.searchParams.set("ticket", ticket);
  return u.toString();
}

const POP_RTT_CACHE_TTL_MS = 5 * 60 * 1000;
const FAST_POP_RTT_MS = 120;
const popRttCache = new Map();

export function clearPopRttCache() {
  popRttCache.clear();
}

function invalidatePopOrigin(origin) {
  if (!origin) return;
  for (const [key, entry] of popRttCache) {
    if (entry.origin === origin) popRttCache.delete(key);
  }
}

export async function pickBestPop(candidatePops, fetchImpl = globalThis.fetch, timeoutMs = 4500, graceMs = 80) {
  const list = (Array.isArray(candidatePops) ? candidatePops : []).filter(p => normalizePopBase(p));
  if (!list.length) return null;
  if (typeof fetchImpl !== "function") return { pop: list[0], rttMs: 0 };
  const cacheKey = list.map(p => normalizePopBase(p)).sort().join("|");
  const cached = popRttCache.get(cacheKey);
  if (cached && cached.fetchImpl === fetchImpl && Date.now() < cached.expiresAt) {
    const hit = list.find(p => normalizePopBase(p) === cached.origin);
    if (hit) return { pop: hit, rttMs: cached.rttMs, cached: true };
  }
  return new Promise(resolve => {
    const results = [];
    const controllers = [];
    const timers = [];
    let pending = list.length;
    let settled = false;
    let graceTimer = null;

    function finish() {
      if (settled) return;
      settled = true;
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
      for (const t of timers) { if (t) clearTimeout(t); }
      for (const ac of controllers) { try { ac?.abort(); } catch {} }
      if (!results.length) {
        resolve({ pop: list[0], rttMs: Infinity });
        return;
      }
      results.sort((a, b) => a.rttMs - b.rttMs);
      const best = results[0];
      const bestOrigin = normalizePopBase(best.pop);
      if (bestOrigin) {
        popRttCache.set(cacheKey, {
          origin: bestOrigin,
          rttMs: best.rttMs,
          expiresAt: Date.now() + POP_RTT_CACHE_TTL_MS,
          fetchImpl,
        });
      }
      resolve(best);
    }

    list.forEach((pop, idx) => {
      const base = normalizePopBase(pop);
      const ac = typeof AbortController === "function" ? new AbortController() : null;
      controllers[idx] = ac;
      const timer = ac ? setTimeout(() => { try { ac.abort(); } catch {} }, timeoutMs) : null;
      timers[idx] = timer;
      const t0 = performance.now();
      Promise.resolve()
        .then(() => fetchImpl(`${base}/healthz`, {
          method: "GET",
          credentials: "omit",
          cache: "no-store",
          signal: ac?.signal,
        }))
        .then(res => {
          if (settled || !res?.ok) return;
          const rttMs = Math.max(0, performance.now() - t0);
          results.push({ pop, rttMs });
          if (rttMs <= FAST_POP_RTT_MS) {
            if (timers[idx]) { clearTimeout(timers[idx]); timers[idx] = null; }
            controllers[idx] = null;
            finish();
            return;
          }
          if (!graceTimer && pending > 1) {
            graceTimer = setTimeout(finish, graceMs);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (timers[idx]) { clearTimeout(timers[idx]); timers[idx] = null; }
          controllers[idx] = null;
          pending -= 1;
          if (pending <= 0) finish();
        });
    });
  });
}

export async function redeemMeetingHandoff(token, fetchImpl = globalThis.fetch) {
  const res = await fetchImpl("/api/v1/meeting/handoff/redeem", {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ handoff_token: token }),
  });
  if (!res.ok) {
    const err = new Error("handoff_redeem_failed");
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function stableAvatarIdx(key) {
  let n = 0;
  for (const c of String(key || "guest")) n = (31 * n + c.codePointAt(0)) >>> 0;
  return n % 12;
}

function normalizeParticipant(p) {
  if (!p || typeof p !== "object") return null;
  const pid = String(p.pid || p.participant_id || "");
  if (!pid) return null;
  const name = String(p.display_name || p.name || pid);
  const userId = String(p.user_id || p.root_id || "");
  return {
    pid,
    id: pid,
    user_id: userId,
    name,
    display_name: name,
    audio_muted: !!p.audio_muted,
    muted: !!p.audio_muted,
    video_muted: !!p.video_muted,
    screen_sharing: !!p.screen_sharing,
    avatarIdx: stableAvatarIdx(name || userId || pid),
  };
}

function pickCodecCaps(RTCRtpSenderImpl) {
  let hasRed = false;
  let audioPrefs = [];
  let videoPrefs = [];
  try {
    const aCaps = RTCRtpSenderImpl?.getCapabilities?.("audio")?.codecs || [];
    const opus = aCaps.filter(c => /audio\/opus/i.test(c.mimeType));
    const red = aCaps.filter(c => /audio\/red/i.test(c.mimeType));
    hasRed = red.length > 0;
    audioPrefs = [...opus, ...red, ...aCaps.filter(c => !/audio\/(opus|red)/i.test(c.mimeType))];
  } catch {}
  try {
    const vCaps = RTCRtpSenderImpl?.getCapabilities?.("video")?.codecs || [];
    const h264 = vCaps.filter(c => /video\/h264/i.test(c.mimeType) && /profile-level-id=(42|4d)/i.test(c.sdpFmtpLine || ""));
    videoPrefs = h264.length ? [...h264, ...vCaps.filter(c => !h264.includes(c))] : vCaps;
  } catch {}
  return { hasRed, audioPrefs, videoPrefs };
}

function toFlatIceCandidate(cand) {
  if (!cand) return null;
  if (typeof cand.toJSON === "function") {
    const j = cand.toJSON();
    return { type: "ice_candidate", candidate: j.candidate, sdpMid: j.sdpMid ?? null, sdpMLineIndex: j.sdpMLineIndex ?? null };
  }
  return {
    type: "ice_candidate",
    candidate: cand.candidate,
    sdpMid: cand.sdpMid ?? null,
    sdpMLineIndex: cand.sdpMLineIndex ?? null,
  };
}

function firstLiveTrack(tracks) {
  if (!Array.isArray(tracks)) return null;
  return tracks.find(t => t && t.readyState !== "ended") || null;
}

function stopAllTracks(stream) {
  if (!stream) return;
  const tracks = typeof stream.getTracks === "function"
    ? stream.getTracks()
    : [...(stream.getAudioTracks?.() || []), ...(stream.getVideoTracks?.() || [])];
  for (const t of tracks || []) {
    try { t?.stop?.(); } catch {}
  }
}

function bindTrackEnded(track, handler) {
  if (!track || typeof handler !== "function") return;
  if (typeof track.addEventListener === "function") {
    track.addEventListener("ended", handler, { once: true });
  } else {
    track.onended = handler;
  }
}

const STARTED_REJOIN_COOLDOWN_MS = 55_000;
const MIC_LEVEL_POLL_MS = 60;
const MIC_LEVEL_GAIN = 5.5;
const MIC_LEVEL_FLOOR = 0.06;
const MIC_SPEAKING_HOLD_MS = 220;

function resolveAudioContextCtor() {
  return (typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext))
    || globalThis.AudioContext
    || globalThis.webkitAudioContext
    || null;
}

function measureNormalizedMicLevel(samples) {
  if (!samples || !samples.length) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const centered = (samples[i] - 128) / 128;
    sumSq += centered * centered;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  const scaled = Math.min(1, rms * MIC_LEVEL_GAIN);
  return scaled < MIC_LEVEL_FLOOR ? 0 : scaled;
}

// WebRTC + WS signaling engine aligned strictly with monoid-stream
// `ws_protocol.gleam` and `stream_bridge.js`.
export function createMeetingClient({
  fetchImpl = globalThis.fetch,
  WebSocketImpl = globalThis.WebSocket,
  RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
  RTCRtpSenderImpl = globalThis.RTCRtpSender,
  MediaStreamImpl = globalThis.MediaStream,
  nowMs = () => Date.now(),
  maxVideoSlots = 4,
  initialMicOn = true,
  onState = () => {},
  onConnected = () => {},
  onRemoteAudio = () => {},
  onRemoteVideo = () => {},
  onRemoteSlots = null,
  onSpeakers = null,
  onEnded = () => {},
  onError = () => {},
  refreshTicket = null,
  reconnectBackoffsMs = [1000, 2000, 4000],
  pingIntervalMs = 500,
}) {
  const slotsCount = maxVideoSlots === 16 ? 16 : 4;
  let active = null; // { ws, pc, pop, pingTimer, iceQueue, remoteVideoByMid, audioMid, screenMid, camMid, connected }
  let pendingMove = null; // { timer, candidates: [{ ws, pc, pop, ... }] }
  let session = null;
  let closed = false;
  let clientGen = 0;
  let connectSeq = 0;
  let camOpSeq = 0;
  let camAcquiring = 0;
  let screenOpSeq = 0;
  let micOn = !!initialMicOn;
  let camOn = false;
  let screenOn = false;
  let migrating = false;
  let reconnecting = false;
  let reconnectAttempt = 0;
  let reconnectFailed = false;
  let reconnectTimer = null;
  let popIdx = 0;
  let subVer = 0;
  let localStream = null;
  let screenStream = null;
  let participants = [];
  let speakers = new Set();
  let slots = [];
  let netQuality = null;
  let weakNet = false;
  let connectedOnce = false;

  function emitState(extra = {}) {
    onState({
      connected: !!active?.ws && active.ws.readyState === 1,
      migrating,
      reconnecting,
      reconnectAttempt,
      reconnectFailed,
      micOn,
      camOn,
      screenOn,
      weakNet,
      netQuality,
      participants,
      speakers: [...speakers],
      slots,
      pop: active?.pop || null,
      callId: session?.call_id || "",
      ...extra,
    });
  }

  function sendSignal(socket, msg) {
    if (!socket || socket.readyState !== 1) return false;
    try {
      socket.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  function sendHello(socket, ticket) {
    const { hasRed } = pickCodecCaps(RTCRtpSenderImpl);
    const hasLiveCam = !!firstLiveTrack(localStream?.getVideoTracks?.());
    return sendSignal(socket, {
      type: "hello",
      ticket,
      client_caps: { red: hasRed, h264: true, max_video_slots: slotsCount },
      device_state: { audio_muted: !micOn, video_muted: !(camOn && (!camAcquiring || hasLiveCam)) },
      last_chat_hlc: null,
    });
  }

  function sendMediaState(socket = active?.ws) {
    const hasLiveCam = !!firstLiveTrack(localStream?.getVideoTracks?.());
    return sendSignal(socket, {
      type: "media_state",
      audio_muted: !micOn,
      video_muted: !(camOn && (!camAcquiring || hasLiveCam)),
      screen_sharing: screenOn,
      hand_raised: false,
    });
  }

  function viewportSubKey() {
    const visiblePids = participants.slice(0, slotsCount).map(p => p.pid);
    const screenShareActive = screenOn || participants.some(p => p.screen_sharing);
    return { visiblePids, screenShareActive, key: JSON.stringify([visiblePids, screenShareActive]) };
  }

  function sendViewportSubscribe(socket = active?.ws) {
    const { visiblePids, screenShareActive, key } = viewportSubKey();
    if (active && socket === active.ws) active.lastSubKey = key;
    return sendSignal(socket, {
      type: "viewport_subscribe",
      sub_version: ++subVer,
      pinned_pid: null,
      visible_pids: visiblePids,
      screen_share_active: screenShareActive,
      quality_cap: "auto",
    });
  }

  function clearReconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    reconnecting = false;
  }

  function desiredTracksForSenders() {
    const audioTrack = firstLiveTrack(localStream?.getAudioTracks?.());
    if (audioTrack) audioTrack.enabled = micOn;

    const rawCamTrack = firstLiveTrack(localStream?.getVideoTracks?.());
    let camTrack = null;
    if (camOn) {
      if (rawCamTrack) {
        rawCamTrack.enabled = true;
        camTrack = rawCamTrack;
      } else if (!camAcquiring) {
        // Reconcile camera state when no live video track remains and no acquire is in flight.
        camOn = false;
      }
    } else if (localStream) {
      for (const t of localStream.getVideoTracks?.() || []) t.enabled = false;
    }

    const rawScreenTrack = firstLiveTrack(screenStream?.getVideoTracks?.());
    let scrTrack = null;
    if (screenOn) {
      if (rawScreenTrack) {
        scrTrack = rawScreenTrack;
      } else {
        screenOn = false;
        screenStream = null;
      }
    }

    return { audioTrack, screenTrack: scrTrack, camTrack };
  }

  function senderNeedsReplace(sender, desiredTrack) {
    if (!sender || typeof sender.replaceTrack !== "function") return false;
    if (!("track" in sender)) return desiredTrack !== null;
    return sender.track !== desiredTrack;
  }

  function rollbackSenderFailure(kind) {
    if (kind === "audio") {
      micOn = false;
      if (localStream) {
        for (const t of localStream.getAudioTracks?.() || []) {
          t.enabled = false;
          try { t.stop?.(); } catch {}
        }
      }
    } else if (kind === "screen") {
      if (screenStream) {
        stopAllTracks(screenStream);
        screenStream = null;
      }
      screenOn = false;
    } else if (kind === "cam") {
      camOn = false;
      if (localStream) {
        for (const t of localStream.getVideoTracks?.() || []) {
          t.enabled = false;
          try { t.stop?.(); } catch {}
        }
      }
    }
    sendMediaState();
    emitState();
  }

  const MAX_SENDER_SYNC_PASSES = 4;

  // Single source of truth reconciling audio/screen/cam senders on `conn` to current local state.
  async function syncSendersToConn(conn = active, myGen = clientGen) {
    if (!conn || closed || conn.disposed || myGen !== clientGen || conn !== active) return false;
    let rolledBack = false;
    for (let pass = 0; pass < MAX_SENDER_SYNC_PASSES; pass++) {
      if (closed || conn.disposed || myGen !== clientGen || conn !== active) return false;
      const beforeMic = micOn;
      const beforeCam = camOn;
      const beforeScreen = screenOn;
      const desired = desiredTracksForSenders();
      const stateReconciled = (beforeMic !== micOn || beforeCam !== camOn || beforeScreen !== screenOn);
      const entries = [
        { kind: "audio", sender: conn.audioSender, track: desired.audioTrack },
        { kind: "screen", sender: conn.screenSender, track: desired.screenTrack },
        { kind: "cam", sender: conn.camSender, track: desired.camTrack },
      ];
      let didReplace = false;
      let shouldRecheck = false;
      for (const { kind, sender, track } of entries) {
        if (!senderNeedsReplace(sender, track)) continue;
        didReplace = true;
        try {
          await sender.replaceTrack(track);
        } catch {
          if (closed || conn.disposed || myGen !== clientGen || conn !== active) return false;
          if (track !== null) {
            rollbackSenderFailure(kind);
            rolledBack = true;
            shouldRecheck = true;
          }
          continue;
        }
        if (closed || conn.disposed || myGen !== clientGen || conn !== active) {
          if (!conn.disposed && track !== null && !("track" in sender && sender.track === null)) {
            try { sender.replaceTrack?.(null)?.catch?.(() => {}); } catch {}
          }
          return false;
        }
      }
      if (stateReconciled) emitState();
      if (!didReplace && !shouldRecheck) break;
    }
    return !rolledBack;
  }

  function disposeConn(conn) {
    if (!conn) return;
    conn.disposed = true;
    if (conn.pingTimer) {
      clearInterval(conn.pingTimer);
      conn.pingTimer = null;
    }
    if (conn.ws) {
      conn.ws.onopen = conn.ws.onmessage = conn.ws.onerror = conn.ws.onclose = null;
      try { conn.ws.close(1000); } catch {}
    }
    if (conn.pc) {
      conn.pc.onicecandidate = conn.pc.ontrack = conn.pc.onconnectionstatechange = null;
      try { conn.pc.close(); } catch {}
    }
  }

  function cancelPendingMove() {
    if (!pendingMove) return;
    clearTimeout(pendingMove.timer);
    for (const cand of pendingMove.candidates) {
      disposeConn(cand);
    }
    pendingMove = null;
    migrating = false;
  }

  function syncRemoteVideoBindings(conn = active) {
    if (!conn) return;
    const byPid = new Map();
    for (const p of participants) {
      if (p && p.pid) byPid.set(String(p.pid), p);
    }
    const videoByPid = new Map();
    let nextScreenStream = null;
    for (const slot of slots) {
      if (!slot || slot.mid == null || slot.pause_reason) continue;
      const stream = conn.remoteVideoByMid.get(String(slot.mid)) || null;
      if (!stream) continue;
      const pid = String(slot.pid || "");
      const p = byPid.get(pid);
      if (slot.kind === "screen") {
        if (p?.screen_sharing === false) continue;
        nextScreenStream = stream;
      } else if (pid) {
        if (p?.video_muted === true) continue;
        videoByPid.set(pid, stream);
      }
    }
    if (typeof onRemoteSlots === "function") {
      onRemoteSlots({ videoByPid, screenStream: nextScreenStream });
      return;
    }
    for (const slot of slots) {
      if (!slot || slot.mid == null) continue;
      const stream = conn.remoteVideoByMid.get(String(slot.mid)) || null;
      onRemoteVideo({ mid: String(slot.mid), pid: slot.pid || "", kind: slot.kind || "video", layer: slot.layer, pause_reason: slot.pause_reason, stream });
    }
  }

  async function buildOfferAndSend(conn) {
    if (typeof RTCPeerConnectionImpl !== "function") return;
    const myGen = clientGen;
    const { audioPrefs, videoPrefs } = pickCodecCaps(RTCRtpSenderImpl);
    const pc = new RTCPeerConnectionImpl({ bundlePolicy: "max-bundle", iceServers: [] });
    conn.pc = pc;
    const { audioTrack, screenTrack: scrTrack, camTrack } = desiredTracksForSenders();
    const cameraEncodings = [{ maxBitrate: 1200000 }];
    const screenEncodings = [{ maxBitrate: 2500000 }];

    // Exact fixed MID order matching stream_bridge.js:41-55.
    const tAudio = pc.addTransceiver(audioTrack || "audio", { direction: "sendrecv" });
    const tScreen = pc.addTransceiver(scrTrack || "video", { direction: "sendrecv", sendEncodings: screenEncodings });
    const tCam = pc.addTransceiver(camTrack || "video", { direction: "sendrecv", sendEncodings: cameraEncodings });
    if (audioPrefs.length && typeof tAudio?.setCodecPreferences === "function") {
      try { tAudio.setCodecPreferences(audioPrefs); } catch {}
    }
    if (videoPrefs.length) {
      try { tScreen?.setCodecPreferences?.(videoPrefs); } catch {}
      try { tCam?.setCodecPreferences?.(videoPrefs); } catch {}
    }
    conn.audioSender = tAudio?.sender || null;
    conn.screenSender = tScreen?.sender || null;
    conn.camSender = tCam?.sender || null;
    if (
      conn === active &&
      (senderNeedsReplace(conn.audioSender, audioTrack) ||
        senderNeedsReplace(conn.screenSender, scrTrack) ||
        senderNeedsReplace(conn.camSender, camTrack))
    ) {
      await syncSendersToConn(conn, myGen);
      if (closed || conn.disposed || myGen !== clientGen) return;
    }
    for (let i = 0; i < slotsCount - 1; i++) {
      pc.addTransceiver("video", { direction: "recvonly" });
    }

    pc.onicecandidate = ev => {
      if (ev?.candidate && conn.ws) {
        const flat = toFlatIceCandidate(ev.candidate);
        if (flat) sendSignal(conn.ws, flat);
      }
    };
    pc.ontrack = ev => {
      const track = ev?.track;
      if (!track) return;
      const stream = ev.streams?.[0] || (typeof MediaStreamImpl === "function" ? new MediaStreamImpl([track]) : { tracks: [track] });
      if (track.kind === "audio") {
        // Always retain remote audio on candidate connections so make-before-break switchover keeps audio.
        conn.remoteAudioStream = stream;
        conn.remoteAudioTrack = track;
        if (conn === active) onRemoteAudio(stream, track);
      } else if (track.kind === "video") {
        const mid = String(ev.transceiver?.mid ?? "");
        conn.remoteVideoByMid.set(mid, stream);
        if (conn === active) syncRemoteVideoBindings(conn);
      }
    };
    pc.onconnectionstatechange = () => {
      if (closed || conn.disposed || myGen !== clientGen) return;
      if (conn === active && pc.connectionState === "connected") {
        clearReconnect();
        reconnectAttempt = 0;
        reconnectFailed = false;
        emitState({ connected: true, reconnecting: false, reconnectFailed: false });
        return;
      }
      if (conn !== active && pc.connectionState === "connected") {
        // Atomic make-before-break switchover.
        const old = active;
        active = conn;
        if (pendingMove) {
          clearTimeout(pendingMove.timer);
          for (const other of pendingMove.candidates) {
            if (other !== conn) disposeConn(other);
          }
          pendingMove = null;
        }
        migrating = false;
        clearReconnect();
        reconnectAttempt = 0;
        reconnectFailed = false;
        disposeConn(old);
        if (conn.remoteAudioStream) {
          onRemoteAudio(conn.remoteAudioStream, conn.remoteAudioTrack, { replace: true });
        }
        syncRemoteVideoBindings(conn);
        syncSendersToConn(conn, myGen).then(() => {
          if (active !== conn || closed || myGen !== clientGen) return;
          sendMediaState(conn.ws);
          sendViewportSubscribe(conn.ws);
          emitState({ connected: true, migrating: false, reconnecting: false, reconnectFailed: false });
        });
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const sdpText = pc.localDescription?.sdp || offer?.sdp || "";
    sendSignal(conn.ws, { type: "sdp_offer", sdp: sdpText });
  }

  async function drainIceQueue(conn) {
    if (!conn.pc || !conn.remoteReady) return;
    while (conn.iceQueue.length) {
      const c = conn.iceQueue.shift();
      try { await conn.pc.addIceCandidate(c); } catch {}
    }
  }

  async function handleSignal(conn, msg) {
    if (!msg || typeof msg !== "object" || closed) return;
    const isCurrent = conn === active;
    switch (msg.type) {
      case "welcome": {
        conn.welcomed = true;
        if (Array.isArray(msg.participants)) {
          participants = msg.participants.map(normalizeParticipant).filter(Boolean);
        }
        if (isCurrent && typeof RTCPeerConnectionImpl !== "function") {
          clearReconnect();
          reconnectAttempt = 0;
          reconnectFailed = false;
        }
        await buildOfferAndSend(conn);
        if (isCurrent) {
          sendMediaState(conn.ws);
          if (!connectedOnce) {
            connectedOnce = true;
            const hasParticipants = Array.isArray(msg.participants);
            const myPid = String(session?.participant_id || "");
            const remoteParticipantsCount = hasParticipants
              ? participants.filter(p => p?.pid && (!myPid || p.pid !== myPid)).length
              : null;
            onConnected({
              remoteParticipantsCount,
              participantsCount: participants.length,
              participants: [...participants],
            });
          }
          emitState();
        }
        break;
      }
      case "pong":
        break;
      case "sdp_answer": {
        if (conn.pc && typeof msg.sdp === "string") {
          await conn.pc.setRemoteDescription({ type: "answer", sdp: msg.sdp });
          conn.remoteReady = true;
          await drainIceQueue(conn);
          if (isCurrent) {
            sendMediaState(conn.ws);
            sendViewportSubscribe(conn.ws);
          }
        }
        break;
      }
      case "ice_candidate": {
        if (msg.candidate != null) {
          const flat = { candidate: msg.candidate, sdpMid: msg.sdpMid ?? null, sdpMLineIndex: msg.sdpMLineIndex ?? null };
          if (conn.pc && conn.remoteReady) {
            try { await conn.pc.addIceCandidate(flat); } catch {}
          } else {
            conn.iceQueue.push(flat);
          }
        }
        break;
      }
      case "room_snapshot": {
        if (isCurrent && Array.isArray(msg.participants)) {
          participants = msg.participants.map(normalizeParticipant).filter(Boolean);
          syncRemoteVideoBindings(conn);
          if (conn.remoteReady) {
            const { key } = viewportSubKey();
            if (key !== conn.lastSubKey) sendViewportSubscribe(conn.ws);
          }
          emitState();
        }
        break;
      }
      case "slot_assign": {
        if (isCurrent) {
          slots = Array.isArray(msg.slots) ? msg.slots : [];
          syncRemoteVideoBindings(conn);
          emitState({ slots });
        }
        break;
      }
      case "speaker_levels": {
        if (isCurrent) {
          const next = new Set();
          for (const item of msg.levels || []) {
            if (item && item.pid && (item.speaking === true || (typeof item.dbov === "number" && item.dbov > -45))) {
              next.add(String(item.pid));
            }
          }
          speakers = next;
          if (typeof onSpeakers === "function") onSpeakers(new Set(next));
          else emitState();
        }
        break;
      }
      case "net_quality": {
        if (isCurrent) {
          const mode = String(msg.mode || "").toLowerCase();
          const lossPct = Number(msg.loss_pct) || 0;
          const rttMs = Number(msg.rtt_ms) || 0;
          netQuality = { mode, loss_pct: lossPct, rtt_ms: rttMs };
          weakNet = mode === "poor" || mode === "audio_only" || lossPct >= 8 || rttMs >= 450;
          emitState();
        }
        break;
      }
      case "ticket_refresh": {
        if (session && typeof msg.ticket === "string" && msg.ticket) {
          session = {
            ...session,
            ticket: msg.ticket,
            exp_utc_s: Number(msg.exp_utc_s) || session.exp_utc_s,
          };
        }
        break;
      }
      case "move": {
        if (isCurrent) {
          const cands = Array.isArray(msg.candidate_pops) ? msg.candidate_pops : [];
          const deadlineMs = Number(msg.deadline_ms) || 5000;
          if (cands.length) startMove(cands, msg.ticket || session?.ticket, deadlineMs);
        }
        break;
      }
      case "kicked":
      case "meeting_ended": {
        if (isCurrent) {
          const reason = msg.type;
          disconnect(false);
          onEnded(reason);
        }
        break;
      }
      default:
        break;
    }
  }

  function openConnection(pop, ticket, isMoveCandidate = false) {
    const url = toSignalingWsUrl(pop, ticket);
    if (!url || typeof WebSocketImpl !== "function") return null;
    const conn = {
      ws: new WebSocketImpl(url),
      pc: null,
      pop,
      pingTimer: null,
      iceQueue: [],
      remoteReady: false,
      lastSubKey: "",
      remoteAudioStream: null,
      remoteAudioTrack: null,
      remoteVideoByMid: new Map(),
      audioSender: null,
      screenSender: null,
      camSender: null,
    };
    conn.ws.onopen = () => {
      if (closed) { disposeConn(conn); return; }
      sendHello(conn.ws, ticket);
      if (conn.pingTimer) clearInterval(conn.pingTimer);
      conn.pingTimer = setInterval(() => {
        sendSignal(conn.ws, { type: "ping", client_ms: nowMs() });
      }, pingIntervalMs);
      if (!isMoveCandidate) emitState({ connected: true });
    };
    conn.ws.onmessage = ev => {
      let data;
      try { data = JSON.parse(ev.data); } catch { return; }
      handleSignal(conn, data);
    };
    conn.ws.onerror = () => {
      if (!conn.welcomed) invalidatePopOrigin(normalizePopBase(conn.pop));
      if (isMoveCandidate && conn !== active) disposeConn(conn);
    };
    conn.ws.onclose = () => {
      if (!conn.welcomed) invalidatePopOrigin(normalizePopBase(conn.pop));
      if (isMoveCandidate && conn !== active) {
        disposeConn(conn);
        return;
      }
      if (conn === active && !closed) {
        disposeConn(conn);
        active = null;
        const expired = !!(session?.exp_utc_s && nowMs() >= session.exp_utc_s * 1000);
        if (expired) {
          clearReconnect();
          handleTicketExpiry();
        } else {
          const validCount = (Array.isArray(session?.candidate_pops) ? session.candidate_pops : [])
            .filter(p => normalizePopBase(p)).length;
          scheduleReconnect(!conn.welcomed && validCount > 1 && reconnectAttempt === 0);
        }
      }
    };
    return conn;
  }

  function scheduleReconnect(fastFailover = false) {
    clearReconnect();
    cancelPendingMove();
    if (closed) return;
    if (reconnectAttempt >= reconnectBackoffsMs.length) {
      disposeConn(active);
      active = null;
      if (localStream) {
        stopAllTracks(localStream);
        localStream = null;
      }
      if (screenStream) {
        stopAllTracks(screenStream);
        screenStream = null;
      }
      camOn = false;
      camAcquiring = 0;
      screenOn = false;
      reconnectFailed = true;
      reconnecting = false;
      onError("connection_lost");
      emitState({ connected: false, reconnecting: false, reconnectFailed: true });
      return;
    }
    const baseDelayMs = reconnectBackoffsMs[reconnectAttempt];
    const delayMs = fastFailover ? Math.min(50, baseDelayMs) : baseDelayMs;
    reconnectAttempt += 1;
    reconnecting = true;
    reconnectFailed = false;
    emitState({ connected: false, reconnecting: true, reconnectAttempt, reconnectFailed: false });
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (closed) return;
      attemptReconnect();
    }, delayMs);
  }

  function isTerminalRefreshError(err) {
    if (!err) return false;
    if (err.terminal === true || err.code === "call_mismatch") return true;
    const status = Number(err.status);
    return status === 401 || status === 403 || status === 404 || status === 409 || status === 410;
  }

  function terminalReasonForRefreshError(err) {
    if (err?.code === "call_mismatch") return "call_mismatch";
    const status = Number(err?.status);
    if (status === 401 || status === 403) return "auth_expired";
    return "meeting_ended";
  }

  function abortForEndedOrMismatch(reason) {
    if (closed) return;
    disconnect(false);
    onEnded(reason);
  }

  async function attemptReconnect() {
    if (closed) return false;
    const myGen = clientGen;
    const expectedCallId = String(session?.call_id || "");
    let nextSession = session;
    if (typeof refreshTicket === "function") {
      try {
        const refreshed = await refreshTicket(expectedCallId);
        if (closed || myGen !== clientGen) return false;
        if (!refreshed || !refreshed.ticket || !expectedCallId || !refreshed.call_id || refreshed.call_id !== expectedCallId) {
          abortForEndedOrMismatch("call_mismatch");
          return false;
        }
        nextSession = refreshed;
        session = refreshed;
      } catch (err) {
        if (closed || myGen !== clientGen) return false;
        if (isTerminalRefreshError(err)) {
          abortForEndedOrMismatch(terminalReasonForRefreshError(err));
          return false;
        }
        scheduleReconnect();
        return false;
      }
    }
    const cands = (Array.isArray(nextSession?.candidate_pops) ? nextSession.candidate_pops : [])
      .filter(p => normalizePopBase(p));
    if (!cands.length || !nextSession?.ticket) {
      scheduleReconnect();
      return false;
    }
    popIdx = (popIdx + 1) % cands.length;
    const pop = cands[popIdx];
    const nextConn = openConnection(pop, nextSession.ticket, false);
    if (!nextConn) {
      scheduleReconnect();
      return false;
    }
    active = nextConn;
    return true;
  }

  function retryReconnect() {
    if (closed) return false;
    clearReconnect();
    cancelPendingMove();
    if (active) {
      disposeConn(active);
      active = null;
    }
    reconnectAttempt = 0;
    reconnectFailed = false;
    reconnecting = true;
    emitState({ connected: false, reconnecting: true, reconnectAttempt: 0, reconnectFailed: false });
    return attemptReconnect();
  }

  function startMove(candidatePops, ticket, deadlineMs) {
    cancelPendingMove();
    if (closed || !ticket) return false;
    migrating = true;
    emitState({ migrating: true });
    // `move.deadline_ms` is a relative duration in ms per monoid-stream CONTRACTS.md §3
    // (accept > 1e12 only as a defensive fallback for absolute epoch timestamps).
    const rawDeadline = Number(deadlineMs);
    const waitMs = rawDeadline > 1e12
      ? Math.max(500, Math.min(30000, rawDeadline - nowMs()))
      : Math.max(500, Math.min(30000, rawDeadline || 5000));
    const candidates = [];
    for (const pop of candidatePops) {
      const c = openConnection(pop, ticket, true);
      if (c) candidates.push(c);
    }
    if (!candidates.length) {
      migrating = false;
      emitState({ migrating: false });
      return false;
    }
    const timer = setTimeout(() => {
      cancelPendingMove();
      emitState({ migrating: false });
    }, waitMs);
    pendingMove = { timer, candidates };
    return true;
  }

  async function handleTicketExpiry() {
    if (closed) return false;
    const myGen = clientGen;
    const expectedCallId = String(session?.call_id || "");
    if (typeof refreshTicket === "function") {
      try {
        const nextSession = await refreshTicket(expectedCallId);
        if (closed || myGen !== clientGen) return false;
        if (!nextSession || !nextSession.ticket || !expectedCallId || !nextSession.call_id || nextSession.call_id !== expectedCallId) {
          abortForEndedOrMismatch("call_mismatch");
          return false;
        }
        const validPops = (Array.isArray(nextSession.candidate_pops) ? nextSession.candidate_pops : [])
          .filter(p => normalizePopBase(p));
        if (!validPops.length) {
          disconnect(false);
          onError("no_pop");
          emitState({ connected: false, reconnecting: false, reconnectFailed: true });
          return false;
        }
        session = nextSession;
        let pop = validPops[0];
        if (validPops.length > 1) {
          const chosen = await pickBestPop(validPops, fetchImpl, 2200, 80);
          if (closed || myGen !== clientGen) return false;
          pop = chosen?.pop || validPops[0];
        }
        const nextConn = openConnection(pop, session.ticket, false);
        if (!nextConn) {
          disconnect(false);
          onError("ws_unavailable");
          emitState({ connected: false, reconnecting: false, reconnectFailed: true });
          return false;
        }
        active = nextConn;
        return true;
      } catch (err) {
        if (closed || myGen !== clientGen) return false;
        if (isTerminalRefreshError(err)) {
          abortForEndedOrMismatch(terminalReasonForRefreshError(err));
          return false;
        }
        scheduleReconnect();
        return false;
      }
    }
    disconnect(false);
    onError("ticket_expired");
    emitState({ connected: false, expired: true });
    return false;
  }

  async function connect(initialSession) {
    closed = false;
    const myGen = clientGen;
    const myConnect = ++connectSeq;
    connectedOnce = false;
    clearReconnect();
    reconnectAttempt = 0;
    reconnectFailed = false;
    session = initialSession;
    const validPops = (Array.isArray(session.candidate_pops) ? session.candidate_pops : []).filter(p => normalizePopBase(p));
    let pop = validPops[0] || null;
    if (validPops.length > 1) {
      // Cap cold PoP probing so a single stalled region never holds join open for 4.5s.
      const chosen = await pickBestPop(validPops, fetchImpl, 2200, 80);
      if (closed || myGen !== clientGen || myConnect !== connectSeq) return false;
      pop = chosen?.pop || validPops[0] || null;
    }
    if (!pop) {
      disconnect(false);
      onError("no_pop");
      return false;
    }
    const idx = Array.isArray(session.candidate_pops) ? session.candidate_pops.indexOf(pop) : 0;
    popIdx = idx >= 0 ? idx : 0;
    active = openConnection(pop, session.ticket, false);
    if (!active) {
      disconnect(false);
      onError("ws_unavailable");
      return false;
    }
    emitState();
    return true;
  }

  function disconnect(notify = true) {
    closed = true;
    clientGen++;
    connectSeq++;
    camOpSeq++;
    screenOpSeq++;
    clearReconnect();
    reconnectAttempt = 0;
    reconnectFailed = false;
    cancelPendingMove();
    disposeConn(active);
    active = null;
    if (localStream) {
      stopAllTracks(localStream);
      localStream = null;
    }
    if (screenStream) {
      stopAllTracks(screenStream);
      screenStream = null;
    }
    camOn = false;
    camAcquiring = 0;
    screenOn = false;
    if (notify) emitState({ connected: false });
  }

  async function setLocalStream(stream) {
    if (closed) {
      stopAllTracks(stream);
      return;
    }
    const myGen = clientGen;
    localStream = stream;
    if (stream) {
      for (const t of stream.getAudioTracks?.() || []) t.enabled = micOn;
      for (const t of stream.getVideoTracks?.() || []) t.enabled = camOn;
    }
    const targetConn = active;
    await syncSendersToConn(targetConn, myGen);
    if (closed || myGen !== clientGen) return;
    if (targetConn && active && active !== targetConn) {
      await syncSendersToConn(active, myGen);
    }
  }

  function setMic(on) {
    micOn = !!on;
    if (localStream) {
      for (const t of localStream.getAudioTracks?.() || []) t.enabled = micOn;
    }
    sendMediaState();
    emitState();
  }

  async function setCamera(on, getUserMediaFn = globalThis.navigator?.mediaDevices?.getUserMedia?.bind(globalThis.navigator.mediaDevices)) {
    if (closed) return;
    const myGen = clientGen;
    const myOp = ++camOpSeq;
    const wantOn = !!on;
    if (!wantOn) {
      camOn = false;
      if (localStream) {
        for (const t of localStream.getVideoTracks?.() || []) t.enabled = false;
      }
      await syncSendersToConn(active, myGen);
      if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
      sendMediaState();
      emitState();
      return;
    }

    const existingTrack = firstLiveTrack(localStream?.getVideoTracks?.());
    if (existingTrack) {
      camOn = true;
      existingTrack.enabled = true;
      const targetConn = active;
      const synced = await syncSendersToConn(targetConn, myGen);
      if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
      if (targetConn && active && active !== targetConn) {
        await syncSendersToConn(active, myGen);
        if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
      }
      if (!synced && !camOn) return;
      if (existingTrack.readyState === "ended") {
        camOn = false;
        await syncSendersToConn(active, myGen);
        if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
      }
      sendMediaState();
      emitState();
      return;
    }

    camOn = true;
    if (typeof getUserMediaFn === "function") {
      camAcquiring += 1;
      let vs = null;
      let adopted = false;
      try {
        vs = await getUserMediaFn({ video: true, audio: false });
        if (closed || myGen !== clientGen || myOp !== camOpSeq || !camOn) {
          stopAllTracks(vs);
          return;
        }
        const vt = vs?.getVideoTracks?.()[0];
        if (!vt || vt.readyState === "ended") {
          stopAllTracks(vs);
          camOn = false;
          await syncSendersToConn(active, myGen);
          if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
          sendMediaState();
          emitState();
          return;
        }
        bindTrackEnded(vt, () => {
          if (closed || myGen !== clientGen) return;
          if (firstLiveTrack(localStream?.getVideoTracks?.())) return;
          camOn = false;
          syncSendersToConn(active, myGen).catch?.(() => {});
          sendMediaState();
          emitState();
        });
        if (!localStream) localStream = vs;
        else if (typeof localStream.addTrack === "function") localStream.addTrack(vt);
        adopted = true;
        const targetConn = active;
        const synced = await syncSendersToConn(targetConn, myGen);
        if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
        if (targetConn && active && active !== targetConn) {
          await syncSendersToConn(active, myGen);
          if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
        }
        if (!synced && !camOn) return;
        if (vt.readyState === "ended") {
          camOn = false;
          await syncSendersToConn(active, myGen);
          if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
        }
      } catch {
        if (!adopted && vs) stopAllTracks(vs);
        if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
        camOn = false;
        emitState();
        return;
      } finally {
        if (myGen === clientGen) camAcquiring = Math.max(0, camAcquiring - 1);
      }
    }
    if (closed || myGen !== clientGen || myOp !== camOpSeq) return;
    if (localStream) {
      for (const t of localStream.getVideoTracks?.() || []) t.enabled = camOn;
    }
    sendMediaState();
    emitState();
  }

  async function toggleScreenShare(getDisplayMediaFn = globalThis.navigator?.mediaDevices?.getDisplayMedia?.bind(globalThis.navigator.mediaDevices)) {
    if (closed) return null;
    const myGen = clientGen;
    const myOp = ++screenOpSeq;
    if (screenOn) {
      if (screenStream) {
        stopAllTracks(screenStream);
        screenStream = null;
      }
      screenOn = false;
      await syncSendersToConn(active, myGen);
      if (closed || myGen !== clientGen || myOp !== screenOpSeq) return null;
      sendMediaState();
      sendViewportSubscribe();
      emitState();
      return null;
    }
    if (typeof getDisplayMediaFn !== "function") return null;
    const stream = await getDisplayMediaFn({ video: true, audio: false });
    if (closed || myGen !== clientGen || myOp !== screenOpSeq) {
      stopAllTracks(stream);
      return null;
    }
    const vtrack = stream?.getVideoTracks?.()[0];
    if (!vtrack || vtrack.readyState === "ended") {
      stopAllTracks(stream);
      screenStream = null;
      screenOn = false;
      await syncSendersToConn(active, myGen);
      if (closed || myGen !== clientGen || myOp !== screenOpSeq) return null;
      sendMediaState();
      sendViewportSubscribe();
      emitState();
      return null;
    }
    try { vtrack.contentHint = "detail"; } catch {}
    bindTrackEnded(vtrack, () => {
      if (closed || myGen !== clientGen || screenStream !== stream) return;
      screenStream = null;
      screenOn = false;
      syncSendersToConn(active, myGen).catch?.(() => {});
      sendMediaState();
      sendViewportSubscribe();
      emitState();
    });
    screenStream = stream;
    screenOn = true;
    const targetConn = active;
    await syncSendersToConn(targetConn, myGen);
    if (closed || myGen !== clientGen || myOp !== screenOpSeq) return null;
    if (targetConn && active && active !== targetConn) {
      await syncSendersToConn(active, myGen);
      if (closed || myGen !== clientGen || myOp !== screenOpSeq) return null;
    }
    if (!screenOn || screenStream !== stream) return null;
    if (vtrack.readyState === "ended") {
      stopAllTracks(stream);
      screenStream = null;
      screenOn = false;
      await syncSendersToConn(active, myGen);
      if (closed || myGen !== clientGen || myOp !== screenOpSeq) return null;
      sendMediaState();
      sendViewportSubscribe();
      emitState();
      return null;
    }
    sendMediaState();
    sendViewportSubscribe();
    emitState();
    return stream;
  }

  return {
    connect,
    disconnect,
    retryReconnect,
    setLocalStream,
    setMic,
    setCamera,
    toggleScreenShare,
    sendMediaState,
    sendViewportSubscribe,
    handleSignal: msg => handleSignal(active, msg),
    startMove,
    getLocalStream: () => localStream,
    getScreenStream: () => screenStream,
    isConnected: () => !!active?.ws && active.ws.readyState === 1,
    getState: () => ({
      connected: !!active?.ws && active.ws.readyState === 1,
      migrating,
      reconnecting,
      reconnectAttempt,
      reconnectFailed,
      micOn,
      camOn,
      screenOn,
      weakNet,
      netQuality,
      participants,
      speakers: [...speakers],
      slots,
      pop: active?.pop || null,
    }),
  };
}

let cssLoaded = false;
function ensureCss(href) {
  if (cssLoaded || !href || typeof document === "undefined") return;
  cssLoaded = true;
  if (document.querySelector(`link[data-ml-meeting-css]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.dataset.mlMeetingCss = "1";
  document.head.append(link);
}

function makeClientTag() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {}
  return `req-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

// Mounts meeting UI lazily onto an active chat page.
export function mountMeeting({
  root,
  assets = {},
  lang = "zh",
  getRoom = () => null,
  getRoomName = () => "",
  onReturnToRoom = () => {},
  getMyRootId = () => "",
  sendMeetingEvent = () => {},
  meetingRequest = () => Promise.reject(new Error("unavailable")),
  avatarUrl = idx => assets["avatar" + (idx % 12)] || "",
  resolveAvatarIdx = null,
  initialMeetings = null,
  initialAuthoritative = null,
  onRoomMeetingChange = () => {},
  onInCallChange = () => {},
  myName = () => "",
}) {
  ensureCss(assets.meetingCss);
  const w = wordsFor(lang);
  const mobile = matchMedia("(max-width: 767px)");
  const headerBar = root.querySelector("#chat-bar");
  const conversation = root.querySelector("#conversation");

  let popover = null;
  let popoverRoomId = "";
  let popoverOutsideOff = null;
  let hangMenu = null;
  let hangTriggerEl = null;
  let hangOutsideOff = null;
  let noticeEl = null;
  let noticeTimer = null;
  let noticeKeyOff = null;
  let stage = null;
  let timerEl = null;
  let timerHandle = null;

  let activeRoomId = "";
  let activeRoomName = "";
  let inCall = false;
  let guestMode = false;
  let lastGuestToken = "";
  let joinedExistingCall = false;
  let canModerate = false;
  let myParticipantId = "";

  function avatarIdxFor({ fromMe = false, senderId = "", speaker = "", pid = "" } = {}) {
    const isMe = !!fromMe || (!!myParticipantId && !!pid && pid === myParticipantId);
    if (typeof resolveAvatarIdx === "function") {
      const idx = resolveAvatarIdx({ fromMe: isMe, senderId, speaker, pid });
      if (Number.isInteger(idx) && idx >= 0 && idx < 12) return idx;
    }
    return stableAvatarIdx(String(speaker || senderId || pid || "guest"));
  }
  let startedSent = false;
  let callId = "";
  let callStartMs = 0;
  let sessionGen = 0;
  let camToggleSeq = 0;
  let screenToggleSeq = 0;
  let collapsed = false;
  let connecting = false;
  let micOn = true;
  let camOn = false;
  let screenOn = false;
  let weakNet = false;
  let migrating = false;
  let reconnecting = false;
  let connectionLost = false;
  let audioBlocked = false;
  let guestError = "";
  let client = null;
  let screenStream = null;
  let remoteAudioEls = [];
  let remoteVideoByPid = new Map();
  let remoteScreenStream = null;
  const videoElCache = new Map();
  let localPreviewTrack = null;
  let localPreviewStream = null;
  const roomMeetings = new Map(initialMeetings || []);
  const authoritativeMeetings = new Set(initialAuthoritative || []);
  const pendingEndPromises = new Map();
  let clearGen = 0;
  let lastStageKey = "";
  const startedCallIds = new Set();
  const endedCallIds = new Set();
  const lastLeftAtByCallId = new Map();
  const MAX_STARTED_CALL_IDS = 64;
  function markEndedCallId(id) {
    const key = String(id || "");
    if (!key) return;
    if (endedCallIds.has(key)) endedCallIds.delete(key);
    while (endedCallIds.size >= MAX_STARTED_CALL_IDS) {
      const oldest = endedCallIds.values().next().value;
      if (oldest === undefined) break;
      endedCallIds.delete(oldest);
    }
    endedCallIds.add(key);
  }
  function markStartedCallId(id) {
    const key = String(id || "");
    if (!key) return;
    if (startedCallIds.has(key)) startedCallIds.delete(key);
    while (startedCallIds.size >= MAX_STARTED_CALL_IDS) {
      const oldest = startedCallIds.values().next().value;
      if (oldest === undefined) break;
      startedCallIds.delete(oldest);
    }
    startedCallIds.add(key);
  }
  function markLastLeftAt(id, atMs = Date.now()) {
    const key = String(id || "");
    if (!key) return;
    if (lastLeftAtByCallId.has(key)) lastLeftAtByCallId.delete(key);
    while (lastLeftAtByCallId.size >= MAX_STARTED_CALL_IDS) {
      const oldest = lastLeftAtByCallId.keys().next().value;
      if (oldest === undefined) break;
      lastLeftAtByCallId.delete(oldest);
    }
    lastLeftAtByCallId.set(key, atMs);
  }
  let participants = [];
  let speakers = new Set();
  let micMeter = null; // { track, ctx, source, analyser, timer, onEnded, prevEnded, usedListener, onUnload }
  let localMicLevel = 0;
  let localMicSpeaking = false;
  let lastLocalVoiceMs = 0;

  function isLocalParticipantPid(pid) {
    const key = String(pid || "");
    return (!!myParticipantId && key === myParticipantId) || key === "me";
  }

  function getLiveLocalAudioTrack() {
    const tracks = client?.getLocalStream?.()?.getAudioTracks?.();
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    return tracks.find(t => t && t.readyState === "live") || null;
  }

  function createMicBarsEl(level = 0) {
    const active = micOn && level > 0;
    const wrap = el("span", "ml-mic-bars" + (active ? " is-live-voice" : ""));
    wrap.setAttribute("aria-hidden", "true");
    wrap.style?.setProperty?.("--ml-mic-level", active ? level.toFixed(3) : "0");
    wrap.append(el("i"), el("i"), el("i"));
    return wrap;
  }

  function applyMicButtonLevel(btn, level, active) {
    if (!btn) return;
    const live = !!(active && level > 0);
    btn.style?.setProperty?.("--ml-mic-level", live ? level.toFixed(3) : "0");
    btn.classList?.toggle?.("is-live-voice", live);
  }

  function syncLocalMicUi() {
    if (!stage) return;
    const activeLevel = micOn ? localMicLevel : 0;
    const micBtns = stage.querySelectorAll?.(".ml-mic-ctrl") || [];
    for (const btn of micBtns) {
      applyMicButtonLevel(btn, activeLevel, micOn);
    }
    const barsList = stage.querySelectorAll?.(".ml-mic-bars") || [];
    const barLevel = activeLevel > 0 ? activeLevel.toFixed(3) : "0";
    for (const bars of barsList) {
      bars.style?.setProperty?.("--ml-mic-level", barLevel);
      bars.classList?.toggle?.("is-live-voice", activeLevel > 0);
    }
    syncSpeakerRings();
  }

  function stopLocalMicMeter({ resetUi = true } = {}) {
    const m = micMeter;
    micMeter = null;
    if (m) {
      if (m.timer != null) clearInterval(m.timer);
      if (m.track && m.onEnded) {
        if (m.usedListener && typeof m.track.removeEventListener === "function") {
          try { m.track.removeEventListener("ended", m.onEnded); } catch {}
        } else if (!m.usedListener && m.track.onended === m.onEnded) {
          m.track.onended = m.prevEnded ?? null;
        }
      }
      if (m.onUnload && typeof window !== "undefined" && window.removeEventListener) {
        try { window.removeEventListener("pagehide", m.onUnload); } catch {}
        try { window.removeEventListener("beforeunload", m.onUnload); } catch {}
      }
      try { m.source?.disconnect?.(); } catch {}
      try { m.analyser?.disconnect?.(); } catch {}
      try { Promise.resolve(m.ctx?.close?.()).catch?.(() => {}); } catch {}
    }
    localMicLevel = 0;
    localMicSpeaking = false;
    lastLocalVoiceMs = 0;
    if (resetUi) syncLocalMicUi();
  }

  function syncLocalMicMeter() {
    if (!inCall || !micOn || reconnecting || connectionLost) {
      stopLocalMicMeter();
      return;
    }
    const track = getLiveLocalAudioTrack();
    if (!track) {
      stopLocalMicMeter();
      return;
    }
    if (micMeter && micMeter.track === track) {
      if (micMeter.ctx?.state === "suspended") {
        try { Promise.resolve(micMeter.ctx.resume?.()).catch?.(() => {}); } catch {}
      }
      return;
    }
    stopLocalMicMeter({ resetUi: false });
    const AudioCtx = resolveAudioContextCtor();
    if (typeof AudioCtx !== "function") {
      localMicLevel = 0;
      localMicSpeaking = false;
      lastLocalVoiceMs = 0;
      syncLocalMicUi();
      return;
    }
    let ctx = null;
    let source = null;
    let analyser = null;
    try {
      ctx = new AudioCtx();
      if (ctx.state === "suspended") {
        try { Promise.resolve(ctx.resume?.()).catch?.(() => {}); } catch {}
      }
      const stream = typeof MediaStream === "function"
        ? new MediaStream([track])
        : { getTracks: () => [track], getAudioTracks: () => [track] };
      source = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.5;
      source.connect(analyser);
    } catch {
      try { source?.disconnect?.(); } catch {}
      try { analyser?.disconnect?.(); } catch {}
      try { Promise.resolve(ctx?.close?.()).catch?.(() => {}); } catch {}
      localMicLevel = 0;
      localMicSpeaking = false;
      lastLocalVoiceMs = 0;
      syncLocalMicUi();
      return;
    }
    const bufSize = analyser.frequencyBinCount || Math.max(1, (analyser.fftSize || 256) >> 1);
    const samples = new Uint8Array(bufSize);
    const usedListener = typeof track.addEventListener === "function";
    const prevEnded = usedListener ? null : track.onended;
    const onEnded = usedListener
      ? () => { if (micMeter?.track === track) stopLocalMicMeter(); }
      : () => {
        try {
          if (micMeter?.track === track) stopLocalMicMeter();
        } finally {
          prevEnded?.();
        }
      };
    const onUnload = () => {
      stopLocalMicMeter();
    };
    if (usedListener) {
      track.addEventListener("ended", onEnded, { once: true });
    } else {
      track.onended = onEnded;
    }
    if (typeof window !== "undefined" && window.addEventListener) {
      window.addEventListener("pagehide", onUnload);
      window.addEventListener("beforeunload", onUnload);
    }
    const poll = () => {
      if (!micMeter || micMeter.track !== track || !inCall || !micOn || reconnecting || connectionLost) {
        stopLocalMicMeter();
        return;
      }
      if (track.readyState !== "live") {
        stopLocalMicMeter();
        return;
      }
      if (ctx.state === "suspended") return;
      try {
        analyser.getByteTimeDomainData(samples);
      } catch {
        stopLocalMicMeter();
        return;
      }
      const rawLevel = measureNormalizedMicLevel(samples);
      const now = Date.now();
      if (rawLevel > 0) {
        lastLocalVoiceMs = now;
        localMicSpeaking = true;
        localMicLevel = rawLevel;
      } else if (localMicSpeaking && (now - lastLocalVoiceMs < MIC_SPEAKING_HOLD_MS)) {
        localMicLevel = Math.max(0, localMicLevel * 0.65);
      } else {
        localMicSpeaking = false;
        localMicLevel = 0;
      }
      syncLocalMicUi();
    };
    const timer = setInterval(poll, MIC_LEVEL_POLL_MS);
    micMeter = { track, ctx, source, analyser, timer, onEnded, prevEnded, usedListener, onUnload };
    poll();
  }

  function clearVideoCache(keepKeys = null) {
    for (const [k, v] of videoElCache) {
      if (keepKeys && keepKeys.has(k)) continue;
      try { v.srcObject = null; v.remove?.(); } catch {}
      videoElCache.delete(k);
    }
  }

  function getLocalPreviewStream(track) {
    if (!track) {
      localPreviewTrack = null;
      localPreviewStream = null;
      return null;
    }
    if (track === localPreviewTrack && localPreviewStream) return localPreviewStream;
    localPreviewTrack = track;
    localPreviewStream = typeof MediaStream === "function" ? new MediaStream([track]) : null;
    return localPreviewStream;
  }

  function syncVideoReady(v) {
    const ready = !!(v.srcObject && v.readyState >= 2 && v.videoWidth > 0);
    v.classList?.toggle?.("is-ready", ready);
  }

  function getCachedVideoEl(key, stream, cls) {
    let v = videoElCache.get(key);
    if (!v) {
      v = el("video", cls);
      v.autoplay = true;
      v.playsInline = true;
      v.muted = true;
      const onCheck = () => syncVideoReady(v);
      v.addEventListener?.("loadeddata", onCheck);
      v.addEventListener?.("playing", onCheck);
      v.addEventListener?.("resize", onCheck);
      v.addEventListener?.("emptied", () => v.classList?.remove?.("is-ready"));
      videoElCache.set(key, v);
    }
    if (cls) {
      for (const c of cls.split(/\s+/)) {
        if (c) v.classList?.add?.(c);
      }
    }
    if (v.srcObject !== stream) {
      v.classList?.remove?.("is-ready");
      v.srcObject = stream;
    }
    syncVideoReady(v);
    return v;
  }

  function positionHangMenu(anchorEl) {
    if (!hangMenu || !anchorEl || anchorEl.isConnected === false || typeof anchorEl.getBoundingClientRect !== "function") return;
    const r = anchorEl.getBoundingClientRect();
    if (!r || !(r.width > 0 && r.height > 0)) return;
    const vw = (typeof window !== "undefined" && window.innerWidth) || 1280;
    const vh = (typeof window !== "undefined" && window.innerHeight) || 720;
    const mr = typeof hangMenu.getBoundingClientRect === "function" ? hangMenu.getBoundingClientRect() : null;
    const mw = mr && mr.width > 0 ? mr.width : (hangMenu.offsetWidth || 168);
    const mh = mr && mr.height > 0 ? mr.height : (hangMenu.offsetHeight || 88);
    const maxRight = Math.max(8, vw - mw - 8);
    const maxBottom = Math.max(8, vh - mh - 8);
    const right = Math.min(maxRight, Math.max(8, vw - r.right));
    const bottom = Math.min(maxBottom, Math.max(8, vh - r.top + 8));
    hangMenu.style?.setProperty?.("--ml-hang-right", `${right}px`);
    hangMenu.style?.setProperty?.("--ml-hang-bottom", `${bottom}px`);
  }

  function closePopover() {
    popover?.remove();
    popover = null;
    popoverRoomId = "";
    popoverOutsideOff?.();
    popoverOutsideOff = null;
  }

  function closeHangMenu() {
    hangMenu?.remove();
    hangMenu = null;
    hangOutsideOff?.();
    hangOutsideOff = null;
    hangTriggerEl?.setAttribute?.("aria-expanded", "false");
  }

  function isCommaParticipant(p) {
    return /comma/i.test(`${p?.name || ""} ${p?.display_name || ""} ${p?.user_id || ""}`);
  }

  function roomHasComma(roomId = "") {
    const r = getRoom();
    if (r?.hasComma && (!roomId || !r.id || r.id === roomId)) return true;
    if (inCall && (!roomId || roomId === activeRoomId)) {
      return participants.some(isCommaParticipant);
    }
    return false;
  }

  function resolveActiveRoomName(roomId = activeRoomId) {
    if (roomId) {
      const fromMap = String(getRoomName(roomId) || "").trim();
      if (fromMap) return fromMap;
      const r = getRoom();
      if (r?.id === roomId && r?.name) return String(r.name).trim();
    }
    return activeRoomName;
  }

  function clearNotice() {
    clearTimeout(noticeTimer);
    noticeTimer = null;
    noticeKeyOff?.();
    noticeKeyOff = null;
    noticeEl?.remove();
    noticeEl = null;
  }

  function showNotice(text, opts = false) {
    clearNotice();
    const persist = typeof opts === "object" && opts !== null ? !!opts.persist : !!opts;
    const onRetry = typeof opts === "object" && opts !== null && typeof opts.onRetry === "function" ? opts.onRetry : null;
    const box = el("div", "ml-guest-banner ml-float-notice");
    box.setAttribute("role", "alert");
    box.append(el("span", "ml-float-notice-text", text));
    const actions = el("div", "ml-float-notice-actions");
    if (onRetry) {
      const retryBtn = el("button", "ml-float-notice-retry", w.retry);
      retryBtn.type = "button";
      retryBtn.onclick = () => {
        clearNotice();
        onRetry();
      };
      actions.append(retryBtn);
    }
    const closeBtn = el("button", "ml-float-notice-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", w.close);
    closeBtn.onclick = clearNotice;
    actions.append(closeBtn);
    box.append(actions);
    root.append(box);
    noticeEl = box;
    const doc = globalThis.document;
    const onKey = e => {
      if (e.key === "Escape") clearNotice();
    };
    doc?.addEventListener?.("keydown", onKey, true);
    noticeKeyOff = () => doc?.removeEventListener?.("keydown", onKey, true);
    if (!persist) {
      noticeTimer = setTimeout(() => {
        clearNotice();
      }, 5000);
    }
  }

  function stopRemoteAudio() {
    for (const a of remoteAudioEls) {
      try { a.pause(); a.srcObject = null; a.remove(); } catch {}
    }
    remoteAudioEls = [];
    audioBlocked = false;
  }

  function resumeRemoteAudio() {
    let anyBlocked = false;
    for (const a of remoteAudioEls) {
      a.play?.().catch?.(() => { anyBlocked = true; });
    }
    audioBlocked = anyBlocked;
    if (!anyBlocked) renderStage();
  }

  function stopMediaAndTimer() {
    stopLocalMicMeter();
    clearInterval(timerHandle);
    timerHandle = null;
    client?.disconnect(false);
    client = null;
    screenStream = null;
    remoteScreenStream = null;
    remoteVideoByPid.clear();
    localPreviewTrack = null;
    localPreviewStream = null;
    clearVideoCache();
    stopRemoteAudio();
  }

  function notifyCallState() {
    onInCallChange(inCall, { collapsed: inCall && collapsed, roomId: inCall ? activeRoomId : "" });
  }

  function setInCall(next) {
    inCall = !!next;
    root?.classList?.toggle?.("is-meeting-guest", !!(inCall && guestMode));
    notifyCallState();
  }

  function setCollapsed(next) {
    const val = !!next;
    if (collapsed === val) return;
    collapsed = val;
    notifyCallState();
    renderStage();
  }

  const onViewportChange = () => {
    if (!inCall) return;
    renderStage();
    if (hangMenu && hangTriggerEl) positionHangMenu(hangTriggerEl);
  };
  if (typeof mobile.addEventListener === "function") mobile.addEventListener("change", onViewportChange);
  else if (typeof mobile.addListener === "function") mobile.addListener(onViewportChange);

  function failAndTeardownCall(message, noticeOpts = null) {
    const cid = callId;
    if (cid) markLastLeftAt(cid, Date.now());
    sessionGen++;
    camToggleSeq++;
    screenToggleSeq++;
    stopMediaAndTimer();
    activeRoomId = "";
    activeRoomName = "";
    callId = "";
    myParticipantId = "";
    joinedExistingCall = false;
    canModerate = false;
    guestMode = false;
    lastGuestToken = "";
    guestError = "";
    connecting = false;
    reconnecting = false;
    connectionLost = false;
    camOn = false;
    screenOn = false;
    collapsed = false;
    participants = [];
    speakers = new Set();
    setInCall(false);
    renderStage();
    if (message) {
      const opts = noticeOpts && typeof noticeOpts === "object"
        ? { persist: true, ...noticeOpts }
        : true;
      showNotice(message, opts);
    }
  }

  function updateTimerOnly() {
    if (timerEl && inCall) {
      timerEl.textContent = formatDuration((Date.now() - callStartMs) / 1000);
    }
  }

  async function startLocalAudio(gen, wantVideo = false) {
    const targetClient = client;
    if (!navigator.mediaDevices?.getUserMedia) {
      if (gen === sessionGen && inCall && client === targetClient) {
        micOn = false;
        targetClient?.setMic(false);
        renderStage();
      }
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: wantVideo });
      if (gen !== sessionGen || !inCall || client !== targetClient) {
        stopAllTracks(stream);
        return null;
      }
      for (const t of stream.getAudioTracks?.() || []) t.enabled = micOn;
      const existing = targetClient?.getLocalStream?.();
      if (existing && existing !== stream && typeof existing.addTrack === "function") {
        for (const t of stream.getAudioTracks?.() || []) existing.addTrack(t);
        await targetClient?.setLocalStream(existing);
      } else {
        await targetClient?.setLocalStream(stream);
      }
      if (gen === sessionGen && inCall && client === targetClient) {
        targetClient?.sendMediaState?.();
        syncLocalMicMeter();
      }
      return stream;
    } catch {
      if (gen === sessionGen && inCall && client === targetClient) {
        micOn = false;
        targetClient?.setMic(false);
        renderStage();
      }
      return null;
    }
  }

  function hasLiveVideoTrack(stream) {
    if (!stream) return false;
    const tracks = stream.getVideoTracks?.();
    if (!Array.isArray(tracks) || tracks.length === 0) return true;
    return tracks.some(t => !t.readyState || t.readyState === "live");
  }

  function syncSpeakerRings() {
    if (!stage) return;
    const tiles = stage.querySelectorAll?.("[data-ml-pid]") || [];
    for (const tile of tiles) {
      const pid = tile.dataset?.mlPid || tile.getAttribute?.("data-ml-pid") || "";
      const isMe = isLocalParticipantPid(pid);
      const active = isMe ? (micOn && (localMicSpeaking || speakers.has(pid))) : speakers.has(pid);
      tile.classList?.toggle?.("is-speaking", active);
      const tag = tile.querySelector?.(".ml-tile-tag");
      if (!tag) continue;
      const existingWave = tag.querySelector?.(".ml-wave-icon");
      const existingBars = tag.querySelector?.(".ml-mic-bars");
      const existingOff = tag.querySelector?.(".ml-tag-mic-off");
      if (isMe) {
        existingWave?.remove?.();
        if (micOn) {
          existingOff?.remove?.();
          if (!existingBars) {
            tag.prepend(createMicBarsEl(localMicLevel));
          } else {
            const live = localMicLevel > 0;
            existingBars.style?.setProperty?.("--ml-mic-level", live ? localMicLevel.toFixed(3) : "0");
            existingBars.classList?.toggle?.("is-live-voice", live);
          }
        } else {
          existingBars?.remove?.();
          if (!existingOff) {
            const offIcon = svgIcon("micOff");
            offIcon.setAttribute("class", "ml-tag-mic-off");
            offIcon.classList?.add?.("ml-tag-mic-off");
            tag.prepend(offIcon);
          }
        }
        continue;
      }
      existingBars?.remove?.();
      existingOff?.remove?.();
      if (active && !existingWave) {
        const wIcon = svgIcon("wave");
        wIcon.setAttribute("class", "ml-wave-icon");
        wIcon.classList?.add?.("ml-wave-icon");
        tag.prepend(wIcon);
      } else if (!active && existingWave) {
        existingWave.remove();
      }
    }
  }

  function renderTile(p, compact = false, usedVideoKeys = null) {
    const pid = String(p.pid || p.id || "");
    const isMe = isLocalParticipantPid(pid);
    const isSpeakingNow = isMe ? (micOn && (localMicSpeaking || speakers.has(pid))) : speakers.has(pid);
    const tile = el("div", "ml-tile" + (compact ? " ml-pip" : "") + (isSpeakingNow ? " is-speaking" : ""));
    tile.dataset.mlPid = pid;
    tile.setAttribute("data-ml-pid", pid);

    // Always render avatar underneath so video-off and pre-first-frame never flash white.
    const img = el("img", "ml-tile-avatar");
    const avIdx = avatarIdxFor({
      fromMe: isMe,
      senderId: p.user_id || "",
      speaker: p.name || p.display_name || "",
      pid,
    });
    img.src = avatarUrl(avIdx);
    img.alt = p.name || "";
    tile.append(img);

    const localVideoTrack = isMe && camOn
      ? client?.getLocalStream?.()?.getVideoTracks?.().find(t => t.enabled && t.readyState === "live") || null
      : null;
    const stream = isMe
      ? getLocalPreviewStream(localVideoTrack)
      : (!p.video_muted ? remoteVideoByPid.get(pid) : null);
    if (stream && (isMe || hasLiveVideoTrack(stream))) {
      const v = getCachedVideoEl(pid, stream, "ml-tile-video");
      if (usedVideoKeys) usedVideoKeys.add(pid);
      tile.append(v);
    }
    if (p.audio_muted || p.muted) {
      const badge = el("span", "ml-tile-muted");
      badge.append(svgIcon("micOff"));
      tile.append(badge);
    }
    const tag = el("span", "ml-tile-tag");
    if (isMe) {
      if (micOn) {
        tag.append(createMicBarsEl(localMicLevel));
      } else {
        const offIcon = svgIcon("micOff");
        offIcon.setAttribute("class", "ml-tag-mic-off");
        offIcon.classList?.add?.("ml-tag-mic-off");
        tag.append(offIcon);
      }
    } else if (speakers.has(pid)) {
      const wIcon = svgIcon("wave");
      wIcon.setAttribute("class", "ml-wave-icon");
      wIcon.classList?.add?.("ml-wave-icon");
      tag.append(wIcon);
    }
    tag.append(document.createTextNode(p.name || p.display_name || w.member));
    tile.append(tag);
    return tile;
  }

  function stageStructKey() {
    const isMob = !!mobile.matches;
    const isHome = !!getRoom()?.isHome;
    const hasComma = roomHasComma(activeRoomId);
    const roomLabel = resolveActiveRoomName(activeRoomId);
    const partsKey = participants.map(p => {
      const pid = String(p.pid || p.id || "");
      return [
        pid,
        p.name || p.display_name || "",
        p.user_id || "",
        p.audio_muted || p.muted ? 1 : 0,
        p.video_muted ? 1 : 0,
        p.screen_sharing ? 1 : 0,
        remoteVideoByPid.has(pid) ? 1 : 0,
      ].join(":");
    }).join("|");
    return [
      inCall ? 1 : 0,
      collapsed ? 1 : 0,
      isMob ? 1 : 0,
      isHome ? 1 : 0,
      hasComma ? 1 : 0,
      roomLabel,
      guestMode ? 1 : 0,
      canModerate ? 1 : 0,
      connecting ? 1 : 0,
      myParticipantId,
      micOn ? 1 : 0,
      camOn ? 1 : 0,
      screenOn ? 1 : 0,
      remoteScreenStream ? 1 : 0,
      weakNet ? 1 : 0,
      migrating ? 1 : 0,
      reconnecting ? 1 : 0,
      connectionLost ? 1 : 0,
      audioBlocked ? 1 : 0,
      guestError,
      partsKey,
    ].join("\n");
  }

  function resumePausedVideos() {
    for (const v of videoElCache.values()) {
      if (v?.srcObject && v.paused) v.play?.().catch?.(() => {});
    }
  }

  function renderStageIfChanged() {
    if (!inCall || !stage) {
      renderStage();
      return;
    }
    if (stageStructKey() === lastStageKey) {
      syncSpeakerRings();
      resumePausedVideos();
      return;
    }
    renderStage();
  }

  function renderStage() {
    if (!inCall) {
      lastStageKey = "";
      closeHangMenu();
      stage?.remove();
      stage = null;
      timerEl = null;
      hangTriggerEl = null;
      clearVideoCache();
      return;
    }
    lastStageKey = stageStructKey();
    if (!stage) {
      stage = el("section", "ml-stage");
      stage.setAttribute("aria-label", w.inCall);
      if (headerBar && headerBar.nextSibling) headerBar.parentNode.insertBefore(stage, headerBar.nextSibling);
      else conversation?.prepend(stage);
    }
    const isMob = mobile.matches;
    const isHome = !!getRoom()?.isHome;
    const hasComma = roomHasComma(activeRoomId);
    const roomLabel = resolveActiveRoomName(activeRoomId);
    stage.className = "ml-stage" + (collapsed ? (" is-collapsed" + (isHome ? " is-floating-home" : "")) : isMob ? " is-fullscreen" : "");
    stage.replaceChildren();
    hangTriggerEl = null;
    const usedVideoKeys = new Set();
    const elapsed = formatDuration((Date.now() - callStartMs) / 1000);
    const activePeople = participants.length ? participants : [{ pid: "me", id: "me", name: myName() || w.me, avatarIdx: 0, audio_muted: !micOn, muted: !micOn }];

    const returnAndExpand = () => {
      const curId = getRoom()?.id || "";
      if (activeRoomId && (isHome || curId !== activeRoomId)) {
        onReturnToRoom(activeRoomId);
      }
      setCollapsed(false);
    };

    if (collapsed) {
      closeHangMenu();
      const left = el("button", "ml-collapsed-left");
      left.type = "button";
      left.title = w.returnToCall;
      left.setAttribute("aria-label", roomLabel ? w.inCallInRoom(roomLabel) : w.returnToCall);
      left.onclick = returnAndExpand;
      const face = el("img", "ml-collapsed-face");
      const firstPerson = activePeople[0];
      face.src = avatarUrl(avatarIdxFor({
        senderId: firstPerson.user_id || "",
        speaker: firstPerson.name || firstPerson.display_name || "",
        pid: firstPerson.pid || firstPerson.id || "",
      }));
      face.alt = firstPerson.name;
      const collapsedLabel = roomLabel ? w.inCallInRoom(roomLabel) : activePeople[0].name;
      if (connecting) {
        timerEl = null;
        left.append(el("span", "ml-status-pill", w.connecting), face, el("span", "ml-collapsed-name", collapsedLabel));
      } else {
        timerEl = el("span", "ml-timer", elapsed);
        left.append(timerEl, face, el("span", "ml-collapsed-name", collapsedLabel));
      }
      if (migrating) left.append(el("span", "ml-status-pill", w.migrating));
      const right = el("div", "ml-collapsed-right");
      const micBtn = el("button", "ml-ctrl ml-mic-ctrl" + (micOn ? "" : " is-muted"));
      micBtn.type = "button";
      micBtn.setAttribute("aria-label", w.mic);
      micBtn.append(svgIcon(micOn ? "mic" : "micOff"));
      applyMicButtonLevel(micBtn, micOn ? localMicLevel : 0, micOn);
      micBtn.onclick = () => toggleMic();
      const expBtn = el("button", "ml-ctrl", w.expand);
      expBtn.type = "button";
      expBtn.onclick = returnAndExpand;
      const hangBtn = el("button", "ml-ctrl is-danger", w.hangup);
      hangBtn.type = "button";
      hangBtn.onclick = () => leaveCall(false);
      right.append(micBtn, expBtn, hangBtn);
      stage.append(left, right);
      return;
    }

    const meta = el("div", "ml-meta");
    const mLeft = el("div", "ml-meta-left");
    if (isMob && !guestMode) {
      const down = el("button", "ml-collapse-icon");
      down.type = "button";
      down.setAttribute("aria-label", w.collapse);
      down.append(svgIcon("chevronDown"));
      down.onclick = () => setCollapsed(true);
      mLeft.append(down);
    }
    if (connecting) {
      timerEl = null;
      mLeft.append(el("span", "ml-status-pill", w.connecting));
    } else {
      timerEl = el("span", "ml-timer", elapsed);
      mLeft.append(timerEl);
    }
    if (migrating) mLeft.append(el("span", "ml-status-pill", w.migrating));
    if (weakNet) mLeft.append(el("span", "ml-weak-pill", w.weakNet));
    const mRight = el("div", "ml-meta-right");
    if (!connecting) mRight.append(el("span", "ml-count", w.peopleInCall(activePeople.length)));
    meta.append(mLeft, mRight);
    stage.append(meta);

    if (hasComma) {
      const cb = el("div", "ml-comma-banner", w.commaDisclosure);
      cb.setAttribute("role", "note");
      stage.append(cb);
    }

    if (audioBlocked) {
      const ab = el("button", "ml-audio-resume", w.audioBlocked);
      ab.type = "button";
      ab.onclick = resumeRemoteAudio;
      stage.append(ab);
    }
    if (reconnecting) {
      const rb = el("div", "ml-reconnect-banner", w.reconnecting);
      rb.setAttribute("role", "status");
      stage.append(rb);
    }
    if (connectionLost) {
      const lost = el("div", "ml-guest-banner ml-lost-banner");
      lost.setAttribute("role", "alert");
      const actions = el("div", "ml-lost-actions");
      const retryBtn = el("button", "ml-ctrl is-on", w.retry);
      retryBtn.type = "button";
      retryBtn.onclick = () => {
        connectionLost = false;
        reconnecting = true;
        renderStage();
        client?.retryReconnect?.();
      };
      const leaveBtn = el("button", "ml-ctrl is-danger", w.hangup);
      leaveBtn.type = "button";
      leaveBtn.onclick = () => leaveCall(false);
      actions.append(retryBtn, leaveBtn);
      lost.append(el("span", "", w.connectionLost), actions);
      stage.append(lost);
    }
    if (guestError) {
      stage.append(el("div", "ml-guest-banner", guestError));
    }

    const body = el("div", "ml-body");
    const main = el("div", "ml-main-area");
    const showShare = screenOn || !!remoteScreenStream;
    if (showShare) {
      const sw = el("div", "ml-share-wrap");
      const activeShare = remoteScreenStream || (screenOn ? (screenStream || client?.getScreenStream?.() || null) : null);
      if (activeShare) {
        const video = getCachedVideoEl("screen", activeShare, "ml-share-video");
        usedVideoKeys.add("screen");
        sw.append(video);
      } else {
        sw.append(el("div", "ml-share-placeholder", w.sharing));
      }
      const pip = el("div", "ml-pip-row");
      for (const p of activePeople.slice(0, 2)) pip.append(renderTile(p, true, usedVideoKeys));
      sw.append(pip);
      main.append(sw);
    } else {
      const gridCls = activePeople.length === 2 ? " is-pair" : activePeople.length === 3 ? " is-trio" : "";
      const grid = el("div", "ml-grid" + gridCls);
      for (const p of activePeople) grid.append(renderTile(p, false, usedVideoKeys));
      main.append(grid);
    }

    const controls = el("div", "ml-controls");
    const addCtrl = (label, iconName, cls, onClick) => {
      const b = el("button", "ml-ctrl" + (cls ? " " + cls : ""));
      b.type = "button";
      b.setAttribute("aria-label", label);
      b.title = label;
      b.append(svgIcon(iconName), el("span", "", label));
      b.onclick = onClick;
      controls.append(b);
      return b;
    };
    const micBtn = addCtrl(w.mic, micOn ? "mic" : "micOff", "ml-mic-ctrl" + (micOn ? "" : " is-muted"), toggleMic);
    applyMicButtonLevel(micBtn, micOn ? localMicLevel : 0, micOn);
    addCtrl(w.cam, camOn ? "video" : "camOff", camOn ? "is-on" : "", async () => {
      const gen = sessionGen;
      const op = ++camToggleSeq;
      const targetClient = client;
      await targetClient?.setCamera(!camOn);
      if (gen !== sessionGen || !inCall || client !== targetClient || op !== camToggleSeq) return;
      camOn = !!targetClient?.getState?.()?.camOn;
      renderStage();
    });
    if (typeof globalThis.navigator?.mediaDevices?.getDisplayMedia === "function" || screenOn) {
      addCtrl(screenOn ? w.sharing : w.share, "share", screenOn ? "is-on" : "", async () => {
        const gen = sessionGen;
        const op = ++screenToggleSeq;
        const targetClient = client;
        const s = await targetClient?.toggleScreenShare().catch(() => null);
        if (gen !== sessionGen || !inCall || client !== targetClient || op !== screenToggleSeq) {
          stopAllTracks(s);
          return;
        }
        const st = targetClient?.getState?.();
        screenOn = !!(s && st?.screenOn !== false);
        screenStream = screenOn ? s : null;
        renderStage();
      });
    }
    if (!isMob && !guestMode) {
      addCtrl(w.collapse, "chevronUp", "", () => setCollapsed(true));
    }
    if (!guestMode && canModerate) {
      const wrap = el("div", "ml-hang-wrap");
      const hangBtn = el("button", "ml-ctrl is-danger ml-hang-trigger");
      hangBtn.type = "button";
      hangBtn.setAttribute("aria-label", w.hangup);
      hangBtn.setAttribute("aria-haspopup", "menu");
      hangBtn.setAttribute("aria-expanded", String(!!hangMenu));
      hangBtn.title = w.hangup;
      hangBtn.append(svgIcon("phoneOff"), el("span", "", w.hangup), svgIcon("chevronUp", "ml-hang-chevron"));
      hangTriggerEl = hangBtn;
      hangBtn.onclick = ev => {
        ev?.stopPropagation?.();
        if (hangMenu) {
          closeHangMenu();
          return;
        }
        const menu = el("div", "ml-hang-menu");
        menu.setAttribute("role", "menu");
        const leaveItem = el("button", "ml-hang-item", w.leaveOnly);
        leaveItem.type = "button";
        leaveItem.setAttribute("role", "menuitem");
        leaveItem.onclick = () => { closeHangMenu(); leaveCall(false); };
        const endItem = el("button", "ml-hang-item is-danger", w.endForAll);
        endItem.type = "button";
        endItem.setAttribute("role", "menuitem");
        endItem.onclick = () => { closeHangMenu(); leaveCall(true); };
        menu.append(leaveItem, endItem);
        // Mount menu onto root (position: fixed) so stage.replaceChildren() never destroys it.
        root.append(menu);
        hangMenu = menu;
        positionHangMenu(hangTriggerEl || hangBtn);
        hangBtn.setAttribute("aria-expanded", "true");
        const onDoc = e => {
          const target = e?.target;
          if (hangMenu && !hangMenu.contains?.(target) && !hangTriggerEl?.contains?.(target)) {
            closeHangMenu();
          }
        };
        const onKey = e => {
          if (e.key === "Escape") {
            closeHangMenu();
          }
        };
        const onReposition = () => {
          if (hangMenu && hangTriggerEl) positionHangMenu(hangTriggerEl);
        };
        document.addEventListener("pointerdown", onDoc, true);
        document.addEventListener("keydown", onKey, true);
        if (typeof window !== "undefined" && window.addEventListener) {
          window.addEventListener("resize", onReposition);
          window.addEventListener("scroll", onReposition, true);
        }
        hangOutsideOff = () => {
          document.removeEventListener("pointerdown", onDoc, true);
          document.removeEventListener("keydown", onKey, true);
          if (typeof window !== "undefined" && window.removeEventListener) {
            window.removeEventListener("resize", onReposition);
            window.removeEventListener("scroll", onReposition, true);
          }
        };
      };
      wrap.append(hangBtn);
      controls.append(wrap);
    } else {
      closeHangMenu();
      addCtrl(w.hangup, "phoneOff", "is-danger", () => leaveCall(false));
    }
    main.append(controls);
    body.append(main);
    stage.append(body);
    clearVideoCache(usedVideoKeys);
    for (const key of usedVideoKeys) {
      const v = videoElCache.get(key);
      if (v?.srcObject && v.paused) v.play?.().catch?.(() => {});
    }
    if (hangMenu && hangTriggerEl) positionHangMenu(hangTriggerEl);
  }

  function hasLiveLocalAudioTrack() {
    const tracks = client?.getLocalStream?.()?.getAudioTracks?.();
    if (!Array.isArray(tracks) || tracks.length === 0) return false;
    return tracks.some(t => t && t.readyState !== "ended");
  }

  async function toggleMic() {
    if (!micOn && !hasLiveLocalAudioTrack()) {
      micOn = true;
      client?.setMic(true);
      renderStage();
      syncLocalMicMeter();
      await startLocalAudio(sessionGen, false);
      return;
    }
    micOn = !micOn;
    client?.setMic(micOn);
    renderStage();
    syncLocalMicMeter();
  }

  function wireClientCallbacks(gen, roomId, allowSendStarted = true) {
    return createMeetingClient({
      initialMicOn: micOn,
      onConnected: (info = {}) => {
        if (gen !== sessionGen) return;
        connecting = false;
        const myPid = String(myParticipantId || "");
        const humanRemoteCount = Array.isArray(info?.participants)
          ? info.participants.filter(p => p?.pid && (!myPid || p.pid !== myPid) && !isCommaParticipant(p)).length
          : (typeof info?.remoteParticipantsCount === "number" && Number.isFinite(info.remoteParticipantsCount)
            ? info.remoteParticipantsCount
            : null);
        const aloneInRoom = humanRemoteCount === 0;
        const firstCreatorJoin = !startedCallIds.has(callId) && !joinedExistingCall && (humanRemoteCount === null || humanRemoteCount === 0);
        const lastLeftAt = lastLeftAtByCallId.get(callId);
        const rejoinedAfterCooldown = typeof lastLeftAt === "number" && (Date.now() - lastLeftAt >= STARTED_REJOIN_COOLDOWN_MS);
        if (allowSendStarted && !startedSent && !guestMode && roomId && callId && (firstCreatorJoin || aloneInRoom || rejoinedAfterCooldown)) {
          startedSent = true;
          markStartedCallId(callId);
          lastLeftAtByCallId.delete(callId);
          const startedBody = buildMeetingLifecycleBody({
            kind: "started",
            callId,
            aiTranscribing: roomHasComma(roomId),
          });
          sendMeetingEvent(roomId, makeClientTag(), startedBody);
        }
      },
      onRemoteAudio: (stream, _track, opts) => {
        if (gen !== sessionGen || typeof Audio !== "function") return;
        if (opts?.replace) {
          for (const prev of remoteAudioEls) {
            try { prev.pause?.(); prev.srcObject = null; prev.remove?.(); } catch {}
          }
          remoteAudioEls = [];
        }
        const audio = document.createElement("audio");
        audio.autoplay = true;
        audio.hidden = true;
        audio.setAttribute("aria-hidden", "true");
        audio.dataset.mlRemoteAudio = "1";
        audio.srcObject = stream;
        root.append?.(audio);
        remoteAudioEls.push(audio);
        audio.play?.().catch?.(() => {
          audioBlocked = true;
          renderStage();
        });
      },
      onRemoteSlots: ({ videoByPid, screenStream: nextScreen }) => {
        if (gen !== sessionGen) return;
        const nextMap = videoByPid instanceof Map ? videoByPid : new Map();
        const nextScr = nextScreen || null;
        let changed = nextScr !== remoteScreenStream || nextMap.size !== remoteVideoByPid.size;
        if (!changed) {
          for (const [k, v] of nextMap) {
            if (remoteVideoByPid.get(k) !== v) { changed = true; break; }
          }
        }
        if (!changed) {
          resumePausedVideos();
          return;
        }
        remoteVideoByPid = new Map(nextMap);
        remoteScreenStream = nextScr;
        renderStage();
      },
      onSpeakers: nextSet => {
        if (gen !== sessionGen) return;
        speakers = nextSet instanceof Set ? nextSet : new Set(nextSet || []);
        syncSpeakerRings();
      },
      onState: st => {
        if (gen !== sessionGen) return;
        weakNet = !!st.weakNet;
        migrating = !!st.migrating;
        reconnecting = !!st.reconnecting;
        if (st.reconnectFailed) {
          connecting = false;
          connectionLost = true;
          reconnecting = false;
          stopRemoteAudio();
          remoteVideoByPid.clear();
          remoteScreenStream = null;
          clearVideoCache();
        } else if (st.connected && !reconnecting) {
          connecting = false;
          connectionLost = false;
        }
        if (typeof st.screenOn === "boolean") {
          screenOn = st.screenOn;
          if (!screenOn) screenStream = null;
        }
        if (typeof st.micOn === "boolean") {
          micOn = st.micOn;
        }
        if (typeof st.camOn === "boolean") {
          camOn = st.camOn;
        }
        if (Array.isArray(st.participants)) participants = st.participants;
        speakers = new Set(st.speakers || []);
        renderStageIfChanged();
        syncLocalMicMeter();
      },
      onEnded: reason => {
        if (gen !== sessionGen) return;
        if (reason === "auth_expired" || reason === "ticket_expired") {
          failAndTeardownCall(guestMode ? w.guestExpired : w.connectionLost);
        } else {
          leaveCall(false);
        }
      },
      onError: err => {
        if (gen !== sessionGen) return;
        const savedGuestToken = lastGuestToken;
        const wasGuest = guestMode;
        const retryFn = wasGuest && savedGuestToken
          ? () => redeemAndJoin(savedGuestToken)
          : (roomId ? () => beginCall(roomId) : null);
        if (err === "ticket_expired") failAndTeardownCall(w.guestExpired);
        else if (err === "no_pop" || err === "ws_unavailable") failAndTeardownCall(wasGuest ? w.guestExpired : w.callFailed, !wasGuest && retryFn ? { onRetry: retryFn } : null);
        else if (err === "connection_lost") failAndTeardownCall(w.connectionLost, retryFn ? { onRetry: retryFn } : null);
        else renderStage();
      },
      refreshTicket: guestMode ? null : async (expectedCallId) => {
        const expected = String(expectedCallId || callId || "");
        if (!expected) {
          const err = new Error("missing_call_id");
          err.terminal = true;
          throw err;
        }
        const r2 = await meetingRequest(roomId, "join", JSON.stringify({
          display_name: myName() || w.member,
          expected_call_id: expected,
        }));
        if (!r2?.ok) {
          const err = new Error("refresh_failed");
          err.status = Number(r2?.status) || 0;
          err.terminal = err.status === 401 || err.status === 403 || err.status === 404 || err.status === 409 || err.status === 410;
          throw err;
        }
        let next = null;
        try {
          next = JSON.parse(r2.body || "{}");
        } catch {
          const err = new Error("invalid_refresh_body");
          err.terminal = true;
          throw err;
        }
        if (!next || typeof next !== "object" || !next.call_id || next.call_id !== expected) {
          const err = new Error("call_mismatch");
          err.code = "call_mismatch";
          err.terminal = true;
          throw err;
        }
        return next;
      },
    });
  }

  async function beginCall(roomId) {
    closePopover();
    clearNotice();
    const myGen = ++sessionGen;
    stopMediaAndTimer();
    const existingMeeting = roomMeetings.get(roomId);
    const expectedCallId = existingMeeting?.call_id ? String(existingMeeting.call_id) : "";
    joinedExistingCall = !!expectedCallId;
    activeRoomId = roomId;
    activeRoomName = resolveActiveRoomName(roomId);
    guestMode = false;
    lastGuestToken = "";
    canModerate = false;
    guestError = "";
    connecting = true;
    reconnecting = false;
    connectionLost = false;
    startedSent = false;
    myParticipantId = "";
    callId = "";
    callStartMs = Date.now();
    camOn = false;
    screenOn = false;
    camToggleSeq++;
    screenToggleSeq++;
    collapsed = false;
    participants = [];
    speakers = new Set();
    setInCall(true);
    client = wireClientCallbacks(myGen, roomId, true);
    renderStage();

    // Start mic capture in parallel with any pending /meeting/end and POST /meeting/join.
    startLocalAudio(myGen, false);

    try {
      const pendingEnd = pendingEndPromises.get(roomId);
      if (pendingEnd) {
        try { await pendingEnd; } catch {}
        if (myGen !== sessionGen) return;
      }
      const joinPayload = { display_name: myName() || w.member };
      if (expectedCallId) joinPayload.expected_call_id = expectedCallId;
      const res = await meetingRequest(roomId, "join", JSON.stringify(joinPayload));
      if (myGen !== sessionGen) return;
      if (!res?.ok) {
        if (expectedCallId && Number(res?.status) === 409) {
          markEndedCallId(expectedCallId);
          if (roomMeetings.get(roomId)?.call_id === expectedCallId) {
            roomMeetings.delete(roomId);
            authoritativeMeetings.add(roomId);
            onRoomMeetingChange(roomId, null);
          }
          failAndTeardownCall(w.callFailed);
          return;
        }
        failAndTeardownCall(w.callFailed, { onRetry: () => beginCall(roomId) });
        return;
      }
      const session = JSON.parse(res.body || "{}");
      myParticipantId = String(session.participant_id || "");
      callId = session.call_id || `call-${Date.now()}`;
      callStartMs = session.started_at_ms || Date.now();
      const myRoot = getMyRootId();
      const room = getRoom();
      const fallbackCanModerate =
        (!!myRoot && session.host_root_id === myRoot) ||
        (!session.host_root_id && !!room?.madeByMe);
      canModerate = typeof session?.can_moderate === "boolean"
        ? session.can_moderate
        : fallbackCanModerate;
      const info = { call_id: callId, started_at_ms: callStartMs };
      roomMeetings.set(roomId, info);
      authoritativeMeetings.add(roomId);
      onRoomMeetingChange(roomId, info);
      activeRoomName = resolveActiveRoomName(roomId);
      connecting = false;
      renderStage();
      timerHandle = setInterval(updateTimerOnly, 1000);
      if (myGen !== sessionGen) return;
      const ok = await client.connect(session);
      if (myGen !== sessionGen) return;
      if (!ok) failAndTeardownCall(w.callFailed, { onRetry: () => beginCall(roomId) });
    } catch {
      if (myGen !== sessionGen) return;
      failAndTeardownCall(w.callFailed, { onRetry: () => beginCall(roomId) });
    }
  }

  async function redeemAndJoin(token) {
    closePopover();
    clearNotice();
    const myGen = ++sessionGen;
    stopMediaAndTimer();
    guestMode = true;
    lastGuestToken = String(token || "");
    joinedExistingCall = true;
    canModerate = false;
    guestError = "";
    connecting = true;
    reconnecting = false;
    connectionLost = false;
    activeRoomId = "";
    activeRoomName = "";
    startedSent = false;
    myParticipantId = "";
    callId = "";
    callStartMs = Date.now();
    camOn = false;
    screenOn = false;
    camToggleSeq++;
    screenToggleSeq++;
    collapsed = false;
    participants = [];
    speakers = new Set();
    setInCall(true);
    client = wireClientCallbacks(myGen, "", false);
    renderStage();
    try {
      const session = await redeemMeetingHandoff(token);
      if (myGen !== sessionGen) return;
      if (!session || typeof session !== "object" || !session.ticket) {
        failAndTeardownCall(w.guestExpired);
        return;
      }
      myParticipantId = String(session.participant_id || "");
      callId = session.call_id || `call-${Date.now()}`;
      callStartMs = Date.now();
      connecting = false;
      renderStage();
      timerHandle = setInterval(updateTimerOnly, 1000);
      // Only request microphone access AFTER the handoff token is verified.
      startLocalAudio(myGen, false);
      if (myGen !== sessionGen) return;
      const ok = await client.connect(session);
      if (myGen !== sessionGen) return;
      if (!ok) failAndTeardownCall(w.guestExpired);
    } catch (err) {
      if (myGen !== sessionGen) return;
      const status = Number(err?.status) || 0;
      if (status === 404 || status === 410 || status === 401 || status === 403) {
        failAndTeardownCall(w.guestExpired);
      } else {
        failAndTeardownCall(w.guestNetworkFailed, { onRetry: () => redeemAndJoin(token) });
      }
    }
  }

  async function leaveCall(endForAll = false) {
    const rid = activeRoomId;
    const cid = callId;
    const dur = Math.max(0, Math.floor((Date.now() - callStartMs) / 1000));
    const wasGuest = guestMode;
    const wasModerator = canModerate;
    const shouldEndForAll = !!(endForAll && !wasGuest && wasModerator && rid && cid);
    const hadComma = roomHasComma(rid);

    // Tear down local media, SFU connection, and UI immediately (< 16ms perceived hangup).
    if (cid) markLastLeftAt(cid, Date.now());
    sessionGen++;
    camToggleSeq++;
    screenToggleSeq++;
    stopMediaAndTimer();
    activeRoomId = "";
    activeRoomName = "";
    callId = "";
    myParticipantId = "";
    joinedExistingCall = false;
    canModerate = false;
    guestMode = false;
    lastGuestToken = "";
    guestError = "";
    connecting = false;
    reconnecting = false;
    connectionLost = false;
    camOn = false;
    screenOn = false;
    collapsed = false;
    participants = [];
    speakers = new Set();
    if (shouldEndForAll) {
      markEndedCallId(cid);
      roomMeetings.delete(rid);
      authoritativeMeetings.add(rid);
      onRoomMeetingChange(rid, null);
    }
    setInCall(false);
    renderStage();

    if (shouldEndForAll) {
      const myClearGen = clearGen;
      const prevEnd = pendingEndPromises.get(rid);
      const endPromise = (async () => {
        if (prevEnd) {
          try { await prevEnd; } catch {}
        }
        try {
          const res = await meetingRequest(rid, "end", JSON.stringify({ call_id: cid }));
          if (!res?.ok) {
            if (myClearGen === clearGen) showNotice(w.endFailed);
            return false;
          }
          if (myClearGen === clearGen) {
            const endedBody = buildMeetingLifecycleBody({
              kind: "ended",
              callId: cid,
              durationSec: dur,
              aiTranscribing: hadComma,
            });
            sendMeetingEvent(rid, makeClientTag(), endedBody);
          }
          return true;
        } catch {
          if (myClearGen === clearGen) showNotice(w.endFailed);
          return false;
        }
      })();
      pendingEndPromises.set(rid, endPromise);
      endPromise.finally(() => {
        if (pendingEndPromises.get(rid) === endPromise) {
          pendingEndPromises.delete(rid);
        }
      });
    }
    return true;
  }

  function openEntryPopover(intent = null) {
    if (popover) { closePopover(); return; }
    const r = getRoom();
    if (!r?.id || inCall) return;
    if (intent && intent.roomId && intent.roomId !== r.id) return;
    const activeInfo = roomMeetings.get(r.id);
    const needsJoinConfirm = !!(
      activeInfo &&
      intent &&
      (intent.wasActive === false || (intent.activeCallId && intent.activeCallId !== activeInfo.call_id))
    );
    if (activeInfo && !needsJoinConfirm) {
      beginCall(r.id);
      return;
    }
    popover = el("div", "ml-popover");
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", needsJoinConfirm ? w.joinOngoingTitle : w.callTitle);
    popover.append(el("h3", "ml-popover-title", needsJoinConfirm ? w.joinOngoingTitle : w.callTitle));
    popover.append(el("p", "ml-popover-desc", needsJoinConfirm ? w.joinOngoingDesc : w.callDisclosure));
    if (roomHasComma(r.id)) {
      popover.append(el("p", "ml-popover-comma", w.commaDisclosure));
    }
    const go = el("button", "ml-primary-pill", needsJoinConfirm ? w.joinCall : w.beginCall);
    go.type = "button";
    go.onclick = () => beginCall(r.id);
    popover.append(go);
    root.append(popover);
    popoverRoomId = r.id;
    const onDoc = e => {
      const target = e?.target;
      const callBtn = document.getElementById?.("ml-call-btn") || root?.querySelector?.("#ml-call-btn");
      if (popover && !popover.contains?.(target) && !callBtn?.contains?.(target)) {
        closePopover();
      }
    };
    const onKey = e => {
      if (e.key === "Escape") closePopover();
    };
    document.addEventListener?.("pointerdown", onDoc, true);
    document.addEventListener?.("keydown", onKey, true);
    popoverOutsideOff = () => {
      document.removeEventListener?.("pointerdown", onDoc, true);
      document.removeEventListener?.("keydown", onKey, true);
    };
  }

  return {
    syncRoom() {
      if (popover && getRoom()?.id !== popoverRoomId) closePopover();
      if (inCall && getRoom()?.isHome && !collapsed) {
        collapsed = true;
      }
      if (inCall) renderStageIfChanged();
      notifyCallState();
    },
    collapseForHome() {
      if (!inCall) return;
      collapsed = true;
      notifyCallState();
      renderStage();
    },
    collapseStage() {
      if (!inCall) return;
      collapsed = true;
      notifyCallState();
      renderStage();
    },
    setChannelMeeting(channelId, info) {
      if (!channelId) return;
      const prev = roomMeetings.get(channelId);
      if (prev?.call_id && prev.call_id !== info?.call_id) {
        markEndedCallId(prev.call_id);
      }
      authoritativeMeetings.add(channelId);
      if (info && info.call_id) {
        roomMeetings.set(channelId, info);
        onRoomMeetingChange(channelId, info);
      } else {
        roomMeetings.delete(channelId);
        onRoomMeetingChange(channelId, null);
      }
    },
    clearMeetings() {
      clearGen++;
      closePopover();
      clearNotice();
      roomMeetings.clear();
      authoritativeMeetings.clear();
      startedCallIds.clear();
      endedCallIds.clear();
      lastLeftAtByCallId.clear();
    },
    receiveMeetingEvent(channelId, _seq, _senderId, _speaker, _fromMe, sentAtMs, bodyJson) {
      const ev = parseMeetingEventBody(bodyJson);
      if (!ev) return;
      if (ev.kind === "started") {
        markStartedCallId(ev.call_id);
        if (endedCallIds.has(ev.call_id)) return;
        const cur = roomMeetings.get(channelId);
        if (authoritativeMeetings.has(channelId) && cur?.call_id !== ev.call_id) return;
        const info = { call_id: ev.call_id, started_at_ms: sentAtMs };
        roomMeetings.set(channelId, info);
        onRoomMeetingChange(channelId, info);
      } else if (ev.kind === "ended") {
        if (ev.call_id) {
          markEndedCallId(ev.call_id);
          lastLeftAtByCallId.delete(ev.call_id);
        }
        const cur = roomMeetings.get(channelId);
        if (!cur || !ev.call_id || cur.call_id === ev.call_id) {
          roomMeetings.delete(channelId);
          onRoomMeetingChange(channelId, null);
        }
        if (inCall && channelId === activeRoomId && (!ev.call_id || ev.call_id === callId)) {
          leaveCall(false);
        }
      }
      // Silently ignore external/historical `transcript` and `minutes_request` events.
    },
    openEntryPopover,
    redeemAndJoin,
    joinRoomCall: roomId => beginCall(roomId),
    leaveCall,
    getState: () => ({ inCall, collapsed, connecting, micOn, camOn, screenOn, activeRoomId, callId }),
  };
}

export function roomHasComma(r, roomAIsFn, w) {
  if (!r) return false;
  for (const l of r.links.values()) {
    if (l.is_app_link || l.visible === false || l.state !== "Connected") continue;
    if (/comma/i.test(`${l.label || ""} ${l.agent_label || ""}`)) return true;
  }
  const ais = roomAIsFn(r, w);
  return [...ais.mine, ...ais.theirs].some(ai => /comma/i.test(`${ai.label || ""} ${ai.product || ""}`));
}

export function resolveMeetingAvatarIdx({ fromMe = false, senderId = "", speaker = "", pid = "", currentRoom, w, myName, myAvatar, peerNameFn, peerAvatarFn, fallbackAvatar } = {}) {
  const normSpeaker = String(speaker || "").trim();
  const myDisp = String(myName || "").trim();
  if (fromMe || (myDisp && normSpeaker && normSpeaker === myDisp)) return myAvatar ?? 0;
  const peerDisp = currentRoom ? String(peerNameFn(currentRoom, w) || "").trim() : "";
  if (
    currentRoom?.channel?.peer_user_id &&
    ((senderId && senderId === currentRoom.channel.peer_user_id) || (peerDisp && normSpeaker && normSpeaker === peerDisp))
  ) {
    return peerAvatarFn(currentRoom);
  }
  return fallbackAvatar(normSpeaker || String(senderId || pid || "guest"));
}

export function mountMeetingBridge({
  root,
  assets,
  lang,
  w,
  state,
  roomAIs,
  roomName,
  peerName,
  peerAvatar,
  avatarFor,
  getCurrentAvatar,
  writable,
  isHome,
  onReturnToRoom,
  initialMeetings,
  initialAuthoritative,
  eventBuffer,
  onRoomMeetingChange,
  onInCallChange,
  sendMeetingEvent,
  meetingRequest,
}) {
  const ui = mountMeeting({
    root,
    assets,
    lang,
    resolveAvatarIdx: info =>
      resolveMeetingAvatarIdx({
        ...info,
        currentRoom: state.current,
        w,
        myName: state.name,
        myAvatar: getCurrentAvatar(),
        peerNameFn: peerName,
        peerAvatarFn: peerAvatar,
        fallbackAvatar: avatarFor,
      }),
    getRoom: () => {
      const r = state.current;
      return r?.id
        ? {
            id: r.id,
            name: roomName(r, w),
            writable: writable(r),
            madeByMe: !!r.channel?.made_by_me,
            hasComma: roomHasComma(r, roomAIs, w),
            isHome: isHome(),
          }
        : { id: "", name: "", writable: false, madeByMe: false, hasComma: false, isHome: isHome() };
    },
    getRoomName: id => {
      const r = state.rooms.get(id);
      return r ? roomName(r, w) : "";
    },
    onReturnToRoom,
    getMyRootId: () => state.me?.root_id || "",
    myName: () => state.name || "",
    initialMeetings,
    initialAuthoritative,
    onRoomMeetingChange,
    onInCallChange,
    sendMeetingEvent,
    meetingRequest,
  });
  for (const [, list] of eventBuffer) {
    for (const args of list) ui.receiveMeetingEvent(...args);
  }
  eventBuffer.clear();
  return ui;
}
