/**
 * Stable canvas identifier used as the `d` tag and the staged file name.
 * Lowercase slug (letters, digits, hyphens; 1-64 chars, no leading/trailing hyphen).
 * Hyphenated UUIDs satisfy this too. Re-publishing the same id updates the same
 * canvas entry in clients (last-write-wins).
 */
const CANVAS_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function isValidCanvasId(value: unknown): value is string {
  return typeof value === "string" && CANVAS_ID_RE.test(value);
}

/** Trim + lowercase, then validate. Throws a message the agent can act on. */
export function normalizeCanvasId(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("canvasId is required (lowercase slug or UUID, e.g. \"mortgage-calculator\")");
  }
  const normalized = value.trim().toLowerCase();
  if (!isValidCanvasId(normalized)) {
    throw new Error(
      `canvasId "${value}" is invalid: use 1-64 lowercase letters, digits or hyphens (no leading/trailing hyphen)`,
    );
  }
  return normalized;
}
