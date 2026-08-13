import { describe, expect, it } from "vitest";
import {
  assertPublicHttpMediaUrl,
  buildOutboundKind14ImetaAttachment,
  buildOutboundKind14ImetaAttachments,
  buildUnsupportedLocalMediaMessage,
  collectPayloadMediaUrls,
  inferMimeTypeFromPublicUrl,
  isPublicHttpMediaUrl,
  normalizeOutboundReplyMedia,
  splitMediaDirectivesFromText,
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

describe("MEDIA: directive parsing for outbound replies", () => {
  it("strips standalone MEDIA lines and collects urls/paths", () => {
    const result = splitMediaDirectivesFromText(
      "Here is the diagram.\n\nMEDIA:/tmp/a.png\nMEDIA:https://cdn.example/b.png\nDone.",
    );
    expect(result.text).toBe("Here is the diagram.\n\nDone.");
    expect(result.mediaUrls).toEqual(["/tmp/a.png", "https://cdn.example/b.png"]);
  });

  it("ignores MEDIA lines inside fenced code blocks", () => {
    const result = splitMediaDirectivesFromText(
      "Example:\n```\nMEDIA:/tmp/inside.png\n```\nMEDIA:https://cdn.example/out.png",
    );
    expect(result.text).toContain("MEDIA:/tmp/inside.png");
    expect(result.mediaUrls).toEqual(["https://cdn.example/out.png"]);
  });

  it("merges payload media fields with leftover MEDIA lines", () => {
    const result = normalizeOutboundReplyMedia({
      text: "Caption\nMEDIA:/tmp/from-text.png",
      mediaUrl: "https://cdn.example/from-field.png",
    });
    expect(result.text).toBe("Caption");
    expect(result.mediaUrls).toEqual([
      "https://cdn.example/from-field.png",
      "/tmp/from-text.png",
    ]);
  });

  it("collects mediaUrls before legacy singles", () => {
    expect(
      collectPayloadMediaUrls({
        mediaUrls: ["https://a.example/1.png", ""],
        mediaUrl: "https://a.example/ignored.png",
        mediaPath: "/tmp/ignored.png",
      }),
    ).toEqual(["https://a.example/1.png"]);
  });

  it("builds imeta attachments for multiple public urls", () => {
    expect(
      buildOutboundKind14ImetaAttachments([
        "https://example.com/a.png",
        "https://example.com/b.jpg",
      ]),
    ).toEqual([
      { url: "https://example.com/a.png", mimeType: "image/png" },
      { url: "https://example.com/b.jpg", mimeType: "image/jpeg" },
    ]);
  });
});
