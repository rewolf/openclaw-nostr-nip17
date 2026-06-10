import { describe, expect, it } from "vitest";
import {
  buildKind14ImetaTag,
  buildKind14ImetaTags,
  parseKind14ImetaTags,
} from "./kind14-imeta-tags.js";

describe("buildKind14ImetaTag", () => {
  it("builds minimal imeta with url only", () => {
    expect(buildKind14ImetaTag({ url: "https://example.com/a.jpg" })).toEqual([
      "imeta",
      "url https://example.com/a.jpg",
    ]);
  });

  it("round-trips optional fields through parseKind14ImetaTags", () => {
    const attachment = {
      url: "https://cdn.example.com/photo.png",
      mimeType: "image/png",
      size: 4096,
      dimensions: { width: 100, height: 200 },
      sha256: "abc123",
    };
    expect(parseKind14ImetaTags([buildKind14ImetaTag(attachment)])).toEqual([
      {
        ...attachment,
        sha256: "abc123",
      },
    ]);
  });

  it("builds multiple tags in order", () => {
    const tags = buildKind14ImetaTags([
      { url: "https://example.com/a.jpg" },
      { url: "https://example.com/b.png", mimeType: "image/png" },
    ]);
    expect(tags).toHaveLength(2);
    expect(parseKind14ImetaTags(tags)).toEqual([
      { url: "https://example.com/a.jpg" },
      { url: "https://example.com/b.png", mimeType: "image/png" },
    ]);
  });
});
