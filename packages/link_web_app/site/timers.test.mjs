import assert from "node:assert/strict";
import test from "node:test";
import { timers } from "./timers.mjs";

test("a message that got no answer is taken up again after the wait Pion asked for", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const posted = [];
  const clock = timers(message => posted.push(message.t));

  clock.handle("send_retry_after", "1000");
  t.mock.timers.tick(999);
  assert.deepEqual(posted, []);
  t.mock.timers.tick(1);
  assert.deepEqual(posted, ["send_retry"]);

  // Asked for twice, it comes once. A tab that gave up its chats sends nothing.
  clock.handle("send_retry_after", "1000");
  clock.handle("send_retry_after", "2000");
  t.mock.timers.tick(2000);
  assert.deepEqual(posted, ["send_retry", "send_retry"]);
  clock.handle("send_retry_after", "1000");
  clock.stop();
  t.mock.timers.tick(30000);
  assert.equal(posted.length, 2);
});
