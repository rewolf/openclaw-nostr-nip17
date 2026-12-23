import type { Kind14ImetaAttachment } from "./kind14-imeta-tags.js";
import {
  buildOutboundKind14ImetaAttachments,
  normalizeOutboundReplyMedia,
} from "./outbound-media.js";
import {
  extractExpressionDirectives,
  isKnownExpression,
} from "./expression-directive.js";

export function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

export type InboundReplyFn = (
  responseText: string,
  options?: InboundSendDmOptions,
) => Promise<void>;

export type InboundSendDmOptions = {
  threadId?: string;
  subject?: string;
  imetaAttachments?: readonly Kind14ImetaAttachment[];
};

export function createInboundReplyFn(params: {
  sendDm: (text: string, options?: InboundSendDmOptions) => Promise<void>;
  threadId?: string;
  subject?: string;
  onError?: (error: Error, context: string) => void;
  errorContext: string;
}): InboundReplyFn {
  return async (responseText: string, options?: InboundSendDmOptions): Promise<void> => {
    try {
      await params.sendDm(responseText, {
        ...(params.threadId ? { threadId: params.threadId } : {}),
        ...(params.subject ? { subject: params.subject } : {}),
        ...options,
      });
    } catch (err) {
      const error = toError(err);
      params.onError?.(error, params.errorContext);
      throw error;
    }
  };
}

export type ReplyLifecycleKind = "final" | "block" | "tool";

/** OpenClaw silent-final token; a turn that ends with this is not a user reply. */
export const SILENT_REPLY_TOKEN = "NO_REPLY";

export type DeliverPayload = {
  text?: string;
  mediaUrl?: string;
  mediaUrls?: string[];
  /** Legacy alias some OpenClaw paths still use. */
  mediaPath?: string;
};

export type NormalizedDeliverChunk = {
  text: string;
  mediaUrls: string[];
};

export type NostrDeliverHandler = ((
  payload: DeliverPayload,
  info: { kind: ReplyLifecycleKind },
) => Promise<void>) & {
  /** Send held mid-turn blocks if no user-visible final went out. */
  flushHeldBlocks: () => Promise<void>;
};

export type DeliverLog = {
  info?: (message: string) => void;
  error?: (message: string) => void;
};

export const DELIVERY_FAILURE_NOTICE =
  "Could not deliver my last reply. Please try again or check relay connectivity.";

export function formatDeliveryFailureNotice(): string {
  return DELIVERY_FAILURE_NOTICE;
}

/** Best-effort user notice when outbound delivery fails; at most once per inbound turn. */
export function createDeliveryFailureNotifier(
  replyFn: InboundReplyFn,
): (err: unknown) => Promise<void> {
  let latched = false;
  let inFlight = false;

  return async (_err: unknown): Promise<void> => {
    if (latched || inFlight) return;
    inFlight = true;
    try {
      await replyFn(formatDeliveryFailureNotice());
      latched = true;
    } catch {
      // Notice uses the same transport; if it fails, avoid loops and retries.
      latched = true;
    } finally {
      inFlight = false;
    }
  };
}

export function isSilentDeliverText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length === 0 || trimmed === SILENT_REPLY_TOKEN;
}

export function isSilentDeliverChunk(chunk: NormalizedDeliverChunk): boolean {
  return isSilentDeliverText(chunk.text) && chunk.mediaUrls.length === 0;
}

/** Join held blocks into one caption; drop consecutive duplicate text. */
export function mergeHeldDeliverChunks(
  chunks: readonly NormalizedDeliverChunk[],
): NormalizedDeliverChunk {
  const texts: string[] = [];
  const mediaUrls: string[] = [];
  const seenMedia = new Set<string>();

  for (const chunk of chunks) {
    const text = chunk.text.trim();
    if (text && text !== texts[texts.length - 1]) {
      texts.push(text);
    }
    for (const url of chunk.mediaUrls) {
      if (seenMedia.has(url)) continue;
      seenMedia.add(url);
      mediaUrls.push(url);
    }
  }

  return { text: texts.join("\n\n"), mediaUrls };
}

export function createNostrDeliverHandler(params: {
  replyFn: InboundReplyFn;
  log?: DeliverLog;
  accountId: string;
  senderPubkey: string;
  localMediaGuidance?: string;
  onDeliveryError?: (error: Error, info: { kind: ReplyLifecycleKind }) => void;
  /**
   * Publish a mood extracted from a reply (the `[[expression:x]]` directive).
   * Best-effort: a rejection is logged and never blocks the DM.
   */
  publishExpression?: (expression: string) => Promise<unknown>;
}): NostrDeliverHandler {
  const held: NormalizedDeliverChunk[] = [];
  let sentVisibleReply = false;

  const send = async (
    chunk: NormalizedDeliverChunk,
    kind: ReplyLifecycleKind | "held-blocks",
  ): Promise<void> => {
    const hasText = Boolean(chunk.text.trim());
    const hasMedia = chunk.mediaUrls.length > 0;
    if (!hasText && !hasMedia) return;

    try {
      const imetaAttachments = hasMedia
        ? buildOutboundKind14ImetaAttachments(
            chunk.mediaUrls,
            params.localMediaGuidance,
          )
        : undefined;

      await params.replyFn(chunk.text, {
        ...(imetaAttachments ? { imetaAttachments } : {}),
      });
      sentVisibleReply = true;
      params.log?.info?.(
        `[${params.accountId}] NIP-17 reply sent (${kind}` +
          `${hasMedia ? `, ${chunk.mediaUrls.length} media` : ""}) to ${params.senderPubkey.slice(0, 8)}…`,
      );
    } catch (err) {
      const error = toError(err);
      params.log?.error?.(
        `[${params.accountId}] NIP-17 reply failed (${kind}) to ${params.senderPubkey.slice(0, 8)}…: ${error.message}`,
      );
      const errorKind: ReplyLifecycleKind =
        kind === "held-blocks" ? "final" : kind;
      params.onDeliveryError?.(error, { kind: errorKind });
      throw error;
    }
  };

  const flushHeldBlocks = async (): Promise<void> => {
    if (sentVisibleReply || held.length === 0) {
      held.length = 0;
      return;
    }
    const merged = mergeHeldDeliverChunks(held);
    held.length = 0;

    // Held blocks can carry a directive too (a reply streamed as a block and
    // then ended without a visible final). Strip and publish the same way the
    // final path does, so the marker never reaches the DM.
    const extracted = extractExpressionDirectives(merged.text);
    if (extracted.expression !== undefined) {
      await publishExpressionDirective(extracted.expression);
    }
    await send({ ...merged, text: extracted.text }, "held-blocks");
  };

  /**
   * Publish a mood pulled from a reply directive. Unknown vocabulary values
   * are dropped (the publish boundary would coerce them to `neutral` anyway).
   */
  const publishExpressionDirective = async (expression: string): Promise<void> => {
    if (!params.publishExpression) return;
    if (!isKnownExpression(expression)) {
      params.log?.info?.(
        `[${params.accountId}] expression directive ignored (unknown mood "${expression}")`,
      );
      return;
    }
    try {
      await params.publishExpression(expression);
    } catch (err) {
      params.log?.error?.(
        `[${params.accountId}] expression directive publish failed: ${toError(err).message}`,
      );
    }
  };

  const deliver: NostrDeliverHandler = async (payload, info) => {
    if (info.kind === "tool") {
      params.log?.info?.(
        `[${params.accountId}] NIP-17 skipped tool progress to ${params.senderPubkey.slice(0, 8)}…`,
      );
      return;
    }

    const normalized = normalizeOutboundReplyMedia(payload);

    if (info.kind === "block") {
      if (isSilentDeliverChunk(normalized)) return;
      held.push(normalized);
      return;
    }

    if (!isSilentDeliverChunk(normalized)) {
      held.length = 0;

      // A directive (`[[expression:x]]`) annotates a reply; it is never a
      // message on its own. Work out what the turn says once the directive
      // is taken out, then publish the mood and deliver what remains.
      const extracted = extractExpressionDirectives(normalized.text);
      const bodyText = extracted.text;
      const hasMedia = normalized.mediaUrls.length > 0;
      const bodyIsSilent = !hasMedia && isSilentDeliverText(bodyText);

      // NO_REPLY (with or without a directive) stays silent: no mood, no DM.
      if (bodyIsSilent && bodyText.trim() === SILENT_REPLY_TOKEN) {
        await flushHeldBlocks();
        return;
      }

      if (extracted.expression !== undefined) {
        await publishExpressionDirective(extracted.expression);
      }

      // An empty body that carried only the directive publishes the mood and
      // sends no DM. An empty body with no directive was already silent.
      if (bodyIsSilent) {
        await flushHeldBlocks();
        return;
      }

      await send({ ...normalized, text: bodyText }, "final");
      return;
    }

    await flushHeldBlocks();
  };

  deliver.flushHeldBlocks = flushHeldBlocks;
  return deliver;
}
