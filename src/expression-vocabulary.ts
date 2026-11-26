/** Closed vocabulary for v1 agent expression (kind 1178) rumors. */
export const CLOSED_EXPRESSIONS = [
  "neutral",
  "happy",
  "thinking",
  "focused",
  "curious",
  "amused",
  "concerned",
  "sleepy",
] as const;

export type ClosedExpression = (typeof CLOSED_EXPRESSIONS)[number];

const CLOSED_SET = new Set<string>(CLOSED_EXPRESSIONS);

export const DEFAULT_EXPRESSION: ClosedExpression = "neutral";

/** Household agent expression / current-mood inner kind. */
export const EXPRESSION_KIND = 1178;

export function isClosedExpression(value: string): value is ClosedExpression {
  return CLOSED_SET.has(value);
}

/**
 * Normalize a tool/input string to the closed vocabulary.
 * Unknown, empty, or non-string values coerce to `neutral` (never invent free text).
 */
export function normalizeExpression(raw: unknown): {
  expression: ClosedExpression;
  coerced: boolean;
} {
  if (typeof raw !== "string") {
    return { expression: DEFAULT_EXPRESSION, coerced: true };
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return { expression: DEFAULT_EXPRESSION, coerced: true };
  }
  if (isClosedExpression(trimmed)) {
    return { expression: trimmed, coerced: trimmed !== raw.trim() };
  }
  return { expression: DEFAULT_EXPRESSION, coerced: true };
}
