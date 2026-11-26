# TODO-3621: Publish gift-wrapped expression rumors

## Summary

On successful `set_expression`, the nostr-nip17 plugin gift-wraps an inner kind-**1178** rumor (closed vocabulary string as `content`) to the human chat peer and publishes outer kind **1059** on the household relay. Version one is **send-only** — no expression receive path.

## What shipped

| Piece | Location |
|-------|----------|
| Closed vocabulary + coerce-to-`neutral` | `src/expression-vocabulary.ts` |
| Kind-1178 rumor builder (`p` + optional `expression` tag, wall-clock `created_at`) | `src/expression-rumor.ts` |
| Bus `sendExpression` via existing NIP-59 publish path; returns `rumorId` / `wrapId` | `src/nip17-bus.ts` |
| Recipient resolution (`to` → session peer → sole `allowFrom`) | `src/expression-peer.ts` |
| Optional `set_expression` agent tool + register on plugin load | `src/set-expression-tool.ts`, `index.ts` |
| Docs | `docs/technical/agent-expression.md`, README links |
| Tests | vocabulary, peer resolve, rumor tags, gift-wrap unwrap harness |

Also fixed `normalizePubkey` for current `nostr-tools` where `nip19.decode` returns a hex string (not only `Uint8Array`), so npub `allowFrom` / `to` values resolve correctly.

## Acceptance mapping

| Criterion | Status |
|-----------|--------|
| Kind 1178 inner rumor, string content | Done |
| Gift-wrap to human peer, kind 1059 | Done (`sendExpression` / `publishWrappedRumor`) |
| `p` tag + optional `expression` tag | Done (tag included by default) |
| Unknown vocabulary → `neutral` | Done at tool / builder boundary |
| Closed v1 vocabulary (8 strings) | Done |
| Log success/failure with rumor/wrap ids | Done (info/error; mood not dumped at info) |
| Unwrap harness test | Done (`expression-rumor.test.ts`) |
| Send-only | Done (no inbound kind-1178 handler) |
| Docs | Done |

## Design notes

- **Inner `created_at`:** wall-clock seconds so chat LWW can trust the rumor timestamp.
- **Guidance:** Library SECURITY consulted — gift-wrap privacy retained; no new public exposure or grants. UI guidance N/A for this binding.
- **Hard-to-test:** Live LAN relay publish remains manual; unit harness covers wrap/unwrap contract. Publish retry path is shared with DMs.

## Status

Shipped on `feature/todo-3621`.
