// Share one Chrome across source tests, scheduling top-level tests instead of
// whole files. Keep entry.mjs in its own Node process because it replaces
// global fetch and WebSocket while exercising the built page.
import { readdirSync } from "node:fs";
import { describe } from "node:test";
import { useHeadlessShell } from "../site/tests/chrome.mjs";

if (process.env.LINK_UI_CHROME) useHeadlessShell(process.env.LINK_UI_CHROME);

const source = new URL("../site/tests/", import.meta.url);
describe("Chrome", () => {
  const tests = readdirSync(source).filter(name => name.endsWith(".test.mjs")).sort();
  const transitions = "site-transition.test.mjs";
  const pages = tests.filter(name => name !== transitions);
  if (!pages.length) throw new Error("No browser tests found");

  // Overlap paint waits in separate contexts. Start long conversations first
  // (LPT scheduling) so their serial steps finish before the short pages tail.
  describe("Source pages", { concurrency: 8 }, async () => {
    const longer = name => name.startsWith("chat-");
    for (const name of pages.sort((a, b) => longer(b) - longer(a))) await import(new URL(name, source));
  });

  // Limit concurrent snapshots while these pages run real view transitions.
  describe("Page transitions", { concurrency: 3 }, async () => {
    await import(new URL(transitions, source));
  });
});
