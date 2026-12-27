// One transport per Wasm instance. Browser callbacks can post more work, but
// only the outermost call enters Wasm. No input waits for an animation frame.
export function makeTransport(onOp, allowed, { lang, safari, onError }) {
  const encode = new TextEncoder();
  const decode = new TextDecoder("utf-8", { ignoreBOM: true });
  const requests = new Map();
  const sockets = new Map();
  const pending = [];
  const ops = [];
  let wasm, input, part;
  let busy = false, closed = false, taken = false;
  const live = () => !closed && !taken && allowed();
  const bytes = (ptr, len) => new Uint8Array(wasm.memory.buffer, Number(ptr), Number(len));
  const read = (ptr, len) => decode.decode(bytes(ptr, len));

  function write(ptr, cap, text) {
    const data = encode.encode(text);
    if (!ptr || data.length >= cap) return 0;
    bytes(ptr, data.length).set(data);
    return data.length;
  }

  // The messages are already JSON. Send only their byte counts in the header.
  // The core reads the parts in order, first here and then for each other account.
  function stored(obj) {
    const chunks = [];
    function size(text) {
      const chunk = encode.encode(text);
      if (chunk.length) chunks.push(chunk);
      return chunk.length;
    }
    const person = ({ at, value, parts }) => ({ at, value, parts: parts.map(size) });
    const header = { t: obj.t, ...person(obj), others: obj.others.map(person) };
    return [encode.encode(JSON.stringify(header)), ...chunks];
  }

  function enter(fn, data, ...args) {
    input = typeof data === "string" ? encode.encode(data) : data;
    part = 0;
    try {
      fn(...args, Array.isArray(input) ? input[0].length : input.length);
    } finally {
      input = undefined;
    }
  }

  // Drain operations after returning from Wasm and before the next input.
  // In particular, what a click asks to copy arrives in the task of that click.
  function drain() {
    if (busy || !wasm) return;
    busy = true;
    try {
      let i = 0;
      for (;;) {
        for (const [kind, arg] of ops) onOp(kind, arg);
        ops.length = 0;
        if (i === pending.length) break;
        pending[i++]();
      }
    } catch (err) {
      close();
      onError(err);
    } finally {
      pending.length = 0;
      busy = false;
    }
  }

  function enqueue(run) {
    pending.push(run);
    drain();
  }

  function cancelHttp(id) {
    const controller = requests.get(id);
    if (!controller) return;
    requests.delete(id);
    controller.abort();
  }

  function openHttp(id, mp, mn, up, un, hp, hn, bp, bn) {
    if (!live() || id <= 0 || requests.has(id) || !mn || !un ||
        typeof fetch !== "function" || typeof AbortController !== "function") return 0;
    const method = read(mp, mn);
    const url = read(up, un);
    const controller = new AbortController();
    const init = {
      method, signal: controller.signal, cache: "no-store", credentials: "same-origin",
      redirect: "error", headers: JSON.parse(read(hp, hn)),
    };
    if (bn && method !== "GET" && method !== "HEAD") init.body = bytes(bp, bn).slice();
    requests.set(id, controller);
    // The runtime consumes the whole response. Preserve the original bytes,
    // even when an incoming chunk ends in the middle of a UTF-8 character.
    const finish = (status, data) => enqueue(() => {
      if (requests.get(id) !== controller) return;
      requests.delete(id);
      if (live()) enter(wasm.ml_web_http_done, data, id, status);
    });
    (async () => {
      try {
        const response = await fetch(url, init);
        if (requests.get(id) !== controller) return;
        const data = new Uint8Array(await response.arrayBuffer());
        finish(response.status, data);
      } catch (err) {
        finish(0, String(err?.message || err));
      }
    })();
    return 1;
  }

  function forget(id, ws) {
    sockets.delete(id);
    ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
  }

  function closeSocket(id) {
    const ws = sockets.get(id);
    if (!ws) return;
    forget(id, ws);
    ws.close(1000);
  }

  function openSocket(id, ptr, len) {
    if (!live() || id <= 0 || sockets.has(id)) return 0;
    let ws;
    try {
      ws = new WebSocket(read(ptr, len));
    } catch {
      return 0;
    }
    sockets.set(id, ws);
    let opened = false;
    // Pion can reuse an id. A queued event belongs to this socket only.
    const receive = (run) => enqueue(() => {
      if (sockets.get(id) === ws && live()) run();
    });
    ws.onopen = () => receive(() => {
      if (opened) return;
      opened = true;
      wasm.ml_web_ws_opened(id);
    });
    ws.onmessage = ({ data }) => {
      if (typeof data === "string") receive(() => {
        if (opened) enter(wasm.ml_web_ws_text, data, id);
      });
    };
    ws.onclose = ({ code, reason }) => receive(() => {
      forget(id, ws);
      enter(wasm.ml_web_ws_closed, reason, id, code);
    });
    ws.onerror = () => receive(() => {
      closeSocket(id);
      enter(wasm.ml_web_ws_closed, "WebSocket connection failed", id, 0);
    });
    return 1;
  }

  function sendSocket(id, ptr, len) {
    const ws = sockets.get(id);
    if (!live() || !ws || ws.readyState !== WebSocket.OPEN) return 0;
    try {
      ws.send(read(ptr, len));
      return 1;
    } catch {
      return 0;
    }
  }

  function stopNetwork() {
    for (const id of requests.keys()) cancelHttp(id);
    for (const id of sockets.keys()) closeSocket(id);
  }

  function close() {
    closed = true;
    ops.length = 0;
    stopNetwork();
  }

  const web = {
    ml_web_wall_ms: () => Date.now(),
    ml_web_lang: (ptr, cap) => write(ptr, cap, lang),
    ml_web_opened_in_safari: () => safari ? 1 : 0,
    ml_web_origin: (ptr, cap) => write(ptr, cap, location.origin),
    ml_web_offline: () => navigator.onLine === false ? 1 : 0,
    ml_web_rand_fill(ptr, len) {
      if (!ptr || len <= 0 || !globalThis.crypto?.getRandomValues) return 0;
      const dst = bytes(ptr, len);
      for (let i = 0; i < len; i += 65536) crypto.getRandomValues(dst.subarray(i, i + 65536));
      return 1;
    },
    ml_web_read(ptr, len) {
      const data = Array.isArray(input) ? input[part++] : input;
      if (data.length !== len) throw Error("Input length mismatch");
      bytes(ptr, len).set(data);
    },
    ml_web_op(kp, kn, ap, an) {
      if (!closed) ops.push([read(kp, kn), read(ap, an)]);
    },
    ml_web_http_open: openHttp,
    ml_web_http_cancel: cancelHttp,
    ml_web_ws_open: openSocket,
    ml_web_ws_send: sendSocket,
    ml_web_ws_close: closeSocket,
  };

  return {
    web,
    bind(exports) {
      wasm = exports;
      // Install callbacks before flushing any inputs received during startup.
      wasm.ml_web_start();
      drain();
    },
    post(obj) {
      if (closed || taken) return;
      const data = obj.t === "store_get_ok" ? stored(obj) : JSON.stringify(obj);
      const takeover = obj.t === "tab_taken_over";
      if (takeover) {
        taken = true;
        stopNetwork();
      }
      enqueue(() => {
        // This is also how boot reports ownership loss and store failures.
        if (takeover || (!closed && !taken)) enter(wasm.ml_web_receive, data);
      });
    },
    command(obj) {
      if (!live()) return;
      const data = JSON.stringify(obj);
      enqueue(() => {
        if (live()) enter(wasm.ml_web_command, data);
      });
    },
    close,
  };
}
