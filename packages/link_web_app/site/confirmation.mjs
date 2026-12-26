// The panel survives when a warning replaces the button under the pointer.
// Record clicks as they bubble up, after the new button has checked the last
// one. Include blocked clicks so a third tap cannot confirm either.
export function trackClicks(panel) {
  let last, shown = 0;
  panel.addEventListener("click", e => {
    last = e.detail && { x: e.clientX, y: e.clientY, at: e.timeStamp };
  });
  return {
    // A server reply may replace the warning long after the first click.
    shown() { shown = performance.now(); },
    repeated(e) {
      // A new button can reset the click count. Allow for touch adjustment
      // within half a 44px target. Keyboard and assistive clicks have count 0.
      return e.detail > 1 || (e.detail && last && e.timeStamp - Math.max(last.at, shown) < 500 &&
        Math.hypot(e.clientX - last.x, e.clientY - last.y) <= 22);
    },
  };
}
