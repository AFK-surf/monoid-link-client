import { pairWords } from "./pair-words.mjs";

function answers(body, word, send) {
  const choices = document.createElement("div");
  choices.className = "pair-answers";
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-labelledby", "pair-check");
  choices.setAttribute("aria-describedby", "pair-warning");
  const no = document.createElement("button");
  const yes = document.createElement("button");
  no.type = yes.type = "button";
  no.textContent = word("ask_no");
  yes.textContent = word("ask_yes");
  no.autofocus = true;
  function answer(command) {
    // A superseded prompt must never answer a later one, even with the
    // same digits. Lock both buttons before calling back into the host.
    if (choices.parentNode !== body || no.disabled) return;
    no.disabled = yes.disabled = true;
    if (!send(command) && choices.parentNode === body) no.disabled = yes.disabled = false;
  }
  no.onclick = () => answer("PairNo");
  yes.onclick = () => answer("PairYes");
  choices.append(no, yes);
  body.append(choices);
  if (body.closest("dialog[open]")) no.focus({ preventScroll: true });
}

// The host owns the dialog, its title and the lifetime of each code.
export function showPair({ body, now, lang, send, qr = drawCode, retry, encoderUrl, stale }) {
  body.replaceChildren();
  const words = pairWords(lang);
  const word = key => words[key];
  const { t, a = [] } = now;
  switch (t) {
    case "Phone": {
      const note = document.createElement("p");
      note.textContent = word("phone_how");
      body.append(note);
      return ""; // The host uses the phone entry label.
    }
    case "Code": {
      const code = document.createElement("div");
      code.className = "pair-code";
      const note = document.createElement("p");
      note.className = "pair-note";
      note.textContent = word("code_note");
      body.append(code, note);
      qr(code, a[0], retry, encoderUrl, stale);
      return word("code_title");
    }
    case "Joining":
      return word("joining");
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
      const warning = document.createElement("p");
      warning.id = "pair-warning";
      warning.textContent = word("ask_warn");
      body.append(warning);
      answers(body, word, send);
      return word(phone ? "ask_title_phone" : "ask_title_computer");
    }
    case "Moving":
      return word(a[0] ? "moving_out" : "moving_in");
    case "Failed":
      if (a[0] === "Stuck") {
        const again = document.createElement("button");
        again.type = "button";
        again.textContent = retry;
        again.onclick = () => {
          if (again.parentNode !== body || again.disabled) return;
          again.disabled = true;
          if (!send("PairShow")) again.disabled = false;
        };
        body.append(again);
      }
      return word("why_" + String(a[0]).replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()) ?? word("why_lost");
    default:
      return "";
  }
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

// Only the device showing the code needs the encoder. Keep the module,
// never a link or the instance memory, for the next code.
let encoder;
let encoderCache = "default";

function forgetEncoder() {
  // Even a broken response can already be in the browser's immutable cache.
  encoder = null;
  encoderCache = "reload";
}

export function loadEncoder(encoderUrl) {
  return encoder ??= fetch(new URL(encoderUrl || "link_web_qr.wasm", import.meta.url), {
    cache: encoderCache,
  }).then(async response => {
    if (!response.ok) throw response;
    return WebAssembly.compile(await response.arrayBuffer());
  }).catch(error => {
    forgetEncoder();
    throw error;
  });
}

async function drawCode(slot, link, retry, encoderUrl, stale) {
  try {
    const module = await loadEncoder(encoderUrl);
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
    if (error?.status === 404) return stale();
    // Compilation may have succeeded but drawing failed. Reopening the
    // dialog should work just like pressing Retry here.
    forgetEncoder();
    const button = document.createElement("button");
    button.textContent = retry;
    button.className = "primary";
    button.onclick = () => {
      if (!button.isConnected) return;
      slot.replaceChildren();
      drawCode(slot, link, retry, encoderUrl, stale);
    };
    slot.replaceChildren(button);
  }
}
