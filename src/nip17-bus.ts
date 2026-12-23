import {
  SimplePool,
  getPublicKey,
  finalizeEvent,
  nip19,
  type Event,
} from "nostr-tools";
import {
  unwrapEvent,
  createRumor,
  createSeal,
  createWrap,
} from "nostr-tools/nip59";
import {
  readNostrBusState,
  writeNostrBusState,
  computeSinceTimestamp,
} from "./state-store.js";
import { getRecipientDmRelays } from "./relay-cache.js";
import {
  isConfiguredRelaysOnly,
  publishDiscoveryRelays,
} from "./discovery-relays.js";
import type { DecryptedMedia, FailedMediaAttachment } from "./inbound-media-context.js";
import { processKind14ImetaAttachments, processKind15FileAttachment } from "./inbound-media-processing.js";
import { parseKind14ImetaTags, type Kind14ImetaAttachment } from "./kind14-imeta-tags.js";
import { fetchKind14ImetaMedia } from "./kind14-imeta-media.js";
import { deriveConversationKey } from "./media-handler.js";
import {
  parseKind15Tags,
  fetchAndDecryptKind15File,
  type Kind15FileMetadata,
} from "./kind15-handler.js";
import { toError } from "./reply-delivery.js";
import { buildDmRumorTags } from "./threading/build-rumor-tags.js";
import type { InboundRumorMeta } from "./threading/types.js";
import { assertPublishSucceeded, type PublishAttemptResult } from "./publish-results.js";
import { createRumorCache } from "./rumor-cache.js";
import {
  eventToRumorRecord,
  parseParentEventId,
  resolveParentRumor,
  type ParentContext,
} from "./inbound-parent-context.js";
import { retryRelayPublishes } from "./publish-retry.js";
import { buildExpressionRumorTemplate } from "./expression-rumor.js";
import {
  extractExpressionDirectives,
  isKnownExpression,
} from "./expression-directive.js";
import type { CanvasRumorTemplate } from "./canvas/canvas-rumor.js";

export const DEFAULT_RELAYS = ["wss://relay.damus.io", "wss://nos.lol"];

export interface WrappedPublishResult {
  rumorId: string;
  wrapId: string;
}

export { DEFAULT_PUBLISH_DISCOVERY_RELAYS as DEFAULT_DISCOVERY_RELAYS } from "./discovery-relays.js";

// NIP-59 gift wraps use randomized timestamps up to 2 days in the past,
// so we need a much wider lookback window than normal
const STARTUP_LOOKBACK_SEC = 2 * 24 * 60 * 60; // 2 days
const MAX_PERSISTED_EVENT_IDS = 5000;
const STATE_PERSIST_DEBOUNCE_MS = 5000;

// ============================================================================
// Types
// ============================================================================

export type { DecryptedMedia, FailedMediaAttachment } from "./inbound-media-context.js";
export type { ParentContext } from "./inbound-parent-context.js";
export type { InboundRumorMeta } from "./threading/types.js";

export interface Nip17BusOptions {
  privateKey: string;
  relays?: string[];
  accountId?: string;
  /**
   * Publish a fresh kind:10050 (NIP-17 DM relay list) on bus startup so
   * senders can find which relays this bot is listening on. Defaults to
   * `true`. The plugin previously only *read* recipients' kind:10050; without
   * publishing the bot's own, the events bit-rot over weeks and DMs become
   * silently undeliverable for clients that can't find a matching relay list.
   */
  publishRelayList?: boolean;
  /**
   * Where to publish the kind:10050 in addition to the bot's own relays.
   * Defaults to DEFAULT_DISCOVERY_RELAYS. Set to `[]` to publish only to the
   * bot's own configured relays.
   */
  discoveryRelays?: string[];
  onMessage: (
    senderPubkey: string,
    text: string,
    sendDm: (text: string, options?: Nip17SendDmOptions) => Promise<void>,
    media: DecryptedMedia[] | undefined,
    failedMedia: FailedMediaAttachment[] | undefined,
    messageKind: 14 | 15 | undefined,
    react: (emoji: string) => Promise<void>,
    parentContext: ParentContext | undefined,
    rumorMeta: InboundRumorMeta,
  ) => Promise<void>;
  onError?: (error: Error, context: string) => void;
  onConnect?: (relay: string) => void;
  onDisconnect?: (relay: string) => void;
  onEose?: (relay: string) => void;
}

export interface Nip17SendDmOptions {
  imetaAttachments?: readonly Kind14ImetaAttachment[];
  threadId?: string;
  subject?: string;
}

export interface Nip17BusHandle {
  close: () => void;
  publicKey: string;
  sendDm: (toPubkey: string, text: string, options?: Nip17SendDmOptions) => Promise<void>;
  sendReaction: (toPubkey: string, rumorId: string, emoji: string) => Promise<void>;
  sendExpression: (
    toPubkey: string,
    expression: string,
  ) => Promise<WrappedPublishResult & { expression: string; coerced: boolean }>;
  /** Gift-wrap and publish a prebuilt kind-1179 canvas pointer rumor (see canvas/canvas-rumor.ts). */
  sendCanvas: (toPubkey: string, template: CanvasRumorTemplate) => Promise<WrappedPublishResult>;
}

// ============================================================================
// Key Utilities
// ============================================================================

export function validatePrivateKey(key: string): Uint8Array {
  const trimmed = key.trim();
  if (trimmed.startsWith("nsec1")) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type !== "nsec") throw new Error("Invalid nsec key");
    return decoded.data as Uint8Array;
  }
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed))
    throw new Error("Private key must be 64 hex chars or nsec format");
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export function getPublicKeyFromPrivate(privateKey: string): string {
  return getPublicKey(validatePrivateKey(privateKey));
}

export function normalizePubkey(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith("npub1")) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type !== "npub") throw new Error("Invalid npub key");
    // nostr-tools may return hex string or Uint8Array depending on version.
    if (typeof decoded.data === "string") {
      if (!/^[0-9a-fA-F]{64}$/.test(decoded.data)) {
        throw new Error("Invalid npub key payload");
      }
      return decoded.data.toLowerCase();
    }
    return Array.from(decoded.data as Uint8Array)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed))
    throw new Error("Pubkey must be 64 hex chars or npub format");
  return trimmed.toLowerCase();
}

export function pubkeyToNpub(hexPubkey: string): string {
  return nip19.npubEncode(normalizePubkey(hexPubkey));
}

export function isValidPubkey(input: string): boolean {
  if (typeof input !== "string") return false;
  const trimmed = input.trim();
  if (trimmed.startsWith("npub1")) {
    try { nip19.decode(trimmed); return true; } catch { return false; }
  }
  return /^[0-9a-fA-F]{64}$/.test(trimmed);
}

// ============================================================================
// Publish own kind:10050 (NIP-17 DM relay list)
// ============================================================================

/**
 * Sign and publish this bot's kind:10050 to a wide set of relays so senders
 * can find which relays the bot is listening on.
 *
 * kind:10050 is a NIP-09 replaceable event — re-publishing on every bus
 * startup just bumps `created_at` and harmlessly replaces any prior copy.
 *
 * Per-relay failures are logged via onError but do not throw: this is a
 * best-effort broadcast. Some relays (chat-only HAVENs, signup-required
 * relays) will always reject these events; that's fine as long as enough
 * other relays accept them.
 */
async function publishOwnRelayList(
  pool: SimplePool,
  sk: Uint8Array,
  pk: string,
  ownRelays: string[],
  discoveryRelays: string[],
  onError?: (error: Error, context: string) => void,
): Promise<void> {
  const event = finalizeEvent(
    {
      kind: 10050,
      created_at: Math.floor(Date.now() / 1000),
      tags: ownRelays.map((r) => ["relay", r]),
      content: "",
    },
    sk,
  );

  // Union of discovery + own relays, deduplicated by normalized URL.
  const normalize = (u: string) => u.replace(/\/+$/, "").toLowerCase();
  const seen = new Set<string>();
  const targets: string[] = [];
  for (const r of [...discoveryRelays, ...ownRelays]) {
    const key = normalize(r);
    if (!seen.has(key)) {
      seen.add(key);
      targets.push(r);
    }
  }

  if (targets.length === 0) return;

  const results = await retryRelayPublishes({
    attempts: targets.map((relay) => ({
      context: relay,
      publish: async () => {
        await publishEventToRelay(pool, relay, event);
      },
    })),
    onError,
  });
  const failures: string[] = [];
  results.forEach(({ context: relay, result }) => {
    if (result.status === "rejected") {
      failures.push(`${relay}: ${(result.reason as Error)?.message ?? result.reason}`);
    }
  });
  if (failures.length > 0 && failures.length === targets.length) {
    onError?.(
      new Error(`kind:10050 publish failed on all ${targets.length} relays for ${pk.slice(0, 12)}…: ${failures.join("; ")}`),
      "publish-relay-list",
    );
  } else if (failures.length > 0) {
    // Partial success is normal; log at info-level via onError with a non-fatal context.
    onError?.(
      new Error(`kind:10050 published to ${targets.length - failures.length}/${targets.length} relays (${failures.length} rejections expected for chat-only/signup relays)`),
      "publish-relay-list-partial",
    );
  }
}

// ============================================================================
// Main Bus - NIP-17 Gift-Wrapped DMs
// ============================================================================

// ============================================================================
// Module-level dedup — survives across bus restarts / multiple startAccount calls
// ============================================================================
const globalSeen = new Set<string>();
const GLOBAL_SEEN_MAX = 20000;

function globalDedup(key: string): boolean {
  if (globalSeen.has(key)) return true; // already seen
  globalSeen.add(key);
  // Trim oldest entries when too large
  if (globalSeen.size > GLOBAL_SEEN_MAX) {
    const toDelete = globalSeen.size - Math.floor(GLOBAL_SEEN_MAX * 0.8);
    let deleted = 0;
    for (const id of globalSeen) {
      if (deleted >= toDelete) break;
      globalSeen.delete(id);
      deleted++;
    }
  }
  return false;
}

export async function startNip17Bus(options: Nip17BusOptions): Promise<Nip17BusHandle> {
  const {
    privateKey,
    relays = DEFAULT_RELAYS,
    publishRelayList = true,
    discoveryRelays: discoveryRelaysOption,
    onMessage,
    onError,
    onEose,
  } = options;

  const discoveryRelays = publishDiscoveryRelays(discoveryRelaysOption);

  const sk = validatePrivateKey(privateKey);
  const pk = getPublicKey(sk);

  // NIP-42: automatically sign AUTH challenges, but ONLY for relays in our config.
  // We don't want to hand signed auth events to arbitrary relays.
  const normalizeRelayUrl = (url: string) => url.replace(/\/+$/, "").toLowerCase();
  const trustedRelays = new Set(relays.map(normalizeRelayUrl));

  // enablePing: keeps WebSockets alive with 29s heartbeats and surfaces silent
  //   TCP deaths as clean onclose events so the reconnect path below fires.
  //   Without this, idle relays (nos.lol, damus, primal) silently drop the
  //   socket after a few minutes and the bot stops receiving DMs without ever
  //   knowing anything went wrong — no onclose, no reconnect, just deafness.
  // enableReconnect: lets the underlying AbstractRelay resubscribe by itself
  //   after transient drops so re-auth + re-REQ happen automatically.
  const pool = new SimplePool({
    enablePing: true,
    enableReconnect: true,
    automaticallyAuth: (url: string) => {
      if (!trustedRelays.has(normalizeRelayUrl(url))) return undefined;
      return (authEvent: any) => finalizeEvent(authEvent, sk);
    },
  } as any);
  const accountId = options.accountId ?? pk.slice(0, 16);
  const gatewayStartedAt = Math.floor(Date.now() / 1000);
  const rumorCache = createRumorCache();
  await rumorCache.load(accountId);

  // State persistence
  const state = await readNostrBusState({ accountId });
  const baseSince = computeSinceTimestamp(state, gatewayStartedAt);
  const since = Math.max(0, baseSince - STARTUP_LOOKBACK_SEC);

  if (state?.recentEventIds?.length) {
    for (const id of state.recentEventIds) globalDedup(`gw:${id}`);
  }

  // On restart, don't replay old backlog. Only process rumors that arrived
  // within a short grace window before this gateway started. Anything older
  // is considered "seen" even if we never responded — prevents the flood of
  // old messages being replayed after an update/restart.
  const RESTART_GRACE_SEC = 10 * 60; // 10 minutes
  const savedLastRumorAt = state?.lastRumorAt ?? 0;
  const minLastRumorAt = gatewayStartedAt - RESTART_GRACE_SEC;
  const effectiveLastRumorAt = Math.max(savedLastRumorAt, minLastRumorAt);

  await writeNostrBusState({
    accountId,
    lastProcessedAt: state?.lastProcessedAt ?? gatewayStartedAt,
    gatewayStartedAt,
    recentEventIds: state?.recentEventIds ?? [],
    lastRumorAt: effectiveLastRumorAt,
  });

  let lastProcessedAt = state?.lastProcessedAt ?? gatewayStartedAt;
  let lastRumorAt = effectiveLastRumorAt;
  let recentEventIds = (state?.recentEventIds ?? []).slice(-MAX_PERSISTED_EVENT_IDS);

  function persistStateNow(): void {
    writeNostrBusState({
      accountId,
      lastProcessedAt,
      gatewayStartedAt,
      recentEventIds,
      lastRumorAt,
    }).catch((err) => onError?.(err as Error, "persist state"));
  }

  function scheduleStatePersist(eventCreatedAt: number, eventId: string): void {
    lastProcessedAt = Math.max(lastProcessedAt, eventCreatedAt);
    recentEventIds.push(eventId);
    if (recentEventIds.length > MAX_PERSISTED_EVENT_IDS)
      recentEventIds = recentEventIds.slice(-MAX_PERSISTED_EVENT_IDS);
    // Write immediately to survive restarts — dedup correctness > disk IO savings
    persistStateNow();
  }

  // inflight removed — using module-level globalDedup instead

  // Handle incoming gift-wrapped events (kind 1059)
  async function handleEvent(event: Event): Promise<void> {
    try {
      // Dedupe at gift-wrap level (module-global, survives restarts)
      if (globalDedup(`gw:${event.id}`)) return;

      // Kind 1059 = gift wrap
      if (event.kind !== 1059) return;

      // Unwrap: gift wrap → rumor (unwrapEvent handles the full chain)
      let rumor: Event;
      try {
        rumor = unwrapEvent(event, sk) as unknown as Event;
      } catch (err) {
        onError?.(err as Error, `unwrap gift wrap ${event.id}`);
        return;
      }

      // Handle kind 14 (chat messages) and kind 15 (file attachments)
      if (rumor.kind !== 14 && rumor.kind !== 15) return;

      rumorCache.put(eventToRumorRecord(rumor));

      // Dedupe by rumor ID (same rumor arrives in different gift wraps from each relay).
      const rumorId = rumor.id ? `rumor:${rumor.id}` : `rumor:${rumor.pubkey}:${rumor.created_at}:${rumor.content?.slice(0, 32)}`;
      if (globalDedup(rumorId)) return;

      // Skip our own messages
      if (rumor.pubkey === pk) return;

      // Skip rumors we've already seen — only process newer than last known rumor timestamp
      if (lastRumorAt > 0 && rumor.created_at <= lastRumorAt) return;

      // Already marked in globalDedup above

      const senderPubkey = rumor.pubkey;
      const text = rumor.content;

      const senderSendDm = (text: string, options?: Nip17SendDmOptions): Promise<void> =>
        sendNip17Dm(
          pool,
          sk,
          senderPubkey,
          text,
          relays,
          trustedRelays,
          discoveryRelaysOption,
          rumorCache,
          onError,
          options,
        );

      // Create reaction function — targets this rumor (NIP-25 + ["k", "14"]),
      // wrapped to prevent unhandled rejections
      const reactFn = async (emoji: string): Promise<void> => {
        try {
          await sendNip17Reaction(
            pool,
            sk,
            senderPubkey,
            rumor.id,
            emoji,
            relays,
            trustedRelays,
            discoveryRelaysOption,
            rumorCache,
            onError,
          );
        } catch (err) {
          onError?.(err as Error, `react ${emoji} to ${senderPubkey}`);
        }
      };

      // Parse and decrypt media attachments (if any)
      let decryptedMedia: DecryptedMedia[] | undefined;
      let failedMedia: FailedMediaAttachment[] | undefined;
      let messageKind: 14 | 15 | undefined;
      
      if (rumor.kind === 15) {
        messageKind = 15;
        const metadata = parseKind15Tags(rumor.tags || []);
        if (metadata) {
          metadata.url = rumor.content;
        }
        const result = await processKind15FileAttachment({
          metadata,
          fetchAndDecrypt: fetchAndDecryptKind15File,
          onError,
        });
        decryptedMedia = result.succeeded.length > 0 ? result.succeeded : undefined;
        failedMedia = result.failed.length > 0 ? result.failed : undefined;
      } else {
        // Kind 14: imeta tags (NIP-92 public URLs or NIP-44 encrypted blobs)
        const mediaAttachments = parseKind14ImetaTags(rumor.tags || []);
        if (mediaAttachments.length > 0) {
          messageKind = 14;
          const result = await processKind14ImetaAttachments({
            attachments: mediaAttachments,
            fetchKind14Media: fetchKind14ImetaMedia,
            deriveKey: () => deriveConversationKey(sk, senderPubkey),
            onError,
          });
          decryptedMedia = result.succeeded.length > 0 ? result.succeeded : undefined;
          failedMedia = result.failed.length > 0 ? result.failed : undefined;
        }
      }

      const parentId = parseParentEventId(rumor.tags);
      const parentContext = parentId
        ? await resolveParentRumor({
            parentId,
            cache: rumorCache,
            pool,
            sk,
            pk,
            relays,
            discoveryRelays: discoveryRelaysOption,
            startupLookbackSec: STARTUP_LOOKBACK_SEC,
            onError,
          })
        : undefined;

      await onMessage(
        senderPubkey,
        text,
        senderSendDm,
        decryptedMedia,
        failedMedia,
        messageKind,
        reactFn,
        parentContext,
        {
          tags: rumor.tags ?? [],
          rumorId: rumor.id,
        },
      );
      lastRumorAt = Math.max(lastRumorAt, rumor.created_at);
      scheduleStatePersist(event.created_at, event.id);
    } catch (err) {
      onError?.(err as Error, `event ${event.id}`);
    } finally {
      // cleanup handled by globalDedup
    }
  }

  // Subscribe to kind 1059 (gift wraps) addressed to us
  // Use since set to 2 days ago to catch NIP-59 randomized timestamps
  let closed = false;
  let reconnectAttempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  // Safety-net: even with pings enabled, force a full close+resubscribe every
  // REFRESH_INTERVAL_MS so nothing can silently drift for more than this window.
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  const REFRESH_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

  // NIP-42 auth signer for subscription-level auth-required retries
  const authSigner = (authEvent: any) => finalizeEvent(authEvent, sk);

  function subscribe() {
    const subSince = Math.max(0, Math.floor(Date.now() / 1000) - STARTUP_LOOKBACK_SEC);
    return pool.subscribeMany(
      relays,
      { kinds: [1059], "#p": [pk], since: subSince } as any,
      {
        onauth: authSigner,
        onevent: (event) => { handleEvent(event).catch((err) => onError?.(err as Error, `unhandled in handleEvent ${event.id}`)); },
        oneose: () => {
          reconnectAttempts = 0; // reset backoff on successful EOSE
          onEose?.(relays.join(", "));
        },
        onclose: (reason) => {
          options.onDisconnect?.(relays.join(", "));
          onError?.(new Error(`Subscription closed: ${reason}`), "subscription");
          if (!closed) {
            const delay = Math.min(5000 * Math.pow(2, reconnectAttempts), 5 * 60 * 1000);
            reconnectAttempts++;
            onError?.(new Error(`Reconnecting in ${delay / 1000}s (attempt ${reconnectAttempts})`), "reconnect");
            reconnectTimer = setTimeout(() => {
              if (!closed) {
                activeSub = subscribe();
              }
            }, delay);
          }
        },
      },
    );
  }

  let activeSub = subscribe();

  // Fire-and-forget publish of our own kind:10050 so senders can find us.
  // Replaceable, so each restart just refreshes; no harm in re-running.
  if (publishRelayList) {
    publishOwnRelayList(pool, sk, pk, relays, discoveryRelays, onError).catch(
      (err) => onError?.(err as Error, "publish-relay-list"),
    );
  }

  function scheduleRefresh(): void {
    if (closed) return;
    refreshTimer = setTimeout(() => {
      if (closed) return;
      try {
        onError?.(new Error(`Periodic subscription refresh (every ${REFRESH_INTERVAL_MS / 60000}min)`), "refresh");
        // Closing the old sub triggers onclose → reconnect path, which will
        // rebuild activeSub via subscribe(). We avoid calling subscribe()
        // directly here to keep a single source of truth for sub creation.
        activeSub.close();
      } catch (err) {
        onError?.(err as Error, "refresh-close");
      } finally {
        scheduleRefresh();
      }
    }, REFRESH_INTERVAL_MS);
    // Don't let the refresh timer keep the process alive on its own.
    if (typeof (refreshTimer as any)?.unref === "function") (refreshTimer as any).unref();
  }
  scheduleRefresh();

  const sendDm = async (
    toPubkey: string,
    text: string,
    options?: Nip17SendDmOptions,
  ): Promise<void> => {
    // Catch-all for the `[[expression:<mood>]]` reply directive: whatever path
    // produced this DM (deliver handler, outbound adapter, message tool), the
    // marker is stripped and the mood published to the same recipient. The
    // deliver handler already strips, so a clean text is a no-op here.
    let cleanText = text;
    if (typeof text === "string" && text.includes("[[")) {
      const extracted = extractExpressionDirectives(text);
      if (extracted.expression !== undefined) {
        cleanText = extracted.text;
        if (isKnownExpression(extracted.expression)) {
          try {
            await sendNip17Expression(
              pool,
              sk,
              toPubkey,
              extracted.expression,
              relays,
              trustedRelays,
              discoveryRelaysOption,
              rumorCache,
              onError,
            );
          } catch (err) {
            onError?.(toError(err), "expression directive publish");
          }
        } else {
          onError?.(
            new Error(`expression directive ignored (unknown mood "${extracted.expression}")`),
            "expression directive",
          );
        }
      }
    }

    await sendNip17Dm(
      pool,
      sk,
      toPubkey,
      cleanText,
      relays,
      trustedRelays,
      discoveryRelaysOption,
      rumorCache,
      onError,
      options,
    );
  };

  const sendReaction = async (toPubkey: string, rumorId: string, emoji: string): Promise<void> => {
    await sendNip17Reaction(
      pool,
      sk,
      toPubkey,
      rumorId,
      emoji,
      relays,
      trustedRelays,
      discoveryRelaysOption,
      rumorCache,
      onError,
    );
  };

  const sendExpression = async (
    toPubkey: string,
    expression: string,
  ): Promise<WrappedPublishResult & { expression: string; coerced: boolean }> => {
    return sendNip17Expression(
      pool,
      sk,
      toPubkey,
      expression,
      relays,
      trustedRelays,
      discoveryRelaysOption,
      rumorCache,
      onError,
    );
  };

  const sendCanvas = async (
    toPubkey: string,
    template: CanvasRumorTemplate,
  ): Promise<WrappedPublishResult> => {
    return publishWrappedRumor(
      pool,
      sk,
      normalizePubkey(toPubkey),
      template,
      relays,
      trustedRelays,
      discoveryRelaysOption,
      rumorCache,
      onError,
    );
  };

  return {
    close: () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (refreshTimer) clearTimeout(refreshTimer);
      activeSub.close();
      persistStateNow();
      rumorCache.flush().catch((err) => onError?.(err as Error, "flush rumor cache"));
    },
    publicKey: pk,
    sendDm,
    sendReaction,
    sendExpression,
    sendCanvas,
  };
}

// ============================================================================
// Publish NIP-17 wrapped rumors
// ============================================================================

async function publishWrappedRumor(
  pool: SimplePool,
  sk: Uint8Array,
  toPubkey: string,
  rumorTemplate: { kind: number; content: string; tags: string[][]; created_at?: number },
  relays: string[],
  trustedRelays: Set<string>,
  discoveryRelaysOption: string[] | undefined,
  rumorCache: ReturnType<typeof createRumorCache>,
  onError?: (error: Error, context: string) => void,
): Promise<WrappedPublishResult> {
  const pk = getPublicKey(sk);

  // NIP-42 auth signer — only signs for relays in our config to prevent privacy leaks.
  // The auth event contains the relay URL, so a rogue relay could learn our pubkey
  // if we blindly sign for any relay that challenges us.
  const onauth = (authEvent: any) => {
    const relayTag = authEvent.tags?.find((t: string[]) => t[0] === "relay");
    const relayUrl = relayTag?.[1] ?? "";
    if (!trustedRelays.has(relayUrl.replace(/\/+$/, "").toLowerCase())) {
      throw new Error(`Refusing to auth against untrusted relay: ${relayUrl}`);
    }
    return finalizeEvent(authEvent, sk);
  };

  let allRelays = relays;
  if (!isConfiguredRelaysOnly(discoveryRelaysOption)) {
    // Look up the recipient's DM relays (kind 10050) and merge with ours.
    const recipientDmRelays = await getRecipientDmRelays(pool, toPubkey, relays, {
      discoveryRelays: discoveryRelaysOption,
      onError,
    });
    const normalizeUrl = (u: string) => u.replace(/\/+$/, "").toLowerCase();
    const ourRelaySet = new Set(relays.map(normalizeUrl));
    const extraRelays = recipientDmRelays.filter((r) => !ourRelaySet.has(normalizeUrl(r)));
    allRelays = [...relays, ...extraRelays];

    if (extraRelays.length > 0) {
      onError?.(new Error(`Adding recipient DM relays: ${extraRelays.join(", ")}`), "recipient-relays");
    }
  }

  const event = {
    ...rumorTemplate,
    created_at: rumorTemplate.created_at ?? Math.floor(Date.now() / 1000),
  };

  // Manual NIP-59: rumor → seal → wrap
  // createWrap already signs with an ephemeral key — do NOT re-sign with sk
  const rumor = createRumor(event, sk);
  rumorCache.put(eventToRumorRecord(rumor));
  const sealRecipient = createSeal(rumor, sk, toPubkey);
  const wrapForRecipient = createWrap(sealRecipient, toPubkey);

  const sealSelf = createSeal(rumor, sk, pk);
  const wrapForSelf = createWrap(sealSelf, pk);

  // Publish recipient's wrap to all relays (ours + theirs)
  // Publish our self-copy wrap to only our relays
  // Pass onauth so publishes retry after NIP-42 auth challenges (only for trusted relays)
  const publishAttempts = [
    ...allRelays.map((relay) => ({
      context: { kind: "recipient" as const, relay },
      publish: async () => {
        await publishEventToRelay(pool, relay, wrapForRecipient as any, { onauth });
      },
    })),
    ...relays.map((relay) => ({
      context: { kind: "self" as const, relay },
      publish: async () => {
        await publishEventToRelay(pool, relay, wrapForSelf as any, { onauth });
      },
    })),
  ];

  if (publishAttempts.length === 0) {
    throw new Error("No publish attempts were started for the wrapped rumor");
  }

  const retried = await retryRelayPublishes({
    attempts: publishAttempts,
    onError,
  });
  const results: PublishAttemptResult[] = retried.map(({ context, result }) => ({
    kind: context.kind,
    relay: context.relay,
    result,
  }));

  try {
    assertPublishSucceeded(results);
  } catch (err) {
    onError?.(toError(err), "publish");
    throw err;
  }

  return {
    rumorId: rumor.id,
    wrapId: wrapForRecipient.id,
  };
}

async function publishEventToRelay(
  pool: SimplePool,
  relay: string,
  event: Event,
  options?: { onauth?: (authEvent: any) => any },
): Promise<void> {
  try {
    const publishPromises = pool.publish([relay], event as any, options).filter(
      (promise): promise is Promise<unknown> => Boolean(promise && typeof promise.catch === "function"),
    );
    if (publishPromises.length === 0) {
      throw new Error(`No publish promises were started for ${relay}`);
    }
    const settled = await Promise.allSettled(publishPromises);
    const failures = settled.flatMap((result) =>
      result.status === "rejected" ? [toError(result.reason).message] : [],
    );
    if (failures.length > 0) {
      throw new Error(failures.join("; "));
    }
  } catch (error) {
    throw toError(error);
  }
}

async function sendNip17Dm(
  pool: SimplePool,
  sk: Uint8Array,
  toPubkey: string,
  text: string,
  relays: string[],
  trustedRelays: Set<string>,
  discoveryRelaysOption: string[] | undefined,
  rumorCache: ReturnType<typeof createRumorCache>,
  onError?: (error: Error, context: string) => void,
  options?: Nip17SendDmOptions,
): Promise<void> {
  const tags = buildDmRumorTags({
    peerPubkey: toPubkey,
    threadId: options?.threadId,
    subject: options?.subject,
    imeta: options?.imetaAttachments,
  });
  await publishWrappedRumor(
    pool,
    sk,
    toPubkey,
    { kind: 14, content: text, tags },
    relays,
    trustedRelays,
    discoveryRelaysOption,
    rumorCache,
    onError,
  );
}

// NIP-25 reaction wrapped per NIP-17. The ["k", "14"] tag tells clients the
// reaction targets a kind:14 chat message; the ["e", rumorId] points at it.
async function sendNip17Reaction(
  pool: SimplePool,
  sk: Uint8Array,
  toPubkey: string,
  rumorId: string,
  emoji: string,
  relays: string[],
  trustedRelays: Set<string>,
  discoveryRelaysOption: string[] | undefined,
  rumorCache: ReturnType<typeof createRumorCache>,
  onError?: (error: Error, context: string) => void,
): Promise<void> {
  await publishWrappedRumor(
    pool,
    sk,
    toPubkey,
    {
      kind: 7,
      content: emoji,
      tags: [["e", rumorId], ["p", toPubkey], ["k", "14"]],
    },
    relays,
    trustedRelays,
    discoveryRelaysOption,
    rumorCache,
    onError,
  );
}

async function sendNip17Expression(
  pool: SimplePool,
  sk: Uint8Array,
  toPubkey: string,
  expression: string,
  relays: string[],
  trustedRelays: Set<string>,
  discoveryRelaysOption: string[] | undefined,
  rumorCache: ReturnType<typeof createRumorCache>,
  onError?: (error: Error, context: string) => void,
): Promise<WrappedPublishResult & { expression: string; coerced: boolean }> {
  const recipient = normalizePubkey(toPubkey);
  const { template, expression: normalized, coerced } = buildExpressionRumorTemplate({
    expression,
    recipientPubkey: recipient,
  });
  const published = await publishWrappedRumor(
    pool,
    sk,
    recipient,
    template,
    relays,
    trustedRelays,
    discoveryRelaysOption,
    rumorCache,
    onError,
  );
  return {
    ...published,
    expression: normalized,
    coerced,
  };
}
