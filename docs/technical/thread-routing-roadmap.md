# Thread routing — roadmap and future proposals

This document captures **future** work beyond [thread routing v1](./thread-routing-v1.md). It is ordered by intended delivery phase and written so an implementer without prior conversation context can continue the design.

**Prerequisite:** v1 (client-initiated UUID threads, main chat default) should be implemented and stable before most items here.

---

## Overview

| Phase | Theme | Summary |
|-------|-------|---------|
| **v1** | Client topics | User opens topics via `thread` UUID; main chat unchanged. |
| **v1-fork** | Agent empty topic | Agent creates a new thread (no history fork). |
| **v1.1** | Agent handoff topic | Agent creates thread + summarizes context in first message. |
| **v2** | True session fork | Agent copies main transcript into new thread session. |
| **Cron+** | Thread-locked delivery | Scheduled jobs announce to a dedicated topic. |
| **Later** | Heartbeat topics, reply `e` tags, protocol hardening | Optional enhancements. |

---

## v1 recap (baseline)

See [thread-routing-v1.md](./thread-routing-v1.md) for the full spec. In short:

- No `thread` tag → **main** session per peer.
- `["thread", "<uuid>"]` on kind 14/15 rumor → `…:thread:<uuid>` session key.
- Client initiates topics; agent replies on the same thread.
- `/new` in a topic resets only that topic's transcript.

---

## v1-fork — Agent-created topic (no context)

**Goal:** User stays in main chat; agent opens a **new empty topic** and tells the user where to continue.

### User story

> User (main): "Let's move this to a separate thread."  
> Agent: creates thread `uuid-…`, sends first message **in that topic** with optional `subject`.  
> Client: opens new topic tab when it sees the inbound `thread` tag.

### Protocol

No new inbound tags required. Initiation is **agent-side only**:

1. Agent turn runs in **main** session (or triggered by user message in main).
2. Agent logic (skill / instruction) decides to spawn a topic.
3. Plugin or tool generates `threadId = randomUUID()`.
4. Agent's **outbound** reply is sent with:
   - `["thread", threadId]`
   - optional `["subject", "…"]`
   - body explains the new topic (e.g. "Continuing here.")
5. OpenClaw session for that reply uses `resolveThreadSessionKeys({ baseSessionKey, threadId })` — a **new empty transcript**.

### OpenClaw mechanics

| Step | Detail |
|------|--------|
| Session key | New `…:thread:<uuid>` with fresh `sessionId`. |
| History | **None** from main (not a fork). |
| Delivery context | Thread session entry stores `lastChannel`, `lastTo`, `lastThreadId` for follow-ups. |

### Implementation options

| Approach | Pros | Cons |
|----------|------|------|
| **A. Skill + `message` tool** | No new code if agent can target thread via extended `message` action | Requires `message` tool to accept `threadId` param |
| **B. Custom tool `nostr_begin_thread`** | Explicit, testable | New tool surface |
| **C. Slash command `/thread [subject]`** | User-visible | Needs command parser in plugin |

**Recommendation:** **B** (`nostr_begin_thread`) or extend existing `message` `action=send` with optional `threadId` + `subject`.

### Tool sketch (`nostr_begin_thread`)

```
Input:
  subject?: string
  message: string          // first message in the new topic

Behavior:
  1. threadId ← new UUID
  2. sessionKey ← resolveThreadSessionKeys({ baseSessionKey: currentRoute, threadId })
  3. Ensure session entry exists (empty transcript)
  4. Send kind 14 with thread + subject tags to current peer
  5. Return { threadId, sessionKey } to agent

Output:
  threadId, sessionKey (for agent logging)
```

### Client requirements

- Display new topic when first **inbound** message carries a previously unknown `thread` id.
- No client action required to "accept" the topic.

### Non-goals (v1-fork)

- Copying main session transcript automatically.
- User confirmation step.

---

## v1.1 — Agent handoff topic (summary in first message)

**Goal:** Same as v1-fork, but the agent **carries context forward in prose** without a technical fork.

### User story

> User (main): "Let's discuss the deployment issue separately."  
> Agent: opens new thread and first message includes a **structured summary** of the relevant main-chat context.

### Protocol

Identical tags to v1-fork. Difference is **agent behavior** (prompt/skill), not wire format:

```
Thread message content (example):

  Continuing our deployment discussion in this thread.

  Context from main chat:
  - You reported 502s on relay X since Tuesday
  - We checked logs and saw connection resets
  …
```

### Implementation

| Layer | Work |
|-------|------|
| Agent | Skill instructs: when opening a thread, include concise handoff summary. |
| Plugin | Same as v1-fork (new UUID + outbound tags). |
| Optional | Tool param `includeRecentTurns: number` to inject last N main messages into tool result (not sent on wire) for agent summarization. |

### Limits

- Summary quality depends on model; large main sessions may need explicit `sessions_history` read before handoff.
- Token cost of summarization on main turn before threaded send.

### Upgrade path to v2

v1.1 is the **recommended default** until true fork is implemented: better UX than empty thread, simpler than `forkSessionEntryFromParent`.

---

## v2 — True session fork (transcript copy)

**Goal:** New topic session **inherits** the main session's transcript (or a branch), matching OpenClaw's internal fork semantics.

### User story

> User (main): "Continue this in a separate thread with full context."  
> Agent: forks main → new thread session; user switches to topic with continuity.

### OpenClaw primitives

OpenClaw already supports transcript forking internally:

| API | Location | Purpose |
|-----|----------|---------|
| `forkSessionEntryFromParent` | `src/auto-reply/reply/session-fork.ts` | Copy parent transcript to child `sessionKey` |
| `resolveParentForkDecision` | same | Skips fork if parent > ~100k tokens |
| `sessions_spawn` + `context: "fork"` | subagents | Forks to **subagent** child — **not** same agent peer thread |

**v2 needs a channel-specific path:** fork from `mainKey` to `mainKey:thread:<uuid>` for the **same** agent, then reply on the child key.

### Proposed tool (`nostr_fork_thread`)

```
Input:
  subject?: string
  message: string
  parentSessionKey?: string   // default: requester session (main)

Behavior:
  1. threadId ← new UUID
  2. childKey ← resolveThreadSessionKeys({ baseSessionKey, threadId }).sessionKey
  3. forkResult ← forkSessionEntryFromParent({
       parentSessionKey: mainKey,
       sessionKey: childKey,
       …
     })
  4. If forkResult.status === "skipped" (parent too large):
       fall back to v1.1 handoff behavior + warn in tool result
  5. Dispatch agent message on childKey with outbound thread tags
  6. Return { threadId, sessionKey, forked: true|false }

Output:
  threadId, sessionKey, forked, parentTokens?, message?
```

### Protocol

Still **no extra inbound tags**. First threaded outbound may be minimal ("Continuing in this thread") because history already exists in the child session.

### Edge cases

| Case | Behavior |
|------|----------|
| Parent too large | Fallback to v1.1 handoff; tool returns `forked: false`. |
| Fork while main turn active | Serialize on session store; reuse session-conflict retry patterns. |
| User `/new` on main after fork | Main resets; thread child unchanged. |
| Multiple forks from same main | Each new UUID → new thread session forked from current main state at fork time. |

### Security

Fork copies **full** main transcript into thread — including any sensitive prior context. Skill should warn before forking in shared environments.

### Testing

- Fork creates child jsonl with parent messages.
- Child session agent recalls context without handoff text.
- Skip path when parent exceeds token threshold.

---

## Cron+ — Thread-locked outbound messaging

**Goal:** Recurring or one-shot cron jobs deliver to a **dedicated topic** instead of main chat noise.

### Motivation

- Daily reports, monitoring summaries, backup reminders → separate "Cron" or "Alerts" topic per peer.
- Main chat stays for interactive conversation.

### OpenClaw cron surface (existing)

Cron jobs support explicit delivery:

```json
{
  "sessionTarget": "isolated",
  "delivery": {
    "mode": "announce",
    "channel": "nostr-nip17",
    "to": "<peer-pubkey-hex>",
    "threadId": "<stable-uuid>",
    "accountId": "default"
  }
}
```

`sessionTarget: "isolated"` runs the agent in `cron:<jobId>` scratch space; **delivery** is independent and uses `delivery.*`.

### Plugin work

When `delivery.threadId` is set for `nostr-nip17`:

1. Map `threadId` → `["thread", threadId]` on outbound kind 14.
2. Optionally set `subject` from job name via config or payload.
3. Do **not** require an existing session entry for that thread (first cron message creates client UI topic).

### Stable thread ids

| Strategy | Example |
|----------|---------|
| Fixed UUID in job config | `"threadId": "c0ffee00-0000-4000-8000-000000000001"` |
| Derived UUID v5 | `uuidv5("cron:daily-report", peerPubkey)` — deterministic per peer/job |
| Job stores thread id in state | First run creates UUID, persists in cron job metadata |

**Recommendation:** config-level fixed or v5 UUID per job template.

### Session target options

| `sessionTarget` | Agent context | Delivery |
|-----------------|---------------|----------|
| `isolated` | Fresh cron session | To `delivery.threadId` topic |
| `session:agent:…:thread:…` | Persistent thread session | Same topic (builds on prior cron context) |

For report-style jobs, `isolated` + thread delivery is usually enough.

### Heartbeat vs cron

| Mechanism | v1 behavior | Cron+ proposal |
|-----------|-------------|----------------|
| Heartbeat `target: "last"` | Main chat, no `thread` tag | Unchanged in v1; optional future `heartbeat.threadId` |
| Cron `delivery.threadId` | N/A in v1 | Thread-tagged announce |

Defer heartbeat-to-thread until there is a concrete UX need (see below).

---

## Later proposals

### Heartbeat to a dedicated thread

**Problem:** Operator wants periodic check-ins in "Agent pulse" topic, not main.

**Proposal:** Extend agent heartbeat config (or channel override):

```json
{
  "agents": {
    "defaults": {
      "heartbeat": {
        "target": "last",
        "nostrThreadId": "<uuid>"
      }
    }
  }
}
```

Plugin maps to outbound `thread` tag when delivering heartbeat replies for `nostr-nip17`.

**Complexity:** OpenClaw today **does not** inherit `lastThreadId` for 1:1 heartbeats (only some group channels). Requires plugin-specific heartbeat delivery hook or storing thread on base session entry.

**Status:** Deferred from v1.

---

### Outbound reply threading (`e` tags)

Separate from session routing: NIP-17 `e` parent on replies for client reply UI.

Tracked in project `TODO.md`:

- Inbound parent resolution (partially started).
- Outbound `e` on agent replies.

Compatible with thread tags: a reply can include both `thread` and `e`.

---

### Parent `thread` inheritance (v1 optional enhancement)

If inbound has `e` but no `thread`, inherit `thread` from parent rumor.

Reduces client burden; specified as optional in v1. Should be **on** when parent context work lands.

---

### Protocol publication

If multiple implementations adopt the same convention:

1. Document tag grammar in this repo.
2. Optionally propose NIP with `thread` tag for kind 14/15 private chats.
3. Reference NIP-17 `subject` for display-only titles.

---

### Thread archive / TTL

OpenClaw `session.resetByType.thread` can expire idle **thread** sessions independently of main:

```json
{
  "session": {
    "resetByType": {
      "thread": { "mode": "idle", "idleMinutes": 10080 }
    }
  }
}
```

Document recommended settings for topic-heavy deployments.

---

## Decision log

| Date | Decision |
|------|----------|
| 2026-07-10 | v1: client-initiated UUID `thread` on inner rumor; main chat default. |
| 2026-07-10 | `/new` in thread resets only that thread. |
| 2026-07-10 | Heartbeat/cron → thread deferred; heartbeat stays on main in v1. |
| 2026-07-10 | Agent fork phased: v1-fork (empty) → v1.1 (handoff text) → v2 (`forkSessionEntryFromParent`). |
| 2026-07-10 | Cron thread delivery via existing `delivery.threadId` mapping. |

---

## Implementation priority (suggested)

```
1. v1 core (tags, session keys, outbound echo)     ← blocking
2. Parent thread inheritance (if parent ctx ready)  ← high value, low wire change
3. v1-fork tool (agent empty topic)               ← agent UX
4. v1.1 handoff skill                             ← mostly docs/prompts
5. Cron+ thread delivery                          ← ops convenience
6. v2 true fork                                   ← complex, high value
7. Heartbeat thread target                        ← optional
8. Outbound e tags                                ← separate track (TODO.md)
```

---

## Document history

| Version | Date | Summary |
|---------|------|---------|
| 1.0 | 2026-07-10 | Initial roadmap: v1-fork, v1.1, v2, cron+, deferred heartbeat. |
