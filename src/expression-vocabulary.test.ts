import { describe, expect, it } from "vitest";
import {
  CLOSED_EXPRESSIONS,
  DEFAULT_EXPRESSION,
  isClosedExpression,
  normalizeExpression,
} from "./expression-vocabulary.js";

describe("expression vocabulary", () => {
  it("lists the closed v1 set", () => {
    expect(CLOSED_EXPRESSIONS).toEqual([
      "neutral",
      "happy",
      "thinking",
      "focused",
      "curious",
      "amused",
      "concerned",
      "sleepy",
    ]);
  });

  it("accepts each closed string", () => {
    for (const value of CLOSED_EXPRESSIONS) {
      expect(isClosedExpression(value)).toBe(true);
      expect(normalizeExpression(value)).toEqual({ expression: value, coerced: false });
    }
  });

  it("lowercases known vocabulary without inventing free text", () => {
    expect(normalizeExpression("  Happy ")).toEqual({ expression: "happy", coerced: true });
  });

  it("coerces unknown and empty input to neutral", () => {
    expect(normalizeExpression("ecstatic")).toEqual({
      expression: DEFAULT_EXPRESSION,
      coerced: true,
    });
    expect(normalizeExpression("")).toEqual({ expression: DEFAULT_EXPRESSION, coerced: true });
    expect(normalizeExpression(null)).toEqual({ expression: DEFAULT_EXPRESSION, coerced: true });
    expect(normalizeExpression(42)).toEqual({ expression: DEFAULT_EXPRESSION, coerced: true });
  });
});
