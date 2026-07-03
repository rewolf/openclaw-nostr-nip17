import { describe, expect, it, vi } from "vitest";
import {
  PUBLISH_RETRY_BACKOFF_MS,
  isRetryablePublishError,
  retryRelayPublishes,
} from "./publish-retry.js";

describe("isRetryablePublishError", () => {
  it("treats timeout-like relay errors as retryable", () => {
    expect(isRetryablePublishError(new Error("publish timed out"))).toBe(true);
    expect(isRetryablePublishError(new Error("socket hang up"))).toBe(true);
  });

  it("does not retry clearly permanent errors", () => {
    expect(isRetryablePublishError(new Error("invalid event signature"))).toBe(false);
  });
});

describe("retryRelayPublishes", () => {
  it("retries retryable failures until publish succeeds", async () => {
    const sleepFn = vi.fn(async (_ms: number) => {});
    const publish = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("publish timed out"))
      .mockRejectedValueOnce(new Error("publish timed out"))
      .mockResolvedValue(undefined);

    const results = await retryRelayPublishes({
      attempts: [{ context: "wss://relay.example", publish }],
      sleepFn,
    });

    expect(publish).toHaveBeenCalledTimes(3);
    expect(sleepFn).toHaveBeenCalledTimes(2);
    expect(sleepFn.mock.calls.map(([ms]) => ms)).toEqual([500, 1500]);
    expect(results).toHaveLength(1);
    expect(results[0]?.result.status).toBe("fulfilled");
  });

  it("does not retry permanent failures", async () => {
    const sleepFn = vi.fn(async (_ms: number) => {});
    const publish = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("invalid event signature"));

    const results = await retryRelayPublishes({
      attempts: [{ context: "wss://relay.example", publish }],
      sleepFn,
    });

    expect(publish).toHaveBeenCalledTimes(1);
    expect(sleepFn).not.toHaveBeenCalled();
    expect(results[0]?.result.status).toBe("rejected");
  });

  it("performs the final 10s yolo retry before giving up", async () => {
    const sleepFn = vi.fn(async (_ms: number) => {});
    const publish = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("publish timed out"));

    const results = await retryRelayPublishes({
      attempts: [{ context: "wss://relay.example", publish }],
      sleepFn,
    });

    expect(publish).toHaveBeenCalledTimes(PUBLISH_RETRY_BACKOFF_MS.length + 1);
    expect(sleepFn.mock.calls.map(([ms]) => ms)).toEqual([...PUBLISH_RETRY_BACKOFF_MS]);
    expect(results[0]?.result.status).toBe("rejected");
  });
});
