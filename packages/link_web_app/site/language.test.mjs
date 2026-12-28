import test from "node:test";
import assert from "node:assert/strict";
import { deviceKind, pairingInApp } from "./language.mjs";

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

test("what a device can install does not depend on the size of its window", () => {
  const linux = "(X11; Linux x86_64) Chrome/146.0.0.0 Safari/537.36";
  const mac = "(Macintosh; Intel Mac OS X 10_15_7) Version/18.6 Safari/605.1.15";
  for (const [kind, name, ua, touch, platform, coarse] of [
    ["android", "a phone", "(Linux; Android 16; K) Chrome/146.0.0.0 Mobile Safari/537.36", 5, "Linux armv81", true],
    ["android", "a phone with a mouse", "(Linux; Android 16; K) Chrome/146.0.0.0 Mobile Safari/537.36", 5, "Linux armv81", false],
    ["android", "a chat app on a phone", "(Linux; Android 15; wv) Version/4.0 Chrome/138.0 Mobile Safari/537.36 MicroMessenger/8.0", 5, "Linux aarch64", true],
    ["android", "a phone or tablet that asks for the desktop page", linux, 5, "Linux armv81", true],
    ["computer", "Linux", linux, 0, "Linux x86_64", false],
    ["computer", "Linux on a laptop with a touch screen", linux, 10, "Linux x86_64", false],
    ["computer", "Windows", "(Windows NT 10.0; Win64; x64) Chrome/146.0.0.0 Safari/537.36", 0, "Win32", false],
    ["computer", "Windows on a tablet", "(Windows NT 10.0; Win64; x64) Chrome/146.0.0.0 Safari/537.36", 10, "Win32", true],
    ["computer", "a Mac", mac, 0, "MacIntel", false],
    ["ios", "an iPhone", "(iPhone; CPU iPhone OS 18_6 like Mac OS X) Version/18.6 Mobile/15E148 Safari/604.1", 5, "iPhone", true],
    ["ios", "a chat app on an iPhone", "(iPhone; CPU iPhone OS 18_6 like Mac OS X) Mobile/15E148 MicroMessenger/8.0", 5, "iPhone", true],
    ["ios", "an iPad with its own name", "(iPad; CPU OS 18_6 like Mac OS X) CriOS/146.0 Mobile/15E148 Safari/604.1", 5, "iPad", true],
    ["ios", "an iPad that says it is a Mac", mac, 5, "MacIntel", true],
    ["ios", "an iPad with a trackpad that says it is a Mac", mac, 5, "MacIntel", false],
  ]) {
    assert.equal(deviceKind(ua, touch, platform, coarse), kind, name);
  }
});
