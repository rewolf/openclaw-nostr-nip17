import { describe, expect, it } from "vitest";
import {
  buildNip17MessageToolHints,
  DEFAULT_OUTBOUND_MEDIA_HINTS,
  EXPRESSION_DIRECTIVE_HINT,
} from "./agent-prompt.js";

describe("buildNip17MessageToolHints", () => {
  it("returns default hints when localMediaGuidance is unset", () => {
    const hints = buildNip17MessageToolHints({
      cfg: { channels: { "nostr-nip17": { privateKey: "aa".repeat(32) } } } as never,
    });
    expect(hints).toEqual([...DEFAULT_OUTBOUND_MEDIA_HINTS, EXPRESSION_DIRECTIVE_HINT]);
  });

  it("appends configured localMediaGuidance", () => {
    const guidance =
      "Upload via share-file-non-privately, then send the returned HTTPS URL.";
    const hints = buildNip17MessageToolHints({
      cfg: {
        channels: {
          "nostr-nip17": {
            privateKey: "aa".repeat(32),
            outboundMedia: { localMediaGuidance: guidance },
          },
        },
      } as never,
    });
    expect(hints).toEqual([
      ...DEFAULT_OUTBOUND_MEDIA_HINTS,
      EXPRESSION_DIRECTIVE_HINT,
      `- ${guidance}`,
    ]);
  });
});
