import { pairWords } from "./pair-words.mjs";
import { trackClicks } from "./confirmation.mjs";

function answers(body, word, send, now, guard) {
  const incoming = now.t === "Rung";
  const digits = now.a[0];
  const choices = document.createElement("div");
  choices.className = "pair-answers";
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-labelledby", "pair-check");
  choices.setAttribute("aria-describedby", "pair-warning");
  const no = document.createElement("button");
  const yes = document.createElement("button");
  no.type = yes.type = "button";
  no.textContent = word(incoming ? "ring_no" : "ask_no");
  yes.textContent = word("ask_yes");
  no.autofocus = !incoming;
  function lock(disabled) {
    for (const button of choices.children) button.disabled = disabled;
  }
  function answer(command, ...a) {
    // A superseded prompt must never answer a later one, even with the
    // same digits. Lock both buttons before calling back into the host.
    if (!choices.isConnected || choices.parentNode !== body || no.disabled || now.answered) return;
    lock(true);
    now.answered = true;
    if (!send(command, ...a)) {
      now.answered = false;
      lock(false);
    }
  }
  no.onclick = () => answer("PairNo");
  yes.onclick = () => answer("PairYes", digits);
  choices.append(no, yes);
  if (incoming) {
    const quiet = document.createElement("button");
    quiet.type = "button";
    quiet.textContent = word("ring_quiet");
    quiet.onclick = () => answer("RingsOff");
    choices.append(quiet);
    choices.classList.add("incoming");
  }
  body.append(choices);
  if (incoming || guard) {
    // Let the press that opened the sheet (or ended another request) pass.
    lock(true);
    setTimeout(() => { if (choices.isConnected && !now.answered) lock(false); }, 500);
  } else if (body.closest("dialog[open]")) no.focus({ preventScroll: true });
}

// The host owns the dialog, its title and the lifetime of each code.
export function showPair({ body, now, lang, send, qr = drawCode, retry, again, rings, phone, encoder, stale }) {
  body.replaceChildren();
  const words = pairWords(lang);
  const word = key => words[key];
  const { t, a = [] } = now;
  function action(text, command, style = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.className = style;
    button.textContent = text;
    button.onclick = () => {
      if (button.parentNode !== body || button.disabled) return;
      button.disabled = true;
      if (!send(command)) button.disabled = false;
    };
    body.append(button);
  }
  switch (t) {
    case "SignIn":
      action(again, "SignIn", "primary");
      return word(a[0]) || word("Later");
    case "Code": {
      if (rings !== undefined) {
        if (!rings) action(again, "PairShow", "primary");
        const scan = document.createElement("p");
        scan.className = "pair-scan";
        scan.textContent = word(rings ? "ring_scan" : phone ? "scan_phone" : "scan_computer");
        body.append(scan);
      }
      // Only a new Code replaces the encoder's slot. A ring status can
      // change while the same code is being drawn or scanned.
      const code = now.code || document.createElement("div");
      code.className = "pair-code";
      const note = document.createElement("p");
      note.className = "pair-note";
      note.textContent = word(rings === undefined ? "code_note" : "scan_note");
      body.append(code, note);
      if (!now.code) {
        now.code = code;
        qr(code, a[0], retry, encoder, stale);
      }
      if (rings !== undefined) {
        action(word("ring_skip"), "PairStop", "pair-skip");
        return word(rings ? "ring_wait" : "ring_none");
      }
      return word(phone ? "scan_phone" : "code_title");
    }
    case "Joining":
      return word("joining");
    case "Rung":
    case "Ask":
    case "Digits": {
      const [digits, phone] = a;
      if (typeof digits !== "string" || !/^[0-9]{3} [0-9]{3}$/.test(digits) || typeof phone !== "boolean") {
        return word("why_lost");
      }
      const check = document.createElement("p");
      check.id = "pair-check";
      const number = document.createElement("strong");
      number.textContent = digits;
      check.append(number);
      body.append(check);
      if (t === "Digits") {
        return word(phone ? "digits_note_phone" : "digits_note_computer");
      }
      const incoming = t === "Rung";
      const warning = document.createElement("p");
      warning.id = "pair-warning";
      warning.textContent = word(incoming ? "ring_warn" : "ask_warn");
      body.append(warning);
      answers(body, word, send, now, rings !== undefined);
      if (incoming) return word(phone ? "ring_phone" : "ring_computer");
      return word(phone ? "ask_title_phone" : "ask_title_computer");
    }
    case "Moving":
      return word(a[0] ? "moving_out" : "moving_in");
    case "Failed":
      if (rings !== undefined) {
        action(again, "PairShow", "primary");
        action(word("ring_skip"), "PairStop", "pair-skip");
      } else if (a[0] === "Stuck") action(retry, "PairShow");
      return word("why_" + String(a[0]).replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()) ?? word("why_lost");
    default:
      return "";
  }
}

// An unexpected request belongs to the current conversation. Reuse the
// question without opening a modal or changing the editor's focus.
export function showRing({ slot, now, lang, send, review, inList }) {
  const { ring_review } = pairWords(lang);
  const title = document.createElement("strong");
  const body = document.createElement("div");
  const open = document.createElement("button");
  open.textContent = ring_review;
  open.onclick = () => { if (open.isConnected) review(); };
  trackClicks(slot);
  slot.setAttribute("aria-label", ring_review);
  let compact;
  const viewport = window.visualViewport || window;
  const keyboard = navigator.virtualKeyboard;
  function layout() {
    const height = window.visualViewport?.height ?? innerHeight;
    const small = inList || keyboard?.boundingRect.height > 0 || height < 676 || height < innerHeight - 1 ||
      parseFloat(getComputedStyle(document.documentElement).fontSize) > 19.2;
    if (small === compact) return;
    compact = small;
    if (small) {
      open.disabled = !!now.answered;
      slot.replaceChildren(open);
    }
    else {
      slot.replaceChildren(title, body);
      title.textContent = showPair({ body, now, lang, send });
    }
  }
  layout();
  viewport.addEventListener("resize", layout);
  keyboard?.addEventListener("geometrychange", layout);
  return () => {
    viewport.removeEventListener("resize", layout);
    keyboard?.removeEventListener("geometrychange", layout);
    slot.remove();
  };
}

// An embedded browser has its own storage. Leave the address intact for
// the system browser and never start a chat in this document.
export function openElsewhere(lang, wechat) {
  const words = pairWords(lang);
  document.documentElement.lang = lang;
  document.getElementById("app").hidden = true;
  document.getElementById("boot-et").textContent = wechat ? words.inWechat : words.inApp;
  document.getElementById("boot").className = "";
  document.getElementById("boot-r").hidden = true;
  document.getElementById("boot").hidden = false;
}

async function drawCode(slot, link, retry, encoder, stale) {
  try {
    const module = await encoder.load();
    if (!slot.isConnected) return;
    const input = new TextEncoder().encode(link);
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    let drawn = false;
    const { exports } = await WebAssembly.instantiate(module, { web: {
      ml_qr_read(out, length) {
        new Uint8Array(exports.memory.buffer, Number(out), Number(length)).set(input);
      },
      ml_qr_draw(pointer, size) {
        const cells = new Uint8Array(exports.memory.buffer, Number(pointer), size * size);
        // Keep four white modules on each edge. Every edge lands on a pixel.
        const unit = Math.floor(225 / (size + 8));
        if (unit < 1) return;
        canvas.width = canvas.height = (size + 8) * unit;
        const ctx = canvas.getContext("2d", { alpha: false });
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "black";
        for (let i = 0; i < cells.length; i++) {
          if (cells[i]) ctx.fillRect((4 + i % size) * unit, (4 + Math.floor(i / size)) * unit, unit, unit);
        }
        drawn = true;
      },
    } });
    if (!slot.isConnected) return;
    exports.ml_qr_encode(input.length);
    if (!drawn) throw Error();
    slot.replaceChildren(canvas);
  } catch (error) {
    if (!slot.isConnected) return;
    // Login can still finish from the other device without this code.
    if (error?.status === 404 && stale) return stale();
    // Compilation may have succeeded but drawing failed. Reopening the
    // dialog should work just like pressing Retry here.
    encoder.forget();
    const button = document.createElement("button");
    button.textContent = retry;
    button.className = "primary";
    button.onclick = () => {
      if (!button.isConnected) return;
      slot.replaceChildren();
      drawCode(slot, link, retry, encoder, stale);
    };
    slot.replaceChildren(button);
  }
}
