export function detectOpenedInSafari() {
  const ua = String(navigator.userAgent || "");
  const plat = String(navigator.platform || "");
  const touch = Number(navigator.maxTouchPoints || 0);
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  if ((/Macintosh/i.test(ua) || /Mac/i.test(plat)) && touch > 1) return true;
  return /Safari\//i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|Edg\/|OPR\/|Opera|Firefox|DuckDuckGo/i.test(ua);
}
