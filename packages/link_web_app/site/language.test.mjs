import test from "node:test";
import assert from "node:assert/strict";
import { pairingInApp } from "./language.mjs";

test("only device pairing asks to leave an embedded browser", () => {
  for (const ua of ["MicroMessenger/8", "QQ/9", "Lark/10", "Weibo", "Feishu", "DingTalk/7",
    "AlipayClient/10", "AliApp(TB/10) Safari/604", "Line/14", "FBAV/1", "FBAN/1", "Instagram",
    "(Linux; Android; wv)", "(iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Mobile/15E148",
    "(iPad; CPU OS 16_1) AppleWebKit/605.1.15 Mobile/15E148"]) {
    assert.equal(pairingInApp("/pair", ua), true, ua);
    assert.equal(pairingInApp("/join", ua), false, ua);
    assert.equal(pairingInApp("/", ua), false, ua);
  }
  for (const ua of ["MQQBrowser/13", "Mobile Safari/604", "Chrome/134", "",
    "(iPhone) Version/17.0 Mobile/15E148 Safari/604.1", "(iPad) CriOS/134 Mobile/15E148 Safari/604.1"]) {
    assert.equal(pairingInApp("/pair", ua), false, ua);
  }
  assert.equal(pairingInApp("/pair", "(Macintosh) AppleWebKit/605.1.15", 5), true);
  assert.equal(pairingInApp("/pair", "(Macintosh) AppleWebKit/605.1.15", 0), false);
  assert.equal(pairingInApp("/pair", "AppleWebKit/605.1.15", 5, "MacIntel"), true);
  assert.equal(pairingInApp("/pair", "AppleWebKit/605.1.15 Safari/604", 5, "MacIntel"), false);
  assert.equal(pairingInApp("/join", "(Macintosh) AppleWebKit/605.1.15", 5), false);
});
