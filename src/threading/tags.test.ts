import { describe, expect, it } from "vitest";
import {
  parseSubjectTag,
  parseThreadTag,
  parseThreadTagWithWarnings,
  parseTranscriptionTag,
} from "./tags.js";

const VALID_UUID = "A1B2C3D4-E5F6-4123-89AB-EF1234567890";
const VALID_UUID_LOWER = "a1b2c3d4-e5f6-4123-89ab-ef1234567890";

describe("parseThreadTag", () => {
  it("returns lowercase UUID from a valid thread tag", () => {
    expect(parseThreadTag([["thread", VALID_UUID]])).toBe(VALID_UUID_LOWER);
  });

  it("returns undefined when thread tag is missing", () => {
    expect(parseThreadTag([["p", "abc"]])).toBeUndefined();
    expect(parseThreadTag(undefined)).toBeUndefined();
  });

  it("returns undefined for invalid thread values", () => {
    expect(parseThreadTag([["thread", ""]])).toBeUndefined();
    expect(parseThreadTag([["thread", "not-a-uuid"]])).toBeUndefined();
    expect(parseThreadTag([["thread", "   "]])).toBeUndefined();
  });

  it("accepts UUID without hyphens when 32 hex chars", () => {
    const compact = "a1b2c3d4e5f67890abcdef1234567890";
    expect(parseThreadTag([["thread", compact]])).toBe(compact);
  });
});

describe("parseThreadTagWithWarnings", () => {
  it("uses the first valid thread tag", () => {
    const result = parseThreadTagWithWarnings([
      ["thread", "bad"],
      ["thread", VALID_UUID],
      ["thread", "b2b2c3d4-e5f6-4123-89ab-ef1234567890"],
    ]);
    expect(result.threadId).toBe(VALID_UUID_LOWER);
    expect(result.warnings).toContain("multiple thread tags; using first valid");
  });

  it("returns no warnings for a single valid tag", () => {
    const result = parseThreadTagWithWarnings([["thread", VALID_UUID]]);
    expect(result.threadId).toBe(VALID_UUID_LOWER);
    expect(result.warnings).toBeUndefined();
  });
});

describe("parseSubjectTag", () => {
  it("returns trimmed subject text", () => {
    expect(parseSubjectTag([["subject", "  Trip planning  "]])).toBe("Trip planning");
  });

  it("returns undefined when subject is missing or empty", () => {
    expect(parseSubjectTag([["p", "peer"]])).toBeUndefined();
    expect(parseSubjectTag([["subject", ""]])).toBeUndefined();
  });
});

describe("parseTranscriptionTag", () => {
  it("returns stt for a source-only transcription tag", () => {
    expect(parseTranscriptionTag([["transcription", "stt"]])).toBe("stt");
  });

  it("is case-insensitive on the source value", () => {
    expect(parseTranscriptionTag([["transcription", "STT"]])).toBe("stt");
  });

  it("returns undefined when the tag is missing or unrecognized", () => {
    expect(parseTranscriptionTag(undefined)).toBeUndefined();
    expect(parseTranscriptionTag([["p", "peer"]])).toBeUndefined();
    expect(parseTranscriptionTag([["transcription", "whisper"]])).toBeUndefined();
    expect(parseTranscriptionTag([["transcription", ""]])).toBeUndefined();
  });
});
