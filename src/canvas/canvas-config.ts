import os from "node:os";
import path from "node:path";
import type { CanvasConfig } from "../config-schema.js";
import type { CanvasRecipientUsers } from "./canvas-recipient.js";
import { MAX_SHARE_TTL_MINUTES } from "./sharing-upload.js";

export const DEFAULT_CANVAS_TTL_MINUTES = MAX_SHARE_TTL_MINUTES;
export const DEFAULT_CANVAS_SHARING_USER_ID = "agent";

export interface ResolvedCanvasSettings {
  sharingBaseUrl: string;
  sharingToken: string;
  sharingUserId: string;
  recipientUsers: CanvasRecipientUsers;
  ttlMinutes: number;
  stagingDir: string;
}

/**
 * Validate the optional `canvas` config block and apply defaults.
 * Fails closed with a message naming the exact missing key, so a misconfigured host
 * never reaches compile or upload.
 */
export function resolveCanvasSettings(
  config: CanvasConfig | undefined | null,
  options?: { accountId?: string },
): ResolvedCanvasSettings {
  const where = `channels.nostr-nip17${options?.accountId && options.accountId !== "default" ? `.accounts.${options.accountId}` : ""}.canvas`;
  const sharingBaseUrl = config?.sharingBaseUrl?.trim();
  if (!sharingBaseUrl) {
    throw new Error(`publish_canvas is not configured: set ${where}.sharingBaseUrl (e.g. https://sharing.fambox)`);
  }
  try {
    const parsed = new URL(sharingBaseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("not http(s)");
  } catch {
    throw new Error(`${where}.sharingBaseUrl must be an http(s) URL, got "${sharingBaseUrl}"`);
  }

  const sharingToken = config?.sharingToken?.trim();
  if (!sharingToken) {
    throw new Error(`publish_canvas is not configured: set ${where}.sharingToken (this agent's Fambox bearer)`);
  }

  const recipientUsers = config?.recipientUsers ?? {};
  if (Object.keys(recipientUsers).length === 0) {
    throw new Error(`publish_canvas is not configured: set ${where}.recipientUsers (pubkey → Fambox username)`);
  }

  return {
    sharingBaseUrl,
    sharingToken,
    sharingUserId: config?.sharingUserId?.trim() || DEFAULT_CANVAS_SHARING_USER_ID,
    recipientUsers,
    ttlMinutes: config?.ttlMinutes ?? DEFAULT_CANVAS_TTL_MINUTES,
    stagingDir: config?.stagingDir?.trim() || path.join(os.tmpdir(), "openclaw-nostr-nip17-canvas"),
  };
}
