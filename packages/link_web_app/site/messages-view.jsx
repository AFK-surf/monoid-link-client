// Invar arrow (MIT, © 2026 AFK-surf contributors).
import { Component, createRef, render } from "preact";
import { avatarFor } from "./avatar.mjs";
import { alignment, bare, bareAddress, cells, rich, tableRule, webLink } from "./markdown.mjs";
import { meetingEventText } from "./rooms.mjs";

const ROBOT_D = "M12 7V3m-1 0h2M7 7h10q4 0 4 4v6q0 4-4 4H7q-4 0-4-4v-6q0-4 4-4ZM9 13v2m6-2v2M1 13v2m22-2v2";
const JUMP_D = "M12 4.3v15.4m-5.9-6 5.9 6 5.9-6";

export function Glyph({ d }) {
  return (
    <svg viewBox="0 0 24 24" class="glyph" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export function RobotGlyph() {
  return <Glyph d={ROBOT_D} />;
}

export function JumpButton({ label, onJump }) {
  return (
    <button type="button" class="msg-icon" aria-label={label} title={label} hidden onClick={onJump}>
      <svg viewBox="0 0 24 24" class="glyph" aria-hidden="true">
        <path d={JUMP_D} />
      </svg>
    </button>
  );
}

class CopyButton extends Component {
  constructor(props) {
    super(props);
    this.state = { label: props.words.copy };
  }
  componentDidUpdate(prevProps) {
    if (prevProps.text !== this.props.text && this.state.label !== this.props.words.copy) {
      this.setState({ label: this.props.words.copy });
    }
  }
  render({ text, words, copy }, { label }) {
    return (
      <button
        type="button"
        onClick={async () => {
          let ok = false;
          try {
            ok = await copy(text);
          } catch {
            // The browser refused the copy.
          }
          if (ok === null) return;
          this.setState({ label: ok ? words.copied : words.copyFailed });
        }}
        onBlur={() => this.setState({ label: words.copy })}
      >
        {label}
      </button>
    );
  }
}

function renderInline(text, isMarkdown = false) {
  const out = [];
  let at = 0;
  for (const match of text.matchAll(isMarkdown ? rich : bare)) {
    const [token, code, bold, italic, label, target] = match;
    if (match.index > at) out.push(text.slice(at, match.index));
    at = match.index + token.length;
    if (code) out.push(<code>{code}</code>);
    else if (bold) out.push(<strong>{bold}</strong>);
    else if (italic) out.push(<em>{italic}</em>);
    else {
      const raw = target ?? bareAddress(token);
      const href = webLink(raw);
      if (!href || token.startsWith("!")) out.push(token);
      else {
        out.push(
          <a href={href} target="_blank" rel="noopener noreferrer">
            {label ?? raw}
          </a>,
        );
        if (!target) at -= token.length - raw.length;
      }
    }
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

function MarkdownBody({ body, words, copy }) {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let group = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const rule = tableRule(line, lines[i + 1]);
    if (!line.trim()) {
      group = null;
    } else if (line.startsWith("```")) {
      const start = ++i;
      while (i < lines.length && !lines[i].startsWith("```")) i++;
      const text = lines.slice(start, i).join("\n");
      blocks.push(
        <div class="msg-code">
          <CopyButton text={text} words={words} copy={copy} />
          <pre>
            <code>{text}</code>
          </pre>
        </div>,
      );
      group = null;
    } else if (rule) {
      const align = rule.map(alignment);
      const rows = [];
      const pushRow = (s, isHead) => {
        const parts = cells(s);
        rows.push(
          <tr>
            {parts.map((part, j) => {
              const style = align[j] ? { textAlign: align[j] } : undefined;
              return isHead ? (
                <th style={style}>{renderInline(part, true)}</th>
              ) : (
                <td style={style}>{renderInline(part, true)}</td>
              );
            })}
          </tr>,
        );
      };
      pushRow(line, true);
      i++;
      while (lines[i + 1]?.includes("|")) pushRow(lines[++i], false);
      blocks.push(
        <div class="msg-table">
          <table>{rows}</table>
        </div>,
      );
      group = null;
    } else {
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      const item = /^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/.exec(line);
      if (heading) {
        const Tag = "h" + Math.min(6, heading[1].length + 2);
        blocks.push(<Tag>{renderInline(heading[2], true)}</Tag>);
        group = null;
      } else if (item) {
        const tag = item[1] ? "ul" : "ol";
        if (!group || group.tag !== tag) {
          group = { tag, start: item[2], items: [] };
          blocks.push(group);
        }
        group.items.push(<li>{renderInline(item[3], true)}</li>);
      } else {
        const tag = line.startsWith("> ") ? "blockquote" : "p";
        if (!group || group.tag !== tag) {
          group = { tag, children: [] };
          blocks.push(group);
        } else {
          group.children.push("\n");
        }
        group.children.push(...renderInline(tag === "p" ? line : line.slice(2), true));
      }
    }
  }
  return (
    <div class="msg-body">
      {blocks.map((b) => {
        if (b && b.items) {
          const Tag = b.tag;
          return b.start ? <Tag start={b.start}>{b.items}</Tag> : <Tag>{b.items}</Tag>;
        }
        if (b && b.children) {
          const Tag = b.tag;
          return <Tag>{b.children}</Tag>;
        }
        return b;
      })}
    </div>
  );
}

function AgentName({ name, link }) {
  const split = !link.owner_is_me && link.owner && name.startsWith(link.owner);
  return (
    <bdi class="agent-name" title={name}>
      {split ? (
        <>
          <span>{link.owner}</span>
          {name.slice(link.owner.length)}
        </>
      ) : (
        name
      )}
    </bdi>
  );
}

function formatTime(ms, lang) {
  const date = new Date(Number(ms));
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(lang, {
    dateStyle: today ? undefined : "medium",
    timeStyle: "short",
    hour12: false,
  });
}

function isEvent(m) {
  return m.speaker_role === "SystemNote" || (m.row != null && m.row !== "0") || (m.note && m.note.t !== "Said");
}

class HumanLine extends Component {
  constructor(props) {
    super(props);
    this.lineRef = createRef();
    this.face = null;
  }
  syncFace() {
    const line = this.lineRef.current;
    if (!line) return;
    const { mine, peerAvatarIdx, roomId, makeAvatar, myAvatar } = this.props;
    const idx = mine ? "me" : `peer:${peerAvatarIdx ?? avatarFor(roomId)}`;
    if (this.face?.dataset.faceKey === idx) return;
    this.face?.remove();
    const face =
      mine && myAvatar ? myAvatar() : makeAvatar(mine ? avatarFor("guest") : (peerAvatarIdx ?? avatarFor(roomId)));
    if (!mine) face.classList.add("peer-face");
    face.dataset.faceKey = idx;
    line.prepend(face);
    this.face = face;
  }
  componentDidMount() {
    this.syncFace();
  }
  componentDidUpdate() {
    this.syncFace();
  }
  componentWillUnmount() {
    this.face?.remove();
    this.face = null;
  }
  render({ body }) {
    return (
      <div class="msg-line" ref={this.lineRef}>
        <span class="msg-bubble">
          <span class="msg-words">{renderInline(body, false)}</span>
        </span>
      </div>
    );
  }
}

function Delivery({ m, ended, waiting, getRoomId, words, send, copy }) {
  const phase = m.state.t;
  let statusText = m.state.text || "";
  let statusClass = "msg-status";
  let forget = words.discard;
  let showCopy = false;

  if (phase === "Unsure") {
    forget = words.forget;
  } else if (ended) {
    statusText = words.notSent;
    showCopy = true;
    forget = words.deleteMsg;
  } else if (phase === "WaitsForPeer") {
    statusText ||= words.later;
  } else if (phase === "NotSent") {
    statusText ||= words.notSent;
  } else if (phase === "Sending") {
    statusClass += " msg-sending";
  }

  const hasActions = showCopy || m.can_discard || (m.can_retry && !ended);
  return (
    <>
      {statusText && !waiting ? <div class={statusClass}>{statusText}</div> : null}
      {hasActions ? (
        <div class="msg-actions">
          {showCopy ? (
            <CopyButton key={m.can_discard ? "d" : "c"} text={m.shown_body} words={words} copy={copy} />
          ) : null}
          {m.can_discard ? (
            <button type="button" onClick={(e) => send({ t: "DiscardPendingSend", a: [getRoomId(), m.req_id] }, e)}>
              {forget}
            </button>
          ) : null}
          {m.can_retry && !ended ? (
            <button type="button" onClick={(e) => send({ t: "SendAgain", a: [getRoomId(), m.req_id] }, e)}>
              {words.resend}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export class MessageRow extends Component {
  constructor(props) {
    super(props);
    this.ref = createRef();
  }
  sync() {
    const node = this.ref.current;
    const { item } = this.props;
    if (node) item.onMountRow(item.row.key, node, item.row, item);
  }
  shouldComponentUpdate(nextProps) {
    const a = this.props.item;
    const b = nextProps.item;
    if (
      !b.refit &&
      a.first === b.first &&
      a.last === b.last &&
      a.continued === b.continued &&
      a.isNew === b.isNew &&
      a.waiting === b.waiting &&
      a.ended === b.ended &&
      a.author === b.author &&
      a.peerAvatarIdx === b.peerAvatarIdx &&
      a.styleKey === b.styleKey &&
      a.row.time === b.row.time
    ) {
      b.onMountRow(b.row.key, this.ref.current, b.row, b);
      return false;
    }
    return true;
  }
  componentDidMount() {
    this.sync();
  }
  componentDidUpdate() {
    this.sync();
  }
  render({ item }) {
    const {
      row,
      first,
      last,
      continued,
      isNew,
      waiting,
      ended,
      author,
      roomId,
      getRoomId,
      peerAvatarIdx,
      lang,
      words,
      send,
      copy,
      makeAvatar,
      myAvatar,
    } = item;
    const m = row.message;
    const baseCls = [
      "msg-row",
      m.working ? "msg-working" : isEvent(m) ? "msg-note" : m.agent ? "msg-agent" : "msg-human",
      m.mine || m.req_id != null ? "msg-mine" : "",
      first ? "msg-first" : "",
      last ? "msg-last" : "",
      continued ? "msg-continued" : "",
      isNew ? "msg-new" : "",
    ]
      .filter(Boolean)
      .join(" ");

    if (m.working) {
      return (
        <div ref={this.ref} class={baseCls} aria-hidden="true">
          <AgentName name={m.author} link={m.link} />
        </div>
      );
    }

    const seq = m.seq != null ? m.seq : undefined;
    const dataRow = m.seq != null ? (m.row ?? "0") : undefined;

    if (isEvent(m)) {
      return (
        <div ref={this.ref} class={baseCls} data-seq={seq} data-row={dataRow}>
          {meetingEventText(m, words) || m.note?.text || m.shown_body || ""}
        </div>
      );
    }

    const pending = m.req_id != null;
    const mine = m.mine || pending;
    return (
      <div
        ref={this.ref}
        class={baseCls}
        data-seq={seq}
        data-row={dataRow}
        role="group"
        aria-label={author || undefined}
      >
        {row.time ? <time>{formatTime(m.sent_at_ms, lang)}</time> : null}
        {m.agent ? (
          <>
            <div class="msg-author">
              <span class="ai-avatar">
                <RobotGlyph />
              </span>
              {author}
            </div>
            <MarkdownBody body={m.shown_body} words={words} copy={copy} />
          </>
        ) : (
          <>
            <HumanLine
              mine={mine}
              peerAvatarIdx={peerAvatarIdx}
              roomId={roomId}
              body={m.shown_body}
              makeAvatar={makeAvatar}
              myAvatar={myAvatar}
            />
            {pending && !m.placed ? (
              <Delivery
                m={m}
                ended={ended}
                waiting={waiting}
                getRoomId={getRoomId}
                words={words}
                send={send}
                copy={copy}
              />
            ) : null}
          </>
        )}
      </div>
    );
  }
}

export function WindowRows({ items }) {
  return (
    <>
      {items.map((item) => (
        <MessageRow key={item.row.key} item={item} />
      ))}
    </>
  );
}

export function renderWindow(items, container) {
  render(items ? <WindowRows items={items} /> : null, container);
}

export function mountJumpButton(label, onJump, host) {
  render(<JumpButton label={label} onJump={onJump} />, host);
  return host.firstElementChild;
}

export function unmountHost(host) {
  render(null, host);
}
