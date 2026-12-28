import { inAppBrowser, ios } from "./language.mjs";
import { siteWords } from "./site-words.mjs";

// A regular browser can give the download its own tab. In a web view even
// target=_blank can replace the conversation, losing an unfinished message.
export function appLinks(url, lang, w) {
  if (!url || ios(navigator.userAgent, navigator.maxTouchPoints, navigator.platform)) return null;
  const embedded = inAppBrowser(navigator.userAgent);
  function enable(link) {
    link.hidden = false;
    if (embedded) {
      // No link target to follow by long press, middle click or Open Link.
      const button = document.createElement("button");
      button.id = link.id;
      button.className = link.className;
      button.textContent = link.textContent;
      button.setAttribute("aria-haspopup", "dialog");
      button.onclick = offer;
      link.replaceWith(button);
      return button;
    }
    link.href = url;
    link.target = "_blank";
    link.rel = "opener";
    return link;
  }
  function offer(e) {
    const words = siteWords(lang);
    const dialog = document.createElement("dialog");
    dialog.id = "app-address";
    dialog.setAttribute("aria-labelledby", "address-label");
    const label = document.createElement("label");
    label.id = "address-label";
    label.textContent = words.openInBrowser;
    const field = document.createElement("input");
    field.setAttribute("aria-labelledby", label.id);
    field.readOnly = true;
    field.value = "https://monoid.link/app";
    field.onfocus = () => field.select();
    const copy = document.createElement("button"), close = document.createElement("button");
    close.textContent = w.close;
    close.onclick = () => dialog.close();
    copy.textContent = w.copy;
    copy.setAttribute("aria-live", "polite");
    copy.onclick = async () => {
      try {
        await navigator.clipboard.writeText(field.value);
        copy.textContent = words.addressCopied;
      } catch {
        // Leave the whole address selected for the system Copy action.
        if (!dialog.open) return;
        field.focus();
        field.select();
        copy.textContent = w.tryAgain;
      }
    };
    dialog.append(label, field, close, copy);
    dialog.onclose = () => dialog.remove();
    // In Me or the list a page-level copy bar would be inert behind the sheet.
    (e.currentTarget.closest("dialog") || document.body).append(dialog);
    dialog.showModal();
  }
  return enable;
}
