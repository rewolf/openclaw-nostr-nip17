import {
  EXPRESSION_KIND,
  normalizeExpression,
  type ClosedExpression,
} from "./expression-vocabulary.js";

export { EXPRESSION_KIND } from "./expression-vocabulary.js";

export interface ExpressionRumorTemplate {
  kind: typeof EXPRESSION_KIND;
  content: ClosedExpression;
  tags: string[][];
  created_at: number;
}

/**
 * Build inner kind-1178 rumor fields for gift-wrap publish.
 * `recipientPubkey` must already be normalized 64-char lowercase hex.
 * `created_at` is wall-clock seconds so chat LWW can trust it (outer wraps stay NIP-59 randomized).
 */
export function buildExpressionRumorTemplate(params: {
  expression: unknown;
  recipientPubkey: string;
  createdAtSec?: number;
  includeExpressionTag?: boolean;
}): {
  template: ExpressionRumorTemplate;
  expression: ClosedExpression;
  coerced: boolean;
} {
  const { expression, coerced } = normalizeExpression(params.expression);
  const recipient = params.recipientPubkey.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(recipient)) {
    throw new Error("Expression recipient pubkey must be 64-char hex");
  }
  const created_at = params.createdAtSec ?? Math.floor(Date.now() / 1000);
  const includeExpressionTag = params.includeExpressionTag !== false;

  const tags: string[][] = [["p", recipient]];
  if (includeExpressionTag) {
    tags.push(["expression"]);
  }

  return {
    template: {
      kind: EXPRESSION_KIND,
      content: expression,
      tags,
      created_at,
    },
    expression,
    coerced,
  };
}
