import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  buildMeetingLifecycleBody,
  clearPopRttCache,
  createMeetingClient,
  parseCallHash,
  parseMeetingEventBody,
  pickBestPop,
  wordsFor,
  mountMeeting,
} from "./meeting.mjs";

test("parseCallHash validates #call= and #call-room= and rejects unsafe tokens", () => {
  assert.deepEqual(parseCallHash("#call=abc_123-XYZ.tok"), { kind: "token", value: "abc_123-XYZ.tok" });
  assert.deepEqual(parseCallHash("call-room=room-42"), { kind: "room", value: "room-42" });
  assert.equal(parseCallHash("#call="), null);
  assert.equal(parseCallHash("#call=bad?query=1"), null);
  assert.equal(parseCallHash("#call=bad#frag"), null);
  assert.equal(parseCallHash("#call-room=../etc"), null);
  assert.equal(parseCallHash("#call-room=a/b"), null);
  assert.equal(parseCallHash("#invite=123"), null);
});

test("meeting codec keeps started/ended lifecycle and skips external transcript safely", () => {
  const tr = JSON.stringify({
    text: "",
    meeting: {
      kind: "transcript",
      call_id: "call-1",
      seq: 1,
      start_ms: 1000,
      end_ms: 2500,
      speaker: "Lin",
      words: 'Please check the "computer" status right now',
    },
  });
  const parsed = parseMeetingEventBody(tr);
  assert.equal(parsed?.kind, "transcript");
  assert.equal(parsed?.words, 'Please check the "computer" status right now');

  assert.equal(parseMeetingEventBody('{"text":"","computer":{"kind":"open"},"meeting":{"kind":"transcript","call_id":"c1","words":"hi"}}'), null);
  assert.equal(parseMeetingEventBody('{"text":"not-empty","meeting":{"kind":"transcript","call_id":"c1","words":"hi"}}'), null);

  const started = buildMeetingLifecycleBody({ kind: "started", callId: "call-1" });
  assert.equal(JSON.parse(started).text, "发起了通话");
  assert.equal(JSON.parse(started).meeting.ai_transcribing, false);
  assert.equal(started.includes("·"), false);
  assert.throws(() => buildMeetingLifecycleBody({ kind: "started", callId: "call-1", text: "A · B" }));
  assert.throws(() => buildMeetingLifecycleBody({ kind: "minutes_request", callId: "call-1" }));
});

test("wordsFor maps zh-TW and zh-HK to Traditional Chinese and omits AI transcription wording", () => {
  assert.equal(wordsFor("zh-TW").startCall, "發起通話");
  assert.equal(wordsFor("zh-HK").startCall, "發起通話");
  assert.equal(
    wordsFor("zh").callDisclosure,
    "音视频经会议服务器中转、不自动录像；文字聊天仍端到端加密。",
  );
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    const w = wordsFor(lang);
    assert.equal("aiListenToggle" in w, false);
    assert.equal("aiListening" in w, false);
    assert.equal("transcript" in w, false);
    assert.equal("genMinutes" in w, false);
  }
});

test("pickBestPop probes /healthz concurrently with credentials omitted and selects lowest RTT", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, credentials: opts.credentials });
    const delay = url.includes("slow") ? 45 : 5;
    await new Promise(r => setTimeout(r, delay));
    if (url.includes("dead")) return { ok: false, status: 503 };
    return { ok: true, status: 200 };
  };
  const chosen = await pickBestPop([
    { public_signaling_url: "https://dead.pop.monoid.stream" },
    { public_signaling_url: "https://slow.pop.monoid.stream" },
    { public_signaling_url: "https://fast.pop.monoid.stream" },
  ], fetchImpl);
  assert.equal(chosen.pop.public_signaling_url, "https://fast.pop.monoid.stream");
  assert(calls.every(c => c.credentials === "omit" && c.url.endsWith("/healthz")));
});

test("browser transcription, captions, transcript drawer, and minutes UI are completely removed", () => {
  const meetingSrc = fs.readFileSync(new URL("./meeting.mjs", import.meta.url), "utf8");
  const meetingCss = fs.readFileSync(new URL("./meeting.css", import.meta.url), "utf8");
  const chatSrc = fs.readFileSync(new URL("./chat.mjs", import.meta.url), "utf8");
  const runtimeSrc = fs.readFileSync(new URL("../../link_web_runtime/src/runtime.pion", import.meta.url), "utf8");
  const commandsSrc = fs.readFileSync(new URL("../src/commands.pion", import.meta.url), "utf8");

  for (const banned of [
    "/meeting/transcribe",
    '"transcribe"',
    "createVadController",
    "computeRms",
    "pickAudioMimeType",
    "MAX_TRANSCRIPT_AUDIO_BYTES",
    "MAX_TRANSCRIPT_JSON_BYTES",
    "DEFAULT_VAD_",
    "buildMeetingTranscriptBody",
    "transcribeChunk",
    "sendTranscript",
    // AudioContext is intentionally allowed for local real-time mic level metering only (no recording/upload).
    "MediaRecorder",
    "ml-drawer",
    "ml-transcript-list",
    "ml-live-strip",
    "ml-mobile-caption",
    "ml-ai-hint",
    "ml-ai-pill",
    "ml-switch",
    "ml-toggle-row",
    "minutes_request",
    "genMinutes",
    "aiListenToggle",
    "aiListening",
  ]) {
    if (banned === "minutes_request") continue; // kept only in parseMeetingEventBody silent skip
    assert.equal(meetingSrc.includes(banned), false, `meeting.mjs must not contain ${banned}`);
    assert.equal(meetingCss.includes(banned), false, `meeting.css must not contain ${banned}`);
  }
  assert.equal(chatSrc.includes("syncAiPresence"), false);
  assert.equal(chatSrc.includes("hasAiInRoom"), false);
  assert.equal(chatSrc.includes("openAiPicker"), false);
  assert.equal(runtimeSrc.includes('"transcribe"'), false);
  assert.equal(commandsSrc.includes("768 * 1024"), false);
});

test("createMeetingClient aligns with exact monoid-stream ws_protocol and stream_bridge contract", async () => {
  const sockets = [];
  const pcs = [];
  const remoteAudios = [];
  const remoteVideos = [];
  let connectedCalls = 0;

  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      sockets.push(this);
    }
    send(d) { this.sent.push(JSON.parse(d)); }
    close() { this.readyState = 3; }
  }
  class FakePC {
    constructor(cfg) {
      this.cfg = cfg;
      this.transceivers = [];
      this.connectionState = "new";
      this.remoteDesc = null;
      this.addedCandidates = [];
      this.localDescription = null;
      pcs.push(this);
    }
    addTransceiver(kindOrTrack, opts) {
      const mid = String(this.transceivers.length);
      const t = {
        mid,
        kindOrTrack,
        opts,
        sender: {
          replaced: [],
          async replaceTrack(tr) { this.replaced.push(tr); },
        },
      };
      this.transceivers.push(t);
      return t;
    }
    async createOffer() { return { type: "offer", sdp: "v=0 offer-sdp" }; }
    async setLocalDescription(desc) { this.localDescription = desc; }
    async setRemoteDescription(desc) { this.remoteDesc = desc; }
    async addIceCandidate(c) { this.addedCandidates.push(c); }
    close() { this.connectionState = "closed"; }
  }

  let clockMs = 1000000;
  const client = createMeetingClient({
    WebSocketImpl: FakeWS,
    RTCPeerConnectionImpl: FakePC,
    nowMs: () => clockMs,
    maxVideoSlots: 4,
    fetchImpl: async () => ({ ok: true, status: 200 }),
    onConnected: () => { connectedCalls++; },
    onRemoteAudio: (s, t) => remoteAudios.push({ s, t }),
    onRemoteVideo: info => remoteVideos.push(info),
  });

  await client.connect({
    call_id: "c1",
    ticket: "tok-1",
    exp_utc_s: 2000,
    candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
    ai_transcribing: true,
  });

  const ws1 = sockets[0];
  ws1.onopen();
  assert.equal(ws1.sent[0].type, "hello");
  assert.equal(ws1.sent[0].ticket, "tok-1");
  assert.deepEqual(ws1.sent[0].device_state, { audio_muted: false, video_muted: true });
  assert.equal(ws1.sent[0].last_chat_hlc, null);
  assert.equal(ws1.sent[0].client_caps.max_video_slots, 4);

  // Server sends welcome -> client builds fixed MID transceivers and sends sdp_offer (string!).
  ws1.onmessage({
    data: JSON.stringify({
      type: "welcome",
      participants: [{ pid: "p-bob", display_name: "Bob", audio_muted: true, video_muted: false, screen_sharing: false }],
    }),
  });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(connectedCalls, 1);
  const pc1 = pcs[0];
  assert.equal(pc1.transceivers.length, 6); // MID 0 audio, 1 screen, 2 cam, 3..5 recvonly
  assert.equal(pc1.transceivers[0].opts.direction, "sendrecv");
  assert.equal(pc1.transceivers[3].opts.direction, "recvonly");
  const offerMsg = ws1.sent.find(m => m.type === "sdp_offer");
  assert.equal(offerMsg.sdp, "v=0 offer-sdp");

  // Buffer remote ICE arriving before sdp_answer, then deliver sdp_answer.
  ws1.onmessage({ data: JSON.stringify({ type: "ice_candidate", candidate: "cand-1", sdpMid: "0", sdpMLineIndex: 0 }) });
  assert.equal(pc1.addedCandidates.length, 0);
  ws1.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 answer-sdp" }) });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(pc1.remoteDesc.type, "answer");
  assert.equal(pc1.addedCandidates.length, 1);
  assert.deepEqual(pc1.addedCandidates[0], { candidate: "cand-1", sdpMid: "0", sdpMLineIndex: 0 });
  assert(ws1.sent.some(m => m.type === "media_state"));
  assert(ws1.sent.some(m => m.type === "viewport_subscribe" && m.sub_version === 1));

  // Flat outgoing ice_candidate.
  pc1.onicecandidate({ candidate: { toJSON: () => ({ candidate: "local-cand", sdpMid: "0", sdpMLineIndex: 0 }) } });
  const outIce = ws1.sent.find(m => m.type === "ice_candidate");
  assert.equal(outIce.candidate, "local-cand");

  // Remote audio + video ontrack + slot_assign.
  pc1.ontrack({ track: { kind: "audio" }, streams: [{ id: "aud-1" }] });
  assert.equal(remoteAudios.length, 1);
  pc1.ontrack({ track: { kind: "video" }, transceiver: { mid: "3" }, streams: [{ id: "vid-bob" }] });
  ws1.onmessage({ data: JSON.stringify({ type: "slot_assign", sub_version: 1, slots: [{ mid: "3", pid: "p-bob", kind: "video", layer: 1, pause_reason: null }] }) });
  assert.equal(remoteVideos.at(-1).pid, "p-bob");
  assert.equal(remoteVideos.at(-1).stream.id, "vid-bob");

  // Mute sends media_state, NEVER re-sends hello.
  const helloCountBefore = ws1.sent.filter(m => m.type === "hello").length;
  client.setMic(false);
  assert.equal(ws1.sent.filter(m => m.type === "hello").length, helloCountBefore);
  assert.equal(ws1.sent.at(-1).type, "media_state");
  assert.equal(ws1.sent.at(-1).audio_muted, true);

  // speaker_levels & net_quality match ws_protocol fields.
  ws1.onmessage({ data: JSON.stringify({ type: "speaker_levels", levels: [{ pid: "p-bob", speaking: true, dbov: -20 }] }) });
  ws1.onmessage({ data: JSON.stringify({ type: "net_quality", mode: "poor", loss_pct: 12, rtt_ms: 520 }) });
  assert.deepEqual(client.getState().speakers, ["p-bob"]);
  assert.equal(client.getState().weakNet, true);

  // ticket_refresh updates ticket/exp_utc_s.
  ws1.onmessage({ data: JSON.stringify({ type: "ticket_refresh", ticket: "tok-2", exp_utc_s: 5000 }) });

  // Standard move uses candidate_pops + deadline_ms (make-before-break until pc connected!).
  ws1.onmessage({
    data: JSON.stringify({
      type: "move",
      candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }],
      deadline_ms: clockMs + 5000,
    }),
  });
  assert.equal(sockets.length, 2);
  const ws2 = sockets[1];
  assert.equal(ws1.readyState, 1); // old socket STILL open until pc2 connected!
  ws2.onopen();
  assert.equal(ws2.sent[0].ticket, "tok-2");
  ws2.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
  await new Promise(r => setTimeout(r, 10));
  const pc2 = pcs[1];
  assert.equal(ws1.readyState, 1); // still alive before pc2 connected
  pc2.connectionState = "connected";
  pc2.onconnectionstatechange();
  assert.equal(ws1.readyState, 3); // closed AFTER atomic switchover
  assert.equal(client.getState().pop.public_signaling_url, "https://b.pop.monoid.stream");
  client.disconnect(false);
});

test("ordinary room open and ChannelMeeting never trigger static import of meeting module", () => {
  const chatSrc = fs.readFileSync(new URL("./chat.mjs", import.meta.url), "utf8");
  const bootSrc = fs.readFileSync(new URL("./boot.mjs", import.meta.url), "utf8");
  const earlySrc = fs.readFileSync(new URL("./early.mjs", import.meta.url), "utf8");
  for (const src of [chatSrc, bootSrc, earlySrc]) {
    assert.equal(/import\s+[^"']*["']\.\/meeting\.mjs["']/.test(src), false);
  }
  // paint() and ChannelMeeting must NOT eagerly call ensureMeeting().
  const channelCase = chatSrc.match(/case "ChannelMeeting":[\s\S]*?break;/)?.[0] || "";
  assert.equal(channelCase.includes("ensureMeeting"), false);
  assert.equal(chatSrc.includes("ui.syncRoom()"), true);
});

test("R3: move treats deadline_ms as relative duration, retains candidate remote audio, and room_snapshot resubscribes", async () => {
  const sockets = [];
  const pcs = [];
  const remoteAudios = [];
  const timeouts = [];
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    timeouts.push(ms);
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = t => origClearTimeout(t);

  try {
    class FakeWS {
      constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
      send(d) { this.sent.push(JSON.parse(d)); }
      close() { this.readyState = 3; }
    }
    class FakePC {
      constructor() { this.transceivers = []; this.connectionState = "new"; pcs.push(this); }
      addTransceiver(k, o) { const t = { mid: String(this.transceivers.length), kindOrTrack: k, opts: o, sender: { async replaceTrack() {} } }; this.transceivers.push(t); return t; }
      async createOffer() { return { type: "offer", sdp: "v=0 o" }; }
      async setLocalDescription(d) { this.localDescription = d; }
      async setRemoteDescription(d) { this.remoteDesc = d; }
      async addIceCandidate() {}
      close() { this.connectionState = "closed"; }
    }
    const client = createMeetingClient({
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: FakePC,
      nowMs: () => 1767000000000,
      maxVideoSlots: 4,
      fetchImpl: async () => ({ ok: true, status: 200 }),
      onRemoteAudio: (s, _t, opts) => remoteAudios.push({ id: s.id, replace: !!opts?.replace }),
    });
    await client.connect({
      call_id: "c-r3",
      ticket: "tok-1",
      exp_utc_s: 2000000000,
      candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
    });
    const ws1 = sockets[0];
    ws1.onopen();
    ws1.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p1", display_name: "A", screen_sharing: false }] }) });
    await new Promise(r => origSetTimeout(r, 10));
    ws1.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 a" }) });
    await new Promise(r => origSetTimeout(r, 10));

    // Initial viewport_subscribe sent with sub_version: 1.
    const subs1 = ws1.sent.filter(m => m.type === "viewport_subscribe");
    assert.equal(subs1.length, 1);
    assert.equal(subs1[0].sub_version, 1);

    // room_snapshot with new participant resubscribes (sub_version: 2).
    ws1.onmessage({
      data: JSON.stringify({
        type: "room_snapshot",
        participants: [
          { pid: "p1", display_name: "A", screen_sharing: false },
          { pid: "p2", display_name: "B", screen_sharing: false },
        ],
      }),
    });
    const subs2 = ws1.sent.filter(m => m.type === "viewport_subscribe");
    assert.equal(subs2.length, 2);
    assert.equal(subs2[1].sub_version, 2);
    assert.deepEqual(subs2[1].visible_pids, ["p1", "p2"]);

    // room_snapshot with unchanged participants does NOT spam resubscribe.
    ws1.onmessage({
      data: JSON.stringify({
        type: "room_snapshot",
        participants: [
          { pid: "p1", display_name: "A", screen_sharing: false },
          { pid: "p2", display_name: "B", screen_sharing: false },
        ],
      }),
    });
    assert.equal(ws1.sent.filter(m => m.type === "viewport_subscribe").length, 2);

    // room_snapshot turning on screen_sharing resubscribes (sub_version: 3).
    ws1.onmessage({
      data: JSON.stringify({
        type: "room_snapshot",
        participants: [
          { pid: "p1", display_name: "A", screen_sharing: true },
          { pid: "p2", display_name: "B", screen_sharing: false },
        ],
      }),
    });
    const subs3 = ws1.sent.filter(m => m.type === "viewport_subscribe");
    assert.equal(subs3.length, 3);
    assert.equal(subs3[2].sub_version, 3);
    assert.equal(subs3[2].screen_share_active, true);

    // move with RELATIVE deadline_ms: 5000 must schedule 5000ms (NOT clamp to 500ms!).
    timeouts.length = 0;
    ws1.onmessage({
      data: JSON.stringify({
        type: "move",
        candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }],
        deadline_ms: 5000,
      }),
    });
    assert.equal(timeouts.includes(5000), true, `expected 5000ms move timeout, got ${JSON.stringify(timeouts)}`);
    const ws2 = sockets[1];
    ws2.onopen();
    ws2.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
    await new Promise(r => origSetTimeout(r, 10));
    const pc2 = pcs[1];

    // Candidate remote audio arrives BEFORE pc2 becomes connected/active -> must NOT be dropped!
    pc2.ontrack({ track: { kind: "audio" }, streams: [{ id: "aud-pop-b" }] });
    assert.equal(remoteAudios.length, 0);
    pc2.connectionState = "connected";
    pc2.onconnectionstatechange();
    assert.equal(remoteAudios.length, 1);
    assert.deepEqual(remoteAudios[0], { id: "aud-pop-b", replace: true });

    // setCamera(true) when localStream was null must store the camera stream so disconnect() stops its tracks.
    let stopped = 0;
    await client.setCamera(true, async () => ({
      getVideoTracks: () => [{ enabled: true, stop() { stopped++; } }],
      getTracks: () => [{ enabled: true, stop() { stopped++; } }],
    }));
    client.disconnect(false);
    assert.equal(stopped, 1);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("R4: startOnSite skips home flash for #call=, LocalChatsCleared resets meeting state, and single hangup menu works", () => {
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    const w = wordsFor(lang);
    assert.ok(w.leaveOnly && w.endForAll, `missing hangup menu labels for ${lang}`);
  }
  const bootSrc = fs.readFileSync(new URL("./boot.mjs", import.meta.url), "utf8");
  assert.match(bootSrc, /startOnSite\s*=\s*location\.pathname\s*===\s*"\/"\s*&&\s*!pendingHash\s*&&\s*!pendingCall/);

  const chatSrc = fs.readFileSync(new URL("./chat.mjs", import.meta.url), "utf8");
  assert.match(chatSrc, /function clearMeetingState\(\)/);
  assert.match(chatSrc, /meetingRooms\.clear\(\)/);
  assert.match(chatSrc, /meetingEventBuffer\.clear\(\)/);
  assert.match(chatSrc, /meetingUI\?\.clearMeetings\?\.\(\)/);
  assert.match(chatSrc, /pending\.reject\?\.\(new Error\("cleared"\)\)/);

  const meetingSrc = fs.readFileSync(new URL("./meeting.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(meetingSrc, /addCtrl\(w\.endAll,\s*"stopCircle"/);
  assert.match(meetingSrc, /ml-hang-menu/);
  assert.match(meetingSrc, /leaveItem\.onclick = \(\) => \{ closeHangMenu\(\); leaveCall\(false\); \};/);
  assert.match(meetingSrc, /endItem\.onclick = \(\) => \{ closeHangMenu\(\); leaveCall\(true\); \};/);
  assert.match(meetingSrc, /clearMeetings\(\)/);

  const meetingCss = fs.readFileSync(new URL("./meeting.css", import.meta.url), "utf8");
  assert.match(meetingCss, /\.ml-pip\s*\{[^}]*padding-bottom:\s*20px/);
  assert.match(meetingCss, /\.ml-controls\s*\{[^}]*border-radius:\s*999px/);
  assert.match(meetingCss, /\.ml-stage\.is-collapsed\s*\{\s*margin:\s*8px 12px;/);

  const chatCss = fs.readFileSync(new URL("./chat.css", import.meta.url), "utf8");
  assert.match(chatCss, /#chat-bar:has\(\.ml-call-btn\.is-active\)/);
  assert.match(chatCss, /@media \(max-width: 360px\)/);
});

test("R5: meeting avatars unify via resolveAvatarIdx across stage and PiP", () => {
  const chatSrc = fs.readFileSync(new URL("./chat.mjs", import.meta.url), "utf8");
  const meetingSrc = fs.readFileSync(new URL("./meeting.mjs", import.meta.url), "utf8");
  assert.match(meetingSrc, /export function resolveMeetingAvatarIdx\(/);
  assert.match(meetingSrc, /resolveAvatarIdx:/);
  assert.match(meetingSrc, /return peerAvatarFn\(currentRoom\)/);
  assert.match(chatSrc, /mountMeetingBridge\(/);

  assert.match(meetingSrc, /function stableAvatarIdx\(/);
  assert.match(meetingSrc, /function avatarIdxFor\(/);
  assert.doesNotMatch(meetingSrc, /pid\.split\(""\)\.reduce/);
  assert.doesNotMatch(meetingSrc, /String\(senderId \|\| speaker \|\| ""\)\.split\(""\)\.reduce/);
});

test("R6-1: heartbeat ping/pong, immediate teardown on unexpected close, bounded 3-step reconnect, and retryReconnect", async () => {
  const sockets = [];
  const pcs = [];
  const errors = [];
  const states = [];
  const intervals = [];
  const clearedIntervals = [];
  const timeoutDelays = [];
  let refreshCount = 0;

  const origSetInterval = globalThis.setInterval;
  const origClearInterval = globalThis.clearInterval;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let fakeIntervalId = 1;
  let scheduledCallbacks = [];

  globalThis.setInterval = (fn, ms) => {
    const id = fakeIntervalId++;
    intervals.push({ id, fn, ms });
    return id;
  };
  globalThis.clearInterval = id => { clearedIntervals.push(id); };
  globalThis.setTimeout = (fn, ms) => {
    if (ms === 1000 || ms === 2000 || ms === 4000) {
      timeoutDelays.push(ms);
      const token = { fn, ms, cancelled: false };
      scheduledCallbacks.push(token);
      return token;
    }
    return origSetTimeout(fn, ms);
  };
  globalThis.clearTimeout = t => {
    if (t && typeof t === "object" && "cancelled" in t) {
      t.cancelled = true;
      return;
    }
    origClearTimeout(t);
  };

  try {
    class FakeWS {
      constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
      send(d) { this.sent.push(JSON.parse(d)); }
      close() { this.readyState = 3; }
    }
    class FakePC {
      constructor() { this.transceivers = []; this.connectionState = "new"; this.closed = false; pcs.push(this); }
      addTransceiver(k, o) { const t = { mid: String(this.transceivers.length), kindOrTrack: k, opts: o, sender: { async replaceTrack() {} } }; this.transceivers.push(t); return t; }
      async createOffer() { return { type: "offer", sdp: "v=0 o" }; }
      async setLocalDescription(d) { this.localDescription = d; }
      async setRemoteDescription(d) { this.remoteDesc = d; }
      async addIceCandidate() {}
      close() { this.closed = true; this.connectionState = "closed"; }
    }

    const client = createMeetingClient({
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: FakePC,
      nowMs: () => 1700000000000,
      fetchImpl: async () => ({ ok: true, status: 200 }),
      onError: e => errors.push(e),
      onState: s => states.push(s),
      refreshTicket: async () => {
        refreshCount++;
        return {
          call_id: "c-r6",
          ticket: `tok-r-${refreshCount}`,
          exp_utc_s: 2000000000,
          candidate_pops: [
            { public_signaling_url: "https://a.pop.monoid.stream" },
            { public_signaling_url: "https://b.pop.monoid.stream" },
          ],
        };
      },
    });

    await client.connect({
      call_id: "c-r6",
      ticket: "tok-0",
      exp_utc_s: 2000000000,
      candidate_pops: [
        { public_signaling_url: "https://a.pop.monoid.stream" },
        { public_signaling_url: "https://b.pop.monoid.stream" },
      ],
    });

    const ws0 = sockets[0];
    const firstIsA = ws0.url.includes("a.pop.monoid.stream");
    ws0.onopen();
    assert.equal(intervals.length, 1);
    assert.equal(intervals[0].ms, 500);
    intervals[0].fn();
    assert.deepEqual(ws0.sent.at(-1), { type: "ping", client_ms: 1700000000000 });
    ws0.onmessage({ data: JSON.stringify({ type: "pong", client_ms: 1700000000000 }) });

    ws0.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
    await new Promise(r => origSetTimeout(r, 10));
    const pc0 = pcs[0];
    assert.equal(pc0.closed, false);

    // Unexpected close #1 -> MUST dispose old pc and clear pingTimer immediately, then backoff 1s.
    ws0.onclose();
    assert.equal(pc0.closed, true);
    assert.equal(clearedIntervals.includes(intervals[0].id), true);
    assert.deepEqual(timeoutDelays, [1000]);
    assert.equal(states.at(-1).reconnecting, true);

    // Run attempt 1 (switches to the other PoP, refreshes ticket).
    scheduledCallbacks.shift().fn();
    await new Promise(r => origSetTimeout(r, 10));
    assert.equal(sockets.length, 2);
    assert.match(sockets[1].url, firstIsA ? /b\.pop\.monoid\.stream/ : /a\.pop\.monoid\.stream/);
    assert.match(sockets[1].url, /ticket=tok-r-1/);

    // Unexpected close #2 -> backoff 2s (cycles back to first PoP).
    sockets[1].onclose();
    assert.deepEqual(timeoutDelays, [1000, 2000]);
    scheduledCallbacks.shift().fn();
    await new Promise(r => origSetTimeout(r, 10));
    assert.equal(sockets.length, 3);
    assert.match(sockets[2].url, firstIsA ? /a\.pop\.monoid\.stream/ : /b\.pop\.monoid\.stream/);

    // Unexpected close #3 -> backoff 4s.
    sockets[2].onclose();
    assert.deepEqual(timeoutDelays, [1000, 2000, 4000]);
    scheduledCallbacks.shift().fn();
    await new Promise(r => origSetTimeout(r, 10));
    assert.equal(sockets.length, 4);

    // Unexpected close #4 -> bounded retry exhausted -> connection_lost!
    sockets[3].onclose();
    assert.deepEqual(errors, ["connection_lost"]);
    assert.equal(states.at(-1).reconnectFailed, true);
    assert.equal(states.at(-1).reconnecting, false);
    assert.deepEqual(timeoutDelays, [1000, 2000, 4000]);

    // Manual retryReconnect resets budget and dials again; disconnect() clears its heartbeat timer.
    await client.retryReconnect();
    assert.equal(sockets.length, 5);
    assert.equal(refreshCount, 4);
    sockets[4].onopen();
    const lastInterval = intervals.at(-1);
    assert.equal(lastInterval.ms, 500);
    assert.equal(clearedIntervals.includes(lastInterval.id), false);
    client.disconnect(false);
    assert.equal(clearedIntervals.includes(lastInterval.id), true);
  } finally {
    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("R6-4: pickBestPop uses 4500ms default timeout, 80ms grace, and fast-settles <= 120ms", async () => {
  clearPopRttCache();
  const aborted = [];
  const started = Date.now();
  const fetchImpl = async (url, { signal }) => new Promise((resolve, reject) => {
    signal?.addEventListener("abort", () => {
      aborted.push(url);
      reject(new Error("aborted"));
    });
    const delay = url.includes("near") ? 20 : url.includes("mid") ? 90 : 2000;
    const t = setTimeout(() => resolve({ ok: true, status: 200 }), delay);
    signal?.addEventListener("abort", () => clearTimeout(t));
  });

  const chosen = await pickBestPop([
    { public_signaling_url: "https://far.pop.monoid.stream" },
    { public_signaling_url: "https://mid.pop.monoid.stream" },
    { public_signaling_url: "https://near.pop.monoid.stream" },
  ], fetchImpl);
  const elapsed = Date.now() - started;

  assert.equal(chosen.pop.public_signaling_url, "https://near.pop.monoid.stream");
  assert.equal(elapsed < 120, true, `expected fast-path settlement without waiting grace, took ${elapsed}ms`);
  assert.deepEqual(aborted.sort(), [
    "https://far.pop.monoid.stream/healthz",
    "https://mid.pop.monoid.stream/healthz",
  ]);

  const meetingSrc = fs.readFileSync(new URL("./meeting.mjs", import.meta.url), "utf8");
  assert.match(meetingSrc, /export async function pickBestPop\(candidatePops,\s*fetchImpl = globalThis\.fetch,\s*timeoutMs = 4500,\s*graceMs = 80\)/);
});

test("R6-2/3/6/7: ended exits active call, local preview, clean popover/no drawer, guest class, and hidden DOM audio", async () => {
  // Minimal DOM harness for behavioral mountMeeting testing.
  function makeClassList() {
    const set = new Set();
    return {
      add: (...c) => c.forEach(x => x && set.add(x)),
      remove: (...c) => c.forEach(x => set.delete(x)),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) { set.delete(c); return false; }
          set.add(c); return true;
        }
        if (force) set.add(c); else set.delete(c);
        return !!force;
      },
      contains: c => set.has(c),
    };
  }
  function makeEl(tag) {
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      className: "",
      textContent: "",
      hidden: false,
      dataset: {},
      attrs: {},
      classList: makeClassList(),
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 120,
      isConnected: false,
      append(...items) {
        for (const it of items) {
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.push(child);
          if (node.isConnected) markConnected(child, true);
        }
      },
      prepend(...items) {
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.unshift(child);
          if (node.isConnected) markConnected(child, true);
        }
      },
      insertBefore(newNode, ref) {
        newNode.parentNode = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, newNode);
        else node.children.push(newNode);
        if (node.isConnected) markConnected(newNode, true);
      },
      replaceChildren(...items) {
        for (const c of node.children) markConnected(c, false);
        node.children = [];
        node.append(...items);
      },
      remove() {
        if (!node.parentNode) return;
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
        node.parentNode = null;
        markConnected(node, false);
      },
      setAttribute(k, v) { node.attrs[k] = String(v); },
      getAttribute(k) { return node.attrs[k]; },
      querySelector(sel) {
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) return c;
          const hit = c.querySelector?.(sel);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) out.push(c);
          if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
      play() { return Promise.resolve(); },
      pause() {},
    };
    return node;
  }
  function markConnected(n, val) {
    if (!n || n.nodeType === 3) return;
    n.isConnected = val;
    for (const c of n.children || []) markConnected(c, val);
  }
  function matches(n, sel) {
    if (sel.startsWith("#")) return n.id === sel.slice(1);
    if (sel.startsWith(".")) return String(n.className || "").split(/\s+/).includes(sel.slice(1));
    if (sel.startsWith("[")) {
      const k = sel.slice(1, -1);
      return k in (n.attrs || {});
    }
    return n.tagName === sel.toUpperCase();
  }

  const origDoc = globalThis.document;
  const origMatchMedia = globalThis.matchMedia;
  const origFetch = globalThis.fetch;
  const origWS = globalThis.WebSocket;
  const origAudio = globalThis.Audio;
  const origMediaStream = globalThis.MediaStream;
  const origMediaDevicesDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, "mediaDevices");
  const createdSockets = [];
  const createdPcs = [];
  const origRTCPC = globalThis.RTCPeerConnection;

  const head = makeEl("head");
  const root = makeEl("main");
  root.id = "app";
  root.isConnected = true;
  const conversation = makeEl("section");
  conversation.id = "conversation";
  const headerBar = makeEl("header");
  headerBar.id = "chat-bar";
  const msgs = makeEl("div");
  msgs.id = "messages";
  conversation.append(headerBar, msgs);
  root.append(conversation);

  globalThis.document = {
    head,
    createElement: makeEl,
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: t => ({ nodeType: 3, textContent: t }),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.Audio = function FakeAudio() {};
  globalThis.MediaStream = class FakeStream {
    constructor(tracks = []) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(t => t.kind === "audio"); }
    getVideoTracks() { return this.tracks.filter(t => t.kind === "video"); }
  };
  globalThis.fetch = async (url) => {
    if (String(url).includes("/meeting/handoff/redeem")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          call_id: "call-guest",
          ticket: "guest-tok",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-guest",
          ai_transcribing: false,
          candidate_pops: [{ public_signaling_url: "https://g.pop.monoid.stream" }],
        }),
      };
    }
    return { ok: true, status: 200 };
  };
  globalThis.WebSocket = class FakeWS {
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; createdSockets.push(this); }
    send(d) { this.sent.push(JSON.parse(d)); }
    close() { this.readyState = 3; }
  };
  globalThis.RTCPeerConnection = class FakePC {
    constructor() { this.transceivers = []; this.connectionState = "new"; createdPcs.push(this); }
    addTransceiver(k, o) { const t = { mid: String(this.transceivers.length), kindOrTrack: k, opts: o, sender: { async replaceTrack() {} } }; this.transceivers.push(t); return t; }
    async createOffer() { return { type: "offer", sdp: "v=0 o" }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription(d) { this.remoteDesc = d; }
    async addIceCandidate() {}
    close() { this.connectionState = "closed"; }
  };

  let ui = null;
  const reqOps = [];
  try {
    ui = mountMeeting({
      root,
      lang: "zh",
      getRoom: () => ({ id: "ch-1", writable: true, madeByMe: false }),
      myName: () => "Me",
      meetingRequest: async (_cid, op, payload) => {
        reqOps.push({ op, payload });
        if (op === "join") {
          return {
            ok: true,
            status: 200,
            body: JSON.stringify({
              call_id: "call-1",
              ticket: "tok-1",
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-me",
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }),
          };
        }
        return { ok: true, status: 200, body: "{}" };
      },
    });

    // Entry popover has clean disclosure and NO AI toggle switch.
    ui.openEntryPopover();
    const pop = root.querySelector(".ml-popover");
    assert.ok(pop);
    assert.equal(pop.querySelector(".ml-switch"), null);
    assert.equal(pop.querySelector(".ml-toggle-row"), null);
    ui.openEntryPopover();

    // R6-6: Guest handoff sets is-meeting-guest on root, hides collapse button, leaving removes class.
    await ui.redeemAndJoin("handoff-1");
    assert.equal(ui.getState().inCall, true);
    assert.equal(root.classList.contains("is-meeting-guest"), true);
    assert.equal(root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "收起"), undefined);
    assert.equal(root.querySelector(".ml-drawer"), null);
    await ui.leaveCall(false);
    assert.equal(root.classList.contains("is-meeting-guest"), false);

    // Join normal room call -> zero transcribe requests, zero drawer/caption DOM.
    await ui.joinRoomCall("ch-1");
    assert.equal(ui.getState().inCall, true);
    assert.equal(root.classList.contains("is-meeting-guest"), false);
    assert.equal(root.querySelector(".ml-drawer"), null);
    assert.equal(root.querySelector(".ml-transcript-list"), null);
    assert.equal(root.querySelector(".ml-live-strip"), null);
    assert.equal(root.querySelector(".ml-ai-hint"), null);
    assert.equal(reqOps.some(r => r.op === "transcribe"), false);
    assert.equal(reqOps.some(r => r.op === "join" && String(r.payload || "").includes("ai_transcribing")), false);

    // External transcript / minutes_request events are silently ignored.
    ui.receiveMeetingEvent("ch-1", 10, "u-ai", "Comma", false, Date.now(), JSON.stringify({
      text: "",
      meeting: { kind: "transcript", call_id: "call-1", seq: 1, start_ms: 0, end_ms: 500, speaker: "Comma", words: "hello" },
    }));
    ui.receiveMeetingEvent("ch-1", 11, "u-ai", "Comma", false, Date.now(), JSON.stringify({
      text: "请求生成阶段纪要",
      meeting: { kind: "minutes_request", call_id: "call-1", ai_transcribing: false, duration_sec: 10 },
    }));
    assert.equal(root.querySelector(".ml-drawer"), null);
    assert.equal(root.querySelector(".ml-mobile-caption"), null);

    // R6-3: Behavioral local camera preview & local screen share preview.
    const fakeVidTrack = { kind: "video", enabled: true, readyState: "live", stop() {} };
    const fakeScrTrack = { kind: "video", enabled: true, readyState: "live", stop() {} };
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => new globalThis.MediaStream([fakeVidTrack]),
        getDisplayMedia: async () => new globalThis.MediaStream([fakeScrTrack]),
      },
    });
    const camBtn = root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
    await camBtn.onclick();
    const localVideo = root.querySelector(".ml-tile").querySelector("video");
    assert.ok(localVideo, "local tile must render <video> preview when cam is enabled");
    assert.equal(localVideo.autoplay, true);
    assert.equal(localVideo.playsInline, true);
    assert.equal(localVideo.muted, true);
    assert.equal(localVideo.srcObject.getVideoTracks()[0], fakeVidTrack);

    const shareBtn = root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕");
    await shareBtn.onclick();
    const shareVideo = root.querySelector(".ml-share-wrap").querySelector("video");
    assert.ok(shareVideo, "share stage must render local screen preview when screenOn");
    assert.equal(shareVideo.srcObject.getVideoTracks()[0], fakeScrTrack);

    // R6-7: Remote <audio> is hidden inside root and removed when call ends.
    const wsActive = createdSockets.at(-1);
    wsActive.onopen();
    wsActive.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-me", display_name: "Me" }] }) });
    await new Promise(r => setTimeout(r, 10));
    const pcActive = createdPcs.at(-1);
    pcActive.ontrack({ track: { kind: "audio" }, streams: [{ id: "remote-aud" }] });
    const hiddenAudio = root.querySelectorAll("audio").find(a => a.dataset.mlRemoteAudio === "1");
    assert.ok(hiddenAudio, "remote audio element must be attached to root");
    assert.equal(hiddenAudio.hidden, true);
    assert.equal(hiddenAudio.getAttribute("aria-hidden"), "true");

    // R6-2: ended for WRONG room or WRONG call_id does NOT exit active call.
    const endedOtherRoom = buildMeetingLifecycleBody({ kind: "ended", callId: "call-1" });
    ui.receiveMeetingEvent("ch-other", 1, "u1", "Other", false, Date.now(), endedOtherRoom);
    assert.equal(ui.getState().inCall, true);
    const endedOtherCall = buildMeetingLifecycleBody({ kind: "ended", callId: "call-old" });
    ui.receiveMeetingEvent("ch-1", 2, "u1", "Other", false, Date.now(), endedOtherCall);
    assert.equal(ui.getState().inCall, true);

    // R6-2: ended for SAME room & SAME call_id MUST force-exit active call (and remove hidden audio)!
    const endedSame = buildMeetingLifecycleBody({ kind: "ended", callId: "call-1" });
    ui.receiveMeetingEvent("ch-1", 3, "u1", "Host", false, Date.now(), endedSame);
    assert.equal(ui.getState().inCall, false);
    assert.equal(root.querySelector(".ml-stage"), null);
    assert.equal(root.querySelectorAll("audio").length, 0);
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    globalThis.document = origDoc;
    globalThis.matchMedia = origMatchMedia;
    globalThis.fetch = origFetch;
    globalThis.WebSocket = origWS;
    globalThis.RTCPeerConnection = origRTCPC;
    globalThis.Audio = origAudio;
    globalThis.MediaStream = origMediaStream;
    if (origMediaDevicesDesc) Object.defineProperty(globalThis.navigator, "mediaDevices", origMediaDevicesDesc);
    else delete globalThis.navigator.mediaDevices;
  }

  // Static contract guards for R6-3/6/7.
  const meetingSrc = fs.readFileSync(new URL("./meeting.mjs", import.meta.url), "utf8");
  assert.match(meetingSrc, /const localVideoTrack = isMe && camOn/);
  assert.match(meetingSrc, /getLocalPreviewStream\(localVideoTrack\)/);
  assert.match(meetingSrc, /new MediaStream\(\[track\]\)/);
  assert.match(meetingSrc, /const activeShare = remoteScreenStream \|\| \(screenOn \? \(screenStream \|\| client\?\.getScreenStream\?\.\(\) \|\| null\) : null\);/);
  assert.match(meetingSrc, /audio\.hidden = true;/);
  assert.match(meetingSrc, /root\.append\?\.\(audio\);/);
  assert.match(meetingSrc, /stage\.append\(body\);\s*clearVideoCache\(usedVideoKeys\);\s*for \(const key of usedVideoKeys\)/);

  const meetingCss = fs.readFileSync(new URL("./meeting.css", import.meta.url), "utf8");
  assert.match(meetingCss, /\.is-meeting-guest #conversation > :not\(\.ml-stage\)\s*\{\s*display:\s*none;\s*\}/);
});

test("R8: in-place speaker_levels keeps hangup menu & video nodes alive, avatar+video ready gate, and full-snapshot screen share teardown", async () => {
  function makeClassList(node) {
    const getSet = () => new Set(String(node.className || "").split(/\s+/).filter(Boolean));
    const save = set => { node.className = [...set].join(" "); };
    return {
      add: (...c) => { const s = getSet(); c.forEach(x => x && s.add(x)); save(s); },
      remove: (...c) => { const s = getSet(); c.forEach(x => s.delete(x)); save(s); },
      toggle: (c, force) => {
        const s = getSet();
        const next = force === undefined ? !s.has(c) : !!force;
        if (next) s.add(c); else s.delete(c);
        save(s);
        return next;
      },
      contains: c => getSet().has(c),
    };
  }
  function makeEl(tag) {
    const listeners = new Map();
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      className: "",
      textContent: "",
      hidden: false,
      dataset: {},
      attrs: {},
      style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
      readyState: 0,
      videoWidth: 0,
      srcObject: null,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(type) {
        for (const fn of listeners.get(type) || []) fn();
      },
      getBoundingClientRect() { return { top: 640, right: 1200, left: 1120, bottom: 676, width: 80, height: 36 }; },
      append(...items) {
        for (const it of items) {
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.push(child);
        }
      },
      prepend(...items) {
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.unshift(child);
        }
      },
      insertBefore(newNode, ref) {
        newNode.parentNode = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, newNode);
        else node.children.push(newNode);
      },
      replaceChildren(...items) {
        node.children = [];
        node.append(...items);
      },
      remove() {
        if (!node.parentNode) return;
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
        node.parentNode = null;
      },
      contains(target) {
        if (target === node) return true;
        return node.children.some(c => c?.contains?.(target));
      },
      setAttribute(k, v) {
        node.attrs[k] = String(v);
        if (k === "class") node.className = String(v);
      },
      getAttribute(k) { return node.attrs[k]; },
      querySelector(sel) {
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) return c;
          const hit = c.querySelector?.(sel);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) out.push(c);
          if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
      play() { return Promise.resolve(); },
      pause() {},
    };
    node.classList = makeClassList(node);
    return node;
  }
  function matches(n, sel) {
    if (sel.startsWith("#")) return n.id === sel.slice(1);
    if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
    if (sel.startsWith("[")) {
      const k = sel.slice(1, -1);
      return k in (n.attrs || {});
    }
    return n.tagName === sel.toUpperCase();
  }

  const origDoc = globalThis.document;
  const origMatchMedia = globalThis.matchMedia;
  const origFetch = globalThis.fetch;
  const origWS = globalThis.WebSocket;
  const origRTCPC = globalThis.RTCPeerConnection;
  const origAudio = globalThis.Audio;
  const origMediaStream = globalThis.MediaStream;
  const sockets = [];
  const pcs = [];

  const root = makeEl("main");
  root.id = "app";
  const conversation = makeEl("section");
  conversation.id = "conversation";
  const headerBar = makeEl("header");
  headerBar.id = "chat-bar";
  conversation.append(headerBar);
  root.append(conversation);

  globalThis.document = {
    head: makeEl("head"),
    createElement: makeEl,
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: t => ({ nodeType: 3, textContent: t }),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.Audio = function FakeAudio() {};
  globalThis.MediaStream = class FakeStream {
    constructor(tracks = []) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(t => t.kind === "audio"); }
    getVideoTracks() { return this.tracks.filter(t => t.kind === "video"); }
  };
  globalThis.fetch = async () => ({ ok: true, status: 200 });
  globalThis.WebSocket = class FakeWS {
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
    send(d) { this.sent.push(JSON.parse(d)); }
    close() { this.readyState = 3; }
  };
  globalThis.RTCPeerConnection = class FakePC {
    constructor() { this.transceivers = []; this.connectionState = "new"; pcs.push(this); }
    addTransceiver(k, o) { const t = { mid: String(this.transceivers.length), kindOrTrack: k, opts: o, sender: { async replaceTrack() {} } }; this.transceivers.push(t); return t; }
    async createOffer() { return { type: "offer", sdp: "v=0 o" }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription(d) { this.remoteDesc = d; }
    async addIceCandidate() {}
    close() { this.connectionState = "closed"; }
  };

  let ui = null;
  try {
    ui = mountMeeting({
      root,
      lang: "zh",
      getRoom: () => ({ id: "ch-r8", writable: true, madeByMe: true }),
      getMyRootId: () => "root-me",
      myName: () => "Alice",
      meetingRequest: async (_cid, op) => {
        if (op === "join") {
          return {
            ok: true,
            status: 200,
            body: JSON.stringify({
              call_id: "call-r8",
              ticket: "tok-r8",
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-alice",
              host_root_id: "root-me",
              can_moderate: true,
              ai_transcribing: false,
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }),
          };
        }
        return { ok: true, status: 200, body: "{}" };
      },
    });

    await ui.joinRoomCall("ch-r8");
    const ws = sockets[0];
    ws.onopen();
    ws.onmessage({
      data: JSON.stringify({
        type: "welcome",
        participants: [
          { pid: "p-alice", display_name: "Alice", audio_muted: false, video_muted: true, screen_sharing: false },
          { pid: "p-bob", display_name: "Bob", audio_muted: false, video_muted: true, screen_sharing: false },
        ],
      }),
    });
    await new Promise(r => setTimeout(r, 15));
    const pc = pcs[0];
    const bobCamStream = new globalThis.MediaStream([{ kind: "video", enabled: true, readyState: "live", stop() {} }]);
    const bobScrStream = new globalThis.MediaStream([{ kind: "video", enabled: true, readyState: "live", stop() {} }]);

    // R8-2: Remote ontrack arrived while video_muted: true -> avatar visible, NO video overlaying it.
    pc.ontrack({ track: { kind: "video" }, transceiver: { mid: "3" }, streams: [bobCamStream] });
    ws.onmessage({
      data: JSON.stringify({
        type: "slot_assign",
        sub_version: 1,
        slots: [{ mid: "3", pid: "p-bob", kind: "video", layer: 1, pause_reason: null }],
      }),
    });
    const bobTileMuted = root.querySelectorAll(".ml-tile").find(t => t.getAttribute("data-ml-pid") === "p-bob");
    assert.ok(bobTileMuted.querySelector("img.ml-tile-avatar") || bobTileMuted.querySelector(".ml-tile-avatar"));
    assert.equal(bobTileMuted.querySelector("video"), null, "video_muted remote tile must not show <video>");

    // Now Bob unmutes video -> <video> mounts with opacity gated until readyState >= 2 && videoWidth > 0.
    ws.onmessage({
      data: JSON.stringify({
        type: "room_snapshot",
        participants: [
          { pid: "p-alice", display_name: "Alice", audio_muted: false, video_muted: true, screen_sharing: false },
          { pid: "p-bob", display_name: "Bob", audio_muted: false, video_muted: false, screen_sharing: false },
        ],
      }),
    });
    const bobTileLive = root.querySelectorAll(".ml-tile").find(t => t.getAttribute("data-ml-pid") === "p-bob");
    const bobVideo1 = bobTileLive.querySelector("video");
    assert.ok(bobVideo1, "unmuted remote tile must mount <video>");
    assert.equal(bobVideo1.classList.contains("is-ready"), false, "videoWidth === 0 must not add .is-ready");
    bobVideo1.readyState = 2;
    bobVideo1.videoWidth = 640;
    bobVideo1.dispatchEvent("loadeddata");
    assert.equal(bobVideo1.classList.contains("is-ready"), true, "loadeddata with videoWidth > 0 must add .is-ready");

    // R8-1: Open moderator hangup menu, fire 5x speaker_levels + 2x room_snapshot -> menu & <video> ref stay alive!
    const hangBtn = root.querySelectorAll("button").find(b => b.getAttribute("aria-haspopup") === "menu");
    assert.ok(hangBtn);
    hangBtn.onclick({ stopPropagation() {} });
    const menuRef = root.querySelector(".ml-hang-menu");
    assert.ok(menuRef, "hangup menu must be mounted on root");
    assert.equal(menuRef.parentNode, root, "hangup menu must be detached from stage");

    for (let i = 0; i < 5; i++) {
      ws.onmessage({
        data: JSON.stringify({
          type: "speaker_levels",
          levels: [{ pid: i % 2 === 0 ? "p-bob" : "p-alice", speaking: true, dbov: -18 }],
        }),
      });
    }
    const bobAfterSpeak = root.querySelectorAll(".ml-tile").find(t => t.getAttribute("data-ml-pid") === "p-bob");
    assert.equal(bobAfterSpeak.classList.contains("is-speaking"), true);
    assert.ok(bobAfterSpeak.querySelector(".ml-wave-icon"));
    assert.equal(root.querySelector(".ml-hang-menu"), menuRef);
    assert.equal(bobAfterSpeak.querySelector("video"), bobVideo1);

    // Simulate Chromium auto-pausing a cached <video> when stage.replaceChildren() re-mounts it.
    bobVideo1.paused = true;
    let resumePlayCalls = 0;
    bobVideo1.play = () => {
      resumePlayCalls++;
      bobVideo1.paused = false;
      return Promise.resolve();
    };

    for (let j = 0; j < 2; j++) {
      ws.onmessage({
        data: JSON.stringify({
          type: "room_snapshot",
          participants: [
            { pid: "p-alice", display_name: "Alice", audio_muted: false, video_muted: true, screen_sharing: false },
            { pid: "p-bob", display_name: "Bob", audio_muted: false, video_muted: false, screen_sharing: false },
          ],
        }),
      });
    }
    assert.equal(root.querySelector(".ml-hang-menu"), menuRef, "hangup menu must survive room_snapshot");
    const bobAfterSnap = root.querySelectorAll(".ml-tile").find(t => t.getAttribute("data-ml-pid") === "p-bob");
    assert.equal(bobAfterSnap.querySelector("video"), bobVideo1, "cached <video> DOM node must be reused (===)");
    assert.equal(bobVideo1.classList.contains("is-ready"), true, ".is-ready must persist on reused video");
    assert.equal(resumePlayCalls, 1, "re-mounted paused <video> must resume playback via play()");
    assert.equal(bobVideo1.paused, false, "re-mounted <video> must no longer be paused");

    // R8-3: Screen share starts via slot_assign, then stops via (a) slot_assign omit and (b) room_snapshot screen_sharing=false.
    pc.ontrack({ track: { kind: "video" }, transceiver: { mid: "4" }, streams: [bobScrStream] });
    ws.onmessage({
      data: JSON.stringify({
        type: "room_snapshot",
        participants: [
          { pid: "p-alice", display_name: "Alice", audio_muted: false, video_muted: true, screen_sharing: false },
          { pid: "p-bob", display_name: "Bob", audio_muted: false, video_muted: false, screen_sharing: true },
        ],
      }),
    });
    ws.onmessage({
      data: JSON.stringify({
        type: "slot_assign",
        sub_version: 2,
        slots: [
          { mid: "3", pid: "p-bob", kind: "video", layer: 1, pause_reason: null },
          { mid: "4", pid: "p-bob", kind: "screen", layer: 1, pause_reason: null },
        ],
      }),
    });
    assert.ok(root.querySelector(".ml-share-wrap"), "share wrap must render when screen slot active");

    // (a) Stop via slot_assign omitting screen slot -> immediately returns to grid.
    ws.onmessage({
      data: JSON.stringify({
        type: "slot_assign",
        sub_version: 3,
        slots: [{ mid: "3", pid: "p-bob", kind: "video", layer: 1, pause_reason: null }],
      }),
    });
    assert.equal(root.querySelector(".ml-share-wrap"), null, "share wrap must disappear when screen slot removed");
    assert.ok(root.querySelector(".ml-grid"));

    // Start again, then (b) stop via room_snapshot screen_sharing: false (even before new slot_assign arrives).
    ws.onmessage({
      data: JSON.stringify({
        type: "room_snapshot",
        participants: [
          { pid: "p-alice", display_name: "Alice", audio_muted: false, video_muted: true, screen_sharing: false },
          { pid: "p-bob", display_name: "Bob", audio_muted: false, video_muted: false, screen_sharing: true },
        ],
      }),
    });
    ws.onmessage({
      data: JSON.stringify({
        type: "slot_assign",
        sub_version: 4,
        slots: [
          { mid: "3", pid: "p-bob", kind: "video", layer: 1, pause_reason: null },
          { mid: "4", pid: "p-bob", kind: "screen", layer: 1, pause_reason: null },
        ],
      }),
    });
    assert.ok(root.querySelector(".ml-share-wrap"));
    ws.onmessage({
      data: JSON.stringify({
        type: "room_snapshot",
        participants: [
          { pid: "p-alice", display_name: "Alice", audio_muted: false, video_muted: true, screen_sharing: false },
          { pid: "p-bob", display_name: "Bob", audio_muted: false, video_muted: false, screen_sharing: false },
        ],
      }),
    });
    assert.equal(root.querySelector(".ml-share-wrap"), null, "share wrap must disappear immediately on screen_sharing=false snapshot");
    assert.ok(root.querySelector(".ml-grid"));

    // Close menu by Escape or clicking leave; leaveCall also cleans up menu + video cache.
    await ui.leaveCall(false);
    assert.equal(root.querySelector(".ml-hang-menu"), null);
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    globalThis.document = origDoc;
    globalThis.matchMedia = origMatchMedia;
    globalThis.fetch = origFetch;
    globalThis.WebSocket = origWS;
    globalThis.RTCPeerConnection = origRTCPC;
    globalThis.Audio = origAudio;
    globalThis.MediaStream = origMediaStream;
  }

  const meetingCss = fs.readFileSync(new URL("./meeting.css", import.meta.url), "utf8");
  assert.match(meetingCss, /\.ml-tile-video\s*\{[^}]*opacity:\s*0;/);
  assert.match(meetingCss, /\.ml-tile-video\.is-ready\s*\{\s*opacity:\s*1;\s*\}/);
  assert.match(meetingCss, /\.ml-hang-menu\s*\{[^}]*position:\s*fixed;/);
});

test("Comma recvonly participant renders cleanly with avatar, muted badge, and no focus stealing", async () => {
  function makeClassList(node) {
    const getSet = () => new Set(String(node.className || "").split(/\s+/).filter(Boolean));
    const save = set => { node.className = [...set].join(" "); };
    return {
      add: (...c) => { const s = getSet(); c.forEach(x => x && s.add(x)); save(s); },
      remove: (...c) => { const s = getSet(); c.forEach(x => s.delete(x)); save(s); },
      toggle: (c, force) => {
        const s = getSet();
        const next = force === undefined ? !s.has(c) : !!force;
        if (next) s.add(c); else s.delete(c);
        save(s);
        return next;
      },
      contains: c => getSet().has(c),
    };
  }
  function makeEl(tag) {
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      className: "",
      textContent: "",
      hidden: false,
      dataset: {},
      attrs: {},
      append(...items) {
        for (const it of items) {
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.push(child);
        }
      },
      prepend(...items) {
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.unshift(child);
        }
      },
      insertBefore(newNode, ref) {
        newNode.parentNode = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, newNode);
        else node.children.push(newNode);
      },
      replaceChildren(...items) { node.children = []; node.append(...items); },
      remove() {
        if (!node.parentNode) return;
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
        node.parentNode = null;
      },
      setAttribute(k, v) { node.attrs[k] = String(v); if (k === "class") node.className = String(v); },
      getAttribute(k) { return node.attrs[k]; },
      querySelector(sel) {
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) return c;
          const hit = c.querySelector?.(sel);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) out.push(c);
          if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
      play() { return Promise.resolve(); },
      pause() {},
    };
    node.classList = makeClassList(node);
    return node;
  }
  function matches(n, sel) {
    if (sel.startsWith("#")) return n.id === sel.slice(1);
    if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
    if (sel.startsWith("[")) return sel.slice(1, -1) in (n.attrs || {});
    return n.tagName === sel.toUpperCase();
  }

  const origDoc = globalThis.document;
  const origMatchMedia = globalThis.matchMedia;
  const origFetch = globalThis.fetch;
  const origWS = globalThis.WebSocket;
  const origRTCPC = globalThis.RTCPeerConnection;
  const sockets = [];
  const root = makeEl("main");
  const conversation = makeEl("section");
  conversation.id = "conversation";
  const headerBar = makeEl("header");
  headerBar.id = "chat-bar";
  conversation.append(headerBar);
  root.append(conversation);

  globalThis.document = {
    head: makeEl("head"),
    createElement: makeEl,
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: t => ({ nodeType: 3, textContent: t }),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.fetch = async () => ({ ok: true, status: 200 });
  globalThis.WebSocket = class FakeWS {
    constructor(url) { this.url = url; this.readyState = 1; sockets.push(this); }
    send() {}
    close() { this.readyState = 3; }
  };
  globalThis.RTCPeerConnection = class FakePC {
    constructor() { this.transceivers = []; this.connectionState = "new"; }
    addTransceiver(k, o) { const t = { mid: String(this.transceivers.length), kindOrTrack: k, opts: o, sender: { async replaceTrack() {} } }; this.transceivers.push(t); return t; }
    async createOffer() { return { type: "offer", sdp: "v=0 o" }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription() {}
    async addIceCandidate() {}
    close() {}
  };

  let ui = null;
  try {
    ui = mountMeeting({
      root,
      lang: "zh",
      assets: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`avatar${i}`, `/avatar-${i}.webp`])),
      getRoom: () => ({ id: "ch-bot", writable: true, madeByMe: true }),
      myName: () => "Me",
      meetingRequest: async () => ({
        ok: true,
        status: 200,
        body: JSON.stringify({
          call_id: "call-bot",
          ticket: "tok-bot",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-me",
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }),
      }),
    });
    await ui.joinRoomCall("ch-bot");
    const ws = sockets[0];
    ws.onopen();
    ws.onmessage({
      data: JSON.stringify({
        type: "welcome",
        participants: [
          { pid: "p-me", display_name: "Me", audio_muted: false, video_muted: true, screen_sharing: false },
          { pid: "p-lin", display_name: "Lin", audio_muted: false, video_muted: true, screen_sharing: false },
          { pid: "p-comma", display_name: "Comma", audio_muted: true, video_muted: true, screen_sharing: false },
        ],
      }),
    });
    await new Promise(r => setTimeout(r, 15));
    const grid = root.querySelector(".ml-grid");
    assert.ok(grid.classList.contains("is-trio"));
    const botTile = grid.querySelectorAll(".ml-tile").find(t => t.getAttribute("data-ml-pid") === "p-comma");
    assert.ok(botTile, "Comma tile must render in grid");
    assert.equal(botTile.classList.contains("is-speaking"), false);
    assert.equal(botTile.querySelector("video"), null);
    assert.ok(botTile.querySelector(".ml-tile-muted"), "Comma muted badge must render");
    const botImg = botTile.querySelector(".ml-tile-avatar");
    assert.match(botImg.src, /^\/avatar-\d+\.webp$/);
    const botTag = botTile.querySelector(".ml-tile-tag");
    assert.equal(botTag.children.map(c => c.textContent).join(""), "Comma");
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    globalThis.document = origDoc;
    globalThis.matchMedia = origMatchMedia;
    globalThis.fetch = origFetch;
    globalThis.WebSocket = origWS;
    globalThis.RTCPeerConnection = origRTCPC;
  }
});

test("reconnect reconciles camOn to false when video track ended, and keeps live video track bound", async () => {
  const sockets = [];
  const pcs = [];
  const states = [];
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let retryFn = null;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 1000 || ms === 2000) { retryFn = fn; return { fake: true }; }
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = t => { if (t?.fake) return; origClearTimeout(t); };

  try {
    class FakeWS {
      constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
      send(d) { this.sent.push(JSON.parse(d)); }
      close() { this.readyState = 3; }
    }
    class FakePC {
      constructor() { this.transceivers = []; this.connectionState = "new"; pcs.push(this); }
      addTransceiver(k, o) {
        const t = { mid: String(this.transceivers.length), kindOrTrack: k, opts: o, sender: { track: typeof k === "object" ? k : null, async replaceTrack(tr) { this.track = tr; } } };
        this.transceivers.push(t);
        return t;
      }
      async createOffer() { return { type: "offer", sdp: "v=0 o" }; }
      async setLocalDescription(d) { this.localDescription = d; }
      async setRemoteDescription() {}
      async addIceCandidate() {}
      close() {}
    }

    const client = createMeetingClient({
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: FakePC,
      fetchImpl: async () => ({ ok: true, status: 200 }),
      onState: s => states.push(s),
    });

    await client.connect({
      call_id: "c-cam-rc",
      ticket: "tok-1",
      exp_utc_s: Math.floor(Date.now() / 1000) + 600,
      candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
    });

    const camTrack = { kind: "video", enabled: true, readyState: "live", stop() { this.readyState = "ended"; } };
    await client.setLocalStream({
      getAudioTracks: () => [{ kind: "audio", enabled: true, readyState: "live", stop() {} }],
      getVideoTracks: () => [camTrack],
      getTracks: () => [camTrack],
    });
    await client.setCamera(true);
    assert.equal(client.getState().camOn, true);

    // Reconnect #1 while video track is still live -> camOn stays true & cam transceiver carries track.
    const ws0 = sockets[0];
    ws0.onopen();
    ws0.onclose();
    retryFn();
    const ws1 = sockets[1];
    ws1.onopen();
    ws1.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
    await new Promise(r => origSetTimeout(r, 15));
    assert.equal(client.getState().camOn, true);
    assert.equal(pcs[0].transceivers[2].kindOrTrack, camTrack);

    // Reconnect #2 after video track ended -> camOn MUST reset to false & media_state reports video_muted: true!
    camTrack.readyState = "ended";
    ws1.onclose();
    retryFn();
    const ws2 = sockets[2];
    ws2.onopen();
    ws2.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
    await new Promise(r => origSetTimeout(r, 15));
    ws2.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 a" }) });
    await new Promise(r => origSetTimeout(r, 15));

    assert.equal(client.getState().camOn, false);
    assert.equal(pcs[1].transceivers[2].kindOrTrack, "video");
    const lastMedia = ws2.sent.filter(m => m.type === "media_state").at(-1);
    assert.equal(lastMedia.video_muted, true);
    client.disconnect(false);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("popover dismisses on outside click, Escape, room switch, and clearMeetings; share button follows getDisplayMedia; dark mobile collapsed bar keeps card surface", async () => {
  function makeClassList(node) {
    const getSet = () => new Set(String(node.className || "").split(/\s+/).filter(Boolean));
    const save = set => { node.className = [...set].join(" "); };
    return {
      add: (...c) => { const s = getSet(); c.forEach(x => x && s.add(x)); save(s); },
      remove: (...c) => { const s = getSet(); c.forEach(x => s.delete(x)); save(s); },
      toggle: (c, force) => {
        const s = getSet();
        const next = force === undefined ? !s.has(c) : !!force;
        if (next) s.add(c); else s.delete(c);
        save(s);
        return next;
      },
      contains: c => getSet().has(c),
    };
  }
  function matches(n, sel) {
    if (sel.startsWith("#")) return n.id === sel.slice(1);
    if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
    return n.tagName === sel.toUpperCase();
  }
  function makeEl(tag) {
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      className: "",
      textContent: "",
      hidden: false,
      dataset: {},
      attrs: {},
      style: { setProperty() {} },
      append(...items) {
        for (const it of items) {
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.push(child);
        }
      },
      prepend(...items) {
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.unshift(child);
        }
      },
      insertBefore(newNode, ref) {
        newNode.parentNode = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, newNode);
        else node.children.push(newNode);
      },
      replaceChildren(...items) { node.children = []; node.append(...items); },
      remove() {
        if (!node.parentNode) return;
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
        node.parentNode = null;
      },
      contains(target) { return target === node || node.children.some(c => c?.contains?.(target)); },
      setAttribute(k, v) { node.attrs[k] = String(v); if (k === "class") node.className = String(v); },
      getAttribute(k) { return node.attrs[k]; },
      addEventListener() {},
      querySelector(sel) {
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) return c;
          const hit = c.querySelector?.(sel);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) out.push(c);
          if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
      play() { return Promise.resolve(); },
      pause() {},
    };
    node.classList = makeClassList(node);
    return node;
  }

  const origDoc = globalThis.document;
  const origMatchMedia = globalThis.matchMedia;
  const origFetch = globalThis.fetch;
  const origWS = globalThis.WebSocket;
  const origRTCPC = globalThis.RTCPeerConnection;
  const origAudio = globalThis.Audio;
  const origMediaStream = globalThis.MediaStream;
  const origMediaDevicesDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, "mediaDevices");
  const docListeners = new Map();
  let currentRoom = { id: "ch-a", writable: true, madeByMe: true };

  const root = makeEl("main");
  root.id = "app";
  const conversation = makeEl("section");
  conversation.id = "conversation";
  const headerBar = makeEl("header");
  headerBar.id = "chat-bar";
  const callBtn = makeEl("button");
  callBtn.id = "ml-call-btn";
  const callSvg = makeEl("svg");
  callBtn.append(callSvg);
  headerBar.append(callBtn);
  conversation.append(headerBar);
  root.append(conversation);

  globalThis.document = {
    head: makeEl("head"),
    createElement: makeEl,
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: t => ({ nodeType: 3, textContent: t }),
    getElementById: id => id === "ml-call-btn" ? callBtn : null,
    querySelector: () => null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
  };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.Audio = function FakeAudio() {};
  globalThis.MediaStream = class FakeStream {
    constructor(tracks = []) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(t => t.kind === "audio"); }
    getVideoTracks() { return this.tracks.filter(t => t.kind === "video"); }
  };
  globalThis.fetch = async () => ({ ok: true, status: 200 });
  globalThis.WebSocket = class FakeWS {
    constructor() { this.readyState = 1; }
    send() {}
    close() { this.readyState = 3; }
  };
  globalThis.RTCPeerConnection = class FakePC {
    constructor() { this.transceivers = []; this.connectionState = "new"; }
    addTransceiver(k, o) { const t = { mid: String(this.transceivers.length), kindOrTrack: k, opts: o, sender: { async replaceTrack() {} } }; this.transceivers.push(t); return t; }
    async createOffer() { return { type: "offer", sdp: "v=0 o" }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription() {}
    async addIceCandidate() {}
    close() {}
  };

  let ui = null;
  try {
    ui = mountMeeting({
      root,
      lang: "zh",
      getRoom: () => currentRoom,
      getMyRootId: () => "root-me",
      myName: () => "Me",
      meetingRequest: async (_cid, op) => ({
        ok: true,
        status: 200,
        body: op === "join" ? JSON.stringify({
          call_id: "call-pop",
          ticket: "tok-pop",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-me",
          host_root_id: "root-me",
          can_moderate: true,
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }) : "{}",
      }),
    });

    const fire = (type, ev) => { for (const fn of [...(docListeners.get(type) || [])]) fn(ev); };

    // 1. Inside popover and #ml-call-btn do NOT dismiss; outside click dismisses & cleans up listeners.
    ui.openEntryPopover();
    const pop1 = root.querySelector(".ml-popover");
    assert.ok(pop1);
    assert.equal(docListeners.get("pointerdown")?.size, 1);
    assert.equal(docListeners.get("keydown")?.size, 1);
    fire("pointerdown", { target: pop1 });
    assert.ok(root.querySelector(".ml-popover"));
    fire("pointerdown", { target: callSvg });
    assert.ok(root.querySelector(".ml-popover"));
    fire("pointerdown", { target: conversation });
    assert.equal(root.querySelector(".ml-popover"), null);
    assert.equal(docListeners.get("pointerdown")?.size, 0);
    assert.equal(docListeners.get("keydown")?.size, 0);

    // 2. Escape dismisses & cleans up listeners.
    ui.openEntryPopover();
    assert.ok(root.querySelector(".ml-popover"));
    fire("keydown", { key: "Enter" });
    assert.ok(root.querySelector(".ml-popover"));
    fire("keydown", { key: "Escape" });
    assert.equal(root.querySelector(".ml-popover"), null);
    assert.equal(docListeners.get("pointerdown")?.size, 0);
    assert.equal(docListeners.get("keydown")?.size, 0);

    // 3. syncRoom() keeps popover open in same room, closes when room switches.
    ui.openEntryPopover();
    ui.syncRoom();
    assert.ok(root.querySelector(".ml-popover"));
    currentRoom = { id: "ch-b", writable: true, madeByMe: true };
    ui.syncRoom();
    assert.equal(root.querySelector(".ml-popover"), null);
    assert.equal(docListeners.get("pointerdown")?.size, 0);

    // 4. clearMeetings() closes popover & cleans up listeners.
    ui.openEntryPopover();
    assert.ok(root.querySelector(".ml-popover"));
    ui.clearMeetings();
    assert.equal(root.querySelector(".ml-popover"), null);
    assert.equal(docListeners.get("keydown")?.size, 0);

    // 5. Screen share button hidden when getDisplayMedia is unavailable, shown when available.
    Object.defineProperty(globalThis.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => new globalThis.MediaStream() } });
    await ui.joinRoomCall("ch-b");
    assert.equal(root.querySelector(".ml-stage").querySelectorAll("button").some(b => b.getAttribute("aria-label") === "共享屏幕"), false);
    await ui.leaveCall(false);

    Object.defineProperty(globalThis.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => new globalThis.MediaStream(), getDisplayMedia: async () => new globalThis.MediaStream() } });
    await ui.joinRoomCall("ch-b");
    assert.equal(root.querySelector(".ml-stage").querySelectorAll("button").some(b => b.getAttribute("aria-label") === "共享屏幕"), true);
    await ui.leaveCall(false);
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    globalThis.document = origDoc;
    globalThis.matchMedia = origMatchMedia;
    globalThis.fetch = origFetch;
    globalThis.WebSocket = origWS;
    globalThis.RTCPeerConnection = origRTCPC;
    globalThis.Audio = origAudio;
    globalThis.MediaStream = origMediaStream;
    if (origMediaDevicesDesc) Object.defineProperty(globalThis.navigator, "mediaDevices", origMediaDevicesDesc);
    else delete globalThis.navigator.mediaDevices;
  }

  // 6. Dark mode mobile collapsed bar keeps elevated card surface #242427.
  const css = fs.readFileSync(new URL("./meeting.css", import.meta.url), "utf8");
  assert.match(css, /\.ml-stage:not\(\.is-collapsed\),\s*\.ml-stage\.is-fullscreen\s*\{\s*background:\s*#161618;\s*\}/);
  assert.match(css, /@media \(prefers-color-scheme: dark\)[\s\S]*@media \(max-width: 767px\)\s*\{\s*\.ml-stage\.is-collapsed\s*\{\s*background:\s*#242427;\s*\}/);
});

function createMeetingDomHarness() {
  function makeClassList(node) {
    const getSet = () => new Set(String(node.className || "").split(/\s+/).filter(Boolean));
    const save = set => { node.className = [...set].join(" "); };
    return {
      add: (...c) => { const s = getSet(); c.forEach(x => x && s.add(x)); save(s); },
      remove: (...c) => { const s = getSet(); c.forEach(x => s.delete(x)); save(s); },
      toggle: (c, force) => {
        const s = getSet();
        const next = force === undefined ? !s.has(c) : !!force;
        if (next) s.add(c); else s.delete(c);
        save(s);
        return next;
      },
      contains: c => getSet().has(c),
    };
  }
  function matches(n, sel) {
    if (sel.startsWith("#")) return n.id === sel.slice(1);
    if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
    if (sel.startsWith("[")) {
      const k = sel.slice(1, -1);
      return k in (n.attrs || {});
    }
    return n.tagName === sel.toUpperCase();
  }
  function makeEl(tag) {
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      className: "",
      textContent: "",
      hidden: false,
      dataset: {},
      attrs: {},
      style: { setProperty() {} },
      getBoundingClientRect() { return { top: 640, right: 1200, left: 1120, bottom: 676, width: 80, height: 36 }; },
      append(...items) {
        for (const it of items) {
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.push(child);
        }
      },
      prepend(...items) {
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.unshift(child);
        }
      },
      insertBefore(newNode, ref) {
        newNode.parentNode = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, newNode);
        else node.children.push(newNode);
      },
      replaceChildren(...items) { node.children = []; node.append(...items); },
      remove() {
        if (!node.parentNode) return;
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
        node.parentNode = null;
      },
      contains(target) { return target === node || node.children.some(c => c?.contains?.(target)); },
      setAttribute(k, v) { node.attrs[k] = String(v); if (k === "class") node.className = String(v); },
      getAttribute(k) { return node.attrs[k]; },
      addEventListener() {},
      querySelector(sel) {
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) return c;
          const hit = c.querySelector?.(sel);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) out.push(c);
          if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
      play() { return Promise.resolve(); },
      pause() {},
    };
    node.classList = makeClassList(node);
    return node;
  }

  const root = makeEl("main");
  root.id = "app";
  const conversation = makeEl("section");
  conversation.id = "conversation";
  const headerBar = makeEl("header");
  headerBar.id = "chat-bar";
  conversation.append(headerBar);
  root.append(conversation);

  const orig = {
    document: globalThis.document,
    matchMedia: globalThis.matchMedia,
    fetch: globalThis.fetch,
    WebSocket: globalThis.WebSocket,
    RTCPeerConnection: globalThis.RTCPeerConnection,
    Audio: globalThis.Audio,
    MediaStream: globalThis.MediaStream,
    mediaDevicesDesc: Object.getOwnPropertyDescriptor(globalThis.navigator, "mediaDevices"),
  };
  const sockets = [];
  const pcs = [];
  const replacedTracks = [];

  globalThis.document = {
    head: makeEl("head"),
    createElement: makeEl,
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: t => ({ nodeType: 3, textContent: t }),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.Audio = function FakeAudio() {};
  globalThis.MediaStream = class FakeStream {
    constructor(tracks = []) { this.tracks = [...tracks]; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(t => t.kind === "audio"); }
    getVideoTracks() { return this.tracks.filter(t => t.kind === "video"); }
    addTrack(t) { this.tracks.push(t); }
  };
  globalThis.fetch = async () => ({ ok: true, status: 200 });
  globalThis.WebSocket = class FakeWS {
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
    send(d) { this.sent.push(JSON.parse(d)); }
    close() { this.readyState = 3; }
  };
  globalThis.RTCPeerConnection = class FakePC {
    constructor() { this.transceivers = []; this.connectionState = "new"; pcs.push(this); }
    addTransceiver(k, o) {
      const mid = String(this.transceivers.length);
      const t = {
        mid,
        kindOrTrack: k,
        opts: o,
        sender: {
          track: typeof k === "object" ? k : null,
          async replaceTrack(tr) {
            replacedTracks.push({ mid, track: tr });
            this.track = tr;
          },
        },
      };
      this.transceivers.push(t);
      return t;
    }
    async createOffer() { return { type: "offer", sdp: "v=0 o" }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription() {}
    async addIceCandidate() {}
    close() { this.connectionState = "closed"; }
  };

  return {
    root,
    sockets,
    pcs,
    replacedTracks,
    restore() {
      globalThis.document = orig.document;
      globalThis.matchMedia = orig.matchMedia;
      globalThis.fetch = orig.fetch;
      globalThis.WebSocket = orig.WebSocket;
      globalThis.RTCPeerConnection = orig.RTCPeerConnection;
      globalThis.Audio = orig.Audio;
      globalThis.MediaStream = orig.MediaStream;
      if (orig.mediaDevicesDesc) Object.defineProperty(globalThis.navigator, "mediaDevices", orig.mediaDevicesDesc);
      else delete globalThis.navigator.mediaDevices;
    },
  };
}

function makeFakeTrack(kind) {
  return {
    kind,
    enabled: true,
    readyState: "live",
    stopped: 0,
    stop() {
      this.stopped += 1;
      this.readyState = "ended";
    },
  };
}

test("P0 regression: mute -> leave only -> rejoin keeps track.enabled, hello.audio_muted, micOn, and button is-muted strictly aligned", async () => {
  const h = createMeetingDomHarness();
  const audioTracks = [];
  let ui = null;
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          const track = makeFakeTrack("audio");
          audioTracks.push(track);
          return new globalThis.MediaStream([track]);
        },
      },
    });
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => ({ id: "ch-p0", writable: true, madeByMe: false }),
      myName: () => "Lin",
      meetingRequest: async (_cid, op) => ({
        ok: true,
        status: 200,
        body: op === "join" ? JSON.stringify({
          call_id: "call-p0",
          ticket: `tok-${h.sockets.length + 1}`,
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-lin",
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }) : "{}",
      }),
    });

    // Call 1: starts unmuted everywhere.
    await ui.joinRoomCall("ch-p0");
    h.sockets[0].onopen();
    const hello1 = h.sockets[0].sent.find(m => m.type === "hello");
    const micBtn1 = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风");
    assert.equal(ui.getState().micOn, true);
    assert.equal(audioTracks[0].enabled, true);
    assert.equal(hello1.device_state.audio_muted, false);
    assert.equal(micBtn1.classList.contains("is-muted"), false);

    // Mute during Call 1.
    micBtn1.onclick();
    assert.equal(ui.getState().micOn, false);
    assert.equal(audioTracks[0].enabled, false);
    assert.equal(h.sockets[0].sent.at(-1).type, "media_state");
    assert.equal(h.sockets[0].sent.at(-1).audio_muted, true);
    assert.equal(h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风").classList.contains("is-muted"), true);

    // Leave only, then rejoin on the same page.
    await ui.leaveCall(false);
    assert.equal(ui.getState().inCall, false);
    assert.equal(audioTracks[0].readyState, "ended");

    await ui.joinRoomCall("ch-p0");
    h.sockets[1].onopen();
    const hello2 = h.sockets[1].sent.find(m => m.type === "hello");
    const micBtn2 = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风");
    assert.equal(ui.getState().micOn, false);
    assert.equal(audioTracks[1].enabled, false, "rejoined audio track must remain disabled when muted");
    assert.equal(hello2.device_state.audio_muted, true, "rejoined hello must report audio_muted: true");
    assert.equal(micBtn2.classList.contains("is-muted"), true, "rejoined mic button must show is-muted");

    // Unmuting after rejoin flips all four surfaces back to unmuted together.
    micBtn2.onclick();
    assert.equal(ui.getState().micOn, true);
    assert.equal(audioTracks[1].enabled, true);
    assert.equal(h.sockets[1].sent.at(-1).audio_muted, false);
    assert.equal(h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风").classList.contains("is-muted"), false);
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
  }
});

test("P1 regression: delayed camera and screen-share permission grants after hangup stop all tracks and never publish", async () => {
  const h = createMeetingDomHarness();
  let resolveCam = null;
  let resolveScreen = null;
  let ui = null;
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async (constraints) => {
          if (constraints?.video) {
            return new Promise(resolve => { resolveCam = resolve; });
          }
          return new globalThis.MediaStream([makeFakeTrack("audio")]);
        },
        getDisplayMedia: async () => new Promise(resolve => { resolveScreen = resolve; }),
      },
    });
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => ({ id: "ch-p1-perm", writable: true, madeByMe: false }),
      myName: () => "Maya",
      meetingRequest: async (_cid, op) => ({
        ok: true,
        status: 200,
        body: op === "join" ? JSON.stringify({
          call_id: "call-p1-perm",
          ticket: "tok-p1-perm",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-maya",
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }) : "{}",
      }),
    });

    await ui.joinRoomCall("ch-p1-perm");
    const ws = h.sockets[0];
    ws.onopen();
    ws.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-maya", display_name: "Maya" }] }) });
    await new Promise(r => setTimeout(r, 15));

    const stage = h.root.querySelector(".ml-stage");
    const camBtn = stage.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
    const shareBtn = stage.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕");

    // Start both permission prompts, then hang up before either resolves.
    const camPromise = camBtn.onclick();
    const sharePromise = shareBtn.onclick();
    assert.equal(typeof resolveCam, "function");
    assert.equal(typeof resolveScreen, "function");
    h.replacedTracks.length = 0;

    await ui.leaveCall(false);
    assert.equal(ui.getState().inCall, false);

    // Late permission grants resolve after hangup -> every returned track must be stopped immediately.
    const lateCamTrack = makeFakeTrack("video");
    const lateCamAudioTrack = makeFakeTrack("audio");
    const lateScrTrack = makeFakeTrack("video");
    const lateScrAudioTrack = makeFakeTrack("audio");
    resolveCam(new globalThis.MediaStream([lateCamTrack, lateCamAudioTrack]));
    resolveScreen(new globalThis.MediaStream([lateScrTrack, lateScrAudioTrack]));
    await Promise.all([camPromise, sharePromise]);

    assert.equal(ui.getState().inCall, false);
    assert.equal(ui.getState().camOn, false);
    assert.equal(ui.getState().screenOn, false);
    assert.equal(lateCamTrack.readyState, "ended");
    assert.equal(lateCamAudioTrack.readyState, "ended");
    assert.equal(lateScrTrack.readyState, "ended");
    assert.equal(lateScrAudioTrack.readyState, "ended");
    assert.equal(h.replacedTracks.some(r => r.track === lateCamTrack || r.track === lateScrTrack), false);
    assert.equal(h.root.querySelector(".ml-stage"), null);

    // Superseded camera request inside an active call also stops the stale stream.
    let resolveStaleCam = null;
    const origGetUserMedia = globalThis.navigator.mediaDevices.getUserMedia;
    globalThis.navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (constraints?.video) return new Promise(resolve => { resolveStaleCam = resolve; });
      return new globalThis.MediaStream([makeFakeTrack("audio")]);
    };
    const client = createMeetingClient({
      WebSocketImpl: globalThis.WebSocket,
      RTCPeerConnectionImpl: globalThis.RTCPeerConnection,
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });
    await client.connect({
      call_id: "call-sup",
      ticket: "tok-sup",
      exp_utc_s: Math.floor(Date.now() / 1000) + 300,
      candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
    });
    h.sockets.at(-1).onopen();
    h.sockets.at(-1).onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
    await new Promise(r => setTimeout(r, 10));
    h.replacedTracks.length = 0;

    const pOn = client.setCamera(true, globalThis.navigator.mediaDevices.getUserMedia);
    const pOff = client.setCamera(false, globalThis.navigator.mediaDevices.getUserMedia);
    const staleTrack = makeFakeTrack("video");
    resolveStaleCam(new globalThis.MediaStream([staleTrack]));
    await Promise.all([pOn, pOff]);
    assert.equal(staleTrack.readyState, "ended");
    assert.equal(client.getState().camOn, false);
    assert.equal(h.replacedTracks.some(r => r.track === staleTrack), false);
    client.disconnect(false);
    globalThis.navigator.mediaDevices.getUserMedia = origGetUserMedia;
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
  }
});

test("P1 regression: join response can_moderate boolean controls end-for-everyone menu with legacy fallback", async () => {
  const h = createMeetingDomHarness();
  let joinPayload = {};
  let room = { id: "ch-mod", writable: true, madeByMe: false };
  let ui = null;
  try {
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => room,
      getMyRootId: () => "root-member",
      myName: () => "Lin",
      meetingRequest: async (_cid, op) => ({
        ok: true,
        status: 200,
        body: op === "join" ? JSON.stringify({
          call_id: "call-mod",
          ticket: "tok-mod",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-lin",
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
          ...joinPayload,
        }) : "{}",
      }),
    });

    // 1. Non-owner member (madeByMe=false) with server can_moderate=true -> shows menu with 全员结束通话.
    room = { id: "ch-mod", writable: true, madeByMe: false };
    joinPayload = { host_root_id: "root-owner", can_moderate: true };
    await ui.joinRoomCall("ch-mod");
    const hangMenuBtn = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-haspopup") === "menu");
    assert.ok(hangMenuBtn, "can_moderate=true must render hangup menu even when madeByMe=false");
    hangMenuBtn.onclick({ stopPropagation() {} });
    const items = h.root.querySelector(".ml-hang-menu").querySelectorAll("button");
    assert.equal(items.some(b => b.textContent === "仅自己离开"), true);
    assert.equal(items.some(b => b.textContent === "全员结束通话"), true);
    await ui.leaveCall(false);

    // 2. Explicit can_moderate=false overrides room owner / host_root_id fallback -> leave only button.
    room = { id: "ch-mod", writable: true, madeByMe: true };
    joinPayload = { host_root_id: "root-member", can_moderate: false };
    await ui.joinRoomCall("ch-mod");
    assert.equal(h.root.querySelector(".ml-stage").querySelectorAll("button").some(b => b.getAttribute("aria-haspopup") === "menu"), false);
    await ui.leaveCall(false);

    // 3. Legacy response omitting can_moderate falls back to host_root_id / madeByMe.
    room = { id: "ch-mod", writable: true, madeByMe: false };
    joinPayload = { host_root_id: "root-owner" };
    await ui.joinRoomCall("ch-mod");
    assert.equal(h.root.querySelector(".ml-stage").querySelectorAll("button").some(b => b.getAttribute("aria-haspopup") === "menu"), false);
    await ui.leaveCall(false);

    room = { id: "ch-mod", writable: true, madeByMe: true };
    joinPayload = {};
    await ui.joinRoomCall("ch-mod");
    assert.equal(h.root.querySelector(".ml-stage").querySelectorAll("button").some(b => b.getAttribute("aria-haspopup") === "menu"), true);
    await ui.leaveCall(false);
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
  }
});

test("P0 regression: reconnect and ticket-expiry refresh send expected_call_id, abort on 409/404/410 or mismatched/missing call_id, and preserve media state on same-call reconnect", async () => {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let scheduledRetry = null;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 1000 || ms === 2000 || ms === 4000) {
      scheduledRetry = fn;
      return { fakeRetry: true };
    }
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = t => {
    if (t?.fakeRetry) return;
    origClearTimeout(t);
  };

  async function runScenario({ initialExpOffsetS, refreshResponse, muteBeforeDrop = false, camBeforeDrop = false, shareBeforeDrop = false, triggerExpiry = false }) {
    const h = createMeetingDomHarness();
    const joinBodies = [];
    const audioTracks = [];
    const videoTracks = [];
    const screenTracks = [];
    let ui = null;
    let joinCount = 0;

    try {
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async constraints => {
            if (constraints?.video) {
              const vt = makeFakeTrack("video");
              videoTracks.push(vt);
              return new globalThis.MediaStream([vt]);
            }
            const at = makeFakeTrack("audio");
            audioTracks.push(at);
            return new globalThis.MediaStream([at]);
          },
          getDisplayMedia: async () => {
            const st = makeFakeTrack("video");
            screenTracks.push(st);
            return new globalThis.MediaStream([st]);
          },
        },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: "ch-rc", writable: true, madeByMe: false }),
        myName: () => "Lin",
        meetingRequest: async (_cid, op, payloadJson) => {
          if (op !== "join") return { ok: true, status: 200, body: "{}" };
          const body = JSON.parse(payloadJson || "{}");
          joinBodies.push(body);
          joinCount += 1;
          if (joinCount === 1) {
            return {
              ok: true,
              status: 200,
              body: JSON.stringify({
                call_id: "call-A",
                ticket: "tok-A1",
                exp_utc_s: Math.floor(Date.now() / 1000) + initialExpOffsetS,
                participant_id: "p-lin",
                started_at_ms: Date.now(),
                candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
              }),
            };
          }
          return refreshResponse(body, joinCount);
        },
      });

      scheduledRetry = null;
      await ui.joinRoomCall("ch-rc");
      const ws0 = h.sockets[0];
      ws0.onopen();
      ws0.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
      await new Promise(r => origSetTimeout(r, 15));

      if (muteBeforeDrop) {
        const micBtn = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风");
        micBtn.onclick();
      }
      if (camBeforeDrop) {
        const camBtn = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
        await camBtn.onclick();
      }
      if (shareBeforeDrop) {
        const shareBtn = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕");
        await shareBtn.onclick();
      }

      ws0.onclose();
      if (!triggerExpiry) {
        assert.equal(typeof scheduledRetry, "function", "non-expired drop should schedule reconnect");
        await scheduledRetry();
      }
      await new Promise(r => origSetTimeout(r, 25));

      return { ui, h, joinBodies, audioTracks, videoTracks, screenTracks };
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      h.restore();
    }
  }

  try {
    // 1. WS reconnect path: 409 aborts cleanly, stops all tracks, never opens another WS, never falls back to tok-A1.
    for (const status of [409, 404, 410]) {
      const res = await runScenario({
        initialExpOffsetS: 300,
        camBeforeDrop: true,
        shareBeforeDrop: true,
        refreshResponse: () => ({ ok: false, status, body: JSON.stringify({ error: status === 409 ? "meeting_call_mismatch" : "not_found" }) }),
      });
      assert.equal("expected_call_id" in res.joinBodies[0], false, "initial join must omit expected_call_id");
      assert.equal(res.joinBodies[1].expected_call_id, "call-A");
      assert.equal(res.h.sockets.length, 1, `status ${status} must not dial a second WS`);
      assert.equal(res.ui.getState().inCall, false);
      assert.equal(res.audioTracks[0].readyState, "ended");
      assert.equal(res.videoTracks[0].readyState, "ended");
      assert.equal(res.screenTracks[0].readyState, "ended");
    }

    // 2. WS reconnect path: legacy server returning call_id=call-B (or missing call_id) fails closed.
    for (const badBody of [
      { call_id: "call-B", ticket: "tok-B", exp_utc_s: Math.floor(Date.now() / 1000) + 300, candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }] },
      { ticket: "tok-no-id", exp_utc_s: Math.floor(Date.now() / 1000) + 300, candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }] },
    ]) {
      const res = await runScenario({
        initialExpOffsetS: 300,
        camBeforeDrop: true,
        shareBeforeDrop: true,
        refreshResponse: () => ({ ok: true, status: 200, body: JSON.stringify(badBody) }),
      });
      assert.equal(res.joinBodies[1].expected_call_id, "call-A");
      assert.equal(res.h.sockets.length, 1, "mismatched/missing call_id must never open WS to call-B");
      assert.equal(res.ui.getState().inCall, false);
      assert.equal(res.audioTracks[0].readyState, "ended");
      assert.equal(res.videoTracks[0].readyState, "ended");
      assert.equal(res.screenTracks[0].readyState, "ended");
    }

    // 3. Ticket-expiry path: 409 and call_id=call-B both abort cleanly and stop all tracks.
    {
      const res409 = await runScenario({
        initialExpOffsetS: -5,
        camBeforeDrop: true,
        shareBeforeDrop: true,
        triggerExpiry: true,
        refreshResponse: () => ({ ok: false, status: 409, body: JSON.stringify({ error: "no_active_meeting" }) }),
      });
      assert.equal(res409.joinBodies[1].expected_call_id, "call-A");
      assert.equal(res409.h.sockets.length, 1);
      assert.equal(res409.ui.getState().inCall, false);
      assert.equal(res409.audioTracks[0].readyState, "ended");
      assert.equal(res409.videoTracks[0].readyState, "ended");
      assert.equal(res409.screenTracks[0].readyState, "ended");

      const resB = await runScenario({
        initialExpOffsetS: -5,
        camBeforeDrop: true,
        shareBeforeDrop: true,
        triggerExpiry: true,
        refreshResponse: () => ({
          ok: true,
          status: 200,
          body: JSON.stringify({
            call_id: "call-B",
            ticket: "tok-B",
            exp_utc_s: Math.floor(Date.now() / 1000) + 300,
            candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }],
          }),
        }),
      });
      assert.equal(resB.joinBodies[1].expected_call_id, "call-A");
      assert.equal(resB.h.sockets.length, 1);
      assert.equal(resB.ui.getState().inCall, false);
      assert.equal(resB.audioTracks[0].readyState, "ended");
      assert.equal(resB.videoTracks[0].readyState, "ended");
      assert.equal(resB.screenTracks[0].readyState, "ended");
    }

    // 4. Normal same-call reconnect: sends expected_call_id=call-A, gets call-A, reconnects keeping mute/cam state.
    {
      const h = createMeetingDomHarness();
      const audioTracks = [];
      const videoTracks = [];
      const joinBodies = [];
      let ui = null;
      let joinCount = 0;
      try {
        Object.defineProperty(globalThis.navigator, "mediaDevices", {
          configurable: true,
          value: {
            getUserMedia: async constraints => {
              if (constraints?.video) {
                const vt = makeFakeTrack("video");
                videoTracks.push(vt);
                return new globalThis.MediaStream([vt]);
              }
              const at = makeFakeTrack("audio");
              audioTracks.push(at);
              return new globalThis.MediaStream([at]);
            },
          },
        });
        ui = mountMeeting({
          root: h.root,
          lang: "zh",
          getRoom: () => ({ id: "ch-rc-ok", writable: true, madeByMe: false }),
          myName: () => "Lin",
          meetingRequest: async (_cid, op, payloadJson) => {
            if (op !== "join") return { ok: true, status: 200, body: "{}" };
            const body = JSON.parse(payloadJson || "{}");
            joinBodies.push(body);
            joinCount += 1;
            return {
              ok: true,
              status: 200,
              body: JSON.stringify({
                call_id: "call-A",
                ticket: `tok-A${joinCount}`,
                exp_utc_s: Math.floor(Date.now() / 1000) + 300,
                participant_id: "p-lin",
                started_at_ms: Date.now(),
                candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
              }),
            };
          },
        });
        scheduledRetry = null;
        await ui.joinRoomCall("ch-rc-ok");
        const ws0 = h.sockets[0];
        ws0.onopen();
        ws0.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
        await new Promise(r => origSetTimeout(r, 15));

        const micBtn = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风");
        micBtn.onclick(); // mute
        const camBtn = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
        await camBtn.onclick(); // cam on

        ws0.onclose();
        await scheduledRetry();
        await new Promise(r => origSetTimeout(r, 20));
        assert.equal(joinBodies[0].expected_call_id, undefined);
        assert.equal(joinBodies[1].expected_call_id, "call-A");
        assert.equal(h.sockets.length, 2);
        assert.match(h.sockets[1].url, /ticket=tok-A2/);
        h.sockets[1].onopen();
        const hello2 = h.sockets[1].sent.find(m => m.type === "hello");
        assert.equal(ui.getState().inCall, true);
        assert.equal(ui.getState().micOn, false);
        assert.equal(ui.getState().camOn, true);
        assert.equal(audioTracks[0].enabled, false);
        assert.equal(videoTracks[0].enabled, true);
        assert.deepEqual(hello2.device_state, { audio_muted: true, video_muted: false });
      } finally {
        if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
        h.restore();
      }
    }

    // 5. Direct createMeetingClient guard rejects mismatched call_id returned from custom refreshTicket on both paths.
    for (const expOffsetS of [300, -5]) {
      const h = createMeetingDomHarness();
      let endedReason = null;
      const track = makeFakeTrack("audio");
      const client = createMeetingClient({
        WebSocketImpl: globalThis.WebSocket,
        RTCPeerConnectionImpl: globalThis.RTCPeerConnection,
        fetchImpl: async () => ({ ok: true, status: 200 }),
        onEnded: r => { endedReason = r; },
        refreshTicket: async expected => {
          assert.equal(expected, "call-A");
          return {
            call_id: "call-B",
            ticket: "tok-B",
            exp_utc_s: Math.floor(Date.now() / 1000) + 300,
            candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }],
          };
        },
      });
      try {
        await client.connect({
          call_id: "call-A",
          ticket: "tok-A",
          exp_utc_s: Math.floor(Date.now() / 1000) + expOffsetS,
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        });
        await client.setLocalStream(new globalThis.MediaStream([track]));
        scheduledRetry = null;
        h.sockets[0].onclose();
        if (expOffsetS > 0) await scheduledRetry();
        await new Promise(r => origSetTimeout(r, 20));
        assert.equal(h.sockets.length, 1);
        assert.equal(endedReason, "call_mismatch");
        assert.equal(track.readyState, "ended");
      } finally {
        client.disconnect(false);
        h.restore();
      }
    }
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("P1-4/P1-5/P2-1 regression: started lifecycle retry/dedup/empty-room rejoin and mic denial retry", async () => {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let scheduledRetry = null;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 1000 || ms === 2000 || ms === 4000) {
      scheduledRetry = fn;
      return { fakeRetry: true };
    }
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = t => {
    if (t?.fakeRetry) return;
    origClearTimeout(t);
  };

  try {
    // (a) P1-4: Leave while first join awaits getUserMedia -> second join connects and sends started exactly once; reconnect does not duplicate.
    {
      const h = createMeetingDomHarness();
      const sentEvents = [];
      let resolveFirstMic = null;
      let micCalls = 0;
      let ui = null;
      try {
        Object.defineProperty(globalThis.navigator, "mediaDevices", {
          configurable: true,
          value: {
            getUserMedia: async () => {
              micCalls += 1;
              if (micCalls === 1) return new Promise(resolve => { resolveFirstMic = resolve; });
              return new globalThis.MediaStream([makeFakeTrack("audio")]);
            },
          },
        });
        ui = mountMeeting({
          root: h.root,
          lang: "zh",
          getRoom: () => ({ id: "ch-p14", writable: true, madeByMe: true }),
          myName: () => "Lin",
          sendMeetingEvent: (rid, cmid, bodyJson) => sentEvents.push({ rid, cmid, body: JSON.parse(bodyJson) }),
          meetingRequest: async (_cid, op) => ({
            ok: true,
            status: 200,
            body: op === "join" ? JSON.stringify({
              call_id: "call-p14",
              ticket: `tok-${h.sockets.length + 1}`,
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-lin",
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }) : "{}",
          }),
        });

        const firstJoin = ui.joinRoomCall("ch-p14");
        await new Promise(r => origSetTimeout(r, 10));
        await ui.leaveCall(false);
        const staleTrack = makeFakeTrack("audio");
        resolveFirstMic(new globalThis.MediaStream([staleTrack]));
        await firstJoin;
        await new Promise(r => origSetTimeout(r, 0));
        assert.equal(staleTrack.readyState, "ended");
        assert.equal(sentEvents.length, 0);

        await ui.joinRoomCall("ch-p14");
        const ws1 = h.sockets.at(-1);
        ws1.onopen();
        ws1.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
        await new Promise(r => origSetTimeout(r, 15));
        assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 1);

        // Same-call reconnect must NOT re-emit started.
        scheduledRetry = null;
        ws1.onclose();
        await scheduledRetry();
        await new Promise(r => origSetTimeout(r, 15));
        const ws2 = h.sockets.at(-1);
        assert.notEqual(ws2, ws1);
        ws2.onopen();
        ws2.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
        await new Promise(r => origSetTimeout(r, 15));
        assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 1);
      } finally {
        if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
        h.restore();
      }
    }

    // (b) P1-4 dedup: Already saw started for call-id AND welcome has another participant -> do NOT duplicate started.
    {
      const h = createMeetingDomHarness();
      const sentEvents = [];
      let ui = null;
      try {
        Object.defineProperty(globalThis.navigator, "mediaDevices", {
          configurable: true,
          value: { getUserMedia: async () => new globalThis.MediaStream([makeFakeTrack("audio")]) },
        });
        ui = mountMeeting({
          root: h.root,
          lang: "zh",
          getRoom: () => ({ id: "ch-dedup", writable: true, madeByMe: false }),
          myName: () => "Maya",
          sendMeetingEvent: (rid, cmid, bodyJson) => sentEvents.push({ rid, cmid, body: JSON.parse(bodyJson) }),
          meetingRequest: async (_cid, op) => ({
            ok: true,
            status: 200,
            body: op === "join" ? JSON.stringify({
              call_id: "call-dedup",
              ticket: "tok-d1",
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-maya",
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }) : "{}",
          }),
        });
        ui.receiveMeetingEvent("ch-dedup", 1, "u-lin", "Lin", false, Date.now(), buildMeetingLifecycleBody({ kind: "started", callId: "call-dedup" }));
        await ui.joinRoomCall("ch-dedup");
        h.sockets[0].onopen();
        h.sockets[0].onmessage({
          data: JSON.stringify({
            type: "welcome",
            participants: [
              { pid: "p-lin", display_name: "Lin" },
              { pid: "p-maya", display_name: "Maya" },
            ],
          }),
        });
        await new Promise(r => origSetTimeout(r, 15));
        assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 0);
      } finally {
        if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
        h.restore();
      }
    }

    // (c) P1-5 empty-room rejoin: Same call-id already had started, but fresh beginCall sees zero other participants -> re-emit started once; reconnect does not.
    {
      const h = createMeetingDomHarness();
      const sentEvents = [];
      let ui = null;
      try {
        Object.defineProperty(globalThis.navigator, "mediaDevices", {
          configurable: true,
          value: { getUserMedia: async () => new globalThis.MediaStream([makeFakeTrack("audio")]) },
        });
        ui = mountMeeting({
          root: h.root,
          lang: "zh",
          getRoom: () => ({ id: "ch-empty", writable: true, madeByMe: true }),
          myName: () => "Lin",
          sendMeetingEvent: (rid, cmid, bodyJson) => sentEvents.push({ rid, cmid, body: JSON.parse(bodyJson) }),
          meetingRequest: async (_cid, op) => ({
            ok: true,
            status: 200,
            body: op === "join" ? JSON.stringify({
              call_id: "call-empty",
              ticket: `tok-e-${h.sockets.length + 1}`,
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-lin",
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }) : "{}",
          }),
        });
        ui.receiveMeetingEvent("ch-empty", 1, "u-lin", "Lin", true, Date.now(), buildMeetingLifecycleBody({ kind: "started", callId: "call-empty" }));
        await ui.joinRoomCall("ch-empty");
        h.sockets[0].onopen();
        h.sockets[0].onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
        await new Promise(r => origSetTimeout(r, 15));
        assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 1);

        // Reconnect inside the same beginCall must NOT emit started a second time even while alone.
        scheduledRetry = null;
        h.sockets[0].onclose();
        await scheduledRetry();
        await new Promise(r => origSetTimeout(r, 15));
        h.sockets[1].onopen();
        h.sockets[1].onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
        await new Promise(r => origSetTimeout(r, 15));
        assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 1);
      } finally {
        if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
        h.restore();
      }
    }

    // (d) P2-1: Mic permission denial sets micOn=false and is-muted; clicking mic retries getUserMedia and recovers on grant.
    {
      const h = createMeetingDomHarness();
      let mode = "deny";
      const grantedTracks = [];
      let ui = null;
      try {
        Object.defineProperty(globalThis.navigator, "mediaDevices", {
          configurable: true,
          value: {
            getUserMedia: async () => {
              if (mode === "deny") throw new Error("NotAllowedError");
              const t = makeFakeTrack("audio");
              grantedTracks.push(t);
              return new globalThis.MediaStream([t]);
            },
          },
        });
        ui = mountMeeting({
          root: h.root,
          lang: "zh",
          getRoom: () => ({ id: "ch-mic-deny", writable: true, madeByMe: false }),
          myName: () => "Lin",
          meetingRequest: async (_cid, op) => ({
            ok: true,
            status: 200,
            body: op === "join" ? JSON.stringify({
              call_id: "call-mic-deny",
              ticket: "tok-md",
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-lin",
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }) : "{}",
          }),
        });

        await ui.joinRoomCall("ch-mic-deny");
        h.sockets[0].onopen();
        const hello = h.sockets[0].sent.find(m => m.type === "hello");
        assert.equal(ui.getState().micOn, false);
        assert.equal(hello.device_state.audio_muted, true);
        assert.equal(h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风").classList.contains("is-muted"), true);

        // Retry still denied -> falls back to muted.
        await h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风").onclick();
        assert.equal(ui.getState().micOn, false);
        assert.equal(h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风").classList.contains("is-muted"), true);

        // Retry granted -> micOn=true, track attached & enabled, is-muted cleared.
        mode = "allow";
        await h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风").onclick();
        assert.equal(ui.getState().micOn, true);
        assert.equal(grantedTracks.length, 1);
        assert.equal(grantedTracks[0].enabled, true);
        assert.equal(h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风").classList.contains("is-muted"), false);
      } finally {
        if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
        h.restore();
      }
    }
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("hangup menu regression: stays anchored across room_snapshot redraws, skips no-op rebuilds, clamps to viewport, handles resize/scroll, and toggles in 1 click", async () => {
  const h = createMeetingDomHarness();
  const winListeners = new Map();
  const origWindow = globalThis.window;
  let rectMode = "connected";
  const origCreateEl = globalThis.document.createElement;

  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener(type, fn, opts) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
      void opts;
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
  };
  globalThis.document.createElement = tag => {
    const node = origCreateEl(tag);
    node.style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
    node.offsetWidth = 160;
    node.offsetHeight = 84;
    node.getBoundingClientRect = () => {
      if (node.className?.includes("ml-hang-menu")) {
        return { top: 500, left: 900, right: 1060, bottom: 584, width: 160, height: 84 };
      }
      if (!node.isConnected) {
        return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
      }
      if (rectMode === "edge") {
        return { top: 20, left: 10, right: 80, bottom: 54, width: 70, height: 34 };
      }
      return { top: 410, left: 740, right: 824, bottom: 444, width: 84, height: 34 };
    };
    const origAppend = node.append.bind(node);
    const origPrepend = node.prepend.bind(node);
    const origInsertBefore = node.insertBefore.bind(node);
    const origReplace = node.replaceChildren.bind(node);
    const markTree = (el, val) => {
      if (!el || el.nodeType === 3) return;
      el.isConnected = val;
      for (const c of el.children || []) markTree(c, val);
    };
    node.append = (...items) => {
      origAppend(...items);
      if (node.isConnected) for (const it of items) markTree(it, true);
    };
    node.prepend = (...items) => {
      origPrepend(...items);
      if (node.isConnected) for (const it of items) markTree(it, true);
    };
    node.insertBefore = (newNode, ref) => {
      origInsertBefore(newNode, ref);
      if (node.isConnected) markTree(newNode, true);
    };
    node.replaceChildren = (...items) => {
      for (const c of node.children || []) markTree(c, false);
      origReplace(...items);
    };
    return node;
  };
  const markConnected = (el, val) => {
    if (!el || el.nodeType === 3) return;
    el.isConnected = val;
    for (const c of el.children || []) markConnected(c, val);
  };
  markConnected(h.root, true);
  {
    const conv = h.root.querySelector("#conversation");
    const origPrepend = conv.prepend.bind(conv);
    conv.prepend = (...items) => {
      origPrepend(...items);
      for (const it of items) markConnected(it, true);
    };
    const origInsertBefore = conv.insertBefore.bind(conv);
    conv.insertBefore = (newNode, ref) => {
      origInsertBefore(newNode, ref);
      markConnected(newNode, true);
    };
    const origAppend = h.root.append.bind(h.root);
    h.root.append = (...items) => {
      origAppend(...items);
      for (const it of items) markConnected(it, true);
    };
  }

  let ui = null;
  try {
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => ({ id: "ch-hang", writable: true, madeByMe: true }),
      getMyRootId: () => "root-lin",
      myName: () => "Lin",
      meetingRequest: async (_cid, op) => ({
        ok: true,
        status: 200,
        body: op === "join" ? JSON.stringify({
          call_id: "call-hang",
          ticket: "tok-hang",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-lin",
          host_root_id: "root-lin",
          can_moderate: true,
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }) : "{}",
      }),
    });

    await ui.joinRoomCall("ch-hang");
    const ws = h.sockets[0];
    ws.onopen();
    ws.onmessage({
      data: JSON.stringify({
        type: "welcome",
        participants: [{ pid: "p-lin", display_name: "Lin", audio_muted: false, video_muted: true, screen_sharing: false }],
      }),
    });
    await new Promise(r => setTimeout(r, 15));

    const stage = h.root.querySelector(".ml-stage");
    const hangBtn1 = stage.querySelectorAll("button").find(b => b.getAttribute("aria-haspopup") === "menu");
    assert.ok(hangBtn1, "moderator must have hangup menu button");
    assert.ok(hangBtn1.querySelector(".ml-hang-chevron"), "moderator hangup button must include chevron indicator");

    // Open menu once -> positioned directly above hangup button, resize/scroll listeners registered.
    hangBtn1.onclick({ stopPropagation() {} });
    const menu = h.root.querySelector(".ml-hang-menu");
    assert.ok(menu);
    assert.equal(menu.style.props["--ml-hang-right"], `${1280 - 824}px`);
    assert.equal(menu.style.props["--ml-hang-bottom"], `${720 - 410 + 8}px`);
    assert.equal(winListeners.get("resize")?.size, 1);
    assert.equal(winListeners.get("scroll")?.size, 1);

    // Identical room_snapshot must NOT destroy hangBtn1 (preserves :hover/focus!).
    ws.onmessage({
      data: JSON.stringify({
        type: "room_snapshot",
        participants: [{ pid: "p-lin", display_name: "Lin", audio_muted: false, video_muted: true, screen_sharing: false }],
      }),
    });
    const hangBtnSame = stage.querySelectorAll("button").find(b => b.getAttribute("aria-haspopup") === "menu");
    assert.equal(hangBtnSame, hangBtn1, "identical room_snapshot must skip stage DOM teardown");
    assert.equal(h.root.querySelector(".ml-hang-menu"), menu);

    // Structural room_snapshot (new participant) rebuilds stage, MUST keep menu anchored in viewport (never 1280/728!).
    for (let i = 1; i <= 3; i++) {
      const plist = [{ pid: "p-lin", display_name: "Lin", audio_muted: false, video_muted: true, screen_sharing: false }];
      for (let j = 1; j <= i; j++) {
        plist.push({ pid: `p-g${j}`, display_name: `Guest ${j}`, audio_muted: false, video_muted: true, screen_sharing: false });
      }
      ws.onmessage({ data: JSON.stringify({ type: "room_snapshot", participants: plist }) });
    }
    assert.equal(h.root.querySelector(".ml-hang-menu"), menu);
    assert.equal(menu.style.props["--ml-hang-right"], `${1280 - 824}px`, "menu must never jump offscreen to vw");
    assert.equal(menu.style.props["--ml-hang-bottom"], `${720 - 410 + 8}px`, "menu must never jump offscreen to vh+8");

    // Near-edge anchor clamps menu inside viewport.
    rectMode = "edge";
    for (const fn of winListeners.get("resize") || []) fn();
    assert.equal(menu.style.props["--ml-hang-right"], `${1280 - 160 - 8}px`);
    assert.equal(menu.style.props["--ml-hang-bottom"], `${720 - 84 - 8}px`);

    // 1 click closes, removes resize/scroll listeners; 1 click reopens!
    const hangBtnLatest = stage.querySelectorAll("button").find(b => b.getAttribute("aria-haspopup") === "menu");
    assert.equal(hangBtnLatest.getAttribute("aria-expanded"), "true");
    hangBtnLatest.onclick({ stopPropagation() {} });
    assert.equal(h.root.querySelector(".ml-hang-menu"), null, "1 click must close menu");
    assert.equal(winListeners.get("resize")?.size || 0, 0);
    assert.equal(winListeners.get("scroll")?.size || 0, 0);

    rectMode = "connected";
    hangBtnLatest.onclick({ stopPropagation() {} });
    assert.ok(h.root.querySelector(".ml-hang-menu"), "1 click must reopen menu");
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    globalThis.window = origWindow;
    globalThis.document.createElement = origCreateEl;
    h.restore();
  }
});

test("optimistic parallel beginCall: enters connecting stage immediately, does not block connect on slow getUserMedia, respects muted mic, and stops late track on hangup", async () => {
  const h = createMeetingDomHarness();
  let resolveMic = null;
  let resolveJoin = null;
  const lateTracks = [];
  let ui = null;
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => new Promise(resolve => { resolveMic = resolve; }),
      },
    });
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => ({ id: "ch-fast", writable: true, madeByMe: true }),
      myName: () => "Lin",
      meetingRequest: async (_cid, op) => {
        if (op === "join") {
          return new Promise(resolve => { resolveJoin = resolve; });
        }
        return { ok: true, status: 200, body: "{}" };
      },
    });

    // 1. Synchronous optimistic entry (< 16ms) before join or getUserMedia resolves!
    const t0 = performance.now();
    const joinPromise = ui.joinRoomCall("ch-fast");
    const syncMs = performance.now() - t0;
    assert.equal(syncMs < 16, true, `expected optimistic entry < 16ms, got ${syncMs}ms`);
    assert.equal(ui.getState().inCall, true);
    assert.equal(ui.getState().connecting, true);
    assert.ok(h.root.querySelector(".ml-stage")?.textContent || h.root.querySelector(".ml-status-pill"));
    assert.equal(typeof resolveMic, "function", "getUserMedia must start immediately in parallel with join");

    // 2. Join resolves while getUserMedia is STILL pending -> connect opens WS without waiting!
    resolveJoin({
      ok: true,
      status: 200,
      body: JSON.stringify({
        call_id: "call-fast",
        ticket: "tok-fast",
        exp_utc_s: Math.floor(Date.now() / 1000) + 300,
        participant_id: "p-lin",
        started_at_ms: Date.now(),
        candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
      }),
    });
    await joinPromise;
    assert.equal(h.sockets.length, 1, "connect must not wait for slow getUserMedia");
    const ws = h.sockets[0];
    ws.onopen();
    ws.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(ui.getState().connecting, false);

    // Mute BEFORE slow getUserMedia resolves -> late audio track MUST stay disabled (no hot-mic!) and send media_state.
    const micBtn = h.root.querySelector(".ml-stage").querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风");
    micBtn.onclick();
    assert.equal(ui.getState().micOn, false);
    const mediaStatesBefore = ws.sent.filter(m => m.type === "media_state").length;

    const lateAudio = makeFakeTrack("audio");
    lateTracks.push(lateAudio);
    resolveMic(new globalThis.MediaStream([lateAudio]));
    await new Promise(r => setTimeout(r, 15));
    assert.equal(lateAudio.enabled, false, "late audio track must obey micOn=false");
    assert.equal(lateAudio.readyState, "live");
    assert.equal(h.replacedTracks.some(r => r.track === lateAudio), true, "late audio track must attach via replaceTrack");
    assert.equal(ws.sent.filter(m => m.type === "media_state").length > mediaStatesBefore, true);

    // 3. Hanging up while a second slow getUserMedia is pending stops the late track immediately.
    await ui.leaveCall(false);
    let resolveMic2 = null;
    globalThis.navigator.mediaDevices.getUserMedia = async () => new Promise(resolve => { resolveMic2 = resolve; });
    const p2 = ui.joinRoomCall("ch-fast");
    await ui.leaveCall(false);
    const leaked = makeFakeTrack("audio");
    resolveMic2(new globalThis.MediaStream([leaked]));
    resolveJoin({ ok: false, status: 500, body: "{}" });
    await p2;
    await new Promise(r => setTimeout(r, 10));
    assert.equal(leaked.readyState, "ended", "late track after hangup must be stopped");
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
  }
});

test("pickBestPop caches winning PoP for 0ms warm rejoin, skips cache on failures, and waits 80ms grace when first PoP > 120ms", async () => {
  clearPopRttCache();
  let calls = 0;
  const fetchFast = async url => {
    calls++;
    await new Promise(r => setTimeout(r, url.includes("b.") ? 50 : 8));
    return { ok: true, status: 200 };
  };
  const pops = [
    { public_signaling_url: "https://a.cache.monoid.stream" },
    { public_signaling_url: "https://b.cache.monoid.stream" },
  ];
  const r1 = await pickBestPop(pops, fetchFast);
  assert.equal(r1.pop.public_signaling_url, "https://a.cache.monoid.stream");
  const callsAfterCold = calls;
  assert.ok(callsAfterCold >= 1);

  const t0 = performance.now();
  const r2 = await pickBestPop(pops, fetchFast);
  const warmMs = performance.now() - t0;
  assert.equal(r2.pop.public_signaling_url, "https://a.cache.monoid.stream");
  assert.equal(r2.cached, true);
  assert.equal(calls, callsAfterCold, "warm pickBestPop must issue 0 fetches");
  assert.equal(warmMs < 5, true, `expected ~0ms cache hit, got ${warmMs}ms`);

  // Failing probes must NOT populate cache.
  const fetchFail = async () => ({ ok: false, status: 503 });
  let failCalls = 0;
  const countingFail = async url => { failCalls++; return fetchFail(url); };
  const failPops = [{ public_signaling_url: "https://dead.cache.monoid.stream" }];
  await pickBestPop(failPops, countingFail);
  await pickBestPop(failPops, countingFail);
  assert.equal(failCalls, 2, "failed probes must not be cached");

  // Slow healthy first responder (> 120ms) waits 80ms grace and lets a faster second responder win.
  const fetchSlow = async url => {
    const delay = url.includes("s1.") ? 140 : 155;
    await new Promise(r => setTimeout(r, delay));
    return { ok: true, status: 200 };
  };
  const slowPops = [
    { public_signaling_url: "https://s1.slow.monoid.stream" },
    { public_signaling_url: "https://s2.slow.monoid.stream" },
  ];
  const sBest = await pickBestPop(slowPops, fetchSlow);
  assert.equal(sBest.pop.public_signaling_url, "https://s1.slow.monoid.stream");
  clearPopRttCache();
});

test("leaveCall(true) closes stage immediately, sends ended only after 200, serializes rejoin behind pending end, and shows endFailed on failure", async () => {
  // (a) Happy path: instant close + background end + rejoin waits for pending end.
  {
    const h = createMeetingDomHarness();
    const ops = [];
    const sentEvents = [];
    const notices = [];
    let resolveEnd = null;
    const track = makeFakeTrack("audio");
    let ui = null;
    try {
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: async () => new globalThis.MediaStream([track]) },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: "ch-end", writable: true, madeByMe: true }),
        getMyRootId: () => "root-lin",
        myName: () => "Lin",
        sendMeetingEvent: (rid, cmid, bodyJson) => sentEvents.push({ rid, cmid, body: JSON.parse(bodyJson) }),
        meetingRequest: async (_cid, op) => {
          ops.push(op);
          if (op === "end") {
            return new Promise(resolve => { resolveEnd = resolve; });
          }
          return {
            ok: true,
            status: 200,
            body: JSON.stringify({
              call_id: `call-end-${ops.filter(x => x === "join").length}`,
              ticket: `tok-end-${ops.length}`,
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-lin",
              host_root_id: "root-lin",
              can_moderate: true,
              started_at_ms: Date.now() - 12000,
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }),
          };
        },
      });

      await ui.joinRoomCall("ch-end");
      assert.equal(ui.getState().inCall, true);

      const t0 = performance.now();
      const leaveRes = await ui.leaveCall(true);
      const leaveMs = performance.now() - t0;
      assert.equal(leaveRes, true);
      assert.equal(leaveMs < 16, true, `expected optimistic end-for-all < 16ms, got ${leaveMs}ms`);
      assert.equal(ui.getState().inCall, false);
      assert.equal(track.readyState, "ended", "local tracks must stop immediately");
      assert.equal(h.root.querySelector(".ml-stage"), null);
      assert.equal(sentEvents.length, 0, "ended event must NOT emit before /meeting/end returns 200");
      assert.equal(ops.at(-1), "end");

      // Reopening immediately MUST wait for pending /meeting/end before sending /meeting/join.
      const rejoinPromise = ui.joinRoomCall("ch-end");
      await new Promise(r => setTimeout(r, 15));
      assert.deepEqual(ops, ["join", "end"], "rejoin must wait for pending end before issuing join");

      resolveEnd({ ok: true, status: 200, body: "{}" });
      await rejoinPromise;
      assert.deepEqual(ops, ["join", "end", "join"]);
      assert.equal(sentEvents.length, 1);
      assert.equal(sentEvents[0].body.meeting.kind, "ended");
      assert.equal(sentEvents[0].body.meeting.call_id, "call-end-1");
      assert.ok(sentEvents[0].body.meeting.duration_sec >= 10);
      assert.equal(notices.length, 0);
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      h.restore();
    }
  }

  // (b) Failure path: /meeting/end fails -> still closed locally, shows endFailed notice, NEVER emits ended.
  {
    const h = createMeetingDomHarness();
    const sentEvents = [];
    let ui = null;
    try {
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: "ch-end-fail", writable: true, madeByMe: true }),
        getMyRootId: () => "root-lin",
        myName: () => "Lin",
        sendMeetingEvent: (rid, cmid, bodyJson) => sentEvents.push({ rid, cmid, body: JSON.parse(bodyJson) }),
        meetingRequest: async (_cid, op) => {
          if (op === "end") return { ok: false, status: 500, body: "{}" };
          return {
            ok: true,
            status: 200,
            body: JSON.stringify({
              call_id: "call-end-fail",
              ticket: "tok-ef",
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-lin",
              host_root_id: "root-lin",
              can_moderate: true,
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }),
          };
        },
      });
      await ui.joinRoomCall("ch-end-fail");
      await ui.leaveCall(true);
      await new Promise(r => setTimeout(r, 15));
      assert.equal(ui.getState().inCall, false);
      assert.equal(sentEvents.length, 0, "failed /meeting/end must NOT emit ended");
      const notice = h.root.querySelector(".ml-float-notice");
      assert.ok(notice);
      assert.equal(notice.querySelector(".ml-float-notice-text").textContent, "结束通话失败，请稍后重试");
      assert.ok(notice.querySelector(".ml-float-notice-close"), "notice must have a close button");
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      h.restore();
    }
  }
});

test("single-PoP connect skips /healthz probe and pre-welcome close triggers fast PoP failover", async () => {
  // (a) Single candidate PoP connects directly with 0 /healthz fetches.
  {
    const sockets = [];
    let healthFetches = 0;
    class FakeWS {
      constructor(url) { this.url = url; this.readyState = 1; sockets.push(this); }
      send() {}
      close() { this.readyState = 3; }
    }
    const client = createMeetingClient({
      WebSocketImpl: FakeWS,
      RTCPeerConnectionImpl: undefined,
      fetchImpl: async () => { healthFetches++; return { ok: true, status: 200 }; },
    });
    await client.connect({
      call_id: "call-1pop",
      ticket: "tok-1pop",
      exp_utc_s: Math.floor(Date.now() / 1000) + 300,
      candidate_pops: [{ public_signaling_url: "https://only.pop.monoid.stream" }],
    });
    assert.equal(healthFetches, 0, "single-PoP session must skip /healthz probe");
    assert.equal(sockets.length, 1);
    assert.match(sockets[0].url, /^wss:\/\/only\.pop\.monoid\.stream\/ws\/meeting/);
    client.disconnect(false);
  }

  // (b) Pre-welcome WS close on multi-PoP session fails over rapidly (50ms instead of 1000ms).
  {
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    const recorded = [];
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms === 50 || ms === 1000 || ms === 2000 || ms === 4000) {
        recorded.push({ fn, ms });
        return { fake: true };
      }
      return origSetTimeout(fn, ms, ...args);
    };
    globalThis.clearTimeout = t => {
      if (t?.fake) return;
      origClearTimeout(t);
    };
    try {
      const sockets = [];
      class FakeWS {
        constructor(url) { this.url = url; this.readyState = 1; sockets.push(this); }
        send() {}
        close() { this.readyState = 3; }
      }
      const client = createMeetingClient({
        WebSocketImpl: FakeWS,
        RTCPeerConnectionImpl: undefined,
        fetchImpl: async () => ({ ok: true, status: 200 }),
      });
      await client.connect({
        call_id: "call-ff",
        ticket: "tok-ff",
        exp_utc_s: Math.floor(Date.now() / 1000) + 300,
        candidate_pops: [
          { public_signaling_url: "https://a.ff.monoid.stream" },
          { public_signaling_url: "https://b.ff.monoid.stream" },
        ],
      });
      assert.equal(sockets.length, 1);
      // Unexpected close BEFORE welcome -> fast 50ms failover!
      sockets[0].onopen();
      sockets[0].onclose();
      assert.equal(recorded[0].ms, 50, "first pre-welcome close must fail over in 50ms");
      recorded[0].fn();
      await new Promise(r => origSetTimeout(r, 10));
      assert.equal(sockets.length, 2);
      assert.notEqual(new URL(sockets[1].url).origin, new URL(sockets[0].url).origin);

      // After a subsequent close (attempt 2), normal backoff resumes.
      sockets[1].onclose();
      assert.equal(recorded[1].ms, 2000);
      client.disconnect(false);
    } finally {
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  }
});

test("R2 P1-1(b): web rejoin after >= 55s re-emits meeting.started once even with legacy guest present, while < 55s stays deduped", async () => {
  const origDateNow = Date.now;
  let fakeNow = 1_700_000_000_000;
  Date.now = () => fakeNow;
  const h = createMeetingDomHarness();
  const sentEvents = [];
  let ui = null;
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => new globalThis.MediaStream([makeFakeTrack("audio")]) },
    });
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => ({ id: "ch-r2-p11", writable: true, madeByMe: true }),
      myName: () => "Lin",
      sendMeetingEvent: (rid, cmid, bodyJson) => sentEvents.push({ rid, cmid, body: JSON.parse(bodyJson) }),
      meetingRequest: async (_cid, op) => ({
        ok: true,
        status: 200,
        body: op === "join" ? JSON.stringify({
          call_id: "call-r2-65",
          ticket: `tok-r2-${h.sockets.length + 1}`,
          exp_utc_s: Math.floor(fakeNow / 1000) + 300,
          participant_id: "p-lin",
          started_at_ms: fakeNow,
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }) : "{}",
      }),
    });

    // Initial join emits started #1.
    await ui.joinRoomCall("ch-r2-p11");
    h.sockets[0].onopen();
    h.sockets[0].onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 1);

    // Leave, wait only 10s, rejoin with a legacy guest present -> must NOT re-emit started.
    await ui.leaveCall(false);
    fakeNow += 10_000;
    await ui.joinRoomCall("ch-r2-p11");
    h.sockets[1].onopen();
    h.sockets[1].onmessage({
      data: JSON.stringify({
        type: "welcome",
        participants: [
          { pid: "p-lin", display_name: "Lin" },
          { pid: "p-guest", display_name: "Guest" },
        ],
      }),
    });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 1, "rejoin after 10s with guest present must not re-emit");

    // Leave, wait 65s (past alone_timeout), rejoin with guest still present -> must re-emit started ONCE.
    await ui.leaveCall(false);
    fakeNow += 65_000;
    await ui.joinRoomCall("ch-r2-p11");
    h.sockets[2].onopen();
    h.sockets[2].onmessage({
      data: JSON.stringify({
        type: "welcome",
        participants: [
          { pid: "p-lin", display_name: "Lin" },
          { pid: "p-guest", display_name: "Guest" },
        ],
      }),
    });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 2, "rejoin after 65s must re-emit started once");

    // Duplicate welcome on same join must NOT emit a third time.
    h.sockets[2].onmessage({
      data: JSON.stringify({
        type: "welcome",
        participants: [
          { pid: "p-lin", display_name: "Lin" },
          { pid: "p-guest", display_name: "Guest" },
        ],
      }),
    });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 2, "same join must only emit started once");
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
    Date.now = origDateNow;
  }
});

test("R2 P1-2(a/b/c): terminal expiry, 503 retry exhaustion, and empty candidate_pops stop all tracks, clear timers, set inCall=false, and retain error notice", async () => {
  // (a) Guest handoff with mic + camera + screen share -> ticket expires and closes -> all 3 tracks ended, timer cleared, inCall=false, notice retained.
  {
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    const origFetch = globalThis.fetch;
    const activeIntervals = new Set();
    let nextIv = 100;
    globalThis.setInterval = (fn, ms) => { const id = nextIv++; if (ms === 1000) activeIntervals.add(id); return id; };
    globalThis.clearInterval = id => { activeIntervals.delete(id); };
    const h = createMeetingDomHarness();
    const audioTrack = makeFakeTrack("audio");
    const camTrack = makeFakeTrack("video");
    const screenTrack = makeFakeTrack("video");
    let ui = null;
    try {
      globalThis.fetch = async url => {
        if (String(url).includes("/meeting/handoff/redeem")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              call_id: "call-g-exp",
              ticket: "tok-g-exp",
              exp_utc_s: Math.floor(Date.now() / 1000) - 1,
              participant_id: "p-guest",
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }),
          };
        }
        return { ok: true, status: 200 };
      };
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async opts => new globalThis.MediaStream([opts?.video ? camTrack : audioTrack]),
          getDisplayMedia: async () => new globalThis.MediaStream([screenTrack]),
        },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => null,
        myName: () => "Guest",
      });
      await ui.redeemAndJoin("tok-handoff-exp");
      assert.equal(ui.getState().inCall, true);
      assert.equal(activeIntervals.size, 1);

      const camBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
      const shareBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕");
      await camBtn.onclick();
      await shareBtn.onclick();
      assert.equal(audioTrack.readyState, "live");
      assert.equal(camTrack.readyState, "live");
      assert.equal(screenTrack.readyState, "live");

      // WS closes after ticket expired -> guest teardown stops all 3 tracks and retains notice.
      h.sockets[0].onclose();
      await new Promise(r => setTimeout(r, 15));
      assert.equal(audioTrack.readyState, "ended", "mic track must stop on guest expiry");
      assert.equal(camTrack.readyState, "ended", "cam track must stop on guest expiry");
      assert.equal(screenTrack.readyState, "ended", "screen track must stop on guest expiry");
      assert.equal(ui.getState().inCall, false, "inCall must be false after guest expiry");
      assert.equal(activeIntervals.size, 0, "timer interval must be cleared on guest expiry");
      const notice = h.root.querySelector(".ml-float-notice");
      assert.ok(notice, "error notice must remain visible");
      assert.equal(notice.querySelector(".ml-float-notice-text").textContent, "通话链接已失效，请回原应用重新点击「加入通话」");
      assert.ok(notice.querySelector(".ml-float-notice-close"), "notice must have a close button");
      assert.equal(notice.querySelector(".ml-float-notice-retry"), null, "expired link must not show retry");
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      globalThis.fetch = origFetch;
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
      h.restore();
    }
  }

  // (b) Regular web member ticket expiry with repeated 503 -> bounded retry (1s, 2s, 4s) -> teardown stops tracks, clears timer, retains error notice.
  {
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    const activeIntervals = new Set();
    let nextIv = 200;
    const retries = [];
    globalThis.setInterval = (fn, ms) => { const id = nextIv++; if (ms === 1000) activeIntervals.add(id); return id; };
    globalThis.clearInterval = id => { activeIntervals.delete(id); };
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms === 1000 || ms === 2000 || ms === 4000) {
        retries.push({ fn, ms });
        return { fakeRetry: true };
      }
      return origSetTimeout(fn, ms, ...args);
    };
    globalThis.clearTimeout = t => { if (t?.fakeRetry) return; origClearTimeout(t); };

    const h = createMeetingDomHarness();
    const audioTrack = makeFakeTrack("audio");
    const camTrack = makeFakeTrack("video");
    const screenTrack = makeFakeTrack("video");
    let joinCalls = 0;
    let ui = null;
    try {
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async opts => new globalThis.MediaStream([opts?.video ? camTrack : audioTrack]),
          getDisplayMedia: async () => new globalThis.MediaStream([screenTrack]),
        },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: "ch-503", writable: true, madeByMe: true }),
        myName: () => "Lin",
        meetingRequest: async (_cid, op) => {
          if (op !== "join") return { ok: true, status: 200, body: "{}" };
          joinCalls += 1;
          if (joinCalls === 1) {
            return {
              ok: true,
              status: 200,
              body: JSON.stringify({
                call_id: "call-503",
                ticket: "tok-503-1",
                exp_utc_s: Math.floor(Date.now() / 1000) - 1,
                participant_id: "p-lin",
                started_at_ms: Date.now(),
                candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
              }),
            };
          }
          return { ok: false, status: 503, body: "{\"error\":\"unavailable\"}" };
        },
      });
      await ui.joinRoomCall("ch-503");
      const camBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
      const shareBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕");
      await camBtn.onclick();
      await shareBtn.onclick();
      assert.equal(activeIntervals.size, 1);

      // WS close triggers handleTicketExpiry -> 503 -> bounded retries 1s, 2s, 4s.
      h.sockets[0].onclose();
      await new Promise(r => origSetTimeout(r, 15));
      assert.equal(ui.getState().inCall, true, "must stay inCall while bounded retries remain");
      assert.deepEqual(retries.map(r => r.ms), [1000]);
      retries.shift().fn();
      await new Promise(r => origSetTimeout(r, 15));
      assert.deepEqual(retries.map(r => r.ms), [2000]);
      retries.shift().fn();
      await new Promise(r => origSetTimeout(r, 15));
      assert.deepEqual(retries.map(r => r.ms), [4000]);
      retries.shift().fn();
      await new Promise(r => origSetTimeout(r, 15));

      assert.equal(joinCalls, 5, "initial join + 1 expiry refresh + 3 retry refreshes");
      assert.equal(audioTrack.readyState, "ended", "mic track must stop when 503 retries exhaust");
      assert.equal(camTrack.readyState, "ended", "cam track must stop when 503 retries exhaust");
      assert.equal(screenTrack.readyState, "ended", "screen track must stop when 503 retries exhaust");
      assert.equal(ui.getState().inCall, false, "inCall must be false after retry exhaustion");
      assert.equal(activeIntervals.size, 0, "timer interval must be cleared after retry exhaustion");
      const notice = h.root.querySelector(".ml-float-notice");
      assert.ok(notice, "error notice must remain visible after retry exhaustion");
      assert.equal(notice.querySelector(".ml-float-notice-text").textContent, "通话连接已断开");
      assert.ok(notice.querySelector(".ml-float-notice-close"), "connectionLost notice must have close button");
      assert.ok(notice.querySelector(".ml-float-notice-retry"), "connectionLost notice must have retry button");
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
      h.restore();
    }
  }

  // (c) Empty candidate_pops (connect() returns false) -> mic track ended, inCall=false, timer cleared, error notice displayed.
  {
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    const activeIntervals = new Set();
    let nextIv = 300;
    globalThis.setInterval = (fn, ms) => { const id = nextIv++; if (ms === 1000) activeIntervals.add(id); return id; };
    globalThis.clearInterval = id => { activeIntervals.delete(id); };
    const h = createMeetingDomHarness();
    const audioTrack = makeFakeTrack("audio");
    let ui = null;
    try {
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: { getUserMedia: async () => new globalThis.MediaStream([audioTrack]) },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: "ch-nopop", writable: true, madeByMe: true }),
        myName: () => "Lin",
        meetingRequest: async (_cid, op) => ({
          ok: true,
          status: 200,
          body: op === "join" ? JSON.stringify({
            call_id: "call-nopop",
            ticket: "tok-nopop",
            exp_utc_s: Math.floor(Date.now() / 1000) + 300,
            participant_id: "p-lin",
            started_at_ms: Date.now(),
            candidate_pops: [],
          }) : "{}",
        }),
      });
      await ui.joinRoomCall("ch-nopop");
      assert.equal(audioTrack.readyState, "ended", "mic track must stop when candidate_pops is empty");
      assert.equal(ui.getState().inCall, false, "inCall must be false when connect() returns false");
      assert.equal(activeIntervals.size, 0, "timer interval must stop when connect() returns false");
      const notice = h.root.querySelector(".ml-float-notice");
      assert.ok(notice, "error notice must be displayed on no_pop");
      assert.equal(notice.querySelector(".ml-float-notice-text").textContent, "暂时无法建立通话");
      assert.ok(notice.querySelector(".ml-float-notice-close"), "notice must have close button");
      assert.ok(notice.querySelector(".ml-float-notice-retry"), "callFailed notice must have retry button");
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
      h.restore();
    }
  }
});

test("R2 P2-1: toggling camera/share before join resolves preserves tracks, late post-hangup grants still stop, and track ended after welcome syncs UI & media_state", async () => {
  function makeEventTrack(kind) {
    const listeners = new Map();
    return {
      kind,
      enabled: true,
      readyState: "live",
      stopped: 0,
      addEventListener(type, fn, opts) {
        let list = listeners.get(type);
        if (!list) { list = []; listeners.set(type, list); }
        list.push({ fn, once: !!opts?.once });
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        listeners.set(type, list.filter(x => x.fn !== fn));
      },
      dispatchEnded() {
        this.readyState = "ended";
        const list = [...(listeners.get("ended") || [])];
        for (const item of list) {
          if (item.once) this.removeEventListener("ended", item.fn);
          item.fn();
        }
      },
      stop() {
        this.stopped += 1;
        this.readyState = "ended";
      },
    };
  }

  // (a) Click camera & share BEFORE /meeting/join returns -> join returns (connect runs) -> permission resolves -> tracks stay live & on.
  {
    const h = createMeetingDomHarness();
    let resolveJoin = null;
    let resolveCam = null;
    let resolveShare = null;
    let resolveLateCam = null;
    const camTrack = makeEventTrack("video");
    const shareTrack = makeEventTrack("video");
    const lateCamTrack = makeEventTrack("video");
    let camReq = 0;
    let ui = null;
    try {
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async opts => {
            if (opts?.video) {
              camReq += 1;
              if (camReq === 1) return new Promise(resolve => { resolveCam = resolve; });
              return new Promise(resolve => { resolveLateCam = resolve; });
            }
            return new globalThis.MediaStream([makeEventTrack("audio")]);
          },
          getDisplayMedia: async () => new Promise(resolve => { resolveShare = resolve; }),
        },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: "ch-p21", writable: true, madeByMe: true }),
        myName: () => "Lin",
        meetingRequest: async (_cid, op) => {
          if (op === "join") return new Promise(resolve => { resolveJoin = resolve; });
          return { ok: true, status: 200, body: "{}" };
        },
      });

      const joinP = ui.joinRoomCall("ch-p21");
      const camBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
      const shareBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕");
      const camP = camBtn.onclick();
      const shareP = shareBtn.onclick();

      // Join resolves and calls connect() BEFORE camera/share permissions resolve!
      resolveJoin({
        ok: true,
        status: 200,
        body: JSON.stringify({
          call_id: "call-p21",
          ticket: "tok-p21",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-lin",
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }),
      });
      await joinP;

      resolveCam(new globalThis.MediaStream([camTrack]));
      resolveShare(new globalThis.MediaStream([shareTrack]));
      await Promise.all([camP, shareP]);

      assert.equal(camTrack.readyState, "live", "camera track acquired across connect() must NOT be killed");
      assert.equal(shareTrack.readyState, "live", "screen track acquired across connect() must NOT be killed");
      assert.equal(ui.getState().camOn, true);
      assert.equal(ui.getState().screenOn, true);

      // (b) After welcome arrives, OS ends the screen share track -> UI & media_state revert to unshared.
      const ws = h.sockets[0];
      ws.onopen();
      ws.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
      await new Promise(r => setTimeout(r, 15));
      const mediaOn = ws.sent.filter(m => m.type === "media_state").at(-1);
      assert.equal(mediaOn.screen_sharing, true, "welcome must sync active screen_sharing=true");

      shareTrack.dispatchEnded();
      await new Promise(r => setTimeout(r, 10));
      assert.equal(ui.getState().screenOn, false, "screenOn must revert to false after track ended");
      const mediaOff = ws.sent.filter(m => m.type === "media_state").at(-1);
      assert.equal(mediaOff.screen_sharing, false, "media_state must sync screen_sharing=false after track ended");
      assert.ok(h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕"), "share button label must revert to 共享屏幕");

      // Late permission grant after leaveCall MUST still stop immediately.
      const camBtn2 = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
      camOnOff: {
        // Turn off first so next click requests getUserMedia again.
        await camBtn2.onclick();
        await new Promise(r => setTimeout(r, 5));
        break camOnOff;
      }
      // Request cam after stopping previous track.
      camTrack.stop();
      const camBtn3 = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
      const lateCamP = camBtn3.onclick();
      await ui.leaveCall(false);
      resolveLateCam(new globalThis.MediaStream([lateCamTrack]));
      await lateCamP;
      assert.equal(lateCamTrack.readyState, "ended", "late post-hangup camera track must be stopped immediately");
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      h.restore();
    }
  }
});

test("R3 P1-1: camera off -> reconnect welcome -> camera on rebinds reused live track to new PC camSender", async () => {
  const h = createMeetingDomHarness();
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let retryFn = null;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 1000 || ms === 2000) { retryFn = fn; return { fake: true }; }
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = t => { if (t?.fake) return; origClearTimeout(t); };

  try {
    const camTrack = makeFakeTrack("video");
    const audioTrack = makeFakeTrack("audio");
    const client = createMeetingClient({
      WebSocketImpl: globalThis.WebSocket,
      RTCPeerConnectionImpl: globalThis.RTCPeerConnection,
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });
    await client.connect({
      call_id: "c-r3-p11",
      ticket: "tok-1",
      exp_utc_s: Math.floor(Date.now() / 1000) + 600,
      candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
    });
    await client.setLocalStream(new globalThis.MediaStream([audioTrack, camTrack]));

    const ws0 = h.sockets[0];
    ws0.onopen();
    ws0.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
    await new Promise(r => origSetTimeout(r, 15));

    // Mute mic, turn camera on, then turn camera off (track stays live with enabled=false).
    client.setMic(false);
    await client.setCamera(true);
    assert.equal(client.getState().camOn, true);
    assert.equal(h.pcs[0].transceivers[2].sender.track, camTrack);

    await client.setCamera(false);
    assert.equal(client.getState().camOn, false);
    assert.equal(camTrack.readyState, "live");
    assert.equal(camTrack.enabled, false);

    // Disconnect and reconnect -> welcome builds a new PC whose cam transceiver starts with "video" / track=null.
    ws0.onclose();
    retryFn();
    const ws1 = h.sockets[1];
    ws1.onopen();
    ws1.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
    await new Promise(r => origSetTimeout(r, 15));

    assert.equal(h.pcs.length, 2);
    assert.equal(h.pcs[1].transceivers[2].kindOrTrack, "video");
    assert.equal(h.pcs[1].transceivers[2].sender.track, null);

    // Re-enable camera -> MUST rebind reused live camTrack onto new PC's transceivers[2].sender!
    await client.setCamera(true);
    assert.equal(client.getState().camOn, true);
    assert.equal(h.pcs[1].transceivers[2].sender.track, camTrack, "new PC camSender must receive reused live camTrack");
    assert.equal(camTrack.enabled, true, "reused camTrack must be enabled");
    const lastMedia = ws1.sent.filter(m => m.type === "media_state").at(-1);
    assert.equal(lastMedia.video_muted, false, "media_state must report video_muted=false");
    assert.equal(lastMedia.audio_muted, true, "audio_muted state must stay consistent");

    client.disconnect(false);
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    h.restore();
  }
});

test("R3 P2-1: welcome arriving while setCamera(true) getUserMedia is pending preserves camOn and binds track when approved; post-hangup late track still stops", async () => {
  // (a) Pending getUserMedia -> welcome builds offer -> resolveCam succeeds -> camOn=true, sender bound, video_muted=false.
  {
    const h = createMeetingDomHarness();
    let resolveCam = null;
    const camTrack = makeFakeTrack("video");
    const client = createMeetingClient({
      WebSocketImpl: globalThis.WebSocket,
      RTCPeerConnectionImpl: globalThis.RTCPeerConnection,
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });
    try {
      await client.connect({
        call_id: "c-r3-p21",
        ticket: "tok-1",
        exp_utc_s: Math.floor(Date.now() / 1000) + 600,
        candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
      });
      const ws = h.sockets[0];
      ws.onopen();

      const camP = client.setCamera(true, () => new Promise(resolve => { resolveCam = resolve; }));
      assert.equal(client.getState().camOn, true);

      // Welcome arrives before getUserMedia resolves!
      ws.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
      await new Promise(r => setTimeout(r, 15));
      assert.equal(client.getState().camOn, true, "buildOfferAndSend must not clear camOn while getUserMedia is pending");
      const midMedia = ws.sent.filter(m => m.type === "media_state").at(-1);
      assert.equal(midMedia.video_muted, true, "media_state must not report video_muted=false before camera track exists");

      // Now camera permission resolves.
      resolveCam(new globalThis.MediaStream([camTrack]));
      await camP;

      assert.equal(camTrack.readyState, "live", "approved camera track must stay live");
      assert.equal(camTrack.enabled, true);
      assert.equal(client.getState().camOn, true);
      assert.equal(h.pcs[0].transceivers[2].sender.track, camTrack, "camSender must bind newly approved track");
      const lastMedia = ws.sent.filter(m => m.type === "media_state").at(-1);
      assert.equal(lastMedia.video_muted, false, "media_state must report video_muted=false after track binds");
    } finally {
      client.disconnect(false);
      h.restore();
    }
  }

  // (b) Disconnect while getUserMedia is pending -> late track stops immediately.
  {
    const h = createMeetingDomHarness();
    let resolveLate = null;
    const lateTrack = makeFakeTrack("video");
    const client = createMeetingClient({
      WebSocketImpl: globalThis.WebSocket,
      RTCPeerConnectionImpl: globalThis.RTCPeerConnection,
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });
    try {
      await client.connect({
        call_id: "c-r3-p21-late",
        ticket: "tok-1",
        exp_utc_s: Math.floor(Date.now() / 1000) + 600,
        candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
      });
      const ws = h.sockets[0];
      ws.onopen();
      const camP = client.setCamera(true, () => new Promise(resolve => { resolveLate = resolve; }));
      ws.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
      await new Promise(r => setTimeout(r, 15));

      client.disconnect(false);
      resolveLate(new globalThis.MediaStream([lateTrack]));
      await camP;

      assert.equal(lateTrack.readyState, "ended", "late post-disconnect camera track must be stopped immediately");
      assert.equal(client.getState().camOn, false);
    } finally {
      client.disconnect(false);
      h.restore();
    }
  }
});

test("R3 P2-2: replaceTrack rejections on camera and screen share stop unadopted tracks, revert UI/state, and never report unmuted/sharing", async () => {
  // (a) Camera replaceTrack reject (both newly acquired track and reused live track).
  {
    const h = createMeetingDomHarness();
    const newCamTrack = makeFakeTrack("video");
    const audioTrack = makeFakeTrack("audio");
    const rejectErr = new Error("cam replaceTrack failed");
    let failCamReplace = true;
    let ui = null;
    try {
      const OrigPC = globalThis.RTCPeerConnection;
      globalThis.RTCPeerConnection = class RejectCamPC extends OrigPC {
        addTransceiver(k, o) {
          const t = super.addTransceiver(k, o);
          if (t.mid === "2") {
            const origReplace = t.sender.replaceTrack.bind(t.sender);
            t.sender.replaceTrack = async tr => {
              if (failCamReplace && tr) throw rejectErr;
              return origReplace(tr);
            };
          }
          return t;
        }
      };
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async opts => opts?.video
            ? new globalThis.MediaStream([newCamTrack])
            : new globalThis.MediaStream([audioTrack]),
          getDisplayMedia: async () => new globalThis.MediaStream([]),
        },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: "ch-r3-p22-cam", writable: true, madeByMe: true }),
        myName: () => "Lin",
        meetingRequest: async (_cid, op) => ({
          ok: true,
          status: 200,
          body: op === "join" ? JSON.stringify({
            call_id: "call-p22-cam",
            ticket: "tok-p22-cam",
            exp_utc_s: Math.floor(Date.now() / 1000) + 300,
            participant_id: "p-lin",
            started_at_ms: Date.now(),
            candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
          }) : "{}",
        }),
      });

      await ui.joinRoomCall("ch-r3-p22-cam");
      const ws = h.sockets[0];
      ws.onopen();
      ws.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
      await new Promise(r => setTimeout(r, 15));
      const beforeCount = ws.sent.length;

      const camBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
      await camBtn.onclick();

      assert.equal(newCamTrack.readyState, "ended", "unadopted camera track must stop when replaceTrack rejects");
      assert.equal(ui.getState().camOn, false, "UI camOn must roll back to false");
      const afterCamBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "摄像头");
      assert.equal(afterCamBtn.classList.contains("is-on"), false, "camera button must not stay active");
      const newMedia = ws.sent.slice(beforeCount).filter(m => m.type === "media_state");
      assert.equal(newMedia.some(m => m.video_muted === false), false, "must never report video_muted=false when replaceTrack rejects");
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      h.restore();
    }
  }

  // (b) Screen share replaceTrack reject.
  {
    const h = createMeetingDomHarness();
    const scrTrack = makeFakeTrack("video");
    const audioTrack = makeFakeTrack("audio");
    let ui = null;
    try {
      const OrigPC = globalThis.RTCPeerConnection;
      globalThis.RTCPeerConnection = class RejectScreenPC extends OrigPC {
        addTransceiver(k, o) {
          const t = super.addTransceiver(k, o);
          if (t.mid === "1") {
            const origReplace = t.sender.replaceTrack.bind(t.sender);
            t.sender.replaceTrack = async tr => {
              if (tr) throw new Error("screen replaceTrack failed");
              return origReplace(tr);
            };
          }
          return t;
        }
      };
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async () => new globalThis.MediaStream([audioTrack]),
          getDisplayMedia: async () => new globalThis.MediaStream([scrTrack]),
        },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: "ch-r3-p22-scr", writable: true, madeByMe: true }),
        myName: () => "Lin",
        meetingRequest: async (_cid, op) => ({
          ok: true,
          status: 200,
          body: op === "join" ? JSON.stringify({
            call_id: "call-p22-scr",
            ticket: "tok-p22-scr",
            exp_utc_s: Math.floor(Date.now() / 1000) + 300,
            participant_id: "p-lin",
            started_at_ms: Date.now(),
            candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
          }) : "{}",
        }),
      });

      await ui.joinRoomCall("ch-r3-p22-scr");
      const ws = h.sockets[0];
      ws.onopen();
      ws.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
      await new Promise(r => setTimeout(r, 15));
      const beforeCount = ws.sent.length;

      const shareBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕");
      await shareBtn.onclick();

      assert.equal(scrTrack.readyState, "ended", "unadopted screen track must stop when replaceTrack rejects");
      assert.equal(ui.getState().screenOn, false, "UI screenOn must stay false");
      const afterShareBtn = h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "共享屏幕");
      assert.ok(afterShareBtn, "share button must stay in unshared state");
      assert.equal(afterShareBtn.classList.contains("is-on"), false, "share button must not stay active");
      const newMedia = ws.sent.slice(beforeCount).filter(m => m.type === "media_state");
      assert.equal(newMedia.some(m => m.screen_sharing === true), false, "must never report screen_sharing=true when replaceTrack rejects");
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      h.restore();
    }
  }
});

test("R4 P1-1: move sender reconciliation aligns mic/screen/cam across before, mid-move window, and after move", async () => {
  const flush = () => new Promise(r => setTimeout(r, 15));

  async function runScenario({ timing, media, reopenCam = false }) {
    const h = createMeetingDomHarness();
    const audioTrack = makeFakeTrack("audio");
    const camTrack = makeFakeTrack("video");
    const screenTrack = makeFakeTrack("video");
    let allowMic = (media !== "mic");
    let ui = null;
    try {
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async opts => {
            if (opts?.video) return new globalThis.MediaStream([camTrack]);
            if (!allowMic) throw new Error("NotAllowedError");
            return new globalThis.MediaStream([audioTrack]);
          },
          getDisplayMedia: async () => new globalThis.MediaStream([screenTrack]),
        },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: `ch-r4-${timing}-${media}-${reopenCam ? "re" : "new"}`, writable: true, madeByMe: true }),
        myName: () => "Lin",
        meetingRequest: async (_cid, op) => ({
          ok: true,
          status: 200,
          body: op === "join" ? JSON.stringify({
            call_id: `call-r4-${timing}-${media}-${reopenCam ? "re" : "new"}`,
            ticket: "tok-a",
            exp_utc_s: Math.floor(Date.now() / 1000) + 600,
            participant_id: "p-lin",
            started_at_ms: Date.now(),
            candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
          }) : "{}",
        }),
      });

      const findBtn = label => h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === label);
      const triggerMedia = async () => {
        if (media === "cam") {
          const camBtn = findBtn("摄像头");
          await camBtn.onclick();
        } else if (media === "screen") {
          const shareBtn = findBtn("共享屏幕");
          await shareBtn.onclick();
        } else if (media === "mic") {
          allowMic = true;
          const micBtn = findBtn("麦克风");
          await micBtn.onclick();
        }
      };

      await ui.joinRoomCall(`ch-r4-${timing}-${media}-${reopenCam ? "re" : "new"}`);
      const wsA = h.sockets[0];
      wsA.onopen();
      wsA.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
      await flush();
      wsA.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 a-answer" }) });
      await flush();

      if (media === "mic") {
        assert.equal(ui.getState().micOn, false, "initial mic denial must leave micOn=false");
      }
      if (reopenCam) {
        await findBtn("摄像头").onclick();
        assert.equal(ui.getState().camOn, true);
        await findBtn("摄像头").onclick();
        assert.equal(ui.getState().camOn, false);
        assert.equal(camTrack.readyState, "live");
        assert.equal(camTrack.enabled, false);
      }

      if (timing === "before") {
        await triggerMedia();
        await flush();
      }

      // Server initiates node draining move to B.
      wsA.onmessage({
        data: JSON.stringify({
          type: "move",
          reason: "draining",
          candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }],
          deadline_ms: 5000,
        }),
      });
      assert.equal(h.sockets.length, 2);
      const wsB = h.sockets[1];
      wsB.onopen();
      wsB.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
      await flush();
      wsB.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 b-answer" }) });
      await flush();
      const pcB = h.pcs[1];

      if (timing === "window") {
        // Trigger media AFTER B has welcome + sdp_answer, BEFORE B transitions to connected.
        await triggerMedia();
        await flush();
        // Verify B has NOT yet taken over (A is still open).
        assert.equal(wsA.readyState, 1);
        const midIdx = media === "mic" ? 0 : media === "screen" ? 1 : 2;
        assert.equal(pcB.transceivers[midIdx].sender.track, null, `expected B sender[${midIdx}] to still be null before connected`);
      }

      // Now B completes ICE/DTLS and takes over.
      pcB.connectionState = "connected";
      pcB.onconnectionstatechange();
      await flush();
      assert.equal(wsA.readyState, 3, "old connection A must be closed after B takeover");

      if (timing === "after") {
        await triggerMedia();
        await flush();
      }

      const lastMediaB = wsB.sent.filter(m => m.type === "media_state").at(-1);
      assert.ok(lastMediaB, "B must have sent media_state");
      if (media === "cam") {
        assert.equal(pcB.transceivers[2].sender.track, camTrack, `[${timing}/cam/reopen=${reopenCam}] B camSender must bind camTrack`);
        assert.equal(camTrack.enabled, true, `[${timing}/cam/reopen=${reopenCam}] camTrack must be enabled`);
        assert.equal(lastMediaB.video_muted, false, `[${timing}/cam/reopen=${reopenCam}] media_state.video_muted must be false`);
        assert.equal(ui.getState().camOn, true);
      } else if (media === "screen") {
        assert.equal(pcB.transceivers[1].sender.track, screenTrack, `[${timing}/screen] B screenSender must bind screenTrack`);
        assert.equal(lastMediaB.screen_sharing, true, `[${timing}/screen] media_state.screen_sharing must be true`);
        assert.equal(ui.getState().screenOn, true);
      } else if (media === "mic") {
        assert.equal(pcB.transceivers[0].sender.track, audioTrack, `[${timing}/mic] B audioSender must bind micTrack`);
        assert.equal(audioTrack.enabled, true, `[${timing}/mic] micTrack must be enabled`);
        assert.equal(lastMediaB.audio_muted, false, `[${timing}/mic] media_state.audio_muted must be false`);
        assert.equal(ui.getState().micOn, true);

        // Verify subsequent mute and unmute operate cleanly on B's bound micTrack.
        const micBtn = findBtn("麦克风");
        await micBtn.onclick();
        assert.equal(pcB.transceivers[0].sender.track, audioTrack);
        assert.equal(audioTrack.enabled, false);
        assert.equal(wsB.sent.filter(m => m.type === "media_state").at(-1).audio_muted, true);
        await micBtn.onclick();
        assert.equal(pcB.transceivers[0].sender.track, audioTrack);
        assert.equal(audioTrack.enabled, true);
        assert.equal(wsB.sent.filter(m => m.type === "media_state").at(-1).audio_muted, false);
      }
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      h.restore();
    }
  }

  // Full 3x3 matrix + camera reopen after off in move window.
  for (const timing of ["before", "window", "after"]) {
    for (const media of ["mic", "screen", "cam"]) {
      await runScenario({ timing, media, reopenCam: false });
    }
  }
  await runScenario({ timing: "window", media: "cam", reopenCam: true });
});

test("R4 P1-1: move switchover waits for syncSendersToConn before media_state, handles replaceTrack rejections cleanly, and converges concurrent state changes", async () => {
  const flush = () => new Promise(r => setTimeout(r, 15));

  // (a) Per-sender replaceTrack reject during B takeover rolls back only the failing sender, stops its track, and reports true media_state.
  for (const failKind of ["audio", "screen", "cam"]) {
    const h = createMeetingDomHarness();
    const audioTrack = makeFakeTrack("audio");
    const camTrack = makeFakeTrack("video");
    const screenTrack = makeFakeTrack("video");
    const failMid = failKind === "audio" ? "0" : failKind === "screen" ? "1" : "2";
    let ui = null;
    try {
      const OrigPC = globalThis.RTCPeerConnection;
      globalThis.RTCPeerConnection = class MoveRejectPC extends OrigPC {
        addTransceiver(k, o) {
          const t = super.addTransceiver(k, o);
          if (h.pcs.length === 2 && t.mid === failMid) {
            const origReplace = t.sender.replaceTrack.bind(t.sender);
            t.sender.replaceTrack = async tr => {
              if (tr) throw new Error(`${failKind} replaceTrack failed on B`);
              return origReplace(tr);
            };
          }
          return t;
        }
      };
      Object.defineProperty(globalThis.navigator, "mediaDevices", {
        configurable: true,
        value: {
          getUserMedia: async opts => new globalThis.MediaStream([opts?.video ? camTrack : audioTrack]),
          getDisplayMedia: async () => new globalThis.MediaStream([screenTrack]),
        },
      });
      ui = mountMeeting({
        root: h.root,
        lang: "zh",
        getRoom: () => ({ id: `ch-r4-rej-${failKind}`, writable: true, madeByMe: true }),
        myName: () => "Lin",
        meetingRequest: async (_cid, op) => ({
          ok: true,
          status: 200,
          body: op === "join" ? JSON.stringify({
            call_id: `call-r4-rej-${failKind}`,
            ticket: "tok-a",
            exp_utc_s: Math.floor(Date.now() / 1000) + 600,
            participant_id: "p-lin",
            started_at_ms: Date.now(),
            candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
          }) : "{}",
        }),
      });
      const findBtn = label => h.root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === label);

      await ui.joinRoomCall(`ch-r4-rej-${failKind}`);
      const wsA = h.sockets[0];
      wsA.onopen();
      wsA.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
      await flush();
      wsA.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 a-answer" }) });
      await flush();

      // Start move to B BEFORE turning on cam/screen (and before retrying mic if failKind === "audio").
      wsA.onmessage({
        data: JSON.stringify({
          type: "move",
          reason: "draining",
          candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }],
          deadline_ms: 5000,
        }),
      });
      const wsB = h.sockets[1];
      wsB.onopen();
      if (failKind === "audio") {
        // Simulate B having started with null audio track while a new mic track is added during move window.
        audioTrack.stop();
        const freshAudio = makeFakeTrack("audio");
        Object.defineProperty(globalThis.navigator, "mediaDevices", {
          configurable: true,
          value: {
            getUserMedia: async opts => new globalThis.MediaStream([opts?.video ? camTrack : freshAudio]),
            getDisplayMedia: async () => new globalThis.MediaStream([screenTrack]),
          },
        });
        wsB.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
        await flush();
        wsB.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 b-answer" }) });
        await flush();
        // Trigger fresh audio capture via mute + unmute (now has no live track, so re-acquires freshAudio!).
        await findBtn("麦克风").onclick();
        await findBtn("麦克风").onclick();
        await findBtn("摄像头").onclick();
        await findBtn("共享屏幕").onclick();
        await flush();

        const pcB = h.pcs[1];
        pcB.connectionState = "connected";
        pcB.onconnectionstatechange();
        await flush();

        const lastMediaB = wsB.sent.filter(m => m.type === "media_state").at(-1);
        assert.equal(freshAudio.readyState, "ended", "rejected mic track on B must stop");
        assert.equal(pcB.transceivers[0].sender.track, null);
        assert.equal(ui.getState().micOn, false);
        assert.equal(lastMediaB.audio_muted, true);
        assert.equal(pcB.transceivers[1].sender.track, screenTrack, "unaffected screen sender must still bind");
        assert.equal(lastMediaB.screen_sharing, true);
        assert.equal(pcB.transceivers[2].sender.track, camTrack, "unaffected cam sender must still bind");
        assert.equal(lastMediaB.video_muted, false);
      } else {
        wsB.onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
        await flush();
        wsB.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 b-answer" }) });
        await flush();

        await findBtn("摄像头").onclick();
        await findBtn("共享屏幕").onclick();
        await flush();

        const pcB = h.pcs[1];
        pcB.connectionState = "connected";
        pcB.onconnectionstatechange();
        await flush();

        const lastMediaB = wsB.sent.filter(m => m.type === "media_state").at(-1);
        if (failKind === "screen") {
          assert.equal(screenTrack.readyState, "ended", "rejected screen track on B must stop");
          assert.equal(pcB.transceivers[1].sender.track, null);
          assert.equal(ui.getState().screenOn, false);
          assert.equal(lastMediaB.screen_sharing, false);
          assert.equal(pcB.transceivers[2].sender.track, camTrack, "unaffected cam sender must still bind");
          assert.equal(lastMediaB.video_muted, false);
        } else {
          assert.equal(camTrack.readyState, "ended", "rejected cam track on B must stop");
          assert.equal(pcB.transceivers[2].sender.track, null);
          assert.equal(ui.getState().camOn, false);
          assert.equal(lastMediaB.video_muted, true);
          assert.equal(pcB.transceivers[1].sender.track, screenTrack, "unaffected screen sender must still bind");
          assert.equal(lastMediaB.screen_sharing, true);
        }
        assert.equal(pcB.transceivers[0].sender.track, audioTrack, "unaffected audio sender must stay bound");
        assert.equal(lastMediaB.audio_muted, false);
      }
    } finally {
      if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
      h.restore();
    }
  }

  // (b) Concurrent setCamera(false) while B's initial syncSendersToConn replaceTrack is in-flight converges to null and orders media_state after sync.
  {
    const h = createMeetingDomHarness();
    const audioTrack = makeFakeTrack("audio");
    const camTrack = makeFakeTrack("video");
    let resolveSlowCamReplace = null;
    let slowTriggered = false;
    const events = [];
    const OrigPC = globalThis.RTCPeerConnection;
    globalThis.RTCPeerConnection = class DeferredCamPC extends OrigPC {
      addTransceiver(k, o) {
        const t = super.addTransceiver(k, o);
        if (h.pcs.length === 2 && t.mid === "2") {
          const origReplace = t.sender.replaceTrack.bind(t.sender);
          t.sender.replaceTrack = async tr => {
            events.push({ kind: "replace_start", tr: tr === camTrack ? "cam" : tr });
            if (!slowTriggered && tr === camTrack) {
              slowTriggered = true;
              await new Promise(resolve => { resolveSlowCamReplace = resolve; });
              t.sender.track = tr;
              events.push({ kind: "replace_end", tr: "cam" });
              return;
            }
            await origReplace(tr);
            events.push({ kind: "replace_end", tr: tr === camTrack ? "cam" : tr });
          };
        }
        return t;
      }
    };
    const client = createMeetingClient({
      WebSocketImpl: globalThis.WebSocket,
      RTCPeerConnectionImpl: globalThis.RTCPeerConnection,
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });
    try {

      await client.connect({
        call_id: "c-r4-race",
        ticket: "tok-1",
        exp_utc_s: Math.floor(Date.now() / 1000) + 600,
        candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
      });
      await client.setLocalStream(new globalThis.MediaStream([audioTrack]));
      const wsA = h.sockets[0];
      wsA.onopen();
      wsA.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
      await flush();

      wsA.onmessage({
        data: JSON.stringify({
          type: "move",
          reason: "draining",
          candidate_pops: [{ public_signaling_url: "https://b.pop.monoid.stream" }],
          deadline_ms: 5000,
        }),
      });
      const wsB = h.sockets[1];
      wsB.onopen();
      wsB.onmessage({ data: JSON.stringify({ type: "welcome", participants: [] }) });
      await flush();
      wsB.onmessage({ data: JSON.stringify({ type: "sdp_answer", sdp: "v=0 b" }) });
      await flush();
      const origSendB = wsB.send.bind(wsB);
      wsB.send = d => {
        const msg = JSON.parse(d);
        if (msg.type === "media_state") events.push({ kind: "media_state", video_muted: msg.video_muted });
        origSendB(d);
      };

      await client.setCamera(true, async () => new globalThis.MediaStream([camTrack]));
      const pcB = h.pcs[1];
      pcB.connectionState = "connected";
      pcB.onconnectionstatechange();
      await flush();

      // Sync replaceTrack is in-flight -> B must NOT have sent media_state yet!
      assert.equal(slowTriggered, true);
      assert.equal(events.some(e => e.kind === "media_state"), false, "media_state must wait for syncSendersToConn");

      // User turns camera off mid-sync.
      await client.setCamera(false);
      // Now the earlier slow replaceTrack(camTrack) finally completes.
      resolveSlowCamReplace();
      await flush();

      assert.equal(client.getState().camOn, false);
      assert.equal(pcB.transceivers[2].sender.track, null, "syncSendersToConn must re-align camSender back to null");
      assert.equal(wsB.sent.filter(m => m.type === "media_state").at(-1).video_muted, true);
    } finally {
      client.disconnect(false);
      h.restore();
    }
  }
});

function createMicMeterHarness({ AudioContextImpl, trackFactory, joinParticipants = null } = {}) {
  function makeClassList(node) {
    const getSet = () => new Set(String(node.className || "").split(/\s+/).filter(Boolean));
    const save = set => { node.className = [...set].join(" "); };
    return {
      add: (...c) => { const s = getSet(); c.forEach(x => x && s.add(x)); save(s); },
      remove: (...c) => { const s = getSet(); c.forEach(x => s.delete(x)); save(s); },
      toggle: (c, force) => {
        const s = getSet();
        const next = force === undefined ? !s.has(c) : !!force;
        if (next) s.add(c); else s.delete(c);
        save(s);
        return next;
      },
      contains: c => getSet().has(c),
    };
  }
  function matches(n, sel) {
    if (sel.startsWith("#")) return n.id === sel.slice(1);
    if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
    if (sel.startsWith("[")) {
      const k = sel.slice(1, -1);
      return k in (n.attrs || {});
    }
    return n.tagName === sel.toUpperCase();
  }
  function makeEl(tag) {
    const listeners = new Map();
    const node = {
      tagName: String(tag).toUpperCase(),
      children: [],
      parentNode: null,
      className: "",
      textContent: "",
      hidden: false,
      dataset: {},
      attrs: {},
      style: {
        props: {},
        setProperty(k, v) { this.props[k] = String(v); },
        getPropertyValue(k) { return this.props[k] || ""; },
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(type) {
        for (const fn of listeners.get(type) || []) fn();
      },
      getBoundingClientRect() { return { top: 640, right: 1200, left: 1120, bottom: 676, width: 80, height: 36 }; },
      append(...items) {
        for (const it of items) {
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.push(child);
        }
      },
      prepend(...items) {
        for (let i = items.length - 1; i >= 0; i--) {
          const it = items[i];
          if (it == null) continue;
          const child = typeof it === "string" ? { nodeType: 3, textContent: it, parentNode: node } : it;
          child.parentNode = node;
          node.children.unshift(child);
        }
      },
      insertBefore(newNode, ref) {
        newNode.parentNode = node;
        const idx = node.children.indexOf(ref);
        if (idx >= 0) node.children.splice(idx, 0, newNode);
        else node.children.push(newNode);
      },
      replaceChildren(...items) {
        node.children = [];
        node.append(...items);
      },
      remove() {
        if (!node.parentNode) return;
        const idx = node.parentNode.children.indexOf(node);
        if (idx >= 0) node.parentNode.children.splice(idx, 1);
        node.parentNode = null;
      },
      contains(target) {
        if (target === node) return true;
        return node.children.some(c => c?.contains?.(target));
      },
      setAttribute(k, v) {
        node.attrs[k] = String(v);
        if (k === "class") node.className = String(v);
      },
      getAttribute(k) { return node.attrs[k]; },
      querySelector(sel) {
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) return c;
          const hit = c.querySelector?.(sel);
          if (hit) return hit;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const c of node.children) {
          if (!c || c.nodeType === 3) continue;
          if (matches(c, sel)) out.push(c);
          if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
    };
    node.classList = makeClassList(node);
    return node;
  }

  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origMatchMedia = globalThis.matchMedia;
  const origWS = globalThis.WebSocket;
  const origRTCPC = globalThis.RTCPeerConnection;
  const origMediaStream = globalThis.MediaStream;
  const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const origAudioCtx = globalThis.AudioContext;
  const origWebkitAudioCtx = globalThis.webkitAudioContext;

  const root = makeEl("main");
  root.id = "app";
  const conversation = makeEl("section");
  conversation.id = "conversation";
  const headerBar = makeEl("header");
  headerBar.id = "chat-bar";
  conversation.append(headerBar);
  root.append(conversation);

  const sockets = [];
  const winListeners = new Map();
  const fakeWindow = {
    innerWidth: 1280,
    innerHeight: 720,
    AudioContext: AudioContextImpl,
    webkitAudioContext: undefined,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(type) {
      for (const fn of [...(winListeners.get(type) || [])]) fn();
    },
  };

  const tracks = [];
  const defaultTrackFactory = () => {
    const listeners = new Map();
    const tr = {
      kind: "audio",
      enabled: true,
      readyState: "live",
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      emitEnded() {
        tr.readyState = "ended";
        for (const fn of [...(listeners.get("ended") || [])]) fn();
        if (typeof tr.onended === "function") tr.onended();
      },
      stop() { tr.readyState = "ended"; },
      getListenerCount(type) { return listeners.get(type)?.size || 0; },
    };
    tracks.push(tr);
    return tr;
  };
  const makeTrack = trackFactory || defaultTrackFactory;

  globalThis.document = {
    head: makeEl("head"),
    createElement: makeEl,
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: t => ({ nodeType: 3, textContent: t }),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.window = fakeWindow;
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.AudioContext = AudioContextImpl;
  globalThis.webkitAudioContext = undefined;
  globalThis.MediaStream = class FakeStream {
    constructor(ts = []) { this.tracks = ts; }
    getTracks() { return this.tracks; }
    getAudioTracks() { return this.tracks.filter(t => t.kind === "audio"); }
    getVideoTracks() { return this.tracks.filter(t => t.kind === "video"); }
  };
  globalThis.WebSocket = class FakeWS {
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
    send(d) { this.sent.push(JSON.parse(d)); }
    close() { this.readyState = 3; }
  };
  globalThis.RTCPeerConnection = class FakePC {
    constructor() { this.transceivers = []; this.connectionState = "connected"; }
    addTransceiver() {
      const t = { mid: String(this.transceivers.length), sender: { async replaceTrack() {} } };
      this.transceivers.push(t);
      return t;
    }
    async createOffer() { return { type: "offer", sdp: "v=0 offer" }; }
    async setLocalDescription(d) { this.localDescription = d; }
    async setRemoteDescription() {}
    async addIceCandidate() {}
    close() { this.connectionState = "closed"; }
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async () => new globalThis.MediaStream([makeTrack()]),
      },
    },
  });

  const ui = mountMeeting({
    root,
    lang: "zh",
    getRoom: () => ({ id: "room-mic", madeByMe: true }),
    getMyRootId: () => "u-me",
    myName: () => "Lin",
    sendMeetingEvent: () => {},
    meetingRequest: async (_roomId, action) => {
      if (action === "join") {
        return {
          ok: true,
          status: 200,
          body: JSON.stringify({
            call_id: "call-mic-1",
            participant_id: "p-me",
            host_root_id: "u-me",
            can_moderate: true,
            ticket: "tok-mic",
            exp_utc_s: Math.floor(Date.now() / 1000) + 3600,
            started_at_ms: Date.now(),
            candidate_pops: [{ public_signaling_url: "https://pop1.monoid.stream" }],
          }),
        };
      }
      return { ok: true, status: 200, body: "{}" };
    },
  });

  function sendWelcome() {
    const ws = sockets.at(-1);
    ws?.onopen?.();
    ws?.onmessage?.({
      data: JSON.stringify({
        type: "welcome",
        participants: joinParticipants ?? [{ pid: "p-me", user_id: "u-me", display_name: "Lin", audio_muted: false, video_muted: true }],
      }),
    });
  }

  function restore() {
    globalThis.document = origDoc;
    globalThis.window = origWin;
    globalThis.matchMedia = origMatchMedia;
    globalThis.WebSocket = origWS;
    globalThis.RTCPeerConnection = origRTCPC;
    globalThis.MediaStream = origMediaStream;
    globalThis.AudioContext = origAudioCtx;
    globalThis.webkitAudioContext = origWebkitAudioCtx;
    if (origNavDesc) Object.defineProperty(globalThis, "navigator", origNavDesc);
    else delete globalThis.navigator;
  }

  return { root, ui, sockets, tracks, fakeWindow, winListeners, sendWelcome, restore };
}

function makeFakeAudioContextFactory() {
  const instances = [];
  let sampleFill = 128; // 128 = silence
  let customSamples = null;
  let initialState = "running";
  class FakeAudioContext {
    constructor() {
      this.state = initialState;
      this.resumeCalls = 0;
      this.closeCalls = 0;
      this.sourceDisconnected = 0;
      this.analyserDisconnected = 0;
      this.sampleCalls = 0;
      this.source = {
        connectedTo: null,
        connect: target => { this.source.connectedTo = target; },
        disconnect: () => { this.sourceDisconnected++; },
      };
      this.analyser = {
        fftSize: 0,
        smoothingTimeConstant: 0,
        get frequencyBinCount() { return Math.max(1, this.fftSize >> 1); },
        disconnect: () => { this.analyserDisconnected++; },
        getByteTimeDomainData: arr => {
          this.sampleCalls++;
          for (let i = 0; i < arr.length; i++) {
            arr[i] = customSamples ? customSamples(i) : sampleFill;
          }
        },
      };
      instances.push(this);
    }
    resume() {
      this.resumeCalls++;
      this.state = "running";
      return Promise.resolve();
    }
    close() {
      this.closeCalls++;
      this.state = "closed";
      return Promise.resolve();
    }
    createMediaStreamSource(stream) {
      this.sourceStream = stream;
      return this.source;
    }
    createAnalyser() {
      return this.analyser;
    }
  }
  return {
    FakeAudioContext,
    instances,
    setWaveform(fn) { customSamples = fn; },
    setFlat(val) { customSamples = null; sampleFill = val; },
    setInitialState(s) { initialState = s; },
  };
}

test("local mic meter lights up own tile alone in room, respects noise floor, and clears after speaking hold", async () => {
  const audio = makeFakeAudioContextFactory();
  audio.setInitialState("suspended");
  audio.setFlat(128);
  const h = createMicMeterHarness({ AudioContextImpl: audio.FakeAudioContext });
  try {
    await h.ui.joinRoomCall("room-mic");
    h.sendWelcome();
    await new Promise(r => setTimeout(r, 20));

    assert.equal(audio.instances.length, 1);
    const ctx = audio.instances[0];
    assert.equal(ctx.resumeCalls, 1, "suspended AudioContext must call resume()");
    assert.equal(ctx.analyser.fftSize, 256);
    assert.equal(ctx.analyser.smoothingTimeConstant, 0.5);
    assert.equal(ctx.source.connectedTo, ctx.analyser);

    const tile = () => h.root.querySelector(".ml-stage")?.querySelector("[data-ml-pid]");
    const micBtn = () => h.root.querySelector(".ml-stage")?.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风");
    const bars = () => tile()?.querySelector(".ml-mic-bars");

    // Silence -> not speaking, level 0, 3 bars present.
    assert.ok(bars(), "local unmuted tile must render 3-bar level meter");
    assert.equal(bars().children.length, 3);
    assert.equal(tile().classList.contains("is-speaking"), false);
    assert.equal(Number(micBtn().style.props["--ml-mic-level"]), 0);

    // Faint noise floor (128 ± 1 -> scaled ~0.043 < 0.06) -> stays silent.
    audio.setWaveform(i => (i % 2 === 0 ? 129 : 127));
    await new Promise(r => setTimeout(r, 90));
    assert.equal(tile().classList.contains("is-speaking"), false);
    assert.equal(Number(micBtn().style.props["--ml-mic-level"]), 0);

    // Active speech waveform (128 ± 20 -> rms ~0.156, scaled ~0.86) -> tile lights up, level > 0.
    audio.setWaveform(i => (i % 2 === 0 ? 148 : 108));
    await new Promise(r => setTimeout(r, 90));
    assert.equal(tile().classList.contains("is-speaking"), true, "local tile must get .is-speaking when speaking alone");
    assert.equal(micBtn().classList.contains("is-live-voice"), true);
    assert.ok(Number(micBtn().style.props["--ml-mic-level"]) > 0.25);
    assert.equal(bars().classList.contains("is-live-voice"), true);
    assert.ok(Number(bars().style.props["--ml-mic-level"]) > 0.25);

    // Silence -> still held briefly (< 220ms), then clears after hold expires.
    audio.setFlat(128);
    await new Promise(r => setTimeout(r, 70));
    assert.equal(tile().classList.contains("is-speaking"), true, "speaking hold should prevent flicker");
    await new Promise(r => setTimeout(r, 260));
    assert.equal(tile().classList.contains("is-speaking"), false, "local tile must clear .is-speaking after hold timeout");
    assert.equal(micBtn().classList.contains("is-live-voice"), false);
    assert.equal(Number(micBtn().style.props["--ml-mic-level"]), 0);
    assert.equal(Number(bars().style.props["--ml-mic-level"]), 0);
  } finally {
    await h.ui.leaveCall(false);
    h.restore();
  }
});

test("local mic meter stops and closes AudioContext on mute, then restarts on unmute", async () => {
  const audio = makeFakeAudioContextFactory();
  audio.setWaveform(i => (i % 2 === 0 ? 146 : 110));
  const h = createMicMeterHarness({ AudioContextImpl: audio.FakeAudioContext });
  try {
    await h.ui.joinRoomCall("room-mic");
    h.sendWelcome();
    await new Promise(r => setTimeout(r, 80));

    const getTile = () => h.root.querySelector(".ml-stage")?.querySelector("[data-ml-pid]");
    const getMicBtn = () => h.root.querySelector(".ml-stage")?.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风");
    const ctx1 = audio.instances[0];
    assert.equal(getTile().classList.contains("is-speaking"), true);
    assert.ok(Number(getMicBtn().style.props["--ml-mic-level"]) > 0);

    // Click mute -> immediate teardown of AudioContext, disconnect, level reset, no .is-speaking.
    getMicBtn().onclick();
    const samplesAtMute = ctx1.sampleCalls;
    assert.equal(ctx1.closeCalls, 1);
    assert.equal(ctx1.sourceDisconnected, 1);
    assert.equal(ctx1.analyserDisconnected, 1);
    assert.equal(getTile().classList.contains("is-speaking"), false);
    assert.equal(Number(getMicBtn().style.props["--ml-mic-level"]), 0);
    assert.equal(getMicBtn().classList.contains("is-live-voice"), false);
    assert.equal(getTile().querySelector(".ml-mic-bars"), null);
    assert.ok(getTile().querySelector(".ml-tag-mic-off"), "muted local tile tag should show mic-off icon");

    // Ensure no residual polling after mute.
    await new Promise(r => setTimeout(r, 150));
    assert.equal(ctx1.sampleCalls, samplesAtMute, "muted meter must not keep polling");

    // Click unmute -> new AudioContext created, resumes level feedback.
    getMicBtn().onclick();
    await new Promise(r => setTimeout(r, 80));
    assert.equal(audio.instances.length, 2);
    assert.equal(getTile().classList.contains("is-speaking"), true);
    assert.ok(Number(getMicBtn().style.props["--ml-mic-level"]) > 0);
    assert.ok(getTile().querySelector(".ml-mic-bars"));
  } finally {
    await h.ui.leaveCall(false);
    h.restore();
  }
});

test("local mic meter cleans up on hangup, terminal disconnect, track ended, and pagehide with zero residual callbacks", async () => {
  const audio = makeFakeAudioContextFactory();
  audio.setWaveform(i => (i % 2 === 0 ? 150 : 106));
  const h = createMicMeterHarness({ AudioContextImpl: audio.FakeAudioContext });
  try {
    // 1. Hangup (leaveCall -> stopMediaAndTimer).
    await h.ui.joinRoomCall("room-mic");
    h.sendWelcome();
    await new Promise(r => setTimeout(r, 30));
    const ctx1 = audio.instances[0];
    const track1 = h.tracks[0];
    assert.equal(h.winListeners.get("pagehide")?.size, 1);
    assert.equal(track1.getListenerCount("ended"), 1);

    await h.ui.leaveCall(false);
    const s1 = ctx1.sampleCalls;
    assert.equal(ctx1.closeCalls, 1);
    assert.equal(ctx1.sourceDisconnected, 1);
    assert.equal(ctx1.analyserDisconnected, 1);
    assert.equal(h.winListeners.get("pagehide")?.size || 0, 0);
    assert.equal(track1.getListenerCount("ended"), 0);
    await new Promise(r => setTimeout(r, 150));
    assert.equal(ctx1.sampleCalls, s1, "no residual timer callbacks after hangup");

    // 2. Track ended event cleans up immediately.
    await h.ui.joinRoomCall("room-mic");
    h.sendWelcome();
    await new Promise(r => setTimeout(r, 30));
    const ctx2 = audio.instances[1];
    const track2 = h.tracks[1];
    track2.emitEnded();
    const s2 = ctx2.sampleCalls;
    assert.equal(ctx2.closeCalls, 1);
    assert.equal(h.root.querySelector(".ml-stage")?.querySelector("[data-ml-pid]")?.classList.contains("is-speaking"), false);
    await new Promise(r => setTimeout(r, 150));
    assert.equal(ctx2.sampleCalls, s2);

    // 3. pagehide unload cleans up immediately.
    await h.ui.leaveCall(false);
    await h.ui.joinRoomCall("room-mic");
    h.sendWelcome();
    await new Promise(r => setTimeout(r, 30));
    const ctx3 = audio.instances[2];
    h.fakeWindow.dispatchEvent("pagehide");
    const s3 = ctx3.sampleCalls;
    assert.equal(ctx3.closeCalls, 1);
    await new Promise(r => setTimeout(r, 150));
    assert.equal(ctx3.sampleCalls, s3);

    // 4. Remote meeting_ended signal triggers teardown and closes AudioContext.
    await h.ui.leaveCall(false);
    await h.ui.joinRoomCall("room-mic");
    h.sendWelcome();
    await new Promise(r => setTimeout(r, 30));
    const ctx4 = audio.instances[3];
    h.sockets.at(-1).onmessage({ data: JSON.stringify({ type: "meeting_ended" }) });
    const s4 = ctx4.sampleCalls;
    assert.equal(ctx4.closeCalls, 1);
    assert.equal(h.ui.getState().inCall, false);
    await new Promise(r => setTimeout(r, 150));
    assert.equal(ctx4.sampleCalls, s4);
  } finally {
    await h.ui.leaveCall(false);
    h.restore();
  }
});

test("join, mute, unmute, and leave succeed cleanly when AudioContext is unavailable", async () => {
  const h = createMicMeterHarness({ AudioContextImpl: undefined });
  try {
    await h.ui.joinRoomCall("room-mic");
    h.sendWelcome();
    await new Promise(r => setTimeout(r, 30));

    const getMicBtn = () => h.root.querySelector(".ml-stage")?.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "麦克风");
    assert.equal(h.ui.getState().inCall, true);
    assert.equal(h.ui.getState().micOn, true);
    assert.equal(Number(getMicBtn().style.props["--ml-mic-level"]), 0);

    getMicBtn().onclick();
    assert.equal(h.ui.getState().micOn, false);
    assert.equal(getMicBtn().classList.contains("is-muted"), true);

    getMicBtn().onclick();
    assert.equal(h.ui.getState().micOn, true);
    assert.equal(getMicBtn().classList.contains("is-muted"), false);

    await h.ui.leaveCall(false);
    assert.equal(h.ui.getState().inCall, false);
  } finally {
    await h.ui.leaveCall(false);
    h.restore();
  }
});

test("M-P0-1 + M-P2-12: call button guards double-click/room-switch and confirms when call appeared after click", async () => {
  const chatSrc = fs.readFileSync(new URL("./chat.mjs", import.meta.url), "utf8");
  assert.match(chatSrc, /callBtnLoading/);
  assert.match(chatSrc, /callBtnClickSeq\+\+/);
  assert.match(chatSrc, /captured\.clickSeq !== callBtnClickSeq/);
  assert.match(chatSrc, /ui\.openEntryPopover\(captured\)/);
  assert.doesNotMatch(chatSrc, /ensureMeeting\(\)\.then\(ui => \{[\s\S]{0,400}\}, \(\) => \{\}\)/);

  const h = createMeetingDomHarness();
  let joined = 0;
  let room = { id: "room-a", name: "Alpha", writable: true, madeByMe: true, hasComma: false, isHome: false };
  const ui = mountMeeting({
    root: h.root,
    lang: "zh",
    getRoom: () => room,
    meetingRequest: async () => {
      joined++;
      return { ok: false, status: 500, body: "{}" };
    },
  });
  try {
    // Seed an active call in room-a, then pass intent with wasActive:false (user clicked Start call before call started).
    ui.setChannelMeeting("room-a", { call_id: "call-live-1", started_at_ms: Date.now() });
    ui.openEntryPopover({ roomId: "room-a", activeCallId: "", wasActive: false, clickSeq: 1 });
    assert.equal(joined, 0, "must NOT silently join when room became active after click");
    const pop = h.root.querySelector(".ml-popover");
    assert.ok(pop, "must show explicit join confirmation popover");
    assert.equal(pop.querySelector(".ml-popover-title").textContent, "当前房间已有通话");
    assert.equal(pop.querySelector(".ml-primary-pill").textContent, "加入通话");

    // Stale room intent must be ignored completely.
    ui.openEntryPopover({ roomId: "room-b", activeCallId: "", wasActive: false, clickSeq: 2 });
    assert.equal(joined, 0);
  } finally {
    if (ui.getState().inCall) await ui.leaveCall(false);
    h.restore();
  }
});

test("M-P0-2: Comma AI transparency disclosure renders in 5 locales and sets ai_transcribing=true", async () => {
  for (const lang of ["zh", "zh-TW", "en", "ja", "ko"]) {
    const w = wordsFor(lang);
    assert.ok(w.commaDisclosure && /Comma/.test(w.commaDisclosure), `missing commaDisclosure for ${lang}`);
    assert.ok(w.me && w.member && w.close && w.guestNetworkFailed && w.joinOngoingTitle && w.inCallInRoom("R"));
    assert.equal(w.inCallInRoom("R").includes("·"), false, `no middot in ${lang} inCallInRoom`);
  }
  const bTrue = JSON.parse(buildMeetingLifecycleBody({ kind: "started", callId: "c-comma", aiTranscribing: true }));
  assert.equal(bTrue.meeting.ai_transcribing, true);
  const bDefault = JSON.parse(buildMeetingLifecycleBody({ kind: "started", callId: "c-nocomma" }));
  assert.equal(bDefault.meeting.ai_transcribing, false);

  const h = createMeetingDomHarness();
  const sentEvents = [];
  let ui = null;
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => new globalThis.MediaStream([makeFakeTrack("audio")]) },
    });
    ui = mountMeeting({
      root: h.root,
      lang: "en",
      getRoom: () => ({ id: "ch-comma-ui", name: "Sync", writable: true, madeByMe: true, hasComma: true, isHome: false }),
      myName: () => "Lin",
      sendMeetingEvent: (rid, cmid, bodyJson) => sentEvents.push({ rid, cmid, body: JSON.parse(bodyJson) }),
      meetingRequest: async (_cid, op) => ({
        ok: true,
        status: 200,
        body: op === "join" ? JSON.stringify({
          call_id: "call-comma-ui",
          ticket: "tok-c",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-lin",
          can_moderate: true,
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }) : "{}",
      }),
    });

    ui.openEntryPopover();
    const popComma = h.root.querySelector(".ml-popover-comma");
    assert.ok(popComma && /Comma assistant/.test(popComma.textContent));

    await ui.joinRoomCall("ch-comma-ui");
    const banner = h.root.querySelector(".ml-comma-banner");
    assert.ok(banner && /Comma assistant/.test(banner.textContent));

    h.sockets[0].onopen();
    h.sockets[0].onmessage({ data: JSON.stringify({ type: "welcome", participants: [{ pid: "p-lin", display_name: "Lin" }] }) });
    await new Promise(r => setTimeout(r, 15));
    const started = sentEvents.find(e => e.body.meeting?.kind === "started");
    assert.ok(started);
    assert.equal(started.body.meeting.ai_transcribing, true);

    await ui.leaveCall(true);
    await new Promise(r => setTimeout(r, 15));
    const ended = sentEvents.find(e => e.body.meeting?.kind === "ended");
    assert.ok(ended);
    assert.equal(ended.body.meeting.ai_transcribing, true);
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
  }
});

test("M-P1-1 + M-P1-2: redeemAndJoin waits for valid session before mic, distinguishes 404/410 vs 5xx/offline, and notices close on ×/Esc", async () => {
  const earlySrc = fs.readFileSync(new URL("./early.mjs", import.meta.url), "utf8");
  assert.match(earlySrc, /joining\s*=\s*back\s*!==\s*null\s*\|\|\s*!!pendingHash/);
  const bootSrc = fs.readFileSync(new URL("./boot.mjs", import.meta.url), "utf8");
  assert.match(bootSrc, /pendingCall/);
  const chatSrc = fs.readFileSync(new URL("./chat.mjs", import.meta.url), "utf8");
  assert.match(chatSrc, /showMeetingLoadError\(\(\) => openCallHandoff\(call\)\)/);

  const h = createMeetingDomHarness();
  const keyListeners = [];
  globalThis.document.addEventListener = (type, fn) => { if (type === "keydown") keyListeners.push(fn); };
  globalThis.document.removeEventListener = (type, fn) => {
    if (type !== "keydown") return;
    const i = keyListeners.indexOf(fn);
    if (i >= 0) keyListeners.splice(i, 1);
  };
  let micCalls = 0;
  const origFetch = globalThis.fetch;
  let redeemMode = "404";
  const ui = mountMeeting({
    root: h.root,
    lang: "zh",
    getRoom: () => null,
    myName: () => "Guest",
  });
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => { micCalls++; return new globalThis.MediaStream([makeFakeTrack("audio")]); } },
    });
    globalThis.fetch = async () => {
      if (redeemMode === "404") return { ok: false, status: 404, json: async () => ({}) };
      if (redeemMode === "410") return { ok: false, status: 410, json: async () => ({}) };
      if (redeemMode === "503") return { ok: false, status: 503, json: async () => ({}) };
      throw new TypeError("Failed to fetch");
    };

    // 404 -> no mic prompt, guestExpired, close button works, no retry button.
    await ui.redeemAndJoin("tok-expired-404");
    assert.equal(micCalls, 0, "404 handoff must never request mic");
    let notice = h.root.querySelector(".ml-float-notice");
    assert.ok(notice);
    assert.equal(notice.querySelector(".ml-float-notice-text").textContent, wordsFor("zh").guestExpired);
    assert.equal(notice.querySelector(".ml-float-notice-retry"), null);
    notice.querySelector(".ml-float-notice-close").onclick();
    assert.equal(h.root.querySelector(".ml-float-notice"), null, "× button must dismiss notice");

    // 503 -> no mic prompt, guestNetworkFailed WITH retry button, Esc closes.
    redeemMode = "503";
    await ui.redeemAndJoin("tok-503");
    assert.equal(micCalls, 0, "503 handoff must never request mic");
    notice = h.root.querySelector(".ml-float-notice");
    assert.ok(notice);
    assert.equal(notice.querySelector(".ml-float-notice-text").textContent, wordsFor("zh").guestNetworkFailed);
    assert.ok(notice.querySelector(".ml-float-notice-retry"), "503 error must offer retry");
    for (const fn of [...keyListeners]) fn({ key: "Escape" });
    assert.equal(h.root.querySelector(".ml-float-notice"), null, "Escape must dismiss notice");

    // Network throw -> no mic prompt, guestNetworkFailed WITH retry button.
    redeemMode = "net";
    await ui.redeemAndJoin("tok-offline");
    assert.equal(micCalls, 0, "network failure must never request mic");
    notice = h.root.querySelector(".ml-float-notice");
    assert.ok(notice);
    assert.equal(notice.querySelector(".ml-float-notice-text").textContent, wordsFor("zh").guestNetworkFailed);
    assert.ok(notice.querySelector(".ml-float-notice-retry"));
  } finally {
    if (ui.getState().inCall) await ui.leaveCall(false);
    globalThis.fetch = origFetch;
    h.restore();
  }
});

test("M-P1-3 + T2 #2: authoritative ChannelMeeting blocks stale MeetingEvent, sends expected_call_id on join, and dedups second user started", async () => {
  const h = createMeetingDomHarness();
  const roomState = new Map();
  const joinBodies = [];
  const sentEvents = [];
  let ui = null;
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => new globalThis.MediaStream([makeFakeTrack("audio")]) },
    });
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => ({ id: "ch-auth", name: "Core", writable: true, madeByMe: false, hasComma: false, isHome: false }),
      onRoomMeetingChange: (cid, info) => {
        if (info?.call_id) roomState.set(cid, info);
        else roomState.delete(cid);
      },
      myName: () => "Bob",
      sendMeetingEvent: (rid, cmid, bodyJson) => sentEvents.push({ rid, cmid, body: JSON.parse(bodyJson) }),
      meetingRequest: async (_cid, op, payloadJson) => {
        if (op === "join") {
          const payload = JSON.parse(payloadJson);
          joinBodies.push(payload);
          return {
            ok: true,
            status: 200,
            body: JSON.stringify({
              call_id: "call-live-2",
              ticket: "tok-b",
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-bob",
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }),
          };
        }
        return { ok: true, status: 200, body: "{}" };
      },
    });

    // Authoritative empty snapshot blocks stale historical started event.
    ui.setChannelMeeting("ch-auth", null);
    ui.receiveMeetingEvent("ch-auth", 1, "u-a", "Alice", false, Date.now() - 10_000, buildMeetingLifecycleBody({ kind: "started", callId: "call-old" }));
    assert.equal(roomState.has("ch-auth"), false, "stale started must not overwrite authoritative null");

    // Authoritative active call -> old ended event must NOT clear it.
    ui.setChannelMeeting("ch-auth", { call_id: "call-live-2", started_at_ms: Date.now() });
    ui.receiveMeetingEvent("ch-auth", 2, "u-a", "Alice", false, Date.now(), buildMeetingLifecycleBody({ kind: "ended", callId: "call-old", durationSec: 12 }));
    assert.equal(roomState.get("ch-auth")?.call_id, "call-live-2", "old ended must not wipe newer call");

    // Joining existing call sends expected_call_id and does NOT emit duplicate started when Alice is already present.
    await ui.joinRoomCall("ch-auth");
    assert.equal(joinBodies[0].expected_call_id, "call-live-2");
    h.sockets[0].onopen();
    h.sockets[0].onmessage({
      data: JSON.stringify({
        type: "welcome",
        participants: [
          { pid: "p-alice", display_name: "Alice" },
          { pid: "p-bob", display_name: "Bob" },
        ],
      }),
    });
    await new Promise(r => setTimeout(r, 15));
    assert.equal(sentEvents.filter(e => e.body.meeting?.kind === "started").length, 0, "joining existing call must not emit duplicate started");
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
  }
});

test("M-P1-4 + M-P1-5 + T2 #1/#5: home collapse floating bar, room jump-back, centered new chat, dynamic resize, and localized names", async () => {
  const h = createMeetingDomHarness();
  const mmListeners = [];
  let isMobile = false;
  globalThis.matchMedia = () => ({
    get matches() { return isMobile; },
    addEventListener(type, fn) { if (type === "change") mmListeners.push(fn); },
    removeEventListener() {},
  });
  let isHome = false;
  let curRoomId = "ch-design";
  const returnedRooms = [];
  const callStates = [];
  let ui = null;
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => new globalThis.MediaStream([makeFakeTrack("audio")]) },
    });
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => ({ id: curRoomId, name: curRoomId === "ch-design" ? "设计评审" : "", writable: true, madeByMe: true, hasComma: false, isHome }),
      getRoomName: id => (id === "ch-design" ? "设计评审" : ""),
      onReturnToRoom: id => { returnedRooms.push(id); isHome = false; curRoomId = id; },
      onInCallChange: (active, meta) => callStates.push({ active, ...meta }),
      myName: () => "",
      meetingRequest: async (_cid, op) => ({
        ok: true,
        status: 200,
        body: op === "join" ? JSON.stringify({
          call_id: "call-home",
          ticket: "tok-h",
          exp_utc_s: Math.floor(Date.now() / 1000) + 300,
          participant_id: "p-me",
          started_at_ms: Date.now(),
          candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
        }) : "{}",
      }),
    });
    await ui.joinRoomCall("ch-design");
    // Localized fallback name when myName is empty and no participants yet.
    const tag = h.root.querySelector(".ml-tile-tag");
    assert.ok(tag && tag.children.map(c => c.textContent || "").join("").includes("我"));

    // Dynamic viewport resize switches expanded stage to fullscreen.
    isMobile = true;
    for (const fn of mmListeners) fn({ matches: true });
    assert.ok(h.root.querySelector(".ml-stage").classList.contains("is-fullscreen"));

    // Collapse for home shows floating bar with room name and clickable jump-back.
    isHome = true;
    curRoomId = "";
    ui.collapseForHome();
    const stage = h.root.querySelector(".ml-stage");
    assert.ok(stage.classList.contains("is-collapsed"));
    assert.ok(stage.classList.contains("is-floating-home"));
    assert.equal(callStates.at(-1)?.collapsed, true);
    const barLeft = stage.querySelector(".ml-collapsed-left");
    assert.equal(barLeft.tagName, "BUTTON");
    assert.ok(stage.querySelector(".ml-collapsed-name").textContent.includes("设计评审"));
    assert.equal(stage.querySelector(".ml-collapsed-name").textContent.includes("·"), false);
    barLeft.onclick();
    assert.deepEqual(returnedRooms, ["ch-design"]);
    assert.equal(ui.getState().collapsed, false);

    // collapseStage on new chat notifies collapsed=true for centered blank new-chat layout.
    ui.collapseStage();
    assert.equal(ui.getState().collapsed, true);
    assert.equal(callStates.at(-1)?.collapsed, true);
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
  }
});

test("M-P1-13: rollbackSenderFailure emits updated media_state after failed replaceTrack", async () => {
  const sent = [];
  class FakeWS {
    constructor() { this.readyState = 1; }
    send(d) { sent.push(JSON.parse(d)); }
    close() { this.readyState = 3; }
  }
  const failSender = {
    track: null,
    async replaceTrack() { throw new Error("replaceTrack_boom"); },
  };
  class FakePC {
    constructor() { this.connectionState = "connected"; this.localDescription = { sdp: "v=0" }; }
    addTransceiver(kind) {
      return {
        sender: kind === "audio" || (kind && kind.kind === "audio") ? failSender : { track: null, async replaceTrack() {} },
        setCodecPreferences() {},
      };
    }
    async createOffer() { return { sdp: "v=0" }; }
    async setLocalDescription(d) { this.localDescription = d; }
    close() {}
  }
  const client = createMeetingClient({
    WebSocketImpl: FakeWS,
    RTCPeerConnectionImpl: FakePC,
    initialMicOn: true,
  });
  await client.connect({
    call_id: "call-rb",
    ticket: "tok-rb",
    exp_utc_s: Math.floor(Date.now() / 1000) + 300,
    candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
  });
  await client.handleSignal({ type: "welcome", participants: [] });
  sent.length = 0;
  const audioTrack = makeFakeTrack("audio");
  await client.setLocalStream({
    getTracks: () => [audioTrack],
    getAudioTracks: () => [audioTrack],
    getVideoTracks: () => [],
  });
  const mediaStates = sent.filter(m => m.type === "media_state");
  assert.ok(mediaStates.length >= 1, "rollbackSenderFailure must call sendMediaState()");
  assert.equal(mediaStates.at(-1).audio_muted, true);
  client.disconnect(false);
});

test("M-P2-3: rooms.mjs localizes meeting lifecycle events across all 5 languages", async () => {
  const { listText, meetingEventText } = await import("./rooms.mjs");
  const { chatWords } = await import("./chat-words.mjs");
  const messagesSrc = fs.readFileSync(new URL("./messages-view.jsx", import.meta.url), "utf8");
  assert.match(messagesSrc, /meetingEventText/);

  const startedMsg = { text: "发起了通话", speaker_role: "SystemNote", meeting: { kind: "started", duration_sec: 0 } };
  const endedMinMsg = { text: "通话已结束，历时 3 分钟", speaker_role: "SystemNote", meeting: { kind: "ended", duration_sec: 180 } };
  const endedSecMsg = { text: "通话已结束，历时 45 秒", speaker_role: "SystemNote", meeting: { kind: "ended", duration_sec: 45 } };
  const endedBareMsg = { text: "通话已结束", speaker_role: "SystemNote", meeting: { kind: "ended", duration_sec: 0 } };
  const fallbackStartedMsg = { shown_body: "发起了通话", speaker_role: "SystemNote", note: { t: "System", text: "发起了通话" } };

  for (const [lang, expected] of [
    ["zh", { started: "发起了通话", min: "通话已结束，历时 3 分钟", sec: "通话已结束，历时 45 秒", bare: "通话已结束" }],
    ["zh-TW", { started: "發起了通話", min: "通話已結束，歷時 3 分鐘", sec: "通話已結束，歷時 45 秒", bare: "通話已結束" }],
    ["en", { started: "Started a call", min: "Call ended (3 min)", sec: "Call ended (45 sec)", bare: "Call ended" }],
    ["ja", { started: "通話を開始しました", min: "通話が終了しました（3 分）", sec: "通話が終了しました（45 秒）", bare: "通話が終了しました" }],
    ["ko", { started: "통화를 시작했어요", min: "통화가 종료됐어요 (3분)", sec: "통화가 종료됐어요 (45초)", bare: "통화가 종료됐어요" }],
  ]) {
    const w = chatWords(lang);
    assert.equal(meetingEventText(startedMsg, w), expected.started);
    assert.equal(listText(startedMsg, w), expected.started);
    assert.equal(listText(fallbackStartedMsg, w), expected.started);
    assert.equal(meetingEventText(endedMinMsg, w), expected.min);
    assert.equal(meetingEventText(endedSecMsg, w), expected.sec);
    assert.equal(meetingEventText(endedBareMsg, w), expected.bare);
  }
});

test("beginCall clears stale expected_call_id on HTTP 409 without blind retry", async () => {
  const h = createMeetingDomHarness();
  const roomState = new Map();
  const roomChanges = [];
  const joinPayloads = [];
  let ui = null;
  try {
    Object.defineProperty(globalThis.navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: async () => new globalThis.MediaStream([makeFakeTrack("audio")]) },
    });
    ui = mountMeeting({
      root: h.root,
      lang: "zh",
      getRoom: () => ({ id: "room-409", name: "Standup", writable: true, madeByMe: false, hasComma: false, isHome: false }),
      onRoomMeetingChange: (cid, info) => {
        roomChanges.push([cid, info]);
        if (info?.call_id) roomState.set(cid, info);
        else roomState.delete(cid);
      },
      myName: () => "Bob",
      meetingRequest: async (_cid, op, payloadJson) => {
        if (op === "join") joinPayloads.push(JSON.parse(payloadJson));
        return { ok: false, status: 409, body: "{\"error\":\"call_changed\"}" };
      },
    });
    ui.setChannelMeeting("room-409", { call_id: "call-stale", started_at_ms: Date.now() - 30_000 });
    assert.equal(roomState.get("room-409")?.call_id, "call-stale");

    await ui.joinRoomCall("room-409");
    assert.equal(joinPayloads[0].expected_call_id, "call-stale");
    assert.equal(roomState.has("room-409"), false, "409 must clear stale roomMeetings entry");
    assert.deepEqual(roomChanges.at(-1), ["room-409", null]);
    assert.equal(ui.getState().inCall, false);

    // Late/historical started event for the ended call_id must not resurrect it.
    ui.receiveMeetingEvent("room-409", 1, "u-a", "Alice", false, Date.now(), buildMeetingLifecycleBody({ kind: "started", callId: "call-stale" }));
    assert.equal(roomState.has("room-409"), false, "marked-ended stale call_id must not resurrect");

    const notice = h.root.querySelector(".ml-float-notice");
    assert.ok(notice);
    assert.equal(notice.querySelector(".ml-float-notice-text").textContent, wordsFor("zh").callFailed);
    assert.ok(notice.querySelector(".ml-float-notice-close"), "notice must remain dismissible");
    assert.equal(notice.querySelector(".ml-float-notice-retry"), null, "409 stale call must not offer blind retry");
  } finally {
    if (ui?.getState?.()?.inCall) await ui.leaveCall(false);
    h.restore();
  }
});
