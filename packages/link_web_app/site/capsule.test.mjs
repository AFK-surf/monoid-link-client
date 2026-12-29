import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("a bubble of one line has the curve of every other capsule", () => {
  // The numbers in halves of the height. One line has no straight side.
  const curve = (name, shape, size, whole) => {
    const [, body] = readFileSync(new URL(name, import.meta.url), "utf8").match(shape);
    return Array.from(body.replace(/vline.*/, "").matchAll(size), ([, n = 1]) => (n / whole).toFixed(4));
  };
  const all = curve("chat.css", /--capsule: shape\((.*?)close/s, /(?:(-?[\d.]+)\*)?var\(--cap-[xy]\)/g, 1);
  assert(all.length);
  assert.deepEqual(curve("messages.css", /border-shape: shape\((.*?)close/s, /(-?[\d.]+)cqh/g, 50), all);
});
