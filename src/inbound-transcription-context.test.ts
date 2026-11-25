import { describe, expect, it } from "vitest";
import { buildTranscriptionStructuredContext } from "./inbound-transcription-context.js";

describe("buildTranscriptionStructuredContext", () => {
  it("injects structured context when rumor has transcription/stt", () => {
    const result = buildTranscriptionStructuredContext([
      ["p", "peer"],
      ["transcription", "stt"],
    ]);

    expect(result).toEqual([
      {
        label: "Transcribed message (speech-to-text)",
        source: "nostr-nip17",
        type: "transcription",
        payload: {
          source: "stt",
          note: "Message body was contributed by speech-to-text. Calibrate for possible transcription errors; do not treat wording quirks as deliberate intent without corroboration.",
        },
      },
    ]);
  });

  it("returns undefined for typed messages without the tag", () => {
    expect(buildTranscriptionStructuredContext([["p", "peer"]])).toBeUndefined();
    expect(buildTranscriptionStructuredContext(undefined)).toBeUndefined();
  });
});
