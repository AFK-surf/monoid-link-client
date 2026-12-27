// Pion chooses the deadlines and whether to retry. These bounds match the
// existing page. An in-flight HTTP request has its own independently reset timer.
const deadlines = {
  ws_retry_after: ["ws_retry", 250, 30000, 1000],
  ws_ping_arm_next: ["ws_ping_tick", 100, 120000, 25000],
  ws_pong_wait: ["ws_pong_timeout", 100, 60000, 10000],
  admit_retry_after: ["admit_retry", 500, 30000, 3000],
  send_retry_after: ["send_retry", 500, 30000, 2000],
  gives_retry_after: ["gives_retry", 250, 10000, 1000],
  link_retry_after: ["link_retry", 250, 10000, 1000],
};
const longestPairWait = 600000;
const stops = {
  ws_retry_cancel: "ws_retry",
  ws_ping_stop: "ws_ping_tick",
  ws_pong_cancel: "ws_pong_timeout",
  admit_retry_cancel: "admit_retry",
};
export function timers(post) {
  const active = new Map();

  function cancel(key) {
    clearTimeout(active.get(key));
    active.delete(key);
  }

  function arm(key, message, value, min, max, fallback) {
    cancel(key);
    const delay = Math.max(min, Math.min(max, (Number(value) | 0) || fallback));
    active.set(key, setTimeout(() => {
      active.delete(key);
      post(message);
    }, delay));
  }

  function handle(kind, arg) {
    if (kind === "http_timeout_set") {
      const [id, ms] = arg.split(":");
      const req_id = Number(id) | 0;
      if (req_id > 0) arm(req_id, { t: "http_timeout", req_id }, ms, 100, 120000, 15000);
    } else if (kind === "http_timeout_cancel") {
      cancel(Number(arg) | 0);
    } else if (kind === "pair_after") {
      if (Number(arg) > 0) arm("pair_time", { t: "pair_time" }, arg, 1, longestPairWait, 1);
      else cancel("pair_time");
    } else if (stops[kind] || deadlines[kind]) {
      // `1000@2`: once two devices were put together, each of them is more
      // than one person to the server, and each person has its own deadlines.
      const [ms, who] = arg.split("@");
      const at = Number(who) | 0;
      if (stops[kind]) return cancel(stops[kind] + at);
      const [t, min, max, fallback] = deadlines[kind];
      arm(t + at, { t, at }, ms, min, max, fallback);
    }
  }

  return { handle, stop() { for (const key of active.keys()) cancel(key); } };
}
