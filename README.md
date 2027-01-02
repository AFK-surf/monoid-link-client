# monoid-link-client

Client libraries, native keystore bridge, UI packages, and deterministic protocol test vectors for monoid.link.

## Packages

- `packages/link_core` — Pure cryptographic protocol core (personal key chain, signed roster chains, HPKE epoch boxes of suite 1 (X25519) and suite 2 (X-Wing: ML-KEM-768 with X25519, against an attacker with a quantum computer), envelopes, tokens, HTTP PoP, approval hashes, CPace pairing, and grant validation).
- `packages/link_agent` — An agent's side of a room as pure logic: using an invite, signed requests, the checked room log, reading and sending. The caller brings the network, clock, randomness and storage.
- `packages/link_transport` — Connections of a native client: `Wire`, bytes both ways over TLS through the system's proxy, whose waiting thread another one can wake, and over it the RFC 6455 WebSocket client for `/v1/ws` and `/v2/ws`.
- `packages/link_keystore` — Native hardware P-256 user-presence bridge for macOS, iOS, Android, Windows, and Linux, plus Android QR decoding via vendored `quirc`. Also the system store for the keys that seal local files; on a Linux without a Secret Service such a key is only a `0600` file.
- `packages/link_runtime` — Client runtime loops, local state (`0600`; identity, chat keys, invites, friends, the list of chats, messages and names are sealed), WebSocket synchronization, and pairing orchestration.
- `packages/link_model` — Chat snapshots, worker commands and events, and the wording shared by native and web clients. Put shared translations in `src/words.pion` and pass the language explicitly.
- `packages/link_ui` — Desktop and mobile UI components, QR rendering, and the native entry points for the shared model.
- `packages/link_web_runtime` — Runs the chat protocol, verification, synchronization and recovery. It keeps nothing outside of a `WebPage` and imports nothing from where it runs. The page, an app or a test starts one with a `Host`: its clock, random bytes, network and storage.
- `packages/link_app` — Runs that core in an app. One thread has the core, its clocks, what it keeps and its requests; the threads of the connections and of the files only carry bytes to it. What is kept is sealed before it is written. An app that no store updates asks the server whether there is a newer one (`Place::release`). The app gets events to show and gives commands back; it brings the screens, and says when the system woke it.
- `packages/link_web_app` — Browser UI, typed commands and display events. The page uses native HTML controls, CSS and one script for the browser's language. It is the browser's `Host` for the core, and shares the chat model and core with the app.
- `vectors/protocol_vectors.json` — Deterministic fictional test vectors for protocol version 1.1 (`suite_id = 1`; those of suite 2 are in `packages/link_core/suite2_test.pion`). `link_runtime` tests its `join_link`, `join_text`, `join_name`, `shown_names` and `message_text`.
- `vectors/device_pair_vectors.json` — One whole meeting of two devices, each of which gives the other its chats (`packages/link_core/src/device_pair.pion`), byte for byte. `link_runtime` holds it again with `link_core`; `vectors/device_pair.test.mjs` works it out with Node's own primitives alone.
- `vectors/agent_invite_vectors.json` — The short invite of an AI (`packages/link_core/src/agent_invite.pion`), its keys and two cards sealed for whoever holds it. `link_runtime` comes to the same bytes with `link_core`, `vectors/agent_invite.test.mjs` with Node alone.
- `vectors/afk_login_vectors.json` — What a device signs as somebody signs in with AFK ID, and what it seals for each device that it rings at (`packages/link_core/src/account.pion`). `link_runtime` comes to the same bytes with `link_core`, `vectors/afk_login.test.mjs` with Node alone.

## Build and Test

Use the pinned `pionc` toolchain listed in `.github/workflows/ci.yml`:

```sh
pionc check --locked
pionc test --locked
```

Two `link_runtime` tests need a running relay. Without `MONOID_LINK_LIVE_E2E_JSON` or `MONOID_LINK_DUAL_E2E_JSON` they return at once and still count as passed, so CI does not cover them.

### Standalone web page

Use Node 24, `npm ci` inside `packages/link_web_app` (installs locked `vite-plus` / Vite+ with Vite 8, Rolldown, Oxc, Oxlint and Oxfmt), Binaryen 134.a (`wasm-opt` and `wasm-split` in the same directory) and the pinned Pion compiler. Run from the repository root. Set `CHROME` to a Chrome executable for the browser tests if `google-chrome` is unavailable.

```sh
(cd packages/link_web_app && npm ci && npm run check)
node --test --test-concurrency=1 packages/link_web_app/site/*.test.mjs packages/link_web_app/site/tests/*.test.mjs
node packages/link_web_app/build-dist.mjs --skip-cli
node --test packages/link_web_app/tests/entry.mjs
```

The entry tests use the page Worker and the built files on loopback. Chrome types into the editor while the Wasm response is held back, then checks the draft once the chat is ready. For a new visitor or someone using a single device, both `/` and `/join` have a 300 KB budget per language. This includes the files a desktop prepares at idle to show a code. A returning visitor with several devices and an empty browser cache also downloads the second module at idle for sync. Count that file separately when reporting the total for those visits. Set `LINK_WEB_DIST` if you passed a custom `--out` path.

The chat core runs on its own. The page loads the matching `link_web_pair.wasm` in three cases only: a person shows or scans a code, a person signs in or another device of theirs rings, or a person with more than one device has the chat ready. In the third case the page waits until it is idle, and the core then keeps those devices in step. The two modules share memory and a function table. Keep `packages/link_web_app/pair-functions.txt` restricted to functions that can run only once the module is there: after a command to pair or to sign in, or where the core checked `page.whole` (`is_whole`, `finish_sync`). When updating Pion, review renamed functions and their callers before changing the list. A missing function fails the build.

For a release, omit `--skip-cli` so the builder downloads and checks the installers' binaries and the app for Android. `packages/link_web_app/cli.json` and `android.json` name them, each with its SHA-256. While `android.json` says `null` the site has no app to give out and does not speak of one. An app that is out asks the site's `/app/android.json` whether there is a newer one, so a new version is out for the people who have it once the site has it. The Worker gives out parts of the app too, so a download that broke off goes on from where it was. The Worker serves the resulting `packages/link_web_app/dist` directory. The first script removes the invitation fragment before fetching the core and the localized module. A draft can be typed before WebAssembly finishes loading. The standalone page needs no separate Invar checkout or browser host. To roll back, redeploy the complete earlier build or rebuild its original commit. The previous page can read the existing encrypted store.

The build checks every direct call from the chat core into the second module against `packages/link_web_app/pair-callers.txt`. It reads the optimized call graph just before splitting, while both functions still have names. For each change shown by the build, check that the caller can reach that function only after the second module is installed. Then update the reviewed pairs, one `caller -> callee` per line. This check covers direct calls only. The browser tests still need to exercise startup and ordinary chats without the second module.

## CI Platform Coverage

`.github/workflows/ci.yml` runs on `ubuntu-latest` with no repository secrets and executes:

- default-server constant guard across `packages/`
- cut supervision control guard (`approve_send`, `msg_budget`, `sent_count`)
- `pionc check --locked` and `pionc test --locked` (Linux x64)
- Web build, Worker, browser, startup and download size tests

Native platform keystore code is **not** compiled or tested by this CI workflow:

| Platform | Files | Built / Tested in CI |
| --- | --- | --- |
| Linux (Pion packages + tests) | `packages/link_*`, `vectors/` | Yes (`ubuntu-latest`) |
| macOS / iOS | `packages/link_keystore/native/{keystore_apple.m,secret_apple.m}` | No |
| Windows | `packages/link_keystore/native/{keystore_windows.c,secret_windows.c}` | No |
| Android (NDK + Java + `quirc`) | `packages/link_keystore/native/{keystore_android.c,secret_android.c,qr_decode.c,quirc/*}`, `packages/link_keystore/android/*.java` | No |

## Secret Scanning

`.gitleaks.toml` extends the default ruleset and allowlists only three exact synthetic `generic-api-key` values, each only in its own file (no file is ignored as a whole):

- `packages/link_runtime/src/net_worker_test.pion`: synthetic outbox canary string `ULTRA_SECRET_NEVER_ON_DISK_9981` (now in the history alone)
- `vectors/protocol_vectors.json`: fictional deterministic `r0_epoch_key_commit` vector value
- `vectors/protocol_vectors.json`: fictional deterministic `app_token` vector value

## License

- First-party code is licensed under the MIT License (`LICENSE`).
- `packages/link_keystore/native/quirc/` is vendored under the ISC License (`packages/link_keystore/native/quirc/LICENSE`).
