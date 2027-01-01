// The way from the chat to the app, and the page it leads to. Both come from their sources as they are once an app is out,
// so this needs neither a second build nor an app.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import worker from "../../worker/src/index.ts";
import { downloadPage } from "../../download-page.mjs";
import { chatWords } from "../chat-words.mjs";
import { downloadWords } from "../download-words.mjs";
import { locales } from "../locale.mjs";
import { chat } from "./chat-harness.mjs";
import { browser } from "./chrome.mjs";

test("Me leads to the app only once there is one", { timeout: 30000 }, async t => {
  const { mount, emit, run, read, tap } = await chat(t);
  for (const lang of locales) {
    const words = chatWords(lang);
    for (const assets of [{}, { app: "/app" }]) {
      await mount({ lang, assets });
      await emit("Pair", "Off");
      await run("chat.ready()");
      await tap("#app-me");
      await tap("#account-privacy");
      assert.equal(await read('document.querySelector("#save-name").innerText'), words.save, lang);
      assert.equal(await read('document.querySelector("#dialog-body .account-group").hidden'), !assets.app, lang);
      assert.deepEqual(await read('[...document.querySelectorAll("#dialog-body .account-group > :is(button, a):not([hidden])")].map(row => row.innerText)'),
        assets.app ? [words.download] : [], lang);
      assert.equal(await read('document.querySelector("#account-info").innerText'), words.privacy, lang);
    }
  }
});

for (const [width, height, touch] of [[390, 844, true], [568, 320, true], [844, 390, true], [1280, 820, false]]) {
  test(`the way to the app is one more row of Me, and what was typed stays, at ${width}x${height}`, { timeout: 30000 }, async t => {
    const { mount, emit, run, read, tap, type, key, cdp } = await chat(t);
    const press = selector => tap(selector, null, null, touch);
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch });
    await mount({ width, lang: "en", assets: { app: "/app" } });
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: touch, deviceScaleFactor: 3 });
    await emit("SignIn", "In", "", false);
    await emit("Pair", "Off");
    await run("chat.ready()");
    await press("#ime");
    await type("Friday afternoon");
    await press("#app-me");
    await press("#dialog-body input");
    await type("Lin");
    await read('document.querySelector("#account-privacy").scrollIntoView({ block: "nearest" })');
    await press("#account-privacy");
    if (!touch) await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });

    const look = selector => read(`(() => {
      const row = document.querySelector(${JSON.stringify(selector)});
      const { left, width, height } = row.getBoundingClientRect(), style = getComputedStyle(row);
      return [left, width, height, ...["display", "font", "color", "backgroundColor", "padding", "borderRadius",
        "justifyContent", "textAlign", "textDecorationLine", "cursor", "touchAction"].map(key => style[key])];
    })()`);
    const link = await look("#get-app");
    assert.deepEqual(link, await look("#account-pair"));
    if (touch) assert(link[2] >= 44, "a finger needs 44 pixels, not " + link[2]);

    // A real second tab would leave this one without frames. See what the link does, then keep it from opening.
    await read(`window.went = [];
      addEventListener("click", e => {
        const link = e.target.closest("a");
        if (!link) return;
        went.push([link.getAttribute("href"), link.target, link.rel, e.defaultPrevented]);
        e.preventDefault();
      })`);
    const sent = await read("sent.length");
    await read('document.querySelector("#get-app").scrollIntoView({ block: "nearest" })');
    await press("#get-app");
    await read('document.querySelector("#get-app").focus()');
    await key("Enter", 13);
    assert.deepEqual(await read("went"), Array(2).fill(["/app", "_blank", "opener", false]), "by hand and by keyboard");
    assert.deepEqual(await read(`[document.activeElement.id, document.querySelector("#chat-dialog").open,
      document.querySelector("#dialog-body input").value, editor.value, sent.length]`),
      ["get-app", true, "Lin", "Friday afternoon", sent]);
    assert(!await read('performance.getEntriesByType("resource").some(({ name }) => /download|app-code/.test(name))'),
      "the chat loads nothing of the page");
  });
}

const app = { version: "0.1.0", build: 7, file: "/app/monoid-link-0.1.0.apk" };
const folder = "/assets/0123456789abcdef/";
const source = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
// The page as it is built. Only its script is still in the parts it is written in.
const html = release => downloadPage(source("download.html"), release, Object.fromEntries(
  ["app-code.svg", "boot.css", "download.css", "download.js", "favicon.svg"].map(name => [name, folder + name]),
)).replace('download.js" defer', 'download.js" type="module"');
const square = '<svg xmlns="http://www.w3.org/2000/svg" width="33" height="33"><path d="M0 0h33v33H0z"/></svg>';

const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0";
const safari = "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6";
const linux = `Mozilla/5.0 (X11; Linux x86_64) ${chrome} Safari/537.36`;
const mac = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${safari} Safari/605.1.15`;
const devices = {
  android: { userAgent: `Mozilla/5.0 (Linux; Android 16; K) ${chrome} Mobile Safari/537.36`, platform: "Linux armv81", touch: true, width: 390 },
  computer: { userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36`, platform: "Win32", touch: false, width: 1280 },
  ios: { userAgent: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ${safari} Mobile/15E148 Safari/604.1`, platform: "iPhone", touch: true, width: 390 },
};
const inside = { ...devices.android, userAgent: devices.android.userAgent + " MicroMessenger/8.0" };

test("Me skips the Android download on an iPhone or iPad, including one asking for the desktop site", { timeout: 30000 }, async t => {
  const { cdp, mount, emit, run, tap, read } = await chat(t);
  for (const [name, device, show] of [
    ["iPhone", devices.ios, false],
    ["iPad", { userAgent: mac, platform: "MacIntel", touch: true, width: 1024 }, false],
    ["Mac", { userAgent: mac, platform: "MacIntel", touch: false, width: 1024 }, true],
    ["Android", inside, true],
  ]) {
    const { userAgent, platform, touch, width } = device;
    await cdp("Network.setUserAgentOverride", { userAgent, platform });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
    await mount({ width, assets: { app: "/app" } });
    await emit("Pair", "Off");
    await run("chat.ready()");
    await tap("#app-me");
    await tap("#account-privacy");
    assert.deepEqual(await read('[document.querySelector("#chat-dialog").open, !!document.getElementById("get-app")]'), [true, show], name);
  }
});

// Each combination opens the site and then the chat list in a fresh document.
// Give each device its own test so all languages run even on a busy machine.
for (const [{ userAgent, platform, touch, width }, available, show] of [
  [devices.computer, false, false], [devices.android, false, false], [devices.ios, true, false],
  [{ userAgent: mac, platform: "MacIntel", touch: true, width: 1024 }, true, false],
  [devices.computer, true, true], [{ ...devices.android, width: 320 }, true, true], [{ ...devices.android, width: 360 }, true, true],
  [devices.android, true, true],
]) {
  const device = `${platform} ${width}px${available ? "" : " without an installer"}`;
  test(`app link on the site and in the chat list, never in the conversation (${device})`, { timeout: 30000 }, async t => {
    const { cdp, mount, emit, run, read, tap, resume, openHistory } = await chat(t);
    const links = () => read(`[...document.querySelectorAll('#site-bar a[href="/app"], #app a[href="/app"]')].filter(a => a.offsetWidth).map(a => a.id)`);
    await cdp("Network.setUserAgentOverride", { userAgent, platform });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
    for (const lang of show ? locales : ["zh"]) {
      const options = { width, lang, home: true, assets: available ? { app: "/app" } : {} };
      await mount(options);
      await emit("SignIn", "Out", "", false);
      await emit("Pair", "Off");
      assert.deepEqual(await links(), []);
      await run(`document.documentElement.lang = ${JSON.stringify(lang)}; chat.empty()`);
      assert.deepEqual(await links(), show ? ["site-app"] : []);
      await run("chat.ready()");
      assert.deepEqual(await links(), show ? ["site-app"] : [], userAgent);
      assert.equal(await read("!!document.querySelector('#list-app:not([hidden])')"), show);
      if (!show) {
        await mount(options);
        await resume();
        await openHistory(touch);
        assert.deepEqual(await links(), []);
        continue;
      }
      const words = chatWords(lang);
      assert.deepEqual(await read(`(() => {
        const a = document.getElementById("site-app");
        return [a.innerText, a.getAttribute("href"), a.target, a.rel];
      })()`), [words.download, "/app", "_blank", "opener"]);
      const ids = ["mark", "sign-in", "site-profile", "site-app"];
      const aligned = (actions = ids) => read(`(() => {
        let end = 0, middle;
        for (const id of ${JSON.stringify(actions)}) {
          const el = document.getElementById(id);
          const { left, right, top, bottom, height } = el.getBoundingClientRect();
          const y = (top + bottom) / 2;
          const lines = document.createRange();
          if (id === "mark" || id === "site-profile") lines.selectNode(el.querySelector("img"));
          else lines.selectNodeContents(el);
          if (left < end || right > innerWidth || top < 0 || bottom > innerHeight || el.scrollWidth > el.clientWidth ||
              !el.contains(document.elementFromPoint((left + right) / 2, y)) || lines.getClientRects().length !== 1 ||
              (id === "site-app" && height < 44) || (middle && Math.abs(y - middle) > 1)) return false;
          end = right;
          middle = y;
        }
        return true;
      })()`);
      assert(await aligned(), lang + " at " + width);
      if (touch) {
        // A slightly wider system font must not push the editor up a line.
        const top = () => read("document.getElementById('ime').getBoundingClientRect().top");
        const before = await top();
        assert(await read(`(() => {
          const [end, start] = ["site-profile", "site-app"].map(id => {
            const text = document.createRange();
            text.selectNodeContents(document.getElementById(id));
            return text.getBoundingClientRect();
          });
          return Math.round(start.left - end.right);
        })()`) >= (width < 360 ? 12 : 24), lang + " at " + width);
        await run(`for (const el of document.querySelectorAll("#site-app, #sign-in")) el.style.letterSpacing = "0.5px"`);
        assert(await aligned(), lang + " with wider letters");
        assert.equal(await top(), before, lang);
        await run(`for (const el of document.querySelectorAll("#site-app, #sign-in")) el.style.letterSpacing = ""`);
      }
      await run(`window.followed = false;
        document.getElementById("site-app").onclick = e => { window.followed = !e.defaultPrevented; e.preventDefault(); }`);
      await tap("#site-app", null, null, touch);
      assert(await read("followed"));
      // The link stays in the same bar at twice the normal font size.
      await run('document.documentElement.style.fontSize = "200%"');
      assert.deepEqual(await links(), ["site-app"]);
      assert(await read(`(() => {
        const a = document.getElementById("site-app");
        const { left, right, top, bottom } = a.getBoundingClientRect();
        return a.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
      })()`));
      await run("chat.opening()");
      assert.deepEqual(await links(), []);
      await mount(options);
      await resume();
      assert.deepEqual(await links(), width >= 768 ? ["list-app"] : []);
      await openHistory(touch);
      assert.deepEqual(await links(), ["list-app"]);
      assert.equal(await read('document.querySelector("#list-app").innerText'), words.download);
      await emit("SignIn", "Out", "", false);
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      await tap("#list-brand", null, null, touch);
      const withChats = ["mark", "sign-in", "site-chats", "site-profile", "site-app"];
      assert(await aligned(withChats), lang + " with chats at " + width);
      if (touch) {
        await run('for (const el of document.querySelectorAll("#site-bar :is(a, button), #site > *")) el.style.letterSpacing = "0.5px"');
        assert(await aligned(withChats), lang + " with chats and wider letters at " + width);
        assert(await read('document.getElementById("site-pair").hidden'), lang + " unsigned-in footer hides sync");
        assert(await aligned(["site-privacy", "source"]), lang + " footer at " + width);
      }
    }
  });
}

const parts = "#download :is(h1, h2, p, a, section img)";

// The Worker answers, so the page runs under its real policy.
async function page(t, code = square) {
  let release = app;
  const ASSETS = {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/app/download") return new Response(html(release));
      const name = path.startsWith(folder) ? path.slice(folder.length) : "";
      if (name === "app-code.svg" && code) return new Response(code);
      if (name === "favicon.svg") return new Response(source("../web/favicon.svg"));
      if (/^[a-z-]+\.(?:css|js|mjs)$/.test(name)) return new Response(source(name.replace(/\.js$/, ".mjs")));
      return new Response(null, { status: 404 });
    },
  };
  const driver = await browser(t, async ({ url, headers }, res) => {
    const reply = await worker.fetch(new Request("http://" + headers.host + url, { headers }), { ASSETS });
    res.writeHead(reply.status, Object.fromEntries(reply.headers));
    res.end(Buffer.from(await reply.arrayBuffer()));
  });
  let base = "";
  async function on({ userAgent, platform, touch, width }, lang = "en", opts = {}) {
    await driver.cdp("Network.setUserAgentOverride", { userAgent, platform, acceptLanguage: lang });
    await driver.cdp("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
    if (base && opts.height) {
      await driver.cdp("Emulation.setDeviceMetricsOverride", { width, height: opts.height, mobile: true, deviceScaleFactor: 1 });
      const loaded = driver.navigation("Page.loadEventFired");
      await driver.cdp("Page.navigate", { url: base + "/app" });
      await loaded;
      return;
    }
    await driver.open(width, "/app");
    if (!base) base = await driver.read("location.origin");
  }
  return { ...driver, on, publish(next) { release = next; } };
}

test("a download page left open through a release leads to the new app", { timeout: 30000 }, async t => {
  const { on, read, publish, tapAndLoad } = await page(t);
  await on(devices.android);
  const link = 'document.querySelector("#android a").getAttribute("href")';
  assert.equal(await read(link), app.file);
  const next = { version: "0.1.1", build: 8, file: "/app/monoid-link-0.1.1.apk" };
  publish(next);
  // The missing APK redirects to /app. Saving that HTML would strand the reader on the old page.
  await tapAndLoad("#android a");
  assert.equal(await read("location.pathname"), "/app");
  assert.equal(await read(link), next.file);
});

test("each device gets what it can use, in the language of its browser", { timeout: 30000 }, async t => {
  const { on, read } = await page(t);
  for (const lang of locales) {
    const words = downloadWords(lang);
    for (const [kind, shows] of Object.entries({
      android: [["p", words.version + " " + app.version + "\n" + words.requires], ["a", words.download, app.file, false], ["p", words.install]],
      computer: [["h2", words.scan], ["img", words.code, 231, 231, true], ["p", "monoid.link/app"]],
      ios: [["h2", words.ios], ["p", words.inBrowser]],
    })) {
      await on(devices[kind], lang);
      assert.deepEqual(await read('[document.documentElement.lang, document.querySelector("#download").checkVisibility()]'), [lang, true]);
      assert.deepEqual(await read(`[...document.querySelectorAll("${parts}")].map(node => {
        const tag = node.localName;
        if (tag === "img") return [tag, node.alt, node.offsetWidth, node.offsetHeight, node.complete && node.naturalWidth > 0];
        if (tag === "a") return [tag, node.innerText, node.getAttribute("href"), node.hasAttribute("download")];
        return [tag, node.innerText];
      })`), [["h1", "monoid.link"], ...shows, ["a", words.web, "/", false]], kind + " " + lang);
      const loaded = await read('performance.getEntriesByType("resource").map(({ name }) => name.split("/").at(-1))');
      assert.equal(loaded.includes("app-code.svg"), kind === "computer", "only a computer loads the code: " + loaded);
    }
  }
});

test("in an Android app the file is still one tap away, along with a way out if that fails", { timeout: 30000 }, async t => {
  const { on, read } = await page(t);
  for (const lang of locales) {
    const words = downloadWords(lang);
    for (const userAgent of [inside.userAgent, "(Linux; Android; wv) Version/4.0 Chrome/146.0", "Android Lark/10"]) {
      await on({ ...inside, userAgent }, lang);
      assert.deepEqual(await read(`[...document.querySelectorAll("#android :is(a, p)")].map(el => el.innerText)`),
        [words.version + " " + app.version + "\n" + words.requires, words.download, words.browser, words.install], lang);
      assert.match(words.requires, /Android 11/, lang);
      assert.ok(words.browser?.length);
      assert.equal(await read('document.querySelector("#android a:not([download])").getAttribute("href")'), app.file);
    }
  }
});

test("neither the width nor a browser that hides its name changes what a device gets", { timeout: 30000 }, async t => {
  const { on, read } = await page(t);
  for (const [kind, name, device] of [
    ["android", "a phone on its side", { ...devices.android, width: 844 }],
    ["android", "a phone that asks for the desktop page", { ...devices.android, userAgent: linux }],
    ["computer", "a window as narrow as a phone", { ...devices.computer, width: 390 }],
    ["computer", "Linux", { ...devices.computer, userAgent: linux, platform: "Linux x86_64" }],
    ["computer", "a Mac", { ...devices.computer, userAgent: mac, platform: "MacIntel" }],
    ["ios", "an iPad that says it is a Mac", { userAgent: mac, platform: "MacIntel", touch: true, width: 1024 }],
  ]) {
    await on(device);
    assert.deepEqual(await read('[...document.querySelectorAll("#download section")].map(part => part.id)'), [kind], name);
  }
});

test("a short or narrow screen shows all of it, even with letters twice as large", { timeout: 60000 }, async t => {
  const { on, read, frame, cdp } = await page(t);
  const sizes = [[320, 568, 16], [320, 568, 32], [568, 320, 32], [844, 390, 32]];
  for (const [kind, device] of Object.entries({ ...devices, inside })) {
    for (const lang of locales) {
      await on({ ...device, width: sizes[0][0] }, lang, { height: sizes[0][1] });
      for (const [i, [width, height, size]] of sizes.entries()) {
        if (i > 0) await cdp("Emulation.setDeviceMetricsOverride", { width, height, mobile: true, deviceScaleFactor: 1 });
        await read(`document.documentElement.style.fontSize = "${size}px"`);
        await frame();
        const [room, wide, tall, boxes] = await read(`(() => {
          scrollTo(0, 0);
          const { clientWidth, scrollWidth, scrollHeight } = document.documentElement;
          return [clientWidth, scrollWidth, scrollHeight, [...document.querySelectorAll("${parts}")].map(node => {
            const { left, right, top, bottom } = node.getBoundingClientRect();
            return { tag: node.localName, left, right, top, bottom, cut: node.scrollWidth > node.clientWidth + 1 };
          })];
        })()`);
        const context = [kind, lang, size, width, height, room, wide, tall, JSON.stringify(boxes)].join(" ");
        assert(wide <= room, context);
        for (const [i, box] of boxes.entries()) {
          assert(!box.cut && box.left >= 0 && box.right <= room, context);
          assert(box.top >= (boxes[i - 1]?.bottom ?? 0) && box.bottom <= tall, context);
          if (box.tag === "a") assert(box.right - box.left >= 44 && box.bottom - box.top >= 44, context);
        }
      }
    }
  }
});

function contrast(...colors) {
  const [dark, light] = colors.map(color => {
    const [r, g, b] = color.match(/[\d.]+/g).map(c => (c /= 255) <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
    return .2126 * r + .7152 * g + .0722 * b + .05;
  }).sort((a, b) => a - b);
  return light / dark;
}

test("words stand out in light and dark, and the keyboard reaches every link", { timeout: 30000 }, async t => {
  const { on, read, key, cdp } = await page(t);
  for (const value of ["light", "dark"]) {
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }] });
    for (const [kind, links] of [["android", [app.file, "/"]], ["computer", ["/"]], ["ios", ["/"]]]) {
      await on(devices[kind]);
      const [paper, colors] = await read(`(() => {
        const paper = getComputedStyle(document.body).backgroundColor;
        return [paper, [...document.querySelectorAll("#download :is(h1, h2, p, a)")].map(node => {
          const { color, backgroundColor } = getComputedStyle(node);
          return [color, backgroundColor === "rgba(0, 0, 0, 0)" ? paper : backgroundColor];
        })];
      })()`);
      assert.equal(paper === "rgb(255, 255, 255)", value === "light");
      for (const pair of colors) assert(contrast(...pair) >= 4.5, [value, kind, ...pair].join(" "));
      for (const href of links) {
        await key("Tab", 9);
        assert.deepEqual(await read(`(() => {
          const { outlineStyle, outlineWidth } = getComputedStyle(document.activeElement);
          return [document.activeElement.getAttribute("href"), outlineStyle, outlineWidth];
        })()`), [href, "solid", "2px"], kind);
      }
    }
  }
});

test("without the code there is still an address to read and copy", { timeout: 30000 }, async t => {
  const { on, read } = await page(t, null);
  await on(devices.computer);
  assert.deepEqual(await read(`(() => {
    const code = document.querySelector("#computer img"), address = document.querySelector("#address");
    return [code.complete, code.naturalWidth, code.alt, address.checkVisibility(), address.innerText, getComputedStyle(address).userSelect];
  })()`), [true, 0, downloadWords("en").code, true, "monoid.link/app", "all"]);
});

test("the way on closes the tab of a chat that is still open, and is a link everywhere else", { timeout: 30000 }, async t => {
  const { on, read, tap } = await page(t);
  const chat = "{ closed: false, document: { getElementById: id => id === 'app' } }";
  for (const [name, opener, closes, went] of [
    ["the chat opened it", chat, true, ["close", true]],
    ["the browser does not close it", chat, false, ["close", false]],
    ["another page of the site", "{ closed: false, document }", true, [false]],
    ["another site", "{ closed: false, get document() { throw new DOMException() } }", true, [false]],
    ["the chat is gone", "{ closed: true }", true, [false]],
    ["nobody opened it", "null", true, [false]],
  ]) {
    await on(devices.android);
    // The driver needs the tab, so only record what the page asked for.
    await read(`window.went = [];
      window.opener = ${opener};
      window.close = () => {
        went.push("close");
        if (${closes}) Object.defineProperty(window, "closed", { value: true });
      };
      addEventListener("click", e => {
        went.push(e.defaultPrevented);
        e.preventDefault();
      })`);
    await tap("#stay", null, null, true);
    assert.deepEqual(await read("went"), went, name);
  }
});
