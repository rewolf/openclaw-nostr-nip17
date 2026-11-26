# Delivery troubleshooting

Inbound DMs are answered through OpenClaw’s reply dispatcher. The plugin’s
`deliver` handler is called with `kind: "block" | "tool" | "final"` as the
model streams. Each successful send is a kind-14 gift wrap.

## What the user sees

| Dispatcher kind | Plugin behavior |
|-----------------|-----------------|
| `tool` | Dropped. Tool-start / tool-failure summaries (`⚠️ 🛠️ Exec failed: …`) stay in the session transcript and gateway logs, not in the DM. |
| `block` | Held for the rest of the inbound turn. Not published immediately. |
| `final` with text or media | Published. Held blocks are discarded so the user gets one complete reply. |
| `final` that is empty or `NO_REPLY` | Held blocks (if any) are joined and published as **one** DM. |
| No `final` callback | After dispatch returns, the same held-block flush runs. |

This avoids the common “I only got the first sentence, then silence” case,
where the model narrates before a tool call (`block`) and then ends the turn
with `NO_REPLY`. It does **not** invent missing numbered answers — if the
model never wrote them, they are not in the held buffer.

Subagent completion dumps (raw child `Result` published by OpenClaw when the
parent skips `message(action=send)`) are outside this handler. Those still
arrive as ordinary outbound sends.

## Silent inbound failures (SDK break)

If DMs arrive in logs (`NIP-17 DM from …`) but no agent turn runs, check for
an immediate `NIP-17 error (event …)` on the same event id. After OpenClaw
`2026.11.1`, a common break was:

```text
runtime2.config.loadConfig is not a function
```

Plugin runtime config is now `runtime.config.current()` (use
`current({ clone: true })` when callers need a mutable `OpenClawConfig`).
Rebuild the plugin and restart the gateway after changing those call sites.

## Publish failures

Outbound publish retries with short backoff on transient relay errors. If the
send still fails:

- Gateway logs include `NIP-17 reply failed (<kind>) to <pubkey-prefix>…`.
- A one-shot notice DM is attempted: `Could not deliver my last reply. Please try again or check relay connectivity.`
- The notice uses the same inbound reply closure (including thread tags). If
  it also fails, the plugin does not retry in a loop.

Success logs look like:

```text
[default] NIP-17 reply sent (final) to 048ecb14…
[default] NIP-17 reply sent (held-blocks) to 048ecb14…
[default] NIP-17 skipped tool progress to 048ecb14…
```

## Related

- [Session-init conflict retries](./session-init-conflict.md)
- [Outbound media](./outbound-media.md)
