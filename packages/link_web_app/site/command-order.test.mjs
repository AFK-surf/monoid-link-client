import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("desktop additions keep the positions of commands used in the web core", () => {
  // The compiler embeds these positions in Wasm. They are local to the build,
  // but shifting them invalidates the browser cache even for a desktop-only edit.
  const file = new URL("../../link_model/src/worker.pion", import.meta.url);
  const source = readFileSync(file, "utf8").replace(/\/\/.*$/gm, "");
  const body = source.match(/\bpub\s+enum\s+Cmd\s*\{([^}]*)\}/);
  assert.ok(body, "expected the shared Cmd declaration");
  const names = body[1].replace(/\([^)]*\)/g, "").trim().split(/\s+/);
  const web = {
    Computer: 0, RefreshAll: 1, DisconnectLink: 4, RemovePerson: 5, LeaveChat: 6,
    StartChatLinkOnly: 9, ClearLocalChats: 10, OpenLink: 11, PreviewLink: 12, EnterFor: 14,
    WordsFor: 17, LinkFor: 18, GaveOut: 19, ChatUp: 20, GoOn: 21, SetDisplayName: 46,
    SendMessage: 55, SendAgain: 56, DiscardPendingSend: 57,
    PairShow: 58, PairScan: 59, PairYes: 60, PairNo: 61, PairStop: 62,
    PutOut: 65, StartAnew: 66, TellMyAi: 67, SignIn: 70, SignInBack: 71, RingsOff: 72,
  };
  for (const [name, position] of Object.entries(web)) {
    assert.equal(names[position], name, `Cmd::${name} moved. Append new commands at the end of Cmd.`);
  }
});
