// Minimal, privacy-free startup layout hint for returning users.
// Stores only two 0/1 flags and an optional avatar index (0..11) so the first
// paint matches the settled app shell without flashing wrong chrome or avatars.
const KEY = "ml_web_layout";

export function readLayoutHint() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const avatar =
      Number.isInteger(parsed.avatar) && parsed.avatar >= 0 && parsed.avatar < 12 ? parsed.avatar : undefined;
    return {
      hasRooms: parsed.hasRooms === 1,
      collapsed: parsed.collapsed === 1,
      avatar,
    };
  } catch {
    return null;
  }
}

export function writeLayoutHint(hasRooms, collapsed, avatar) {
  try {
    const next = {
      hasRooms: hasRooms ? 1 : 0,
      collapsed: collapsed ? 1 : 0,
    };
    if (Number.isInteger(avatar) && avatar >= 0 && avatar < 12) next.avatar = avatar;
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
}

export function clearLayoutHint() {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
