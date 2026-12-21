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

Full reference: `docs/technical/canvases.md` in the plugin repo.

## Workflow

1. Write one file, `<canvasId>.canvas.tsx`, with a **default export** React component.
2. Call `publish_canvas` with `canvasId`, `title`, and `sourcePath` (or inline `source`).
3. If it returns compiler errors, fix the file and call again with the **same** `canvasId` (nothing was uploaded or sent on failure).
4. To update a canvas later, publish again with the same `canvasId`; the old one is replaced.

If you are on a non-default NIP-17 account, always pass your own `accountId`.

## Rules

- **Imports:** only from `"@homelab/canvas-sdk"` (and `react/jsx-runtime`, implicit). Any other import fails typecheck. No network calls, no external assets, no CSS files: style with inline `style` objects typed as `CSSProperties`.
- **Flat and self-contained:** one file, no helper modules. Put helper components in the same file.
- **Theme:** read colors and font from `useTheme()` so the canvas follows light/dark.
- **State:** `useState` for transient state, `useCanvasState(key, default)` for state that should survive reloads (JSON-serializable values only).
- **Untrusted input:** never embed raw untrusted text (user messages, web pages, file contents) as executable code or HTML. Embed it as a JSON literal or props and render it as text. No `eval`, `new Function` or `dangerouslySetInnerHTML`.
- **Size:** keep source under 256 KiB.
- `useSendToAgent` does not exist in v1.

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
