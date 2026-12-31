import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  buildMeetingLifecycleBody,
  buildMeetingTranscriptBody,
  createMeetingClient,
  createVadController,
  MAX_TRANSCRIPT_AUDIO_BYTES,
  MAX_TRANSCRIPT_JSON_BYTES,
  parseCallHash,
  parseMeetingEventBody,
  pickAudioMimeType,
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

test("meeting codec allows word 'computer' in transcript while rejecting top-level computer key", () => {
  const tr = buildMeetingTranscriptBody({
    callId: "call-1",
    seq: 1,
    startMs: 1000,
    endMs: 2500,
    speaker: "Lin",
    words: 'Please check the "computer" status right now',
  });
  const parsed = parseMeetingEventBody(tr);
  assert.equal(parsed?.kind, "transcript");
  assert.equal(parsed?.words, 'Please check the "computer" status right now');

  assert.equal(parseMeetingEventBody('{"text":"","computer":{"kind":"open"},"meeting":{"kind":"transcript","call_id":"c1","words":"hi"}}'), null);
  assert.equal(parseMeetingEventBody('{"text":"not-empty","meeting":{"kind":"transcript","call_id":"c1","words":"hi"}}'), null);

  const started = buildMeetingLifecycleBody({ kind: "started", callId: "call-1", aiTranscribing: true });
  assert.equal(JSON.parse(started).text, "发起了通话");
  assert.equal(started.includes("·"), false);
  assert.throws(() => buildMeetingLifecycleBody({ kind: "started", callId: "call-1", text: "A · B" }));
});

test("wordsFor maps zh-TW and zh-HK to Traditional Chinese and matches approved disclosure", () => {
  assert.equal(wordsFor("zh-TW").startCall, "發起通話");
  assert.equal(wordsFor("zh-HK").startCall, "發起通話");
  assert.equal(
    wordsFor("zh").callDisclosure,
    "音视频经会议服务器中转、不自动录像；文字聊天仍端到端加密。开启 AI 听会时，开麦发言片段将用于实时字幕与纪要。",
  );
  assert.equal(MAX_TRANSCRIPT_AUDIO_BYTES, 512 * 1024);
  assert.equal(MAX_TRANSCRIPT_JSON_BYTES, 700000);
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

test("pickAudioMimeType prefers Chrome webm/opus and falls back to Safari mp4", () => {
  assert.equal(pickAudioMimeType({ isTypeSupported: t => t === "audio/webm;codecs=opus" }), "audio/webm;codecs=opus");
  assert.equal(pickAudioMimeType({ isTypeSupported: t => t === "audio/mp4" }), "audio/mp4");
  assert.equal(pickAudioMimeType({ isTypeSupported: () => false }), "");
});

test("VAD isolates async recorder instances, drops muted chunks, and carries immutable snapshot", () => {
  let clock = 0;
  let snap = { channelId: "ch-1", callId: "c-1", sessionGen: 1, micGen: 1 };
  const emitted = [];
  const pendingRecs = [];
  const vad = createVadController({
    analyser: null,
    now: () => clock,
    getSnapshot: () => ({ ...snap }),
    createRecorder: () => {
      const rec = {
        state: "inactive",
        mimeType: "audio/webm",
        start() { this.state = "recording"; },
        stop() { this.state = "inactive"; pendingRecs.push(this); },
      };
      return rec;
    },
    onChunkReady: c => emitted.push(c),
  });
  vad.setEnabled(true);

  // Silence produces nothing.
  vad.sample(0.001);
  clock += 2000;
  vad.sample(0.001);
  assert.equal(pendingRecs.length, 0);

  // First utterance cut on silence, delayed onstop fires AFTER second starts + mutes.
  clock = 3000;
  vad.sample(0.08);
  clock = 3900;
  vad.sample(0.001);
  assert.equal(pendingRecs.length, 1);
  const firstRec = pendingRecs[0];

  // Start second utterance and mute it; first recorder's delayed data must still deliver cleanly.
  snap = { channelId: "ch-1", callId: "c-1", sessionGen: 1, micGen: 2 };
  clock = 4000;
  vad.sample(0.08);
  vad.setMuted(true);
  assert.equal(pendingRecs.length, 2);
  const mutedRec = pendingRecs[1];

  mutedRec.ondataavailable({ data: new Blob([new Uint8Array(999)], { type: "audio/webm" }) });
  mutedRec.onstop();
  firstRec.ondataavailable({ data: new Blob([new Uint8Array(321)], { type: "audio/webm" }) });
  firstRec.onstop();

  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].blob.size, 321);
  assert.equal(emitted[0].snapshot.micGen, 1);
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

test("R5: meeting avatars unify via resolveAvatarIdx across stage, PiP, and transcript", () => {
  const chatSrc = fs.readFileSync(new URL("./chat.mjs", import.meta.url), "utf8");
  assert.match(chatSrc, /function resolveMeetingAvatarIdx\(/);
  assert.match(chatSrc, /resolveAvatarIdx:\s*resolveMeetingAvatarIdx/);
  assert.match(chatSrc, /return peerAvatar\(r\)/);

  const meetingSrc = fs.readFileSync(new URL("./meeting.mjs", import.meta.url), "utf8");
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

test("R6-4: pickBestPop uses 4500ms default timeout and settles early after 400ms grace", async () => {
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
  assert.equal(elapsed < 1000, true, `expected early grace settlement, took ${elapsed}ms`);
  assert.deepEqual(aborted, ["https://far.pop.monoid.stream/healthz"]);

  const meetingSrc = fs.readFileSync(new URL("./meeting.mjs", import.meta.url), "utf8");
  assert.match(meetingSrc, /export async function pickBestPop\(candidatePops,\s*fetchImpl = globalThis\.fetch,\s*timeoutMs = 4500,\s*graceMs = 400\)/);
});

test("R6-2/3/5/6/7: ended exits active call, local preview, AI hint in-place sync, transcript scroll order, guest class, and hidden DOM audio", async () => {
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

  let aiPresent = false;
  let ui = null;
  try {
    ui = mountMeeting({
      root,
      lang: "zh",
      getRoom: () => ({ id: "ch-1", writable: true, madeByMe: false }),
      hasAiInRoom: () => aiPresent,
      myName: () => "Me",
      meetingRequest: async (_cid, op) => {
        if (op === "join") {
          return {
            ok: true,
            status: 200,
            body: JSON.stringify({
              call_id: "call-1",
              ticket: "tok-1",
              exp_utc_s: Math.floor(Date.now() / 1000) + 300,
              participant_id: "p-me",
              ai_transcribing: true,
              started_at_ms: Date.now(),
              candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
            }),
          };
        }
        return { ok: true, status: 200, body: "{}" };
      },
    });

    // R6-6: Guest handoff sets is-meeting-guest on root, hides collapse button, leaving removes class.
    await ui.redeemAndJoin("handoff-1");
    assert.equal(ui.getState().inCall, true);
    assert.equal(root.classList.contains("is-meeting-guest"), true);
    assert.equal(root.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "收起"), undefined);
    await ui.leaveCall(false);
    assert.equal(root.classList.contains("is-meeting-guest"), false);

    // Join normal room call.
    await ui.joinRoomCall("ch-1");
    assert.equal(ui.getState().inCall, true);
    assert.equal(root.classList.contains("is-meeting-guest"), false);

    // R6-5: Open transcript drawer and verify syncAiPresence toggles .ml-ai-hint in-place without recreating <video>/stage.
    const stageBefore = root.querySelector(".ml-stage");
    const trBtn = stageBefore.querySelectorAll("button").find(b => b.getAttribute("aria-label") === "逐字稿");
    trBtn.onclick();
    assert.ok(root.querySelector(".ml-ai-hint"));
    const drawerNode = root.querySelector(".ml-drawer");
    aiPresent = true;
    ui.syncAiPresence();
    assert.equal(root.querySelector(".ml-ai-hint"), null);
    assert.equal(root.querySelector(".ml-drawer"), drawerNode, "syncAiPresence must NOT rebuild drawer/stage");
    aiPresent = false;
    ui.syncAiPresence();
    assert.ok(root.querySelector(".ml-ai-hint"));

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
    const endedOtherRoom = buildMeetingLifecycleBody({ kind: "ended", callId: "call-1", aiTranscribing: true });
    ui.receiveMeetingEvent("ch-other", 1, "u1", "Other", false, Date.now(), endedOtherRoom);
    assert.equal(ui.getState().inCall, true);
    const endedOtherCall = buildMeetingLifecycleBody({ kind: "ended", callId: "call-old", aiTranscribing: true });
    ui.receiveMeetingEvent("ch-1", 2, "u1", "Other", false, Date.now(), endedOtherCall);
    assert.equal(ui.getState().inCall, true);

    // R6-2: ended for SAME room & SAME call_id MUST force-exit active call (and remove hidden audio)!
    const endedSame = buildMeetingLifecycleBody({ kind: "ended", callId: "call-1", aiTranscribing: true });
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

  // Static contract guards for R6-3/5/6/7.
  const meetingSrc = fs.readFileSync(new URL("./meeting.mjs", import.meta.url), "utf8");
  assert.match(meetingSrc, /const localVideoTrack = isMe && camOn/);
  assert.match(meetingSrc, /getLocalPreviewStream\(localVideoTrack\)/);
  assert.match(meetingSrc, /new MediaStream\(\[track\]\)/);
  assert.match(meetingSrc, /const activeShare = remoteScreenStream \|\| \(screenOn \? \(screenStream \|\| client\?\.getScreenStream\?\.\(\) \|\| null\) : null\);/);
  assert.match(meetingSrc, /audio\.hidden = true;/);
  assert.match(meetingSrc, /root\.append\?\.\(audio\);/);
  assert.match(meetingSrc, /stage\.append\(body\);\s*clearVideoCache\(usedVideoKeys\);\s*if \(drawerOpen && transcript\.length\) \{\s*appendNewTranscriptIncremental\(\);/);

  const meetingCss = fs.readFileSync(new URL("./meeting.css", import.meta.url), "utf8");
  assert.match(meetingCss, /\.ml-transcript-list\s*\{[^}]*min-height:\s*0;/);
  assert.match(meetingCss, /\.ml-live-strip\s*\{[^}]*flex:\s*none;/);
  assert.match(meetingCss, /\.is-meeting-guest #conversation > :not\(\.ml-stage\)\s*\{\s*display:\s*none;\s*\}/);

  const chatSrc = fs.readFileSync(new URL("./chat.mjs", import.meta.url), "utf8");
  assert.match(chatSrc, /case "HydrateLink":[\s\S]*?meetingUI\?\.syncAiPresence\?\.\(\);/);
  assert.match(chatSrc, /case "HydrateChannel":[\s\S]*?meetingUI\?\.syncAiPresence\?\.\(\);/);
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
