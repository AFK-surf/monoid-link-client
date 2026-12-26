// node --test packages/link_web_app/worker/src/index.test.mjs (Node 24 reads the TypeScript as it is)
import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "./index.ts";

const FILE = "/cli/v0.1.3/monoid-link-linux-x64";
const site = new Map([
  ["/", ["text/html; charset=utf-8", "<!doctype html>"]],
  [FILE, [null, "\x7fELF"]],
  ["/install.sh", ["application/x-sh", "#!/bin/sh\n"]],
  ["/install.ps1", [null, "$version = ''\n"]],
]);

function ask(pathname, init) {
  const asked = { assets: [], server: [] };
  const env = {
    ASSETS: {
      fetch: async (req) => {
        const { pathname: p } = new URL(req.url);
        asked.assets.push(p);
        const found = site.get(p);
        if (!found) return new Response("", { status: 404 });
        const headers = found[0] ? { "Content-Type": found[0] } : {};
        return new Response(req.method === "HEAD" ? null : found[1], { headers });
      },
    },
    MONOID_LINK_SERVER: {
      fetch: async (req) => {
        asked.server.push(new URL(req.url).pathname);
        return new Response("{}", { headers: { "Content-Type": "application/json" } });
      },
    },
  };
  return worker.fetch(new Request(`https://monoid.link${pathname}`, init), env).then((resp) => ({ resp, asked }));
}

test("a file of the command line comes from the site as it is, and stays for good", async () => {
  const { resp, asked } = await ask(FILE);
  assert.equal(resp.status, 200);
  assert.equal(await resp.text(), "\x7fELF");
  assert.equal(resp.headers.get("content-type"), "application/octet-stream");
  assert.equal(resp.headers.get("cache-control"), "public, max-age=31536000, immutable, no-transform");
  assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(asked, { assets: [FILE], server: [] });
  assert.equal((await ask(FILE, { method: "HEAD" })).resp.status, 200);
});

test("the installer is text to read, and is asked for again each time", async () => {
  for (const p of ["/install.sh", "/install.ps1"]) {
    const { resp } = await ask(p);
    assert.equal(resp.status, 200);
    assert.equal(resp.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(resp.headers.get("cache-control"), "public, max-age=0, must-revalidate, no-transform");
  }
  assert.equal((await ask("/install.py")).resp.status, 404, "one the site does not have");
});

test("nothing else under /cli is there, and the server is never asked for it", async () => {
  for (const p of [
    "/cli", "/cli/", "/cli/v0.1.3", "/cli/v0.1.3/", "/cli/latest/monoid-link-linux-x64", "/cli/v0.1.3/sha256sums",
    "/cli/v0.1.3/THIRD_PARTY_NOTICES.txt", "/cli/v0.1.3/monoid-link-linux-x64.br", "/cli/v0.1.3/monoid-link-linux-x64/..", "/cli/v0.1.3/..%2Fmonoid-link-linux-x64",
    "/internal/x", "/api/v1/admin/x", "/openapi.json", "/SKILL.md", "/v2/ws",
  ]) {
    const { resp, asked } = await ask(p);
    assert.equal(resp.status, 404, p);
    assert.deepEqual(asked, { assets: [], server: [] }, p);
  }
  const old = await ask("/cli/v0.0.1/monoid-link-linux-x64");
  assert.equal(old.resp.status, 404, "a version the site was not built with");
  assert.deepEqual(old.asked.server, []);
  assert.equal((await ask(FILE, { method: "POST" })).resp.status, 404);
});

test("the server is asked for its own paths only, and is told who asks by nobody but us", async () => {
  assert.deepEqual((await ask("/healthz")).asked.server, ["/healthz"]);
  assert.deepEqual((await ask("/api/v1/channels")).asked.server, ["/api/v1/channels"]);
  assert.deepEqual((await ask("/")).asked, { assets: ["/"], server: [] });
});
