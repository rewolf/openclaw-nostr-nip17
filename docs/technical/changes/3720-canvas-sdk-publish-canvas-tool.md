# TODO-3720: Isolated canvas SDK and kind-1179 `publish_canvas` tool

## Summary

Let an OpenClaw agent author a single `.canvas.tsx`, have the **host** typecheck and bundle it, upload the private bundle to Fambox Sharing for one household user, and publish a gift-wrapped inner kind-**1179** pointer rumor so `nostr-chat` can load the canvas. The relay only ever carries the pointer (URL, hash, title); the JS never touches it, and there is no cleartext `kind: 30078`.

Prerequisites: TODO-3718 (7-day TTL for targeted private shares) and TODO-3719 (private `/raw` + `rawResourceUrl`).

## Plan

Everything lives under `src/canvas/` so the subsystem can later be extracted into its own package. Only thin seams touch the rest of the plugin (bus, config, tool registration).

| Piece | Location |
|-------|----------|
| SDK type declarations (`@homelab/canvas-sdk`, kept as a TS string constant so it ships in `dist/`) | `src/canvas/sdk-types.ts` |
| Canvas `tsconfig` builder (in the compiler) | `src/canvas/compiler.ts` |
| `canvas` config validation and defaults | `src/canvas/canvas-config.ts` |
| Stable canvas id validation (slug / UUID) | `src/canvas/canvas-id.ts` |
| Compiler: `tsc --noEmit` then `esbuild` CJS, SHA-256 of exact bytes | `src/canvas/compiler.ts` |
| Fambox Sharing private targeted upload | `src/canvas/sharing-upload.ts` |
| Recipient pubkey → Fambox username (config map) | `src/canvas/canvas-recipient.ts` |
| Kind-1179 rumor template builder | `src/canvas/canvas-rumor.ts` |
| Orchestration (compile → upload → publish) with injectable deps | `src/canvas/publish-canvas.ts` |
| `publish_canvas` agent tool + registration | `src/canvas/publish-canvas-tool.ts`, `index.ts`, `openclaw.plugin.json` |
| `Nip17Bus.sendCanvas(toPubkey, template)` over the existing `publishWrappedRumor` path | `src/nip17-bus.ts` |
| Optional `canvas` config block | `src/config-schema.ts`, `src/types.ts`, manifest channel schema |
| Docs and agent skill | `docs/technical/canvases.md`, `skills/publish-canvas/SKILL.md`, README links |

### Decisions

- **Compiler via APIs, not a shell-out.** `typescript` (program built from the staged canvas tsconfig, `noEmit`, i.e. `tsc --noEmit` semantics) and `esbuild` (JS API with the spec'd flags) are imported lazily, so plugin start-up stays cheap and no `PATH` lookup is needed. They moved from `devDependencies` to `dependencies` because the host now needs them at runtime (same reason `typebox` is a runtime dependency). `@types/react` is a runtime dependency so the SDK re-exports the real hook types and JSX is typed; the generated tsconfig maps `react` / `react/jsx-runtime` to it by absolute path.
- **SDK `.d.ts` as a string constant.** The build bundles to a single `dist/index.js`, so a standalone `sdk.d.ts` would not ship. `CANVAS_SDK_DTS` is staged as `sdk.d.ts` for each compile, and a test keeps the copies in `docs/technical/canvases.md` and the skill identical to it.
- **Isolation of the typecheck.** Each compile stages `<stagingDir>/<canvasId>/` with the source, `sdk.d.ts` and the generated tsconfig (`types: []`). Only `@homelab/canvas-sdk` and React resolve, so a canvas importing anything else fails typecheck before bundling.
- **Fail closed order.** recipient resolution → metadata preflight → compile → upload → publish. Compile errors are returned to the agent verbatim (`CanvasCompileError`) and abort before upload; an upload error aborts before publish. The preflight builds the rumor with placeholder url/hash so a bad title, thread or parent id never leaves an orphaned share.
- **Recipient.** Pubkey resolution reuses `resolveExpressionRecipient` (generalized with `toolName` and `fallbackPubkeys`, behavior for `set_expression` unchanged): explicit `to` → session direct peer → sole `allowFrom` → sole `recipientUsers` entry. The username comes only from the config map; an unmapped pubkey is a clear error (never a guess), even when the map has a single entry.
- **`sendCanvas` takes a prebuilt template** (type-only import of `CanvasRumorTemplate`) instead of building it inside the bus like `sendExpression`, which keeps `nip17-bus.ts` free of a runtime import cycle with the canvas modules.
- **`expiration` tag.** The tool sets it to the share expiry (upload time + `ttlMinutes`) so clients can drop dead canvases; the builder keeps it optional.
- **Thread tag.** Taken from the session key with `extractThreadFromSessionKey`, overridable by a `threadId` argument.
- **Source input.** The tool accepts exactly one of `sourcePath` (a `.canvas.tsx` on the host) or inline `source`.
- **Config additions beyond the story list.** `sharingUserId` (OpenAPI-compat `userId` form field; Sharing derives ownership from the bearer; default `agent`). `canvas` merges per account like `threads`, with `recipientUsers` replaced as a whole.
- **`CanvasTheme` shape** (`mode`, `colors`, `fontFamily`) is not specified by the story; it is documented as the v1 contract the viewer story must implement.
- **Security guidance.** Library SECURITY guidance consulted: bundles stay on the household LAN Sharing service as a private share targeted to a single recipient; the agent authenticates with its own bearer (`sharingToken`), never logged; no new grants or public reachability. UI guidance N/A (no UI in this plugin).
- **Sharing contract.** From the Library Sharing API overview: `POST /api/share/upload`, bearer auth, private + `recipient` + `expirationValue` up to 10080, `rawResourceUrl` returned on create; `text/javascript` is on the raw inline allowlist. The response parser accepts both the `{ success, data }` envelope and a bare body.

### Hard-to-automate slices

- A live upload against Fambox Sharing and a live relay publish stay manual (see **Manual verification** in `canvases.md`); unit tests use an injected `fetch`, an injected bus and the NIP-59 unwrap harness.
- Viewer-side rendering (PWA, sandboxed iframe) is out of scope here.

## Acceptance mapping

| Criterion | Status |
|-----------|--------|
| SDK types: hook re-exports, `CSSProperties`, `useTheme()`, `useCanvasState` | Done (`sdk-types.ts`) |
| `tsc --noEmit` against canvas tsconfig + SDK; errors returned, publish aborted | Done (`compiler.ts`; tested incl. unknown-import rejection) |
| esbuild CJS bundle with the spec'd flags and externals | Done (`compiler.ts`) |
| SHA-256 over exact compiled bytes | Done (hash == bytes on disk == uploaded bytes) |
| Private upload, `expirationValue` `10080`, recipient from pubkey→username map, uses `rawResourceUrl` | Done (`sharing-upload.ts`, `canvas-recipient.ts`) |
| Gift-wrapped 1059 → inner 1179 with required and optional tags, wall-clock `created_at` | Done (`canvas-rumor.ts`, `Nip17Bus.sendCanvas`) |
| `publish_canvas` tool, same pattern as `set_expression`, logs ids and `d` tag | Done (`publish-canvas-tool.ts`, `index.ts`, manifest) |
| Unit tests: rumor builder, recipient resolution, compile error propagation, hash, unwrap | Done (`src/canvas/*.test.ts`, 53 new tests; full suite of 282 green) |
| Docs: `canvases.md` + agent skill | Done (`docs/technical/canvases.md`, `skills/publish-canvas/SKILL.md`, README) |

## What shipped

Commits on `feature/todo-3720`, in order:

1. `docs`: this plan.
2. `feat`: compiler, SDK types, Sharing upload, recipient resolver, rumor builder, `resolveExpressionRecipient` generalization, dependency changes.
3. `feat`: `publishCanvas` orchestration, `Nip17Bus.sendCanvas`, `canvas` config (zod, account merge, manifest schema), `publish_canvas` tool and manifest declaration.
4. `docs`/`test`: `canvases.md`, skill, README links, docs-sync test (the skill's example canvas is compiled in a test), this reconciliation.

Deviations from the plan as first written:

- `sdk.d.ts` is a string constant (`sdk-types.ts`) rather than a separate `.d.ts` file, so it survives the single-file `dist/` bundle.
- Added `canvas-config.ts` and the metadata preflight (not in the original table).
- `sendCanvas` receives a built template rather than raw fields.

Not covered by automated tests: live Sharing upload, live relay publish, and viewer rendering (see above). The pre-existing `tsc` errors from the missing `openclaw` SDK types are unchanged; the new tool file shows the same implicit-`ctx` error as `set-expression-tool.ts` for that reason.
