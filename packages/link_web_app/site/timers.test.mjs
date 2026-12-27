import assert from "node:assert/strict";
import test from "node:test";
import { timers } from "./timers.mjs";

test("a message that got no answer is taken up again after the wait Pion asked for", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const posted = [];
  const clock = timers(message => posted.push(message.t));

  clock.handle("send_retry_after", "1000@0");
  t.mock.timers.tick(999);
  assert.deepEqual(posted, []);
  t.mock.timers.tick(1);
  assert.deepEqual(posted, ["send_retry"]);
  // What was copied is told to the server again soon: it may be pasted by now.
  clock.handle("gives_retry_after", "500@0");
  t.mock.timers.tick(500);
  assert.equal(posted.pop(), "gives_retry");
  // An invitation the server does not know yet is asked for again.
  clock.handle("link_retry_after", "500");
  t.mock.timers.tick(500);
  assert.equal(posted.pop(), "link_retry");

  // Asked for twice, it comes once. A tab that gave up its chats sends nothing.
  clock.handle("send_retry_after", "1000@0");
  clock.handle("send_retry_after", "2000@0");
  t.mock.timers.tick(2000);
  assert.deepEqual(posted, ["send_retry", "send_retry"]);
  clock.handle("send_retry_after", "1000@0");
  clock.stop();
  t.mock.timers.tick(30000);
  assert.equal(posted.length, 2);
});

test("each person a device is has deadlines of its own", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const posted = [];
  const clock = timers(message => posted.push(message));
  clock.handle("ws_retry_after", "1000@0");
  clock.handle("ws_retry_after", "3000@1");
  clock.handle("ws_pong_wait", "2000@1");
  clock.handle("ws_pong_cancel", "@0");
  t.mock.timers.tick(1000);
  assert.deepEqual(posted, [{ t: "ws_retry", at: 0 }]);
  t.mock.timers.tick(1000);
  assert.deepEqual(posted.at(-1), { t: "ws_pong_timeout", at: 1 });
  clock.handle("ws_retry_cancel", "@1");
  t.mock.timers.tick(30000);
  assert.equal(posted.length, 2);
});

test("a pairing has one moment it is woken at: the last it asked for", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const posts = [];
  const clock = timers(message => posts.push(message));
  clock.handle("pair_after", "270000");
  clock.handle("pair_after", "20000");
  t.mock.timers.tick(19999);
  assert.deepEqual(posts, []);
  t.mock.timers.tick(1);
  assert.deepEqual(posts, [{ t: "pair_time" }]);
  t.mock.timers.tick(600000);
  assert.equal(posts.length, 1);

  clock.handle("pair_after", "1");
  clock.handle("pair_after", "0");
  t.mock.timers.tick(600000);
  assert.equal(posts.length, 1, "no moment any more");
  clock.handle("pair_after", "50");
  clock.stop();
  t.mock.timers.tick(600000);
  assert.equal(posts.length, 1, "the page has stopped");
});
