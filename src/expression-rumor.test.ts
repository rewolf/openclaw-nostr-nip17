import { describe, expect, it } from "vitest";
import { generateSecretKey, getPublicKey } from "nostr-tools";
import { createRumor, createSeal, createWrap, unwrapEvent } from "nostr-tools/nip59";
import { buildExpressionRumorTemplate, EXPRESSION_KIND } from "./expression-rumor.js";

const HEX_PEER = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";

describe("buildExpressionRumorTemplate", () => {
  it("builds kind 1178 with string content, p tag, and expression tag", () => {
    const { template, expression, coerced } = buildExpressionRumorTemplate({
      expression: "curious",
      recipientPubkey: HEX_PEER,
      createdAtSec: 1_700_000_000,
    });

    expect(coerced).toBe(false);
    expect(expression).toBe("curious");
    expect(template).toEqual({
      kind: EXPRESSION_KIND,
      content: "curious",
      tags: [["p", HEX_PEER], ["expression"]],
      created_at: 1_700_000_000,
    });
  });

  it("coerces unknown vocabulary to neutral content", () => {
    const { template, coerced } = buildExpressionRumorTemplate({
      expression: "rage",
      recipientPubkey: HEX_PEER,
      includeExpressionTag: false,
    });
    expect(coerced).toBe(true);
    expect(template.content).toBe("neutral");
    expect(template.tags).toEqual([["p", HEX_PEER]]);
  });

  it("rejects non-hex recipient", () => {
    expect(() =>
      buildExpressionRumorTemplate({ expression: "happy", recipientPubkey: "npub1notyet" }),
    ).toThrow(/64-char hex/);
  });
});

describe("expression gift-wrap harness", () => {
  it("unwraps a published-style wrap to kind 1178 and the expected content", () => {
    const authorSk = generateSecretKey();
    const recipientSk = generateSecretKey();
    const recipientPk = getPublicKey(recipientSk);

    const { template } = buildExpressionRumorTemplate({
      expression: "focused",
      recipientPubkey: recipientPk,
      createdAtSec: Math.floor(Date.now() / 1000),
    });

    const rumor = createRumor(template, authorSk);
    const seal = createSeal(rumor, authorSk, recipientPk);
    const wrap = createWrap(seal, recipientPk);

    expect(wrap.kind).toBe(1059);

    const unwrapped = unwrapEvent(wrap, recipientSk) as {
      kind: number;
      content: string;
      tags: string[][];
      id: string;
    };

    expect(unwrapped.kind).toBe(EXPRESSION_KIND);
    expect(unwrapped.content).toBe("focused");
    expect(unwrapped.tags).toContainEqual(["p", recipientPk]);
    expect(unwrapped.tags).toContainEqual(["expression"]);
    expect(unwrapped.id).toBe(rumor.id);
  });
});
