import { resolveExpressionRecipient } from "../expression-peer.js";
import { isValidPubkey, normalizePubkey, pubkeyToNpub } from "../nip17-bus.js";

/** Host-side map: Nostr pubkey (hex or npub) → Fambox household username. */
export type CanvasRecipientUsers = Readonly<Record<string, string>>;

export interface ResolvedCanvasRecipient {
  /** 64-char lowercase hex pubkey the kind-1179 wrap is addressed to. */
  pubkey: string;
  /** Fambox household username that may open the private share. */
  username: string;
}

/** Re-key the configured map by normalized hex pubkey, skipping (and reporting) bad entries. */
export function normalizeRecipientUsers(users: CanvasRecipientUsers | null | undefined): Map<string, string> {
  const normalized = new Map<string, string>();
  for (const [key, username] of Object.entries(users ?? {})) {
    if (!isValidPubkey(key)) {
      throw new Error(`canvas.recipientUsers key "${key}" is not a valid npub or hex pubkey`);
    }
    const name = typeof username === "string" ? username.trim() : "";
    if (!name) {
      throw new Error(`canvas.recipientUsers entry for ${key} has an empty Fambox username`);
    }
    const hex = normalizePubkey(key);
    const existing = normalized.get(hex);
    if (existing !== undefined && existing !== name) {
      throw new Error(
        `canvas.recipientUsers maps ${pubkeyToNpub(hex)} twice (as npub and hex) to different usernames ` +
          `("${existing}" and "${name}"); keep one entry`,
      );
    }
    normalized.set(hex, name);
  }
  return normalized;
}

/**
 * Look up the Fambox username for a recipient pubkey. Fails closed: an unmapped pubkey is an
 * error, never a guess, because the username decides who can open the private share.
 */
export function resolveCanvasUsername(
  pubkey: string,
  users: CanvasRecipientUsers | null | undefined,
): string {
  const hex = normalizePubkey(pubkey);
  const username = normalizeRecipientUsers(users).get(hex);
  if (!username) {
    throw new Error(
      `No Fambox username configured for ${pubkeyToNpub(hex)}; add it to canvas.recipientUsers (pubkey → username)`,
    );
  }
  return username;
}

/**
 * Resolve both the wrap recipient and the Fambox username.
 * Pubkey preference matches set_expression (explicit `to` → session peer → sole allowFrom),
 * with the sole `recipientUsers` entry as the last-resort fallback.
 */
export function resolveCanvasRecipient(params: {
  to?: unknown;
  sessionKey?: string | null;
  allowFrom?: readonly (string | number)[] | null;
  recipientUsers?: CanvasRecipientUsers | null;
}): ResolvedCanvasRecipient {
  const mapped = normalizeRecipientUsers(params.recipientUsers);
  const pubkey = resolveExpressionRecipient({
    to: params.to,
    sessionKey: params.sessionKey,
    allowFrom: params.allowFrom,
    fallbackPubkeys: mapped.size === 1 ? [...mapped.keys()] : undefined,
    toolName: "publish_canvas",
  });
  return { pubkey, username: resolveCanvasUsername(pubkey, params.recipientUsers) };
}
