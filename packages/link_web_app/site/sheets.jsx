// Lazy-loaded secondary dialogs (menu, manage AI, devices, privacy, confirm, delete/clear).
// Loaded on demand via loadSheet("sheets", false) so room.mjs stays within the first-visit budget.
import { Component, Fragment, createRef, effect, h, render, signal } from "./ui-runtime.mjs";

const CHEVRON_D = "M9.32 5.42L15.52 12L9.32 18.58";
const ROBOT_D = "M12 7V3m-1 0h2M7 7h10q4 0 4 4v6q0 4-4 4H7q-4 0-4-4v-6q0-4 4-4ZM9 13v2m6-2v2M1 13v2m22-2v2";
const FOLD_D = "M7.35 4.26L12 8.9L16.65 4.26M7.35 19.74L12 15.1L16.65 19.74";
const UNFOLD_D = "M7.35 8.52L12 3.87L16.65 8.52M7.35 15.48L12 20.13L16.65 15.48";
const PHONE_D = "M8 3h8q2 0 2 2v14q0 2-2 2H8q-2 0-2-2V5q0-2 2-2Zm3 15h2";
const DOWNLOAD_D = "M12 3v12m-5-5 5 5 5-5M4 16v3q0 2 2 2h12q2 0 2-2v-3";
const EXIT_D =
  "M9.32 2.42H5.87A3.443 3.443 0 0 0 2.42 5.87V18.13A3.443 3.443 0 0 0 5.87 21.58H9.32M7.78 12H20.2M16.98 7.4L21.58 12L16.98 16.6";
const TRASH_D =
  "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3";

const commaPrivacyErr = {
  zh: "未能加载 Comma 隐私补充说明。",
  "zh-TW": "未能載入 Comma 隱私補充說明。",
  en: "Couldn't load Comma privacy details.",
  ja: "Comma のプライバシー詳細を読み込めませんでした。",
  ko: "Comma 개인정보 추가 안내를 불러오지 못했어요.",
};

function Icon({ d = CHEVRON_D }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

function RobotIcon() {
  return (
    <svg viewBox="0 0 24 24" class="glyph" aria-hidden="true">
      <path d={ROBOT_D} />
    </svg>
  );
}

function AgentName({ name, link }) {
  const split = !link.owner_is_me && link.owner && name.startsWith(link.owner);
  return (
    <bdi class="agent-name" title={name}>
      {split ? (
        <Fragment>
          <span>{link.owner}</span>
          {name.slice(link.owner.length)}
        </Fragment>
      ) : (
        name
      )}
    </bdi>
  );
}

function AIActionLabel({ ai, call, w, named, memberName }) {
  if (!ai.same) {
    return call ? w.recall : named(w.removeNamed, ai.label);
  }
  const words = call ? w.recallNamed : w.removeNamed;
  const name = call ? ai.short : memberName(ai);
  const text = named(words, name);
  const start = text.indexOf(name, words.indexOf("{}"));
  const end = start + name.length - ai.suffix.length;
  return (
    <span class="ai-action">
      {text.slice(0, start)}
      <span>{text.slice(start, end)}</span>
      {text.slice(end)}
    </span>
  );
}

function aiActionAria(ai, call, w, named, memberName) {
  if (!ai.same) return null;
  const words = call ? w.recallNamed : w.removeNamed;
  return named(words, call ? ai.short : memberName(ai));
}

class ConfirmSheet extends Component {
  constructor(props) {
    super(props);
    this.cancelRef = createRef();
  }
  componentDidMount() {
    if (this.cancelRef.current) this.props.quietFocus(this.cancelRef.current);
  }
  render({ who, warning, yes, cancelText, onCancel, onConfirm, clicks, dialog, body }) {
    return (
      <Fragment>
        {who ? <strong>{who}</strong> : null}
        <p>{warning}</p>
        <div class="choices">
          <button ref={this.cancelRef} onClick={onCancel}>
            {cancelText}
          </button>
          <button
            class="danger"
            onClick={(e) => {
              if (!dialog.open || !body.contains(e.currentTarget)) return;
              if (clicks.repeated(e)) return this.cancelRef.current?.focus();
              onConfirm();
            }}
          >
            {yes}
          </button>
        </div>
      </Fragment>
    );
  }
}

class MenuSheet extends Component {
  constructor(props) {
    super(props);
    this.focusRef = createRef();
    this.avatarRef = createRef();
    this.appRef = createRef();
    this.lastAvatar = null;
  }
  syncEffects() {
    const av = this.props.getCurrentAvatar();
    const avSlot = this.avatarRef.current;
    if (avSlot && avSlot.firstChild === null) {
      this.lastAvatar = av;
      avSlot.append(this.props.avatar(av));
    } else if (avSlot && this.lastAvatar !== av) {
      this.lastAvatar = av;
      avSlot.replaceChildren(this.props.avatar(av));
    }
    const { r, w, peerName, named, byId, setText } = this.props;
    const peer = peerName(r, w);
    setText(byId("dialog-title"), peer !== w.peer ? named(w.chatWith, peer) : w.details);
  }
  componentDidMount() {
    const { download, focusId, byId } = this.props;
    const app = this.appRef.current;
    if (download && app) {
      download(app);
      app.prepend(this.props.menuIcon(DOWNLOAD_D));
    }
    this.syncEffects();
    if (focusId) {
      const f = this.focusRef.current;
      (f && !f.disabled ? f : byId("dialog-close")).focus();
    }
  }
  componentDidUpdate() {
    this.syncEffects();
  }
  componentWillUnmount() {
    this.props.onUnmount?.();
  }
  render({
    r,
    memberIds,
    hasFold,
    foldCollapse,
    hasTask,
    hasExit,
    exitEnd,
    exitId,
    hasDel,
    focusId,
    w,
    state,
    roomAIs,
    agentName,
    ended,
    disconnected,
    canFold,
    waiting,
    canPair,
    syncLabel,
    download,
    profile,
    startPair,
    dismiss,
    manage,
    confirm,
    askDelete,
    command,
    peerName,
    roomName,
  }) {
    const aiMap = roomAIs(r, w).members;
    const hasMembers = memberIds.length > 0;
    let separated = false;
    const separateClass = (base = "") => {
      if (hasMembers && !separated) {
        separated = true;
        return base ? base + " separate" : "separate";
      }
      return base || null;
    };
    const foldDisabled = foldCollapse ? r.folded || !canFold(r) : !r.folded;
    const exitAllowed = () =>
      state.current === r &&
      !state.clearing &&
      (exitEnd ? r.channel.may_remove && exitId === r.channel.peer_user_id : r.channel.may_leave);
    const delAllowed = () => state.current === r && !state.clearing && state.rooms.get(r.id) === r && !!r.channel;

    return (
      <Fragment>
        {memberIds.map(({ id, link }) => {
          const now = r.links.get(link.link_id);
          const here = aiMap.get(id);
          const active = here && !ended(r) && now.state === "Connected" && !disconnected() && r.aiNow.get(link.link_id);
          const dotHidden = active !== "Listens" && active !== "Works";
          const disabled = !here || !now.may_remove || now.state !== link.state || now.owner_is_me !== link.owner_is_me;
          const who = here ? here.label + (here.product ? "" : here.suffix) : agentName(link, w);
          const product = here?.product ? here.short : "";
          const note = !here
            ? w.gone
            : active === "Away"
              ? w.inactive
              : now.state !== "Connected"
                ? now.state_text || w.pending
                : "";
          const ariaLabel = [!dotHidden && w.recentlyActive, who, product, note].filter(Boolean).join(" ");
          return (
            <button
              key={id}
              ref={link.link_id === focusId ? this.focusRef : null}
              class="member"
              disabled={disabled}
              aria-label={ariaLabel}
              onClick={(e) => manage(r, link, e.currentTarget)}
            >
              <span class={link.owner_is_me ? "avatar mine" : "avatar"} aria-hidden="true">
                <RobotIcon />
                <i class="online" hidden={dotHidden} />
              </span>
              <span class="identity">
                <AgentName name={who} link={here || link} />
                <small>{product}</small>
                <small data-away={w.inactive}>{note}</small>
              </span>
              <svg viewBox="0 0 24 24" aria-hidden="true" hidden={disabled}>
                <path d={CHEVRON_D} />
              </svg>
            </button>
          );
        })}
        {hasFold ? (
          <button
            id="fold-ai"
            class={separateClass()}
            disabled={foldDisabled}
            onClick={() => {
              if (state.current === r) r.folded = foldCollapse && canFold(r);
              dismiss();
            }}
          >
            <Icon d={foldCollapse ? FOLD_D : UNFOLD_D} />
            {foldCollapse ? w.foldAI : w.unfoldAI}
          </button>
        ) : null}
        <button id="menu-me" class={separateClass("next")} onClick={() => profile()}>
          <span class="menu-avatar-slot" ref={this.avatarRef} style="display:contents" />
          {w.account}
          <Icon />
        </button>
        <button id="menu-pair" hidden={!state.signedIn} disabled={!canPair()} onClick={startPair}>
          <Icon d={PHONE_D} />
          {syncLabel}
        </button>
        {download ? (
          <a id="menu-app" ref={this.appRef}>
            {w.download}
          </a>
        ) : null}
        {hasTask ? (
          <details hidden={!waiting(r) || !r.task}>
            <summary>{w.preview}</summary>
            <p dir="auto">{r.task}</p>
          </details>
        ) : null}
        {hasExit ? (
          <button
            class="exit"
            disabled={!exitAllowed()}
            onClick={() => {
              if (!exitAllowed()) return dismiss();
              confirm(
                exitEnd ? w.confirmEnd : w.confirmLeave,
                () => (exitEnd ? peerName(r, w) : roomName(r, w)),
                exitEnd ? w.removePerson : w.leaveDetail,
                exitEnd ? w.end : w.leave,
                () => {
                  if (exitAllowed()) {
                    if (exitEnd) command("RemovePerson", r.id, exitId);
                    else command("LeaveChat", r.id);
                  }
                  dismiss();
                },
              );
            }}
          >
            <Icon d={EXIT_D} />
            {exitEnd ? w.end : w.leaveChat}
          </button>
        ) : null}
        {hasDel ? (
          <button
            id="menu-delete"
            class={hasExit ? null : "separate"}
            disabled={!delAllowed()}
            onClick={() => {
              if (!delAllowed()) return dismiss();
              askDelete(r);
            }}
          >
            <Icon d={TRASH_D} />
            {w.deleteChat}
          </button>
        ) : null}
      </Fragment>
    );
  }
}

class ManageSheet extends Component {
  constructor(props) {
    super(props);
    this.shownAi = null;
  }
  syncTitle() {
    const { allowed, member, heading, memberName } = this.props;
    if (!allowed()) return;
    const ai = member();
    if (this.shownAi === ai) return;
    this.shownAi = ai;
    const fullName = memberName(ai);
    const suffix = ai.suffix;
    if (!suffix) {
      heading.removeAttribute("aria-label");
      heading.textContent = fullName;
    } else {
      const span = document.createElement("span");
      span.textContent = fullName.slice(0, -suffix.length);
      heading.replaceChildren(span, suffix);
      heading.setAttribute("aria-label", fullName);
    }
  }
  componentDidMount() {
    this.syncTitle();
  }
  componentDidUpdate() {
    this.syncTitle();
  }
  componentWillUnmount() {
    this.props.onUnmount?.();
  }
  render({
    r,
    link,
    hasCall,
    current,
    member,
    allowed,
    canRecall,
    recall,
    dismiss,
    menu,
    ask,
    openAiSheet,
    remove,
    w,
    named,
    memberName,
  }) {
    const here = allowed();
    const ai = here ? member() : this.shownAi || member();
    const callDisabled = !here || !canRecall(r, current());
    return (
      <Fragment>
        {hasCall ? (
          <button
            disabled={callDisabled}
            aria-label={ai ? aiActionAria(ai, true, w, named, memberName) : null}
            onClick={() => {
              if (!allowed() || !canRecall(r, current())) return menu(link.link_id);
              dismiss();
              recall(r, link.link_id);
            }}
          >
            {ai ? <AIActionLabel ai={ai} call={true} w={w} named={named} memberName={memberName} /> : null}
          </button>
        ) : null}
        {link.owner_is_me && link.state === "Connected" ? (
          <button
            disabled={!here}
            onClick={() => {
              if (!allowed()) return menu(link.link_id);
              dismiss();
              openAiSheet({ linkId: link.link_id, ok: allowed, remove });
            }}
          >
            {w.change}
          </button>
        ) : null}
        <button
          class="danger"
          disabled={!here}
          aria-label={ai ? aiActionAria(ai, false, w, named, memberName) : null}
          onClick={() => ask(false)}
        >
          {ai ? <AIActionLabel ai={ai} call={false} w={w} named={named} memberName={memberName} /> : null}
        </button>
      </Fragment>
    );
  }
}

class PrivacySheet extends Component {
  componentWillUnmount() {
    this.props.onUnmount?.();
  }
  render({ lines, afkPrivacy, state, hasComma, cs, tr5, retryWord, onRetry }) {
    return (
      <Fragment>
        {lines.map((text, i) => (
          <p key={i}>{text}</p>
        ))}
        {state.sign ? <p>{afkPrivacy}</p> : null}
        {hasComma ? (
          <div id="privacy-comma">
            {cs.status === "ok" ? (
              cs.lines.map((text, i) => <p key={i}>{text}</p>)
            ) : cs.status === "err" ? (
              <Fragment>
                <p role="alert">{tr5(commaPrivacyErr)}</p>
                <button onClick={onRetry}>{retryWord}</button>
              </Fragment>
            ) : null}
          </div>
        ) : null}
      </Fragment>
    );
  }
}

function MeetingLoadError({ w, onRetry, onClose }) {
  return (
    <div class="ml-load-err" role="alert">
      <span>{w.bad}</span>
      {typeof onRetry === "function" ? (
        <button
          type="button"
          class="ml-load-err-retry"
          onClick={() => {
            onClose();
            onRetry();
          }}
        >
          {w.retry}
        </button>
      ) : null}
      <button type="button" class="ml-load-err-close" aria-label={w.close} title={w.close} onClick={onClose}>
        ×
      </button>
    </div>
  );
}

export function createSheets(ctx) {
  const {
    state,
    w,
    lang,
    safari,
    download,
    assets,
    syncLabel,
    dialog,
    body,
    clicks,
    element,
    button,
    label,
    setText,
    byId,
    tr5,
    avatar,
    robot,
    agentName,
    canFold,
    ended,
    named,
    peerName,
    roomAIs,
    roomName,
    waiting,
    canRecall,
    recall,
    want,
    canPair,
    startPair,
    loadComma,
    loadSheet,
    missing,
    command,
    clear,
    disconnected,
    historyLevel,
    panel,
    answer,
    quietFocus,
    dismiss,
    profile,
    av,
    pm,
    cb,
    cm,
    root,
    list,
    rows,
    encoder,
    phone,
    get,
    select,
    tell,
    icon,
    requestInvite,
    modalList,
    writable,
    closePanel,
    sheet,
    draftSpot,
    draftWarn,
    unsent,
    showStart,
    install,
    clearRing,
    startSignIn,
    offerRefresh,
    copyLocalAi,
    clearMeetingLoadError,
    menuIcon,
  } = ctx;
  const getCurrentAvatar = av;
  const setPrivacyMark = (m) => pm(m);
  const isPrivacyMark = (m) => pm() === m;
  const getCommaBack = () => cb();
  const setCommaBack = (v) => cb(v);
  const getCommaMod = () => cm();
  const setCommaMod = (v) => cm(v);

  function memberName(ai) {
    if (!ai) return w.gone;
    if (!ai.product) return ai.short;
    if (!ai.same) return ai.label + named(w.aiProduct, ai.product);
    // Keep the product with its number, without two pairs of parentheses.
    return ai.owner_is_me ? named(w.myProduct, ai.short) : ai.label + " · " + ai.short;
  }

  function confirm(title, name, detail, yes, action) {
    const value = (item) => (typeof item === "function" ? item() : item);
    const who = value(name);
    const warning = value(detail);
    // A rename or a change to the last copy of a chat can arrive during
    // the press. Replace the buttons too, and check again before acting.
    const current = () => {
      if (who === value(name) && warning === value(detail)) return true;
      confirm(title, name, detail, yes, action);
    };
    panel(title);
    render(
      <ConfirmSheet
        who={who}
        warning={warning}
        yes={yes}
        cancelText={w.cancel}
        onCancel={dismiss}
        onConfirm={() => {
          if (current()) action();
        }}
        clicks={clicks}
        dialog={dialog}
        body={body}
        quietFocus={quietFocus}
      />,
      body,
    );
    dialog.className = "confirm";
    state.updateOptions = current;
  }

  function menu(focusId) {
    const r = state.current;
    const memberIds = [];
    for (const [id] of roomAIs(r, w).members) {
      memberIds.push({ id, link: r.links.get(id) });
    }
    const hasFold = r.folded || canFold(r);
    const foldCollapse = !r.folded;
    const hasTask = waiting(r) && !!r.task;
    const hasExit = !!(r.channel?.may_remove || r.channel?.may_leave);
    const exitId = hasExit ? r.channel.peer_user_id : "";
    const exitEnd = hasExit && !!r.channel.may_remove;
    const hasDel = !!(r.id && r.channel);
    const version = signal(0);
    const peer = peerName(r, w);
    panel(peer !== w.peer ? named(w.chatWith, peer) : w.details);
    let stop = () => {};
    stop = effect(() => {
      void version.value;
      render(
        <MenuSheet
          r={r}
          memberIds={memberIds}
          hasFold={hasFold}
          foldCollapse={foldCollapse}
          hasTask={hasTask}
          hasExit={hasExit}
          exitEnd={exitEnd}
          exitId={exitId}
          hasDel={hasDel}
          focusId={focusId}
          w={w}
          state={state}
          roomAIs={roomAIs}
          agentName={agentName}
          ended={ended}
          disconnected={disconnected}
          canFold={canFold}
          waiting={waiting}
          canPair={canPair}
          syncLabel={syncLabel}
          download={download}
          profile={profile}
          startPair={startPair}
          dismiss={dismiss}
          manage={manage}
          confirm={confirm}
          askDelete={askDelete}
          command={command}
          peerName={peerName}
          roomName={roomName}
          named={named}
          byId={byId}
          setText={setText}
          avatar={avatar}
          getCurrentAvatar={getCurrentAvatar}
          menuIcon={menuIcon}
          onUnmount={() => stop()}
        />,
        body,
      );
    });
    dialog.className = "options";
    dialog.scrollTop = 0;
    state.updateOptions = () => {
      version.value++;
    };
  }

  function manage(r, link, row) {
    const current = () => r.links.get(link.link_id);
    const member = () => roomAIs(r, w).members.get(link.link_id);
    const allowed = () => {
      const now = current();
      return (
        state.current === r &&
        !state.clearing &&
        member() &&
        now.may_remove &&
        now.owner_is_me === link.owner_is_me &&
        now.state === link.state
      );
    };
    if (!allowed()) return menu(link.link_id);
    const name = () => memberName(member());
    const remove = () => {
      if (allowed()) command("DisconnectLink", r.id, link.link_id);
    };
    function ask(change) {
      if (!allowed()) return menu(link.link_id);
      confirm(change ? w.change : w.removeWhat, name, w.removeAI, change ? w.change : w.remove, () => {
        const yes = allowed();
        dismiss();
        // The one that is here stays until the words for another one are copied.
        if (yes) {
          if (change) want(true, remove);
          else remove();
        }
      });
    }
    const hasCall = !!canRecall(r, current());
    // On wide screens the header takes the clicked row's place so a second
    // press at the same point can't select Remove.
    dialog.style.setProperty("--member-top", row.getBoundingClientRect().top + "px");
    panel(name());
    dialog.className = "options managing";
    const heading = byId("dialog-title");
    const version = signal(0);
    let stop = () => {};
    stop = effect(() => {
      void version.value;
      render(
        <ManageSheet
          r={r}
          link={link}
          hasCall={hasCall}
          current={current}
          member={member}
          allowed={allowed}
          canRecall={canRecall}
          recall={recall}
          dismiss={dismiss}
          menu={menu}
          ask={ask}
          openAiSheet={openAiSheet}
          remove={remove}
          w={w}
          named={named}
          memberName={memberName}
          heading={heading}
          onUnmount={() => stop()}
        />,
        body,
      );
    });
    const back = button("", () => menu(link.link_id), "tool");
    back.id = "menu-back";
    label(back, w.back);
    back.append(menuIcon());
    heading.before(back);
    state.updateOptions = () => {
      version.value++;
    };
    back.focus();
  }

  // Loading a list must never replace a later prompt, or revive a closed one.
  async function openDevices(initialDraft) {
    const field = body.querySelector("input");
    if (initialDraft === undefined) {
      if (!field || !(state.devices?.length > 1)) return;
      if (state.save?.disabled && body.contains(state.save)) return;
    } else if (!(state.devices?.length > 1)) return;
    const draft = initialDraft !== undefined ? initialDraft : field.value;
    panel(w.devices);
    const back = () => {
      if (state.devicePage !== page) return;
      profile(true, true);
      body.querySelector("input").value = draft;
      (byId("open-devices") || byId("dialog-close")).focus({ preventScroll: true });
    };
    const page = (state.devicePage = { back, edited: draft !== state.name });
    historyLevel();
    async function show() {
      if (state.devicePage !== page) return;
      render(null, body);
      body.replaceChildren();
      setText(byId("dialog-title"), w.devices);
      byId("dialog-close").focus();
      try {
        const [{ showDevices }] = await loadSheet("devices");
        if (state.devicePage !== page) return;
        Object.assign(
          page,
          showDevices({
            body,
            lang,
            words: w,
            rows: state.devices,
            back,
            clicks,
            quietFocus,
            remove: (id) => state.devicePage === page && command("PutOut", id),
          }),
        );
      } catch (url) {
        if (state.devicePage !== page) return;
        if (await missing(url)) return offerRefresh(page);
        if (state.devicePage !== page) return;
        render(null, body);
        setText(byId("dialog-title"), w.bad);
        body.append(button(w.retry, show, "primary"));
      }
    }
    await show();
  }

  function showPrivacy() {
    const lines = [safari ? w.safari : w.local, w.guestKeep, w.metadata, w.server];
    const version = signal(0);
    const commaState = signal({ status: "idle", lines: [] });
    const mark = assets.comma ? {} : null;
    const loadExtra = () => {
      commaState.value = { status: "idle", lines: [] };
      loadComma().then(
        (m) => {
          if (!isPrivacyMark(mark) || !dialog.open) return;
          commaState.value = { status: "ok", lines: m.commaPrivacyLines(lang) };
        },
        () => {
          if (!isPrivacyMark(mark) || !dialog.open) return;
          commaState.value = { status: "err", lines: [] };
        },
      );
    };
    panel(w.privacy);
    if (mark) setPrivacyMark(mark);
    let stop = () => {};
    stop = effect(() => {
      void version.value;
      const cs = commaState.value;
      render(
        <PrivacySheet
          lines={lines}
          afkPrivacy={w.afkPrivacy}
          state={state}
          hasComma={!!assets.comma}
          cs={cs}
          tr5={tr5}
          retryWord={w.retry}
          onRetry={loadExtra}
          onUnmount={() => stop()}
        />,
        body,
      );
    });
    state.updateOptions = () => {
      version.value++;
    };
    if (assets.comma) loadExtra();
  }

  function clearDetail() {
    let n = state.fresh.unsent.length;
    for (const r of state.rooms.values()) n += r.unsent.filter((m) => !m.placed).length;
    const detail = n
      ? (state.elsewhere ? w.clearHereUnsent : w.clearUnsent).replace("{}", n)
      : state.elsewhere
        ? w.clearHere
        : w.clearDetail;
    return state.signedIn ? detail + "\n" + w.afkLeaving : detail;
  }

  function confirmClear() {
    confirm(state.signedIn ? w.confirmSignOut : w.confirmClear, "", clearDetail, w.clear, () =>
      clear(false, !!state.elsewhere),
    );
  }

  function askDelete(r) {
    const allowed = () => !state.clearing && state.rooms.get(r.id) === r && !!r.channel;
    if (!allowed()) return;
    confirm(
      w.confirmDelete,
      () => roomName(r, w),
      () => (ended(r) ? w.deleteEndedDetail : w.deleteActiveDetail),
      w.deleteWord,
      () => {
        if (allowed()) command("DeleteChat", r.id);
        dismiss();
      },
    );
    state.deleteRoom = r;
  }

  return {
    confirm,
    menu,
    manage,
    openDevices,
    showPrivacy,
    confirmClear,
    askDelete,
    openAiSheet,
    handleCommaCallback,
    resumeComma,
    incoming,
    pairPanel,
    showMeetingLoadError,
  };

  function showMeetingLoadError(onRetry) {
    const host = document.createElement("div");
    const off = () => {
      document.removeEventListener("keydown", onKey, true);
      render(null, host);
    };
    const onKey = (e) => {
      if (e.key === "Escape") clearMeetingLoadError();
    };
    render(<MeetingLoadError w={w} onRetry={onRetry} onClose={clearMeetingLoadError} />, host);
    const box = host.firstElementChild;
    root.append(box);
    document.addEventListener("keydown", onKey, true);
    return { el: box, off };
  }

  function commaHooks(replacing = null) {
    return {
      lang,
      pageOrigin: location.origin,
      replacing: !!replacing,
      replaceLinkId: replacing?.linkId || "",
      onReplaced: (id) => {
        if (replacing) {
          if (replacing.ok()) replacing.remove();
        } else if (id) {
          const link = state.current.links.get(id);
          if (link?.may_remove) command("DisconnectLink", state.current.id, id);
        }
      },
      roomId: () => state.current.id || "",
      selectRoom: (id) => {
        if (!id || !state.rooms.has(id) || !writable(state.rooms.get(id)) || state.joining || state.clearing)
          return false;
        select(get(id));
        return state.current.id === id;
      },
      selectDraft() {
        // Returning from a home login must not invite an AI into a restored room.
        if (state.joining || state.clearing || !writable(state.fresh)) return false;
        select(state.fresh);
        return state.current === state.fresh;
      },
      openPanel(title) {
        panel(title);
        sheet("picker");
        return { body, dialog, setTitle: (t) => setText(byId("dialog-title"), t), close: () => dismiss() };
      },
      allowLogin() {
        if (!unsent()) return true;
        if (!byId("sign-draft")) body.append(draftWarn(draftSpot()));
        return false;
      },
      icons: () => [robot(), icon("M8 11q0-3 3-3h7q3 0 3 3v7q0 3-3 3h-7q-3 0-3-3ZM4 16q-2 0-2-3V5q0-3 3-3h8q3 0 3 2")],
      requestInvite,
      copyLocalAi: () => copyLocalAi(replacing),
      notice: (text) => tell(text),
    };
  }

  async function openAiSheet(replacing = null, commaReady = null) {
    if (state.clip || state.clearing || state.joining || dialog.open || modalList()) return;
    const r = state.current;
    const current = () =>
      state.current === r &&
      state.mode !== "blocked" &&
      !state.clip &&
      !state.joining &&
      !dialog.open &&
      !modalList() &&
      writable(r) &&
      (replacing ? replacing.ok() : !roomAIs(r, w).mine.length);
    let module;
    try {
      module = await (commaReady || loadComma());
    } catch {
      if (current())
        panel(
          w.bad,
          answer(
            w.retry,
            () => {
              closePanel();
              openAiSheet(replacing);
            },
            "primary",
          ),
          answer(w.copyLocal, () => copyLocalAi(replacing)),
        );
      return;
    }
    setCommaMod(module);
    if (current()) module.openCommaSheet(commaHooks(replacing));
  }

  function handleCommaCallback(query) {
    if (!assets.comma) return Promise.resolve(null);
    setCommaBack(query);
    return loadComma().then(
      (m) => {
        setCommaMod(m);
        return getCommaBack() === query ? resumeComma() : null;
      },
      () => {
        if (getCommaBack() === query) setCommaBack(null);
        return null;
      },
    );
  }

  function resumeComma() {
    const query = getCommaBack();
    const commaMod = getCommaMod();
    if (!query || !commaMod || state.mode !== "ready" || state.joining || state.clearing || dialog.open) return null;
    setCommaBack(null);
    return commaMod.handleCommaCallback(query, commaHooks());
  }

  async function incoming(now, existingRing) {
    const ring = existingRing || (state.ring = { now });
    let show;
    try {
      const [[{ showRing }]] = await Promise.all([loadSheet("pair"), install()]);
      show = showRing;
    } catch {
      // The retry must work even when the stylesheet itself was unavailable.
    }
    if (state.ring !== ring) return;
    const conversation = byId("conversation");
    const target = () =>
      state.joining || state.clearing || root.querySelector("dialog[open]:not(#chat-list)")
        ? null
        : modalList()
          ? list
          : conversation;
    let host, hide;
    function place() {
      const next = target();
      if (state.ring !== ring || next === host) return;
      hide?.();
      host = next;
      if (!host) return;
      // A fresh slot revokes any press or unlock timer from before a sheet
      // or invitation, even if the request itself is still current.
      const slot = element("section");
      slot.id = "ring";
      if (host === list) rows.before(slot);
      else host.append(slot);
      const current = () => state.ring === ring && slot.isConnected && slot.parentNode === target();
      const review = () => {
        if (!current()) return;
        clearRing();
        if (show) {
          state.pair = now;
          pairPanel(now);
        } else {
          incoming(now, (state.ring = { now }));
        }
      };
      if (show)
        hide = show({
          slot,
          now,
          lang,
          review,
          inList: host === list,
          send: (t, ...a) => current() && !modalList() && command(t, ...a),
        });
      else {
        slot.append(button(w.retry, review));
        hide = () => slot.remove();
      }
    }
    const sheets = new MutationObserver(place);
    sheets.observe(root, { subtree: true, attributeFilter: ["open"] });
    ring.stop = () => {
      sheets.disconnect();
      hide?.();
    };
    ring.place = place;
    place();
  }

  async function pairPanel(now) {
    if (state.pair !== now) return;
    const moving = now.t === "Moving";
    // Reopening the same Rung needs its own frame, even if a callback
    // from the previous opening is still pending.
    const question = now.t === "Ask" || now.t === "Rung" ? { shown: false } : null;
    now.question = question;
    showStart(state.current);
    if (moving) dialog.setAttribute("closedby", "none");
    else dialog.removeAttribute("closedby");
    byId("dialog-close").disabled = moving;
    panel(moving ? "" : "…");
    if (moving) {
      dialog.className = "pair-wait";
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (state.pair !== now) return;
    }
    dialog.className = "pair";
    const signingIn = now.t === "SignIn" || now.t === "Rung" || ["Back", "Rings"].includes(state.sign?.[0]);
    try {
      const [[{ showPair }]] = await Promise.all([loadSheet("pair"), install()]);
      if (state.pair !== now) return;
      function paint() {
        // The placeholder and the finished sheet share Close and the backdrop.
        clicks.shown();
        const title = showPair({
          body,
          now,
          lang,
          phone,
          retry: w.retry,
          again: w.tryAgain,
          encoder,
          stale: signingIn ? null : () => offerRefresh(now),
          rings: state.sign?.[0] === "Rings" ? state.sign[2] : undefined,
          note: now.t === "SignIn" && state.signedIn ? w.signedIn : "",
          send(t, ...a) {
            if (state.pair !== now || !dialog.open) return false;
            if (t === "PairStop") {
              dismiss();
              return true;
            }
            if (t === "SignIn") return startSignIn();
            return command(t, ...a);
          },
        });
        setText(byId("dialog-title"), title || w.pairToComputer);
      }
      if (now.t === "Code" || now.t === "Failed") now.paint = paint;
      paint();
      if (question)
        requestAnimationFrame(() => {
          question.shown = true;
        });
    } catch (url) {
      if (state.pair !== now) return;
      now.question = null;
      if (moving) return panel(w.opening);
      if (!signingIn && (await missing(url))) return offerRefresh(now);
      if (state.pair === now)
        panel(
          w.bad,
          answer(w.retry, () => pairPanel(now), "primary"),
        );
    }
  }
}
