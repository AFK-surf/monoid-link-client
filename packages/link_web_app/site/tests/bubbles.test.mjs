import assert from "node:assert/strict";
import { test } from "node:test";
import { uiBrowser } from "./chrome.mjs";

test("the fill, tail and selection follow the longest line after wrapping and resizing", async t => {
  const { open, read, frame, cdp } = await uiBrowser(t);
  await open(390, "/", 3);
  await read(`(async () => {
    const { mountMessages } = await import("/messages.mjs");
    const root = document.querySelector("#messages");
    document.querySelector("#sample").hidden = true;
    root.hidden = false;
    document.documentElement.lang = "zh";
    window.historyView = mountMessages({ root, lang: "zh", send: () => true, copy: async () => true });
    const text = "先跑上个月的账单。把对不上的行单列出来";
    window.rows = [text, text, "This reply should expand to use the available width on a wider screen."].map((body, i) => ({
      seq: String(i + 1), row: "0", author: i === 1 ? "Lin" : "Maya", sent_at_ms: "10",
      shown_body: body, mine: i === 1, agent: false, note: { t: "Said", text: "" },
    }));
    window.draw = () => historyView.show({ id: "room", messages: rows, me: "Lin", peer: "Maya" });
    draw();
  })()`);
  const check = async (container, width) => {
    await frame();
    await frame();
    const boxes = await read(`[...document.querySelectorAll("${container} .msg-bubble")].map(b => {
      const r = b.getBoundingClientRect();
      const tail = b.querySelector("svg").getBoundingClientRect();
      const text = b.querySelector(".msg-words").getBoundingClientRect();
      const mine = !!b.closest(".msg-mine");
      return { w: r.width, left: text.left - r.left, right: r.right - text.right, h: r.height,
        edge: mine ? r.right - tail.right : tail.left - r.left, point: tail.bottom - r.bottom };
    })`);
    assert.equal(boxes.length, 3);
    for (const box of boxes) {
      assert(Math.abs(box.left - 13) <= 1, JSON.stringify(box));
      assert(Math.abs(box.right - 13) <= 1, JSON.stringify(box));
      assert.equal(box.edge, 8);
      assert.equal(box.point, 7);
      assert(box.w <= width - 40);
    }
    assert.equal(boxes[0].w, boxes[1].w);
    return boxes;
  };
  const narrow = await check(".msg-center", 390);
  await read(`(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(".msg-mine .msg-words"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    draw();
  })()`);
  await frame();
  assert.equal(await read("getSelection().toString()"), await read("rows[1].shown_body"));
  const resize = width => cdp("Emulation.setDeviceMetricsOverride", { width, height: 844, mobile: true, deviceScaleFactor: 3 });
  await resize(700);
  const expanded = await check(".msg-center", 700);
  assert(expanded[0].w > narrow[0].w);
  assert(expanded[0].h < narrow[0].h);
  await resize(320);
  await check(".msg-center", 320);
  await read("getSelection().removeAllRanges(); historyView.people()");
  await check(".msg-dialog", 320);
});

test("a wide AI table keeps dates and amounts together and scrolls inside the message", async t => {
  const { open, read, frame, cdp } = await uiBrowser(t);
  await open(390);
  const body = [
    "| 账期 | 我们 | 你们 | 差 | 说明 |",
    "| --- | --- | --- | --- | --- |",
    "| 2026-10 | 291,300 | 291,300 | 0 | 一致 |",
    "| 23:12:07 | 420 | 420 | 0 | 已核对 |",
    "| 2026-11 | 320,040 | 318,440 | 1,600 | 两笔退款跨月，按 UTC 归到 11 月 |",
  ].join("\n");
  await read(`(async () => {
    const { mountMessages } = await import("/messages.mjs");
    const root = document.querySelector("#messages");
    document.querySelector("#sample").hidden = true;
    root.hidden = false;
    document.documentElement.lang = "zh";
    const view = mountMessages({ root, lang: "zh", send: () => true, copy: async () => true });
    view.show({ id: "room", me: "Lin", peer: "Maya", messages: [{
      seq: "1", row: "0", author: "Maya", sent_at_ms: "10", mine: false, agent: true,
      note: { t: "Said", text: "" }, shown_body: ${JSON.stringify(body)},
    }] });
  })()`);
  for (const [width, font] of [[390, ""], [320, ""], [320, "monospace"], [1280, ""]]) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: 844, mobile: width < 768, deviceScaleFactor: 3 });
    await frame();
    await frame();
    const result = await read(`(() => {
      const wrap = document.querySelector(".msg-table");
      const lines = cell => {
        const range = new Range();
        range.selectNodeContents(cell);
        return range.getClientRects().length;
      };
      const cells = [...wrap.querySelectorAll("td:not(:last-child)")];
      const heads = [...wrap.querySelectorAll("th")];
      // Include wide digits even on hosts with a narrow default font.
      wrap.style.fontFamily = ${JSON.stringify(font)};
      wrap.scrollLeft = 0;
      const edge = cells.at(-1).getBoundingClientRect().right - wrap.getBoundingClientRect().right;
      wrap.scrollLeft = wrap.scrollWidth;
      return {
        edge, split: cells.filter(c => lines(c) !== 1).map(c => c.textContent),
        scroll: wrap.scrollLeft, page: document.documentElement.scrollWidth,
        aligned: heads.every(c => getComputedStyle(c).textAlign === "start"),
        note: lines(wrap.querySelector("tr:last-child td:last-child")),
      };
    })()`);
    assert.deepEqual(result.split, [], String(width));
    assert(result.edge <= 1, `${width} ${font || "system"}: difference column clipped by ${result.edge}px before a swipe`);
    assert(result.aligned && result.note <= 3);
    if (width === 1280) assert.equal(result.note, 1);
    assert.equal(result.page, width);
    if (width < 768) assert(result.scroll > 0);
    else assert.equal(result.scroll, 0);
  }
});

test("AI tables align each column as marked in both the heading and the values", async t => {
  const { open, read } = await uiBrowser(t);
  await open(390);
  const body = [
    "| Period | State | Total | Note |",
    "| :--- | :---: | ---: | --- |",
    "| Oct | OK | 0 | Done |",
    "| Nov | OK | **1,600.00** | Pending |",
  ].join("\n");
  const result = await read(`(async () => {
    const { markdown } = await import("/markdown.mjs");
    const box = document.createElement("div");
    box.className = "msg-body";
    document.body.append(box);
    markdown(box, ${JSON.stringify(body)});
    const rows = [...box.querySelectorAll("tr")];
    const edge = cell => {
      const range = new Range();
      range.selectNodeContents(cell);
      return range.getBoundingClientRect().right;
    };
    return {
      align: rows.map(row => [...row.cells].map(cell => getComputedStyle(cell).textAlign)),
      right: rows.map(row => edge(row.cells[2])),
    };
  })()`);
  assert.equal(result.align.length, 3);
  for (const row of result.align) assert.deepEqual(row, ["left", "center", "right", "start"]);
  assert(Math.max(...result.right) - Math.min(...result.right) <= 1);
});

test("a side remark points to its place even when only AI replies are in view", async t => {
  const { open, read, frame, tap, cdp } = await uiBrowser(t);
  await open(1280);
  await read(`(async () => {
    const { mountMessages } = await import("/messages.mjs");
    const root = document.querySelector("#messages");
    document.querySelector("#sample").hidden = true;
    root.hidden = false;
    const page = mountMessages({ root, lang: "en", send: () => true, copy: async () => true });
    const messages = Array.from({ length: 60 }, (_, i) => ({
      seq: String(i + 1), row: "0", mine: !!(i % 2), agent: i !== 0 && i !== 25 && i !== 33,
      visible: i !== 33, shown_body: "Check Tuesday", note: { t: "Said" },
    }));
    page.show({ id: "room", messages, split: true, me: "Lin", peer: "Maya" });
    window.hints = () => [...root.querySelectorAll(".msg-cue")].filter(
      n => getComputedStyle(n).visibility === "visible").map(n => n.closest(".msg-row").dataset.seq);
  })()`);
  await frame();
  assert.deepEqual(await read("hints()"), ["26"], "only the latest visible remark has a cue");
  assert.equal(await read("document.querySelector('.msg-jump[aria-current=true]').closest('.msg-row').dataset.seq"), "26");
  assert(await read(`(() => {
    const r = document.querySelector(".msg-right .msg-cue").getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === document.querySelector(".msg-right .msg-jump");
  })()`), "the cue is inside the jump button");
  const words = ".msg-left .msg-words";
  const point = await read(`(() => {
    const r = document.querySelector("${words}").getBoundingClientRect();
    return { x: r.left + 10, y: r.top + r.height / 2 };
  })()`);
  for (const clickCount of [1, 2]) {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await cdp("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount });
    }
  }
  await frame();
  assert.equal((await read("getSelection().toString()")).trim(), "Check");
  assert.equal(await read("!!document.querySelector('.msg-picked')"), false);
  await read("getSelection().removeAllRanges()");
  await tap(".msg-left .msg-bubble", null, 6);
  assert.equal(await read("document.querySelector('.msg-center .msg-picked')?.dataset.seq"), "1");
  assert.deepEqual(await read("hints()"), [], "the curve takes the place of the arrow");
  assert.equal(await read("!!document.querySelector('.msg-jump[aria-current]')"), false);
});

test("a taller viewport can clamp the end before the bubbles rewrap", async t => {
  const { open, read, frame } = await uiBrowser(t);
  await open(932);
  await read(`(async () => {
    const { mountMessages } = await import("/messages.mjs");
    const root = document.querySelector("#messages");
    root.hidden = false;
    root.style.cssText = "position:fixed;inset:0 auto auto 0;width:932px;height:332px";
    const page = mountMessages({ root, lang: "zh", send: () => true, copy: async () => true });
    const messages = Array.from({ length: 100 }, (_, i) => ({
      seq: String(i + 1), row: "0", author: "Lin", sent_at_ms: "10", mine: false, agent: false,
      shown_body: "先跑上个月的账单。把对不上的行单列出来", note: { t: "Said" },
    }));
    page.show({ id: "room", messages, me: "Maya", peer: "Lin" });
    window.list = root.querySelector(".msg-center .msg-scroll");
    window.gap = () => list.scrollHeight - list.clientHeight - list.scrollTop;
    window.rotate = delta => {
      root.style.height = "800px";
      const clamped = gap();
      root.style.width = "430px";
      if (delta) list.scrollTop -= delta;
      return clamped;
    };
  })()`);
  const settle = async () => { await frame(); await frame(); };
  await settle();
  assert(Math.abs(await read("gap()")) <= 1);
  assert(Math.abs(await read("rotate(0)")) <= 1);
  await settle();
  assert(Math.abs(await read("gap()")) <= 1, "keep following the last message across reflow");

  await read('document.querySelector("#messages").style.cssText += ";width:932px;height:332px"');
  await settle();
  assert(Math.abs(await read("rotate(180)")) <= 1);
  await settle();
  assert(await read("gap()") > 100, "a manual move in the same frame takes precedence");
});

test("holding a remark keeps the list open for touch selection but still accepts a slow mouse click", async t => {
  const { open, read, frame, tap, cdp, key } = await uiBrowser(t);
  await open(390);
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await read(`(async () => {
    const { mountMessages } = await import("/messages.mjs");
    const root = document.querySelector("#messages");
    document.querySelector("#sample").hidden = true;
    root.hidden = false;
    const page = mountMessages({ root, lang: "en", send: () => true, copy: async () => true });
    const messages = [{ seq: "1", mine: false, agent: false, author: "Maya", shown_body: "Check Tuesday" }];
    page.show({ id: "room", messages, me: "Lin", peer: "Maya" });
    window.view = page;
    page.people();
  })()`);
  await frame();
  const bubble = ".msg-dialog[open] .msg-bubble";
  const untouched = () => read("!!document.querySelector('.msg-dialog[open]') && !document.querySelector('.msg-picked')");
  const hold = () => new Promise(resolve => setTimeout(resolve, 650));
  await tap(bubble, hold, undefined, true);
  assert(await untouched(), "a long press can synthesize a click");
  const point = await read(`(() => {
    const r = document.querySelector("${bubble}").getBoundingClientRect();
    return { x: r.right + 4, y: r.top + r.height / 2 };
  })()`);
  await tap(bubble, () => cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] }), 3, true);
  assert(await untouched(), "pointer capture can report a release outside as a click inside");
  await read("document.querySelector('.msg-dialog .msg-jump').focus()");
  await key("Enter", 13);
  assert(!await read("document.querySelector('.msg-dialog').open"), "a canceled gesture does not block the keyboard");
  await read("view.people()");
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });
  await tap(".msg-dialog[open] .msg-jump", hold, 4);
  assert(!await read("document.querySelector('.msg-dialog').open"), "a slow mouse click still locates the remark");
  await read("view.people()");
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await tap(bubble, null, undefined, true);
  assert.equal(await read("document.querySelector('.msg-center .msg-picked')?.dataset.seq"), "1");
  assert(!await read("document.querySelector('.msg-dialog').open"));
});

test("the invitation bubble keeps its tail when the full message opens", async t => {
  const { open, read, tap, frame } = await uiBrowser(t);
  await open(320);
  await read(`(async () => {
    const { mountChat } = await import("/chat.mjs");
    const chat = mountChat({ root: document.getElementById("app"), composer: document.getElementById("ime"),
      lang: "zh", joining: true, copy: async () => true, send: () => true });
    const task = ["one", "two", "three", "four", "five"].join("\\n");
    chat.receive({ t: "LinkOpened", a: [{ name: "Lin", task }] });
    chat.ready();
  })()`);
  const height = async () => {
    await frame();
    const [lines, edge, point, fill, tail] = await read(`(() => {
      const bubble = document.querySelector("#offer .msg-bubble");
      const summary = bubble.querySelector("summary");
      const svg = bubble.querySelector(".msg-tail");
      const b = bubble.getBoundingClientRect(), t = svg.getBoundingClientRect();
      return [Math.round(summary.offsetHeight / parseFloat(getComputedStyle(summary).lineHeight)),
        t.left - b.left, t.bottom - b.bottom, getComputedStyle(bubble.querySelector(".msg-surface"), "::before").backgroundColor,
        getComputedStyle(svg).fill];
    })()`);
    assert.deepEqual([edge, point], [8, 7]);
    assert.equal(tail, fill);
    return lines;
  };
  assert.equal(await height(), 3);
  await tap("#offer summary", null, undefined, true);
  assert.equal(await height(), 5);
  await tap("#offer summary", null, undefined, true);
  assert.equal(await height(), 3);
});
