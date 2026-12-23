import type { OpenClawConfig } from "openclaw/plugin-sdk/core";
import { resolveNip17Account } from "./types.js";

export const DEFAULT_OUTBOUND_MEDIA_HINTS = [
  "- Nostr (`nostr-nip17`) outbound attachments must be public `http(s)` URLs (kind-14 `imeta`). Local paths and `MEDIA:/local/...` are not deliverable to recipients.",
  "- Do not share confidential files. For non-sensitive files: upload with your `share-file-non-privately` skill (or equivalent), then attach with `message(media=<https-url>)` or a standalone `MEDIA:https://...` line — never a local filesystem path.",
] as const;

export const EXPRESSION_DIRECTIVE_HINT =
  "- Mood: append a `[[expression:<mood>]]` marker on its own line when your emotional state changes (use one of: neutral, happy, thinking, focused, curious, amused, concerned, sleepy). The plugin strips it before sending and publishes it to the peer's Face panel; it never appears in the chat. Omit it when the mood is unchanged. `set_expression` remains available for explicit out-of-band changes." as const;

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
    return [...DEFAULT_OUTBOUND_MEDIA_HINTS, EXPRESSION_DIRECTIVE_HINT];
  }
  return [...DEFAULT_OUTBOUND_MEDIA_HINTS, EXPRESSION_DIRECTIVE_HINT, `- ${guidance}`];
}
