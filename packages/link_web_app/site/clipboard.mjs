export function clipboard(i18n) {
  const G = id => document.getElementById(id);
  const copyBarEl = G("copy-bar");
  const copyInputEl = G("copy-input");
  const copyBtnEl = G("copy-btn");
  const copyCloseEl = G("copy-close");
  const copyStatusEl = G("copy-status");

  if (copyBarEl) copyBarEl.setAttribute("aria-label", i18n.copyRegionLabel);
  if (copyInputEl) copyInputEl.setAttribute("aria-label", i18n.copyInputLabel);
  if (copyStatusEl) copyStatusEl.textContent = i18n.copyReady;
  if (copyBtnEl) copyBtnEl.textContent = i18n.copyBtn;
  if (copyCloseEl) copyCloseEl.textContent = i18n.closeBtn;

  // ---- Manual-copy fallback bar + Safari-safe ClipboardItem promise ----

  let disabled = false;
  // One request owns both the gesture and any later fallback. A native
  // write already submitted to the browser cannot be recalled.
  let current = null;

  function settlePendingManualCopy(ok) {
    if (!current?.manual) return;
    const done = current.manual;
    current = null;
    hideManualCopyBar();
    done(ok);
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
    settlePendingManualCopy(false);
    current = null;
  }

  function armClipboardPromise(owner) {
    if (disabled || (owner && current?.owner === owner)) return;
    cancelCopies();
    const slot = current = { owner };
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

  function showManualCopyBar(text) {
    if (!copyBarEl || !copyInputEl) return false;
    copyInputEl.value = text;
    if (copyStatusEl) copyStatusEl.textContent = i18n.copyReady;
    copyBarEl.hidden = false;
    return true;
  }

  function hideManualCopyBar() {
    if (!copyBarEl) return;
    copyBarEl.hidden = true;
    copyInputEl.value = "";
  }

  async function writeText(slot, text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    return current === slot && execCommandCopyFallback(slot, text);
  }

  copyBtnEl?.addEventListener("click", async () => {
    const slot = current;
    if (!slot?.manual || slot.retrying) return;
    const val = copyInputEl.value;
    if (!val) return settlePendingManualCopy(false);
    slot.retrying = true;
    const ok = await writeText(slot, val);
    if (current !== slot) return;
    slot.retrying = false;
    if (ok) return settlePendingManualCopy(true);
    if (copyStatusEl) copyStatusEl.textContent = i18n.copyFallback;
    try {
      copyInputEl.focus();
      if (current === slot) copyInputEl.select();
    } catch {}
  });

  copyCloseEl?.addEventListener("click", () => {
    settlePendingManualCopy(false);
  });

  async function copy(text, owner) {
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
    const ok = await writeText(slot, text);
    if (current !== slot) return false;
    if (ok) return true;
    if (!showManualCopyBar(text)) return false;
    return new Promise(resolve => { slot.manual = resolve; });
  }

  return { armClipboardPromise, cancelArmedCopy, cancelCopies, copy };
}
