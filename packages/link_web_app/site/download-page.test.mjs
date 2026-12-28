import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { downloadPage } from "../download-page.mjs";

const html = readFileSync(new URL("download.html", import.meta.url), "utf8");
const app = { version: "0.1.0", build: 7, file: "/app/monoid-link-0.1.0.apk" };
const urls = Object.fromEntries(["app-code.svg", "boot.css", "download.css", "download.js", "favicon.svg"]
  .map(name => [name, "/assets/0123456789abcdef/" + name]));

test("the page gives out the one app of this build, from the files of this build", () => {
  const page = downloadPage(html, app, urls);
  assert.match(page, /<a class="primary" href="\/app\/monoid-link-0\.1\.0\.apk" data-word="download">/);
  assert.match(page, /<\/span> 0\.1\.0<br><span data-word="requires"><\/span><\/p>/);
  const sized = downloadPage(html, { ...app, bytes: 13_380_250 }, urls);
  assert.equal(sized, page.replace("0.1.0<br>", "0.1.0 · 13.4 MB<br>"));
  assert(!page.includes("<!--"), "a place that nothing was put in");
  for (const url of Object.values(urls)) assert(page.includes('"' + url + '"'), url);
  // A phone must not load the code just because it stands there.
  assert(!/\ssrc="[^"]*app-code\.svg"/.test(page));
});

test("anything inline, another address or a file that was not built fails the build", () => {
  const { "app-code.svg": code, ...missing } = urls;
  for (const [page, files] of [
    [html.replace("<body>", "<body><script>go()</script>"), urls],
    [html.replace("<body>", "<body><style></style>"), urls],
    [html.replace("<body>", '<body style="color: red">'), urls],
    [html.replace("<body>", '<body onload="go()">'), urls],
    [html.replace("<body>", '<body><a href="https://example.com/"></a>'), urls],
    [html.replace("/app.apk", "/other.apk"), urls],
    [html, missing],
  ]) {
    assert.throws(() => downloadPage(page, app, files), /site\/download\.html/);
  }
});
