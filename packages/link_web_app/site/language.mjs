function ios(ua, touch, platform) {
  return /iPhone|iPad|iPod/i.test(ua) || (touch > 1 && (/Macintosh/i.test(ua) || /Mac/i.test(platform)));
}

export function detectOpenedInSafari() {
  const ua = String(navigator.userAgent || "");
  if (ios(ua, navigator.maxTouchPoints, navigator.platform)) return true;
  return /Safari\//i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|Edg\/|OPR\/|Opera|Firefox|DuckDuckGo/i.test(ua);
}

// An app's embedded browser has its own storage. Ask for the system browser
// only when linking devices. Ordinary chat invitations work in the app.
export function pairingInApp(path, ua, touch, platform) {
  if (path !== "/pair") return false;
  if (ios(ua, touch, platform) && !/Safari\//i.test(ua)) return true;
  return /MicroMessenger\/|\bQQ\/|Weibo|\bLark\/|Feishu|DingTalk\/|AlipayClient\/|AliApp\(|\bLine\/|FBA[NV]\/|Instagram|; wv\)/i.test(ua);
}
