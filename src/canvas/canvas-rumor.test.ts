import { describe, expect, it } from "vitest";
import { generateSecretKey, getPublicKey } from "nostr-tools";
import { createRumor, createSeal, createWrap, unwrapEvent } from "nostr-tools/nip59";
import { pubkeyToNpub } from "../nip17-bus.js";
import { buildCanvasRumorTemplate, CANVAS_FORMAT, CANVAS_KIND } from "./canvas-rumor.js";

const PEER = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";
const SHA = "a".repeat(64);
const URL_RAW = "https://sharing.fambox/api/share/tok/mortgage.canvas.js?raw";
const THREAD = "0f8fad5b-d9cb-469f-a165-70867728950e";
const PARENT = "b".repeat(64);

const base = {
  recipientPubkey: PEER,
  canvasId: "mortgage-calculator",
  title: "Mortgage calculator",
  url: URL_RAW,
  sha256: SHA,
  createdAtSec: 1_700_000_000,
};

describe("buildCanvasRumorTemplate", () => {
  it("builds kind 1179 with only the required tags and empty content", () => {
    expect(buildCanvasRumorTemplate(base)).toEqual({
      kind: CANVAS_KIND,
      content: "",
      tags: [
        ["p", PEER],
        ["d", "mortgage-calculator"],
        ["title", "Mortgage calculator"],
        ["url", URL_RAW],
        ["x", SHA],
        ["format", CANVAS_FORMAT],
      ],
      created_at: 1_700_000_000,
    });
    expect(CANVAS_KIND).toBe(1179);
    expect(CANVAS_FORMAT).toBe("tsx-cjs-v1");
  });

  it("adds summary content and the optional expiration, thread and e tags", () => {
    const template = buildCanvasRumorTemplate({
      ...base,
      summary: "  Adjust the rate to see payments  ",
      expirationSec: 1_700_600_000,
      threadId: THREAD.toUpperCase(),
      parentRumorId: PARENT,
    });
    expect(template.content).toBe("Adjust the rate to see payments");
    expect(template.tags).toContainEqual(["expiration", "1700600000"]);
    expect(template.tags).toContainEqual(["thread", THREAD]);
    expect(template.tags).toContainEqual(["e", PARENT]);
  });

  it("uses wall-clock seconds for created_at when not provided", () => {
    const before = Math.floor(Date.now() / 1000);
    const { createdAtSec: _omit, ...rest } = base;
    const { created_at } = buildCanvasRumorTemplate(rest);
    expect(created_at).toBeGreaterThanOrEqual(before);
    expect(created_at).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
  });

  it("normalizes npub and uppercase hex recipients to lowercase hex", () => {
    const fromNpub = buildCanvasRumorTemplate({ ...base, recipientPubkey: pubkeyToNpub(PEER) });
    const fromUpper = buildCanvasRumorTemplate({ ...base, recipientPubkey: PEER.toUpperCase() });
    expect(fromNpub.tags[0]).toEqual(["p", PEER]);
    expect(fromUpper.tags[0]).toEqual(["p", PEER]);
  });

  it("normalizes the canvas id and rejects invalid ones", () => {
    expect(buildCanvasRumorTemplate({ ...base, canvasId: " Study-Drill " }).tags[1]).toEqual([
      "d",
      "study-drill",
    ]);
    expect(() => buildCanvasRumorTemplate({ ...base, canvasId: "has space" })).toThrow(/canvasId/);
    expect(() => buildCanvasRumorTemplate({ ...base, canvasId: "-lead" })).toThrow(/canvasId/);
  });

  it("rejects bad titles, urls, hashes and optional values", () => {
    expect(() => buildCanvasRumorTemplate({ ...base, title: "  " })).toThrow(/title is required/);
    expect(() => buildCanvasRumorTemplate({ ...base, title: "x".repeat(121) })).toThrow(/title/);
    expect(() => buildCanvasRumorTemplate({ ...base, url: "file:///etc/passwd" })).toThrow(/http/);
    expect(() => buildCanvasRumorTemplate({ ...base, url: "nope" })).toThrow(/valid URL/);
    expect(() => buildCanvasRumorTemplate({ ...base, sha256: "abc" })).toThrow(/sha256/);
    expect(() => buildCanvasRumorTemplate({ ...base, threadId: "not-a-uuid" })).toThrow(/threadId/);
    expect(() => buildCanvasRumorTemplate({ ...base, parentRumorId: "zz" })).toThrow(/parent rumor id/);
    expect(() => buildCanvasRumorTemplate({ ...base, expirationSec: -1 })).toThrow(/expiration/);
    expect(() => buildCanvasRumorTemplate({ ...base, recipientPubkey: "nope" })).toThrow();
  });
});

describe("canvas gift-wrap harness", () => {
  it("unwraps to an inner kind 1179 with the expected tags", () => {
    const authorSk = generateSecretKey();
    const recipientSk = generateSecretKey();
    const recipientPk = getPublicKey(recipientSk);

    const template = buildCanvasRumorTemplate({
      ...base,
      recipientPubkey: recipientPk,
      summary: "hello",
      threadId: THREAD,
    });

    const rumor = createRumor(template, authorSk);
    const wrap = createWrap(createSeal(rumor, authorSk, recipientPk), recipientPk);
    expect(wrap.kind).toBe(1059);

    const unwrapped = unwrapEvent(wrap, recipientSk) as {
      kind: number;
      content: string;
      tags: string[][];
      id: string;
      created_at: number;
    };

    expect(unwrapped.kind).toBe(CANVAS_KIND);
    expect(unwrapped.content).toBe("hello");
    expect(unwrapped.id).toBe(rumor.id);
    expect(unwrapped.created_at).toBe(template.created_at);
    expect(unwrapped.tags).toContainEqual(["p", recipientPk]);
    expect(unwrapped.tags).toContainEqual(["d", "mortgage-calculator"]);
    expect(unwrapped.tags).toContainEqual(["title", "Mortgage calculator"]);
    expect(unwrapped.tags).toContainEqual(["url", URL_RAW]);
    expect(unwrapped.tags).toContainEqual(["x", SHA]);
    expect(unwrapped.tags).toContainEqual(["format", CANVAS_FORMAT]);
    expect(unwrapped.tags).toContainEqual(["thread", THREAD]);
  });
});
