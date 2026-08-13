import { describe, expect, it } from "vitest";
import { Nip17ConfigSchema } from "./config-schema.js";

describe("Nip17ConfigSchema reactionToggle", () => {
  it("accepts config without reactionToggle", () => {
    const result = Nip17ConfigSchema.safeParse({
      privateKey: "nsec1test",
    });
    expect(result.success).toBe(true);
  });

  it("accepts valid reactionToggle with boolean fields", () => {
    const result = Nip17ConfigSchema.safeParse({
      privateKey: "nsec1test",
      reactionToggle: {
        receipt: true,
        onReplyStart: false,
        onToolStart: false,
        onPlanUpdate: false,
        onCompactionStart: true,
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.reactionToggle?.onReplyStart).toBe(false);
    }
  });

  it("accepts discoveryRelays as an empty array for private relay mode", () => {
    const result = Nip17ConfigSchema.safeParse({
      privateKey: "nsec1test",
      discoveryRelays: [],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.discoveryRelays).toEqual([]);
    }
  });

  it("accepts outboundMedia.localMediaGuidance", () => {
    const result = Nip17ConfigSchema.safeParse({
      privateKey: "nsec1test",
      outboundMedia: {
        localMediaGuidance: "Upload via your skill first, then send the HTTPS URL as media.",
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.outboundMedia?.localMediaGuidance).toContain("HTTPS URL");
    }
  });

  it("accepts threads config", () => {
    const result = Nip17ConfigSchema.safeParse({
      privateKey: "nsec1test",
      threads: {
        enabled: false,
        inheritFromParent: true,
      },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.threads?.enabled).toBe(false);
      expect(result.data.threads?.inheritFromParent).toBe(true);
    }
  });

  it("rejects non-boolean threads values", () => {
    const result = Nip17ConfigSchema.safeParse({
      privateKey: "nsec1test",
      threads: {
        enabled: "no",
      },
    });
    expect(result.success).toBe(false);
  });

  it("rejects non-boolean reactionToggle values", () => {
    const result = Nip17ConfigSchema.safeParse({
      privateKey: "nsec1test",
      reactionToggle: {
        onReplyStart: "no",
      },
    });
    expect(result.success).toBe(false);
  });
});
