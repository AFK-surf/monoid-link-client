// Lazy-loaded monoid.link Meeting Phase 1 module (WebRTC, VAD, call stage, transcript drawer).
// Zero static imports from early.mjs / boot.mjs / chat.mjs / first.mjs.
// Main-thread VAD uses AudioContext + AnalyserNode + MediaRecorder (strictly compatible with worker-src 'none').

const CONTROL_CHARS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/;
const CALL_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

export const MAX_TRANSCRIPT_AUDIO_BYTES = 512 * 1024;
export const DEFAULT_VAD_SILENCE_MS = 800;
export const DEFAULT_VAD_MAX_SPEECH_MS = 11000;
export const DEFAULT_VAD_RMS_THRESHOLD = 0.018;

const WORDS = {
  zh: {
    startCall: "发起通话",
    joinCall: "加入通话",
    callTitle: "发起通话",
    callDisclosure: "音视频经服务端加密转发，默认不录音录像。聊天文字与会议纪要保持端到端加密。",
    aiListenToggle: "同时开启 AI 听会纪要",
    beginCall: "开始通话",
    aiListening: "AI 听会中",
    peopleInCall: n => `${n} 人在会`,
    weakNet: "弱网",
    migrating: "正在切换节点",
    mic: "麦克风",
    cam: "摄像头",
    share: "共享屏幕",
    sharing: "共享中",
    transcript: "逐字稿",
    collapse: "收起",
    expand: "展开",
    hangup: "挂断",
    endAll: "结束通话",
    drawerTitle: "实时字幕与逐字稿",
    mobileDrawerTitle: "实时逐字稿",
    onlyMic: "仅开麦",
    genMinutes: "生成阶段纪要",
    noTranscript: "发言后会在这里显示实时逐字稿",
    noAiHint: "房间里还没有 AI",
    addAi: "拉入 AI",
    guestExpired: "通话链接已失效，请回原应用重新点击「加入通话」",
    guestConnecting: "正在进入通话",
    joining: "正在连接通话",
    callFailed: "暂时无法建立通话",
    inCall: "正在通话",
  },
  "zh-Hant": {
    startCall: "發起通話",
    joinCall: "加入通話",
    callTitle: "發起通話",
    callDisclosure: "音視訊經伺服端加密轉發，預設不錄音錄影。聊天文字與會議紀要維持端對端加密。",
    aiListenToggle: "同時開啟 AI 聽會紀要",
    beginCall: "開始通話",
    aiListening: "AI 聽會中",
    peopleInCall: n => `${n} 人在會`,
    weakNet: "弱網",
    migrating: "正在切換節點",
    mic: "麥克風",
    cam: "攝影機",
    share: "共享螢幕",
    sharing: "共享中",
    transcript: "逐字稿",
    collapse: "收起",
    expand: "展開",
    hangup: "掛斷",
    endAll: "結束通話",
    drawerTitle: "即時字幕與逐字稿",
    mobileDrawerTitle: "即時逐字稿",
    onlyMic: "僅開麥",
    genMinutes: "產生階段紀要",
    noTranscript: "發言後會在這裡顯示即時逐字稿",
    noAiHint: "房間裡還沒有 AI",
    addAi: "拉入 AI",
    guestExpired: "通話連結已失效，請回原應用重新點擊「加入通話」",
    guestConnecting: "正在進入通話",
    joining: "正在連接通話",
    callFailed: "暫時無法建立通話",
    inCall: "正在通話",
  },
  en: {
    startCall: "Start call",
    joinCall: "Join call",
    callTitle: "Start call",
    callDisclosure: "Media relays encrypted through the server and is never recorded by default. Chat text and minutes stay end-to-end encrypted.",
    aiListenToggle: "Enable AI meeting notes",
    beginCall: "Start call",
    aiListening: "AI listening",
    peopleInCall: n => `${n} in call`,
    weakNet: "Poor network",
    migrating: "Switching relay",
    mic: "Mic",
    cam: "Camera",
    share: "Share",
    sharing: "Sharing",
    transcript: "Transcript",
    collapse: "Collapse",
    expand: "Expand",
    hangup: "Leave",
    endAll: "End call",
    drawerTitle: "Live captions and transcript",
    mobileDrawerTitle: "Live transcript",
    onlyMic: "Mic only",
    genMinutes: "Draft minutes",
    noTranscript: "Transcript entries appear here when someone speaks",
    noAiHint: "No AI in this room yet",
    addAi: "Add AI",
    guestExpired: "This call link expired. Re-open Join call in the app.",
    guestConnecting: "Joining call",
    joining: "Connecting",
    callFailed: "Unable to connect call",
    inCall: "In call",
  },
  ja: {
    startCall: "通話を開始",
    joinCall: "通話に参加",
    callTitle: "通話を開始",
    callDisclosure: "音声・映像はサーバー経由で暗号化中継され、既定で録音されません。テキストと議事録は E2E 暗号化されます。",
    aiListenToggle: "AI 議事録を有効にする",
    beginCall: "開始する",
    aiListening: "AI 聴取中",
    peopleInCall: n => `${n} 人参加中`,
    weakNet: "回線不安定",
    migrating: "ノード切替中",
    mic: "マイク",
    cam: "カメラ",
    share: "画面共有",
    sharing: "共有中",
    transcript: "文字起こし",
    collapse: "折りたたむ",
    expand: "展開",
    hangup: "退出",
    endAll: "通話を終了",
    drawerTitle: "リアルタイム字幕と文字起こし",
    mobileDrawerTitle: "文字起こし",
    onlyMic: "マイクのみ",
    genMinutes: "中間議事録を作成",
    noTranscript: "発言するとここに文字起こしが表示されます",
    noAiHint: "このルームに AI がいません",
    addAi: "AI を追加",
    guestExpired: "通話リンクの有効期限が切れました。アプリから再度開いてください。",
    guestConnecting: "通話に参加しています",
    joining: "接続中",
    callFailed: "通話に接続できません",
    inCall: "通話中",
  },
  ko: {
    startCall: "통화 시작",
    joinCall: "통화 참여",
    callTitle: "통화 시작",
    callDisclosure: "미디어는 서버를 통해 암호화 중계되며 기본으로 녹화되지 않습니다. 텍스트와 회의록은 종단간 암호화됩니다.",
    aiListenToggle: "AI 회의록 함께 켜기",
    beginCall: "통화 시작",
    aiListening: "AI 청취 중",
    peopleInCall: n => `${n}명 참여 중`,
    weakNet: "네트워크 약함",
    migrating: "노드 전환 중",
    mic: "마이크",
    cam: "카메라",
    share: "화면 공유",
    sharing: "공유 중",
    transcript: "자막",
    collapse: "접기",
    expand: "펼치기",
    hangup: "나가기",
    endAll: "통화 종료",
    drawerTitle: "실시간 자막 및 스크립트",
    mobileDrawerTitle: "실시간 자막",
    onlyMic: "마이크만",
    genMinutes: "중간 회의록 생성",
    noTranscript: "말하면 여기에 실시간 자막이 표시됩니다",
    noAiHint: "이 방에 AI가 없습니다",
    addAi: "AI 추가",
    guestExpired: "통화 링크가 만료되었습니다. 앱에서 다시 열어 주세요.",
    guestConnecting: "통화에 연결 중",
    joining: "연결 중",
    callFailed: "통화를 연결할 수 없습니다",
    inCall: "통화 중",
  },
};

function wordsFor(lang) {
  return WORDS[lang] || WORDS.zh;
}

const ICONS = {
  video: "M15 10l4.55-2.28A1 1 0 0 1 21 8.62v6.76a1 1 0 0 1-1.45.9L15 14v-4ZM5 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z",
  mic: "M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8",
  micOff: "M1 1l22 22M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23M12 19v4M8 23h8",
  camOff: "M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5.66 0H14a2 2 0 0 1 2 2v3.34l1 1L23 7v10M1 1l22 22",
  share: "M13 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3M8 21h8M12 17v4M17 8l5-5m0 0h-5m5 0v5",
  transcript: "M4 6h16M4 12h12M4 18h8",
  chevronDown: "M6 9l6 6 6-6",
  phoneOff: "M3 15c2.2-2.2 5.4-3.5 9-3.5s6.8 1.3 9 3.5l-1.9 2.3a1 1 0 0 1-1.4.1l-2.3-1.8a1 1 0 0 1-.4-.8v-1.6a13 13 0 0 0-6 0v1.6a1 1 0 0 1-.4.8l-2.3 1.8a1 1 0 0 1-1.4-.1L3 15Z",
  wave: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4",
};

function svgIcon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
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

export function formatClock(ms) {
  const d = new Date(Number(ms) || Date.now());
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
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

export function buildMeetingTranscriptBody({ callId, seq, startMs, endMs, speaker = "", words }) {
  const id = String(callId || "");
  const cleanWords = String(words || "");
  const cleanSpeaker = String(speaker || "").slice(0, 64);
  if (!CALL_ID_RE.test(id)) throw new Error("invalid call_id");
  if (!Number.isInteger(seq) || seq < 1) throw new Error("invalid seq");
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs < 0 || endMs < startMs) {
    throw new Error("invalid timestamps");
  }
  if (!cleanWords.trim() || CONTROL_CHARS_RE.test(cleanWords) || cleanWords.includes("\r")) {
    throw new Error("invalid words");
  }
  if (CONTROL_CHARS_RE.test(cleanSpeaker)) throw new Error("invalid speaker");
  return JSON.stringify({
    text: "",
    meeting: {
      kind: "transcript",
      call_id: id,
      seq,
      start_ms: Math.floor(startMs),
      end_ms: Math.floor(endMs),
      speaker: cleanSpeaker,
      words: cleanWords,
    },
  });
}

export function buildMeetingLifecycleBody({ kind, callId, aiTranscribing = false, durationSec = 0, text = "" }) {
  if (!["started", "ended", "minutes_request"].includes(kind)) throw new Error("invalid kind");
  if (!CALL_ID_RE.test(String(callId || ""))) throw new Error("invalid call_id");
  const dur = Math.max(0, Math.floor(Number(durationSec) || 0));
  const fallback = text || (
    kind === "started" ? "发起了通话" :
    kind === "ended" ? (dur >= 60 ? `通话已结束，历时 ${Math.floor(dur / 60)} 分钟` : dur > 0 ? `通话已结束，历时 ${dur} 秒` : "通话已结束") :
    "请求生成阶段纪要"
  );
  if (fallback.includes("·") || CONTROL_CHARS_RE.test(fallback)) throw new Error("invalid fallback text");
  const meeting = { kind, call_id: callId, ai_transcribing: !!aiTranscribing };
  if (dur > 0 || kind !== "started") meeting.duration_sec = dur;
  return JSON.stringify({ text: fallback, meeting });
}

export function parseMeetingEventBody(bodyJson) {
  if (typeof bodyJson !== "string" || !bodyJson || bodyJson.length > 8192) return null;
  if (!bodyJson.includes('"meeting"') || bodyJson.includes('"computer"')) return null;
  let obj;
  try { obj = JSON.parse(bodyJson); } catch { return null; }
  if (!obj || typeof obj !== "object" || "computer" in obj) return null;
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
      ai_transcribing: !!m.ai_transcribing,
      duration_sec: Math.max(0, Number(m.duration_sec) || 0),
      text: obj.text,
    };
  }
  return null;
}

export function pickAudioMimeType(mediaRecorderClass = globalThis.MediaRecorder) {
  if (!mediaRecorderClass || typeof mediaRecorderClass.isTypeSupported !== "function") return "";
  for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
    try {
      if (mediaRecorderClass.isTypeSupported(type)) return type;
    } catch {}
  }
  return "";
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

export async function pickBestPop(candidatePops, fetchImpl = globalThis.fetch, timeoutMs = 2500) {
  const list = (Array.isArray(candidatePops) ? candidatePops : []).filter(p => normalizePopBase(p));
  if (!list.length) return null;
  if (typeof fetchImpl !== "function") return { pop: list[0], rttMs: 0 };
  const probes = list.map(async pop => {
    const base = normalizePopBase(pop);
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), timeoutMs) : null;
    const t0 = performance.now();
    try {
      const res = await fetchImpl(`${base}/healthz`, {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
        signal: ac?.signal,
      });
      if (!res?.ok) return null;
      return { pop, rttMs: Math.max(0, performance.now() - t0) };
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  });
  const results = (await Promise.all(probes)).filter(Boolean);
  if (!results.length) return { pop: list[0], rttMs: Infinity };
  results.sort((a, b) => a.rttMs - b.rttMs);
  return results[0];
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

export function computeRms(samples) {
  if (!samples || !samples.length) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sum += v * v;
  }
  return Math.sqrt(sum / samples.length);
}

// Main-thread VAD controller (AudioContext + AnalyserNode + MediaRecorder; NO AudioWorklet/Worker).
export function createVadController({
  analyser,
  createRecorder,
  onChunkReady,
  now = () => Date.now(),
  silenceMs = DEFAULT_VAD_SILENCE_MS,
  maxSpeechMs = DEFAULT_VAD_MAX_SPEECH_MS,
  rmsThreshold = DEFAULT_VAD_RMS_THRESHOLD,
  maxBytes = MAX_TRANSCRIPT_AUDIO_BYTES,
}) {
  let enabled = false;
  let muted = false;
  let speaking = false;
  let speechStartMs = 0;
  let lastVoiceMs = 0;
  let recorder = null;
  let chunks = [];
  let discardNext = false;
  const buf = analyser ? new Float32Array(analyser.fftSize || 512) : new Float32Array(0);

  function stopRecorder(discard = false) {
    if (!recorder) return;
    discardNext = discard;
    const rec = recorder;
    recorder = null;
    try {
      if (rec.state !== "inactive") rec.stop();
    } catch {}
  }

  function startRecorder(ts) {
    if (recorder || typeof createRecorder !== "function") return;
    chunks = [];
    discardNext = false;
    const startTs = ts;
    const rec = createRecorder();
    if (!rec) return;
    recorder = rec;
    rec.ondataavailable = e => {
      if (e?.data && e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      const captured = chunks;
      chunks = [];
      const drop = discardNext;
      discardNext = false;
      if (drop || !captured.length || typeof onChunkReady !== "function") return;
      const mime = rec.mimeType || "audio/webm";
      const totalSize = captured.reduce((n, c) => n + (c.size || 0), 0);
      if (totalSize === 0 || totalSize > maxBytes) return;
      const blob = typeof Blob === "function" ? new Blob(captured, { type: mime }) : { size: totalSize, type: mime, parts: captured };
      onChunkReady({ blob, mime, startMs: startTs, endMs: now() });
    };
    try { rec.start(); } catch { recorder = null; }
  }

  function sample(rmsOverride) {
    if (!enabled || muted) {
      if (speaking) {
        speaking = false;
        stopRecorder(true);
      }
      return { speaking: false, rms: 0 };
    }
    let rms = 0;
    if (typeof rmsOverride === "number") {
      rms = rmsOverride;
    } else if (analyser && typeof analyser.getFloatTimeDomainData === "function") {
      analyser.getFloatTimeDomainData(buf);
      rms = computeRms(buf);
    }
    const ts = now();
    if (rms >= rmsThreshold) {
      lastVoiceMs = ts;
      if (!speaking) {
        speaking = true;
        speechStartMs = ts;
        startRecorder(ts);
      } else if (ts - speechStartMs >= maxSpeechMs) {
        stopRecorder(false);
        speechStartMs = ts;
        startRecorder(ts);
      }
    } else if (speaking && ts - lastVoiceMs >= silenceMs) {
      speaking = false;
      stopRecorder(false);
    }
    return { speaking, rms };
  }

  return {
    setEnabled(next) {
      enabled = !!next;
      if (!enabled) {
        speaking = false;
        stopRecorder(true);
      }
    },
    setMuted(next) {
      muted = !!next;
      if (muted) {
        speaking = false;
        stopRecorder(true);
      }
    },
    sample,
    stop() {
      enabled = false;
      speaking = false;
      stopRecorder(true);
    },
    isSpeaking: () => speaking,
  };
}

// WebRTC + WS signaling engine aligned with monoid.stream CONTRACTS.md §3,
// including make-before-break `move` migration and ticket refresh.
export function createMeetingClient({
  fetchImpl = globalThis.fetch,
  WebSocketImpl = globalThis.WebSocket,
  RTCPeerConnectionImpl = globalThis.RTCPeerConnection,
  nowMs = () => Date.now(),
  onState = () => {},
  onRemoteStream = () => {},
  onEnded = () => {},
  onError = () => {},
  refreshTicket = null,
}) {
  let ws = null;
  let pc = null;
  let pendingWs = null;
  let session = null;
  let currentPop = null;
  let closed = false;
  let micOn = true;
  let camOn = false;
  let screenOn = false;
  let migrating = false;
  let lastConnectedMs = 0;
  let localStream = null;
  let screenStream = null;
  let participants = [];
  let speakers = new Set();
  let weakNet = false;

  function emitState(extra = {}) {
    onState({
      connected: ws?.readyState === 1,
      migrating,
      micOn,
      camOn,
      screenOn,
      weakNet,
      participants,
      speakers: [...speakers],
      pop: currentPop,
      callId: session?.call_id || "",
      aiTranscribing: !!session?.ai_transcribing,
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

  function sendHello(socket) {
    return sendSignal(socket, {
      type: "hello",
      client_caps: { red: true, h264: true, max_video_slots: 16 },
      device_state: { mic_on: micOn, cam_on: camOn, screen_on: screenOn },
    });
  }

  function createPeer() {
    if (typeof RTCPeerConnectionImpl !== "function") return null;
    const peer = new RTCPeerConnectionImpl({ bundlePolicy: "max-bundle", iceServers: [] });
    peer.onicecandidate = ev => {
      if (ev?.candidate && ws) sendSignal(ws, { type: "ice_candidate", candidate: ev.candidate });
    };
    peer.ontrack = ev => {
      if (ev?.streams?.[0]) onRemoteStream(ev.streams[0], ev.track);
    };
    if (localStream) {
      for (const track of localStream.getTracks()) {
        try { peer.addTrack(track, localStream); } catch {}
      }
    }
    if (screenStream) {
      for (const track of screenStream.getTracks()) {
        try { peer.addTrack(track, screenStream); } catch {}
      }
    }
    return peer;
  }

  async function handleSignal(socket, msg) {
    if (!msg || typeof msg !== "object" || closed) return;
    switch (msg.type) {
      case "sdp_offer": {
        if (!pc) pc = createPeer();
        if (!pc) return;
        await pc.setRemoteDescription(msg.sdp || msg);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal(socket, { type: "sdp_answer", sdp: answer });
        break;
      }
      case "sdp_answer": {
        if (pc) await pc.setRemoteDescription(msg.sdp || msg);
        break;
      }
      case "ice_candidate": {
        if (pc && msg.candidate) {
          try { await pc.addIceCandidate(msg.candidate); } catch {}
        }
        break;
      }
      case "room_snapshot": {
        participants = Array.isArray(msg.participants) ? msg.participants : participants;
        emitState();
        break;
      }
      case "slot_assign": {
        emitState({ slots: msg.slots || [] });
        break;
      }
      case "speaker_levels": {
        const next = new Set();
        for (const item of msg.levels || []) {
          if (item && Number(item.level) > 0.05 && item.participant_id) next.add(item.participant_id);
        }
        speakers = next;
        emitState();
        break;
      }
      case "net_quality": {
        const q = String(msg.quality || msg.level || "").toLowerCase();
        weakNet = q === "poor" || q === "bad" || (typeof msg.loss === "number" && msg.loss > 0.08);
        emitState();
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
        const target = msg.target_pop || msg.pop || msg.public_signaling_url;
        if (target && !migrating) {
          await migrateToPop(target, msg.ticket || session?.ticket);
        }
        break;
      }
      case "kicked":
      case "meeting_ended": {
        const reason = msg.type;
        disconnect(false);
        onEnded(reason);
        break;
      }
      default:
        break;
    }
  }

  function attachSocket(socket, isMigration = false) {
    socket.onopen = () => {
      if (closed) { socket.close(1000); return; }
      lastConnectedMs = nowMs();
      sendHello(socket);
      if (isMigration) {
        const old = ws;
        ws = socket;
        pendingWs = null;
        migrating = false;
        if (old && old !== socket) {
          old.onclose = old.onerror = old.onmessage = null;
          try { old.close(1000, "moved"); } catch {}
        }
      }
      emitState({ connected: true, migrating: false });
    };
    socket.onmessage = ev => {
      let data;
      try { data = JSON.parse(ev.data); } catch { return; }
      handleSignal(socket, data);
    };
    socket.onerror = () => {
      if (isMigration && pendingWs === socket) {
        pendingWs = null;
        migrating = false;
        emitState({ migrating: false });
      }
    };
    socket.onclose = () => {
      if (isMigration && pendingWs === socket) {
        pendingWs = null;
        migrating = false;
        emitState({ migrating: false });
        return;
      }
      if (ws === socket && !closed) {
        ws = null;
        const stale = (nowMs() - lastConnectedMs > 120000) ||
          (session?.exp_utc_s && nowMs() / 1000 >= session.exp_utc_s - 5);
        if (stale) handleTicketExpiry();
        else emitState({ connected: false });
      }
    };
  }

  async function migrateToPop(targetPop, ticket) {
    if (closed || !ticket) return false;
    const url = toSignalingWsUrl(targetPop, ticket);
    if (!url || typeof WebSocketImpl !== "function") return false;
    migrating = true;
    emitState({ migrating: true });
    // Make-before-break: open the new socket BEFORE closing the current one.
    const next = new WebSocketImpl(url);
    pendingWs = next;
    currentPop = targetPop;
    attachSocket(next, true);
    return true;
  }

  async function handleTicketExpiry() {
    if (typeof refreshTicket === "function") {
      try {
        const nextSession = await refreshTicket();
        if (nextSession && !closed) {
          session = nextSession;
          const chosen = await pickBestPop(session.candidate_pops, fetchImpl);
          currentPop = chosen?.pop || session.candidate_pops?.[0] || currentPop;
          const url = toSignalingWsUrl(currentPop, session.ticket);
          if (url && typeof WebSocketImpl === "function") {
            ws = new WebSocketImpl(url);
            attachSocket(ws, false);
            return true;
          }
        }
      } catch {}
    }
    onError("ticket_expired");
    emitState({ connected: false, expired: true });
    return false;
  }

  async function connect(initialSession) {
    closed = false;
    session = initialSession;
    const chosen = await pickBestPop(session.candidate_pops, fetchImpl);
    currentPop = chosen?.pop || session.candidate_pops?.[0] || null;
    if (!currentPop) {
      onError("no_pop");
      return false;
    }
    const url = toSignalingWsUrl(currentPop, session.ticket);
    if (!url || typeof WebSocketImpl !== "function") {
      onError("ws_unavailable");
      return false;
    }
    pc = createPeer();
    ws = new WebSocketImpl(url);
    attachSocket(ws, false);
    emitState();
    return true;
  }

  function disconnect(notify = true) {
    closed = true;
    migrating = false;
    if (pendingWs) {
      pendingWs.onclose = pendingWs.onerror = pendingWs.onmessage = null;
      try { pendingWs.close(1000); } catch {}
      pendingWs = null;
    }
    if (ws) {
      ws.onclose = ws.onerror = ws.onmessage = null;
      try { ws.close(1000); } catch {}
      ws = null;
    }
    if (pc) {
      try { pc.close(); } catch {}
      pc = null;
    }
    if (localStream) {
      for (const t of localStream.getTracks()) { try { t.stop(); } catch {} }
      localStream = null;
    }
    if (screenStream) {
      for (const t of screenStream.getTracks()) { try { t.stop(); } catch {} }
      screenStream = null;
    }
    screenOn = false;
    if (notify) emitState({ connected: false });
  }

  function setLocalStream(stream) {
    localStream = stream;
    if (pc && stream) {
      for (const track of stream.getTracks()) {
        try { pc.addTrack(track, stream); } catch {}
      }
    }
  }

  function setMic(on) {
    micOn = !!on;
    if (localStream) {
      for (const t of localStream.getAudioTracks()) t.enabled = micOn;
    }
    if (ws) sendHello(ws);
    emitState();
  }

  function setCamera(on) {
    camOn = !!on;
    if (localStream) {
      for (const t of localStream.getVideoTracks()) t.enabled = camOn;
    }
    if (ws) sendHello(ws);
    emitState();
  }

  async function toggleScreenShare(getDisplayMediaFn = navigator.mediaDevices?.getDisplayMedia?.bind(navigator.mediaDevices)) {
    if (screenOn) {
      if (screenStream) {
        for (const t of screenStream.getTracks()) { try { t.stop(); } catch {} }
        screenStream = null;
      }
      screenOn = false;
      if (ws) sendHello(ws);
      emitState();
      return null;
    }
    if (typeof getDisplayMediaFn !== "function") return null;
    const stream = await getDisplayMediaFn({ video: true, audio: false });
    const vtrack = stream.getVideoTracks?.()[0];
    if (vtrack) {
      try { vtrack.contentHint = "detail"; } catch {}
      vtrack.onended = () => {
        screenStream = null;
        screenOn = false;
        if (ws) sendHello(ws);
        emitState();
      };
    }
    screenStream = stream;
    screenOn = true;
    if (pc && stream) {
      for (const t of stream.getTracks()) {
        try { pc.addTrack(t, stream); } catch {}
      }
    }
    if (ws) sendHello(ws);
    emitState();
    return stream;
  }

  return {
    connect,
    disconnect,
    setLocalStream,
    setMic,
    setCamera,
    toggleScreenShare,
    handleSignal: (msg) => handleSignal(ws, msg),
    migrateToPop,
    isConnected: () => ws?.readyState === 1,
    getState: () => ({ connected: ws?.readyState === 1, migrating, micOn, camOn, screenOn, weakNet, participants, speakers: [...speakers], pop: currentPop }),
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

// Mounts meeting UI lazily onto an active chat page.
export function mountMeeting({
  root,
  assets = {},
  lang = "zh",
  getRoom = () => null,
  hasAiInRoom = () => false,
  openAiPicker = () => {},
  sendMeetingEvent = () => {},
  meetingRequest = () => Promise.reject(new Error("unavailable")),
  avatarUrl = idx => assets["avatar" + (idx % 12)] || "",
  onCallButtonState = () => {},
  myName = () => "",
}) {
  ensureCss(assets.meetingCss);
  const w = wordsFor(lang);
  const mobile = matchMedia("(max-width: 767px)");
  const conversation = root.querySelector("#conversation");
  const headerBar = root.querySelector("#chat-bar");
  const actionsWrap = headerBar?.querySelector(".chat-actions");
  const meBtn = headerBar?.querySelector("#app-me");

  // Header call button inserted to the left of user avatar.
  let callBtn = headerBar?.querySelector("#ml-call-btn");
  if (!callBtn && actionsWrap) {
    callBtn = el("button", "ml-call-btn");
    callBtn.id = "ml-call-btn";
    callBtn.type = "button";
    callBtn.setAttribute("aria-label", w.startCall);
    callBtn.append(svgIcon("video"));
    if (meBtn) actionsWrap.insertBefore(callBtn, meBtn);
    else actionsWrap.prepend(callBtn);
  }

  let popover = null;
  let noticeEl = null;
  let noticeTimer = null;
  let stage = null;
  let timerHandle = null;
  let activeRoomId = "";
  let inCall = false;
  let guestMode = false;
  let callId = "";
  let callStartMs = 0;
  let aiTranscribing = true;
  let collapsed = false;
  let drawerOpen = true;
  let micOn = true;
  let camOn = false;
  let screenOn = false;
  let weakNet = false;
  let migrating = false;
  let guestError = "";
  let transcriptSeq = 0;
  let transcript = [];
  let liveCaption = "";
  let client = null;
  let vad = null;
  let vadInterval = null;
  let audioCtx = null;
  let screenStream = null;
  let roomMeetings = new Map();
  let participants = [];
  let speakers = new Set();

  function closePopover() {
    popover?.remove();
    popover = null;
  }

  function showNotice(text) {
    clearTimeout(noticeTimer);
    noticeEl?.remove();
    noticeEl = el("div", "ml-guest-banner ml-float-notice", text);
    noticeEl.setAttribute("role", "alert");
    root.append(noticeEl);
    noticeTimer = setTimeout(() => {
      noticeEl?.remove();
      noticeEl = null;
    }, 5000);
  }

  function stopMediaAndTimer() {
    clearInterval(timerHandle);
    timerHandle = null;
    clearInterval(vadInterval);
    vadInterval = null;
    vad?.stop();
    vad = null;
    if (audioCtx) {
      try { audioCtx.close(); } catch {}
      audioCtx = null;
    }
    client?.disconnect(false);
    client = null;
    screenStream = null;
  }

  function updateCallButton() {
    if (!callBtn) return;
    const r = getRoom();
    const visible = !!r?.id && r.writable !== false;
    callBtn.hidden = !visible;
    const active = !!(r?.id && roomMeetings.get(r.id));
    callBtn.classList.toggle("is-active", active && !inCall);
    callBtn.replaceChildren(svgIcon("video"));
    if (active && !inCall) {
      callBtn.append(el("span", "", w.joinCall));
      callBtn.setAttribute("aria-label", w.joinCall);
    } else {
      callBtn.setAttribute("aria-label", w.startCall);
    }
    onCallButtonState({ active, inCall });
  }

  async function blobToBase64(blob) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return btoa(bin);
  }

  async function handleVadChunk({ blob, mime, startMs, endMs }) {
    if (!inCall || guestMode || !aiTranscribing || !micOn || !activeRoomId) return;
    if (!blob || blob.size === 0 || blob.size > MAX_TRANSCRIPT_AUDIO_BYTES) return;
    try {
      const b64 = await blobToBase64(blob);
      const format = mime.includes("mp4") ? "mp4" : mime.includes("ogg") ? "ogg" : "webm";
      const res = await meetingRequest(activeRoomId, "transcribe", JSON.stringify({ audio_b64: b64, format }));
      if (!res?.ok) return;
      const data = JSON.parse(res.body || "{}");
      const words = String(data.text || "").trim();
      if (!words) return;
      const seq = ++transcriptSeq;
      const bodyJson = buildMeetingTranscriptBody({
        callId,
        seq,
        startMs,
        endMs,
        speaker: myName(),
        words,
      });
      sendMeetingEvent(activeRoomId, `mtg-tr-${Date.now()}-${seq}`, bodyJson);
    } catch {}
  }

  async function startLocalAudio(wantVideo = false) {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: wantVideo });
      client?.setLocalStream(stream);
      if (!guestMode && typeof AudioContext === "function") {
        audioCtx = new AudioContext();
        const src = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        const mime = pickAudioMimeType();
        vad = createVadController({
          analyser,
          createRecorder: () => {
            if (typeof MediaRecorder !== "function") return null;
            const audioOnly = new MediaStream(stream.getAudioTracks());
            return mime ? new MediaRecorder(audioOnly, { mimeType: mime }) : new MediaRecorder(audioOnly);
          },
          onChunkReady: handleVadChunk,
        });
        vad.setEnabled(aiTranscribing);
        vad.setMuted(!micOn);
        vadInterval = setInterval(() => vad?.sample(), 100);
      }
      return stream;
    } catch {
      return null;
    }
  }

  function renderTile(p, compact = false) {
    const tile = el("div", "ml-tile" + (compact ? " ml-pip" : "") + (speakers.has(p.id) ? " is-speaking" : ""));
    const img = el("img", "ml-tile-avatar");
    img.src = avatarUrl(p.avatarIdx || 0);
    img.alt = p.name || "";
    tile.append(img);
    if (p.muted) {
      const badge = el("span", "ml-tile-muted");
      badge.append(svgIcon("micOff"));
      tile.append(badge);
    }
    const tag = el("span", "ml-tile-tag");
    if (speakers.has(p.id)) tag.append(svgIcon("wave"));
    tag.append(document.createTextNode(p.name || "Member"));
    tile.append(tag);
    return tile;
  }

  function renderStage() {
    if (!inCall) {
      stage?.remove();
      stage = null;
      return;
    }
    if (!stage) {
      stage = el("section", "ml-stage");
      stage.setAttribute("aria-label", w.inCall);
      if (headerBar && headerBar.nextSibling) headerBar.parentNode.insertBefore(stage, headerBar.nextSibling);
      else conversation?.prepend(stage);
    }
    const isMob = mobile.matches;
    stage.className = "ml-stage" + (collapsed ? " is-collapsed" : isMob ? " is-fullscreen" : "");
    stage.replaceChildren();
    const elapsed = formatDuration((Date.now() - callStartMs) / 1000);
    const activePeople = participants.length ? participants : [{ id: "me", name: myName() || "Me", avatarIdx: 0, muted: !micOn }];

    if (collapsed) {
      const left = el("div", "ml-collapsed-left");
      const face = el("img", "ml-collapsed-face");
      face.src = avatarUrl(activePeople[0].avatarIdx || 0);
      face.alt = activePeople[0].name;
      left.append(el("span", "ml-timer", elapsed), face, el("span", "ml-collapsed-name", activePeople[0].name));
      if (aiTranscribing) left.append(el("span", "ml-ai-pill", w.aiListening));
      const right = el("div", "ml-collapsed-right");
      const micBtn = el("button", "ml-ctrl" + (micOn ? "" : " is-muted"));
      micBtn.type = "button";
      micBtn.setAttribute("aria-label", w.mic);
      micBtn.append(svgIcon(micOn ? "mic" : "micOff"));
      micBtn.onclick = () => { micOn = !micOn; client?.setMic(micOn); vad?.setMuted(!micOn); renderStage(); };
      const expBtn = el("button", "ml-ctrl", w.expand);
      expBtn.type = "button";
      expBtn.onclick = () => { collapsed = false; renderStage(); };
      const hangBtn = el("button", "ml-ctrl is-danger", w.hangup);
      hangBtn.type = "button";
      hangBtn.onclick = () => leaveCall(false);
      right.append(micBtn, expBtn, hangBtn);
      stage.append(left, right);
      return;
    }

    const meta = el("div", "ml-meta");
    const mLeft = el("div", "ml-meta-left");
    if (isMob) {
      const down = el("button", "ml-collapse-icon");
      down.type = "button";
      down.setAttribute("aria-label", w.collapse);
      down.append(svgIcon("chevronDown"));
      down.onclick = () => { collapsed = true; renderStage(); };
      mLeft.append(down);
    }
    mLeft.append(el("span", "ml-timer", elapsed));
    if (aiTranscribing) mLeft.append(el("span", "ml-ai-pill", w.aiListening));
    if (migrating) mLeft.append(el("span", "ml-ai-pill", w.migrating));
    if (weakNet) mLeft.append(el("span", "ml-weak-pill", w.weakNet));
    const mRight = el("div", "ml-meta-right");
    mRight.append(el("span", "ml-count", w.peopleInCall(activePeople.length)));
    meta.append(mLeft, mRight);
    stage.append(meta);

    if (guestError) {
      stage.append(el("div", "ml-guest-banner", guestError));
    }

    const body = el("div", "ml-body");
    const main = el("div", "ml-main-area");
    if (screenOn) {
      const sw = el("div", "ml-share-wrap");
      if (screenStream) {
        const video = el("video");
        video.autoplay = true;
        video.playsInline = true;
        video.muted = true;
        video.srcObject = screenStream;
        sw.append(video);
      } else {
        sw.append(el("div", "ml-share-placeholder", w.sharing));
      }
      const pip = el("div", "ml-pip-row");
      for (const p of activePeople.slice(0, 2)) pip.append(renderTile(p, true));
      sw.append(pip);
      main.append(sw);
    } else {
      const gridCls = activePeople.length === 2 ? " is-pair" : activePeople.length === 3 ? " is-trio" : "";
      const grid = el("div", "ml-grid" + gridCls);
      for (const p of activePeople) grid.append(renderTile(p, false));
      main.append(grid);
    }

    if (isMob && liveCaption) {
      main.append(el("div", "ml-mobile-caption", liveCaption));
    }

    const controls = el("div", "ml-controls");
    const addCtrl = (label, iconName, cls, onClick) => {
      const b = el("button", "ml-ctrl" + (cls ? " " + cls : ""));
      b.type = "button";
      b.setAttribute("aria-label", label);
      b.append(svgIcon(iconName), el("span", "", label));
      b.onclick = onClick;
      controls.append(b);
      return b;
    };
    addCtrl(w.mic, micOn ? "mic" : "micOff", micOn ? "" : "is-muted", () => {
      micOn = !micOn;
      client?.setMic(micOn);
      vad?.setMuted(!micOn);
      renderStage();
    });
    addCtrl(w.cam, camOn ? "video" : "camOff", camOn ? "is-on" : "", () => {
      camOn = !camOn;
      client?.setCamera(camOn);
      renderStage();
    });
    addCtrl(screenOn ? w.sharing : w.share, "share", screenOn ? "is-on" : "", async () => {
      const s = await client?.toggleScreenShare().catch(() => null);
      screenOn = !!s;
      screenStream = s || null;
      renderStage();
    });
    addCtrl(w.transcript, "transcript", drawerOpen ? "is-on" : "", () => {
      drawerOpen = !drawerOpen;
      renderStage();
    });
    if (!isMob) {
      addCtrl(w.collapse, "chevronDown", "", () => { collapsed = true; renderStage(); });
    }
    const r = getRoom();
    const canEndAll = !guestMode && !!r?.madeByMe && activePeople.length > 1;
    addCtrl(w.hangup, "phoneOff", "is-danger", () => leaveCall(activePeople.length <= 1));
    if (canEndAll) {
      addCtrl(w.endAll, "phoneOff", "is-muted", () => leaveCall(true));
    }
    main.append(controls);
    body.append(main);

    if (drawerOpen) {
      const drawer = el("aside", "ml-drawer");
      if (isMob) drawer.append(el("div", "ml-sheet-grabber"));
      const dHead = el("div", "ml-drawer-head");
      dHead.append(el("span", "", isMob ? w.mobileDrawerTitle : w.drawerTitle));
      if (!isMob) dHead.append(el("span", "ml-drawer-sub", w.onlyMic));
      drawer.append(dHead);

      const list = el("div", "ml-transcript-list");
      if (!transcript.length) {
        list.append(el("div", "ml-tr-empty", w.noTranscript));
      } else {
        for (const item of transcript) {
          const row = el("div", "ml-tr-item");
          const img = el("img");
          img.src = avatarUrl(item.avatarIdx || 0);
          img.alt = item.speaker || "";
          const b = el("div", "ml-tr-body");
          const metaRow = el("div", "ml-tr-meta");
          metaRow.append(el("strong", "", item.speaker || "Member"), el("span", "", formatClock(item.startMs || item.sentAtMs)));
          b.append(metaRow, el("div", "ml-tr-words", item.words));
          row.append(img, b);
          list.append(row);
        }
      }
      drawer.append(list);

      if (!isMob && liveCaption) {
        drawer.append(el("div", "ml-live-strip", liveCaption));
      }

      const foot = el("div", "ml-drawer-foot");
      if (!guestMode && aiTranscribing && !hasAiInRoom()) {
        const hint = el("div", "ml-ai-hint");
        const addBtn = el("button", "ml-link-btn", w.addAi);
        addBtn.type = "button";
        addBtn.onclick = () => openAiPicker();
        hint.append(el("span", "", w.noAiHint), addBtn);
        foot.append(hint);
      }
      if (!guestMode) {
        const minBtn = el("button", "ml-primary-pill", w.genMinutes);
        minBtn.type = "button";
        minBtn.onclick = () => {
          const bodyJson = buildMeetingLifecycleBody({
            kind: "minutes_request",
            callId,
            aiTranscribing,
            durationSec: (Date.now() - callStartMs) / 1000,
          });
          sendMeetingEvent(activeRoomId, `mtg-min-${Date.now()}`, bodyJson);
        };
        foot.append(minBtn);
      }
      drawer.append(foot);
      body.append(drawer);
    }

    stage.append(body);
  }

  async function beginCall(roomId, wantAi) {
    closePopover();
    if (inCall) return;
    activeRoomId = roomId;
    guestMode = false;
    guestError = "";
    aiTranscribing = !!wantAi;
    try {
      const res = await meetingRequest(roomId, "join", JSON.stringify({
        display_name: myName() || "Member",
        ai_transcribing: aiTranscribing,
      }));
      if (!res?.ok) {
        showNotice(w.callFailed);
        return;
      }
      const session = JSON.parse(res.body || "{}");
      callId = session.call_id || `call-${Date.now()}`;
      callStartMs = session.started_at_ms || Date.now();
      inCall = true;
      collapsed = false;
      drawerOpen = mobile.matches;
      transcript = [];
      transcriptSeq = 0;
      liveCaption = "";
      roomMeetings.set(roomId, { call_id: callId, started_at_ms: callStartMs, ai_transcribing: aiTranscribing });
      updateCallButton();

      const startedBody = buildMeetingLifecycleBody({
        kind: "started",
        callId,
        aiTranscribing,
      });
      sendMeetingEvent(roomId, `mtg-start-${Date.now()}`, startedBody);

      client = createMeetingClient({
        onState: st => {
          weakNet = !!st.weakNet;
          migrating = !!st.migrating;
          if (Array.isArray(st.participants)) participants = st.participants;
          speakers = new Set(st.speakers || []);
          renderStage();
        },
        onEnded: () => leaveCall(false),
        onError: err => {
          if (err === "ticket_expired") guestError = w.guestExpired;
          renderStage();
        },
        refreshTicket: async () => {
          const r2 = await meetingRequest(roomId, "join", JSON.stringify({
            display_name: myName() || "Member",
            ai_transcribing: aiTranscribing,
          }));
          if (!r2?.ok) throw new Error("refresh_failed");
          return JSON.parse(r2.body || "{}");
        },
      });
      renderStage();
      timerHandle = setInterval(renderStage, 1000);
      await startLocalAudio(false);
      await client.connect(session);
      if (aiTranscribing && !hasAiInRoom()) renderStage();
    } catch {
      inCall = false;
      stopMediaAndTimer();
      renderStage();
      showNotice(w.callFailed);
    }
  }

  async function redeemAndJoin(token) {
    guestMode = true;
    guestError = "";
    activeRoomId = "";
    try {
      const session = await redeemMeetingHandoff(token);
      callId = session.call_id || `call-${Date.now()}`;
      callStartMs = Date.now();
      aiTranscribing = !!session.ai_transcribing;
      inCall = true;
      collapsed = false;
      drawerOpen = mobile.matches;
      transcript = [];
      liveCaption = "";
      client = createMeetingClient({
        onState: st => {
          weakNet = !!st.weakNet;
          migrating = !!st.migrating;
          if (Array.isArray(st.participants)) participants = st.participants;
          speakers = new Set(st.speakers || []);
          renderStage();
        },
        onEnded: () => leaveCall(false),
        onError: () => {
          guestError = w.guestExpired;
          renderStage();
        },
        refreshTicket: null,
      });
      renderStage();
      timerHandle = setInterval(renderStage, 1000);
      await startLocalAudio(false);
      await client.connect(session);
    } catch {
      inCall = true;
      callStartMs = Date.now();
      guestError = w.guestExpired;
      renderStage();
    }
  }

  async function leaveCall(endForAll = false) {
    const rid = activeRoomId;
    const cid = callId;
    const dur = Math.max(0, Math.floor((Date.now() - callStartMs) / 1000));
    const wasGuest = guestMode;
    stopMediaAndTimer();
    inCall = false;
    collapsed = false;
    guestMode = false;
    guestError = "";
    renderStage();
    updateCallButton();
    if (endForAll && !wasGuest && rid && cid) {
      roomMeetings.delete(rid);
      updateCallButton();
      try {
        await meetingRequest(rid, "end", JSON.stringify({ call_id: cid, end_for_all: true }));
      } catch {}
      try {
        const endedBody = buildMeetingLifecycleBody({
          kind: "ended",
          callId: cid,
          aiTranscribing,
          durationSec: dur,
        });
        sendMeetingEvent(rid, `mtg-end-${Date.now()}`, endedBody);
      } catch {}
    }
  }

  function openEntryPopover() {
    if (popover) { closePopover(); return; }
    const r = getRoom();
    if (!r?.id) return;
    if (roomMeetings.get(r.id)) {
      beginCall(r.id, !!roomMeetings.get(r.id).ai_transcribing);
      return;
    }
    popover = el("div", "ml-popover");
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", w.callTitle);
    popover.append(el("h3", "ml-popover-title", w.callTitle));
    popover.append(el("p", "ml-popover-desc", w.callDisclosure));
    const toggleRow = el("div", "ml-toggle-row");
    toggleRow.append(el("span", "", w.aiListenToggle));
    const sw = el("button", "ml-switch");
    sw.type = "button";
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-checked", String(aiTranscribing));
    sw.onclick = () => {
      aiTranscribing = !aiTranscribing;
      sw.setAttribute("aria-checked", String(aiTranscribing));
    };
    toggleRow.append(sw);
    popover.append(toggleRow);
    const go = el("button", "ml-primary-pill", w.beginCall);
    go.type = "button";
    go.onclick = () => beginCall(r.id, aiTranscribing);
    popover.append(go);
    root.append(popover);
  }

  if (callBtn) callBtn.onclick = openEntryPopover;

  return {
    syncRoom() {
      updateCallButton();
    },
    setChannelMeeting(channelId, info) {
      if (!channelId) return;
      if (info && info.call_id) roomMeetings.set(channelId, info);
      else roomMeetings.delete(channelId);
      updateCallButton();
    },
    receiveMeetingEvent(channelId, seq, senderId, speaker, fromMe, sentAtMs, bodyJson) {
      const ev = parseMeetingEventBody(bodyJson);
      if (!ev) return;
      if (ev.kind === "transcript") {
        const avatarIdx = Math.abs(String(senderId || speaker || "").split("").reduce((a, c) => a + c.charCodeAt(0), 0)) % 12;
        transcript.push({
          seq,
          senderId,
          speaker: ev.speaker || speaker || "Member",
          words: ev.words,
          startMs: ev.start_ms || sentAtMs,
          sentAtMs,
          avatarIdx,
        });
        liveCaption = `${ev.speaker || speaker || "Member"}: ${ev.words}`;
        if (inCall && (!activeRoomId || activeRoomId === channelId)) renderStage();
      } else if (ev.kind === "started") {
        roomMeetings.set(channelId, { call_id: ev.call_id, started_at_ms: sentAtMs, ai_transcribing: ev.ai_transcribing });
        updateCallButton();
      } else if (ev.kind === "ended") {
        roomMeetings.delete(channelId);
        updateCallButton();
      }
    },
    openEntryPopover,
    redeemAndJoin,
    joinRoomCall: (roomId) => beginCall(roomId, true),
    leaveCall,
    getState: () => ({ inCall, collapsed, drawerOpen, micOn, camOn, screenOn, aiTranscribing, transcriptCount: transcript.length }),
  };
}
