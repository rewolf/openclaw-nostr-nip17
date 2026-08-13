import { describe, expect, it } from "vitest";
import type { ParentContext } from "../inbound-parent-context.js";
import { resolveInboundThreadId } from "./resolve-inbound.js";

const THREAD_A = "a1b2c3d4-e5f6-4123-89ab-ef1234567890";
const THREAD_B = "b2b2c3d4-e5f6-4123-89ab-ef1234567890";

function resolvedParent(threadId: string): ParentContext {
  return {
    status: "resolved",
    parentId: "a".repeat(64),
    record: {
      id: "parent",
      kind: 14,
      content: "parent body",
      tags: [["thread", threadId]],
      pubkey: "peer",
      created_at: 1,
    },
  };
}

describe("resolveInboundThreadId", () => {
  it("returns explicit thread tag on the rumor", () => {
    expect(
      resolveInboundThreadId({
        tags: [["thread", THREAD_A]],
        enabled: true,
        inheritFromParent: true,
      }),
    ).toBe(THREAD_A);
  });

  it("prefers explicit thread over parent inheritance", () => {
    expect(
      resolveInboundThreadId({
        tags: [["thread", THREAD_A]],
        parentContext: resolvedParent(THREAD_B),
        enabled: true,
        inheritFromParent: true,
      }),
    ).toBe(THREAD_A);
  });

  it("inherits thread from resolved parent when enabled", () => {
    expect(
      resolveInboundThreadId({
        tags: [],
        parentContext: resolvedParent(THREAD_B),
        enabled: true,
        inheritFromParent: true,
      }),
    ).toBe(THREAD_B);
  });

  it("returns undefined when parent is unavailable", () => {
    expect(
      resolveInboundThreadId({
        tags: [],
        parentContext: {
          status: "unavailable",
          parentId: "dead".repeat(16),
          reason: "not_found",
        },
        enabled: true,
        inheritFromParent: true,
      }),
    ).toBeUndefined();
  });

  it("ignores tags when threads are disabled", () => {
    expect(
      resolveInboundThreadId({
        tags: [["thread", THREAD_A]],
        parentContext: resolvedParent(THREAD_B),
        enabled: false,
        inheritFromParent: true,
      }),
    ).toBeUndefined();
  });

  it("skips parent inheritance when inheritFromParent is false", () => {
    expect(
      resolveInboundThreadId({
        tags: [],
        parentContext: resolvedParent(THREAD_B),
        enabled: true,
        inheritFromParent: false,
      }),
    ).toBeUndefined();
  });
});
