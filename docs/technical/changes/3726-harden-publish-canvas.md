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

Filled in on completion (see "What shipped").

## What shipped

Filled in on completion.
