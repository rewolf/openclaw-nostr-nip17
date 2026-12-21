import { isValidPubkey, normalizePubkey } from "./nip17-bus.js";

const DIRECT_PEER_RE = /nostr-nip17:direct:([0-9a-fA-F]{64})/i;

/**
 * Extract the human peer hex pubkey from a nostr-nip17 direct session key.
 * Example: `agent:main:nostr-nip17:direct:<64hex>` (optional `:thread:` suffix).
 */
export function extractDirectPeerFromSessionKey(sessionKey: string | undefined | null): string | undefined {
  if (!sessionKey) return undefined;
  const match = DIRECT_PEER_RE.exec(sessionKey);
  return match?.[1]?.toLowerCase();
}

function uniquePubkeys(entries: readonly (string | number)[] | null | undefined): string[] {
  const candidates = (entries ?? [])
    .map((entry) => String(entry).trim())
    .filter((entry) => entry && isValidPubkey(entry))
    .map((entry) => normalizePubkey(entry));
  return [...new Set(candidates)];
}

/**
 * Resolve the gift-wrap recipient for a send-only agent tool (set_expression, publish_canvas).
 * Preference: explicit `to` → session direct peer → sole allowFrom pubkey → sole `fallbackPubkeys` entry.
 */
export function resolveExpressionRecipient(params: {
  to?: unknown;
  sessionKey?: string | null;
  allowFrom?: readonly (string | number)[] | null;
  /** Last resort when allowFrom is not a single pubkey (e.g. the sole canvas recipient mapping). */
  fallbackPubkeys?: readonly string[] | null;
  /** Tool name used in the error message. */
  toolName?: string;
}): string {
  if (typeof params.to === "string" && params.to.trim()) {
    return normalizePubkey(params.to);
  }

  const fromSession = extractDirectPeerFromSessionKey(params.sessionKey);
  if (fromSession) {
    return fromSession;
  }

  const fromAllowFrom = uniquePubkeys(params.allowFrom);
  if (fromAllowFrom.length === 1) {
    return fromAllowFrom[0]!;
  }

  const fromFallback = uniquePubkeys(params.fallbackPubkeys);
  if (fromFallback.length === 1) {
    return fromFallback[0]!;
  }

  throw new Error(
    `${params.toolName ?? "set_expression"} requires \`to\` (npub/hex), a nostr-nip17 direct session peer, or exactly one allowFrom pubkey`,
  );
}
