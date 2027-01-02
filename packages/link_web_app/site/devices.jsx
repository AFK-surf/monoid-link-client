// Invar icons (MIT, © 2026 AFK-surf contributors).
import { Component, Fragment, createRef, effect, h, render, signal } from "./ui-runtime.mjs";

const paths = {
  phone:
    "M8.25 2.42H15.75A2.831 2.831 0 0 1 18.58 5.25V18.75A2.831 2.831 0 0 1 15.75 21.58H8.25A2.831 2.831 0 0 1 5.42 18.75V5.25A2.831 2.831 0 0 1 8.25 2.42ZM10.5 16.5H13.5",
  computer:
    "M5.25 3.17H18.75A2.831 2.831 0 0 1 21.58 6V12.75A2.831 2.831 0 0 1 18.75 15.58H5.25A2.831 2.831 0 0 1 2.42 12.75V6A2.831 2.831 0 0 1 5.25 3.17ZM12 15.75V21.58M7.88 21.58H16.13",
  other:
    "M11.63 15.58H6A2.081 2.081 0 0 1 3.92 13.5V5.25A2.081 2.081 0 0 1 6 3.17H18.75A2.081 2.081 0 0 1 20.83 5.25V7.14M2.42 20.81H10.13M15.68 11.23A1.722 1.722 0 0 1 16.92 10.67H19.83A1.633 1.633 0 0 1 21.07 11.23A1.949 1.949 0 0 1 21.58 12.57V18.93A2.027 2.027 0 0 1 21.07 20.27A1.722 1.722 0 0 1 19.83 20.83H16.92A1.633 1.633 0 0 1 15.68 20.27A1.949 1.949 0 0 1 15.17 18.93V12.57A2.027 2.027 0 0 1 15.68 11.23Z",
  back: "M15.1 18.58L8.9 12L15.1 5.42",
};

function Icon({ kind, label }) {
  return (
    <svg viewBox="0 0 24 24" role={label ? "img" : null} aria-label={label || null} aria-hidden={label ? null : "true"}>
      <path d={paths[kind]} />
    </svg>
  );
}

const copy = {
  here: ["这台", "這台", "This device", "この端末", "이 기기"],
  phone: ["手机", "手機", "Phone", "スマートフォン", "휴대폰"],
  computer: ["电脑", "電腦", "Computer", "パソコン", "컴퓨터"],
  other: ["设备", "裝置", "Device", "端末", "기기"],
  unnamed: ["另一台设备", "另一台裝置", "Another device", "別の端末", "다른 기기"],
  added: ["{}加入", "{}加入", "Added {}", "{}に追加", "{}에 추가"],
  removing: ["正在移出…", "正在移出…", "Removing…", "取り外しています…", "내보내는 중…"],
  failed: ["还没移出", "還沒移出", "Not removed yet", "まだ外せていません", "아직 내보내지 못했어요"],
  ask: ["移出那{}？", "移出那{}？", "Remove that {}?", "その{}を外しますか？", "해당 {} 내보낼까요?"],
  detail: [
    "移出后，那{}马上就不能再收发消息了。已经看过的消息收不回。那{}上还没人用过的邀请链接会换新，发过的要重发。",
    "移出後，那{}馬上就不能再收發訊息了。已經看過的訊息收不回。那{}上還沒人用過的邀請連結會換新，發過的要重發。",
    "That {} will stop sending and receiving messages immediately. You can’t take back messages already seen there. Unused invitation links on that {} will change. Resend any you’ve shared.",
    "その{}ではすぐにメッセージを送受信できなくなります。すでに読まれたメッセージは取り消せません。その{}にある未使用の招待リンクは新しくなるため、すでに送ったものは送り直してください。",
    "해당 {}에서는 즉시 메시지를 주고받을 수 없게 됩니다. 이미 본 메시지는 되돌릴 수 없어요. 해당 {}에 있는 미사용 초대 링크가 바뀌니 이미 보낸 링크는 다시 보내 주세요.",
  ],
};

function duplicates(items, label) {
  const groups = new Map();
  for (const item of items) {
    const key = label(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

// Use the shortest local date and time that tells these devices apart.
// Compare the text on screen, including a repeated hour at the end of DST.
function describe(rows, lang, word) {
  const year = new Date().getFullYear();
  const day = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric" });
  const full = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric", year: "numeric" });
  const time = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  const chinese = lang.startsWith("zh");
  const items = rows.map((row) => {
    const kind = row.kind === "Phone" ? "phone" : row.kind === "Computer" ? "computer" : "other";
    const name = row.name.trim() || word(kind === "other" ? "unnamed" : kind);
    const date = new Date(/^\d+$/.test(row.added_at_ms) ? Number(row.added_at_ms) : 0);
    if (!(date.getTime() > 0)) return { row, kind, name, stamp: "" };
    const thisYear = date.getFullYear() === year;
    const stamp = chinese
      ? (thisYear ? "" : date.getFullYear() + " 年 ") + (date.getMonth() + 1) + " 月 " + date.getDate() + " 日"
      : (thisYear ? day : full).format(date);
    return { row, kind, name, date, day: stamp, stamp };
  });
  for (const group of duplicates(items, (item) => item.name)) {
    for (const item of group) item.sameName = true;
    let ties = duplicates(group, (item) => item.stamp);
    for (const options of [time, { ...time, second: "2-digit" }]) {
      if (!ties.length) break;
      const clock = new Intl.DateTimeFormat(lang, options);
      for (const item of ties.flat()) {
        if (item.date) item.stamp = item.day + " " + clock.format(item.date) + (chinese ? " " : "");
      }
      ties = duplicates(group, (item) => item.stamp);
    }
    // Same second or no time. Keep these numbers consistent even when a
    // different device comes first in the list. Never show an internal ID.
    for (const tied of ties) {
      tied.sort((a, b) => (a.date && a.date - b.date) || (a.row.id < b.row.id ? -1 : 1));
      tied.forEach((item, i) => {
        item.name += " (" + (i + 1) + ")";
      });
    }
  }
  for (const item of items) item.added = item.stamp ? word("added").replace("{}", item.stamp) : "";
  return items;
}

class DevicesView extends Component {
  constructor(props) {
    super(props);
    this.prevRef = createRef();
    this.cancelRef = createRef();
    this.actionRefs = new Map();
    this.lastSeq = -1;
  }
  componentDidMount() {
    this.applyEffects();
  }
  componentDidUpdate() {
    this.applyEffects();
  }
  componentWillUnmount() {
    this.props.onUnmount?.();
  }
  applyEffects() {
    const { st, dialog, title, words, clicks, quietFocus, getScroll, setItemsRefs } = this.props;
    setItemsRefs(this.actionRefs);
    if (st.revoked || st.seq === this.lastSeq) return;
    this.lastSeq = st.seq;
    if (st.asking) {
      dialog.className = "unlink";
      title.textContent = st.askTitle;
      dialog.scrollTop = 0;
      clicks.shown();
      const cancel = this.cancelRef.current;
      if (cancel) {
        if (quietFocus) quietFocus(cancel);
        else {
          dialog.classList.add("quiet-focus");
          cancel.focus({ preventScroll: true });
          const wake = () => dialog.classList.remove("quiet-focus");
          cancel.addEventListener("keydown", wake, { once: true });
          cancel.addEventListener("blur", wake, { once: true });
        }
      }
    } else {
      dialog.className = "devices";
      title.textContent = words.devices;
      dialog.scrollTop = getScroll();
      const active = (st.focusId && this.actionRefs.get(st.focusId)) || this.prevRef.current;
      active?.focus({ preventScroll: true });
    }
  }
  render({ st, words, word, body, back, clicks, onSend, onConfirm, onCancel }) {
    const { items, asking, revoked } = st;
    if (asking) {
      const item = asking.item;
      return (
        <Fragment>
          <p id="device-name" class="identity">
            {[item.name, item.added].filter(Boolean).join("　")}
          </p>
          <p id="device-effect">{asking.detail}</p>
          <div class="choices">
            <button
              ref={this.cancelRef}
              aria-describedby="device-name device-effect"
              disabled={revoked}
              onClick={(e) => {
                if (body.contains(e.currentTarget)) onCancel(item.row.id);
              }}
            >
              {words.cancel}
            </button>
            <button
              class="danger"
              aria-describedby="device-name device-effect"
              disabled={revoked}
              onClick={(e) => {
                if (!body.contains(e.currentTarget)) return;
                if (clicks.repeated(e)) return this.cancelRef.current?.focus();
                onSend(null, e.currentTarget);
              }}
            >
              {words.remove}
            </button>
          </div>
        </Fragment>
      );
    }
    this.actionRefs.clear();
    return (
      <Fragment>
        <button
          ref={this.prevRef}
          class="tool device-back"
          aria-label={words.back}
          disabled={revoked}
          onClick={(e) => {
            if (body.contains(e.currentTarget)) back();
          }}
        >
          <Icon kind="back" />
        </button>
        <ul class="device-rows">
          {items.map((item) => {
            const { row, kind, name, added } = item;
            const going = row.state === "Going";
            const failed = row.state === "Stays";
            const labelText = failed ? words.tryAgain : words.remove;
            return (
              <li key={row.id}>
                <Icon kind={kind} label={word(kind)} />
                <div>
                  <bdi>{name}</bdi>
                  {(going || failed) && item.sameName && added ? <small>{added}</small> : null}
                  <small role={going || failed ? "status" : null}>
                    {going ? word("removing") : failed ? word("failed") : added}
                  </small>
                </div>
                {row.this ? (
                  <span class="here">{word("here")}</span>
                ) : !going ? (
                  <button
                    ref={(el) => {
                      if (el) this.actionRefs.set(row.id, el);
                    }}
                    class={failed ? "retry" : null}
                    disabled={revoked}
                    aria-label={[labelText, name, added].filter(Boolean).join(", ")}
                    onClick={(e) => {
                      if (!body.contains(e.currentTarget)) return;
                      if (failed) onSend(item, e.currentTarget);
                      else onConfirm(item);
                    }}
                  >
                    {labelText}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Fragment>
    );
  }
}

// The host owns the native dialog and the roster. A refresh invalidates old
// buttons. A confirmation stays open only for the same, still removable row.
export function showDevices({ body, lang, words, rows, back, remove, clicks, quietFocus }) {
  const dialog = body.closest("dialog");
  const title = dialog.querySelector("#dialog-title");
  const index = ["zh", "zh-TW", "en", "ja", "ko"].indexOf(lang);
  const word = (key) => copy[key][index < 0 ? 2 : index];
  let items = [];
  let asking = null;
  let scroll = 0;
  let seq = 0;
  let actionRefs = new Map();
  const stateSig = signal({ items: [], asking: null, focusId: null, revoked: false, seq: 0, askTitle: "" });
  const target = (id) => items.find((d) => d.row.id === id && !d.row.this && d.row.state !== "Going");

  function send(item, button) {
    const chosen = item || asking;
    if (!chosen || !body.contains(button) || button.disabled || target(chosen.row.id) !== chosen) return;
    button.disabled = true;
    if (!remove(chosen.row.id)) button.disabled = false;
  }

  function confirm(item) {
    asking = item;
    scroll = dialog.scrollTop;
    const isPhone = item.kind === "phone";
    const unit = lang === "zh" || lang === "zh-TW" ? (isPhone ? "部" : "台") : "";
    const kind = unit + word(item.kind).toLowerCase();
    const askTitle = word("ask").replace("{}", lang === "ko" ? kind + (isPhone ? "을" : "를") : kind);
    const detail = word("detail").replaceAll("{}", kind);
    stateSig.value = { items, asking: { item, kind, detail }, askTitle, focusId: null, revoked: false, seq: ++seq };
  }

  function list(focusId) {
    asking = null;
    stateSig.value = { items, asking: null, askTitle: "", focusId, revoked: false, seq: ++seq };
  }

  function update(next) {
    // When this device was removed, an empty roster precedes RemovedHere.
    // Revoke the actions now and keep the last view until the notice arrives.
    if (!next.length) {
      items = [];
      stateSig.value = { ...stateSig.value, revoked: true };
      return;
    }
    const activeItem = asking || items.find((d) => actionRefs.get(d.row.id) === document.activeElement);
    if (!asking && items.length) scroll = dialog.scrollTop;
    items = describe(next, lang, word);
    if (asking) {
      const current = target(asking.row.id);
      if (
        current &&
        current.row.state === "In" &&
        current.name === asking.name &&
        current.kind === asking.kind &&
        current.added === asking.added &&
        current.row.added_at_ms === asking.row.added_at_ms
      ) {
        asking = current;
        return;
      }
    }
    list(activeItem?.row.id);
  }

  let stop = () => {};
  let ready = false;
  stop = effect(() => {
    const st = stateSig.value;
    if (!ready) return;
    render(
      <DevicesView
        st={st}
        dialog={dialog}
        title={title}
        words={words}
        word={word}
        body={body}
        back={back}
        clicks={clicks}
        quietFocus={quietFocus}
        getScroll={() => scroll}
        setItemsRefs={(refs) => {
          actionRefs = refs;
        }}
        onSend={send}
        onConfirm={confirm}
        onCancel={(id) => list(id)}
        onUnmount={() => stop()}
      />,
      body,
    );
  });
  ready = true;
  update(rows);
  return { update, back: () => (asking && items.length ? list(asking.row.id) : back()) };
}
