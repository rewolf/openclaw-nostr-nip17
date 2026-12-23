# Agent expression (kind 1178)

Send-only current-mood publish for OpenClaw peers. On `set_expression` success the plugin gift-wraps an inner kind-**1178** rumor to the human chat peer and publishes outer kind **1059** (same NIP-17 mailbox pattern as DMs). There is **no** expression receive / agent-to-agent face sync in this plugin version.

Household chat contract (Face panel ingest): Library `software/fambox/apps/nostr-chat/openclaw-agent-expression.md`.

## Wire contract

| Field | Value |
|-------|--------|
| Outer event | Kind **1059** gift wrap addressed to the human chat peer |
| Inner kind | **1178** |
| Inner `content` | Single closed-vocabulary string (no JSON object in v1) |
| Inner `p` tag | Human recipient pubkey |
| Optional tag | `["expression"]` for defensive routing |
| Inner `created_at` | Wall-clock Unix seconds at publish time (chat LWW should prefer this over randomized outer wrap timestamps) |

## Closed vocabulary (v1)

`neutral`, `happy`, `thinking`, `focused`, `curious`, `amused`, `concerned`, `sleepy`

Unknown / empty / non-string values **coerce to `neutral`** at the tool boundary. Published content never invents free-text mood.

## Two ways to publish a mood

### 1. Reply directive (preferred for normal turns)

Append a marker line to your reply:

```
[[expression:happy]]
```

The channel strips the marker before sending the DM and publishes the kind-1178
rumor as a side effect. No extra tool call, no extra round-trip of latency.
Rules:

- Only visible replies publish: a `NO_REPLY` turn stays silent and publishes
  nothing, even if it carries a directive.
- A reply that is only the directive publishes the mood and sends no DM.
- Unknown values are dropped with an info log (they are not published).
- If publishing fails, the reply still goes out; the failure is logged.
- Multiple directives in one reply collapse to the last one.

The directive path needs no tool allowlist: the channel owns the delivery path.

### 2. `set_expression` tool (explicit / out-of-band)

Use for a mood change that should not ride on a reply, or when outbound text is
absent. Registered by this plugin (optional tool). Arguments:

| Arg | Required | Meaning |
|-----|----------|---------|
| `expression` | yes | Mood string from the closed vocabulary |
| `to` | no | Recipient npub/hex; defaults to active `nostr-nip17:direct:<pubkey>` session peer, else sole `allowFrom` pubkey |
| `accountId` | no | NIP-17 account id (default account when omitted) |

`accountId` does **not** follow the session's account: an agent bound to a non-default account (for example Emma on `ahirunrun`) must pass its own `accountId`, or the mood is sent from the default account's key and appears as that agent's face. Tell such agents to always include it in their `set-expression` skill.

### Enabling the tool

`set_expression` is an **optional** tool (declared in `openclaw.plugin.json` under `contracts.tools` and `toolMetadata.set_expression.optional`). It is hidden from the model until allowlisted, either globally or per agent:

```json5
{
  agents: { entries: { main: { tools: { alsoAllow: ["set_expression"] } } } },
}
```

`allow` only narrows the base `tools.profile` (for example `coding`), so listing `set_expression` in an agent's `allow` is not enough under a restricted profile, and `allow` and `alsoAllow` cannot be combined in one scope. For an agent with a strict `allow` list, give it `profile: "full"` so the allowlist alone decides:

```json5
{
  agents: { entries: { "wife-assistant": { tools: { profile: "full", allow: ["read", "exec", "message", "set_expression" /* … */] } } } },
}
```

The tool imports `typebox` at runtime, so it is a pinned `dependencies` entry matching the OpenClaw host version. Rebuild (`npm run build`) and restart the gateway after changes.

Pair the tool with a workspace skill that tells the agent when to change mood (see the closed vocabulary above); the plugin's `promptGuidance` only covers the mechanics.

The channel also injects a one-line directive hint into the agent's
`messageToolHints` for every Nostr turn (see `EXPRESSION_DIRECTIVE_HINT` in
`src/agent-prompt.ts`), so a model that never sees the tool still knows the
marker exists.

## Logging

- Success: info line with `rumorId` and `wrapId` (no plaintext mood at info).
- Coercion: warn with normalized slug and `rumorId`.
- Failure: error with account id and message.

## Out of scope

- Inbound kind-1178 handling
- Cleartext replaceable mood kinds
- Mapping kind-7 activity reactions into expressions
