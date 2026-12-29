// Share one Chrome across source tests, scheduling top-level tests instead of
// whole files. Keep entry.mjs in its own Node process because it replaces
// global fetch and WebSocket while exercising the built page.
import { readdirSync } from "node:fs";
import { describe } from "node:test";
import { useHeadlessShell } from "../site/tests/chrome.mjs";

if (process.env.LINK_UI_CHROME) useHeadlessShell(process.env.LINK_UI_CHROME);

const source = new URL("../site/tests/", import.meta.url);
// Overlap waits for paints. Each top-level test keeps its own context and
// server, and the steps in a conversation still run in order.
describe("Chrome", { concurrency: 9 }, async () => {
  const tests = readdirSync(source).filter(name => name.endsWith(".test.mjs")).sort();
  if (!tests.length) throw new Error("No browser tests found");
  // Keep the long conversations and real-time double taps away from the
  // initial load of the built pages and the native test suite.
  const later = name => name.startsWith("chat-") || name === "site-transition.test.mjs";
  for (const name of tests.sort((a, b) => later(a) - later(b))) await import(new URL(name, source));
});
