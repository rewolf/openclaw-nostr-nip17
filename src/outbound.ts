import { DEFAULT_ACCOUNT_ID } from "openclaw/plugin-sdk/core";
import type { ChannelOutboundAdapter } from "openclaw/plugin-sdk/channel-contract";
import { ensureActiveBus } from "./bus-registry.js";
import { normalizePubkey } from "./nip17-bus.js";
import {
  buildOutboundKind14ImetaAttachment,
  UnsupportedOutboundMediaError,
} from "./outbound-media.js";
import { getNip17Runtime } from "./runtime.js";
import { resolveNip17Account } from "./types.js";

export const nip17OutboundAdapter: ChannelOutboundAdapter = {
  deliveryMode: "direct",
  textChunkLimit: 4000,
  deliveryCapabilities: {
    durableFinal: {
      text: true,
      media: true,
      messageSendingHooks: true,
    },
  },
  sendText: async ({ to, text, accountId, threadId }) => {
    const core = getNip17Runtime();
    const aid = accountId ?? DEFAULT_ACCOUNT_ID;
    const bus = await ensureActiveBus(aid);
    const tableMode = core.channel.text.resolveMarkdownTableMode({
      cfg: core.config.current({ clone: true }),
      channel: "nostr-nip17",
      accountId: aid,
    });
    const message = core.channel.text.convertMarkdownTables(text ?? "", tableMode);
    const normalizedTo = normalizePubkey(to);
    await bus.sendDm(normalizedTo, message, {
      ...(threadId != null && String(threadId).trim()
        ? { threadId: String(threadId).trim() }
        : {}),
    });
    return {
      channel: "nostr-nip17" as const,
      to: normalizedTo,
      messageId: `nostr-nip17-${Date.now()}`,
    };
  },
  sendMedia: async ({ to, text, mediaUrl, accountId, threadId }) => {
    const core = getNip17Runtime();
    const aid = accountId ?? DEFAULT_ACCOUNT_ID;
    const account = resolveNip17Account({
      cfg: core.config.current({ clone: true }),
      accountId: aid,
    });
    const localMediaGuidance = account.config.outboundMedia?.localMediaGuidance;
    const bus = await ensureActiveBus(aid);
    const normalizedTo = normalizePubkey(to);

    const threadOptions =
      threadId != null && String(threadId).trim()
        ? { threadId: String(threadId).trim() }
        : {};

    if (!mediaUrl?.trim()) {
      if (!text?.trim()) {
        throw new UnsupportedOutboundMediaError(
          "nostr-nip17 sendMedia requires a public http(s) media URL or caption text.",
          localMediaGuidance,
        );
      }
      await bus.sendDm(normalizedTo, text, threadOptions);
      return {
        channel: "nostr-nip17" as const,
        to: normalizedTo,
        messageId: `nostr-nip17-${Date.now()}`,
      };
    }

    const imetaAttachment = buildOutboundKind14ImetaAttachment(mediaUrl, localMediaGuidance);
    await bus.sendDm(normalizedTo, text ?? "", {
      imetaAttachments: [imetaAttachment],
      ...threadOptions,
    });
    return {
      channel: "nostr-nip17" as const,
      to: normalizedTo,
      messageId: `nostr-nip17-${Date.now()}`,
    };
  },
};
