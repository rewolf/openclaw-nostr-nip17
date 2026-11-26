# Thread routing — v1 specification

This document specifies **v1** of parallel conversation threads for the `nostr-nip17` OpenClaw channel plugin. It is written for implementers who may not have prior context on OpenClaw or Nostr.

**Status:** Implemented in the plugin (v1).

**Related:**

- [Thread routing roadmap](./thread-routing-roadmap.md) — future versions (fork handoff, cron threads, etc.)
- [Session-init conflict retries](./session-init-conflict.md)
- [Agent workspace context](./agent-context.md)
- [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md)

---

## 1. Problem statement

Today, every 1:1 DM from a peer maps to **one** OpenClaw session key per sender pubkey. All messages share one agent transcript. That is correct for a single continuous chat but does not support:

- A stable **main** conversation with an agent, plus
- One or more **side topics** with the same peer, each with isolated agent context.

OpenClaw already supports multiple sessions per agent per channel when the channel plugin chooses different `SessionKey` values (for example Slack thread suffixes). This spec defines a **custom, client-controlled protocol** for doing the same over NIP-17 DMs.

### Deployment assumptions (v1)

- The plugin runs against a **private relay** (or small trusted set).
- The **chat client is controlled** by the same operator (not general Nostr client interoperability).
- Scope is **1:1 DMs only** (single recipient `p` tag). Group DMs are out of scope.

---

## 2. Goals and non-goals

### Goals

| ID | Goal |
|----|------|
| G1 | Keep a **main** session per peer (backward compatible when no thread tag is present). |
| G2 | Allow the **client** to open new **topics** via a stable `thread` id (UUID). |
| G3 | Route each topic to a **distinct OpenClaw session** (`:thread:<id>` suffix). |
| G4 | Ensure **agent replies** in a topic include the same `thread` tag on outbound kind 14/15. |
| G5 | Support optional human-readable **`subject`** per topic (display only). |
| G6 | Preserve existing behavior for messages **without** a `thread` tag. |

### Non-goals (v1)

- Agent-initiated fork of main session history into a new thread (see [roadmap](./thread-routing-roadmap.md)).
- Routing heartbeat or cron output to a specific thread (defaults to main; see roadmap).
- Standard Nostr-wide interoperability (no finalized NIP tag yet).
- Group chats or multi-recipient rooms.
- Outbound `e` parent tags for reply threading (may be added separately; see `TODO.md`).

---

## 3. Terminology

| Term | Meaning |
|------|---------|
| **Peer** | The remote user's Nostr pubkey (hex). |
| **Main chat** | Messages with **no** `thread` tag. Uses the base DM session key. |
| **Topic / thread** | A parallel conversation with the same peer, identified by a UUID in a `thread` tag. |
| **Session key** | OpenClaw's conversation identifier (persisted in `sessions.json`). |
| **Session id** | Transcript file id **within** one session key; rotated by `/new`, daily reset, etc. |
| **Rumor** | Unsigned inner event (kind 14 or 15) inside NIP-17 gift wrap. |
| **Gift wrap** | Kind 1059 outer event published to relays. |

### OpenClaw session key shape (v1)

With typical `session.dmScope: "per-channel-peer"` (recommended for multi-user inboxes):

```
Main:   agent:<agentId>:nostr-nip17:direct:<peer-hex-lowercase>
Thread: agent:<agentId>:nostr-nip17:direct:<peer-hex-lowercase>:thread:<thread-uuid-lowercase>
```

With `session.dmScope: "per-account-channel-peer"`:

```
Main:   agent:<agentId>:nostr-nip17:<accountId>:direct:<peer-hex-lowercase>
Thread: agent:<agentId>:nostr-nip17:<accountId>:direct:<peer-hex-lowercase>:thread:<thread-uuid-lowercase>
```

The plugin must use `resolveAgentRoute()` for the base key, then `resolveThreadSessionKeys()` from `openclaw/plugin-sdk/routing` when a thread id is present.

---

## 4. Nostr protocol (v1)

### 4.1 Where tags live

Tags belong on the **inner rumor** (kind 14 or 15), **not** on the gift wrap (kind 1059).

NIP-17 structure:

```
kind 1059 (gift wrap)  →  typically only ["p", recipient]
kind 13 (seal)         →  no tags (encrypted payload)
kind 14/15 (rumor)     →  p, thread, subject, e, imeta, …
```

The plugin already unwraps gift wraps and reads `rumor.tags` for `imeta` and parent `e` tags. Thread routing extends that same path.

### 4.2 Tag definitions

#### `thread` (required for topic routing)

```
["thread", "<uuid>"]
```

| Field | Rule |
|-------|------|
| Value | UUID string (RFC 4122). Implementations **normalize to lowercase** for session keys and tag comparison. |
| Cardinality | At most **one** `thread` tag per rumor. If multiple appear, use the **first valid** UUID; log a warning. |
| Omission | No `thread` tag ⇒ **main chat**. |

**Rationale:** `thread` was the leading candidate in early NIP-17 design discussions but was never added to the published spec. This deployment uses it as a private convention.

#### `subject` (optional, display only)

```
["subject", "<human-readable title>"]
```

| Field | Rule |
|-------|------|
| Purpose | Topic title in the client UI; optional agent context. |
| **Not** a session id | Must never be used to derive `SessionKey`. |
| Mutability | Client may change title on later messages; newest subject in a topic may update UI label only. |

#### `e` (optional, unchanged)

Parent message id for reply UI / structured context. Orthogonal to session routing. See inbound parent context work in `TODO.md`.

### 4.3 Example rumors

**Main chat:**

```json
{
  "kind": 14,
  "content": "Hello agent",
  "tags": [
    ["p", "<agent-pubkey-hex>", "wss://relay.example/"]
  ]
}
```

**New topic (client-initiated):**

```json
{
  "kind": 14,
  "content": "Let's plan the trip",
  "tags": [
    ["p", "<agent-pubkey-hex>", "wss://relay.example/"],
    ["thread", "a1b2c3d4-e5f6-7890-abcd-ef1234567890"],
    ["subject", "Trip planning"]
  ]
}
```

**Follow-up in same topic:**

```json
{
  "kind": 14,
  "content": "What about Tuesday?",
  "tags": [
    ["p", "<agent-pubkey-hex>", "wss://relay.example/"],
    ["thread", "a1b2c3d4-e5f6-7890-abcd-ef1234567890"],
    ["e", "<parent-rumor-id-hex>", "wss://relay.example/"]
  ]
}
```

---

## 5. Session routing algorithm

### 5.1 Inbound (plugin)

For each inbound kind 14 / 15 rumor from an allowed peer:

```
1. route ← resolveAgentRoute({
     channel: "nostr-nip17",
     accountId,
     peer: { kind: "direct", id: senderPubkey },
   })

2. threadId ← parseThreadTag(rumor.tags)
               OR inheritFromParent(rumor.tags)   // optional v1; see §5.3

3. IF threadId is present:
     keys ← resolveThreadSessionKeys({
       baseSessionKey: route.sessionKey,
       threadId,
     })
     sessionKey ← keys.sessionKey
   ELSE:
     sessionKey ← route.sessionKey

4. Update route.sessionKey and lastRoutePolicy if thread changes policy
   (threaded sessions use lastRoutePolicy "session", not "main").

5. Build inbound context with SessionKey: sessionKey
   Optionally set MessageThreadId: threadId for OpenClaw delivery metadata.

6. dispatchReplyWithBufferedBlockDispatcher(ctx, …) — plugin `deliver` holds `block`s, drops `tool` progress, and publishes `final` (see [delivery](./delivery.md))
```

### 5.2 Outbound (plugin)

When delivering a reply for session key `S`:

```
1. parsed ← parseThreadSessionSuffix(S)
2. baseKey ← parsed.baseSessionKey ?? S
3. threadId ← parsed.threadId

4. Build kind-14 tags:
     [["p", peerPubkey], …]
     IF threadId: append ["thread", threadId]
     IF stored subject for this session: optional ["subject", subject]  // see §5.4

5. publishWrappedRumor({ kind: 14, content, tags })
```

Agent turns triggered from a threaded session **must** include the `thread` tag so the client keeps the conversation in the correct topic.

### 5.3 Parent inheritance (optional, recommended)

If a message has `e` (parent) but **no** `thread` tag:

1. Resolve parent rumor (local cache / relay scan — existing parent-context infrastructure).
2. If parent rumor has a valid `thread` tag, **inherit** that thread id for routing.

This allows follow-ups to omit repeating `thread` when replying in-topic. **v1 may ship without this** if parent resolution is not ready; clients should still send `thread` on every topic message for robustness.

### 5.4 Subject persistence

Store the latest `subject` from inbound on the session entry (or in-memory per thread) for optional echo on outbound. Subjects are **not** authoritative for routing.

---

## 6. Client requirements (v1)

The chat client **must**:

| # | Requirement |
|---|-------------|
| C1 | Show **main chat** for messages without `thread`. |
| C2 | Provide **“New topic”** (or equivalent) on an existing peer → generate new UUID v4, send first message with `["thread", uuid]`. |
| C3 | Send `thread` on **every** message in a topic (until parent inheritance exists). |
| C4 | Route inbound messages by `thread` tag into the correct UI column. |
| C5 | Treat unknown `thread` ids as new topics (create UI tab). |

The client **may**:

- Set `subject` on topic creation or rename later.
- Use `e` for reply-to-message UI within a topic.

The client **must not**:

- Use `subject` as a thread identifier.
- Put `thread` on the gift wrap outer event.

---

## 7. OpenClaw behavior matrix

| Event | Session key | Notes |
|-------|-------------|-------|
| Inbound DM, no `thread` | Main (`…:direct:<peer>`) | Same as today. |
| Inbound DM, with `thread` | `…:direct:<peer>:thread:<uuid>` | New or continuing topic. |
| User `/new` in main | Main (new `sessionId`) | Does **not** create a thread. |
| User `/new` in topic | That topic only (new `sessionId`) | Main unchanged. |
| Agent Control UI “New chat” on main | Main | Unthreaded. |
| Heartbeat `target: "last"` | Delivers using **base** session entry | OpenClaw does **not** inherit `lastThreadId` for 1:1 DMs; message goes to **main** (no `thread` tag). Deferred: thread-targeted heartbeat (roadmap). |
| Cron isolated job | Uses explicit `delivery.*` | v1: no thread unless configured in roadmap. |
| `sessions_spawn` subagent | Separate subagent keys | Unrelated to Nostr `thread` tags. |

---

## 8. Configuration

Add to `channels.nostr-nip17` (and per-account overrides):

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `threads.enabled` | boolean | `true` | Master switch for thread tag parsing and session suffixing. When `false`, ignore `thread` tags (main only). |
| `threads.inheritFromParent` | boolean | `true` | Inherit `thread` from parent rumor when `e` is set and `thread` is omitted. |

No new config is required for clients; thread ids are carried on events.

---

## 9. Agent-initiated topics (v1-fork preview)

Client-initiated threads (inbound `thread` tag) are **implemented** in v1. **Agent-initiated** empty topics are **roadmap** work — see [thread-routing-roadmap.md](./thread-routing-roadmap.md#v1-fork--agent-created-topic-no-context).

Summary for implementers:

- **Option B** (`nostr_begin_thread`) is the recommended **agent UX** and the natural base for **v2** (`nostr_fork_thread`).
- **Option A** (`messaging.resolveOutboundSessionRoute`) is the recommended **platform layer** for `message` tool and Cron+ paths; compose with B rather than choosing one.
- Built-in `sessions_spawn` / `sessions_send` do **not** substitute for Nostr thread sessions.

---

## 10. Implementation checklist

### Plugin (`nostr-nip17`) — v1 core

- [x] `src/threading/tags.ts` — parse/normalize `thread` and `subject`; validate UUID.
- [x] `src/threading/session-route.ts` — `resolveNip17SessionKey`, `extractThreadFromSessionKey`.
- [x] `src/channel/inbound-dispatch.ts` + `src/channel.ts` — inbound routing, `SessionKey` / `MessageThreadId`.
- [x] `src/nip17-bus.ts` — `sendNip17Dm` accepts `threadId` / `subject`; `InboundRumorMeta` on `onMessage`.
- [x] `src/outbound.ts` — pass `threadId` from `ChannelOutboundContext` to `sendDm`.
- [x] `src/reply-delivery.ts` — thread-aware inbound reply closure.
- [x] `threads` config schema + merge in `types.ts`.
- [x] Tests under `src/threading/`, `src/channel/`.
- [ ] `messaging.resolveOutboundSessionRoute` — v1-fork platform layer (roadmap Option A).
- [ ] `nostr_begin_thread` tool — v1-fork agent UX (roadmap Option B).
- [ ] Outbound `subject` via `message` tool (optional; reply path already supports subject from inbound).

### OpenClaw integration points

| API | Package | Use |
|-----|---------|-----|
| `resolveAgentRoute` | `openclaw/plugin-sdk/routing` | Base peer session key |
| `resolveThreadSessionKeys` | `openclaw/plugin-sdk/routing` | Append `:thread:<id>` |
| `parseThreadSessionSuffix` | `openclaw/plugin-sdk/routing` | Outbound: extract thread from session key |
| `buildThreadAwareOutboundSessionRoute` | `openclaw/plugin-sdk/core` | **Roadmap Option A:** outbound session bootstrap for `message` tool / cron |

### Client (separate repo)

- [ ] New topic UI → UUID + optional subject on **inner kind-14 rumor** (required for routing).
- [ ] Main chat view always available per peer.
- [ ] Outbound tag builder and inbound router.

---

## 11. Test plan

### Unit tests

1. Valid/invalid UUID in `thread` tag.
2. Missing `thread` → base session key equals pre-thread behavior.
3. Present `thread` → `…:thread:<uuid>` lowercase.
4. Multiple `thread` tags → first wins + warning.
5. `subject` does not affect session key.
6. `parseThreadSessionSuffix` round-trip for outbound tag generation.

### Integration tests (plugin)

1. Inbound main message → `SessionKey` without `:thread:`.
2. Inbound threaded message → distinct `SessionKey` from main.
3. Two different thread UUIDs → two distinct session keys, same peer.
4. Simulated reply dispatch records outbound rumor tags including `thread`.

### Manual QA

1. Client opens topic A and topic B with same peer; verify isolated agent context (agent does not recall topic A when in B).
2. Main chat still receives messages without `thread`.
3. `/new` in topic A resets only A.
4. Heartbeat to `target: "last"` appears in main without `thread` tag.

---

## 12. Security and abuse notes

- `thread` tags are **untrusted** transport metadata (like `subject`). They must not be treated as authorization boundaries beyond "same paired peer."
- A peer can spawn arbitrary thread UUIDs; session store growth is bounded by `session.maintenance` in OpenClaw.
- Optional `subject` may be prompt-injection surface; pass as untrusted structured context if shown to the model.

---

## 12. Document history

| Version | Date | Summary |
|---------|------|---------|
| 1.0 | 2026-07-10 | Initial v1 spec: client-initiated UUID threads, main chat default, inner-rumor tags. |
| 1.1 | 2026-07-10 | Mark v1 implemented; checklist updated; v1-fork options pointer; client must tag inner rumor. |
