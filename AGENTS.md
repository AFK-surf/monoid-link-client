# AGENTS.md

Client-only repository rules for `monoid-link-client`.

## Hygiene

- Do not commit secrets, tokens, real employee emails, customer names, internal host names, or private chat links. Use fictional identities such as `Lin` (`lin@example.com`) and `Maya` (`maya@example.com`).
- Do not add `Co-Authored-By` trailers or bot footers to commits.
- Keep `packages/link_keystore/native/quirc/LICENSE` and all upstream copyright headers intact.

## Architecture Rules

- Keep `packages/link_core` pure: no `World`, no global mutable state, no closures in verification paths, and no floating-point arithmetic in clock or counter logic (use integer `Int64` milliseconds).
- Keep `packages/link_agent` pure too: the caller has the network, the clock, the randomness and the storage. It takes crypto and roster checks from `link_core` and never makes its own.
- `station_plugin` builds one module with its own compiler (`station_plugin/TOOLCHAIN`), not this workspace's. A change to `link_core` or `link_agent` changes the module too: each step of it has a fixed fuel, so CI runs the plugin's tests against the built module.
- Use `assert`, never `debug_assert`, in the plugin's tests: they run in release mode against the module, and a release build leaves `debug_assert` out.
- Keep all domain separation tags unchanged unless the wire version is intentionally bumped.
- Keep `DEFAULT_SERVER_URL`, `OFFICIAL_SERVICE_ID`, and `official_server_urls()` defined once in `packages/link_core/src/collab.pion` (re-exported by `packages/link_ui/src/default_server.pion`), and do not reintroduce `relay.monoid.link`.
- Never weaken local verification checks, `0600` file-permission checks, or fail-closed error handling for corrupt local state.
- Preserve deterministic test vectors in `vectors/protocol_vectors.json` using fictional data only.

## CI and Verification

- Keep `.github/workflows/ci.yml` secret-free and safe for external pull requests (`permissions: contents: read`, no cache writes on pull requests).
- Keep CI jobs within `timeout-minutes: 8`.
- Run `pionc check --locked && pionc test --locked` before pushing.
