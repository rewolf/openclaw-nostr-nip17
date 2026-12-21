import path from "node:path";
import type { CanvasConfig } from "../config-schema.js";
import type { CanvasRecipientUsers } from "./canvas-recipient.js";
import { normalizeAllowedOrigin } from "./raw-url-origin.js";
import { defaultStagingDir } from "./staging-root.js";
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
  /** Normalized extra origins `rawResourceUrl` may use, in addition to the `sharingBaseUrl` origin. */
  allowedRawOrigins: string[];
  /** Absolute dirs a `sourcePath` must lie inside; `undefined` = unrestricted. */
  sourceRoots?: string[];
}

function resolveSourceRoots(roots: string[] | undefined, where: string): string[] | undefined {
  if (roots === undefined) return undefined;
  return roots.map((root) => {
    const trimmed = root.trim();
    if (!path.isAbsolute(trimmed)) {
      throw new Error(`${where}.sourceRoots entry "${root}" must be an absolute directory path`);
    }
    return path.resolve(trimmed);
  });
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
    stagingDir: config?.stagingDir?.trim() || defaultStagingDir(),
    allowedRawOrigins: [...new Set((config?.allowedRawOrigins ?? []).map((origin) => normalizeAllowedOrigin(origin, where)))],
    sourceRoots: resolveSourceRoots(config?.sourceRoots, where),
  };
}
