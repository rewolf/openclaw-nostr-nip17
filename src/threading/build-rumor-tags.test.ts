import { describe, expect, it } from "vitest";
import { buildDmRumorTags } from "./build-rumor-tags.js";

const PEER = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";
const THREAD_ID = "a1b2c3d4-e5f6-4123-89ab-ef1234567890";

describe("buildDmRumorTags", () => {
  it("includes only p tag by default", () => {
    expect(buildDmRumorTags({ peerPubkey: PEER })).toEqual([["p", PEER]]);
  });

  it("appends thread and subject after p", () => {
    expect(
      buildDmRumorTags({
        peerPubkey: PEER,
        threadId: THREAD_ID,
        subject: "Trip planning",
      }),
    ).toEqual([
      ["p", PEER],
      ["thread", THREAD_ID],
      ["subject", "Trip planning"],
    ]);
  });

  it("appends imeta tags after thread metadata", () => {
    const tags = buildDmRumorTags({
      peerPubkey: PEER,
      threadId: THREAD_ID,
      imeta: [{ url: "https://example.com/a.png", mimeType: "image/png" }],
    });

    expect(tags[0]).toEqual(["p", PEER]);
    expect(tags[1]).toEqual(["thread", THREAD_ID]);
    expect(tags[2]?.[0]).toBe("imeta");
    expect(tags[2]?.[1]).toBe("url https://example.com/a.png");
  });
});
