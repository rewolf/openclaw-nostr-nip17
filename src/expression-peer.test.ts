import { describe, expect, it } from "vitest";
import {
  extractDirectPeerFromSessionKey,
  resolveExpressionRecipient,
} from "./expression-peer.js";
import { pubkeyToNpub } from "./nip17-bus.js";

const HEX = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";

describe("extractDirectPeerFromSessionKey", () => {
  it("reads the peer hex from a direct session key", () => {
    const key = `agent:main:nostr-nip17:direct:${HEX}`;
    expect(extractDirectPeerFromSessionKey(key)).toBe(HEX);
  });

  it("reads the peer when a thread suffix is present", () => {
    const key = `agent:main:nostr-nip17:direct:${HEX}:thread:abc123`;
    expect(extractDirectPeerFromSessionKey(key)).toBe(HEX);
  });

  it("returns undefined for unrelated sessions", () => {
    expect(extractDirectPeerFromSessionKey("agent:main:whatsapp:direct:1")).toBeUndefined();
  });
});

describe("resolveExpressionRecipient", () => {
  it("prefers explicit to", () => {
    expect(resolveExpressionRecipient({ to: HEX.toUpperCase() })).toBe(HEX);
  });

  it("uses session peer when to is omitted", () => {
    expect(
      resolveExpressionRecipient({
        sessionKey: `agent:main:nostr-nip17:direct:${HEX}`,
      }),
    ).toBe(HEX);
  });

  it("falls back to a sole allowFrom pubkey", () => {
    const npub = pubkeyToNpub(HEX);
    expect(resolveExpressionRecipient({ allowFrom: [npub] })).toBe(HEX);
  });

  it("errors when recipient cannot be determined", () => {
    expect(() => resolveExpressionRecipient({ allowFrom: ["a", "b"] })).toThrow(/set_expression/);
  });
});
