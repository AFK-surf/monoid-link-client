import assert from "node:assert/strict";
import { test } from "node:test";
import { deviceName } from "./device.mjs";

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/";
const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ";
const android = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) ";
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ";

test("a device is called what people call it", () => {
  for (const [name, userAgent, maxTouchPoints = 0] of [
    ["Windows · Chrome", windows + "Chrome/143.0.0.0 Safari/537.36"],
    ["Windows · Edge", windows + "Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0"],
    ["Windows · Opera", windows + "Chrome/141.0.0.0 Safari/537.36 OPR/125.0.0.0"],
    ["Windows · Firefox", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0"],
    ["Mac · Chrome", mac + "537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"],
    ["Mac · Safari", mac + "605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15"],
    ["iPad · Safari", mac + "605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15", 5],
    ["iPhone · Safari", iphone + "Version/26.1 Mobile/15E148 Safari/604.1", 5],
    ["iPhone · Chrome", iphone + "CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1", 5],
    ["iPhone · Edge", iphone + "Version/18.0 EdgiOS/143.0.3650.45 Mobile/15E148 Safari/604.1", 5],
    ["Android · Chrome", android + "Chrome/143.0.0.0 Mobile Safari/537.36", 5],
    ["Android · Samsung Internet", android + "SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36", 5],
    ["Android · Firefox", "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0", 5],
    ["ChromeOS · Chrome", "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"],
    ["Linux · Chrome", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36"],
    // One that is not known says so after the words of Chrome or Safari: it is not called by theirs.
    ["Android", android + "Version/4.0 Chrome/135.0.0.0 Mobile Safari/537.36 XiaoMi/MiuiBrowser/20.7.21117", 5],
    ["HarmonyOS", "Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 ArkWeb/6.0.0 Mobile", 5],
    ["iPhone", iphone + "Mobile/15E148 MicroMessenger/8.0.66(0x18004233) NetType/WIFI Language/zh_CN", 5],
    ["", ""],
  ]) {
    assert.equal(deviceName({ userAgent, maxTouchPoints }), name, userAgent);
    // (as much as one device takes of another's name)
    assert.ok(Buffer.byteLength(name) <= 40);
  }
});
