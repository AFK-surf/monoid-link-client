// Messages are data. No HTML, images or other resources. The only navigation
// we create is an explicit, validated web link opened by the reader.
export function webLink(raw) {
  if (!/^https?:\/\/[^/?#]/i.test(raw) || /[\s\\\x00-\x1f\x7f<>"`]/.test(raw)) return;
  try {
    const url = new URL(raw);
    if (!url.username && !url.password) return url.href;
  } catch {
    // Keep malformed links as ordinary selectable text.
  }
}

function add(parent, tag, text) {
  const child = document.createElement(tag);
  if (text !== undefined) child.textContent = text;
  parent.append(child);
  return child;
}

const bare = /https?:\/\/[^\s<>"`]+/gi;
const rich = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|!?\[([^[\]\n]+)\]\(([^()\n]+)\)|https?:\/\/[^\s<>"`]+/gi;

function bareAddress(token) {
  let end = token.length;
  while (end && ".,!?:;，。！、？：；）)]".includes(token[end - 1])) end--;
  return token.slice(0, end);
}

export function inline(parent, text, markdown = false) {
  let at = 0;
  for (const match of text.matchAll(markdown ? rich : bare)) {
    const [token, code, bold, italic, label, target] = match;
    if (match.index > at) parent.append(text.slice(at, match.index));
    at = match.index + token.length;
    if (code) add(parent, "code", code);
    else if (bold) add(parent, "strong", bold);
    else if (italic) add(parent, "em", italic);
    else {
      const raw = target ?? bareAddress(token);
      const href = webLink(raw);
      if (!href || token.startsWith("!")) parent.append(token);
      else {
        const a = add(parent, "a", label ?? raw);
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        if (!target) at -= token.length - raw.length;
      }
    }
  }
  if (at < text.length) parent.append(text.slice(at));
}

function cells(line) {
  return line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
}

// Only recognize blocks whose entire structure we can display. Unknown
// syntax, including raw tags, remains text.
export function markdown(parent, body, copyButton) {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  let group;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      group = null;
    } else if (line.startsWith("```")) {
      const start = ++i;
      while (i < lines.length && !lines[i].startsWith("```")) i++;
      const text = lines.slice(start, i).join("\n");
      const box = add(parent, "div");
      box.className = "msg-code";
      box.append(copyButton(text));
      add(add(box, "pre"), "code", text);
      group = null;
    } else if (line.includes("|") && lines[i + 1]?.includes("|") &&
        cells(lines[i + 1]).every(cell => /^:?-{3,}:?$/.test(cell))) {
      const wrap = add(parent, "div");
      wrap.className = "msg-table";
      const table = add(wrap, "table");
      const row = (s, tag) => {
        const tr = add(table, "tr");
        for (const part of cells(s)) inline(add(tr, tag), part, true);
      };
      row(line, "th");
      i++;
      while (lines[i + 1]?.includes("|")) row(lines[++i], "td");
      group = null;
    } else {
      const heading = /^(#{1,6})\s+(.+)$/.exec(line);
      const item = /^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/.exec(line);
      if (heading) {
        inline(add(parent, "h" + Math.min(6, heading[1].length + 2)), heading[2], true);
        group = null;
      } else if (item) {
        const tag = item[1] ? "ul" : "ol";
        if (group?.localName !== tag) {
          group = add(parent, tag);
          if (item[2]) group.setAttribute("start", item[2]);
        }
        inline(add(group, "li"), item[3], true);
      } else {
        const tag = line.startsWith("> ") ? "blockquote" : "p";
        if (group?.localName !== tag) group = add(parent, tag);
        else group.append("\n");
        inline(group, tag === "p" ? line : line.slice(2), true);
      }
    }
  }
}
