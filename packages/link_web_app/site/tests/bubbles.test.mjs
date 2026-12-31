import assert from "node:assert/strict";
import { test } from "node:test";
import { uiBrowser } from "./chrome.mjs";

test("the fill, avatar and selection follow the longest line after wrapping and resizing", async t => {
  const { open, read, frame, cdp } = await uiBrowser(t);
  await open(390, "/", 3);
  await read(`(async () => {
    const { chatWords } = await import("/chat-words.mjs");
    const { mountMessages } = await import("/messages.mjs");
    const root = document.querySelector("#messages");
    root.hidden = false;
    document.documentElement.lang = "zh";
    window.historyView = mountMessages({ root, lang: "zh", words: chatWords("zh"), send: () => true, copy: async () => true });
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
      const face = b.parentElement.querySelector("img.face").getBoundingClientRect();
      const text = b.querySelector(".msg-words").getBoundingClientRect();
      const mine = !!b.closest(".msg-mine");
      return { w: r.width, left: text.left - r.left, right: r.right - text.right, h: r.height,
        gap: mine ? face.left - r.right : r.left - face.right, size: face.width, inset: face.top - r.top };
    })`);
    assert.equal(boxes.length, 3);
    for (const box of boxes) {
      assert(Math.abs(box.left - 15) <= 1, JSON.stringify(box));
      assert(Math.abs(box.right - 15) <= 1, JSON.stringify(box));
      assert.deepEqual([box.gap, box.size, box.inset], [10, 28, 5]);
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
    const { chatWords } = await import("/chat-words.mjs");
    const { mountMessages } = await import("/messages.mjs");
    const root = document.querySelector("#messages");
    root.hidden = false;
    document.documentElement.lang = "zh";
    const view = mountMessages({ root, lang: "zh", words: chatWords("zh"), send: () => true, copy: async () => true });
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

test("a taller viewport can clamp the end before the bubbles rewrap", async t => {
  const { open, read, frame } = await uiBrowser(t);
  await open(932);
  await read(`(async () => {
    const { chatWords } = await import("/chat-words.mjs");
    const { mountMessages } = await import("/messages.mjs");
    const root = document.querySelector("#messages");
    root.hidden = false;
    root.style.cssText = "position:fixed;inset:0 auto auto 0;width:932px;height:332px";
    const page = mountMessages({ root, lang: "zh", words: chatWords("zh"), send: () => true, copy: async () => true });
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

test("the invitation bubble keeps its fill when the full message opens", async t => {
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
    const [lines, fill, within] = await read(`(() => {
      const bubble = document.querySelector("#offer .msg-bubble");
      const summary = bubble.querySelector("summary");
      const b = bubble.getBoundingClientRect();
      return [Math.round(summary.offsetHeight / parseFloat(getComputedStyle(summary).lineHeight)),
        getComputedStyle(bubble).backgroundColor, b.left >= 0 && b.right <= innerWidth];
    })()`);
    assert.equal(fill, "rgb(242, 243, 245)");
    assert(within);
    return lines;
  };
  assert.equal(await height(), 3);
  await tap("#offer summary", null, undefined, true);
  assert.equal(await height(), 5);
  await tap("#offer summary", null, undefined, true);
  assert.equal(await height(), 3);
});
