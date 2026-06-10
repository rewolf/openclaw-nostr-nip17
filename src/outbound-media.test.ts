import { describe, expect, it } from "vitest";
import {
  assertPublicHttpMediaUrl,
  buildOutboundKind14ImetaAttachment,
  buildUnsupportedLocalMediaMessage,
  inferMimeTypeFromPublicUrl,
  isPublicHttpMediaUrl,
  stripAgentMediaPrefix,
  UnsupportedOutboundMediaError,
} from "./outbound-media.js";

describe("outbound media URL policy", () => {
  it("accepts https and http URLs", () => {
    expect(isPublicHttpMediaUrl("https://example.com/a.jpg")).toBe(true);
    expect(isPublicHttpMediaUrl("http://example.com/a.jpg")).toBe(true);
  });

  it("strips MEDIA: prefix before validation", () => {
    expect(isPublicHttpMediaUrl("MEDIA: https://example.com/a.jpg")).toBe(true);
    expect(stripAgentMediaPrefix("MEDIA:https://x/y.png")).toBe("https://x/y.png");
  });

  it("rejects local paths and internal references", () => {
    for (const value of [
      "/tmp/photo.jpg",
      "~/Downloads/photo.jpg",
      "file:///tmp/photo.jpg",
      "media://inbound/abc",
      "data:image/png;base64,abc",
      "mxc://matrix.org/abc",
    ]) {
      expect(isPublicHttpMediaUrl(value)).toBe(false);
    }
  });

  it("includes configurable guidance in rejection errors", () => {
    const guidance = "Use the share-file-non-privately skill, then retry with the HTTPS URL.";
    expect(() =>
      assertPublicHttpMediaUrl({ mediaUrl: "/tmp/x.png", localMediaGuidance: guidance }),
    ).toThrow(UnsupportedOutboundMediaError);

    try {
      assertPublicHttpMediaUrl({ mediaUrl: "/tmp/x.png", localMediaGuidance: guidance });
    } catch (err) {
      expect(err).toBeInstanceOf(UnsupportedOutboundMediaError);
      const error = err as UnsupportedOutboundMediaError;
      expect(error.message).toContain("local or inline media");
      expect(error.message).toContain(guidance);
      expect(error.guidance).toBe(guidance);
    }
  });

  it("builds imeta attachment with inferred mime type", () => {
    expect(buildOutboundKind14ImetaAttachment("https://example.com/x.webp")).toEqual({
      url: "https://example.com/x.webp",
      mimeType: "image/webp",
    });
  });

  it("builds message without guidance when unset", () => {
    expect(buildUnsupportedLocalMediaMessage()).toMatch(/public http\(s\) URL/);
    expect(buildUnsupportedLocalMediaMessage("  ")).toMatch(/public http\(s\) URL/);
  });

  it("infers mime type before query strings", () => {
    expect(inferMimeTypeFromPublicUrl("https://example.com/x.jpg?sig=1")).toBe("image/jpeg");
  });
});
