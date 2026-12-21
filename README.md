# Nostr NIP-17 — OpenClaw Channel Plugin

Private DMs for [OpenClaw](https://github.com/openclaw/openclaw) via [Nostr](https://nostr.com) using [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md) gift-wrapped encryption.

![Screenshot](https://nostur.com/screenshots/screenshot-openclaw-nostr.png "Screenshot")


## Features

- **NIP-17 gift-wrapped DMs** — end-to-end encrypted direct messages
- **Multi-account support** — run multiple npubs, each bound to a different agent
- **Auto-reconnect** — stays connected to relays via long-lived subscriptions
- **Relay publish retries** — transient outbound publish failures retry with short backoff before the send is marked failed
- **Session-init conflict retries** — inbound DMs that hit OpenClaw's `reply session initialization conflicted` race (e.g. a heartbeat turn on the same peer) are retried with short backoff instead of being dropped; see [session-init conflicts](./docs/technical/session-init-conflict.md)
- **Inbound media failure reporting** — failed attachments are passed to the agent as untrusted structured metadata (`UntrustedStructuredContext`), not mixed into the message body
- **Speech-to-text provenance** — when the inbound rumor has `["transcription", "stt"]`, the agent receives a short untrusted structured note that the body was transcribed (source-only; no confidence score)
- **Kind 14 inbound media** — `imeta` attachments support public HTTPS URLs (NIP-92) and NIP-44 encrypted blobs; kind 15 remains AES-GCM encrypted files
- **Kind 14 outbound media** — public `http(s)` URLs are sent as kind-14 `imeta` tags; local paths and inline buffers are rejected with optional agent guidance (`outboundMedia.localMediaGuidance`). Channel prompt hints + reply delivery strip leftover `MEDIA:` lines so local-path leaks fail with guidance instead of arriving as plain text.
- **Agent `message` tool** — agents can send ad-hoc DMs with `action=send` (cross-channel or to any npub/hex pubkey); see [outbound media](./docs/technical/outbound-media.md)
- **Reply coalescing** — mid-turn assistant `block`s are held and a real `final` replaces them; tool-progress DMs (`⚠️ 🛠️ Exec failed`, …) are not published. If the turn ends silent (`NO_REPLY`), held blocks flush as one DM. See [delivery](./docs/technical/delivery.md).
- **Agent expression (`set_expression`)** — send-only gift-wrapped kind-**1178** mood rumors (closed vocabulary) published as kind **1059** to the human chat peer. See [agent expression](./docs/technical/agent-expression.md).
- **Canvases (`publish_canvas`)** — send-only interactive React views: the host typechecks and bundles one `.canvas.tsx`, uploads it as a private Fambox Sharing share for the recipient, and publishes a gift-wrapped kind-**1179** pointer. See [canvases](./docs/technical/canvases.md).

## Install

```bash
# Clone the repo
git clone https://github.com/fabianfabian/openclaw-nostr-nip17.git nostr-nip17

# Install dependencies and build
cd nostr-nip17
npm install
npm run build
npm test

# Link into OpenClaw
openclaw plugins install -l /path/to/nostr-nip17
```

Then restart OpenClaw:

```bash
openclaw gateway restart
```

Verify the plugin is visible:

```bash
openclaw plugins list
openclaw channels status
```

## Configuration

Add to your `openclaw.json`:

### Single account

```json
{
  "channels": {
    "nostr-nip17": {
      "privateKey": "nsec1...",
      "relays": [
        "wss://relay.damus.io",
        "wss://nos.lol",
        "wss://relay.primal.net"
      ],
      "dmPolicy": "pairing",
      "allowFrom": []
    }
  },
  "plugins": {
    "entries": {
      "nostr-nip17": {
        "enabled": true
      }
    }
  }
}
```

### Multiple accounts

Top-level settings act as the base config. If you set a top-level `privateKey`,
that becomes the `default` Nostr account. Named accounts under `accounts` inherit
the top-level `relays`, `dmPolicy`, and `allowFrom` unless they override them.

Each account gets its own keypair and can be bound to a different agent:

```json
{
  "channels": {
    "nostr-nip17": {
      "privateKey": "nsec1...", 
      "relays": ["wss://relay.damus.io", "wss://nos.lol"],
      "dmPolicy": "pairing",
      "accounts": {
        "second-agent": {
          "privateKey": "nsec1...",
          "name": "My Other Agent"
        }
      }
    }
  },
  "bindings": [
    {
      "match": { "channel": "nostr-nip17", "accountId": "second-agent" },
      "agentId": "my-other-agent"
    }
  ]
}
```

In that example:

- the top-level `privateKey` is the `default` Nostr account
- `second-agent` is a separate Nostr identity
- inbound DMs to account `second-agent` are routed to OpenClaw agent `my-other-agent`
- if you do not add a binding, messages fall back to the default/main routing path

You can also override the `default` account explicitly:

```json
{
  "channels": {
    "nostr-nip17": {
      "privateKey": "nsec1...",
      "relays": ["wss://relay.damus.io", "wss://nos.lol"],
      "accounts": {
        "default": {
          "name": "Main agent on Nostr",
          "dmPolicy": "allowlist",
          "allowFrom": ["npub1..."]
        },
        "codex": {
          "privateKey": "nsec1...",
          "name": "Min Jopus"
        }
      }
    }
  },
  "bindings": [
    {
      "match": { "channel": "nostr-nip17", "accountId": "codex" },
      "agentId": "codex"
    }
  ]
}
```

Account-level settings override the base config. `relays` and `allowFrom` are inherited from the top level unless explicitly set per account.

Each agent npub should have their DM relay list published (kind 10050), it also helps if the profile is already published (kind 0). This extension does not automatically do this.

### Config options

| Option | Type | Default | Scope | Description |
|--------|------|---------|-------|-------------|
| `privateKey` | string | — | top-level or account | Nostr private key in `nsec` or 64-char hex format (marked sensitive in the plugin manifest) |
| `relays` | string[] | `["wss://relay.damus.io", "wss://nos.lol"]` | top-level or account | Relay URLs used for inbox/outbox |
| `discoveryRelays` | string[] | public discovery relays (see below) | top-level or account | Extra relays for kind-10050 publish/query. Set to `[]` for **private relay only** — no public relay contact |
| `dmPolicy` | string | framework default | top-level or account | `"pairing"`, `"allowlist"`, `"open"`, or `"disabled"` |
| `allowFrom` | array<string \| number> | `[]` | top-level or account | Allowed sender pubkeys for allowlist/pairing flows |
| `name` | string | — | account | Display name for the account |
| `enabled` | boolean | `true` | account | Enable or disable that account |
| `reactionToggle` | object | all enabled | top-level or account | Per-reaction on/off for status emoji (NIP-25) sent while processing DMs |
| `threads.enabled` | boolean | `true` | top-level or account | When `false`, ignore `thread` tags and route all DMs to the main session |
| `threads.inheritFromParent` | boolean | `true` | top-level or account | Inherit `thread` from a resolved parent rumor when the message has no `thread` tag |
| `outboundMedia.localMediaGuidance` | string | — | top-level or account | Message shown to the agent when outbound media is not a public `http(s)` URL (local path, buffer, etc.) |
| `canvas.sharingBaseUrl` | string | — | top-level or account | Fambox Sharing origin for `publish_canvas` uploads (required to use the tool). See [canvases](./docs/technical/canvases.md#configuration) |
| `canvas.sharingToken` | string | — | top-level or account | The agent's own Fambox bearer for Sharing (required; never logged; marked sensitive in the plugin manifest) |
| `canvas.sharingUserId` | string | `agent` | top-level or account | Uploader id sent for API compatibility; Sharing derives ownership from the bearer |
| `canvas.recipientUsers` | object | — | top-level or account | Nostr pubkey (hex or npub) → Fambox username that may open the private share (required; replaced as a whole per account) |
| `canvas.ttlMinutes` | integer | `10080` | top-level or account | Share lifetime in minutes, 1-10080 (7 days) |
| `canvas.stagingDir` | string | `<os tmpdir>/openclaw-nostr-nip17-canvas-<uid>` | top-level or account | Scratch directory for compiling canvases (per-publish subdirectories, removed afterwards). An existing directory must be a real directory you own with mode `0700`, otherwise publishing fails with the fix named |
| `canvas.allowedRawOrigins` | string[] | `[]` | top-level or account | Extra origins (e.g. `https://sharing.fambox`) the `rawResourceUrl` returned by Sharing may use; the `sharingBaseUrl` origin is always allowed. Installs whose Sharing returns a different public base (`SHARE_PUBLIC_BASE_URL`) must list it here. See [canvases](./docs/technical/canvases.md#rawresourceurl-origin-check) |
| `canvas.sourceRoots` | string[] | unset (unrestricted) | top-level or account | Absolute directories a `publish_canvas` `sourcePath` must lie inside (checked after `realpath`, so symlinks cannot escape; the error never reveals where an out-of-root symlink points). Inline `source` is unaffected |
| `accounts` | object | — | top-level | Named account overrides keyed by account id |

`reactionToggle` keys (omit or set `true` to enable; set `false` to disable):

| Key | When it fires |
|-----|---------------|
| `receipt` | Immediately when a DM is received |
| `onReplyStart` | When reply generation begins |
| `onToolStart` | When the agent starts a tool call |
| `onPlanUpdate` | When the agent updates its plan |
| `onCompactionStart` | When context compaction begins |

### Private relay only

If you run a local or private relay and do not want the plugin to contact public relays, set `discoveryRelays` to an empty array. Inbox subscription, outbound DMs, kind-10050 publish, and peer relay lookups all stay on `relays` only:

```json
{
  "channels": {
    "nostr-nip17": {
      "relays": ["wss://192.168.68.72:6005"],
      "discoveryRelays": []
    }
  }
}
```

Omit `discoveryRelays` to keep the default behavior (publish/query kind 10050 on well-known public relays for interoperability).

Account-level keys deep-merge with top-level settings. Example — receipt and compaction only:

```json
{
  "channels": {
    "nostr-nip17": {
      "privateKey": "nsec1...",
      "reactionToggle": {
        "onReplyStart": false,
        "onToolStart": false,
        "onPlanUpdate": false
      }
    }
  }
}
```

Outbound media example (public URL only; local files are rejected):

```json
{
  "channels": {
    "nostr-nip17": {
      "privateKey": "nsec1...",
      "outboundMedia": {
        "localMediaGuidance": "Nostr DMs only support public HTTPS URLs as attachments. Do not share confidential files. Upload non-sensitive files with your share-file-non-privately skill, then send the returned URL in message(media=...)."
      }
    }
  }
}
```

Minimal install checklist:

1. Install and link the plugin.
2. Add `channels.nostr-nip17` with at least one `privateKey`.
3. Add a `bindings` entry for any non-default account that should route to a specific agent.
4. Restart OpenClaw.
5. Publish a kind `10050` DM relay list for each Nostr identity you expect to receive replies on.

## DM Policy

- **pairing** — new senders must be approved via `openclaw pairing list` and `openclaw pairing approve`
- **allowlist** — only pubkeys in `allowFrom` can message
- **open** — anyone can message (use with caution)
- **disabled** — no inbound messages

## Documentation

| Topic | Doc |
|-------|-----|
| Delivery (coalescing, publish failures) | [docs/technical/delivery.md](docs/technical/delivery.md) |
| Outbound media (public URL `imeta`) | [docs/technical/outbound-media.md](docs/technical/outbound-media.md) |
| Agent expression (kind 1178 gift-wrap) | [docs/technical/agent-expression.md](docs/technical/agent-expression.md) |
| Canvases (kind 1179 gift-wrap, `publish_canvas`, SDK) | [docs/technical/canvases.md](docs/technical/canvases.md) — agent skill: [skills/publish-canvas/SKILL.md](skills/publish-canvas/SKILL.md) |
| Agent workspace (metadata, STT provenance, outbound media hints) | [docs/technical/agent-context.md](docs/technical/agent-context.md) |
| Change notes | [docs/technical/changes/](docs/technical/changes/) |
| Topic minutes (durable thread notes) | [docs/technical/topic-minutes.md](docs/technical/topic-minutes.md) — optional skill + `topics/<thread_id>/` |
| Session-init conflict retries | [docs/technical/session-init-conflict.md](docs/technical/session-init-conflict.md) |
| **Thread routing v1 (spec)** | [docs/technical/thread-routing-v1.md](docs/technical/thread-routing-v1.md) — client-initiated threads (implemented) |
| Thread routing roadmap (fork, cron, …) | [docs/technical/thread-routing-roadmap.md](docs/technical/thread-routing-roadmap.md) — v1-fork/v2 options (platform vs agent tool) |

## Agent workspace setup

If your agent keeps explaining Nostr sender pubkeys or "untrusted metadata" on every DM, add the guidance in [docs/technical/agent-context.md](docs/technical/agent-context.md) to your OpenClaw workspace `AGENTS.md`.

## Troubleshooting delivery

If the agent replies in the session but nothing appears in your Nostr client, see [docs/technical/delivery.md](docs/technical/delivery.md) for how publish failures are logged and when a failure notice DM is sent.

For outbound attachments (public URL `imeta` vs local file rejection), see [docs/technical/outbound-media.md](docs/technical/outbound-media.md).

## Requirements

- [OpenClaw](https://github.com/openclaw/openclaw) 2026.1.x or later
- Node.js 20+

## License

MIT
