// Reproducible single-command build for monoid.link Web standalone `dist/` (macOS & Linux x64).
//
// Pinned external tool versions (fails loudly on any mismatch; never silently falls back):
//   - Node.js major: 24  (zlib.brotliCompressSync output can vary across Node/Brotli versions)
//   - Binaryen 134 (`wasm-opt` and `wasm-split` in the same directory)
//   - vite-plus: 1.12.0  (Vite 8 + Rolldown + Oxc)
//   - pionc: built from the repo's pinned toolchain commit
//
// Usage:
//   node packages/link_web_app/build-dist.mjs [options]
//
// Options & environment variables:
//   --out DIR          Output directory (default: `packages/link_web_app/dist`).
//   --manifest PATH    Optional JSON manifest path listing every file in `out` as
//                      `{ build_hash, files: [{ path, bytes, sha256 }] }` sorted by POSIX
//                      relative path. Contains no timestamps and no local paths.
//   --pionc PATH       Override `pionc` binary (env: `PIONC`, else PATH lookup).
//   --wasm-opt PATH    Override `wasm-opt` binary (env: `WASM_OPT` or `PION_WASM_OPT`,
//                      else `<pkg>/node_modules/.bin/wasm-opt`, `<repo>/node_modules/.bin/wasm-opt`, PATH).
//   --skip-wasm-opt    Dev only: build a single unoptimized chat module.
//   --skip-minify-js   Dev only: skip JS/CSS minification.
//   --skip-precompress Dev only: skip brotli-11 `.br` sidecar generation.
//   --skip-cli         Dev only: leave out what is downloaded, the command line and the app for Android.
//
// Builds `link_web_app` for `wasm32`, runs pinned `wasm-opt` (`-Oz --enable-simd`),
// bundles/minifies JS/MJS/JSX/CSS assets with pinned `vite-plus` (Rolldown + Oxc),
// places each immutable asset under its own content hash with brotli-11 `.br` sidecars,
// rewrites `index.html` and `join.html` to reference the UI, validates strict CSP &
// Trusted Types hygiene, prints deterministic sha256 digests, and optionally writes `--manifest`.
//
// The command line that a person's AI runs goes out with the page, under `cli/v<version>/`: the files of the public
// release that `cli.json` names, each checked against its SHA-256 there. So whoever can open the page can install it,
// and the two always fit each other.
//
// So does the app for Android, `app/monoid-link-<version>.apk`: the one that `android.json` names. The app itself asks
// `app/android.json` whether there is a newer one. People get it from the page `app/download`, which the Worker shows at
// `/app`. While `android.json` says `null` there is no app to give out, and nothing of the site may speak of one.

import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import zlib from "node:zlib";

const execFileAsync = promisify(execFile);
const brotliCompressAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}
import { build as viteBuild } from "vite-plus";
import { appCode, downloadPage } from "./download-page.mjs";
import { checkPairCalls } from "./pair-calls.mjs";
import { avatarCount } from "./site/avatar.mjs";
import { locales } from "./site/locale.mjs";
import { shellWords } from "./site/shell-words.mjs";
import { chatWords } from "./site/chat-words.mjs";
import { siteWords } from "./site/site-words.mjs";
import { IDB_NAME } from "./web/store_core.mjs";
import { pairWords } from "./site/pair-words.mjs";

const PINNED_NODE_MAJOR = 24;
const PINNED_BINARYEN_VERSION = "134.0.0";
const PINNED_BINARYEN_MAJOR = "134";
const PINNED_VP_VERSION = "1.12.0";
const CORE = "link_web_app.wasm";
const PAIR = "link_web_pair.wasm";
const AVATARS = Array.from({ length: avatarCount }, (_, i) => `avatar-${i}.webp`);
const UI_FILES = [
  ...AVATARS,
  "boot.css", "room.mjs", "favicon.svg", "wipe-hash.js", "signed-in.js",
  "pair.css", "link_web_qr.wasm", "devices.mjs", "devices.css", "comma.mjs", "sheets.mjs", "meeting.mjs", "meeting.css",
  ...locales.flatMap(lang => [`boot-${lang}.mjs`, `pair-${lang}.mjs`]),
].sort();
const PRECOMPRESS_EXTS = new Set([".wasm", ".js", ".mjs", ".css", ".svg"]);
// Served under their own names. An `install.*` puts the command line of `cli.json` on a computer: it must name the same one.
// `assetlinks.json` says which app may open the links of the site: Android asks for it at `/.well-known/assetlinks.json`.
const SITE_FILES = ["_headers", "assetlinks.json", "install.ps1", "install.sh", "licenses.txt"];
// Where signing in for the app ends, for a phone that does not open the app there by itself. Served at its own name.
const SIGNED_IN = "app/signed-in";
// The page that gives out the app, and what only it loads.
const DOWNLOAD = "app/download";
const DOWNLOAD_FILES = ["app-code.svg", "download.css", "download.js"];
const CLI_RELEASES = "https://github.com/AFK-surf/monoid/releases/download/monoid-link-cli-v";
const ANDROID_RELEASES = "https://github.com/AFK-surf/monoid-link-client/releases/download/android-v";
const WASM_FEATURES = [
  "--enable-bulk-memory",
  "--enable-sign-ext",
  "--enable-nontrapping-float-to-int",
  "--enable-mutable-globals",
  "--enable-reference-types",
  "--enable-multivalue",
  "--enable-simd",
];

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

const { values: args } = parseArgs({
  options: {
    out: { type: "string" },
    manifest: { type: "string" },
    pionc: { type: "string" },
    "wasm-opt": { type: "string" },
    "skip-wasm-opt": { type: "boolean", default: false },
    "skip-minify-js": { type: "boolean", default: false },
    "skip-precompress": { type: "boolean", default: false },
    "skip-cli": { type: "boolean", default: false },
  },
});

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor !== PINNED_NODE_MAJOR) {
  throw new Error(
    `Unexpected Node.js version v${process.versions.node}; expected major ${PINNED_NODE_MAJOR}.`,
  );
}

const outDir = path.resolve(args.out || path.join(here, "dist"));
const outNorm = path.resolve(outDir);
if (outNorm === "/" || outNorm === repoRoot || outNorm === path.resolve(os.homedir())) {
  throw new Error(`Refusing to clean unsafe --out directory: ${outNorm}`);
}

function findInPath(binName) {
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, binName);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function resolvePionc() {
  if (args.pionc) return path.resolve(args.pionc);
  if (process.env.PIONC) return path.resolve(process.env.PIONC);
  const found = findInPath("pionc");
  if (found) return found;
  throw new Error("pionc not found; pass --pionc PATH or set PIONC");
}

function resolveWasmOpt() {
  const candidates = [];
  if (args["wasm-opt"]) candidates.push(path.resolve(args["wasm-opt"]));
  if (process.env.WASM_OPT) candidates.push(path.resolve(process.env.WASM_OPT));
  if (process.env.PION_WASM_OPT) candidates.push(path.resolve(process.env.PION_WASM_OPT));
  candidates.push(path.join(here, "node_modules/.bin/wasm-opt"));
  candidates.push(path.join(repoRoot, "node_modules/.bin/wasm-opt"));
  const found = findInPath("wasm-opt");
  if (found) candidates.push(found);
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error(
    `wasm-opt not found (requires binaryen@${PINNED_BINARYEN_VERSION}). Pass --wasm-opt PATH or set WASM_OPT.`,
  );
}

function assertSafeSources() {
  const sourceSink =
    /dangerouslySetInnerHTML|\.(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write|setHTMLUnsafe|\bsrcdoc\b|createContextualFragment|\binnerHTML\s*=\s*\{/;
  for (const ent of fs.readdirSync(path.join(here, "site"))) {
    if (!/\.(?:m?js|jsx)$/.test(ent) || ent.endsWith(".test.mjs")) continue;
    const src = fs.readFileSync(path.join(here, "site", ent), "utf8");
    if (sourceSink.test(src)) {
      throw new Error(`Forbidden HTML injection sink in site/${ent}`);
    }
  }
}

function assertSafeJsBundles(dir, names) {
  const forbidden = /\b(?:outerHTML|insertAdjacentHTML|document\.write|setHTMLUnsafe|srcdoc|createContextualFragment)\b/;
  const preactInnerHtml =
    /\.__html==[A-Za-z_$][\w$]*\.__html\|\|[A-Za-z_$][\w$]*\.__html==[A-Za-z_$][\w$]*\.innerHTML\)\|\|\([A-Za-z_$][\w$]*\.innerHTML=[A-Za-z_$][\w$]*\.__html\)/;
  for (const name of names) {
    if (!/\.(?:m?js)$/.test(name)) continue;
    const code = fs.readFileSync(path.join(dir, name), "utf8");
    if (forbidden.test(code)) {
      throw new Error(`Forbidden DOM HTML sink in built asset ${name}`);
    }
    if (name === "room.mjs") {
      // Preact's reconciler contains a single dead-branch innerHTML assignment behind
      // dangerouslySetInnerHTML. Reject any additional innerHTML occurrence or prop write.
      const innerMatches = [...code.matchAll(/\.innerHTML/g)];
      const dangerMatches = [...code.matchAll(/dangerouslySetInnerHTML/g)];
      if (innerMatches.length > 2 || dangerMatches.length > 2 || !preactInnerHtml.test(code)) {
        throw new Error(`Unexpected innerHTML/dangerouslySetInnerHTML pattern in ${name}`);
      }
      if (/dangerouslySetInnerHTML\s*[:=]/.test(code)) {
        throw new Error(`Application dangerouslySetInnerHTML usage found in ${name}`);
      }
    } else if (/dangerouslySetInnerHTML|\.innerHTML\b/.test(code)) {
      throw new Error(`Forbidden innerHTML/dangerouslySetInnerHTML in built asset ${name}`);
    }
  }
}

function assertVpVersion() {
  const pkgPath = path.join(here, "node_modules/vite-plus/package.json");
  if (!fs.existsSync(pkgPath)) {
    throw new Error(`vite-plus not found at ${pkgPath}; run npm ci in packages/link_web_app`);
  }
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (pkg.version !== PINNED_VP_VERSION) {
    throw new Error(`Expected vite-plus ${PINNED_VP_VERSION}, saw ${pkg.version}`);
  }
  console.log(`vite_plus_version=${pkg.version}`);
}

function assertStrictHtml(htmlPath, first, styleUrl) {
  const html = fs.readFileSync(htmlPath, "utf8");
  if (/<style\b/i.test(html)) {
    throw new Error(`Inline <style> is forbidden in ${path.basename(htmlPath)}`);
  }
  if (!/<textarea\b[^>]*\bid="ime"/i.test(html) || /<canvas\b|\s(?:style|on\w+)\s*=|\.woff2?\b/i.test(html)) {
    throw new Error(`Expected a native, externally styled composer in ${path.basename(htmlPath)}`);
  }
  const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)];
  for (const m of scripts) {
    if (!/\bsrc\s*=/i.test(m[1])) {
      throw new Error(`Inline <script> is forbidden in ${path.basename(htmlPath)}`);
    }
  }
  // The scrubber starts the request after removing the invitation from the address bar.
  if (scripts[0]?.[0] !== first || scripts.filter(([tag]) => tag.includes("wipe-hash.js")).length !== 1 ||
      /<link\b[^>]*\bhref="[^"]+\.wasm"/i.test(html)) {
    throw new Error(`Expected one synchronous wipe-hash.js first and no Wasm preload in ${path.basename(htmlPath)}`);
  }
  // Start the editor stylesheet in parallel without making it block the
  // scrubber. Both tags must name the same immutable file on both routes.
  const preload = html.indexOf(`<link rel="preload" href="${styleUrl}" as="style">`);
  const style = html.indexOf(`<link rel="stylesheet" href="${styleUrl}">`);
  if (preload < 0 || preload >= html.indexOf(first) || style <= html.indexOf(first)) {
    throw new Error(`Expected boot.css preloaded before the scrubber and applied after it in ${path.basename(htmlPath)}`);
  }
}

function shortHash(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16);
}

async function precompress(file) {
  if (args["skip-precompress"]) return;
  const raw = fs.readFileSync(file);
  const params = {
    [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
    [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
  };
  let br;
  // A 256 KiB window often helps the chat core. Keep the default on
  // builds where longer matches save more. Only the sidecar changes.
  if (path.basename(file) === CORE) {
    const [full, small] = await Promise.all([
      brotliCompressAsync(raw, { params }),
      brotliCompressAsync(raw, { params: { ...params, [zlib.constants.BROTLI_PARAM_LGWIN]: 18 } }),
    ]);
    br = small.length < full.length ? small : full;
  } else {
    br = await brotliCompressAsync(raw, { params });
  }
  if (br.length < raw.length) fs.writeFileSync(file + ".br", br);
}

function readCli() {
  const cli = JSON.parse(fs.readFileSync(path.join(here, "cli.json"), "utf8"));
  const names = Object.keys(cli.files);
  if (!/^\d+\.\d+\.\d+$/.test(cli.version) || names.length === 0 ||
      !names.every((n) => /^(monoid-link-[a-z0-9-]+(\.exe)?|SHA256SUMS)$/.test(n) && /^[0-9a-f]{64}$/.test(cli.files[n]))) {
    throw new Error("cli.json must name a version, and every file with its SHA-256");
  }
  return cli;
}

/** Each program under its own SHA-256, and no other. */
function assertInstallsCli(name, cli) {
  const text = fs.readFileSync(path.join(here, "web", name), "utf8");
  const programs = Object.entries(cli.files).filter(([file]) => file !== "SHA256SUMS");
  const says = name.endsWith(".ps1")
    ? [`$version = '${cli.version}'`, `$sum = '${cli.files["monoid-link-windows-x64.exe"]}'`]
    : [`version=${cli.version}`, ...programs.map(([file, sha256]) => `file=${file} sum=${sha256} ;;`)];
  const lines = text.split("\n").map((l) => l.trim());
  const missing = says.filter((l) => !lines.includes(l));
  if (missing.length > 0 || text.match(/\b[0-9a-f]{64}\b/g).length !== says.length - 1) {
    throw new Error(`web/${name} does not install the command line of cli.json (${cli.version}): ${missing[0] ?? "it names another file"}`);
  }
}

/** The app for Android that this site gives out, with its address here (`file`), or `null` while there is none. */
function readAndroid() {
  const app = JSON.parse(fs.readFileSync(path.join(here, "android.json"), "utf8"));
  if (app === null) return null;
  const { version, build, sha256 } = app;
  if (Object.keys(app).sort().join() !== "build,sha256,version" || !/^\d+\.\d+\.\d+$/.test(version) ||
      !Number.isSafeInteger(build) || build < 1 || !/^[0-9a-f]{64}$/.test(sha256)) {
    throw new Error("android.json must be null, or name the version, the build and the SHA-256 of the app");
  }
  return { version, build, sha256, file: `/app/monoid-link-${version}.apk` };
}

/** Writes what a public release has at `url` to `file`, if it is what `pinned` names. */
async function download(url, sha256, pinned, file) {
  let bytes = null;
  let why = "";
  for (let i = 0; i < 3 && bytes === null; i++) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (resp.ok) bytes = Buffer.from(await resp.arrayBuffer());
      else why = `HTTP ${resp.status}`;
    } catch (err) {
      why = String(err?.cause ?? err);
    }
  }
  if (bytes === null) throw new Error(`${url}: ${why}`);
  const got = crypto.createHash("sha256").update(bytes).digest("hex");
  if (got !== sha256) throw new Error(`${url} has SHA-256 ${got}, not the ${sha256} of ${pinned}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

const cli = readCli();
const android = readAndroid();
for (const name of SITE_FILES) {
  if (name.startsWith("install.")) assertInstallsCli(name, cli);
}
const pionc = resolvePionc();
const pioncVersion = execFileSync(pionc, ["--version"], { encoding: "utf8" }).trim();
console.log(`pionc=${pionc}`);
console.log(`pionc_version=${pioncVersion}`);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "monoid-link-web-build-"));
try {
  const stageDir = path.join(tmpDir, "assets");
  fs.mkdirSync(stageDir, { recursive: true });

  const wasmOpt = args["skip-wasm-opt"] ? null : resolveWasmOpt();
  const wasmSplit = wasmOpt && path.join(path.dirname(wasmOpt), "wasm-split");
  if (wasmOpt) {
    for (const [name, bin] of [["wasm-opt", wasmOpt], ["wasm-split", wasmSplit]]) {
      const version = execFileSync(bin, ["--version"], { encoding: "utf8" }).trim();
      if (!new RegExp(`^${name} version ${PINNED_BINARYEN_MAJOR}\\b`).test(version)) {
        throw new Error(`Unexpected ${name} version "${version}"; expected binaryen@${PINNED_BINARYEN_VERSION}.`);
      }
      console.log(`${name.replace("-", "_")}_version=${version}`);
    }
  } else {
    console.warn("WARNING: --skip-wasm-opt set; output wasm is unoptimized (dev only)");
  }

  // Only functions that wait for the second module may leave the core: they
  // run after a pairing command, or where the core checked `page.whole`.
  // Use the checked-in names, never a profile or the order of the functions.
  async function splitPair(named, flags) {
    const list = path.join(here, "pair-functions.txt");
    const names = fs.readFileSync(list, "utf8");
    const { stdout: report } = await execFileAsync(wasmOpt, [named, ...WASM_FEATURES, "-q", "--print-function-map", "--print-call-graph"],
      { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    checkPairCalls(report, names, fs.readFileSync(path.join(here, "pair-callers.txt"), "utf8"));

    // Both halves share the same memory and function table. Give their
    // imports and exports matching names so a different build cannot link.
    const prefix = shortHash(Buffer.concat([fs.readFileSync(named), Buffer.from(names)])) + ".";
    await execFileAsync(wasmSplit, [named, ...WASM_FEATURES, "--split-funcs", "@" + list,
      "--no-placeholders", "--strip-debug", "--import-namespace", "core", "--export-prefix", prefix,
      "-o1", path.join(tmpDir, CORE), "-o2", path.join(tmpDir, PAIR)]);
    await Promise.all([CORE, PAIR].map(part =>
      execFileAsync(wasmOpt, [path.join(tmpDir, part), ...WASM_FEATURES, "-Oz", ...flags, "-o", path.join(stageDir, part)])));
    const pairing = new WebAssembly.Module(fs.readFileSync(path.join(stageDir, PAIR)));
    const imports = WebAssembly.Module.imports(pairing);
    if (imports.some(i => i.module !== "core") || !imports.some(i => i.name.startsWith(prefix))) {
      throw new Error("Pairing must import from its own chat core only");
    }
  }

  // The release manifest records the commit. Embedding it in the module
  // would invalidate the browser's copy on every change to the UI.
  function compileWasmRaw(name) {
    const raw = path.join(tmpDir, name + ".unopt.wasm");
    const split = wasmOpt && name + ".wasm" === CORE;
    execFileSync(
      pionc,
      ["build", "--release", "--locked", "--target", "wasm32", "--no-provenance", "--no-wasm-opt", "--wasm-plugin",
        ...(split ? ["--wasm-names"] : []), "-p", name, "-o", raw],
      { cwd: repoRoot, stdio: "inherit" },
    );
    return raw;
  }
  async function optimizeWasm(name, raw, allowed, ...extraFlags) {
    const final = path.join(stageDir, name + ".wasm");
    const split = wasmOpt && name + ".wasm" === CORE;
    if (wasmOpt) {
      const output = split ? path.join(tmpDir, "named.wasm") : final;
      await execFileAsync(wasmOpt, ["-Oz", "--converge", ...WASM_FEATURES, ...extraFlags,
        ...(split ? ["-g"] : []), raw, "-o", output]);
      if (split) await splitPair(output, extraFlags);
    } else fs.copyFileSync(raw, final);
    const module = new WebAssembly.Module(fs.readFileSync(final));
    const unexpected = WebAssembly.Module.imports(module).filter(i =>
      i.module !== "web" || i.kind !== "function" || !allowed.test(i.name));
    if (unexpected.length) throw new Error(`Unexpected ${name} imports: ${unexpected.map(i => i.name).join(", ")}`);
  }

  assertVpVersion();

  // Only the labels depend on the language.
  const bundleJobs = [];
  function bundle(source, name, format, defines = {}) {
    bundleJobs.push({ source, name, format, defines });
  }
  bundle("boot.css", "boot.css");
  bundle("pair.css", "pair.css");
  bundle("devices.jsx", "devices.mjs", "es");
  bundle("devices.css", "devices.css");
  bundle("comma.mjs", "comma.mjs", "es");
  bundle("sheets.jsx", "sheets.mjs", "es");
  bundle("meeting.mjs", "meeting.mjs", "es");
  bundle("meeting.css", "meeting.css");
  const early = {}, headlines = {};
  for (const lang of locales) {
    const shell = shellWords[lang];
    const chat = chatWords(lang), site = siteWords(lang);
    // Send only the words needed above the fold before we have the module.
    const { title, lead, openInBrowser, addressCopied, source, ...laterSite } = site;
    const {
      download,
      bring,
      invite,
      inviteShort,
      firstLine,
      draft,
      message,
      send,
      close,
      copy,
      tryAgain,
      newChat,
      history,
      me,
      privacy,
      ...laterChat
    } = chat;
    early[lang] = [shell.htmlLang, shell.openingLink, shell.loadErrTitle, shell.reload];
    headlines[lang] = {
      title,
      lead,
      download,
      bring,
      invite,
      inviteShort,
      firstLine,
      draft,
      message,
      send,
      openInBrowser,
      addressCopied,
      close,
      copy,
      tryAgain,
      newChat,
      history,
      me,
      privacy,
      source,
    };
    const { htmlLang, reload, loadErrTitle, signedIn, notSignedIn, openApp, ...startup } = shell;
    const labels = { lang, shell: startup, chat: laterChat, site: laterSite };
    fs.writeFileSync(path.join(stageDir, "boot-" + lang + ".mjs"), "export default " + JSON.stringify(labels) + ";\n");
    bundle("pair.jsx", `pair-${lang}.mjs`, "es", {
      __LINK_LANG__: lang, __LINK_PAIR__: pairWords(lang),
    });
  }
  bundle("boot.mjs", "room.mjs", "es", { __LINK_WEB__: true });
  bundle("early.mjs", "wipe-hash.js", "iife", { __LINK_STORE__: IDB_NAME });
  bundle("signed-in.mjs", "signed-in.js", "iife", {
    __LINK_SIGNED_IN__: Object.fromEntries(locales.map(lang => {
      const { htmlLang, signedIn, notSignedIn, openApp } = shellWords[lang];
      return [lang, [htmlLang, signedIn, notSignedIn, openApp]];
    })),
  });
  if (android) {
    bundle("download.mjs", "download.js", "iife");
    bundle("download.css", "download.css");
  }

  const lazyUiBundles = new Set(["sheets.mjs", "devices.mjs", ...locales.map(lang => `pair-${lang}.mjs`)]);
  async function runBundle({ source, name, format, defines }) {
    process.env.NODE_ENV = "production";
    const input = path.join(here, "site", source);
    const isCss = name.endsWith(".css");
    const define = Object.fromEntries(Object.entries(defines).map(([k, v]) => [k, JSON.stringify(v)]));
    const jobOut = path.join(tmpDir, "vp-" + name.replace(/[^a-z0-9.-]/gi, "_"));
    fs.mkdirSync(jobOut, { recursive: true });
    await viteBuild({
      root: here,
      configFile: false,
      mode: "production",
      logLevel: "warn",
      publicDir: false,
      resolve: lazyUiBundles.has(name)
        ? { alias: [{ find: /^\.\/ui-runtime\.mjs$/, replacement: path.join(here, "site/ui-bridge.mjs") }] }
        : undefined,
      oxc: {
        jsx: { runtime: "classic", pragma: "h", pragmaFrag: "Fragment", development: false },
      },
      define,
      build: {
        outDir: jobOut,
        emptyOutDir: true,
        target: "es2020",
        cssTarget: ["chrome107", "safari15.4", "firefox115"],
        minify: args["skip-minify-js"] ? false : "oxc",
        cssMinify: args["skip-minify-js"] ? false : "lightningcss",
        modulePreload: false,
        rolldownOptions: {
          input,
          preserveEntrySignatures: format === "es" ? "exports-only" : false,
          output: isCss
            ? { assetFileNames: name }
            : {
                format,
                entryFileNames: name,
                codeSplitting: false,
                ...(format === "iife" ? { name: "__ml" } : {}),
              },
        },
      },
    });
    fs.copyFileSync(path.join(jobOut, name), path.join(stageDir, name));
  }

  // Run the two pionc builds serially to avoid cache contention, while
  // overlapping wasm-opt/wasm-split and Vite+ (Rolldown + Oxc) bundles with the rest.
  const bundlesPromise = mapLimit(bundleJobs, 2, runBundle);
  // Keeping larger single-caller functions separate makes this core
  // compress better under Brotli and gzip, even though the raw Wasm grows.
  const rawApp = compileWasmRaw("link_web_app");
  const optAppPromise = optimizeWasm("link_web_app", rawApp, /^ml_web_/, "--one-caller-inline-max-function-size=24");
  const rawQr = compileWasmRaw("link_web_qr");
  const optQrPromise = optimizeWasm("link_web_qr", rawQr, /^ml_qr_(read|draw)$/);
  assertSafeSources();
  await Promise.all([optAppPromise, optQrPromise, bundlesPromise]);
  if (!args["skip-minify-js"]) {
    assertSafeJsBundles(stageDir, bundleJobs.map(j => j.name));
  }

  if (android) {
    fs.writeFileSync(path.join(stageDir, "app-code.svg"), appCode(fs.readFileSync(path.join(stageDir, "link_web_qr.wasm"))));
  }

  fs.copyFileSync(path.join(here, "web", "favicon.svg"), path.join(stageDir, "favicon.svg"));

  for (const [i, name] of AVATARS.entries()) {
    fs.copyFileSync(path.join(here, "site", "avatars", i + ".webp"), path.join(stageDir, name));
  }

  // The page pins one consistent set of assets. A new core, stylesheet
  // or translation must not evict unchanged modules from the browser cache.
  const urls = {};
  const assets = [CORE, ...(wasmOpt ? [PAIR] : []), ...UI_FILES, ...(android ? DOWNLOAD_FILES : [])].map(name => {
    const src = path.join(stageDir, name);
    const hash = shortHash(fs.readFileSync(src));
    const rel = `assets/${hash}/${name}`;
    urls[name] = "/" + rel;
    return { src, rel };
  });
  fs.rmSync(outDir, { recursive: true, force: true });
  const toPrecompress = [];
  for (const { src, rel } of assets) {
    const dst = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    if (PRECOMPRESS_EXTS.has(path.extname(rel).toLowerCase())) toPrecompress.push(dst);
  }
  // Compress the largest assets (including link_web_app.wasm) first so they
  // finish alongside the smaller ones on Node's 4-thread libuv pool.
  toPrecompress.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  await mapLimit(toPrecompress, 4, precompress);

  if (!args["skip-cli"]) {
    await Promise.all([
      ...Object.entries(cli.files).map(([name, sha256]) => download(
        `${CLI_RELEASES}${cli.version}/${name}`, sha256, "cli.json", path.join(outDir, "cli", `v${cli.version}`, name))),
      ...(android ? [download(`${ANDROID_RELEASES}${android.version}/${path.posix.basename(android.file)}`,
        android.sha256, "android.json", path.join(outDir, android.file))] : []),
    ]);
    console.log(`cli_version=${cli.version}`);
    console.log(`android_version=${android ? `${android.version} (${android.build})` : "none"}`);
  }

  for (const name of SITE_FILES) {
    fs.copyFileSync(path.join(here, name === "licenses.txt" ? "site" : "web", name), path.join(outDir, name));
  }
  // The Worker forwards these headers from the file it serves, including
  // the compressed copy. Give the tiny script a head start on the CSS.
  // It alone can decide which locale module and core to request
  // (room.mjs is preloaded on / and /join).
  const preload = `<${urls["wipe-hash.js"]}>; rel=preload; as=script`;
  for (const route of ["/", "/join", "/pair", "/index.html.br", "/join.html.br", "/pair.html.br"]) {
    fs.appendFileSync(path.join(outDir, "_headers"), `\n${route}\n  Link: ${preload}\n`);
  }
  const layout = fs.readFileSync(path.join(here, "site", "index.html"), "utf8");
  const app = fs.readFileSync(path.join(here, "site", "app.html"), "utf8");
  // Data attributes carry URLs without starting speculative downloads.
  const modules = locales.flatMap(lang => ["boot", "pair"].map(name =>
    `data-${name}-${lang.toLowerCase()}="${urls[name + "-" + lang + ".mjs"]}"`));
  const pairing = `data-pair-css="${urls["pair.css"]}" data-qr="${urls["link_web_qr.wasm"]}"` +
    (wasmOpt ? ` data-pair-core="${urls[PAIR]}"` : "");
  const devices = `data-devices="${urls["devices.mjs"]}" data-devices-css="${urls["devices.css"]}" data-comma="${urls["comma.mjs"]}" data-sheets="${urls["sheets.mjs"]}" data-meeting="${urls["meeting.mjs"]}" data-meeting-css="${urls["meeting.css"]}"`;
  const avatars = AVATARS.map((name, i) => `data-avatar${i}="${urls[name]}"`);
  // Only this gives the chat its way to the app.
  const getApp = android ? ' data-app="/app"' : "";
  const data = words => JSON.stringify(words).replaceAll("&", "&amp;").replaceAll("'", "&#39;").replaceAll("<", "&lt;");
  const first = `<script src="${urls["wipe-hash.js"]}" data-early='${data(early)}' data-room="${urls["room.mjs"]}" data-core="${urls[CORE]}" ${pairing} ${devices} ${avatars.join(" ")} ${modules.join(" ")}${getApp}>`;
  // Only the head script starts the language module and core. Keep the
  // translated copy off that path, next to the heading it belongs to.
  const words = data(headlines);
  const pairingPage = layout
    .replace('id="hero"', () => `id="hero" data-words='${words}'`)
    .replace('<script src="/wipe-hash.js">', () => first)
    .replaceAll('href="/boot.css"', `href="${urls["boot.css"]}"`)
    .replace("<!-- composer -->", () => app)
    .replaceAll('"/favicon.svg"', `"${urls["favicon.svg"]}"`);
  // An embedded pairing page may only need to open a different browser.
  const hint = `<link rel="modulepreload" href="${urls["room.mjs"]}">`;
  const html = pairingPage.replace(first, () => hint + "\n  " + first);
  const buildHash = shortHash(html);
  console.log(`build_hash=${buildHash}`);
  // The invitation preview has its own title, with the same description and assets.
  const title = /<title>[^<]*<\/title>/;
  if (!title.test(html) || !/<meta name="description" content="[^"]+">/.test(html)) {
    throw new Error("Missing page title or description in site/index.html");
  }
  // Visiting the site from a chat must keep the original document and editor.
  const invitation = html.replace(title, "<title>有人邀你聊天</title>");
  const pages = [["index.html", html], ["join.html", invitation], ["pair.html", pairingPage]];
  await Promise.all(pages.map(([page, contents]) => {
    const file = path.join(outDir, page);
    fs.writeFileSync(file, contents);
    assertStrictHtml(file, first, urls["boot.css"]);
    return precompress(file);
  }));

  const signedIn = fs.readFileSync(path.join(here, "site", "signed-in.html"), "utf8")
    .replace('"/signed-in.js"', `"${urls["signed-in.js"]}"`)
    .replace('"/boot.css"', `"${urls["boot.css"]}"`)
    .replace('"/favicon.svg"', `"${urls["favicon.svg"]}"`);
  if (/<style\b|<script\b(?![^>]*\bsrc=)|\s(?:style|on\w+)\s*=/i.test(signedIn) || /(?:src|href)="(?!\/assets\/)/.test(signedIn)) {
    throw new Error(`Expected nothing inline and only built files in ${SIGNED_IN}`);
  }
  fs.mkdirSync(path.join(outDir, path.dirname(SIGNED_IN)), { recursive: true });
  fs.writeFileSync(path.join(outDir, SIGNED_IN), signedIn);
  // What the app asks to find out whether there is a newer one (`newest.pion` of `link_app` reads it). The Worker reads there
  // how large the app is, to give out a part of it.
  if (android) {
    const bytes = fs.statSync(path.join(outDir, android.file), { throwIfNoEntry: false })?.size;
    fs.writeFileSync(path.join(outDir, "app/android.json"), JSON.stringify({ build: android.build, version: android.version, bytes, sha256: android.sha256 }) + "\n");
    fs.writeFileSync(path.join(outDir, DOWNLOAD),
      downloadPage(fs.readFileSync(path.join(here, "site", "download.html"), "utf8"), { ...android, bytes }, urls));
  }

  const reportEntries = [
    ...["index.html", "join.html", "pair.html", SIGNED_IN, ...(android ? [DOWNLOAD] : []), ...SITE_FILES]
      .map((rel) => ({ rel, path: path.join(outDir, rel) })),
    ...assets.map(({ rel }) => ({ rel, path: path.join(outDir, rel) })),
  ];
  let totalRaw = 0;
  let totalWireBr = 0;
  let totalGz = 0;
  console.log("=== DIST SHA256 ===");
  const reportRows = await mapLimit(reportEntries, 4, async item => {
    if (!fs.existsSync(item.path)) {
      throw new Error(`Missing required output file: ${item.rel}`);
    }
    const buf = fs.readFileSync(item.path);
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    const gz = (await gzipAsync(buf, { level: 9 })).length;
    const brPath = item.path + ".br";
    const brLen = fs.existsSync(brPath) ? fs.statSync(brPath).size : buf.length;
    return {
      raw: buf.length, gz, brLen,
      line: `${sha}  ${String(buf.length).padStart(8)}  br=${String(brLen).padStart(7)}  gz=${String(gz).padStart(7)}  ${item.rel}`,
    };
  });
  for (const row of reportRows) {
    totalRaw += row.raw;
    totalGz += row.gz;
    totalWireBr += row.brLen;
    console.log(row.line);
  }
  const collectFiles = (dir, prefix = "") => {
    const out = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        out.push(...collectFiles(full, rel));
      } else if (ent.isFile()) {
        out.push({ rel, path: full });
      }
    }
    return out;
  };
  const allDistFiles = collectFiles(outDir).sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const manifestFiles = allDistFiles.map((item) => {
    const buf = fs.readFileSync(item.path);
    return {
      path: item.rel,
      bytes: buf.length,
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
    };
  });
  if (args.manifest) {
    const manifestPath = path.resolve(args.manifest);
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ build_hash: buildHash, files: manifestFiles }, null, 2) + "\n",
      "utf8",
    );
    console.log(`MANIFEST=${manifestPath}`);
  }
  console.log(`TOTAL_RAW=${totalRaw} TOTAL_BR=${totalWireBr} TOTAL_GZ=${totalGz}`);
  console.log(`OUT_DIR=${outDir}`);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
