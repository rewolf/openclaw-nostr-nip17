# Canvases (kind 1179, `publish_canvas`)

Send-only delivery of interactive React views ("canvases": sortable tables, calculators, study drills, custom 2D/WebGL visuals) from an OpenClaw agent to a household user's chat sidebar.

The agent writes **one** self-contained `.canvas.tsx`. The plugin host compiles it, uploads the bundle as a **private Fambox Sharing share** targeted at one user, and publishes a small **gift-wrapped kind-1179 pointer** over the normal NIP-17 mailbox. The relay never carries the JS, and nothing is published as cleartext `kind: 30078` (that would leak metadata and thread correlation).

Everything lives in `src/canvas/` with narrow seams into the rest of the plugin (`Nip17Bus.sendCanvas`, the `canvas` config block, tool registration), so it can be extracted into its own package later.

Viewer side (PWA, Dexie cache, sandboxed iframe runner) is a separate story on `nostr-chat`. Inbound kind-1179 handling in this plugin is out of scope.

Agent-facing guide: [skills/publish-canvas/SKILL.md](../../skills/publish-canvas/SKILL.md) (install it as described [below](#install-the-skill)).

## Install the skill

The `publish-canvas` skill teaches the agent the SDK, the `publish_canvas` arguments and the authoring rules. It is self-contained (the agent does not need this repo). `skills/**` ships in the npm package (`package.json` `files`) as well as in a repo checkout.

1. Copy the skill into the agent workspace:

```bash
mkdir -p ~/.openclaw/workspace/skills/publish-canvas
cp /path/to/nostr-nip17/skills/publish-canvas/*.md \
  ~/.openclaw/workspace/skills/publish-canvas/
```

Copy the whole directory: `THEMES.md` (the approved palettes and `ThemeSpec`/`TonePalette` definitions) lives next to `SKILL.md`, and the skill links to it.

`/path/to/nostr-nip17` is the repo checkout, or the installed package directory (the one containing `openclaw.plugin.json`).

2. Configure the [`canvas` block](#configuration).
3. Allowlist the optional `publish_canvas` tool (see [`publish_canvas` tool](#publish_canvas-tool)); without it the agent cannot call the tool even when the skill is installed.

## Pipeline

```text
.canvas.tsx ──tsc --noEmit──▶ esbuild (CJS) ──sha256──▶ Fambox Sharing (private, recipient, 7d)
                                                              │ rawResourceUrl
                                                              ▼
                       gift-wrap(kind 1059) ◀── inner kind 1179 pointer rumor ◀─┘
```

| Stage | Module | Fails with |
|-------|--------|-----------|
| Resolve recipient pubkey + Fambox username | `canvas-recipient.ts` | no peer / no mapped username (fail closed) |
| Validate metadata (id, title, summary, thread, parent) | `canvas-id.ts`, `canvas-rumor.ts` | immediate error, nothing compiled |
| Typecheck, bundle, hash | `compiler.ts`, `sdk-types.ts` | `CanvasCompileError` with compiler diagnostics |
| Private targeted upload | `sharing-upload.ts` | `SharingUploadError` (HTTP status + body, never the bearer) |
| Check the returned `rawResourceUrl` origin | `raw-url-origin.ts` | `RawResourceUrlError` naming the origin and `canvas.allowedRawOrigins`; nothing is published (see [below](#rawresourceurl-origin-check)) |
| Build and publish the rumor | `canvas-rumor.ts`, `Nip17Bus.sendCanvas` | publish error (shared relay retry path) |
| Orchestration, logging | `publish-canvas.ts` | — |
| Agent tool | `publish-canvas-tool.ts` | — |

A compile error aborts before any upload; an upload error or a rejected `rawResourceUrl` origin aborts before any publish. Re-publishing the same `canvasId` replaces the previous canvas in clients (last-write-wins on `created_at`).

## Compiler

Each publish stages its own `<stagingDir>/<canvasId>-XXXXXX/` directory (unique per call, so concurrent publishes of one `canvasId` never share files) containing `<canvasId>.canvas.tsx`, `sdk.d.ts` and a generated `tsconfig.json` (strict, DOM, `jsx: react-jsx`, `noEmit`, `types: []`). It then:

1. Typechecks with the TypeScript compiler API against that tsconfig (equivalent to `tsc --noEmit`). Only `@homelab/canvas-sdk` and `react` (types) resolve, so an import of anything else normally fails here with a clear diagnostic. Diagnostics are returned to the agent as `<file>(line,col): error TSxxxx: message`. The typecheck is **not** the import gate: `// @ts-ignore` or `// @ts-expect-error` silences it (the bundle step below is the gate). It is, however, **confined so it cannot be used to read host files** (see [Typecheck confinement](#typecheck-confinement)).
2. Bundles with esbuild: `--bundle --format=cjs --jsx=automatic --platform=browser --target=es2022 --external:react --external:react/jsx-runtime --external:@homelab/canvas-sdk`. **Import confinement is enforced here**, by an esbuild `onResolve` plugin (`canvasConfinementPlugin`): the only things that resolve are the staged entry file and the three externals. Every other specifier (absolute path, `../` path, `file:` URL, bare package name, or a dynamic `import()`/`require()` of any of those) fails the `bundle` phase with `Import "<specifier>" is not allowed in a canvas`, before esbuild reads any file. The bundler therefore cannot inline host files (for example a `.json` or `.ts` outside the staging directory) into the uploaded bundle, with or without a passing typecheck. The error names the specifier only and never includes content from the rejected target.
3. Computes SHA-256 hex over the exact compiled `<canvasId>.canvas.js` bytes (the same bytes that are uploaded).

### Staging root

The default staging root is per user: `<os tmpdir>/openclaw-nostr-nip17-canvas-<uid>` (on Windows, which has no uid, `<os tmpdir>/openclaw-nostr-nip17-canvas`). It is created owner-only (mode `0700`) when missing, and each per-compile directory is `0700` too.

Creating a directory with a mode does not tighten one that already exists, so another local user could pre-create a predictable root and swap staged source between `mkdtemp` and the bundler's read (injecting canvas content). Therefore, for the default **and** a configured `canvas.stagingDir`, an existing root is `lstat`ed and rejected unless it is:

- a real directory (not a symlink),
- owned by the current uid, and
- free of group/other permission bits (`chmod 700`).

The error names the path and the fix. The owner and mode checks are skipped when `process.getuid` is unavailable (Windows); the symlink and directory checks always run. See [Upgrading](#upgrading-from-the-todo-3720-behavior).

### Typecheck confinement

The default TypeScript compiler host reads any file the process can, so type errors would be an oracle for host file contents: a canvas importing an absolute `.ts`/`.d.ts`, or `/// <reference path>`-ing one, would see that file's types in the diagnostics even though the bundler refuses the import. The typecheck therefore runs on a custom `CompilerHost` (`typecheck-host.ts`) whose `fileExists`, `readFile`, `directoryExists`, `getSourceFile` and `realpath` serve only:

- the staged entry, `sdk.d.ts` and the generated `tsconfig.json`,
- the `@types/react` declarations (and the `csstype` package they import), and
- TypeScript's own `lib.*.d.ts`.

Everything else is "not found", so module resolution (which runs on those primitives) cannot reach it, and an import of a host file surfaces as a plain `TS2307`. In addition:

- `/// <reference path="..." />` and `/// <reference types="..." />` in the source are rejected up front with a `Canvas typecheck failed` error naming the line (`/// <reference lib="..." />` is fine). Directives are detected with TypeScript's own pre-processor, so the same text inside a string or an ordinary comment is not flagged.
- Diagnostic text contains no host paths outside the staging dir: files in the staging dir print relative to it, the React/`csstype`/TypeScript library directories are replaced by `<react-types>`, `<csstype>` and `<typescript-lib>`, and an absolute, `file:` or parent-relative module specifier in a `Cannot find module '…'` message is shown as `'<path redacted>'`.

Limits: 256 KiB source, 2 MiB bundle, and 60 s for each of the typecheck and bundle steps (a step that exceeds it fails with a `CanvasCompileError` saying it timed out). The staging directory is removed when the publish ends (success or failure); a failed compile removes it immediately. The Sharing upload has its own 30 s timeout.

`typescript`, `esbuild` and `@types/react` are runtime `dependencies` (the host compiles at publish time), imported lazily so plugin start-up is not slowed.

## SDK contract (`@homelab/canvas-sdk`, v1)

Source of truth: `src/canvas/sdk-types.ts` (`CANVAS_SDK_DTS`). A test keeps this block identical to the code.

```ts
declare module "@homelab/canvas-sdk" {
  export { useState, useEffect, useMemo, useRef } from "react";
  export type { CSSProperties } from "react";

  /** Colors and typography of the host viewer; re-read on every theme change. */
  export interface CanvasTheme {
    mode: "light" | "dark";
    colors: {
      background: string;
      surface: string;
      text: string;
      mutedText: string;
      accent: string;
      border: string;
    };
    fontFamily: string;
  }

  /** Current host theme. Style with these values so the canvas follows light/dark. */
  export function useTheme(): CanvasTheme;

  /**
   * State that the host persists per canvas and key (like useState, but it survives
   * reloads). Values must be JSON-serializable.
   */
  export function useCanvasState<T>(
    key: string,
    defaultValue: T,
  ): [T, (value: T | ((previous: T) => T)) => void];
}
```

The viewer supplies the runtime for these exports, plus `react` and `react/jsx-runtime`. The `CanvasTheme` shape is the v1 contract the viewer story must implement. `useSendToAgent` is deferred to v1.1; a widget library may be added later.

## Sharing upload

`POST {sharingBaseUrl}/api/share/upload` (multipart) with `Authorization: Bearer <sharingToken>`:

| Field | Value |
|-------|-------|
| `files` | the compiled `<canvasId>.canvas.js` (`text/javascript`) |
| `visibility` | `private` |
| `expirationValue` | `ttlMinutes` as a string, default `10080` (7 days, allowed for targeted private shares since TODO-3718) |
| `recipient` | Fambox username resolved from `recipientUsers` |
| `userId`, `fileName`, `shareName` | uploader id (compat only; Sharing takes ownership from the bearer), file name, canvas title |

The response's `rawResourceUrl` (TODO-3719; filename-suffixed `/raw`) becomes the rumor `url`, after the [origin check](#rawresourceurl-origin-check), and in its normalized form (see below). If Sharing returns no `rawResourceUrl`, publishing fails (check `SHARE_PUBLIC_BASE_URL` on the Sharing service). The recipient's viewer fetches the bytes with the recipient's own session; the share is not readable by anyone else.

### `rawResourceUrl` origin check

The pointer is what the recipient's viewer fetches, so before the kind-1179 rumor is built the returned URL is validated:

- its **origin** (scheme, host, port) must equal the origin of `sharingBaseUrl`, **or** be listed in `canvas.allowedRawOrigins` (origins such as `https://sharing.fambox`; the list *extends* the same-origin default and never replaces it);
- both `http:` and `https:` are accepted (LAN-only households); any other scheme is rejected;
- a URL with credentials (`user:pw@host`) is rejected.

**The validated string is the published string (TODO-3728).** The check parses the URL with WHATWG `URL` and the plugin publishes that parse's normalized `href`, not the string Sharing returned, in the rumor `url` tag and in the tool result's `url`. WHATWG strips tab/newline characters, converts backslashes to slashes and lowercases the host, so a consumer that does not follow WHATWG parsing cannot read a different URL than the one that was checked. A well-formed `rawResourceUrl` is unchanged.

A violation aborts **before** the rumor is published, with an error naming the offending origin and the `canvas.allowedRawOrigins` setting to change (the full URL is not echoed because its path carries the share token). The private share that was already uploaded is **not deleted**: it is recipient-targeted and expires with its TTL (default 7 days). A warning is logged and the failing stage is `url-check`.

Sharing may legitimately return a different public base than the one the plugin uploads to (for example when the Sharing service sets `SHARE_PUBLIC_BASE_URL`). Add that origin to `allowedRawOrigins`.

## Rumor contract

Outer event: kind **1059** gift wrap to the recipient (plus a self-copy, like every other rumor this plugin sends). Inner kind **1179**:

| Field | Value |
|-------|-------|
| `content` | optional short plain-text summary (max 500 chars), else `""` |
| `created_at` | wall-clock seconds at publish (client last-write-wins) |
| `["p", pubkey]` | recipient |
| `["d", canvasId]` | stable id, lowercase slug or UUID (1-64 chars) |
| `["title", title]` | display title (max 120 chars) |
| `["url", rawResourceUrl]` | normalized (WHATWG `href`) http(s) URL of the private bundle |
| `["x", sha256]` | SHA-256 hex of the exact bundle bytes |
| `["format", "tsx-cjs-v1"]` | bundle format |
| `["expiration", unixSec]` | the tool sets it to the share expiry (upload time + `ttlMinutes`) |
| `["thread", uuid]` | optional; taken from the session key (`:thread:<uuid>`) or the `threadId` argument |
| `["e", rumorId]` | optional parent rumor (`parentRumorId`) |

## Configuration

Optional `canvas` block on the channel config and/or per account (account values override base; `recipientUsers` is replaced as a whole):

```json5
{
  channels: {
    "nostr-nip17": {
      canvas: {
        sharingBaseUrl: "https://sharing.fambox",
        sharingToken: "fat_...",            // this agent's own Fambox bearer
        recipientUsers: {                    // Nostr pubkey (hex or npub) → Fambox username
          "npub1...": "rewolf",
        },
        // ttlMinutes: 10080,                // 1-10080, default 7 days
        // stagingDir: "/var/tmp/canvas",    // default <os tmpdir>/openclaw-nostr-nip17-canvas-<uid>; must be a 0700 dir you own
        // allowedRawOrigins: ["https://sharing.fambox"], // extra origins rawResourceUrl may use (sharingBaseUrl's origin is always allowed)
        // sourceRoots: ["/home/agent/canvases"],        // restrict publish_canvas sourcePath to these absolute dirs (unset = unrestricted)
        // sharingUserId: "dusty",           // compat only, default "agent"
      },
    },
  },
}
```

`sharingBaseUrl`, `sharingToken` and a non-empty `recipientUsers` are required; each missing key is named in the error. Map each pubkey once: the same pubkey written as both npub and hex with different usernames is rejected (the same username twice is fine). The token is the agent's own identity (grant it only what uploading shares needs) and is never logged or included in tool results.

| Key | Meaning |
|-----|---------|
| `allowedRawOrigins` | Optional `string[]` of origins (`http(s)://host[:port]`, no path, no credentials) that the `rawResourceUrl` returned by Sharing may use **in addition to** the `sharingBaseUrl` origin. Entries are normalized (`https://Sharing.Fambox/` becomes `https://sharing.fambox`); an invalid entry fails with the exact key. Per-account values replace the base list as a whole. |
| `sourceRoots` | Optional `string[]` of **absolute** directories. When set, a `publish_canvas` `sourcePath` must lie inside one of them, compared after `realpath` on both sides so a symlink cannot escape. Unset: no restriction (unchanged). The check runs right after `realpath` and before any other error that would name the resolved path, and its error names only the configured roots (and the path you supplied), never the resolved target of an out-of-root symlink. `[]` allows no `sourcePath` at all (inline `source` only). Roots that do not exist match nothing. Inline `source` is never affected. |
| `stagingDir` | See [Staging root](#staging-root): must be a real directory you own with mode `0700` if it already exists. |

### Sensitive keys

`privateKey` and `canvas.sharingToken` (top level and per account) are marked secret so OpenClaw redacts them in config UIs and logs: `uiHints[...].sensitive: true` under `channelConfigs.nostr-nip17.uiHints` in `openclaw.plugin.json` (the OpenClaw manifest field documented as "Labels, placeholders, and sensitivity hints for config fields"; keys use dotted paths, `accounts.*` for per-account values), mirrored by a schema-level annotation in `src/config-schema.ts` (`isSensitiveField`). A test keeps the two in sync. There is no secret-reference (env var) form for the token; it is a literal config value.

### Recipient resolution

1. Pubkey: explicit `to` → the session's `nostr-nip17:direct:<pubkey>` peer → sole `allowFrom` pubkey → the sole `recipientUsers` entry (same order as `set_expression`, see [agent expression](./agent-expression.md)).
2. Username: looked up in `recipientUsers` by normalized pubkey. An unmapped pubkey is an error, never a guess, because the username decides who can open the share.

## `publish_canvas` tool

Optional tool, declared in `openclaw.plugin.json` (`contracts.tools`, `toolMetadata.publish_canvas.optional`). Allowlist it like `set_expression` (see [agent expression](./agent-expression.md#enabling-the-tool)), e.g. `tools.alsoAllow: ["publish_canvas"]`.

| Arg | Required | Meaning |
|-----|----------|---------|
| `canvasId` | yes | stable id (`d` tag) |
| `title` | yes | display title |
| `sourcePath` / `source` | exactly one | path to a `.canvas.tsx` on the host, or inline TSX. The path is resolved with `realpath` and must resolve to a regular file ending in `.canvas.tsx` (a symlink to any other file is rejected; with `sourceRoots` set, a path that resolves outside the roots always gets the `sourceRoots` error, whatever the target is) of at most 256 KiB (checked with `stat` before the file is read). Unless `canvas.sourceRoots` is set it may point anywhere the plugin process can read, so either set `sourceRoots` or only grant `publish_canvas` to agents you already trust with that filesystem access |
| `summary` | no | rumor `content` |
| `to` | no | recipient npub/hex |
| `threadId` | no | thread UUID override |
| `parentRumorId` | no | 64-hex rumor id for the `e` tag |
| `accountId` | no | NIP-17 account (as with `set_expression`, pass your own non-default account) |

Result JSON: `canvasId`, `title`, `rumorId`, `wrapId`, `to`, `recipient`, `url` (the normalized URL that was published), `sha256`, `threadId?`, `expiresAt`, `accountId`.

### Logging

- Success: info with `rumorId`, `wrapId`, `d=<canvasId>`, `account`, recipient username and `sha256`.
- Failure: error naming the stage (`compile`, `upload`, `url-check`, `publish`), `d=<canvasId>` and the message.

## Security notes

- Hardened in TODO-3726 (follow-up to the TODO-3720 security review): per-user, verified staging root; size check before reading a `sourcePath`; origin check on `rawResourceUrl`; optional `sourceRoots`; secret config keys flagged sensitive; and a typecheck that cannot be used to read host files. Each is described above and in the [change note](./changes/3726-harden-publish-canvas.md). No hardening item was declined.
- Follow-up in TODO-3728 ([change note](./changes/3728-publish-validated-url-and-sourceroots-order.md)): the published `url` is the normalized href that passed the origin check, and `sourceRoots` is applied before any error that echoes a resolved path, so an out-of-root symlink cannot be used to learn its target. Still accepted: the small `realpath`-to-`readFile` race inside an allowed root (needs write access to that root), and a nonexistent supplied path reporting `ENOENT` regardless of roots (`realpath` must run first).
- Canvases run in the viewer's sandbox, but treat the source as code you are shipping to a person: never embed raw untrusted input (user messages, fetched pages, file contents) as executable code or into `dangerouslySetInnerHTML`/`eval`/`new Function`. Pass data as JSON literals or props and render it as text.
- Bundles stay on the household LAN Sharing service as private, recipient-targeted shares that expire (default 7 days); only the pointer (URL, hash, title) goes over the relay, inside a gift wrap.
- The `x` hash lets the viewer verify the bytes it fetched match what was published.

## Upgrading from the TODO-3720 behavior

Intended behavior changes (TODO-3726):

1. **`rawResourceUrl` origin.** Installs whose Sharing service returns a public base different from `sharingBaseUrl` (for example via `SHARE_PUBLIC_BASE_URL`) now fail at `url-check` until that origin is added to `canvas.allowedRawOrigins`. The error names the origin to add.
2. **Staging root.** The default directory name gained a `-<uid>` suffix (the old shared directory is simply unused and can be deleted). A pre-existing `canvas.stagingDir` that is a symlink, owned by someone else, or group/other-accessible is now rejected; fix it with `chmod 700 <dir>` or point `stagingDir` elsewhere.
3. **Reference directives.** A canvas containing `/// <reference path>` or `/// <reference types>` is rejected; remove the directive.

`sourceRoots` is opt-in and changes nothing until set.

Intended behavior changes (TODO-3728):

1. **Normalized `url`.** The rumor `url` tag and the result `url` are the WHATWG-normalized form of the `rawResourceUrl` Sharing returned. Only a string that was not already normalized (embedded tab/newline, backslashes, uppercase host, default port) differs.
2. **`sourceRoots` error text and order.** With `sourceRoots` set, a `sourcePath` that resolves outside the roots now always fails with `Could not read canvas sourcePath <supplied path>: the file is outside the allowed canvas.sourceRoots (...)`. The error no longer contains the resolved path, and it takes precedence over the "resolves to ..., which is not a .canvas.tsx file" error for out-of-root targets.

## Out of scope

- `useSendToAgent(prompt)` (v1.1), a UI widget library in the SDK
- Inbound kind-1179 receive handling in the plugin
- PWA viewer, Dexie cache and iframe runner (`nostr-chat`)
- Public or untargeted Sharing uploads

## Manual verification

Live Sharing upload and relay publish are not covered by unit tests (they use an injected `fetch`, an injected bus and the NIP-59 unwrap harness). To check end to end: configure `canvas`, allowlist the tool, call `publish_canvas` with a small canvas, confirm the share appears for the recipient in Fambox Sharing with a 7-day expiry, and that the viewer receives the kind-1179 pointer.
