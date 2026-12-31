// node --test packages/link_web_app/site/meeting.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_TRANSCRIPT_AUDIO_BYTES,
  buildMeetingLifecycleBody,
  buildMeetingTranscriptBody,
  createMeetingClient,
  createVadController,
  formatDuration,
  parseCallHash,
  parseMeetingEventBody,
  pickAudioMimeType,
  pickBestPop,
  toSignalingWsUrl,
} from "./meeting.mjs";

test("parseCallHash validates #call= and #call-room= and rejects unsafe tokens", () => {
  assert.deepEqual(parseCallHash("#call=tok_abc-123"), { kind: "token", value: "tok_abc-123" });
  assert.deepEqual(parseCallHash("#call-room=ch-01"), { kind: "room", value: "ch-01" });
  assert.equal(parseCallHash("#call="), null);
  assert.equal(parseCallHash("#call=bad token"), null);
  assert.equal(parseCallHash("#call=tok?query=1"), null);
  assert.equal(parseCallHash("#call-room=../etc"), null);
  assert.equal(parseCallHash("#mlk2_invite"), null);
  assert.equal(parseCallHash(""), null);
});

test("meeting transcript & lifecycle bodies enforce empty text, no middot, and no computer confusion", () => {
  const tr = buildMeetingTranscriptBody({
    callId: "call-1",
    seq: 3,
    startMs: 1000,
    endMs: 3200,
    speaker: "林溪",
    words: "我们按这个方案推进。",
  });
  const parsed = JSON.parse(tr);
  assert.equal(parsed.text, "");
  assert.equal(parsed.meeting.kind, "transcript");
  assert.deepEqual(parseMeetingEventBody(tr), {
    kind: "transcript",
    call_id: "call-1",
    seq: 3,
    start_ms: 1000,
    end_ms: 3200,
    speaker: "林溪",
    words: "我们按这个方案推进。",
  });

  // Reject non-empty transcript text
  const bad = JSON.stringify({ ...parsed, text: "spam" });
  assert.equal(parseMeetingEventBody(bad), null);

  // Reject computer confusion
  const comp = JSON.stringify({ ...parsed, computer: "sealed" });
  assert.equal(parseMeetingEventBody(comp), null);

  // Reject middot in lifecycle
  assert.throws(() => buildMeetingLifecycleBody({
    kind: "ended",
    callId: "call-1",
    durationSec: 1440,
    text: "已结束 · 24 分钟",
  }));

  const ended = buildMeetingLifecycleBody({ kind: "ended", callId: "call-1", aiTranscribing: true, durationSec: 1440 });
  assert.equal(JSON.parse(ended).text, "通话已结束，历时 24 分钟");
  assert.equal(formatDuration(494), "08:14");
});

test("pickBestPop probes /healthz concurrently with credentials omitted and selects lowest RTT", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, credentials: init.credentials });
    if (url.includes("down.")) return { ok: false, status: 503 };
    const delay = url.includes("fast.") ? 5 : 40;
    await new Promise(r => setTimeout(r, delay));
    return { ok: true, status: 200 };
  };
  const chosen = await pickBestPop([
    { public_signaling_url: "https://slow.pop.monoid.stream" },
    { public_signaling_url: "https://down.pop.monoid.stream" },
    { public_signaling_url: "https://fast.pop.monoid.stream" },
  ], fetchImpl, 500);
  assert.equal(chosen.pop.public_signaling_url, "https://fast.pop.monoid.stream");
  assert.equal(calls.length, 3);
  for (const c of calls) {
    assert.equal(c.credentials, "omit");
    assert(c.url.endsWith("/healthz"));
  }
  assert.equal(
    toSignalingWsUrl({ public_signaling_url: "https://fast.pop.monoid.stream" }, "t_1"),
    "wss://fast.pop.monoid.stream/ws/meeting?ticket=t_1",
  );
});

test("pickAudioMimeType prefers Chrome webm/opus and falls back to Safari mp4", () => {
  assert.equal(pickAudioMimeType({ isTypeSupported: t => t === "audio/webm;codecs=opus" }), "audio/webm;codecs=opus");
  assert.equal(pickAudioMimeType({ isTypeSupported: t => t === "audio/mp4" }), "audio/mp4");
  assert.equal(pickAudioMimeType({ isTypeSupported: () => false }), "");
});

test("VAD controller uploads nothing during silence, splits on ~800ms pause and ~11s max speech, and drops muted chunks", () => {
  let clock = 1000;
  const uploaded = [];
  const recorders = [];
  const vad = createVadController({
    analyser: null,
    now: () => clock,
    createRecorder: () => {
      const rec = {
        state: "recording",
        mimeType: "audio/webm;codecs=opus",
        ondataavailable: null,
        onstop: null,
        start() { this.state = "recording"; },
        stop() {
          this.state = "inactive";
          this.ondataavailable?.({ data: { size: 1200 } });
          this.onstop?.();
        },
      };
      recorders.push(rec);
      return rec;
    },
    onChunkReady: chunk => uploaded.push(chunk),
  });
  vad.setEnabled(true);

  // Silence produces zero recordings and zero uploads
  for (let i = 0; i < 10; i++) {
    clock += 100;
    vad.sample(0.002);
  }
  assert.equal(recorders.length, 0);
  assert.equal(uploaded.length, 0);

  // Speech followed by 800ms pause cuts 1 chunk
  vad.sample(0.05);
  clock += 500;
  vad.sample(0.04);
  clock += 700;
  vad.sample(0.001);
  assert.equal(uploaded.length, 0);
  clock += 150;
  vad.sample(0.001);
  assert.equal(uploaded.length, 1);

  // Continuous speech exceeding 11s splits automatically
  clock += 200;
  vad.sample(0.06);
  clock += 11100;
  vad.sample(0.06);
  assert.equal(uploaded.length, 2);

  // Muting mid-sentence discards the in-flight buffer
  vad.setMuted(true);
  assert.equal(uploaded.length, 2);

  // Oversize chunk (> 512 KiB) is dropped
  const bigVad = createVadController({
    analyser: null,
    now: () => clock,
    createRecorder: () => ({
      state: "recording",
      mimeType: "audio/mp4",
      start() {},
      stop() {
        this.ondataavailable?.({ data: { size: MAX_TRANSCRIPT_AUDIO_BYTES + 1 } });
        this.onstop?.();
      },
    }),
    onChunkReady: chunk => uploaded.push(chunk),
  });
  bigVad.setEnabled(true);
  bigVad.sample(0.08);
  clock += 1000;
  bigVad.sample(0.0);
  assert.equal(uploaded.length, 2);
});

test("createMeetingClient handles signaling, make-before-break move, and ticket expiry", async () => {
  const events = [];
  const sockets = [];
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
      events.push(`open_start:${new URL(url).host}`);
    }
    open() {
      this.readyState = 1;
      events.push(`opened:${new URL(this.url).host}`);
      this.onopen?.();
    }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() {
      this.readyState = 3;
      events.push(`closed:${new URL(this.url).host}`);
      this.onclose?.();
    }
  }
  let pcAnswer = null;
  class FakePC {
    constructor(cfg) { this.cfg = cfg; }
    async setRemoteDescription() {}
    async createAnswer() { return { type: "answer", sdp: "v=0" }; }
    async setLocalDescription(a) { pcAnswer = a; }
    async addIceCandidate() {}
    addTrack() {}
    close() {}
  }

  let now = 1_000_000;
  const states = [];
  const errors = [];
  const client = createMeetingClient({
    fetchImpl: async () => ({ ok: true }),
    WebSocketImpl: FakeWS,
    RTCPeerConnectionImpl: FakePC,
    nowMs: () => now,
    onState: s => states.push(s),
    onError: e => errors.push(e),
    refreshTicket: null,
  });

  await client.connect({
    call_id: "call-1",
    ticket: "t1",
    exp_utc_s: 2000,
    candidate_pops: [{ public_signaling_url: "https://a.pop.monoid.stream" }],
  });
  sockets[0].open();
  assert.equal(sockets[0].sent[0].type, "hello");
  assert.deepEqual(sockets[0].sent[0].client_caps, { red: true, h264: true, max_video_slots: 16 });

  await client.handleSignal({ type: "sdp_offer", sdp: { type: "offer", sdp: "v=0" } });
  assert.equal(pcAnswer.type, "answer");
  assert.equal(sockets[0].sent[1].type, "sdp_answer");

  // Make-before-break move: new socket must open BEFORE old socket closes.
  await client.handleSignal({
    type: "move",
    target_pop: { public_signaling_url: "https://b.pop.monoid.stream" },
    ticket: "t2",
  });
  assert.equal(sockets[0].readyState, 1, "old socket must stay open while new socket connects");
  sockets[1].open();
  assert.equal(sockets[0].readyState, 3, "old socket closes only after new socket opens");
  assert(events.indexOf("opened:b.pop.monoid.stream") < events.indexOf("closed:a.pop.monoid.stream"));

  // Ticket expiry (>120s gap) in guest mode notifies ticket_expired error.
  now += 130_000;
  sockets[1].close();
  assert.equal(errors[0], "ticket_expired");
});
