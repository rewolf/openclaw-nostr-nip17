# TODO-3726: Harden `publish_canvas`

## Summary

Follow-up to the pre-merge security review of TODO-3720 ([plan](./3720-canvas-sdk-publish-canvas-tool.md)). The items were accepted there as low severity and deliberately kept out of that branch. This change closes them so that a local attacker, a misconfigured Sharing service or an over-broad `sourcePath` cannot inject canvas content, leak host data or cause a pointer to an unexpected origin to be published.

Behavior is documented for operators in [canvases.md](../canvases.md) and the [README](../../../README.md) config table.

## Plan

| # | Item | Required | Design |
|---|------|----------|--------|
| 1 | Staging root permissions | yes | New `src/canvas/staging-root.ts`: per-user default dir `<tmpdir>/openclaw-nostr-nip17-canvas-<uid>`; `ensureStagingRoot()` creates the root `0700`, then `lstat`s it and rejects a symlink, a non-directory, a foreign owner or any group/other bit. uid/mode checks are skipped when `process.getuid` is missing. Used by `compileCanvas` for default and configured roots. |
| 2 | Source size check | yes | `readCanvasSource` `stat`s the resolved file and rejects it over 256 KB before `readFile`. Post-read check kept (inline source and TOCTOU backstop). One shared `assertCanvasSourceSize` so the wording is unchanged. |
| 3 | `rawResourceUrl` origin check | yes | New `src/canvas/raw-url-origin.ts`. Allowed origins = origin of `sharingBaseUrl` plus `canvas.allowedRawOrigins` (extends, never replaces). `http:` and `https:` accepted, userinfo rejected. Runs in `publishCanvas` after upload and before the rumor is built/published; the orphaned private share expires with its TTL. New setting in zod schema, manifest and `resolveCanvasSettings`. |
| 4 | Sensitive keys | in scope | OpenClaw manifest supports `uiHints[...].sensitive` (documented at docs.openclaw.ai, "Manifest setup and auth fields" > uiHints; channel config sections declare them under `channelConfigs.<id>.uiHints`). Flag `privateKey` and `canvas.sharingToken`, top level and `accounts.*`. Schema-level `.meta({ sensitive: true })` in `config-schema.ts`. |
| 5 | `sourcePath` scope | in scope | New optional `canvas.sourceRoots: string[]` (absolute). When set, the `realpath`'d path must be inside one of the (`realpath`'d) roots, checked before `stat`/read. Unset = unchanged. Implemented in `src/canvas/source-roots.ts`. |
| 6 | tsc diagnostics oracle | in scope | `typecheck` moves to `src/canvas/typecheck.ts` and builds the program on a confined `CompilerHost` (`typecheck-host.ts`) that serves only the staged entry, `sdk.d.ts`, the tsconfig, `@types/react` (+ `csstype`) declarations and TypeScript `lib.*.d.ts`. `/// <reference path>` and `/// <reference types>` are rejected early (found with `ts.preProcessFile`, so strings and comments do not false-positive). Known host directories are redacted from diagnostic text. |

### Decisions

- **Module split.** `compiler.ts` was already 280 lines; typecheck, the confined host, the compile error and the staging-root logic each get their own small module. `compiler.ts` re-exports `CanvasCompileError` so existing imports keep working.
- **Injection over mocking.** `ensureStagingRoot` takes the `getuid` provider and `readCanvasSource` takes its fs functions, so owner/skip-uid and "oversize file is not read" are asserted without root or fs mocks.
- **Intended breaks (documented).** Installs whose Sharing returns a different public base (`SHARE_PUBLIC_BASE_URL`) must add that origin to `canvas.allowedRawOrigins`. An existing group/other-accessible `stagingDir` is now rejected instead of silently used. The default staging directory name gains a `-<uid>` suffix.

### Hard-to-automate slices

- A live upload against Fambox Sharing and a live relay publish stay manual (see `canvases.md`, "Manual verification").
- The `uiHints` shape is checked against the OpenClaw docs, not by loading OpenClaw (the `openclaw` SDK is not installed in the checkout); the test asserts our manifest and schema flag the keys.
- Foreign-owner staging roots are tested by injecting `getuid`; a real `chown` needs root.

## Acceptance mapping

| Criterion | Status |
|-----------|--------|
| 1. Per-user default staging root; `lstat` + real-dir/owner/mode checks for default and configured roots; error names path and fix; skipped without `getuid`. Tests: fresh `0700`, safe pre-existing, symlink, foreign owner, group/other mode, no `getuid` | Done (`staging-root.ts`, `staging-root.test.ts`, plus a `compileCanvas` integration test) |
| 2. `stat` before read, post-read check kept, wording and 256 KB limit unchanged. Tests: oversize rejected without reading, inline over cap still rejected | Done (`publish-canvas.ts`, `assertCanvasSourceSize` in `compiler.ts`; tests in `publish-canvas.test.ts`) |
| 3. `rawResourceUrl` origin = `sharingBaseUrl` origin or `canvas.allowedRawOrigins` (extends), http+https, no userinfo, abort before the rumor, orphan share left to TTL and documented; setting in zod, manifest (top level and per account), `canvas-config.ts`; docs call out the break. Tests: same-origin, allowlisted, rejected, userinfo, http/https | Done (`raw-url-origin.ts`, `publish-canvas.ts`, `canvas-config.ts`, `config-schema.ts`, `openclaw.plugin.json`) |
| 4. Sensitive `sharingToken` and `privateKey` | **Implemented** (the manifest supports `uiHints[...].sensitive`). Test asserts manifest and schema flag the keys (`manifest.test.ts`) |
| 5. `canvas.sourceRoots`, `realpath` comparison, opt-in, inline unaffected; tests inside/outside/symlink-escape; docs, schema, manifest, config resolution | **Implemented** (`source-roots.ts`, `source-roots.test.ts`, `publish-canvas.test.ts`, `canvas-config.test.ts`) |
| 6. Confined `CompilerHost` + early rejection of reference directives; no host path or content in diagnostics; tests with absolute host `.ts`/`.d.ts` and `/// <reference path>` | **Implemented**, not declined (`typecheck.ts`, `typecheck-host.ts`, `typecheck.test.ts`) |
| 7. `npm test` passes | Done: 41 files, 387 tests |
| 8. Docs | Done: README config rows, `canvases.md` (pipeline, compiler, staging root, typecheck confinement, origin check, config, sensitive keys, security notes, upgrade notes), `skills/publish-canvas/SKILL.md`, this note. The repo has no changelog file; the "Upgrading" section in `canvases.md` records the behavior and config changes. `canvas-docs.test.ts` now derives the README/doc config-key checks from `CanvasConfigSchema` so a future key cannot ship undocumented |

No item was declined.

## What shipped

Commits on `feature/todo-3726`, in order:

1. `docs`: this plan.
2. `feat`: staging root (`staging-root.ts`, per-user default, `lstat`/owner/mode validation) used by `compileCanvas` and `resolveCanvasSettings`.
3. `feat`: source size pre-check, `rawResourceUrl` origin check, `canvas.sourceRoots`, `canvas.allowedRawOrigins`, sensitive-key hints (schema, manifest, config resolution, `publishCanvas`).
4. `feat`: confined typecheck (`typecheck.ts`, `typecheck-host.ts`, `compile-error.ts`), reference-directive rejection, diagnostic redaction.
5. `docs`/`test`: README, `canvases.md`, skill, docs-sync tests, config-merge test, this reconciliation.

### Deviations and decisions made while implementing

- **Sensitive annotation uses a private zod registry, not `.meta()`.** `.meta()` writes to `z.globalRegistry`, and `buildChannelConfigSchema` turns the schema into JSON Schema; the extra `sensitive` keyword would be unknown to a strict validator and could break channel config validation (the `openclaw` SDK is not installed here to check). A private `z.registry` keeps the annotation (`isSensitiveField`) out of the generated schema; a test asserts that.
- **`accounts.*` in `uiHints`.** The OpenClaw docs describe dotted keys for nested fields but do not spell out a wildcard for `accounts.<id>`; the story's `accounts.*.canvas.sharingToken` wording is used. If OpenClaw rejects the wildcard form it is a one-line manifest change.
- **Extra redaction of path-like module specifiers.** Beyond the story's host-path redaction: TypeScript echoes the specifier the author wrote (`Cannot find module '/home/x/helper.ts'`), which the plan's "no host path in diagnostics" test would still catch, so absolute, `file:` and parent-relative specifiers are shown as `'<path redacted>'`.
- **`readCanvasSource` gained an options argument** (`sourceRoots`, injectable `io`) instead of reading the settings itself; existing call shapes still work.
- **`sourceRoots: []`** is accepted and means "no `sourcePath` allowed" (fail closed), rather than being treated as unset. Roots that do not exist match nothing.
- **New failing stage name `url-check`** in logs (documented next to `compile`, `upload`, `publish`).
- **Dependencies of `@types/react`.** The confined host also serves `csstype` (found by walking up `node_modules` from `@types/react`), because `@types/react` imports it. Only `.d.ts` files and `package.json` are served from those trees.
- **Not changed:** the esbuild confinement plugin, the 256 KB source limit, the tool schema (no new tool arguments).

### Verified manually / not covered by unit tests

- Live Sharing upload and relay publish (unchanged; see `canvases.md`, "Manual verification").
- That OpenClaw itself honors the new `uiHints` (docs-verified only).
- Windows behavior of the staging checks (uid/mode skip is unit-tested by injecting a platform without `getuid`).
