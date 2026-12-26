export function clipboard(i18n) {
  const G = id => document.getElementById(id);
  const copyBarEl = G("copy-bar");
  const copyInputEl = G("copy-input");
  const copyBtnEl = G("copy-btn");
  const copyCloseEl = G("copy-close");
  const copyStatusEl = G("copy-status");

  copyBarEl.setAttribute("aria-label", i18n.copyRegionLabel);
  copyInputEl.setAttribute("aria-label", i18n.copyInputLabel);
  copyBtnEl.textContent = i18n.copyBtn;
  copyCloseEl.textContent = i18n.closeBtn;

  // ---- Manual-copy fallback bar + Safari-safe ClipboardItem promise ----

  let disabled = false;
  // One request owns both the gesture and any later fallback. A native
  // write already submitted to the browser cannot be recalled.
  let current = null;

  // The press can precede both startup and the browser's permission prompt.
  // Even the temporary selection for execCommand would end an IME session.
  let composing = false;
  const editor = G("ime");
  editor?.addEventListener("compositionstart", () => { composing = true; });
  editor?.addEventListener("compositionend", () => { composing = false; });

  function focusAtPress() {
    const origin = document.activeElement;
    const { value, selectionStart, selectionEnd, selectionDirection } = origin ?? {};
    function unchanged() {
      const active = document.activeElement;
      return !composing && (active === origin || active === document.body) && origin?.value === value &&
        origin?.selectionStart === selectionStart && origin?.selectionEnd === selectionEnd &&
        origin?.selectionDirection === selectionDirection;
    }
    return { origin, unchanged };
  }

  function settlePendingManualCopy(ok, restore = true) {
    if (!current?.manual) return;
    const { manual, origin } = current;
    current = null;
    const active = document.activeElement;
    copyBarEl.hidden = true;
    copyInputEl.value = "";
    manual(ok);
    if (restore && origin && copyBarEl.contains(active)) requestAnimationFrame(() => {
      if (!current && (document.activeElement === active || document.activeElement === document.body)) {
        origin.focus({ preventScroll: true });
      }
    });
  }

  function cancelArmedCopy() {
    if (!current?.reject) return;
    clearTimeout(current.timer);
    current.reject(new Error("copy cancelled"));
    current.resolve = current.reject = null;
  }

  function cancelCopies(lock = false) {
    disabled ||= lock;
    cancelArmedCopy();
    settlePendingManualCopy(false, false);
    current = null;
  }

  function armClipboardPromise(owner) {
    if (disabled || (owner && current?.owner === owner)) return;
    cancelCopies();
    const slot = current = { owner, focus: focusAtPress() };
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
    const blob = new Promise((resolve, reject) => {
      slot.resolve = resolve;
      slot.reject = reject;
    }).then(text => new Blob([text], { type: "text/plain" }));
    blob.catch(() => {});
    slot.timer = setTimeout(() => {
      if (current === slot) cancelArmedCopy();
    }, 15000);
    try {
      const item = new ClipboardItem({ "text/plain": blob });
      slot.writePromise = navigator.clipboard.write([item]);
      slot.writePromise.catch(() => {});
    } catch {
      if (current === slot) cancelArmedCopy();
    }
  }

  function execCommandCopyFallback(slot, text) {
    const ta = document.createElement("textarea");
    const previous = document.activeElement;
    try {
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.className = "ml-offscreen-copy";
      document.body.appendChild(ta);
      ta.select();
      const ok = current === slot && document.execCommand("copy");
      return !!ok;
    } catch {
      return false;
    } finally {
      ta.remove();
      if (current === slot) previous?.focus?.({ preventScroll: true });
    }
  }

  async function writeText(slot, text, focus) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    return current === slot && focus.unchanged() && execCommandCopyFallback(slot, text);
  }

  copyBtnEl.addEventListener("click", async () => {
    const slot = current;
    if (!slot?.manual || slot.retrying) return;
    slot.retrying = true;
    const focus = focusAtPress();
    // Retry the original text, even if the field normalized its line endings.
    const ok = await writeText(slot, slot.text, focus);
    if (current !== slot) return;
    slot.retrying = false;
    if (ok) return settlePendingManualCopy(true);
    copyStatusEl.textContent = i18n.copyFallback;
    if (!focus.unchanged()) return;
    try {
      copyInputEl.focus();
      if (current !== slot) return;
      copyInputEl.select();
      copyInputEl.scrollTop = 0;
    } catch {}
  });

  copyCloseEl.addEventListener("click", () => settlePendingManualCopy(false));
  copyBarEl.onkeydown = e => {
    if (e.key === "Escape") settlePendingManualCopy(false);
  };

  async function copy(text, owner, onManual) {
    if (!text || disabled) return false;
    if (!current || current.owner !== owner || current.started) {
      // A late invitation may never borrow a newer gesture. Direct copies
      // (e.g. a message) are new user actions in their own right.
      if (owner) return false;
      cancelCopies();
      current = {};
    }
    const slot = current;
    slot.started = true;
    const focus = slot.focus ?? focusAtPress();
    slot.focus = null;
    if (slot.resolve) {
      clearTimeout(slot.timer);
      slot.resolve(text);
      slot.resolve = slot.reject = null;
      try {
        await slot.writePromise;
        return current === slot;
      } catch {}
    }
    if (current !== slot) return false;
    const ok = await writeText(slot, text, focus);
    if (current !== slot) return false;
    if (ok) return true;
    return new Promise(resolve => {
      copyInputEl.value = text;
      copyStatusEl.textContent = i18n.copyReady;
      copyBarEl.hidden = false;
      slot.text = text;
      slot.manual = resolve;
      // Enter should retry the copy, never send a draft. Leave a new edit alone.
      if (focus.unchanged()) {
        slot.origin = focus.origin;
        copyBtnEl.focus();
      }
      if (current === slot) onManual?.();
    });
  }

  return { armClipboardPromise, cancelArmedCopy, cancelCopies, copy };
}
