// Runs synchronously in <head> before any module, font, stylesheet, or Wasm fetch starts.
// Reads `#<S>`, stores it in memory only, and immediately removes both `?query` and `#hash` from the address bar.
(function () {
  var raw = location.hash || "";
  if (raw.charAt(0) === "#" && raw.length > 1) {
    window.__mlPendingHash = raw.slice(1);
  }
  if (raw.length > 0 || (location.search && location.search.length > 0)) {
    try {
      history.replaceState(null, "", location.pathname);
    } catch (_) {}
  }
})();
