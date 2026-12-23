import { describe, expect, it } from "vitest";
import {
  extractExpressionDirectives,
  isKnownExpression,
} from "./expression-directive.js";

describe("extractExpressionDirectives", () => {
  it("is a no-op when there is no directive", () => {
    expect(extractExpressionDirectives("hello world")).toEqual({
      text: "hello world",
    });
  });

  it("pulls a directive off the end of a reply", () => {
    const result = extractExpressionDirectives("Done — recorded it.\n\n[[expression:happy]]");
    expect(result.text).toBe("Done — recorded it.");
    expect(result.expression).toBe("happy");
  });

  it("handles a directive-only line between paragraphs", () => {
    const result = extractExpressionDirectives(
      "First part.\n\n[[expression:focused]]\n\nSecond part.",
    );
    expect(result.text).toBe("First part.\n\nSecond part.");
    expect(result.expression).toBe("focused");
  });

  it("supports inline placement and whitespace inside the brackets", () => {
    const result = extractExpressionDirectives("All good [[ expression : amused ]] here");
    expect(result.text).toBe("All good  here");
    expect(result.expression).toBe("amused");
  });

  it("last directive wins when several are present", () => {
    const result = extractExpressionDirectives(
      "[[expression:focused]] working…\n\n[[expression:happy]]",
    );
    expect(result.expression).toBe("happy");
    expect(result.text).toBe("working…");
  });

  it("returns an unknown mood without judging it (caller validates)", () => {
    const result = extractExpressionDirectives("hmm [[expression:excited]]");
    expect(result.expression).toBe("excited");
    expect(result.text).toBe("hmm");
  });

  it("leaves unrelated double-bracket markers alone", () => {
    const result = extractExpressionDirectives("[[reply_to_current]] hello");
    expect(result).toEqual({ text: "[[reply_to_current]] hello" });
  });
});

describe("isKnownExpression", () => {
  it("accepts the closed vocabulary", () => {
    expect(isKnownExpression("happy")).toBe(true);
    expect(isKnownExpression("sleepy")).toBe(true);
  });

  it("rejects free text and empty strings", () => {
    expect(isKnownExpression("excited")).toBe(false);
    expect(isKnownExpression("")).toBe(false);
  });
});
