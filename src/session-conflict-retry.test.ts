import { describe, expect, it, vi } from "vitest";
import {
  SESSION_CONFLICT_RETRY_BACKOFF_MS,
  isSessionInitConflictError,
  runWithSessionConflictRetry,
} from "./session-conflict-retry.js";

describe("isSessionInitConflictError", () => {
  it("matches the OpenClaw session-init conflict message", () => {
    expect(
      isSessionInitConflictError(
        new Error("reply session initialization conflicted for agent:main:..."),
      ),
    ).toBe(true);
  });

  it("ignores unrelated errors", () => {
    expect(isSessionInitConflictError(new Error("model request timed out"))).toBe(false);
  });
});

describe("runWithSessionConflictRetry", () => {
  it("retries on conflict until the dispatch succeeds", async () => {
    const sleepFn = vi.fn(async (_ms: number) => {});
    const run = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("reply session initialization conflicted for x"))
      .mockRejectedValueOnce(new Error("reply session initialization conflicted for x"))
      .mockResolvedValue("ok");

    const result = await runWithSessionConflictRetry({ run, sleepFn });

    expect(result).toBe("ok");
    expect(run).toHaveBeenCalledTimes(3);
    expect(sleepFn.mock.calls.map(([ms]) => ms)).toEqual([
      SESSION_CONFLICT_RETRY_BACKOFF_MS[0],
      SESSION_CONFLICT_RETRY_BACKOFF_MS[1],
    ]);
  });

  it("does not retry non-conflict errors", async () => {
    const sleepFn = vi.fn(async (_ms: number) => {});
    const run = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("model request timed out"));

    await expect(runWithSessionConflictRetry({ run, sleepFn })).rejects.toThrow(
      "model request timed out",
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(sleepFn).not.toHaveBeenCalled();
  });

  it("gives up after exhausting the backoff and rethrows the conflict", async () => {
    const sleepFn = vi.fn(async (_ms: number) => {});
    const run = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("reply session initialization conflicted for x"));

    await expect(runWithSessionConflictRetry({ run, sleepFn })).rejects.toThrow(
      "session initialization conflicted",
    );
    expect(run).toHaveBeenCalledTimes(SESSION_CONFLICT_RETRY_BACKOFF_MS.length + 1);
    expect(sleepFn).toHaveBeenCalledTimes(SESSION_CONFLICT_RETRY_BACKOFF_MS.length);
  });
});
