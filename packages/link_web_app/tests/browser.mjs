// Share one Chrome across source tests, scheduling top-level tests instead of
// whole files. Keep entry.mjs in its own Node process because it replaces
// global fetch and WebSocket while exercising the built page.
import { readdirSync } from "node:fs";
import { describe } from "node:test";
import { useHeadlessShell } from "../site/tests/chrome.mjs";

if (process.env.LINK_UI_CHROME) useHeadlessShell(process.env.LINK_UI_CHROME);

const source = new URL("../site/tests/", import.meta.url);
describe("Chrome", { concurrency: 5 }, async () => {
  const tests = readdirSync(source).filter(name => name.endsWith(".test.mjs"));
  if (!tests.length) throw new Error("No browser tests found");
  for (const name of tests.sort()) await import(new URL(name, source));
});
