import { CLOSED_EXPRESSIONS } from "./expression-vocabulary.js";

/**
 * Inline expression directive carried by an assistant reply, e.g.
 * `[[expression:happy]]`. The plugin strips the marker before sending the DM
 * and publishes a kind-1178 rumor as a side effect.
 */
export const EXPRESSION_DIRECTIVE_RE = /\[\[\s*expression\s*:\s*([^\]\s]+)\s*\]\]/gi;

export type ExtractedExpression = {
  /** Trimmed directive-free text, safe to send as the DM body. */
  text: string;
  /** Last directive value found in the text (normalized later at the tool boundary). */
  expression?: string;
};

/**
 * Pull `[[expression:<mood>]]` directives out of a reply and return the text
 * with every directive removed. Multiple directives collapse to the last one
 * (the final stance wins); surrounding whitespace/newlines are tidied so a
 * directive-only line disappears instead of leaving a blank line.
 */
export function extractExpressionDirectives(input: string): ExtractedExpression {
  if (!input.includes("[[")) {
    return { text: input };
  }

  let expression: string | undefined;
  const stripped = input.replace(EXPRESSION_DIRECTIVE_RE, (_match, raw: string) => {
    expression = raw.trim().toLowerCase();
    return "";
  });

  if (expression === undefined) {
    return { text: input };
  }

  return { text: tidyAfterStrip(stripped), expression };
}

/** Collapse the whitespace the removed directive leaves behind. */
function tidyAfterStrip(text: string): string {
  return text
    // lines that held only the directive disappear entirely
    .replace(/^[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** True when `value` is one of the closed-vocabulary moods. */
export function isKnownExpression(value: string): boolean {
  return (CLOSED_EXPRESSIONS as readonly string[]).includes(value);
}
