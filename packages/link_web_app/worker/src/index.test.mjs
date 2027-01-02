// node --test packages/link_web_app/worker/src/index.test.mjs (Node 24 reads the TypeScript as it is)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import worker from "./index.ts";

const FILE = "/cli/v0.1.3/monoid-link-linux-x64";
const APK = "/app/monoid-link-0.1.0.apk";
const site = new Map([
  ["/", ["text/html; charset=utf-8", "<!doctype html>"]],
  ["/join", ["text/html; charset=utf-8", "<!doctype html><title>Join</title>"]],
  ["/pair", ["text/html; charset=utf-8", "<!doctype html><title>Pair</title>"]],
  [FILE, [null, "\x7fELF"]],
  ["/install.sh", ["application/x-sh", "#!/bin/sh\n"]],
  ["/install.ps1", [null, "$version = ''\n"]],
  ["/assetlinks.json", ["application/json", readFileSync(new URL("../../web/assetlinks.json", import.meta.url), "utf8")]],
  // (a file with no ending: the host of the files does not know what it is)
  ["/app/signed-in", ["application/octet-stream", "<!doctype html><title>signed in</title>"]],
  [APK, [null, "PK\x03\x04"]],
  ["/app/android.json", [null, '{"build":7,"version":"0.1.0","bytes":1234,"sha256":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}\n']],
]);

// The runtime of the Workers has this one. It breaks off where a body is not as long as was said.
globalThis.FixedLengthStream = class extends TransformStream {
  constructor(length) {
    let left = length;
    super({
      transform(piece, out) {
        left -= piece.length;
        assert(left >= 0, "longer than was said");
        out.enqueue(piece);
      },
      flush: () => assert.equal(left, 0, "shorter than was said"),
    });
  }
};

// The host of the files gives a body in pieces of this many bytes. `given` is how many of the app went out the last time,
// `left` whether nobody wanted the rest.
const host = { piece: 3, given: 0, left: false };
function inPieces(bytes, tells) {
  let given = 0;
  tells({ given, left: false });
  return new ReadableStream({
    type: "bytes",
    pull(out) {
      const into = out.byobRequest?.view;
      const piece = bytes.subarray(given, given + Math.min(host.piece, into?.length ?? Infinity));
      given += piece.length;
      tells({ given });
      if (!piece.length) out.close();
      if (into) {
        new Uint8Array(into.buffer, into.byteOffset).set(piece);
        out.byobRequest.respond(piece.length);
      } else if (piece.length) out.enqueue(new Uint8Array(piece));
    },
    cancel() { tells({ left: true }); },
  });
}

function ask(pathname, init, cf) {
  const asked = { assets: [], server: [] };
  const env = {
    ASSETS: {
      fetch: async (req) => {
        const { pathname: p, search } = new URL(req.url);
        asked.assets.push(p + search);
        const found = site.get(p);
        if (!found) return new Response("", { status: 404 });
        assert(!["Range", "If-Range", "If-Match"].some(name => p === APK && req.headers.has(name)), "it gives files whole");
        const bytes = Buffer.from(found[1]);
        const headers = found[0] ? { "Content-Type": found[0] } : {};
        headers.ETag = '"' + p + '"';
        if (req.headers.get("If-None-Match") === headers.ETag) return new Response(null, { status: 304, headers });
        const body = inPieces(bytes, now => { if (p === APK) Object.assign(host, now); });
        return new Response(req.method === "HEAD" ? null : body, { headers });
      },
    },
    MONOID_LINK_SERVER: {
      fetch: async (req) => {
        const { pathname: p, search } = new URL(req.url);
        asked.server.push(p + search);
        return new Response("{}", { headers: { "Content-Type": "application/json" } });
      },
    },
  };
  const request = new Request(`https://monoid.link${pathname}`, init);
  if (cf) Object.defineProperty(request, "cf", { value: cf });
  return worker.fetch(request, env).then((resp) => ({ resp, asked }));
}

test("both entry pages use the standalone policy in the Worker and the static host", async () => {
  const headers = readFileSync(new URL("../../web/_headers", import.meta.url), "utf8");
  const policies = [...headers.matchAll(/^ +Content-Security-Policy: (.+)$/gm)].map(match => match[1]);
  assert.equal(policies.length, 1);
  const [policy] = policies;
  assert.deepEqual(policy.split("; ").sort(), [
    "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'", "object-src 'none'",
    "connect-src 'self' wss://monoid.link https://salix.comma.surf https://monoid.stream wss://monoid.stream https://*.pop.monoid.stream wss://*.pop.monoid.stream", "worker-src 'none'", "font-src 'none'", "base-uri 'none'",
    "form-action 'none'", "frame-ancestors 'none'",
    "img-src 'self' data:", "require-trusted-types-for 'script'", "trusted-types 'none'",
  ].sort());
  for (const path of ["/", "/join", "/pair"]) {
    const { resp } = await ask(path);
    assert.equal(resp.headers.get("content-security-policy"), policy);
  }
});

test("the three entry pages can be compressed and still revalidate their own copies", async () => {
  for (const [path, file] of [["/", "/index.html.br"], ["/join", "/join.html.br"], ["/pair", "/pair.html.br"]]) {
    const raw = site.get(path)[1];
    const headers = { "Accept-Encoding": "gzip, br" };
    const fallback = await ask(path, { headers });
    assert.equal(await fallback.resp.text(), raw);
    assert(!fallback.resp.headers.has("content-encoding"));
    site.set(file, ["application/octet-stream", brotliCompressSync(raw)]);
    try {
      const { resp, asked } = await ask(path + "?source=test", { headers });
      assert.deepEqual(asked, { assets: [file], server: [] });
      assert.equal(resp.headers.get("content-encoding"), "br");
      assert.equal(resp.headers.get("content-type"), "text/html; charset=utf-8");
      assert.equal(resp.headers.get("vary"), "Accept-Encoding");
      for (const h of ["cache-control", "content-security-policy", "referrer-policy", "x-content-type-options"]) {
        assert(resp.headers.has(h));
        assert.equal(resp.headers.get(h), fallback.resp.headers.get(h));
      }
      assert.equal(brotliDecompressSync(await resp.arrayBuffer()).toString(), raw);
      const head = await ask(path, { method: "HEAD", headers });
      assert.equal(head.resp.headers.get("content-encoding"), "br");
      assert.equal(head.resp.body, null);
      const tag = resp.headers.get("etag");
      const cached = await ask(path, { headers: { ...headers, "If-None-Match": tag } });
      assert.equal(cached.resp.status, 304);
      assert.equal(cached.resp.headers.get("content-security-policy"), resp.headers.get("content-security-policy"));
      assert.equal(cached.resp.headers.get("etag"), tag);
      assert.equal(cached.resp.headers.get("vary"), "Accept-Encoding");
      assert.equal(cached.resp.body, null);
      const partial = await ask(path, { headers: { ...headers, Range: "bytes=0-9" } });
      assert.deepEqual(partial.asked.assets, [path]);
      assert(!partial.resp.headers.has("content-encoding"));
      const switched = await ask(path, { headers: { "Accept-Encoding": "br;q=0", "If-None-Match": tag } });
      assert.equal(switched.resp.status, 200);
      assert.notEqual(switched.resp.headers.get("etag"), tag);
      assert.equal(await switched.resp.text(), raw);
      for (const encoding of ["gzip", "identity", "br;q=0", ""]) {
        const plain = await ask(path, { headers }, { clientAcceptEncoding: encoding });
        assert.deepEqual(plain.asked.assets, [path]);
        assert.equal(plain.resp.headers.get("vary"), "Accept-Encoding");
        assert.equal(await plain.resp.text(), raw);
      }
      assert.equal((await ask(file, { headers })).resp.status, 404);
    } finally {
      site.delete(file);
    }
  }
});

test("the static host keeps neither sign-in address in the browser cache", () => {
  const headers = readFileSync(new URL("../../web/_headers", import.meta.url), "utf8");
  for (const path of ["/signed-in", "/app/signed-in"]) {
    const rule = headers.split("\n\n").find(block => block.startsWith(path + "\n"));
    assert.match(rule, /^ +Cache-Control: no-store, no-transform$/m, path);
  }
});

test("the sign-in callback serves only the front page and keeps its query out of asset requests", async () => {
  const callback = "/signed-in?code=example%2B1&state=a+b";
  const file = "/index.html.br";
  const raw = site.get("/")[1];
  const headers = { "Accept-Encoding": "br" };
  const fallback = await ask(callback, { headers });
  assert.deepEqual(fallback.asked, { assets: [file, "/"], server: [] });
  assert.equal(fallback.resp.headers.get("cache-control"), "no-store, no-transform");
  assert.equal(await fallback.resp.text(), raw);
  site.set(file, ["application/octet-stream", brotliCompressSync(raw)]);
  try {
    for (const br of [false, true]) {
      const path = br ? file : "/";
      const encoding = br ? headers : {};
      for (const method of ["GET", "HEAD"]) {
        for (const cached of [false, true]) {
          const tag = '"' + path + '"';
          const match = cached ? { "If-None-Match": tag } : {};
          const { resp, asked } = await ask(callback, { method, headers: { ...encoding, ...match } });
          assert.deepEqual(asked, { assets: [path], server: [] });
          assert.equal(resp.status, cached ? 304 : 200);
          assert.equal(resp.headers.get("etag"), tag);
          assert.equal(resp.headers.get("referrer-policy"), "no-referrer");
          assert.equal(resp.headers.get("content-type"), "text/html; charset=utf-8");
          assert.equal(resp.headers.get("content-encoding"), br ? "br" : null);
          assert.equal(resp.headers.get("vary"), "Accept-Encoding");
          assert.equal(resp.headers.get("cache-control"), "no-store, no-transform");
          if (cached || method === "HEAD") assert.equal(resp.body, null);
          else assert.equal(br ? brotliDecompressSync(await resp.arrayBuffer()).toString() : await resp.text(), raw);
        }
      }
    }
    const partial = await ask(callback, { headers: { ...headers, Range: "bytes=0-4" } });
    assert.deepEqual(partial.asked, { assets: ["/"], server: [] });
    assert.equal(partial.resp.headers.get("cache-control"), "no-store, no-transform");
    assert.equal((await ask("/signed-in")).resp.status, 200);
    for (const path of ["/signed-in/", "/signed-in.html"]) assert.equal((await ask(path)).resp.status, 404, path);
    assert.equal((await ask(callback, { method: "POST" })).resp.status, 404);
  } finally {
    site.delete(file);
  }
});

test("a missing asset is not cached and the same URL works after a rollback", async () => {
  const url = "https://monoid.link/assets/0123456789abcdef/boot-en.mjs";
  const immutable = "public, max-age=31536000, immutable";
  // The static host applies the /assets/* rule even to a missing file.
  let failure;
  const env = {
    ASSETS: {
      async fetch(req) {
        if (failure) return new Response(null, { status: failure, headers: { "Cache-Control": immutable } });
        const headers = { ETag: '"restored"' };
        if (req.headers.get("If-None-Match") === headers.ETag) return new Response(null, { status: 304, headers });
        return new Response("export {}", { headers });
      },
    },
  };
  for (const status of [404, 503]) {
    failure = status;
    for (const method of ["GET", "HEAD"]) {
      const request = new Request(url, { method, headers: { "Accept-Encoding": "br" } });
      const error = await worker.fetch(request, env);
      assert.equal(error.status, status);
      assert.equal(error.headers.get("cache-control"), "no-store");
      assert.equal(error.headers.get("x-content-type-options"), "nosniff");
      assert(!error.headers.has("content-encoding"));
    }
  }
  failure = null;
  const restored = await worker.fetch(new Request(url), env);
  assert.equal(restored.status, 200);
  assert.equal(await restored.text(), "export {}");
  assert.equal(restored.headers.get("cache-control"), immutable);
  const headers = { "If-None-Match": restored.headers.get("etag") };
  const unchanged = await worker.fetch(new Request(url, { headers }), env);
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.headers.get("cache-control"), immutable);
});

test("other missing static files cannot be cached either", async () => {
  for (const path of ["/assets/old/boot.css", "/cli/v0.0.1/monoid-link-linux-x64", "/missing.html"]) {
    const { resp } = await ask(path);
    assert.equal(resp.status, 404, path);
    assert.equal(resp.headers.get("cache-control"), "no-store", path);
  }
});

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

test("the app for Android comes from the site as it is, and stays for good", async () => {
  const { resp, asked } = await ask(APK);
  assert.equal(resp.status, 200);
  assert.equal(await resp.text(), "PK\x03\x04");
  assert.equal(resp.headers.get("content-type"), "application/vnd.android.package-archive");
  assert.equal(resp.headers.get("cache-control"), "public, max-age=31536000, immutable, no-transform");
  assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(asked, { assets: [APK], server: [] });
  assert.equal((await ask(APK, { method: "HEAD" })).resp.status, 200);
  assert.equal((await ask(APK, { headers: { "If-None-Match": '"' + APK + '"' } })).resp.status, 304);
  assert.equal((await ask(APK, { method: "POST" })).resp.status, 404);
});

test("a download of the app that broke off goes on from where it was", async () => {
  const [kept, said] = [APK, "/app/android.json"].map(name => site.get(name));
  const bytes = Buffer.from("PK\x03\x04 and all that follows");
  const size = bytes.length;
  const tag = '"' + APK + '"';
  site.set(APK, [null, bytes]);
  // (the host of the files says nowhere how long they are)
  const says = app => site.set("/app/android.json", [null, JSON.stringify(app)]);
  says({ build: 7, version: "0.1.0", bytes: size });
  try {
    for (host.piece of [1, 3, 10, size, 99]) {
      for (let from = 0; from < size; from++) {
        for (const last of ["", from, from + 1, from + 4, size - 1, size + 9]) {
          const { resp, asked } = await ask(APK, { headers: { Range: `bytes=${from}-${last}`, "If-Range": tag } });
          const to = last === "" ? size : Math.min(last + 1, size);
          const when = `${from}-${last} in pieces of ${host.piece}`;
          assert.equal(resp.status, 206, when);
          assert.deepEqual(Buffer.from(await resp.arrayBuffer()), bytes.subarray(from, to), when);
          assert.equal(resp.headers.get("content-range"), `bytes ${from}-${to - 1}/${size}`, when);
          assert.equal(resp.headers.get("content-length"), String(to - from), when);
          assert.equal(resp.headers.get("content-type"), "application/vnd.android.package-archive");
          assert.equal(resp.headers.get("cache-control"), "public, max-age=31536000, immutable, no-transform");
          assert.equal(resp.headers.get("etag"), tag);
          assert.equal(resp.headers.get("accept-ranges"), "bytes");
          assert.equal(resp.headers.get("x-content-type-options"), "nosniff");
          assert.deepEqual(asked, { assets: [APK, "/app/android.json"], server: [] });
        }
      }
    }
    host.piece = 3;
    await (await ask(APK, { headers: { Range: "bytes=4-8" } })).resp.arrayBuffer();
    assert(host.left && host.given < size, "what comes after it is not read");
    const some = (await ask(APK, { headers: { Range: "bytes=4-" } })).resp.body.getReader();
    await some.read();
    await some.cancel();
    assert(host.left && host.given < size, "whoever goes in the middle of it lets go of the file");

    const whole = async (headers, when) => {
      const { resp } = await ask(APK, { headers });
      assert.equal(resp.status, 200, when);
      assert.deepEqual(Buffer.from(await resp.arrayBuffer()), bytes, when);
      assert.equal(resp.headers.get("accept-ranges"), "bytes", when);
      assert(!resp.headers.has("content-range"), when);
    };
    await whole({}, "nothing is there yet");
    await whole({ Range: "bytes=4-", "If-Range": '"another"' }, "what is there is of another one");
    for (const Range of ["bytes=-4", "bytes=0-1,4-5", "bytes=9-4", "bytes=", "lines=4-", "bytes=4"]) {
      await whole({ Range }, Range);
    }
    says({ build: 8, version: "0.1.1", bytes: size + 9 });
    await whole({ Range: "bytes=4-" }, "how large another version is says nothing of this one");
    says({ build: 7, version: "0.1.0" });
    await whole({ Range: "bytes=4-" }, "how large it is was not written down");
    site.delete("/app/android.json");
    await whole({ Range: "bytes=4-" }, "nothing was written down");
    says({ build: 7, version: "0.1.0", bytes: size });

    const refused = async (headers, status, range) => {
      const { resp } = await ask(APK, { headers });
      assert.equal(resp.status, status);
      assert.equal(await resp.text(), "");
      assert.equal(resp.headers.get("content-range"), range);
      assert.equal(resp.headers.get("cache-control"), "no-store");
      assert(host.left, "nobody wants the file");
    };
    await refused({ Range: `bytes=${size}-` }, 416, `bytes */${size}`);
    await refused({ Range: "bytes=4-", "If-Match": '"another", "yet another"' }, 412, null);
    for (const one of [tag, `"another", ${tag}`, "*"]) {
      const { resp } = await ask(APK, { headers: { Range: "bytes=4-", "If-Match": one } });
      assert.equal(resp.status, 206, one);
      await resp.arrayBuffer();
    }

    const looks = await ask(APK, { method: "HEAD", headers: { Range: "bytes=4-" } });
    assert.deepEqual([looks.resp.status, looks.resp.headers.get("accept-ranges"), looks.asked.assets], [200, "bytes", [APK]]);
    assert.equal((await ask(APK, { headers: { Range: "bytes=4-", "If-None-Match": tag } })).resp.status, 304);
  } finally {
    host.piece = 3;
    site.set(APK, kept);
    site.set("/app/android.json", said);
  }
});

test("the address of an older app leads to where the newest is", async () => {
  const { resp, asked } = await ask("/app/monoid-link-0.0.9.apk?from=lin");
  assert.equal(resp.status, 302);
  assert.equal(resp.headers.get("location"), "https://monoid.link/app");
  assert.equal(resp.headers.get("cache-control"), "no-store", "it may be here again after a rollback");
  assert.equal(resp.headers.get("referrer-policy"), "no-referrer");
  assert.deepEqual(asked.server, []);
  for (const p of ["/app/monoid-link.apk", "/app/monoid-link-0.1.apk", "/app/other-0.1.0.apk", "/app/x/monoid-link-0.1.0.apk", APK + "/", APK + ".br"]) {
    assert.equal((await ask(p)).resp.status, 404, p);
  }
});

test("the page that gives out the app is there once there is an app, and like the front page", async () => {
  const PAGE = "/app/download";
  // The app or an old installer may still send someone here after a rollback.
  for (const method of ["GET", "HEAD"]) {
    for (const p of ["/app", "/app/", "/app?from=lin", PAGE]) {
      const { resp, asked } = await ask(p, { method });
      assert.equal(resp.status, 302, p);
      assert.equal(resp.headers.get("location"), "https://monoid.link/", p);
      assert.equal(resp.headers.get("cache-control"), "no-store", p);
      assert.equal(resp.headers.get("referrer-policy"), "no-referrer", p);
      assert.deepEqual(asked, { assets: [PAGE], server: [] }, p);
    }
  }
  assert.equal((await ask("/app", { method: "POST" })).resp.status, 404);
  site.set(PAGE, ["application/octet-stream", "<!doctype html><title>app</title>"]);
  try {
    const front = (await ask("/")).resp.headers;
    for (const p of ["/app", "/app/", "/app?from=lin"]) {
      const { resp, asked } = await ask(p);
      assert.equal(resp.status, 200, p);
      assert.equal(await resp.text(), "<!doctype html><title>app</title>", p);
      for (const h of ["content-type", "cache-control", "vary", "content-security-policy", "cross-origin-opener-policy",
        "referrer-policy", "x-frame-options", "x-content-type-options"]) {
        assert(resp.headers.has(h), h);
        assert.equal(resp.headers.get(h), front.get(h), p + " " + h);
      }
      assert.deepEqual(asked, { assets: [PAGE], server: [] }, p);
    }
    assert.equal((await ask("/app", { method: "HEAD" })).resp.status, 200);
    assert.equal((await ask("/app", { headers: { "If-None-Match": '"' + PAGE + '"' } })).resp.status, 304);
    assert.equal((await ask("/app", { method: "POST" })).resp.status, 404);
    for (const p of ["/app/other", "/app/download/", "/app/download.html", "/app/signed-in/", "/app/monoid-link.apk"]) {
      assert.equal((await ask(p)).resp.status, 404, p);
    }
    const back = await ask("/app/signed-in?code=c0de&state=5tate");
    assert.equal(await back.resp.text(), "<!doctype html><title>signed in</title>");
    assert.equal(back.resp.headers.get("cache-control"), "no-store, no-transform");
  } finally {
    site.delete(PAGE);
  }
});

test("the app is told which one is the newest, and asks again each time", async () => {
  const { resp, asked } = await ask("/app/android.json");
  assert.equal(resp.status, 200);
  assert.deepEqual(await resp.json(), {
    build: 7,
    version: "0.1.0",
    bytes: 1234,
    sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  });
  assert.equal(resp.headers.get("content-type"), "application/json");
  assert.equal(resp.headers.get("cache-control"), "public, max-age=0, must-revalidate, no-transform");
  assert.deepEqual(asked, { assets: ["/app/android.json"], server: [] });
  const says = site.get("/app/android.json");
  site.delete("/app/android.json");
  try {
    const none = await ask("/app/android.json");
    assert.equal(none.resp.status, 404, "the site has no app to give out");
    assert.equal(none.resp.headers.get("cache-control"), "no-store");
  } finally {
    site.set("/app/android.json", says);
  }
});

test("the static host says the same of the app as the Worker", () => {
  const headers = readFileSync(new URL("../../web/_headers", import.meta.url), "utf8");
  for (const [path, says] of [
    ["/app/monoid-link-*", ["Content-Type: application/vnd.android.package-archive", "Cache-Control: public, max-age=31536000, immutable, no-transform"]],
    ["/app/android.json", ["Cache-Control: public, max-age=0, must-revalidate, no-transform"]],
    ["/app/download", ["Content-Type: text/html; charset=utf-8", "Cache-Control: public, max-age=0, must-revalidate, no-transform"]],
  ]) {
    const rule = headers.split("\n\n").find(block => block.startsWith(path + "\n"));
    assert.deepEqual(rule?.trim().split("\n").slice(1).map(l => l.trim()), says, path);
  }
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

test("a code for another device opens the pairing page, and only its own line goes to the server", async () => {
  const page = await ask("/pair");
  assert.equal(page.resp.status, 200);
  assert.equal(await page.resp.text(), site.get("/pair")[1]);
  assert.equal(page.resp.headers.get("cache-control"), "public, max-age=0, must-revalidate, no-transform");
  assert.match(page.resp.headers.get("content-security-policy") ?? "", /connect-src 'self' wss:\/\/monoid\.link https:\/\/salix\.comma\.surf https:\/\/monoid\.stream wss:\/\/monoid\.stream https:\/\/\*\.pop\.monoid\.stream wss:\/\/\*\.pop\.monoid\.stream;/);
  assert.deepEqual(page.asked, { assets: ["/pair"], server: [] });
  site.set("/pair.html.br", ["application/octet-stream", brotliCompressSync(site.get("/pair")[1])]);
  const packed = await ask("/pair", { headers: { "Accept-Encoding": "br" } }).finally(() => site.delete("/pair.html.br"));
  assert.deepEqual(packed.asked, { assets: ["/pair.html.br"], server: [] });
  assert.equal(packed.resp.headers.get("content-encoding"), "br");

  const room = "0123456789abcdef0123456789abcdef";
  for (const role of ["app", "daemon"]) {
    // (the server is asked for just that, however it was written here)
    const { asked } = await ask(`/v2/ws?role=${role}&room%5Fid=${room}&kind=%73ession`);
    assert.deepEqual(asked, { assets: [], server: [`/v2/ws?kind=session&room_id=${room}&role=${role}`] });
  }
  for (const q of [
    "", "?kind=session", `?kind=session&room_id=${room}`, `?kind=session&room_id=${room}&role=server`, `?kind=session&room_id=${room.slice(1)}&role=app`,
    `?kind=session&room_id=${room.toUpperCase()}&role=app`, `?kind=enroll&room_id=${room}&role=app`, `?room_id=${room}&role=app`,
    `?kind=session&room_id=${room}&role=app&token=x`, `?kind=session&kind=enroll&room_id=${room}&role=app`,
  ]) {
    const { resp, asked } = await ask(`/v2/ws${q}`);
    assert.equal(resp.status, 404, q);
    assert.deepEqual(asked, { assets: [], server: [] }, q);
  }
  assert.equal((await ask(`/v2/ws?kind=session&room_id=${room}&role=app`, { method: "POST" })).resp.status, 404);
});

test("a phone is told at once which app may open the links, and that is our own", async () => {
  const { resp, asked } = await ask("/.well-known/assetlinks.json");
  assert.equal(resp.status, 200);
  assert.equal(resp.headers.get("content-type"), "application/json");
  assert.deepEqual(asked, { assets: ["/assetlinks.json"], server: [] });
  const says = await resp.json();
  assert.equal(says.length, 1);
  assert.deepEqual(says[0].relation, ["delegate_permission/common.handle_all_urls"]);
  const { namespace, package_name, sha256_cert_fingerprints: certs } = says[0].target;
  assert.deepEqual([namespace, package_name, certs.length], ["android_app", "surf.afk.monoidlink", 1]);
  assert.match(certs[0], /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/);
  assert.equal((await ask("/.well-known/other.json")).resp.status, 404);
});

test("where signing in for the app ends there is a page, and what stands in its address goes no further", async () => {
  const { resp, asked } = await ask("/app/signed-in?code=c0de&state=5tate");
  assert.equal(resp.status, 200);
  assert.equal(await resp.text(), "<!doctype html><title>signed in</title>");
  assert.equal(resp.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(resp.headers.get("cache-control"), "no-store, no-transform", "a browser keeps nothing under this address");
  const front = (await ask("/")).resp.headers;
  for (const h of ["content-security-policy", "referrer-policy", "x-frame-options", "x-content-type-options"]) {
    assert(resp.headers.has(h), h);
    assert.equal(resp.headers.get(h), front.get(h), h);
  }
  assert.deepEqual(asked, { assets: ["/app/signed-in"], server: [] });
  for (const p of ["/app", "/app/"]) assert.equal((await ask(p)).resp.status, 302, p);
  for (const p of ["/app/signed-in/", "/app/signed-in.html"]) assert.equal((await ask(p)).resp.status, 404, p);
});

test("the server is asked for its own paths only, and is told who asks by nobody but us", async () => {
  assert.deepEqual((await ask("/healthz")).asked.server, ["/healthz"]);
  assert.deepEqual((await ask("/api/v1/channels")).asked.server, ["/api/v1/channels"]);
  assert.deepEqual((await ask("/")).asked, { assets: ["/"], server: [] });
});

test("/privacy serves the front page with security headers", async () => {
  const front = (await ask("/")).resp.headers;
  const { resp, asked } = await ask("/privacy");
  assert.equal(resp.status, 200);
  assert.equal(await resp.text(), site.get("/")[1]);
  assert.deepEqual(asked, { assets: ["/"], server: [] });
  for (const h of ["content-type", "content-security-policy", "referrer-policy", "x-content-type-options"]) {
    assert.equal(resp.headers.get(h), front.get(h), h);
  }
});
