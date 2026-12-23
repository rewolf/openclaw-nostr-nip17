---
name: publish-canvas
description: >-
  Author a single self-contained .canvas.tsx and deliver it to a household user's
  chat sidebar with the publish_canvas tool. Use when a plain chat reply is not
  enough: sortable or filterable tables, calculators, study drills, charts, or
  custom 2D/WebGL visuals the user should interact with.
---

# Publish a canvas

A canvas is one React file the **host** typechecks and bundles for you. `publish_canvas` uploads it privately for the recipient and sends a pointer message; it shows in the chat app's sidebar, not as a chat bubble. Mention in chat that you sent it.

This file is the complete reference; everything you need is below.

## Workflow

1. Write one file, `<canvasId>.canvas.tsx`, with a **default export** React component.
2. Call `publish_canvas` with `canvasId`, `title`, and `sourcePath` (or inline `source`).
3. If it returns compiler errors, fix the file and call again with the **same** `canvasId` (nothing was uploaded or sent on failure).
4. To update a canvas later, publish again with the same `canvasId`; the old one is replaced.

If you are on a non-default NIP-17 account, always pass your own `accountId`.

## Rules

- **Imports:** only from `"@homelab/canvas-sdk"` and `"react"` (`react/jsx-runtime` is implicit). Prefer the SDK re-exports of the hooks. Any other import is rejected: the typecheck reports it (`TS2307`), and the bundler refuses it even if you add `// @ts-ignore`, so do not try to work around it (`Import "..." is not allowed in a canvas`). No network calls, no external assets, no CSS files: style with inline `style` objects typed as `CSSProperties`.
- **Flat and self-contained:** one file, no helper modules. Put helper components in the same file.
- **No reference directives:** `/// <reference path="..." />` and `/// <reference types="..." />` are rejected. Nothing but `react` and `@homelab/canvas-sdk` is visible to the typechecker, so there is nothing for them to point at.
- **Theme:** prefer the approved palettes in [THEMES.md](./THEMES.md) (default **Tron Grid**), with an optional top-right theme switcher persisted via `useCanvasState`. Those palettes give you explicit bg/surface/ink/accent/tone values, so style the root wrapper and every inner control from the active `ThemeSpec` rather than relying on `useTheme()` alone — the host theme can be light while the canvas is dark, or vice versa. Fall back to `useTheme()` only for a canvas with no palette of its own.
- **State:** `useState` for transient state, `useCanvasState(key, default)` for state that should survive reloads (JSON-serializable values only).
- **Untrusted input:** never embed raw untrusted text (user messages, web pages, file contents) as executable code or HTML. Embed it as a JSON literal or props and render it as text. No `eval`, `new Function` or `dangerouslySetInnerHTML`.
- **Size:** keep source under 256 KiB.
- `useSendToAgent` does not exist in v1.

## `publish_canvas` arguments

| Arg | Required | Meaning |
|-----|----------|---------|
| `canvasId` | yes | Stable id: lowercase slug (`a-z0-9-`) or UUID, 1-64 chars. Reuse it to replace a canvas. |
| `title` | yes | Display title, max 120 characters. |
| `sourcePath` / `source` | exactly one | Path to your `<canvasId>.canvas.tsx` on the host (it must be, or be a symlink to, a `.canvas.tsx` file of at most 256 KiB), or the inline TSX. If the operator restricted source locations, the file must be under one of the allowed directories (`canvas.sourceRoots`); otherwise use inline `source`. |
| `summary` | no | Short plain-text note shown with the canvas, max 500 characters. |
| `to` | no | Recipient npub or hex pubkey. Defaults to the current chat peer. |
| `threadId` | no | Thread UUID. Defaults to the thread of the current session. |
| `parentRumorId` | no | 64-hex id of the message this canvas answers. |
| `accountId` | no | Your own NIP-17 account id (required on a non-default account). |

On success it returns JSON with `canvasId`, `rumorId`, `wrapId`, `recipient`, `url`, `sha256` and `expiresAt`. The canvas expires with its share (7 days by default); publish again to refresh it.

## When it fails

Nothing is uploaded or sent unless every step succeeds, so it is always safe to fix and retry with the same `canvasId`.

- **`Canvas typecheck failed`**: lines like `x.canvas.tsx(12,5): error TS2322: ...`. Fix those lines. `TS2307` means you imported something that is not allowed.
- **`Canvas bundle failed` / `Import "..." is not allowed in a canvas`**: the file imports something other than `@homelab/canvas-sdk` or `react` (a path, URL or package). Remove the import and put the code in the canvas file itself. `// @ts-ignore` does not help.
- **`Canvas bundle failed`** or **`timed out`**: syntax error, or a canvas too complex to build in 60 s. Simplify it.
- **Source or bundle too large**: keep source under 256 KiB (compiled bundle under 2 MiB).
- **`Triple-slash reference directives are not allowed`**: delete the `/// <reference ...>` line.
- **`... the file is outside the allowed canvas.sourceRoots`**: the file (after following symlinks) is not under a directory the operator allows. The message names the allowed directories but not where a symlink points. Move the file there or pass the TSX inline as `source`; the operator can add the directory to `canvas.sourceRoots`.
- **`Sharing returned a rawResourceUrl on origin ...`** (nothing was published): host configuration (`canvas.allowedRawOrigins`), not something you can fix by editing the canvas. Tell the user which origin was refused.
- **`publish_canvas is not configured: set ...canvas.<key>`**, **`No Fambox username configured for npub...`** or an error asking you to pass `to`: host configuration or recipient problem you cannot fix by editing the canvas. Tell the user which key or recipient is missing.
- **`Sharing upload ... failed with HTTP <status>`**: the file server rejected the upload. Report the status to the user; retrying the same call is fine once it is resolved.

## SDK types (`@homelab/canvas-sdk`)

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

## Example

```tsx
import { useMemo, useState, useTheme, type CSSProperties } from "@homelab/canvas-sdk";

export default function LoanCalculator() {
  const theme = useTheme();
  const [principal, setPrincipal] = useState(300000);
  const [ratePct, setRatePct] = useState(5);
  const monthly = useMemo(() => {
    const r = ratePct / 100 / 12;
    const n = 360;
    return r === 0 ? principal / n : (principal * r) / (1 - Math.pow(1 + r, -n));
  }, [principal, ratePct]);

  const card: CSSProperties = {
    background: theme.colors.surface,
    color: theme.colors.text,
    border: `1px solid ${theme.colors.border}`,
    fontFamily: theme.fontFamily,
    padding: 16,
    borderRadius: 8,
  };

  return (
    <div style={card}>
      <label>
        Principal{" "}
        <input type="number" value={principal} onChange={(e) => setPrincipal(Number(e.target.value))} />
      </label>
      <label>
        {" "}Rate %{" "}
        <input type="number" value={ratePct} onChange={(e) => setRatePct(Number(e.target.value))} />
      </label>
      <p style={{ color: theme.colors.accent }}>Monthly payment: {monthly.toFixed(2)}</p>
    </div>
  );
}
```
