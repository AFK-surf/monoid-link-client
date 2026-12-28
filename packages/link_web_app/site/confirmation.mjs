// A new button can reset the browser's click count. Allow for touch
// adjustment within half a 44px target.
export function nearTap(e, last, shown = 0) {
  return last && e.timeStamp - Math.max(last.at, shown) < 500 &&
    Math.hypot(e.clientX - last.x, e.clientY - last.y) <= 22;
}

// The panel survives when a warning replaces the button under the pointer.
// Record clicks as they bubble up, after the new button has checked the last
// one. Include blocked clicks so a third tap cannot confirm either.
export function trackClicks(panel) {
  // A phone can send both mousedown and click to a different button after
  // touchend. Keep the new question's focus and require a fresh press on it.
  // The editor can already be under a finger before this script loads.
  // Only accept a pointer click that started here, on this same button
  // (null for the backdrop). No pointerdown is distinct from the backdrop.
  let pressed, space;
  function start(target) {
    if (panel.contains(target)) pressed = target.closest("button");
  }
  panel.addEventListener("pointerdown", e => {
    if (e.isPrimary) start(e.target);
  }, true);
  panel.addEventListener("pointercancel", e => {
    if (e.isPrimary) pressed = undefined;
  });
  function checkPress(e) {
    // A touch click can also have count zero. Keyboard and assistive
    // activation have neither a pointer type nor a click count.
    if (!e.pointerType && !e.detail) return;
    if (pressed !== e.target.closest("button")) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    if (e.type === "click") pressed = undefined;
  }
  panel.addEventListener("mousedown", checkPress, true);
  panel.addEventListener("click", checkPress, true);
  // Space activates a button on release. Only the original press counts,
  // even when a held key repeats after the new question appears.
  panel.addEventListener("keydown", e => {
    if (e.key === " " && !e.repeat) space = e.target;
  }, true);
  panel.addEventListener("keyup", e => {
    if (e.key !== " ") return;
    if (e.target.matches("button") && space !== e.target) e.preventDefault();
    space = undefined;
  });
  let last, shown = 0;
  panel.addEventListener("click", e => {
    last = e.detail && { x: e.clientX, y: e.clientY, at: e.timeStamp };
  });
  return {
    // When the page was a snapshot the press belonged to the document.
    start,
    // Reset on opening, since a queued close event can arrive too late.
    reset() {
      last = undefined;
      shown = 0;
      pressed = space = undefined;
    },
    // Close and the backdrop can be the same targets across questions.
    // Invalidate held presses but keep the last click for repeated taps.
    shown() {
      pressed = space = undefined;
      shown = performance.now();
    },
    repeated(e) {
      // Keyboard and assistive clicks have count 0.
      return e.detail > 1 || (e.detail && nearTap(e, last, shown));
    },
  };
}
