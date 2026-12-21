# TODO-3720: Isolated canvas SDK and kind-1179 `publish_canvas` tool

## Summary

Let an OpenClaw agent author a single `.canvas.tsx`, have the **host** typecheck and bundle it, upload the private bundle to Fambox Sharing for one household user, and publish a gift-wrapped inner kind-**1179** pointer rumor so `nostr-chat` can load the canvas. The relay only ever carries the pointer (URL, hash, title); the JS never touches it, and there is no cleartext `kind: 30078`.

Prerequisites: TODO-3718 (7-day TTL for targeted private shares) and TODO-3719 (private `/raw` + `rawResourceUrl`).

## Plan

Everything lives under `src/canvas/` so the subsystem can later be extracted into its own package. Only thin seams touch the rest of the plugin (bus, config, tool registration).

| Piece | Location |
|-------|----------|
| SDK type declarations (`@homelab/canvas-sdk`) + canvas `tsconfig` builder | `src/canvas/sdk-types.ts` |
| Stable canvas id validation (slug / UUID) | `src/canvas/canvas-id.ts` |
| Compiler: `tsc --noEmit` then `esbuild` CJS, SHA-256 of exact bytes | `src/canvas/compiler.ts` |
| Fambox Sharing private targeted upload | `src/canvas/sharing-upload.ts` |
| Recipient pubkey → Fambox username (config map) | `src/canvas/canvas-recipient.ts` |
| Kind-1179 rumor template builder | `src/canvas/canvas-rumor.ts` |
| Orchestration (compile → upload → publish) with injectable deps | `src/canvas/publish-canvas.ts` |
| `publish_canvas` agent tool + registration | `src/canvas/publish-canvas-tool.ts`, `index.ts`, `openclaw.plugin.json` |
| `Nip17Bus.sendCanvas` over the existing `publishWrappedRumor` path | `src/nip17-bus.ts` |
| Optional `canvas` config block | `src/config-schema.ts`, `src/types.ts`, manifest channel schema |
| Docs and agent skill | `docs/technical/canvases.md`, `skills/publish-canvas/SKILL.md`, README link |

### Decisions

- **Compiler via APIs, not a shell-out.** `typescript` (program with the canvas tsconfig, `noEmit`) and `esbuild` (JS API) are imported lazily, so plugin start-up stays cheap and no `PATH` lookup is needed. They move from `devDependencies` to `dependencies` because the host now needs them at runtime (same reason `typebox` is a runtime dependency). `@types/react` is a runtime dependency so the SDK can re-export the real hook types.
- **Isolation of the typecheck.** Each compile stages `<stagingDir>/<canvasId>/` with the source, `sdk.d.ts` and a generated `tsconfig.json`. Only `@homelab/canvas-sdk` and `react/jsx-runtime` resolve, so a canvas that imports anything else fails typecheck before any bundling.
- **Fail closed order.** compile error → no upload; upload error → no publish. Compiler diagnostics are returned to the agent verbatim.
- **Recipient.** Pubkey resolution reuses `resolveExpressionRecipient` (explicit `to` → session direct peer → sole `allowFrom`), with the sole `recipientUsers` entry as the last-resort fallback. The username comes from the config map only; an unmapped pubkey is a clear error (never a guess).
- **`expiration` tag.** The tool sets it to the share expiry (upload time + `ttlMinutes`) so clients can drop dead canvases; the builder keeps it optional.
- **Thread tag.** Taken from the session key with `extractThreadFromSessionKey`, overridable by a tool argument.
- **Security guidance.** Library SECURITY guidance consulted: bundles stay on the household LAN Sharing service as a private share targeted to a single recipient; the agent authenticates with its own bearer (`sharingToken`), no broad grants. UI guidance N/A (no UI in this plugin).

### Hard-to-automate slices

- A live upload against Fambox Sharing and a live relay publish stay manual; unit tests use an injected `fetch`, injected bus and the NIP-59 unwrap harness.
- Viewer-side rendering (PWA, sandboxed iframe) is out of scope here.

## Acceptance mapping

Filled in at the end of the work (see **What shipped**).

## What shipped

_To be reconciled before review._
