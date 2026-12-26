import test from "node:test";
import assert from "node:assert/strict";
import { pairingInApp } from "./language.mjs";

test("only device pairing asks to leave an embedded browser", () => {
  for (const ua of ["MicroMessenger/8", "QQ/9", "Lark/10", "Weibo", "Feishu", "DingTalk/7",
    "AlipayClient/10", "Line/14", "FBAV/1", "FBAN/1", "Instagram", "(Linux; Android; wv)"]) {
    assert.equal(pairingInApp("/pair", ua), true, ua);
    assert.equal(pairingInApp("/join", ua), false, ua);
    assert.equal(pairingInApp("/", ua), false, ua);
  }
  for (const ua of ["MQQBrowser/13", "Mobile Safari/604", "Chrome/134", ""]) {
    assert.equal(pairingInApp("/pair", ua), false, ua);
  }
});
