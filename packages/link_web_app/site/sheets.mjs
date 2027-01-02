// Lazy-loaded secondary dialogs (menu, manage AI, devices, privacy, confirm, delete/clear).
// Loaded on demand via loadSheet("sheets", false) so room.mjs stays within the first-visit budget.

const commaPrivacyErr = {
  zh: "未能加载 Comma 隐私补充说明。",
  "zh-TW": "未能載入 Comma 隱私補充說明。",
  en: "Couldn't load Comma privacy details.",
  ja: "Comma のプライバシー詳細を読み込めませんでした。",
  ko: "Comma 개인정보 추가 안내를 불러오지 못했어요.",
};

const goSee = { zh: "去看看", "zh-TW": "去看看", en: "View", ja: "見る", ko: "보기" };
const hasDraftIn = {
  zh: (n) => `「${n}」还有未发草稿。`,
  "zh-TW": (n) => `「${n}」還有未發草稿。`,
  en: (n) => `Unsent draft in “${n}”. `,
  ja: (n) => `「${n}」に未送信の下書きがあります。`,
  ko: (n) => `‘${n}’에 보내지 않은 초안이 있어요. `,
};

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
    menuIcon,
    showAgentName,
    showAIAction,
    memberName,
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
    getCurrentAvatar,
    setPrivacyMark,
    isPrivacyMark,
    root,
    list,
    rows,
    composer,
    sign,
    encoder,
    phone,
    get,
    select,
    tell,
    icon,
    requestInvite,
    fromWindow,
    modalList,
    writable,
    closePanel,
    sheet,
    draftSpot,
    unsent,
    showStart,
    install,
    beginPair,
    clearRing,
    getCommaBack,
    setCommaBack,
    getCommaMod,
    setCommaMod,
  } = ctx;

  function confirm(title, name, detail, yes, action) {
    const value = (item) => (typeof item === "function" ? item() : item);
    const who = value(name),
      warning = value(detail);
    // A rename or a change to the last copy of a chat can arrive during
    // the press. Replace the buttons too, and check again before acting.
    const current = () => {
      if (who === value(name) && warning === value(detail)) return true;
      confirm(title, name, detail, yes, action);
    };
    const choices = element("div", "", "choices");
    const cancel = button(w.cancel, dismiss);
    choices.append(
      cancel,
      answer(
        yes,
        () => {
          if (current()) action();
        },
        "danger",
        cancel,
      ),
    );
    const items = who ? [element("strong", who), element("p", warning), choices] : [element("p", warning), choices];
    panel(title, ...items);
    dialog.className = "confirm";
    state.updateOptions = current;
    quietFocus(cancel);
  }

  function menu(focusId) {
    const r = state.current;
    const buttons = [],
      updates = [];
    let focus;
    for (const id of roomAIs(r, w).members.keys()) {
      const link = r.links.get(id);
      const row = button("", () => manage(r, link, row), "member");
      const icon = element("span", "", "avatar");
      const dot = element("i", "", "online");
      icon.setAttribute("aria-hidden", "true");
      icon.classList.toggle("mine", !!link.owner_is_me);
      icon.append(robot(), dot);
      const info = element("span", "", "identity");
      const product = element("small");
      const owner = element("bdi");
      const note = element("small");
      note.dataset.away = w.inactive;
      info.append(owner, product, note);
      row.append(icon, info, menuIcon());
      if (link.link_id === focusId) focus = row;
      // Presence and permissions can change under a finger. Keep these rows
      // in place until the menu closes. Never retarget one to another link.
      updates.push(() => {
        const now = r.links.get(link.link_id);
        const here = roomAIs(r, w).members.get(id);
        const active = here && !ended(r) && now.state === "Connected" && !disconnected() && r.aiNow.get(link.link_id);
        dot.hidden = active !== "Listens" && active !== "Works";
        row.disabled = !here || !now.may_remove || now.state !== link.state || now.owner_is_me !== link.owner_is_me;
        row.lastElementChild.hidden = row.disabled;
        const who = here ? here.label + (here.product ? "" : here.suffix) : agentName(link, w);
        showAgentName(owner, who, here || link);
        setText(product, here?.product ? here.short : "");
        setText(
          note,
          !here
            ? w.gone
            : active === "Away"
              ? w.inactive
              : now.state !== "Connected"
                ? now.state_text || w.pending
                : "",
        );
        // Flex items keep the suffix visible, but can split “Maya’s” in the accessible name.
        row.setAttribute(
          "aria-label",
          [!dot.hidden && w.recentlyActive, owner.textContent, product.textContent, note.textContent]
            .filter(Boolean)
            .join(" "),
        );
      });
      buttons.push(row);
    }
    const members = buttons.length;
    if (r.folded || canFold(r)) {
      const collapse = !r.folded;
      const fold = button(collapse ? w.foldAI : w.unfoldAI, () => {
        // A missing human remark can arrive while the menu is open.
        if (state.current === r) r.folded = collapse && canFold(r);
        dismiss();
      });
      fold.id = "fold-ai";
      updates.push(() => {
        fold.disabled = collapse ? r.folded || !canFold(r) : !r.folded;
      });
      fold.prepend(
        menuIcon(
          collapse
            ? "M7.35 4.26L12 8.9L16.65 4.26M7.35 19.74L12 15.1L16.65 19.74"
            : "M7.35 8.52L12 3.87L16.65 8.52M7.35 15.48L12 20.13L16.65 15.48",
        ),
      );
      buttons.push(fold);
    }
    const account = button(w.account, () => profile(), "next");
    account.id = "menu-me";
    account.prepend(avatar(getCurrentAvatar()));
    account.append(menuIcon());
    const pair = button(syncLabel, startPair);
    pair.id = "menu-pair";
    pair.prepend(menuIcon("M8 3h8q2 0 2 2v14q0 2-2 2H8q-2 0-2-2V5q-2-2 2-2Zm3 15h2"));
    updates.push(() => {
      pair.hidden = !state.signedIn;
      pair.disabled = !canPair();
    });
    buttons.push(account, pair);
    if (download) {
      const app = download(Object.assign(element("a", w.download), { id: "menu-app" }));
      app.prepend(menuIcon("M12 3v12m-5-5 5 5 5-5M4 16v3q0 2 2 2h12q2 0 2-2v-3"));
      buttons.push(app);
    }
    if (members) buttons[members].classList.add("separate");
    // The invitation can outlive a discarded draft. Its contents remain inspectable.
    if (waiting(r) && r.task) {
      const preview = element("details");
      const task = element("p", r.task);
      task.dir = "auto";
      preview.append(element("summary", w.preview), task);
      updates.push(() => {
        preview.hidden = !waiting(r) || !r.task;
        setText(task, r.task);
      });
      buttons.push(preview);
    }
    const hasExit = !!(r.channel?.may_remove || r.channel?.may_leave);
    if (hasExit) {
      const id = r.channel.peer_user_id,
        end = r.channel.may_remove;
      // An expired invitation may still be left, as indicated by the runtime.
      const allowed = () =>
        state.current === r &&
        !state.clearing &&
        (end ? r.channel.may_remove && id === r.channel.peer_user_id : r.channel.may_leave);
      const exit = button(
        end ? w.end : w.leaveChat,
        () => {
          if (!allowed()) return dismiss();
          confirm(
            end ? w.confirmEnd : w.confirmLeave,
            () => (end ? peerName(r, w) : roomName(r, w)),
            end ? w.removePerson : w.leaveDetail,
            end ? w.end : w.leave,
            () => {
              if (allowed()) {
                if (end) command("RemovePerson", r.id, id);
                else command("LeaveChat", r.id);
              }
              dismiss();
            },
          );
        },
        "exit",
      );
      exit.prepend(
        menuIcon(
          "M9.32 2.42H5.87A3.443 3.443 0 0 0 2.42 5.87V18.13A3.443 3.443 0 0 0 5.87 21.58H9.32M7.78 12H20.2M16.98 7.4L21.58 12L16.98 16.6",
        ),
      );
      updates.push(() => {
        exit.disabled = !allowed();
      });
      buttons.push(exit);
    }
    if (r.id && r.channel) {
      const allowed = () => state.current === r && !state.clearing && state.rooms.get(r.id) === r && !!r.channel;
      const del = button(
        w.deleteChat,
        () => {
          if (!allowed()) return dismiss();
          askDelete(r);
        },
        hasExit ? "" : "separate",
      );
      del.id = "menu-delete";
      del.prepend(
        menuIcon(
          "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3",
        ),
      );
      updates.push(() => {
        del.disabled = !allowed();
      });
      buttons.push(del);
    }
    const title = () => {
      const peer = peerName(r, w);
      return peer !== w.peer ? named(w.chatWith, peer) : w.details;
    };
    panel(title(), ...buttons);
    updates.push(() => setText(byId("dialog-title"), title()));
    dialog.className = "options";
    dialog.scrollTop = 0;
    state.updateOptions = () => {
      for (const update of updates) update();
    };
    state.updateOptions();
    if (focusId) (focus && !focus.disabled ? focus : byId("dialog-close")).focus();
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
    const actions = [];
    const call =
      canRecall(r, current()) &&
      button("", () => {
        if (!allowed() || !canRecall(r, current())) return menu(link.link_id);
        dismiss();
        recall(r, link.link_id);
      });
    if (call) actions.push(call);
    if (link.owner_is_me && link.state === "Connected") {
      actions.push(
        button(w.change, () => {
          if (!allowed()) return menu(link.link_id);
          dismiss();
          openAiSheet({ linkId: link.link_id, ok: allowed, remove });
        }),
      );
    }
    const disconnect = button("", () => ask(false), "danger");
    actions.push(disconnect);
    // On wide screens the header takes the clicked row's place so a second
    // press at the same point can't select Remove.
    dialog.style.setProperty("--member-top", row.getBoundingClientRect().top + "px");
    panel(name(), ...actions);
    dialog.className = "options managing";
    // Let only the name elide in the single-line heading, never its number.
    const heading = byId("dialog-title");
    let shown;
    function showNames(ai) {
      if (shown === ai) return;
      shown = ai;
      const fullName = memberName(ai),
        suffix = ai.suffix;
      if (!suffix) {
        heading.removeAttribute("aria-label");
        heading.textContent = fullName;
      } else {
        heading.replaceChildren(element("span", fullName.slice(0, -suffix.length)), suffix);
        heading.setAttribute("aria-label", fullName);
      }
      showAIAction(disconnect, ai, false);
      if (call) showAIAction(call, ai, true);
    }
    showNames(member());
    const back = button("", () => menu(link.link_id), "tool");
    back.id = "menu-back";
    label(back, w.back);
    back.append(menuIcon());
    heading.before(back);
    state.updateOptions = () => {
      const here = allowed();
      if (here) showNames(member());
      for (const action of actions) action.disabled = !here || (action === call && !canRecall(r, current()));
    };
    back.focus();
  }

  // Loading a list must never replace a later prompt, or revive a closed one.
  async function openDevices() {
    const field = body.querySelector("input");
    if (!field || !(state.devices?.length > 1)) return;
    if (state.save?.disabled && body.contains(state.save)) return;
    const draft = field.value;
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
        setText(byId("dialog-title"), w.bad);
        body.append(button(w.retry, show, "primary"));
      }
    }
    await show();
  }

  function showPrivacy() {
    panel(
      w.privacy,
      ...[safari ? w.safari : w.local, w.guestKeep, w.metadata, w.server].map((text) => element("p", text)),
    );
    const account = element("p", w.afkPrivacy);
    state.updateOptions = () => {
      if (state.sign && !account.isConnected) body.append(account);
    };
    state.updateOptions();
    if (assets.comma) {
      const mark = {};
      setPrivacyMark(mark);
      const extra = element("div");
      extra.id = "privacy-comma";
      body.append(extra);
      const loadExtra = () => {
        extra.replaceChildren();
        loadComma().then(
          (m) => {
            if (!isPrivacyMark(mark) || !dialog.open) return;
            extra.replaceChildren(...m.commaPrivacyLines(lang).map((text) => element("p", text)));
          },
          () => {
            if (!isPrivacyMark(mark) || !dialog.open) return;
            const msg = element("p", tr5(commaPrivacyErr));
            msg.setAttribute("role", "alert");
            extra.replaceChildren(msg, button(w.retry, loadExtra));
          },
        );
      };
      loadExtra();
    }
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
    copyLocalAi,
    openAiSheet,
    handleCommaCallback,
    resumeComma,
    draftWarn,
    startSignIn,
    offerRefresh,
    incoming,
    pairPanel,
  };

  function copyLocalAi(replacing) {
    closePanel();
    if (replacing) {
      if (replacing.ok()) want(true, replacing.remove);
    } else fromWindow(true);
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

  async function openAiSheet(replacing = null) {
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
      module = await loadComma();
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
        return resumeComma();
      },
      () => {
        setCommaBack(null);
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

  function draftWarn(spot) {
    const other = spot && spot !== true && (spot !== state.fresh || state.current !== state.fresh);
    const p = element(
      "p",
      other ? tr5(hasDraftIn)(spot === state.fresh ? w.newChat : roomName(spot, w)) + w.signDraft : w.signDraft,
    );
    p.id = "sign-draft";
    p.setAttribute("role", "alert");
    if (other) {
      const go = button(tr5(goSee), () => {
        dismiss();
        select(spot);
        composer.focus({ preventScroll: true });
      });
      go.id = "sign-draft-go";
      p.append(" ", go);
    }
    return p;
  }

  function startSignIn(click) {
    if (
      !state.sign ||
      state.ring ||
      state.mode !== "ready" ||
      state.clearing ||
      state.joining ||
      (click && (!sign.isConnected || state.pair)) ||
      ["Going", "Back", "Rings"].includes(state.sign[0])
    )
      return false;
    // This click will navigate away. Keep unfinished work in its editor.
    const field = body.querySelector("input");
    const spot = draftSpot();
    const nameDirty = field && field.value !== state.name;
    if (spot || nameDirty) {
      if (dialog.open) {
        if (!byId("sign-draft")) {
          body.insertBefore(draftWarn(nameDirty && !spot ? null : spot), field ? sign : body.querySelector("button"));
        }
      } else tell(w.signDraft);
      return false;
    }
    beginPair({ t: "SignIn", a: [] });
    return true;
  }

  // Keep the open sheet and its history entry until the user decides.
  function offerRefresh(now) {
    const current = () => state.pair === now || state.devicePage === now;
    if (!current()) return;
    dialog.className = "";
    setText(byId("dialog-title"), state.devicePage ? w.devicesUpdate : w.pairUpdate);
    if (state.devicePage || now.login) {
      const warn = now.edited || unsent();
      const refresh = () => {
        if (!current()) return;
        if (!warn && unsent()) return offerRefresh(now);
        location.reload();
      };
      if (warn) {
        body.replaceChildren(element("p", w.refreshDraft));
        const cancel = button(w.cancel, now.back || dismiss);
        const choices = element("div", "", "choices");
        choices.append(cancel, answer(w.refresh, refresh, "danger", cancel));
        body.append(choices);
        dialog.className = "confirm";
        clicks.shown();
        quietFocus(cancel);
      } else body.replaceChildren(button(w.refresh, refresh, "primary"));
      return;
    }
    // Only a click may take a clean page to /pair automatically. A missing
    // file on /pair itself must not loop. Never put a scan back in the URL.
    if (unsent()) {
      const cancel = button(w.cancel, dismiss);
      panel(w.pairUpdate, element("p", w.pairDraft), cancel);
      cancel.focus();
    } else if (state.pairEntry === "PairScan") panel(w.pairAgain);
    else if (state.pairEntry === "menu") location.replace("/pair");
    else
      panel(
        w.pairUpdate,
        answer(
          w.refresh,
          () => {
            state.pairEntry = "menu";
            offerRefresh(now);
          },
          "primary",
        ),
      );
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
    if (now.t === "Phone") {
      panel(w.pairToPhone, element("p", w.phoneHow));
      dialog.className = "pair";
      return;
    }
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
      if (now.t === "SignIn" && state.signedIn) body.prepend(element("p", w.signedIn));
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
