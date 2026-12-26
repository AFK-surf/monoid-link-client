// Generates `join.html` from `index.html` with invite-link preview title & description.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = process.argv[2] ? path.resolve(process.argv[2]) : path.join(here, "web");
const srcPath = path.join(process.argv[3] || path.join(here, "web"), "index.html");
const src = fs.readFileSync(srcPath, "utf8");

const titleRe = /<title>[^<]*<\/title>/;
const descRe = /<meta name="description" content="[^"]*">/;
if (!titleRe.test(src) || !descRe.test(src)) {
  throw new Error("index.html is missing <title> or <meta name=\"description\">");
}

const joinHtml = src
  .replace(titleRe, "<title>有人邀你聊天</title>")
  .replace(descRe, '<meta name="description" content="点开就能聊，不用注册。">');

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "join.html"), joinHtml, "utf8");
