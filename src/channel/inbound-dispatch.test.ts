import { describe, expect, it, vi } from "vitest";
import { buildInboundDispatchContext } from "./inbound-dispatch.js";

const BASE = "agent:main:nostr-nip17:direct:7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";
const THREAD_ID = "a1b2c3d4-e5f6-4123-89ab-ef1234567890";

describe("buildInboundDispatchContext", () => {
  it("keeps main session key when no thread tag is present", () => {
    const result = buildInboundDispatchContext({
      route: { sessionKey: BASE, mainSessionKey: BASE },
      rumorMeta: { tags: [], rumorId: "rumor-1" },
      threadsEnabled: true,
      inheritFromParent: true,
    });

    expect(result.sessionKey).toBe(BASE);
    expect(result.threadId).toBeUndefined();
    expect(result.messageThreadId).toBeUndefined();
    expect(result.lastRoutePolicy).toBe("main");
  });

  it("routes threaded messages to a :thread: session key", () => {
    const result = buildInboundDispatchContext({
      route: { sessionKey: BASE, mainSessionKey: BASE },
      rumorMeta: {
        tags: [["thread", THREAD_ID]],
        rumorId: "rumor-2",
      },
      threadsEnabled: true,
      inheritFromParent: true,
    });

    expect(result.sessionKey).toBe(`${BASE}:thread:${THREAD_ID}`);
    expect(result.threadId).toBe(THREAD_ID);
    expect(result.messageThreadId).toBe(THREAD_ID);
    expect(result.lastRoutePolicy).toBe("session");
  });

  it("includes subject in structured context for display", () => {
    const result = buildInboundDispatchContext({
      route: { sessionKey: BASE, mainSessionKey: BASE },
      rumorMeta: {
        tags: [["thread", THREAD_ID], ["subject", "Trip planning"]],
        rumorId: "rumor-3",
      },
      threadsEnabled: true,
      inheritFromParent: true,
    });

    expect(result.subject).toBe("Trip planning");
    expect(result.threadStructuredContext).toEqual([
      {
        label: "Thread subject",
        source: "nostr-nip17",
        type: "thread_subject",
        payload: { subject: "Trip planning", thread_id: THREAD_ID },
      },
    ]);
  });

  it("forwards thread warnings to the hook", () => {
    const onThreadWarning = vi.fn();
    buildInboundDispatchContext({
      route: { sessionKey: BASE, mainSessionKey: BASE },
      rumorMeta: {
        tags: [
          ["thread", "b2b2c3d4-e5f6-4123-89ab-ef1234567890"],
          ["thread", THREAD_ID],
        ],
        rumorId: "rumor-4",
      },
      threadsEnabled: true,
      inheritFromParent: true,
      onThreadWarning,
    });

    expect(onThreadWarning).toHaveBeenCalledWith("multiple thread tags; using first valid");
  });
});
