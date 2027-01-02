// Only the chosen preset number is stored. Peer identities never leave the chat.
const key = "monoid.link.avatar.v1";
export const avatarCount = 12;

export function avatarFor(id) {
  let n = 0;
  for (const c of id) n = (31 * n + c.codePointAt(0)) >>> 0;
  return n % avatarCount;
}

export function chosenAvatar() {
  try {
    const value = localStorage.getItem(key);
    if (/^(?:[0-9]|1[01])$/.test(value)) return Number(value);
  } catch {} // Storage can be unavailable in a private window.
}

export function saveAvatar(index) {
  try {
    if (index == null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(index));
  } catch {} // The choice still applies to this page.
}

export function avatar(index, src = new URL("./avatars/" + index + ".webp", import.meta.url).href) {
  const node = document.createElement("img");
  node.className = "face";
  node.alt = "";
  node.decoding = "async";
  node.draggable = false;
  node.src = src;
  return node;
}

function svgNode(tag, attributes) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function icon(d) {
  const node = svgNode("svg", { viewBox: "0 0 24 24", class: "glyph", "aria-hidden": true });
  node.append(svgNode("path", { d }));
  return node;
}

export const ROBOT_D = "M12 7V3m-1 0h2M7 7h10q4 0 4 4v6q0 4-4 4H7q-4 0-4-4v-6q0-4 4-4ZM9 13v2m6-2v2M1 13v2m22-2v2";

export function robot() {
  return icon(ROBOT_D);
}
