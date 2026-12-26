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
  let armedCopy = null;
  let pendingManualCopy = null;

  function settlePendingManualCopy(ok) {
    if (!pendingManualCopy) return;
    const done = pendingManualCopy;
    pendingManualCopy = null;
    hideManualCopyBar();
    done(!!ok);
  }

  function cancelArmedCopy() {
    if (!armedCopy) return;
    const old = armedCopy;
    armedCopy = null;
    if (old.timer) clearTimeout(old.timer);
    if (!old.settled) {
      old.settled = true;
      old.reject(new Error("copy cancelled"));
    }
  }

  function armClipboardPromise() {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return;
    cancelArmedCopy();
    let resolveFn = null;
    let rejectFn = null;
    const textPromise = new Promise((res, rej) => {
      resolveFn = res;
      rejectFn = rej;
    });
    const slot = {
      settled: false,
      resolve: resolveFn,
      reject: rejectFn,
      writePromise: null,
      timer: 0,
    };
    slot.timer = setTimeout(() => {
      if (armedCopy === slot) cancelArmedCopy();
    }, 15000);
    try {
      const blob = textPromise.then(t => new Blob([t], { type: "text/plain" }));
      blob.catch(() => {});
      const item = new ClipboardItem({ "text/plain": blob });
      slot.writePromise = navigator.clipboard.write([item]);
      slot.writePromise.catch(() => {});
      armedCopy = slot;
    } catch {
      slot.reject(new Error("copy unavailable"));
      clearTimeout(slot.timer);
      armedCopy = null;
    }
  }

  function execCommandCopyFallback(text) {
    const ta = document.createElement("textarea");
    const previous = document.activeElement;
    try {
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.className = "ml-offscreen-copy";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      return !!ok;
    } catch {
      return false;
    } finally {
      ta.remove();
      previous?.focus?.({ preventScroll: true });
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

  copyBtnEl?.addEventListener("click", async () => {
    const val = copyInputEl?.value || "";
    if (!val) {
      settlePendingManualCopy(false);
      return;
    }
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(val);
        ok = true;
      }
    } catch {}
    if (!ok) ok = execCommandCopyFallback(val);
    if (ok) {
      settlePendingManualCopy(true);
      return;
    }
    if (copyStatusEl) {
      copyStatusEl.textContent = i18n.copyFallback;
    }
    if (copyInputEl) {
      try {
        copyInputEl.focus();
        copyInputEl.select();
      } catch {}
    }
  });

  copyCloseEl?.addEventListener("click", () => {
    settlePendingManualCopy(false);
  });

  async function copy(text) {
    if (!text || disabled) return false;
    if (armedCopy && !armedCopy.settled) {
      const slot = armedCopy;
      armedCopy = null;
      if (slot.timer) clearTimeout(slot.timer);
      slot.settled = true;
      slot.resolve(text);
      try {
        await slot.writePromise;
        return true;
      } catch {}
    }
    if (disabled) return false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    if (disabled) return false;
    if (execCommandCopyFallback(text)) {
      return true;
    }
    if (pendingManualCopy) {
      const prev = pendingManualCopy;
      pendingManualCopy = null;
      prev(false);
    }
    if (!showManualCopyBar(text)) return false;
    return new Promise((resolve) => {
      pendingManualCopy = resolve;
    });
  }

  function cancelCopies(lock = false) {
    disabled ||= lock;
    cancelArmedCopy();
    settlePendingManualCopy(false);
  }

  return { armClipboardPromise, cancelArmedCopy, cancelCopies, copy };
}
