import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("controls share the smooth capsule, while each bubble has a shorter corner on its speaker's side", () => {
  const css = file => readFileSync(new URL(file, import.meta.url), "utf8");
  const shape = css("chat.css").match(/--capsule: shape\((.*?)close/s)[1];
  assert.equal(shape.match(/curve by/g).length, 8);
  assert.match(css("chat.css"), /#home-actions button \{[^}]*border-shape: var\(--capsule\)/);
  const bubbles = css("messages.css");
  for (const side of ["left", "right"]) {
    assert.ok(bubbles.includes("border-bottom-" + side + "-radius: calc(6px * var(--smooth))"));
  }
  assert.match(bubbles, /\.msg-bubble \{[^}]*corner-shape: superellipse\(1\.5\)/);
});
