// Keyed Preact + @preact/signals-core renderer for the sidebar room list (#rooms).
import { Fragment, effect, h, render, signal } from "./ui-runtime.mjs";

const TRASH_D =
  "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3";
const avatarFaces = new WeakMap();

function RemovedBody({ notice, w }) {
  const by = notice.by?.trim() || "";
  const [before, after] = by ? w.removedBy.split("{}") : ["", ""];
  return (
    <Fragment>
      <h1>{w.removedHere}</h1>
      <p id="removed-detail">
        {by ? (
          <Fragment>
            {before}
            <bdi>{by}</bdi>
            {after}
            {"\n"}
          </Fragment>
        ) : null}
        {w.removedElsewhere}
        {notice.kept ? "\n" + w.keptHere : null}
      </p>
    </Fragment>
  );
}

export function renderRemoved(notice, w, prev) {
  if (!notice) {
    if (prev) render(null, prev);
    prev?.remove();
    return null;
  }
  const el = prev || Object.assign(document.createElement("section"), { id: "removed-here" });
  el.setAttribute("role", "status");
  render(<RemovedBody notice={notice} w={w} />, el);
  return el;
}

export function mountRooms({ root, w, makeAvatar, onSelect, onDelete }) {
  const stateSig = signal({ items: [], removed: null });
  const setAvatar = (slot, face) => {
    if (!slot || avatarFaces.get(slot) === face) return;
    avatarFaces.set(slot, face);
    slot.replaceChildren(makeAvatar(face));
  };
  const stop = effect(() => {
    const { items, removed } = stateSig.value;
    render(
      <Fragment>
        {removed ? (
          <section id="removed-here" role="status">
            <RemovedBody notice={removed} w={w} />
          </section>
        ) : null}
        {items.map((item) => {
          const { room, name, present, active, current, desc, preview, face } = item;
          return (
            <div class="room-item" key={room.id}>
              <button
                class="room-row"
                aria-current={current ? "" : null}
                aria-label={name}
                aria-description={desc || null}
                onClick={() => onSelect(room)}
              >
                <span class={present ? "room-avatar present" : "room-avatar"} ref={(s) => setAvatar(s, face)} />
                <span>{name}</span>
                <i class="activity" role="status" aria-label={w.activity} hidden={!active} />
                <small>{preview}</small>
              </button>
              <button class="room-del" aria-label={w.deleteChat} title={w.deleteChat} onClick={() => onDelete(room)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={TRASH_D} />
                </svg>
              </button>
            </div>
          );
        })}
      </Fragment>,
      root,
    );
  });
  return {
    update(items, removed) {
      stateSig.value = { items, removed };
    },
    clear() {
      stateSig.value = { items: [], removed: null };
    },
    unmount() {
      stop();
      render(null, root);
    },
  };
}
