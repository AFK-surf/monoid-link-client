// Reproducible single-command build for monoid.link Web standalone `dist/` (macOS & Linux x64).
//
// Pinned external tool versions (fails loudly on any mismatch; never silently falls back):
//   - Node.js major: 24  (zlib.brotliCompressSync output can vary across Node/Brotli versions)
//   - binaryen (`wasm-opt`): 134.0.0  (`wasm-opt --version` must match `^wasm-opt version 134\b`)
//   - esbuild: 0.25.12  (`esbuild --version` must equal `0.25.12`)
//   - invar: 40-hex commit read from `pion.toml` and cross-checked against `pion.lock`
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
//   --esbuild PATH     Override `esbuild` binary (env: `ESBUILD` or `INVAR_ESBUILD`,
//                      else `<pkg>/node_modules/.bin/esbuild`, `<repo>/node_modules/.bin/esbuild`,
//                      `~/.cache/invar-component-tools/esbuild/node_modules/.bin/esbuild`, PATH).
//   --invar-dir DIR    Override `AFK-surf/invar` checkout dir (env: `INVAR_DIR`,
//                      else `$PION_HOME/git/checkouts/<invarRev>` defaulting to `~/.cache/pion`).
//   --skip-wasm-opt    Dev only: skip `wasm-opt`.
//   --skip-minify-js   Dev only: skip `esbuild --minify`.
//   --skip-precompress Dev only: skip brotli-11 `.br` sidecar generation.
//   --skip-cli         Dev only: leave the command line out (it is downloaded).
//
// Builds `link_web_app` for `wasm32`, runs pinned `wasm-opt` (`-Oz --enable-simd`),
// minifies JS/MJS assets with pinned `esbuild --minify`, places all immutable assets under
// `assets/<buildHash>/` with brotli-11 `.br` sidecars, rewrites `index.html` and `join.html`
// to reference `/assets/<buildHash>/...`, validates strict CSP hygiene, prints deterministic
// sha256 digests, and optionally writes `--manifest`.
//
// The command line that a person's AI runs goes out with the page, under `cli/v<version>/`: the files of the public
// release that `cli.json` names, each checked against its SHA-256 there. So whoever can open the page can install it,
// and the two always fit each other.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import zlib from "node:zlib";

const PINNED_NODE_MAJOR = 24;
const PINNED_BINARYEN_VERSION = "134.0.0";
const PINNED_BINARYEN_MAJOR = "134";
const PINNED_ESBUILD_VERSION = "0.25.12";
const INVAR_WEB_FILES = [
  "host.js",
  "host_webgpu.js",
  "inter.woff2",
  "pion_host_bridge.mjs",
  "pion_wasm_rt_web.min.mjs",
];
const APP_HASHED_FILES = [
  "boot.css",
  "boot.mjs",
  "favicon.svg",
  "store_core.mjs",
  "wipe-hash.js",
];
const MINIFY_JS_FILES = new Set([
  "boot.mjs",
  "host.js",
  "host_webgpu.js",
  "pion_host_bridge.mjs",
  "store_core.mjs",
  "wipe-hash.js",
]);
const PRECOMPRESS_EXTS = new Set([".wasm", ".js", ".mjs", ".css", ".svg"]);
const HASHED_FILES = [...INVAR_WEB_FILES, ...APP_HASHED_FILES, "link_web_app.wasm"].sort();
// Served under their own names. An `install.*` puts the command line of `cli.json` on a computer: it must name the same one.
const SITE_FILES = ["_headers", "install.ps1", "install.sh"];
const CLI_RELEASES = "https://github.com/AFK-surf/monoid/releases/download/monoid-link-cli-v";
const WASM_OPT_FLAGS = [
  "-Oz",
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
    esbuild: { type: "string" },
    "invar-dir": { type: "string" },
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

function readPinnedInvarRev() {
  const toml = fs.readFileSync(path.join(repoRoot, "pion.toml"), "utf8");
  const m = toml.match(/host_web\s*=\s*\{[^}]*git\s*=\s*"https:\/\/github\.com\/AFK-surf\/invar\.git"[^}]*rev\s*=\s*"([0-9a-f]{40})"/);
  if (!m) {
    throw new Error("Could not find pinned host_web invar rev in pion.toml");
  }
  const rev = m[1];
  const lock = fs.readFileSync(path.join(repoRoot, "pion.lock"), "utf8");
  const lockRe = new RegExp(`git\\s*=\\s*"https://github\\.com/AFK-surf/invar\\.git"[\\s\\S]{0,160}?rev\\s*=\\s*"${rev}"`);
  if (!lockRe.test(lock)) {
    throw new Error(`pion.lock does not match pion.toml invar rev ${rev}`);
  }
  return rev;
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

function resolveEsbuild() {
  const candidates = [];
  if (args.esbuild) candidates.push(path.resolve(args.esbuild));
  if (process.env.ESBUILD) candidates.push(path.resolve(process.env.ESBUILD));
  if (process.env.INVAR_ESBUILD) candidates.push(path.resolve(process.env.INVAR_ESBUILD));
  candidates.push(path.join(here, "node_modules/.bin/esbuild"));
  candidates.push(path.join(repoRoot, "node_modules/.bin/esbuild"));
  candidates.push(path.join(os.homedir(), ".cache/invar-component-tools/esbuild/node_modules/.bin/esbuild"));
  const found = findInPath("esbuild");
  if (found) candidates.push(found);
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error(
    `esbuild not found (requires esbuild@${PINNED_ESBUILD_VERSION}). Pass --esbuild PATH, set ESBUILD/INVAR_ESBUILD, or pass --skip-minify-js.`,
  );
}

function resolveInvarWebDir(invarRev) {
  const candidates = [];
  if (args["invar-dir"]) candidates.push(path.join(path.resolve(args["invar-dir"]), "web"));
  if (process.env.INVAR_DIR) candidates.push(path.join(path.resolve(process.env.INVAR_DIR), "web"));
  const pionHome = process.env.PION_HOME || path.join(os.homedir(), ".cache/pion");
  candidates.push(path.join(pionHome, "git/checkouts", invarRev, "web"));
  for (const dir of candidates) {
    if (INVAR_WEB_FILES.every((f) => fs.existsSync(path.join(dir, f)))) {
      return dir;
    }
  }
  throw new Error(
    `Could not locate invar/web for pinned rev ${invarRev}. Checked:\n  ${candidates.join("\n  ")}\nPass --invar-dir PATH pointing to a checkout of AFK-surf/invar at ${invarRev}.`,
  );
}

function assertStrictHtml(htmlPath, assetPrefix) {
  const html = fs.readFileSync(htmlPath, "utf8");
  if (/<style\b/i.test(html)) {
    throw new Error(`Inline <style> is forbidden in ${path.basename(htmlPath)}`);
  }
  const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)];
  for (const m of scripts) {
    if (!/\bsrc\s*=/i.test(m[1])) {
      throw new Error(`Inline <script> is forbidden in ${path.basename(htmlPath)}`);
    }
  }
  // The scrubber starts the request after removing the invitation from the address bar.
  const first = `<script src="${assetPrefix}/wipe-hash.js">`;
  if (scripts[0]?.[0] !== first || scripts.filter(([tag]) => tag.includes("wipe-hash.js")).length !== 1 ||
      /<link\b[^>]*\bhref="[^"]+\.wasm"/i.test(html)) {
    throw new Error(`Expected one synchronous wipe-hash.js first and no Wasm preload in ${path.basename(htmlPath)}`);
  }
}

function rewriteHtmlAssetRefs(html, assetPrefix) {
  let out = html;
  for (const name of HASHED_FILES) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(href|src)="/${escaped}"`, "g"), `$1="${assetPrefix}/${name}"`);
  }
  return out;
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

async function downloadCli(cli, dir) {
  fs.mkdirSync(dir, { recursive: true });
  await Promise.all(Object.entries(cli.files).map(async ([name, sha256]) => {
    const url = `${CLI_RELEASES}${cli.version}/${name}`;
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
    if (got !== sha256) throw new Error(`${url} has SHA-256 ${got}, not the ${sha256} of cli.json`);
    fs.writeFileSync(path.join(dir, name), bytes);
  }));
}

const cli = readCli();
for (const name of SITE_FILES) {
  if (name.startsWith("install.")) assertInstallsCli(name, cli);
}
const invarRev = readPinnedInvarRev();
const pionc = resolvePionc();
const pioncVersion = execFileSync(pionc, ["--version"], { encoding: "utf8" }).trim();
console.log(`invar_rev=${invarRev}`);
console.log(`pionc=${pionc}`);
console.log(`pionc_version=${pioncVersion}`);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "monoid-link-web-build-"));
try {
  const unoptWasm = path.join(tmpDir, "link_web_app.unopt.wasm");
  execFileSync(
    pionc,
    ["build", "--release", "--locked", "--target", "wasm32", "--no-wasm-opt", "-p", "link_web_app", "-o", unoptWasm],
    { cwd: repoRoot, stdio: "inherit" },
  );

  // Resolve invar/web after `pionc build --locked` so Pion's git checkout cache is warm.
  const invarWebDir = resolveInvarWebDir(invarRev);
  console.log(`invar_web_dir=${invarWebDir}`);

  let finalWasm = unoptWasm;
  let wasmOptVersion = "skipped";
  if (!args["skip-wasm-opt"]) {
    const wasmOpt = resolveWasmOpt();
    wasmOptVersion = execFileSync(wasmOpt, ["--version"], { encoding: "utf8" }).trim();
    if (!new RegExp(`^wasm-opt version ${PINNED_BINARYEN_MAJOR}\\b`).test(wasmOptVersion)) {
      throw new Error(
        `Unexpected wasm-opt version "${wasmOptVersion}"; expected binaryen@${PINNED_BINARYEN_VERSION} (major ${PINNED_BINARYEN_MAJOR}).`,
      );
    }
    const optWasm = path.join(tmpDir, "link_web_app.opt.wasm");
    execFileSync(wasmOpt, [...WASM_OPT_FLAGS, unoptWasm, "-o", optWasm], { stdio: "inherit" });
    finalWasm = optWasm;
  } else {
    console.warn("WARNING: --skip-wasm-opt set; output wasm is unoptimized (dev only)");
  }
  console.log(`wasm_opt_version=${wasmOptVersion}`);

  const stageDir = path.join(tmpDir, "assets");
  fs.mkdirSync(stageDir, { recursive: true });

  let esbuild = null;
  let esbuildVersion = "skipped";
  if (!args["skip-minify-js"]) {
    esbuild = resolveEsbuild();
    esbuildVersion = execFileSync(esbuild, ["--version"], { encoding: "utf8" }).trim();
    if (esbuildVersion !== PINNED_ESBUILD_VERSION) {
      throw new Error(
        `Unexpected esbuild version "${esbuildVersion}"; expected esbuild@${PINNED_ESBUILD_VERSION}.`,
      );
    }
  }
  console.log(`esbuild_version=${esbuildVersion}`);

  const copyMaybeMinify = (srcPath, name) => {
    const dstPath = path.join(stageDir, name);
    if (esbuild && MINIFY_JS_FILES.has(name)) {
      execFileSync(
        esbuild,
        [srcPath, "--minify", "--target=es2020", "--tsconfig-raw={}", `--outfile=${dstPath}`],
        { stdio: "inherit" },
      );
    } else {
      fs.copyFileSync(srcPath, dstPath);
    }
  };

  for (const f of INVAR_WEB_FILES) {
    copyMaybeMinify(path.join(invarWebDir, f), f);
  }
  // The bar of the loading page goes with the bytes of the program: `boot.mjs` is told how many there are.
  const sizeLine = "const WASM_SIZE = 0;";
  const bootParts = fs.readFileSync(path.join(here, "web", "boot.mjs"), "utf8").split(sizeLine);
  if (bootParts.length !== 2) {
    throw new Error(`web/boot.mjs must have \`${sizeLine}\` once`);
  }
  const sizedBoot = path.join(tmpDir, "boot.mjs");
  fs.writeFileSync(sizedBoot, bootParts.join(`const WASM_SIZE = ${fs.statSync(finalWasm).size};`), "utf8");
  for (const f of APP_HASHED_FILES) {
    copyMaybeMinify(f === "boot.mjs" ? sizedBoot : path.join(here, "web", f), f);
  }
  fs.copyFileSync(finalWasm, path.join(stageDir, "link_web_app.wasm"));

  const buildHashObj = crypto.createHash("sha256");
  for (const name of HASHED_FILES) {
    const buf = fs.readFileSync(path.join(stageDir, name));
    buildHashObj.update(name);
    buildHashObj.update("\0");
    buildHashObj.update(buf);
    buildHashObj.update("\0");
  }
  const buildHash = buildHashObj.digest("hex").slice(0, 16);
  const assetPrefix = `/assets/${buildHash}`;
  console.log(`build_hash=${buildHash}`);

  fs.rmSync(outDir, { recursive: true, force: true });
  const assetOutDir = path.join(outDir, "assets", buildHash);
  fs.mkdirSync(assetOutDir, { recursive: true });

  for (const name of HASHED_FILES) {
    const src = path.join(stageDir, name);
    const dst = path.join(assetOutDir, name);
    fs.copyFileSync(src, dst);
    if (!args["skip-precompress"] && PRECOMPRESS_EXTS.has(path.extname(name).toLowerCase())) {
      const raw = fs.readFileSync(src);
      const br = zlib.brotliCompressSync(raw, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
          [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
        },
      });
      if (br.length < raw.length) {
        fs.writeFileSync(dst + ".br", br);
      }
    }
  }

  if (!args["skip-cli"]) {
    await downloadCli(cli, path.join(outDir, "cli", `v${cli.version}`));
    console.log(`cli_version=${cli.version}`);
  }

  for (const name of SITE_FILES) {
    fs.copyFileSync(path.join(here, "web", name), path.join(outDir, name));
  }
  const indexHtmlRaw = fs.readFileSync(path.join(here, "web", "index.html"), "utf8");
  fs.writeFileSync(path.join(outDir, "index.html"), rewriteHtmlAssetRefs(indexHtmlRaw, assetPrefix), "utf8");

  const tmpJoinDir = path.join(tmpDir, "join");
  fs.mkdirSync(tmpJoinDir, { recursive: true });
  execFileSync(process.execPath, [path.join(here, "gen-join-html.mjs"), tmpJoinDir], { stdio: "inherit" });
  const joinHtmlRaw = fs.readFileSync(path.join(tmpJoinDir, "join.html"), "utf8");
  fs.writeFileSync(path.join(outDir, "join.html"), rewriteHtmlAssetRefs(joinHtmlRaw, assetPrefix), "utf8");

  assertStrictHtml(path.join(outDir, "index.html"), assetPrefix);
  assertStrictHtml(path.join(outDir, "join.html"), assetPrefix);

  const reportEntries = [
    ...["index.html", "join.html", ...SITE_FILES].map((rel) => ({ rel, path: path.join(outDir, rel) })),
    ...HASHED_FILES.map((name) => ({ rel: `assets/${buildHash}/${name}`, path: path.join(assetOutDir, name) })),
  ];
  let totalRaw = 0;
  let totalWireBr = 0;
  let totalGz = 0;
  console.log("=== DIST SHA256 ===");
  for (const item of reportEntries) {
    if (!fs.existsSync(item.path)) {
      throw new Error(`Missing required output file: ${item.rel}`);
    }
    const buf = fs.readFileSync(item.path);
    const sha = crypto.createHash("sha256").update(buf).digest("hex");
    const gz = zlib.gzipSync(buf, { level: 9 }).length;
    const brPath = item.path + ".br";
    const brLen = fs.existsSync(brPath) ? fs.statSync(brPath).size : buf.length;
    totalRaw += buf.length;
    totalGz += gz;
    totalWireBr += brLen;
    console.log(
      `${sha}  ${String(buf.length).padStart(8)}  br=${String(brLen).padStart(7)}  gz=${String(gz).padStart(7)}  ${item.rel}`,
    );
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
