/**
 * Type contract for `@homelab/canvas-sdk` (v1).
 *
 * The host viewer (nostr-chat) provides the runtime; this ambient declaration is what a
 * `.canvas.tsx` is typechecked against on the publishing host. It is staged next to the
 * canvas as `sdk.d.ts` and shown to agents in the publish-canvas skill / docs.
 *
 * Out of scope for v1: `useSendToAgent`, a UI widget library.
 */
export const CANVAS_SDK_MODULE = "@homelab/canvas-sdk";

export const CANVAS_SDK_DTS = `declare module "@homelab/canvas-sdk" {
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
`;
