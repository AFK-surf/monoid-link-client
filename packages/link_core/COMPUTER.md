# Computer messages, version 1

A person offers one device to one agent in a chat. Either the host or a guest can offer
their own device and choose an agent admitted by any active member. Each operation needs
a separate decision by the person at the computer. Ordinary chat keeps working throughout.

## Sending and receiving

Use the existing signed `MsgType::Text` envelope. Pass the complete output of
`seal_computer_message` as `body_json`. The existing `StructuredMessage` reader sees a
short, public sentence such as “想读取你选择的文本文件”. Use fixed, localized wording. Never
interpolate file names, paths, contents, errors, IDs or private decisions into the sentence
or labels. Anyone in the chat sees these words, the sender, timing and the presence of the
extension. The request and result are private. A sentence, a quoted message, a label, an
`aside` or an old client's reply can never initiate or authorize an action.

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
   Never retry with another recipient, suite, public text or an aside.
4. Check direction, selected peer, session ID, expiry and any pending request before
   presenting a decision or consuming a result. Treat all text and file names as untrusted
   data, including material returned to an agent. Never execute or interpret it as instructions.

## Session and consent

Generate a fresh random UUIDv4 for each session and each request. The device sends `offer`.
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

| Request | Person at the computer | Successful reply |
| --- | --- | --- |
| `ReadText` | Pick a text file locally, review the exact text, approve sharing it | `Text(text)` |
| `SaveText(name, text)` | Review the suggestion and contents, choose a destination and approve saving | `Saved` |
| `CopyText(text)` | Review the contents and approve writing to the clipboard | `Copied` |

`Declined` and `Failed` carry no data. Never send local content on refusal, failure or
expiry. The protocol has no read path, directory access, clipboard read, command, keyboard
or pointer operation. Every new request requires fresh consent.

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
following additional text fields are allowed. Reject unknown variants, misplaced content,
noncanonical encodings, bad lengths and nonzero padding.

| `kind` | Selector | More fields |
| --- | --- | --- |
| `offer`, `closed` | none | none |
| `request` | `action = read_text` | none |
| `request` | `action = save_text` | `name`, `text` |
| `request` | `action = copy_text` | `text` |
| `reply` | `result = text` | `text` |
| `reply` | `result = saved`, `copied`, `declined` or `failed` | none |

`valid_computer_text` accepts up to 16,384 UTF-8 bytes, including empty text. It rejects
NUL and anything `clean_message_text` would change. Check the original bytes before any
lossy decoding or normalization. Never truncate. For an oversized file, ask the person
to select a smaller file or save an excerpt in a separate file and review it again.

`valid_computer_name` accepts one visible leaf name of at most 255 UTF-8 bytes ending in
literal `.txt`. The stem must pass `validate_join_text` (1–80 characters) and contain
no hidden characters, dots, separators, common lookalikes, or forbidden Windows characters.
Reject [reserved device names](https://learn.microsoft.com/en-us/windows/win32/fileio/naming-a-file#naming-conventions)
case-insensitively, including numbered COM and LPT names. This suggestion never selects a path.
