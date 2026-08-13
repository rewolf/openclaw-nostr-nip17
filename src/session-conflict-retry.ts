import { toError } from "./reply-delivery.js";

// OpenClaw's reply pipeline reads the session snapshot outside the store write
// lock and only retries a stale-snapshot commit once, instantly. When another
// writer touches the same session entry in that window (e.g. a heartbeat turn on
// the same peer, or a concurrent DM) initialization throws
// "reply session initialization conflicted" and the message is dropped.
//
// The conflict is raised before any model call or delivery, so re-running the
// dispatch is side-effect free (no risk of double-sending). A short staggered
// backoff lets the competing writer finish before we retry.
export const SESSION_CONFLICT_RETRY_BACKOFF_MS = [300, 900, 2000, 4000] as const;

type SleepFn = (ms: number) => Promise<void>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isSessionInitConflictError(error: unknown): boolean {
  return toError(error)
    .message.toLowerCase()
    .includes("session initialization conflicted");
}

/**
 * Runs a reply dispatch, retrying only on session-init conflicts. Any other
 * error propagates immediately so genuine failures are not masked.
 */
export async function runWithSessionConflictRetry<T>(params: {
  run: () => Promise<T>;
  onRetry?: (error: Error, context: string) => void;
  backoffMs?: readonly number[];
  sleepFn?: SleepFn;
}): Promise<T> {
  const backoffMs = params.backoffMs ?? SESSION_CONFLICT_RETRY_BACKOFF_MS;
  const sleepFn = params.sleepFn ?? sleep;

  for (let attempt = 0; ; attempt += 1) {
    try {
      return await params.run();
    } catch (err) {
      if (!isSessionInitConflictError(err) || attempt >= backoffMs.length) {
        throw err;
      }
      const waitMs = backoffMs[attempt];
      params.onRetry?.(
        new Error(
          `Reply session init conflict; retrying (attempt ${attempt + 1}/${backoffMs.length}) after ${waitMs}ms`,
        ),
        "session-conflict-retry",
      );
      await sleepFn(waitMs);
    }
  }
}
