import type { OpenClawConfig } from "openclaw/plugin-sdk/core";
import { resolveNip17Account } from "./types.js";

export const DEFAULT_OUTBOUND_MEDIA_HINTS = [
  "- Nostr (`nostr-nip17`) outbound attachments must be public `http(s)` URLs (kind-14 `imeta`). Local paths and `MEDIA:/local/...` are not deliverable to recipients.",
  "- Do not share confidential files. For non-sensitive files: upload with your `share-file-non-privately` skill (or equivalent), then attach with `message(media=<https-url>)` or a standalone `MEDIA:https://...` line — never a local filesystem path.",
] as const;

/**
 * Channel-specific message-tool hints injected into the agent system prompt
 * when the current runtime channel is `nostr-nip17`.
 */
export function buildNip17MessageToolHints(params: {
  cfg: OpenClawConfig;
  accountId?: string | null;
}): string[] {
  const account = resolveNip17Account({
    cfg: params.cfg,
    accountId: params.accountId,
  });
  const guidance = account.config.outboundMedia?.localMediaGuidance?.trim();
  if (!guidance) {
    return [...DEFAULT_OUTBOUND_MEDIA_HINTS];
  }
  return [...DEFAULT_OUTBOUND_MEDIA_HINTS, `- ${guidance}`];
}
