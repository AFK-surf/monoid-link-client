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

export const bare = /https?:\/\/[^\s<>"`]+/gi;
export const rich = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|!?\[([^[\]\n]+)\]\(([^()\n]+)\)|https?:\/\/[^\s<>"`]+/gi;

export function bareAddress(token) {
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

export function cells(line) {
  return line.trim().replace(/^\||\|$/g, "").split("|").map(cell => cell.trim());
}

export function tableRule(header, rule) {
  if (!header.includes("|") || !rule?.includes("|")) return;
  const parts = cells(rule);
  if (parts.every(cell => /^:?-{3,}:?$/.test(cell))) return parts;
}

export function alignment(rule) {
  if (rule.startsWith(":")) return rule.endsWith(":") ? "center" : "left";
  return rule.endsWith(":") ? "right" : "";
}

// The list shows the lead-in to a table or code block. When the block is
// the whole reply, use its column names or literal code instead.
export function replyPreview(text) {
  if (text.includes("|") || text.includes("```")) {
    const lines = text.split(/\r\n?|\n/);
    for (const [i, line] of lines.entries()) {
      const code = line.startsWith("```");
      if (!code && !tableRule(line, lines[i + 1])) continue;
      const lead = lines.slice(0, i).join("\n").trim();
      if (!lead && code) {
        let end = i + 1;
        while (end < lines.length && !lines[end].startsWith("```")) end++;
        return lines.slice(i + 1, end).join("\n");
      }
      text = lead || cells(line).filter(Boolean).join(" · ");
      break;
    }
  }
  return text.replace(/^(?:#{1,6}|[-+*>])[ \t]+(?=\S)/gm, "").replace(rich, (token, code, bold, italic, label, target) =>
    code || bold || italic || (label && !token.startsWith("!") && webLink(target) ? label : token));
}

// Only recognize blocks whose entire structure we can display. Unknown
// syntax, including raw tags, remains text.
export function markdown(parent, body, copyButton) {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  let group;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const rule = tableRule(line, lines[i + 1]);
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
    } else if (rule) {
      const align = rule.map(alignment);
      const wrap = add(parent, "div");
      wrap.className = "msg-table";
      const table = add(wrap, "table");
      const row = (s, tag) => {
        const tr = add(table, "tr");
        for (const [j, part] of cells(s).entries()) {
          const cell = add(tr, tag);
          if (align[j]) cell.style.textAlign = align[j];
          inline(cell, part, true);
        }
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
