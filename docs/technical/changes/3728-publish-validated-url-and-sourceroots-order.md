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
