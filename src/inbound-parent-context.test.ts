import { describe, expect, it, vi } from "vitest";
import {
  buildReplyParentStructuredContext,
  eventToRumorRecord,
  parseParentEventId,
  resolveParentRumor,
  type ParentUnavailable,
  type ResolvedParent,
} from "./inbound-parent-context.js";
import { createRumorCache } from "./rumor-cache.js";

const PARENT_ID = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const OTHER_ID = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function makeRumorEvent(overrides: Partial<{
  id: string;
  kind: number;
  content: string;
  tags: string[][];
  pubkey: string;
  created_at: number;
}> = {}) {
  return {
    id: overrides.id ?? PARENT_ID,
    kind: overrides.kind ?? 14,
    content: overrides.content ?? "parent text",
    tags: overrides.tags ?? [],
    pubkey: overrides.pubkey ?? "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    created_at: overrides.created_at ?? 1700000000,
    sig: "sig",
  };
}

describe("parseParentEventId", () => {
  it("returns the first valid e tag id", () => {
    expect(
      parseParentEventId([
        ["p", "abc"],
        ["e", PARENT_ID, "wss://relay.example"],
      ]),
    ).toBe(PARENT_ID);
  });

  it("accepts kind 15 reply marker", () => {
    expect(
      parseParentEventId([
        ["e", PARENT_ID, "wss://relay.example", "reply"],
      ]),
    ).toBe(PARENT_ID);
  });

  it("skips invalid e tag ids", () => {
    expect(parseParentEventId([["e", "not-a-valid-id"]])).toBeUndefined();
    expect(parseParentEventId([])).toBeUndefined();
    expect(parseParentEventId(undefined)).toBeUndefined();
  });

  it("lowercases hex ids", () => {
    const upper = PARENT_ID.toUpperCase();
    expect(parseParentEventId([["e", upper]])).toBe(PARENT_ID);
  });
});

describe("eventToRumorRecord", () => {
  it("maps event fields to a rumor record", () => {
    const event = makeRumorEvent({
      content: "hello",
      tags: [["p", "peer"]],
    });
    expect(eventToRumorRecord(event as any)).toEqual({
      id: PARENT_ID,
      kind: 14,
      content: "hello",
      tags: [["p", "peer"]],
      pubkey: event.pubkey,
      created_at: 1700000000,
    });
  });
});

describe("buildReplyParentStructuredContext", () => {
  it("returns undefined when parent context is absent", () => {
    expect(buildReplyParentStructuredContext(undefined)).toBeUndefined();
  });

  it("builds reply_parent entry for resolved parent", () => {
    const resolved: ResolvedParent = {
      status: "resolved",
      parentId: PARENT_ID,
      record: eventToRumorRecord(makeRumorEvent() as any),
    };

    expect(buildReplyParentStructuredContext(resolved)).toEqual([
      {
        label: "Reply parent message",
        source: "nostr-nip17",
        type: "reply_parent",
        payload: {
          parent_id: PARENT_ID,
          kind: 14,
          pubkey: resolved.record.pubkey,
          created_at: 1700000000,
          content: "parent text",
        },
      },
    ]);
  });

  it("builds parent_unavailable entry when parent cannot be resolved", () => {
    const unavailable: ParentUnavailable = {
      status: "unavailable",
      parentId: PARENT_ID,
      reason: "not_found",
    };

    expect(buildReplyParentStructuredContext(unavailable)).toEqual([
      {
        label: "Reply parent unavailable",
        source: "nostr-nip17",
        type: "parent_unavailable",
        payload: {
          parent_id: PARENT_ID,
          reason: "not_found",
        },
      },
    ]);
  });
});

describe("resolveParentRumor", () => {
  const sk = new Uint8Array(32);
  const pk = "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd";

  it("returns cached parent without querying relays", async () => {
    const cache = createRumorCache();
    const record = eventToRumorRecord(makeRumorEvent() as any);
    cache.put(record);

    const querySync = vi.fn();
    const result = await resolveParentRumor({
      parentId: PARENT_ID,
      cache,
      pool: { querySync },
      sk,
      pk,
      relays: ["wss://relay.example"],
      discoveryRelays: undefined,
      startupLookbackSec: 3600,
    });

    expect(result.status).toBe("resolved");
    expect(querySync).not.toHaveBeenCalled();
  });

  it("resolves parent from ids query with kind 14 event", async () => {
    const cache = createRumorCache();
    const parentEvent = makeRumorEvent();

    const querySync = vi
      .fn()
      .mockResolvedValueOnce([parentEvent])
      .mockResolvedValueOnce([]);

    const result = await resolveParentRumor({
      parentId: PARENT_ID,
      cache,
      pool: { querySync },
      sk,
      pk,
      relays: ["wss://relay.example"],
      discoveryRelays: undefined,
      startupLookbackSec: 3600,
    });

    expect(result.status).toBe("resolved");
    if (result.status === "resolved") {
      expect(result.record.content).toBe("parent text");
    }
    expect(cache.get(PARENT_ID)?.content).toBe("parent text");
    expect(querySync).toHaveBeenCalledOnce();
  });

  it("falls back to gift-wrap scan when ids query misses", async () => {
    const cache = createRumorCache();
    const parentEvent = makeRumorEvent();

    const querySync = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([parentEvent]);

    const result = await resolveParentRumor({
      parentId: PARENT_ID,
      cache,
      pool: { querySync },
      sk,
      pk,
      relays: ["wss://relay.example"],
      discoveryRelays: undefined,
      startupLookbackSec: 3600,
    });

    expect(result.status).toBe("resolved");
    expect(querySync).toHaveBeenCalledTimes(2);
    expect(querySync.mock.calls[1]?.[1]).toMatchObject({
      kinds: [1059],
      "#p": [pk],
      limit: 300,
    });
  });

  it("returns unavailable when all fetch strategies miss", async () => {
    const cache = createRumorCache();
    const querySync = vi.fn().mockResolvedValue([]);

    const result = await resolveParentRumor({
      parentId: PARENT_ID,
      cache,
      pool: { querySync },
      sk,
      pk,
      relays: ["wss://relay.example"],
      discoveryRelays: undefined,
      startupLookbackSec: 3600,
    });

    expect(result).toEqual({
      status: "unavailable",
      parentId: PARENT_ID,
      reason: "not_found",
    });
  });

  it("ignores ids query events with non-matching rumor id", async () => {
    const cache = createRumorCache();
    const querySync = vi
      .fn()
      .mockResolvedValueOnce([makeRumorEvent({ id: OTHER_ID })])
      .mockResolvedValueOnce([]);

    const result = await resolveParentRumor({
      parentId: PARENT_ID,
      cache,
      pool: { querySync },
      sk,
      pk,
      relays: ["wss://relay.example"],
      discoveryRelays: undefined,
      startupLookbackSec: 3600,
    });

    expect(result.status).toBe("unavailable");
  });
});
