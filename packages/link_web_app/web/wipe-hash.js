// Runs synchronously in <head> before the app starts.
// Reads `#<S>`, stores it in memory only, and immediately removes both `?query` and `#hash` from the address bar.
(function () {
  var raw = location.hash || "";
  if (raw.charAt(0) === "#" && raw.length > 1) {
    window.__mlPendingHash = raw.slice(1);
    document.documentElement.classList.add("joining");
  }
  if (raw.length > 0 || (location.search && location.search.length > 0)) {
    try {
      history.replaceState(null, "", location.pathname);
    } catch (_) {}
  }
  // A fetch preload can still be in flight when WebKit starts a second request.
  // Share the actual response with boot.mjs, including a failure before the module loads.
  var url = new URL("link_web_app.wasm", document.currentScript.src);
  window.__mlWasmRequest = fetch(url, { credentials: "same-origin" });
  window.__mlWasmRequest.catch(function () {});
})();
