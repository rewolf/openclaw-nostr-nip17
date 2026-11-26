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

/**
 * Resolve the gift-wrap recipient for set_expression.
 * Preference: explicit `to` → session direct peer → sole allowFrom pubkey.
 */
export function resolveExpressionRecipient(params: {
  to?: unknown;
  sessionKey?: string | null;
  allowFrom?: readonly (string | number)[] | null;
}): string {
  if (typeof params.to === "string" && params.to.trim()) {
    return normalizePubkey(params.to);
  }

  const fromSession = extractDirectPeerFromSessionKey(params.sessionKey);
  if (fromSession) {
    return fromSession;
  }

  const candidates = (params.allowFrom ?? [])
    .map((entry) => String(entry).trim())
    .filter((entry) => entry && isValidPubkey(entry))
    .map((entry) => normalizePubkey(entry));

  const unique = [...new Set(candidates)];
  if (unique.length === 1) {
    return unique[0]!;
  }

  throw new Error(
    "set_expression requires `to` (npub/hex), a nostr-nip17 direct session peer, or exactly one allowFrom pubkey",
  );
}
