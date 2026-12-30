# AGENTS.md

Client-only repository rules for `monoid-link-client`.

## Hygiene

- Do not commit secrets, tokens, real employee emails, customer names, internal host names, or private chat links. Use fictional identities such as `Lin` (`lin@example.com`) and `Maya` (`maya@example.com`).
- Do not add `Co-Authored-By` trailers or bot footers to commits.
- Keep `packages/link_keystore/native/quirc/LICENSE` and all upstream copyright headers intact.

## Architecture Rules

- Keep `packages/link_core` pure: no `World`, no global mutable state, no closures in verification paths, and no floating-point arithmetic in clock or counter logic (use integer `Int64` milliseconds).
- Keep `packages/link_agent` pure too: the caller has the network, the clock, the randomness and the storage. It takes crypto and roster checks from `link_core` and never makes its own.
- Keep `packages/link_web_runtime` free of module-level mutable state and of imports from where it runs. What it needs from outside goes through `Host` (`src/host.pion`), so one process can have several `WebPage`s. Each `WebPage` belongs to one thread.
- Keep everything `packages/link_app` knows on the core's one thread. Other threads carry bytes and files, and say what happened through the one queue (`Heard`); they share nothing else with it. It hears all that has come before it says anything outside of the app (`Heard::SoFar`): what still waits there may be the end of that. A wait is over only if that mark was put there after its end, however late it is by now, and so is the second between two rounds: it says something of no more than ten chats at once, and then nothing for a second (`most_at_once`, `round_ms`). The shells count on that. What its person saw, and since when something waits, the page takes note of after each thing it is told (`WebPage::takes_note`), and never only as something is said: by then either may be past again. Write the element type of every `Channel::new`.
- `link_app` seals what it keeps before it writes it, writes it beside the old one and puts it in place in one step. What cannot be read now is left as it is, and is wiped only when its person asks for that. One thing lies there as it is: which app is the newest (`newest.pion`). It is no secret, and has to be known where the chats cannot be opened.
- Signing in (`sign_in.pion`) says who somebody is and lets a device ring at the others of that account, and no more. Chats come over by the pairing alone (`pair.pion`), after a yes on both devices to the same digits. A yes names the digits that were up as it was given (`Cmd::PairYes`), and counts for no others. Neither whoever gets into the account nor the server may get a chat by it.
- What is new in a chat is decided in one place (`unseen.pion`): how far its person saw it, on whichever of their devices, and the one thing an app says of it outside of itself. A shell puts that up and takes it down (`App::run`, `outside`), says what came of it (`Went`: they may have waved it off, or the system lets nothing be there), and decides nothing of it. Where they are in the app only its screens know: they say it as soon as the chats are there, even if they stay as they are (`Cmd::ChatUp`, `Cmd::ElseUp`), and till then nothing counts as seen, and nothing of the chats is said outside while they look (`Up::Unsaid`). A page that stands before the chats is neither one of them nor the list (`Cmd::ElseUp`). What is up there is the system's to know: the shell says it as the app starts (`up`), each notice with the mark it was given, and no copy of that is kept. All that a notice goes by is kept before it is put up, whatever way it came in: that is made sure of where the notice is said (`hands_over`), and nowhere else. That they were told of it is kept after that, once it is up. How far they saw it goes to their other devices sealed (`own_state.pion`), so the server does not learn it. That is as far as the chat brought them something new on the device they saw it on (`StoredNews::read`), and no further: it may have messages that are for another one of theirs alone. So what is new is counted by the messages that are on the device (`counts_here`), whatever the one had counted that gave it the chat.
- Whether an app has all that the server had for its person is decided in one place, too (`known.pion`), and a shell that was woken for a moment goes by that alone (`App::run`, `known`). A line tells what there is as it comes, and never that this was the last of it, but it carries all in order: so it counts once a ping that went out after the line came up, or after the device was woken, is answered, and nothing is being asked for any more. What could not be read counts as missing. It is told behind what is said outside, and once that is kept: an app may end with it.
- Keep all domain separation tags unchanged unless the wire version is intentionally bumped.
- Keep `DEFAULT_SERVER_URL`, `OFFICIAL_SERVICE_ID`, and `official_server_urls()` defined once in `packages/link_core/src/collab.pion` (re-exported by `packages/link_ui/src/default_server.pion`), and do not reintroduce `relay.monoid.link`.
- Never weaken local verification checks, `0600` file-permission checks, or fail-closed error handling for corrupt local state.
- Preserve deterministic test vectors in `vectors/protocol_vectors.json` using fictional data only.

## CI and Verification

- Keep `.github/workflows/ci.yml` secret-free and safe for external pull requests (`permissions: contents: read`, no cache writes on pull requests).
- Keep CI jobs within `timeout-minutes: 8`.
- Run `pionc check --locked && pionc test --locked` before pushing.
