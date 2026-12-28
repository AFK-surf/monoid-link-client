function ios(ua, touch, platform) {
  return /iPhone|iPad|iPod/i.test(ua) || (touch > 1 && (/Macintosh/i.test(ua) || /Mac/i.test(platform)));
}

// What a download page can offer. The window says nothing about it: a phone
// lies on its side, and a computer can have a window as narrow as a phone.
export function deviceKind(ua, touch, platform, coarse) {
  if (ios(ua, touch, platform)) return "ios";
  // Asked for the desktop page, as large tablets do by themselves, Android says
  // just Linux. Only a computer has a pointer that is finer than a finger.
  return /Android/i.test(ua) || (coarse && /Linux/i.test(ua)) ? "android" : "computer";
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
