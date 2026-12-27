import assert from "node:assert/strict";
import test from "node:test";
import { checkPairCalls } from "../pair-calls.mjs";

const report = `0:chat
1:open
2:show
3:draw
4:__pion_ol_45
digraph call {
    "A" -> "B" [style="filled, rounded", label = "Direct Call"];
  "chat" -> "open"; // call
  "open" -> "show"; // call
  "show" -> "draw"; // call
  "draw" -> "chat"; // call
  "__pion_ol_45" -> "draw"; // call
}
`;
const second = "show\ndraw\n";
const reviewed = "__pion_ol_45 -> draw\nopen -> show\n";

test("only direct calls from the first module into the second need review", () => {
  checkPairCalls(report, second, reviewed);
  checkPairCalls(report.replaceAll("\n", "\r\n"), second, reviewed);
  assert.throws(() => checkPairCalls(report, second + "show", reviewed), /repeated pairing function: show/);
  assert.throws(() => checkPairCalls(report, second + "absent", reviewed), /Missing .*absent/);
});

test("a new caller or target fails the build even if the number of calls stays the same", () => {
  const caller = report.replace('"open" -> "show"', '"chat" -> "show"');
  assert.throws(() => checkPairCalls(caller, second, reviewed), /- open -> show\n\+ chat -> show/);
  const target = report.replace('"open" -> "show"', '"open" -> "draw"');
  assert.throws(() => checkPairCalls(target, second, reviewed), /\+ open -> draw/);
  assert.throws(() => checkPairCalls(report, second, reviewed + "chat -> draw"), /- chat -> draw/);
  assert.throws(() => checkPairCalls(report, second, reviewed + "open -> show"), /- open -> show/);
});

test("an unreadable or incomplete graph cannot pass as a reviewed build", () => {
  assert.throws(() => checkPairCalls(report.slice(0, -2), second, reviewed), /incomplete/);
  assert.throws(() => checkPairCalls(report.replace("// call", "// unknown"), second, reviewed), /Unexpected/);
  assert.throws(() => checkPairCalls(report.replace('"chat"', '"unknown"'), second, reviewed), /Unexpected/);
  assert.throws(() => checkPairCalls(report.replace(/^.*\/\/ call$/gm, ""), second, ""), /No direct calls/);
});
