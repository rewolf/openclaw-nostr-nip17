# TODO-3728: Publish the validated `rawResourceUrl`; check `sourceRoots` before path-revealing errors

## Summary

Follow-up to the pre-merge security review of TODO-3726 ([change note](./3726-harden-publish-canvas.md)). Two low-severity residuals were left open and are closed here:

1. `assertAllowedRawResourceUrl` validated a WHATWG-parsed URL, but the kind-1179 `url` tag (and the tool result) carried the original string. WHATWG strips tabs/newlines and converts backslashes, so a non-WHATWG consumer could parse the published string differently from what was validated.
2. In `readCanvasSource` the `.canvas.tsx` suffix check ran on the `realpath` and echoed it *before* `canvas.sourceRoots` was applied, and the `sourceRoots` error itself echoed the resolved path. For an out-of-root symlink that disclosed the target path (a weak symlink-target / existence oracle for the agent).

Out of scope (unchanged): the realpath-to-readFile TOCTOU inside an allowed root, and the staging dir path in typecheck diagnostics.

## Plan

| # | Item | Design |
|---|------|--------|
| 1 | Publish the validated URL | `assertAllowedRawResourceUrl` returns `url.href` (the normalized string it validated). In `publishCanvas` the `url-check` stage yields that value once; the rumor `url` and the result `details.url` both use it. |
| 2a | Order | In `readCanvasSource`: `realpath` → `assertInsideSourceRoots` → `.canvas.tsx` suffix check → `stat` / regular-file check → size → read. `realpath` still runs first because the comparison is on the resolved path. |
| 2b | No realpath echo | `assertInsideSourceRoots` no longer interpolates the resolved path. The error names the setting and the configured roots; `readCanvasSource` already prefixes `Could not read canvas sourcePath <supplied path>:`. |

## Tests (red first)

- `raw-url-origin.test.ts`: the function returns the normalized href (tab/newline stripped, backslashes to slashes, default port and host case normalized).
- `publish-canvas.test.ts` (`rawResourceUrl origin check`): a URL with embedded tab/newline, and one with backslashes, is published as `new URL(raw).href` (asserted on the rumor `url` tag) and reported identically in `details.url`.
- `publish-canvas.test.ts` (`sourceRoots`): an in-root symlink to an out-of-root non-`.canvas.tsx` file yields only the `sourceRoots` error, without the target path, and never reads the file; an out-of-root `.canvas.tsx` symlink target is not echoed either; an in-root symlink to a non-`.canvas.tsx` file still reports the suffix error.
- `source-roots.test.ts`: the error no longer contains the resolved path.

Nothing in this change is hard to automate-test.

## Behavior change

- `url` in the rumor and tool result may differ textually from what Sharing returned, only when that string was not already in WHATWG normal form. Well-formed Sharing responses are unchanged.
- The `sourceRoots` error text changed from `"<resolved path>" is outside the allowed canvas.sourceRoots (...)` to `the file is outside the allowed canvas.sourceRoots (...)`; the operator-facing remedy sentence is the same. The wrapper still names the path the agent supplied.
- An out-of-root symlink to a non-`.canvas.tsx` file now reports the `sourceRoots` error instead of the suffix error.

## Documentation

`docs/technical/canvases.md` (url normalization, error order and text), `skills/publish-canvas/SKILL.md` (error list), README config row for `canvas.sourceRoots` if wording needs it, and this note. No changelog file exists in the repo; the "Upgrading" section of `canvases.md` records behavior changes.

## Acceptance mapping and what shipped

| Criterion | Status |
|-----------|--------|
| 1. Publish the normalized `new URL(raw).href`; same string in the result `url`; test on the rumor `url` tag with tab/newline and backslash input | Done. `assertAllowedRawResourceUrl` returns `url.href`; `publishCanvas` takes it from the `url-check` stage. Tests: `raw-url-origin.test.ts` (normalization cases) and `publish-canvas.test.ts` (rumor `url` tag and `details.url` for tab/newline and backslash inputs) |
| 2. `assertInsideSourceRoots` before the suffix error; no resolved realpath in the `sourceRoots` error; symlink-to-out-of-root-non-`.canvas.tsx` test; existing tests pass | Done. `readCanvasSource` order is `realpath` → `sourceRoots` → suffix → `stat`. The error reads `the file is outside the allowed canvas.sourceRoots (<roots>)...` and is prefixed by the supplied path. Tests: `publish-canvas.test.ts` (out-of-root non-`.canvas.tsx` target, out-of-root `.canvas.tsx` target, in-root non-`.canvas.tsx` target still gets the suffix error) and `source-roots.test.ts` |
| 3. `npm test` | Done: 41 files, 392 tests (was 387) |
| 4. Docs | Done: `canvases.md` (URL normalization, rumor table, `sourceRoots` row, `sourcePath` arg, security notes, upgrade notes), `skills/publish-canvas/SKILL.md` (error wording), README `canvas.sourceRoots` row, this note. The repo has no changelog file; the "Upgrading" section of `canvases.md` records the behavior change. No config key or tool argument changed, so schema and manifest need no update |

### Commits on `feature/todo-3728`

1. `docs`: this plan.
2. `fix`: URL normalization and `sourceRoots` ordering, with tests (written first and seen failing before the code change).
3. `docs`: `canvases.md`, skill, README and this reconciliation.

### Deviations and decisions

- **No separate `supplied path` parameter on `assertInsideSourceRoots`.** `readCanvasSource` already wraps every failure as `Could not read canvas sourcePath <supplied path>: <reason>`, so the assertion's own message only needs the setting and the configured roots. The signature is unchanged.
- **`realpath` errors are untouched.** A nonexistent supplied path still reports `ENOENT` before the roots are known to apply, because the root comparison needs the resolved path. It names only the supplied path. Documented in `canvases.md` as accepted.
- **Tests were not asked to run `tsc`.** The `openclaw` peer SDK is not installed in this checkout, so `tsc --noEmit` reports pre-existing unresolved-module errors; none are in the touched files.
