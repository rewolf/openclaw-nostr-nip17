import { toError } from "./reply-delivery.js";

export const PUBLISH_RETRY_BACKOFF_MS = [500, 1500, 3500, 10000] as const;

export type RelayPublishAttempt<TContext> = {
  context: TContext;
  publish: () => Promise<void>;
};

export type RelayPublishResult<TContext> = {
  context: TContext;
  result: PromiseSettledResult<unknown>;
};

type SleepFn = (ms: number) => Promise<void>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isRetryablePublishError(error: unknown): boolean {
  const message = toError(error).message.toLowerCase();
  return [
    "publish timed out",
    "timeout",
    "timed out",
    "econnreset",
    "econnrefused",
    "socket hang up",
    "network",
    "temporarily unavailable",
    "connection closed",
    "disconnected",
    "503",
    "429",
  ].some((token) => message.includes(token));
}

export async function retryRelayPublishes<TContext>(params: {
  attempts: RelayPublishAttempt<TContext>[];
  onError?: (error: Error, context: string) => void;
  backoffMs?: readonly number[];
  sleepFn?: SleepFn;
}): Promise<RelayPublishResult<TContext>[]> {
  const backoffMs = params.backoffMs ?? PUBLISH_RETRY_BACKOFF_MS;
  const sleepFn = params.sleepFn ?? sleep;
  const latestResults = new Map<number, RelayPublishResult<TContext>>();
  let pending = params.attempts.map((attempt, index) => ({ attempt, index }));
  let attemptNumber = 1;

  while (pending.length > 0) {
    const settled = await Promise.allSettled(
      pending.map(({ attempt }) => attempt.publish()),
    );

    const retryable = pending.flatMap(({ attempt, index }, settledIndex) => {
      const result = settled[settledIndex];
      latestResults.set(index, { context: attempt.context, result });
      if (
        result.status === "rejected" &&
        isRetryablePublishError(result.reason) &&
        attemptNumber <= backoffMs.length
      ) {
        return [{ attempt, index }];
      }
      return [];
    });

    if (retryable.length === 0) {
      break;
    }

    const waitMs = backoffMs[attemptNumber - 1];
    params.onError?.(
      new Error(
        `Retrying ${retryable.length} relay publish(es) after attempt ${attemptNumber}/${backoffMs.length + 1}; waiting ${waitMs}ms`,
      ),
      "publish-retry",
    );
    await sleepFn(waitMs);
    pending = retryable;
    attemptNumber += 1;
  }

  return Array.from(latestResults.values());
}
