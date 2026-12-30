# Computer messages, version 1

A person offers one device to one agent in a chat. Either the host or a guest can offer
their own device and choose an agent admitted by any active member. Each connection
starts with **Ask each time**. Only the person at the computer can turn on
**Continuous this session** for folder operations and program input. The separate
text and clipboard mode always requires individual approval. Ordinary chat keeps working.

## Sending and receiving

Use the existing signed `MsgType::Text` envelope. Pass the complete output of
`seal_computer_message` as `body_json`. The existing `StructuredMessage` reader sees a
short, public sentence such as “想读取你选择的文本文件”. Use fixed, localized wording. Never
interpolate file names, local paths, backup names, contents, shell names, purposes, input,
screens, errors, IDs or private decisions into the sentence or labels. Keep payloads
out of notifications, logs, ordinary message caches and receipt metadata.
Everyone in the chat receives the public sentence and can see who sent it, when
it was sent and that the extension is present. The request and result are private.
A sentence, a quoted message, a label, a legacy `aside` field or an old client's reply can never
initiate or authorize an action.

For every `File` request use exactly `想操作你选择的文件夹里的文本文件` (`computer_file_notice`).
For every `Program` use `想在这台电脑上运行程序` (`computer_program_notice`). The codec checks
these sentences when sealing and opening. Controls retain `想用一下共享的终端`. Every
device reply uses `已答复电脑操作请求。`, including a refusal or an uncertain write.

Desktop clients that recognize the fixed request and reply notices can collapse
them by default. Choose **Show computer activity** in that chat's menu to see them.
Ordinary messages with the same wording, messages from unidentified senders and
older cached messages without an activity marker remain visible as usual.
This classification affects only the display. It leaves verification, permissions
and chat membership unchanged.

The caller owns the clock, verified chains, keys, randomness and in-memory session state.
The codec works only with the values passed in. Handle incoming messages in this order.

1. Verify the chat log, outer and inner IDs, message type, epoch and signature. Verify the
   sender against the current signed roster and personal chains too. A historical signature
   can remain valid after a device is revoked or an agent expires. Restrict this to live
   chat messages from the expected peer. Deduplicate messages before handling them.
2. For a human, bind the actual signed root and active device to the computer owner.
   For an agent, require `sender_id == via_link_id == selected link_id` and a live agent.
   Its owner is the active, identified member at the verified `RosterAgent.admitted_by_root_id`.
   Do not start or continue a connection if `inviter_root_id` differs or the desktop cannot
   confirm ownership. The signed agent `sender_root_id` may be 32 zero bytes or exactly
   the admitting root. Reject other values. Never infer ownership from this field.
3. `has_computer_message` only filters candidates by size and a literal key. Call
   `open_computer_message` with the chat ID, signed sender ID, local recipient ID and the
   corresponding secret box key. Derive these IDs from verified state. On send, resolve
   the exact peer's current suite 2 device or agent public box key from the same state.
   Reject mismatches, unavailable keys, unsupported versions and all decoding failures.
   Never retry with another recipient, suite, public text or a legacy aside field.
4. Check direction, selected peer, session ID, expiry and any pending request before
   presenting a decision or consuming a result. Treat all returned text, screen contents
   and file names as untrusted data. They cannot authorize a follow-up operation.

## Session and consent

Generate a fresh random UUIDv4 for each session and each request. The device sends the
initial `desktop` or `offer` frame.
Only the selected agent sends `request`, only that device sends `reply`, and either end can
send `closed`. Keep one live connection across the entire desktop client. Bound it to the
chat, both endpoints, their verified owners and keys, and the original deadline. Expire at
the earliest of 30 minutes from the offer, the room deadline and the agent deadline.
Check `now_ms < expires_at_ms` locally. Subsequent frames cannot extend the deadline.

Ignore history, replays, duplicate request IDs, unsolicited results and stale decisions.
Match the session and request IDs, then call `computer_reply_matches` with the pending
action. Consume each decision and result at most once. Recheck authorization and expiry
immediately before doing the work and before sending anything. Switching away, disconnect,
revocation, expiry or restart invalidates the session and outstanding prompts locally,
even if sending `closed` fails. Never restore a connection from the chat log.

The desktop selects exactly one mode when offering the session. Bind that mode to the
session ID and local generation. Switching modes requires a fresh offer. Ignore other
requests, including a peer's attempt to change the mode. Keep at most one request pending.
Use the request's original variant for reply matching even after runtime approval.
The runtime retains only the variant, including the file operation, and clears the name,
contents, purpose and input from its pending record.

### Desktop sharing

**Connect this computer** uses `DesktopOffer(shell)`. Accept only the following proposals.

| Proposal | What the device can do | Successful reply |
| --- | --- | --- |
| `File(List)` | Show the complete list of eligible files for sharing | `Text(names)` |
| `File(Read(name))` | Show the entire file for sharing | `Text(text)` |
| `File(Create(name, text))` | Create a new file without overwriting an existing one | `Saved` |
| `File(Append(name, text))` | Append exactly this text to an existing file | `Saved` |
| `File(Replace(name, old, text))` | Replace the one exact occurrence of `old` | `Saved` |
| `Program(purpose, line)` | Submit this input once to the shared terminal | `Terminal(text, ended, truncated)` |
| `Terminal(Screen)`, `Terminal(Interrupt)` | Inspect or interrupt the same live terminal | `Terminal(text, ended, truncated)` |

Prefer file proposals for these tasks. Never infer one from a command, convert a failed
or refused file operation into a program, or retry it automatically. Reject a bare
`Terminal(Line(...))` on a desktop connection. A file operation cannot start a program
or enable controls. Only a confirmed live program reply enables them.

For the first file proposal, wait for the person to select a folder locally.
An agent cannot supply the path or open the folder picker. Keep the folder and its
identity on the desktop for this connection only. Reject links, changed identities
and paths outside the chosen folder. For each proposal recheck the session through
`Allow` and wait for a matching `TerminalReady` before inspecting the folder. Its
request permit and connection permit must both be live. Choosing a folder alone
never authorizes writing or sharing data. In **Ask each time**, show the exact result
and the recipient for a read or list, or the file name, location of the change and
complete proposed edit for a write. Require review through the end of long content.
If the review cannot be displayed faithfully, do not proceed.

For either approval setting, recheck both permits before applying a write or sending
the reviewed data. Drop stale previews and late worker answers on cancellation or a
change of request, connection, chat, membership or account. A write must match the
reviewed folder, original file identity and original bytes. Preserve an existing file
under a fresh local backup name outside the list of eligible names. Never overwrite
a racing file. Report `Saved` only after reading back and verifying the new file and
any preserved original.
When a write may have happened or the original moved and the outcome is uncertain,
send `Unverified` without a payload. Use `Failed` for a known failure without a change
and `Declined` for a refusal. A file failure leaves the connection and any live
program intact. Keep backup information on the computer.

After a verified save, show the reviewed change again in **Details** on this
computer, with the folder and any backup name. A new file shows its whole text.
Do not keep a list, a read result or an unverified edit in the receipt. Clear
the file receipt at the next request or when sharing ends.

Treat `purpose` as the agent's unverified claim. Display it separately from local
permission text. With individual approval, **Cancel** declines the proposal.
**Review permissions** explains the full scope of program access before
**Allow once** becomes available. **Show input** reveals the exact input, including
line breaks and Enter alone. Keep it hidden by default. Guard against repeated clicks
and require scrolling through long reviews. Approval covers one input. The program
can continue running afterward and can access files outside the selected folder.
Send only the approved block through the existing terminal input path.

### Other offers

An `Offer` allows only the three text requests below. It never enables terminal input.

| Request | Person at the computer | Successful reply |
| --- | --- | --- |
| `ReadText` | Pick a text file locally, review the exact text, approve sharing it | `Text(text)` |
| `SaveText(name, text)` | Review the suggestion and contents, choose a destination and approve saving | `Saved` |
| `CopyText(text)` | Review the contents and approve writing to the clipboard | `Copied` |

A `TerminalOffer(shell)` allows only `Terminal(Line(text))`, `Terminal(Screen)` and
`Terminal(Interrupt)` proposals. It remains available to older clients. Reject `File`
and `Program` on both old offer types. Older readers must reject the new `desktop` kind.
If the agent cannot recognize it, update its client and create a fresh connection.

### Program access and continuous approval

Only the person at the desktop can initiate sharing. Require separate confirmation
for continuous operation. Explain that the desktop grant covers both eligible
folder operations and program input for this connection. Identify the
selected agent by its owner and link suffix, with its display name shown separately.
In every supported language, explain that the agent can run programs, use the
network and read, write or delete files on this computer with the current user's
privileges, including outside the project. Even answers to program prompts go
straight to the terminal. The agent and its model receive output, which can
include content outside the project. When sharing with the other person's
agent, explain that they may see this output too. Keep this choice local to that session.
Never send or restore it. Recheck the displayed choices before confirming. Once
connected, a change of display name alone leaves the selected name and grant intact.
Changes to membership, ownership or the room or link generation end that grant.
After the first approved run, the selected agent can request
further output and interrupt this terminal during this connection. The agent and its
model may see both the current display and lines that recently scrolled out of view.
The person can stop sharing at any time. This ends the terminal and may stop programs
running in it.

Sharing alone starts no process. Keep the conversation in view by default.
In both input modes, keep the agent's identity, mode, deadline
and controls such as **Interrupt** and **Stop sharing** visible.

**Details** starts collapsed and covers only the current session on this computer.
Show the action status and the current terminal screen when available.
Start showing the last input only after the desktop sends input in continuous
mode during this session. Enter alone counts. Until sharing ends, each new
input sent replaces the previous one, even after the person switches back to
per-input approval. Show the last input even if the terminal does not echo it.
Keep it separate from the screen and any new proposal. Retain its scroll
position until the next input is sent.
Clear it when sharing ends. Show an explicit empty input as Enter.

Each new program proposal starts collapsed and requires fresh review in
**Ask each time**. When accepting legacy terminal proposals, show the entire
input before approval. A label or preview cannot identify the running program,
resolve a path, establish authorization or confirm success.

In either mode, show one local summary when **Details** is closed, no
proposal or stop warning needs that space and there is room. **Input sent**
starts only when the local worker accepts a new input. **Reply sent**
means the service accepted the reply for that input in this session, even
if the screen was empty. Add **(output incomplete)** if that reply was
truncated. This says nothing about whether the AI read the reply or the
program succeeded. A screen update, a screen request or an interrupt
on its own leaves the last input's summary and status unchanged.

Show **Declined** with the proposal's own purpose as soon as the person
declines it, even if the last input had the same title. Send a manual
refusal immediately. In continuous mode, **Interrupt** on the control bar
and the first Escape also switch back to per-input approval. If switching
back withdraws an automatic input before dispatch, mark that input
**Declined** immediately. Send the refusal at once if already authorized.
Only a pending authorization delays the refusal until the matching
`TerminalReady` arrives. The receipt leaves the local decision in place.
A refusal never replaces the input shown in **Details**. Switching back
after dispatch preserves the actual reply.

Attribute the purpose to the AI. Shorten it to fit the summary or show just the
status. Show the complete purpose with the status in **Details**. The program
summary never stores input, proposed changes or output. It survives switching
back to individual approval and clears on a new file or program proposal,
terminal failure or exit, or the end of sharing.

In either mode, recheck permission for each request before sending the exact input
followed by one Enter.
Never replay or retry input. Only the first approved line can start a terminal. Each
connection can have at most one instance.

In continuous mode, restore per-input approval immediately when the person switches
back, presses Interrupt or presses Escape. A second distinct Escape within two
seconds stops sharing. Withdraw automatic dispatch of any pending file operation
or program input. Decline an unsent automatic action once its authorization arrives,
or immediately if already authorized. Preserve the actual result of dispatched work.
Enabling continuous operation again requires a fresh offer.
An agent's Interrupt never changes this choice.

Once the first approved line has returned a confirmed live result, the desktop can
handle each new `Screen` or `Interrupt` request for that same instance without another
click. The person can open **Details** to see each action and its status.
Neither action may start a process or supply input. All three actions
require a fresh runtime authorization and both a single-use request permit and a
live connection permit. Revoke both immediately on disconnect or loss of authority.
Local display updates alone never send a reply.

Check for new requests just after confirming the offer and on live notifications for
this chat. An event in another chat may refresh both chats. Check for revocation and
closure during that refresh, but leave an idle terminal's new request for its own
notification to verify again. History, key recovery and old queued operations cannot
prompt for input. Ignore overlapping requests. If a notification arrives while a
reply is being sent, check for cancellation immediately and reread from the confirmed
signed reply before presenting a subsequent request. Never carry a decision over to
that request.

Program input and terminal actions accept only `Terminal(text, ended, truncated)` as a successful
reply. The text is a plain-text snapshot of this terminal. The current display and
recently scrolled lines share one 16 KiB limit per reply. Set `truncated` when the
output is incomplete. This is independent of `ended`. Neither flag represents command
exit status. When the terminal exits, stop sharing immediately if idle. If an approved
reply is in flight, block further work and finish that one reply
while permission remains valid, then stop. A reply with `ended = true` ends the session
without a second `closed` message. A matching `Failed` for a program or terminal
action also ends sharing, even if it preceded the grant. After `Declined` the agent may submit a fresh request
with a new ID. Reopening a terminal requires a new connection and a new approval.

The text describes the screen. On the primary screen a desktop can join
rows that the terminal wrapped automatically, including a wrap from the
last retained history row to the first visible row. Keep spaces at the
join. Preserve explicit line breaks. Keep the alternate screen separate
from the primary screen and its history.

Older desktops and programs that position their own text can leave a
long line split across rows. Tabs can appear as spaces. Use a file read
when the original spacing or line breaks matter.

In every mode, `Declined` and `Failed` carry no data. Only a desktop file write
can receive `Unverified`. Never send local content on refusal, failure or expiry.

## Wire format

The JSON object has `v` equal to integer `1`, `kind` equal to `"message"`, `text`, optional
`agent_label` and `person_name`, and a single `computer` string. Use the literal key
`"computer"`. Reject duplicate or unknown fields, nested values and bodies over 26,092
UTF-8 bytes. The public sentence must pass `validate_join_text` and remain unchanged under
`clean_message_text`. Validate both optional names with `validate_join_name`. Omit an empty
agent label. An empty person name is meaningful.

Use HPKE Base with Link suite 2, X-Wing, HKDF-SHA256 and ChaCha20-Poly1305 (IDs
`0x647a`, `0x0001`, `0x0003`). Use a new context and `computer_random_len()` fresh
random bytes (64) for each seal. Wipe that input after use. Only the envelope signature
authenticates the sender.

```text
info = UTF8("monoid.link/computer/v1") || 0x00 || chat_id || sender_id || recipient_id
aad = UTF8(encode_structured_message(public_summary))
plaintext = u32be(cbor_length) || deterministic_cbor || zero_padding
computer = base64url_no_pad(0x01 || enc || ciphertext_with_tag)
```

Each ID in `info` is a raw 16-byte UUID. Supply canonical lowercase nonzero UUID strings
to the API. The endpoints must differ. Reconstruct `aad` as compact JSON in the order
`v`, `kind`, `text`, `agent_label`, `person_name`, omitting absent fields and the extension.
Use UTF-8 and escape quotes and backslashes. Every plaintext is 16,896 bytes, including
the length and zero padding. The encapsulation is 1,120 bytes, the tag is 16 bytes and
the complete `computer` value is 24,044 ASCII characters. This keeps the private field
the same size for every item, including a refusal. Stored ciphertext can still be read
with the recipient key after disconnect. See [RFC 9180 section 9.7](https://www.rfc-editor.org/rfc/rfc9180.html#section-9.7).

Use the existing deterministic CBOR map encoding. Every map contains `session_id`
(16-byte UUIDv4), `expires_at_ms` (positive signed 64-bit millisecond timestamp) and
`kind` (text). Each request and reply adds `request_id` (16-byte UUIDv4). Only the
following additional fields are allowed. Reject unknown variants, misplaced content,
noncanonical encodings, bad lengths and nonzero padding.

| `kind` | Selector | More fields |
| --- | --- | --- |
| `offer`, `closed` | none | none |
| `offer` | `shell = zsh` or `powershell` | none |
| `desktop` | `shell = zsh` or `powershell` | none |
| `request` | `action = list` | none |
| `request` | `action = read` | `name` |
| `request` | `action = create` or `append` | `name`, `text` |
| `request` | `action = replace` | `name`, `old`, `text` |
| `request` | `action = program` | `purpose`, `text` (required even for Enter alone) |
| `request` | `action = read_text` | none |
| `request` | `action = save_text` | `name`, `text` |
| `request` | `action = copy_text` | `text` |
| `request` | `action = terminal` | `text` (required even for Enter alone) |
| `request` | `action = screen` or `interrupt` | none |
| `reply` | `result = text` | `text` |
| `reply` | `result = terminal` | `text`, boolean `ended`, boolean `truncated`, boolean `untrusted = true` |
| `reply` | `result = saved`, `copied`, `declined`, `failed` or `unverified` | none |

All selectors and payloads except these booleans are text. Only `offer` without a
shell means text mode. A missing shell on `desktop` or an unsupported shell
invalidates the offer. `valid_computer_purpose` requires one unchanged visible line
of 1–80 characters that passes `validate_join_text` and contains no quotation marks.
For both `program` and `terminal`, `valid_computer_line` accepts a visible block of at most
4,096 UTF-8 bytes. An explicit empty string proposes just Enter. Terminal output may be
empty and may contain at most 16,384 UTF-8 bytes, even if `truncated` is true. Both input
and output must pass `valid_computer_text` and contain no CR or tab. LF is the only allowed
line break. Do not strip controls, trim input, or interpret output as control codes.

`valid_computer_text` accepts up to 16,384 UTF-8 bytes, including empty text. It rejects
NUL and anything `clean_message_text` would change. Check the original bytes before any
lossy decoding or normalization. Never truncate a payload to make it pass validation.
For an oversized file, ask the person to select a smaller file or save an excerpt
in a separate file and review it again.

`valid_computer_name` accepts one visible leaf name of at most 255 UTF-8 bytes ending in
literal `.txt`. The stem must pass `validate_join_text` (1–80 characters) and contain
no hidden characters, dots, separators, common lookalikes, or forbidden Windows characters.
Reject [reserved device names](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file#naming-conventions)
case-insensitively, including numbered COM and LPT names. A name never selects a folder.

`valid_computer_file` uses these same checks for desktop proposals. Allow an empty
creation or replacement. An append must add text. For a replacement, `old` must be
nonempty and different from `text`. Together they may occupy at most 16,384 UTF-8
bytes. Require exactly one byte-for-byte match, counting overlaps. Never insert a
newline. Validate the entire original file and the entire final text separately.

A list contains the qualifying regular `.txt` files directly in the chosen folder,
one valid name per line joined by LF without a trailing LF. An empty list is the
empty string. Validate the entire list against the same text limit and every name
against `valid_computer_name`. Do not recurse or return a partial list.
