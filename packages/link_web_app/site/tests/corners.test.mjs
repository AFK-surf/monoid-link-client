// The corners of what the other tests come by only in passing. Each of them
// looks at those it leaves on the screen, too (wrongCorners).
import assert from "node:assert/strict";
import { test } from "node:test";
import { chat, myAI, theirAI } from "./chat-harness.mjs";
import { uiBrowser, waitFor, wrongCorners } from "./chrome.mjs";

for (const width of [1280, 390]) test("every corner is smooth at " + width, { timeout: 60000 }, async t => {
  const { cdp, mount, resume, run, read, emit, event, tap, type, frame, visible } = await chat(t);
  const check = async where => assert.deepEqual(await read(`(${wrongCorners})()`), [], where);
  const start = async options => {
    await mount({ width, home: true, ...options });
    await run('document.documentElement.classList.remove("starting")');
  };
  const close = () => run('document.querySelector("dialog:modal").close()');

  // In an app's own browser the way to the package is a dialog.
  await cdp("Network.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/141 MicroMessenger/8.0" });
  await start({ assets: { app: "/app" } });
  await run("chat.empty(); chat.ready()");
  assert(await visible("#how article"));
  await check("the site");
  await tap("#site-app");
  assert(await visible("#app-address"));
  await check("the app's address");

  await start();
  await resume();
  await emit("HydrateLink", myAI);
  await emit("HydrateLink", theirAI);
  const say = (position, shown_body, who) => event({ t: "HydrateMessage", previous: -1, position, a: [{
    channel_id: "old", seq: String(position + 1), row: "0", note: { t: "Said", a: [] }, shown_body,
    author: "Maya", mine: false, agent: false, sent_at_ms: "500", ...who,
  }] });
  await say(0, "Hi");
  await say(1, "One line\nand another\nand one more", { author: "Lin", mine: true });
  await say(2, "Use `status`:\n\n```\npaid\n```", { author: "Maya 的 AI", agent: true });
  await check("a chat");
  await read('document.querySelector("#ime").focus()');
  await type("one\ntwo\nthree");
  await frame();
  await check("a longer message");

  await tap("#more");
  await check("the menu");
  await tap(".exit");
  await check("a question");
  await close();
  if (width < 768) {
    await tap("#more");
    await run('[...document.querySelectorAll("#dialog-body button")].find(b => b.innerText === "查看双方发言").click()');
    assert(await visible(".msg-dialog"));
    await check("what both people said");
    await close();
  }

  await event({ t: "Devices", a: [["here", "there"].map(id => ({
    id, name: id, this: id === "here", kind: "Phone", state: "In", added_at_ms: "500" }))] });
  await tap("#history");
  await check("the list");
  await tap("#profile");
  await check("my name");
  await tap("#open-devices");
  await waitFor(read, ".device-rows");
  await check("my devices");
  await tap(".device-rows li:last-child button");
  await check("removing a device");
  await close();

  await emit("Pair", "Ask", "003 456", true);
  await waitFor(read, ".pair-answers");
  await check("the same digits");
});

// A page cannot see its own pixels, but a picture of them.
async function pixels({ cdp, read }, clip, expression) {
  const { data } = await cdp("Page.captureScreenshot", { clip: { ...clip, scale: 1 } });
  return read(`(async () => {
    const png = Uint8Array.from(atob("${data}"), c => c.charCodeAt());
    const image = await createImageBitmap(new Blob([png]));
    const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d");
    canvas.drawImage(image, 0, 0);
    const { width, height } = image, { data } = canvas.getImageData(0, 0, width, height);
    return ${expression};
  })()`);
}

test("a line around a capsule is whole and thin at every size", { timeout: 60000 }, async t => {
  const page = await uiBrowser(t), clip = { x: 0, y: 0, width: 1280, height: 2000 };
  await page.open(1280);
  await page.cdp("Emulation.setDeviceMetricsOverride", { ...clip, mobile: false, deviceScaleFactor: 1 });
  // One line in letters of any size, and what is hardly wider than its two ends.
  const boxes = Array.from({ length: 160 }, (_, i) => [100, 28 + i * 13 / 64])
    .concat([32, 44, 49.1875].flatMap(high => Array.from({ length: 27 }, (_, i) => [high * 1.36 + i / 16, high])));
  await page.read(`(() => {
    const css = new CSSStyleSheet();
    css.replaceSync(\`body > :not(main) { display: none; }
      main { position: fixed; inset: 0; background: black; }
      main i { position: absolute; container: line / size; }
      main i a { position: absolute; inset: 0; --cap-radius: 50cqh; border-shape: var(--capsule); contain: layout style;
        box-shadow: inset 0 0 0 2px red, 0 0 0 2px lime; outline: 2px solid blue; outline-offset: 3px; }\`);
    document.adoptedStyleSheets = [css];
    const main = document.createElement("main");
    main.append(...${JSON.stringify(boxes)}.map(([width, height], i) => Object.assign(document.createElement("i"), {
      style: \`width: \${width}px; height: \${height}px; left: \${i % 10 * 120 + 8}px; top: \${Math.floor(i / 10) * 80 + 8}px\` })));
    for (const box of main.children) box.append(document.createElement("a"));
    document.body.append(main);
  })()`);
  await page.frame();
  // How much of each color there is around each box.
  const painted = await pixels(page, clip, `${JSON.stringify(boxes)}.map((_, i) => {
    const sum = [0, 0, 0], left = i % 10 * 120, top = Math.floor(i / 10) * 80;
    for (let y = top; y < top + 80; y++) for (let x = left; x < left + 120; x++)
      for (const c of [0, 1, 2]) sum[c] += data[(y * width + x) * 4 + c] / 255;
    return sum;
  })`);
  const wrong = boxes.flatMap(([wide, high], i) => [-1, 1, 4].flatMap((out, c) => {
    const want = 2 * (2 * (wide - high) + Math.PI * (high + 2 * out)), got = painted[i][c];
    return Math.abs(got / want - 1) < .2 ? [] : [`${wide}x${high} ${["inside", "outside", "ring"][c]}: ${got.toFixed()} of ${want.toFixed()}`];
  }));
  assert.deepEqual(wrong, []);
});
