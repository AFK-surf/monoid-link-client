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
