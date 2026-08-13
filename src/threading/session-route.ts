import { normalizeThreadId } from "./tags.js";

const THREAD_MARKER = ":thread:";

export function resolveNip17SessionKey(params: {
  baseSessionKey: string;
  threadId?: string;
}): string {
  const normalized = params.threadId ? normalizeThreadId(params.threadId) : undefined;
  if (!normalized) {
    return params.baseSessionKey;
  }
  return `${params.baseSessionKey}${THREAD_MARKER}${normalized}`;
}

export function extractThreadFromSessionKey(sessionKey: string): {
  baseSessionKey: string;
  threadId?: string;
} {
  const lower = sessionKey.toLowerCase();
  const markerIndex = lower.lastIndexOf(THREAD_MARKER);
  if (markerIndex === -1) {
    return { baseSessionKey: sessionKey, threadId: undefined };
  }

  const baseSessionKey = sessionKey.slice(0, markerIndex);
  const threadIdRaw = sessionKey.slice(markerIndex + THREAD_MARKER.length);
  const threadId = normalizeThreadId(threadIdRaw);
  return {
    baseSessionKey,
    ...(threadId ? { threadId } : {}),
  };
}
