// The two installers, each as a person's AI runs it, on the system this runs on:
//   node --test packages/link_web_app/install.test.mjs
//
// Here https://monoid.link is a server of this test. It has what the site is built with: `web/install.*`, and the
// programs of the release `cli.json` names. The command for every `sh` is that of `link_core` (`CLI_INSTALL_COMMAND`,
// `format_room_join_command`), put together as `say_copy_ai_prompt` does; their own tests have it to the letter too. The
// other installer is run as an AI in PowerShell does that is told `install.ps1`, and as the installer itself says.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = JSON.parse(fs.readFileSync(path.join(here, "cli.json"), "utf8"));
const windows = process.platform === "win32";
const FILE = `monoid-link-${{ win32: "windows", darwin: "darwin", linux: "linux" }[process.platform]}-${process.arch}${windows ? ".exe" : ""}`;
const NAME = windows ? "monoid-link.exe" : "monoid-link";
const PROGRAM = `/cli/v${cli.version}/${FILE}`;
const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
// (whoever runs this may have it already: the computers here do not)
const PATH = process.env.PATH.split(path.delimiter).filter((d) => !fs.existsSync(path.join(d, NAME))).join(path.delimiter);

// An invite nobody made: one byte each for the version and the kind, then the chat, the link and what an AI checks.
const link = crypto.randomBytes(16);
const invite = "mlk1_" + Buffer.concat([
  Buffer.from([1, 1]), crypto.randomBytes(16), link, crypto.randomBytes(64), Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), crypto.randomBytes(32), Buffer.from([0]),
]).toString("base64url");
const h = link.toString("hex");
const redeem = `/api/v1/links/${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}/redeem`;

let program, origin, tmp;
let served = null; // what the site gives for the program
let cut = 1; // how much of an installer comes, of 1
const asked = [];
const site = http.createServer((req, res) => {
  asked.push(req.url);
  req.resume();
  const name = req.url.slice(1);
  if (req.url === PROGRAM) return res.end(served);
  if (name === "install.sh" || name === "install.ps1") {
    // (PowerShell has no `curl` to put another in the place of)
    const text = fs.readFileSync(path.join(here, "web", name), "utf8").replaceAll("https://monoid.link", name === "install.ps1" ? origin : "https://monoid.link");
    return res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(text.slice(0, Math.floor(text.length * cut)));
  }
  res.writeHead(404, { "content-type": "application/json" }).end('{"error":{"code":"not_found","message":"no such link"}}');
});

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "monoid-link-install-"));
  const url = `https://github.com/AFK-surf/monoid/releases/download/monoid-link-cli-v${cli.version}/${FILE}`;
  const resp = await fetch(url);
  assert.equal(resp.status, 200, url);
  program = Buffer.from(await resp.arrayBuffer());
  assert.equal(sha256(program), cli.files[FILE]);
  await new Promise((done) => site.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${site.address().port}`;
});
after(() => {
  site.closeAllConnections();
  site.close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

/** A home with nothing in it, whose `~/other` and `~/.local/bin` are on PATH. */
function home() {
  const dir = fs.mkdtempSync(path.join(tmp, "a home "));
  const bin = path.join(dir, ".local", "bin");
  fs.mkdirSync(path.join(dir, "temp"));
  return { dir, bin, other: path.join(dir, "other"), program: path.join(bin, NAME), all: () => (fs.existsSync(bin) ? fs.readdirSync(bin) : []) };
}

function run(file, args, env) {
  return new Promise((done, fail) => {
    const p = spawn(file, args, { env: { ...process.env, PATH, ...env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const out = [[], []];
    const said = () => out.map((o) => Buffer.concat(o).toString("utf8"));
    const late = setTimeout(() => {
      // (on Windows what it started goes on without it, and holds on to what is read here)
      if (windows) spawnSync("taskkill", ["/T", "/F", "/PID", String(p.pid)]);
      else p.kill("SIGKILL");
      fail(new Error(`not done after 40 s, having asked for ${asked}, and said:\n${said().join("\n")}`));
    }, 40_000);
    p.stdout.on("data", (d) => out[0].push(d));
    p.stderr.on("data", (d) => out[1].push(d));
    p.on("error", fail);
    p.on("close", (code) => {
      clearTimeout(late);
      const [stdout, stderr] = said();
      done({ code, stdout, stderr, said: `rc ${code}\n${stdout}\n${stderr}` });
    });
  });
}

/** One command, as the shell takes it that an AI has. */
const shells = {
  bash: (at, command) => {
    const fake = path.join(at.dir, "fake");
    fs.mkdirSync(fake, { recursive: true });
    // The site of this test in the place of https://monoid.link: the program only where nothing but https is let through.
    fs.writeFileSync(path.join(fake, "curl"), `#!/bin/sh
https=
for a do
  shift
  case $a in
    =https) https=1 a==http ;;
    https://monoid.link/cli/*) [ -n "$https" ] || exit 99; a=${origin}/\${a#https://monoid.link/} ;;
    https://monoid.link/*) a=${origin}/\${a#https://monoid.link/} ;;
  esac
  set -- "$@" "$a"
done
exec "$REAL_CURL" "$@"
`, { mode: 0o755 });
    const bash = windows ? path.join(process.env.ProgramFiles, "Git", "bin", "bash.exe") : "/bin/bash";
    return run(bash, ["-c", `export REAL_CURL="$(command -v curl)" PATH="$HOME/fake:$HOME/other:$HOME/.local/bin:$PATH"\n${command}`], { HOME: at.dir, USERPROFILE: at.dir });
  },
};
if (windows) {
  for (const shell of ["powershell", "pwsh"]) {
    shells[shell] = (at, command) => {
      const temp = path.join(at.dir, "temp");
      return run(shell, ["-NoProfile", "-Command", `${command}; exit $LASTEXITCODE`], {
        USERPROFILE: at.dir, HOME: at.dir, TEMP: temp, TMP: temp, LOCALAPPDATA: path.join(at.dir, "local"), PATH: `${at.other};${at.bin};${PATH}`,
      });
    };
  }
}
const SH = "curl -fsS https://monoid.link/install.sh | sh";
const join = (token) => `echo ${token} | monoid-link --server ${origin} room join`;
const ways = { "bash, install.sh": { sh: shells.bash, install: () => SH, then: " && ", script: "/install.sh" } };
if (windows) {
  for (const [name, sh] of Object.entries(shells)) {
    ways[`${name}, install.ps1`] = { sh, install: () => `powershell -c "irm ${origin}/install.ps1 | iex"`, then: "; ", script: "/install.ps1" };
    if (name !== "bash") ways[`${name}, install.ps1 in itself`] = { sh, install: () => `irm ${origin}/install.ps1 | iex`, then: "; ", script: "/install.ps1" };
  }
}

for (const [way, { sh, install, then, script }] of Object.entries(ways)) {
  test(`${way}: on a computer without it, it is installed and goes in with the invite`, async () => {
    const at = home();
    served = program;
    asked.length = 0;
    const first = await sh(at, install() + then + join(invite));
    assert.equal(sha256(fs.readFileSync(at.program)), cli.files[FILE], first.said);
    assert.deepEqual(at.all(), [NAME], "and nothing else is left there");
    assert.equal(first.stdout.trim(), `monoid-link ${cli.version}`, "and nothing else is said");
    assert.deepEqual(asked, [script, PROGRAM, redeem], `the invite is read whole, and is in no address: ${first.said}`);
    assert.equal(first.code, 8, `what monoid-link ends with where there is no such link: ${first.said}`);
    assert.match(first.stderr, /no such link/);
    assert.doesNotMatch(first.said, /mlk1_/);

    asked.length = 0;
    const again = await sh(at, install() + then + join("mlk1_not-an-invite"));
    assert.deepEqual(asked, [script], "the same one is there: nothing is downloaded, and nobody is asked about what is no invite");
    assert.equal(again.code, 2, again.said);
    assert.match(again.stderr, /invalid_token/);
  });

  test(`${way}: what is not the program of the release is not installed`, async () => {
    const at = home();
    fs.mkdirSync(at.bin, { recursive: true });
    const older = Buffer.concat([program, Buffer.from("older")]);
    fs.writeFileSync(at.program, older, { mode: 0o755 });
    served = Buffer.concat([program.subarray(0, -1), Buffer.from("x")]);
    const r = await sh(at, install());
    assert.equal(r.code, 1, r.said);
    assert.match(r.stderr, /SHA-256/);
    assert.deepEqual(at.all(), [NAME]);
    assert.ok(fs.readFileSync(at.program).equals(older), "the older one is as it was");
  });

  test(`${way}: one that is in another place on PATH is replaced there`, async () => {
    const at = home();
    const there = path.join(at.other, NAME);
    fs.mkdirSync(at.other);
    fs.writeFileSync(there, Buffer.concat([program, Buffer.from("older")]), { mode: 0o755 });
    served = program;
    const r = await sh(at, install());
    assert.equal(r.code, 0, r.said);
    assert.equal(sha256(fs.readFileSync(there)), cli.files[FILE], r.said);
    assert.deepEqual(at.all(), [], "and there is no second one");
    assert.equal(r.stdout.trim(), `monoid-link ${cli.version}`, "and nothing else is said");
  });

  test(`${way}: one that runs is replaced too, and runs on`, async () => {
    const at = home();
    fs.mkdirSync(at.bin, { recursive: true });
    fs.writeFileSync(at.program, Buffer.concat([program, Buffer.from("older")]), { mode: 0o755 });
    const running = spawn(at.program, ["mcp"], { env: { ...process.env, HOME: at.dir, USERPROFILE: at.dir }, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    const ended = new Promise((done) => running.on("close", done));
    await new Promise((done, fail) => running.on("spawn", done).on("error", fail));
    served = program;
    const r = await sh(at, install());
    assert.equal(r.code, 0, r.said);
    assert.equal(sha256(fs.readFileSync(at.program)), cli.files[FILE]);
    assert.equal(running.exitCode, null);
    running.kill();
    await ended;
    // (Windows keeps the file of the one that ran until the next time)
    assert.equal((await sh(at, install())).code, 0);
    assert.deepEqual(at.all(), [NAME]);
  });

  test(`${way}: of an installer that comes in half nothing is done`, async () => {
    const at = home();
    served = program;
    for (cut of [0.3, 0.6, 0.9, 0.99]) {
      asked.length = 0;
      const r = await sh(at, install());
      assert.deepEqual([asked, at.all()], [[script], []], `at ${cut}: ${r.said}`);
    }
    cut = 1;
  });
}

if (windows) {
  for (const shell of ["powershell", "pwsh"]) {
    test(`${shell}, install.ps1: PowerShell is not asked for a program that is not there`, async () => {
      const at = home();
      served = program;
      // (It says so of each name that it finds nowhere, after it went through all its modules for it.)
      const says = '$ExecutionContext.InvokeCommand.CommandNotFoundAction = { param($name) [Console]::Error.WriteLine("nowhere: $name") }';
      const r = await shells[shell](at, `${says}; irm ${origin}/install.ps1 | iex`);
      assert.equal(r.code, 0, r.said);
      assert.deepEqual(at.all(), [NAME], r.said);
      assert.doesNotMatch(r.said, /nowhere/);
    });
  }
}
