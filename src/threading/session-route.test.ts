import { describe, expect, it } from "vitest";
import { extractThreadFromSessionKey, resolveNip17SessionKey } from "./session-route.js";

const BASE = "agent:main:nostr-nip17:direct:7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";
const THREAD_ID = "a1b2c3d4-e5f6-4123-89ab-ef1234567890";

describe("resolveNip17SessionKey", () => {
  it("returns base session key when threadId is absent", () => {
    expect(resolveNip17SessionKey({ baseSessionKey: BASE })).toBe(BASE);
    expect(resolveNip17SessionKey({ baseSessionKey: BASE, threadId: undefined })).toBe(BASE);
  });

  it("appends :thread:<uuid> suffix when threadId is present", () => {
    expect(resolveNip17SessionKey({ baseSessionKey: BASE, threadId: THREAD_ID })).toBe(
      `${BASE}:thread:${THREAD_ID}`,
    );
  });

  it("normalizes thread id to lowercase in the session key", () => {
    expect(
      resolveNip17SessionKey({
        baseSessionKey: BASE,
        threadId: "A1B2C3D4-E5F6-4123-89AB-EF1234567890",
      }),
    ).toBe(`${BASE}:thread:${THREAD_ID}`);
  });
});

describe("extractThreadFromSessionKey", () => {
  it("parses threaded session keys", () => {
    const sessionKey = `${BASE}:thread:${THREAD_ID}`;
    expect(extractThreadFromSessionKey(sessionKey)).toEqual({
      baseSessionKey: BASE,
      threadId: THREAD_ID,
    });
  });

  it("returns base only for main session keys", () => {
    expect(extractThreadFromSessionKey(BASE)).toEqual({
      baseSessionKey: BASE,
      threadId: undefined,
    });
  });
});
