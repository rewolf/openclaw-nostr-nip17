# TODO-3621: Publish gift-wrapped expression rumors

## Summary

On successful `set_expression`, the nostr-nip17 plugin gift-wraps an inner kind-**1178** rumor (closed vocabulary string as `content`) to the human chat peer and publishes outer kind **1059** on the household relay. Version one is **send-only** — no expression receive path.

## Acceptance mapping

| Criterion | Approach |
|-----------|----------|
| Kind 1178 inner rumor, string content | `buildExpressionRumor` + bus `sendExpression` |
| Gift-wrap to human peer, kind 1059 | Reuse existing NIP-59 `publishWrappedRumor` path |
| `p` tag + optional `expression` tag | Built into rumor tags |
| Unknown vocabulary → reject or `neutral` | Coerce to `neutral` at tool boundary |
| Closed v1 vocabulary | `neutral`, `happy`, `thinking`, `focused`, `curious`, `amused`, `concerned`, `sleepy` |
| Log success/failure with rumor/wrap ids | Info/error logs; no plaintext mood at info |
| Unwrap harness test | Fixture wrap → unwrap yields kind 1178 + content |
| Send-only | No inbound kind-1178 handling in this story |
| Docs | `docs/technical/agent-expression.md` + README link |

## Design notes

- **Inner `created_at`:** wall-clock seconds (`Math.floor(Date.now()/1000)`) so chat LWW can trust the rumor timestamp (outer wrap timestamps remain NIP-59 randomized).
- **Recipient:** tool `to` (npub/hex), else peer hex from `nostr-nip17:direct:<pubkey>` session key, else sole `allowFrom` entry when it is a pubkey.
- **Tool registration:** plugin `api.registerTool` exposes `set_expression`. Dusty agent enablement stays a non-Lifecycle design note.
- **Guidance:** Library SECURITY consulted — keep gift-wrap privacy; no new public exposure or grants. UI guidance N/A (no chat HUD in this binding).

## Hard-to-test / mitigation

- Live relay publish needs a running gateway + LAN relay; covered by unit wrap/unwrap harness and shared publish-retry paths already tested for DMs/reactions.

## Status

Planned — implementation in progress.
