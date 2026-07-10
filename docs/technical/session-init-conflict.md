# Session-init conflict retries

## Symptom

Inbound DMs intermittently fail with nothing delivered to the sender, and the
gateway logs:

```
NIP-17 error (event <id>): reply session initialization conflicted for agent:main:nostr-nip17:direct:<peer>
```

The session entry itself is healthy (`status=done`) and the failure is fast
(tens of milliseconds), so it is not a model timeout or compaction hang.

## Cause

OpenClaw's reply pipeline initializes the session in two steps:

1. It reads a session-store **snapshot outside** the store write lock and records
   a revision (`JSON.stringify` of the entry).
2. It later **commits inside** the write lock, comparing the current revision to
   the snapshot revision.

If any other writer mutates that same session entry between the two steps, the
revisions differ, the commit is rejected as `stale-snapshot`, and OpenClaw
retries **once, immediately**. If the competing write is still in flight, the
second attempt also loses the race and the pipeline throws
`reply session initialization conflicted`. The plugin previously logged this and
dropped the message.

Common sources of the competing write against the same session key:

- A **heartbeat** configured with the same `target`/`accountId`/`to` as the peer
  (heartbeat turns run on the same session key as that peer's DMs).
- A second DM from the same peer arriving while the first is still initializing.
- Background finalization from the previous turn on that entry.

Upgrading OpenClaw is not always an option (the wrapped, fully-serialized
initialization is not in every release), so the plugin mitigates the race itself.

## Fix

`src/session-conflict-retry.ts` wraps the reply dispatch and retries **only** on
this specific conflict, with a staggered backoff
(`SESSION_CONFLICT_RETRY_BACKOFF_MS = [300, 900, 2000, 4000]` ms). The conflict is
raised before any model call or delivery, so re-running the dispatch is
side-effect free — there is no risk of double-sending. Any other error
propagates immediately so genuine failures are not masked.

Each retry is logged at `warn`:

```
Reply session init conflict; retrying (attempt 1/4) after 300ms
```

If all retries are exhausted the original conflict error is rethrown and handled
exactly as before.

## Reducing the underlying collisions

Retries make DMs resilient, but you can also cut down on the races:

- If you run a **heartbeat** against a Nostr peer, be aware its turns share the
  peer's DM session key; frequent heartbeats plus active chatting increase
  collisions.
