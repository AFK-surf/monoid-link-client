import { pairWords } from "./pair-words.mjs";
import { trackClicks } from "./confirmation.mjs";
import { Component, Fragment, createRef, h, render } from "./ui-runtime.mjs";

const nowKeys = new WeakMap();
let nextNowKey = 1;
function keyFor(now) {
  if (!now || typeof now !== "object") return 0;
  let k = nowKeys.get(now);
  if (!k) {
    k = nextNowKey++;
    nowKeys.set(now, k);
  }
  return k;
}

class PairAnswers extends Component {
  constructor(props) {
    super(props);
    this.elRef = createRef();
    this.noRef = createRef();
    this.timer = null;
    this.mounted = false;
    this.state = { locked: !!(props.now.t === "Rung" || props.guard) };
  }
  componentDidMount() {
    this.mounted = true;
    const { now, guard, body } = this.props;
    const incoming = now.t === "Rung";
    if (incoming || guard) {
      // Let the press that opened the sheet (or ended another request) pass.
      this.timer = setTimeout(() => {
        if (this.mounted && this.elRef.current?.isConnected && !now.answered) {
          this.setState({ locked: false });
        }
      }, 500);
    } else if (body.closest("dialog[open]")) {
      this.noRef.current?.focus({ preventScroll: true });
    }
  }
  componentWillUnmount() {
    this.mounted = false;
    clearTimeout(this.timer);
  }
  answer(command, ...a) {
    const { body, now, send } = this.props;
    const el = this.elRef.current;
    // A superseded prompt must never answer a later one, even with the
    // same digits. Lock both buttons before calling back into the host.
    if (!el?.isConnected || el.parentNode !== body || this.state.locked || now.answered) return;
    this.setState({ locked: true });
    now.answered = true;
    if (!send(command, ...a)) {
      now.answered = false;
      this.setState({ locked: false });
    }
  }
  render({ word, now }) {
    const incoming = now.t === "Rung";
    const digits = now.a[0];
    const disabled = this.state.locked;
    return (
      <div
        ref={this.elRef}
        class={incoming ? "pair-answers incoming" : "pair-answers"}
        role="group"
        aria-labelledby="pair-check"
        aria-describedby="pair-warning"
      >
        <button
          ref={this.noRef}
          type="button"
          autofocus={!incoming}
          disabled={disabled}
          onClick={() => this.answer("PairNo")}
        >
          {word(incoming ? "ring_no" : "ask_no")}
        </button>
        <button type="button" disabled={disabled} onClick={() => this.answer("PairYes", digits)}>
          {word("ask_yes")}
        </button>
        {incoming ? (
          <button type="button" disabled={disabled} onClick={() => this.answer("RingsOff")}>
            {word("ring_quiet")}
          </button>
        ) : null}
      </div>
    );
  }
}

class ActionButton extends Component {
  constructor(props) {
    super(props);
    this.state = { disabled: false };
  }
  render({ text, command, cls, body, send }) {
    return (
      <button
        type="button"
        class={cls || null}
        disabled={this.state.disabled}
        onClick={(e) => {
          if (e.currentTarget.parentNode !== body || this.state.disabled) return;
          this.setState({ disabled: true });
          if (!send(command)) this.setState({ disabled: false });
        }}
      >
        {text}
      </button>
    );
  }
}

class PairCode extends Component {
  constructor(props) {
    super(props);
    this.slotRef = createRef();
  }
  componentDidMount() {
    const { now, qr, retry, encoder, stale } = this.props;
    const slot = this.slotRef.current;
    if (!slot || now.code) return;
    now.code = slot;
    qr(slot, now.a[0], retry, encoder, stale);
  }
  render() {
    // No JSX children so Preact never touches the encoder's canvas or retry button on re-paint.
    return <div ref={this.slotRef} class="pair-code" />;
  }
}

function PairView({ body, now, word, send, qr, retry, again, rings, phone, encoder, stale, note }) {
  const { t, a = [] } = now;
  const nk = keyFor(now);
  switch (t) {
    case "SignIn":
      return (
        <Fragment>
          {note ? <p>{note}</p> : null}
          <ActionButton key={`si-${nk}`} text={again} command="SignIn" cls="primary" body={body} send={send} />
        </Fragment>
      );
    case "Code":
      return (
        <Fragment>
          {rings !== undefined ? (
            <Fragment>
              {!rings ? (
                <ActionButton key={`ps-${nk}`} text={again} command="PairShow" cls="primary" body={body} send={send} />
              ) : null}
              <p class="pair-scan">{word(rings ? "ring_scan" : phone ? "scan_phone" : "scan_computer")}</p>
            </Fragment>
          ) : null}
          <PairCode key={`pc-${nk}-${a[0]}`} now={now} qr={qr} retry={retry} encoder={encoder} stale={stale} />
          <p class="pair-note">{word(rings === undefined ? "code_note" : "scan_note")}</p>
          {rings !== undefined ? (
            <ActionButton
              key={`sk-${nk}`}
              text={word("ring_skip")}
              command="PairStop"
              cls="pair-skip"
              body={body}
              send={send}
            />
          ) : null}
        </Fragment>
      );
    case "Rung":
    case "Ask":
    case "Digits": {
      const [digits, isPhone] = a;
      if (typeof digits !== "string" || !/^[0-9]{3} [0-9]{3}$/.test(digits) || typeof isPhone !== "boolean") {
        return null;
      }
      if (t === "Digits") {
        return (
          <p id="pair-check">
            <strong>{digits}</strong>
          </p>
        );
      }
      const incoming = t === "Rung";
      return (
        <Fragment>
          <p id="pair-check">
            <strong>{digits}</strong>
          </p>
          <p id="pair-warning">{word(incoming ? "ring_warn" : "ask_warn")}</p>
          <PairAnswers
            key={`pa-${nk}-${digits}-${t}`}
            body={body}
            word={word}
            send={send}
            now={now}
            guard={rings !== undefined}
          />
        </Fragment>
      );
    }
    case "Failed":
      if (rings !== undefined) {
        return (
          <Fragment>
            <ActionButton key={`fp-${nk}`} text={again} command="PairShow" cls="primary" body={body} send={send} />
            <ActionButton
              key={`fs-${nk}`}
              text={word("ring_skip")}
              command="PairStop"
              cls="pair-skip"
              body={body}
              send={send}
            />
          </Fragment>
        );
      }
      if (a[0] === "Stuck") {
        return <ActionButton key={`fr-${nk}`} text={retry} command="PairShow" body={body} send={send} />;
      }
      return null;
    default:
      return null;
  }
}

function pairTitle({ now, word, rings, phone }) {
  const { t, a = [] } = now;
  switch (t) {
    case "SignIn":
      return word(a[0]) || word("Later");
    case "Code":
      if (rings !== undefined) return word(rings ? "ring_wait" : "ring_none");
      return word(phone ? "scan_phone" : "code_title");
    case "Joining":
      return word("joining");
    case "Rung":
    case "Ask":
    case "Digits": {
      const [digits, isPhone] = a;
      if (typeof digits !== "string" || !/^[0-9]{3} [0-9]{3}$/.test(digits) || typeof isPhone !== "boolean") {
        return word("why_lost");
      }
      if (t === "Digits") return word(isPhone ? "digits_note_phone" : "digits_note_computer");
      if (t === "Rung") return word(isPhone ? "ring_phone" : "ring_computer");
      return word(isPhone ? "ask_title_phone" : "ask_title_computer");
    }
    case "Moving":
      return word(a[0] ? "moving_out" : "moving_in");
    case "Failed":
      return (
        word(
          "why_" +
            String(a[0])
              .replace(/([a-z])([A-Z])/g, "$1_$2")
              .toLowerCase(),
        ) ?? word("why_lost")
      );
    default:
      return "";
  }
}

// The host owns the dialog, its title and the lifetime of each code.
export function showPair({ body, now, lang, send, qr = drawCode, retry, again, rings, phone, encoder, stale, note }) {
  const words = pairWords(lang);
  const word = (key) => words[key];
  const view = (
    <PairView
      body={body}
      now={now}
      word={word}
      send={send}
      qr={qr}
      retry={retry}
      again={again}
      rings={rings}
      phone={phone}
      encoder={encoder}
      stale={stale}
      note={note}
    />
  );
  render(view, body);
  return pairTitle({ now, word, rings, phone });
}

class RingView extends Component {
  constructor(props) {
    super(props);
    this.bodyRef = createRef();
    this.state = { small: props.isSmall() };
  }
  sync = () => {
    const next = this.props.isSmall();
    if (next !== this.state.small) this.setState({ small: next });
  };
  paintBody() {
    if (this.state.small) return;
    const body = this.bodyRef.current;
    if (!body) return;
    const { now, word, send } = this.props;
    render(<PairView body={body} now={now} word={word} send={send} qr={drawCode} />, body);
  }
  componentDidMount() {
    this.paintBody();
  }
  componentDidUpdate() {
    this.paintBody();
  }
  componentWillUnmount() {
    if (this.bodyRef.current) render(null, this.bodyRef.current);
  }
  render({ now, word, review }) {
    if (this.state.small) {
      return (
        <button
          disabled={!!now.answered}
          onClick={(e) => {
            if (e.currentTarget.isConnected) review();
          }}
        >
          {word("ring_review")}
        </button>
      );
    }
    return (
      <Fragment>
        <strong>{pairTitle({ now, word })}</strong>
        <div ref={this.bodyRef} />
      </Fragment>
    );
  }
}

// An unexpected request belongs to the current conversation. Reuse the
// question without opening a modal or changing the editor's focus.
export function showRing({ slot, now, lang, send, review, inList }) {
  const words = pairWords(lang);
  const word = (key) => words[key];
  trackClicks(slot);
  slot.setAttribute("aria-label", word("ring_review"));
  const viewport = window.visualViewport || window;
  const keyboard = navigator.virtualKeyboard;
  const isSmall = () => {
    const height = window.visualViewport?.height ?? innerHeight;
    return (
      inList ||
      keyboard?.boundingRect.height > 0 ||
      height < 676 ||
      height < innerHeight - 1 ||
      parseFloat(getComputedStyle(document.documentElement).fontSize) > 19.2
    );
  };
  const ringRef = createRef();
  const layout = () => ringRef.current?.sync();
  render(<RingView ref={ringRef} now={now} word={word} send={send} review={review} isSmall={isSmall} />, slot);
  viewport.addEventListener("resize", layout);
  keyboard?.addEventListener("geometrychange", layout);
  return () => {
    viewport.removeEventListener("resize", layout);
    keyboard?.removeEventListener("geometrychange", layout);
    render(null, slot);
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
    const { exports } = await WebAssembly.instantiate(module, {
      web: {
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
            if (cells[i]) ctx.fillRect((4 + (i % size)) * unit, (4 + Math.floor(i / size)) * unit, unit, unit);
          }
          drawn = true;
        },
      },
    });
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
