import { type ChannelPlugin, DEFAULT_ACCOUNT_ID, buildChannelConfigSchema, formatPairingApproveHint } from "openclaw/plugin-sdk/core";
import {
  createChannelMessageAdapterFromOutbound,
  createReplyPrefixOptions,
} from "openclaw/plugin-sdk/channel-outbound";
import { collectStatusIssuesFromLastError, createDefaultChannelRuntimeState } from "openclaw/plugin-sdk/channel-status";
import {
  deleteActiveNip17Bus,
  resolveActiveBusForAccount,
  setActiveNip17Bus,
} from "./bus-registry.js";
import { buildNip17MessageToolHints } from "./agent-prompt.js";
import { nip17MessageActions } from "./message-actions.js";
import { nip17OutboundAdapter } from "./outbound.js";
import { Nip17ConfigSchema } from "./config-schema.js";
import { normalizePubkey, startNip17Bus } from "./nip17-bus.js";
import { buildInboundDispatchContext } from "./channel/inbound-dispatch.js";
import {
  createDeliveryFailureNotifier,
  createInboundReplyFn,
  createNostrDeliverHandler,
} from "./reply-delivery.js";
import { runWithSessionConflictRetry } from "./session-conflict-retry.js";
import { getNip17Runtime } from "./runtime.js";
import {
  listNip17AccountIds,
  resolveDefaultNip17AccountId,
  resolveNip17Account,
  type ResolvedNip17Account,
} from "./types.js";
import { prepareNonTextInboundMedia } from "./inbound-media-context.js";
import { buildReplyParentStructuredContext } from "./inbound-parent-context.js";
import { buildTranscriptionStructuredContext } from "./inbound-transcription-context.js";
import {
  createReactionFirer,
  createReplyReactionHooks,
  EVENT_EMOJI,
  pickThinking,
  RECEIPT_EMOJI,
} from "./reactions.js";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const nip17MessageAdapter = createChannelMessageAdapterFromOutbound({
  id: "nostr-nip17",
  outbound: nip17OutboundAdapter,
});

export const nip17Plugin: ChannelPlugin<ResolvedNip17Account> = {
  id: "nostr-nip17",
  meta: {
    id: "nostr-nip17",
    label: "Nostr (NIP-17)",
    selectionLabel: "Nostr (NIP-17)",
    docsPath: "/channels/nostr",
    docsLabel: "nostr-nip17",
    blurb: "Private DMs via Nostr relays (NIP-17 gift-wrapped)",
    order: 54,
  },
  capabilities: {
    chatTypes: ["direct"],
    media: true,
  },
  agentPrompt: {
    messageToolHints: ({ cfg, accountId }) =>
      buildNip17MessageToolHints({ cfg, accountId }),
  },
  reload: { configPrefixes: ["channels.nostr-nip17"] },
  configSchema: buildChannelConfigSchema(Nip17ConfigSchema),

  config: {
    listAccountIds: (cfg) => listNip17AccountIds(cfg),
    resolveAccount: (cfg, accountId) => resolveNip17Account({ cfg, accountId }),
    defaultAccountId: (cfg) => resolveDefaultNip17AccountId(cfg),
    isConfigured: (account) => account.configured,
    describeAccount: (account) => ({
      accountId: account.accountId,
      name: account.name,
      enabled: account.enabled,
      configured: account.configured,
      publicKey: account.publicKey,
    }),
    resolveAllowFrom: ({ cfg, accountId }) =>
      (resolveNip17Account({ cfg, accountId }).config.allowFrom ?? []).map(String),
    formatAllowFrom: ({ allowFrom }) =>
      allowFrom
        .map((e) => String(e).trim())
        .filter(Boolean)
        .map((e) => {
          if (e === "*") return "*";
          try { return normalizePubkey(e); } catch { return e; }
        })
        .filter(Boolean),
  },

  pairing: {
    idLabel: "nostrPubkey",
    normalizeAllowEntry: (entry) => {
      try { return normalizePubkey(entry.replace(/^nostr:/i, "")); } catch { return entry; }
    },
    notifyApproval: async ({ id, accountId }) => {
      const bus = resolveActiveBusForAccount(accountId);
      if (bus) await bus.sendDm(id, "Your pairing request has been approved!");
    },
  },

  security: {
    resolveDmPolicy: ({ account }) => ({
      policy: account.config.dmPolicy ?? "pairing",
      allowFrom: account.config.allowFrom ?? [],
      policyPath: "channels.nostr-nip17.dmPolicy",
      allowFromPath: "channels.nostr-nip17.allowFrom",
      approveHint: formatPairingApproveHint("nostr-nip17"),
      normalizeEntry: (raw) => {
        try { return normalizePubkey(raw.replace(/^nostr:/i, "").trim()); } catch { return raw.trim(); }
      },
    }),
  },

  messaging: {
    normalizeTarget: (target) => {
      const cleaned = target.replace(/^nostr:/i, "").trim();
      try { return normalizePubkey(cleaned); } catch { return cleaned; }
    },
    targetResolver: {
      looksLikeId: (input) => {
        const t = input.trim();
        return t.startsWith("npub1") || /^[0-9a-fA-F]{64}$/.test(t);
      },
      hint: "<npub|hex pubkey|nostr:npub...>",
    },
  },

  actions: nip17MessageActions,
  message: nip17MessageAdapter,
  outbound: nip17OutboundAdapter,

  status: {
    defaultRuntime: createDefaultChannelRuntimeState(DEFAULT_ACCOUNT_ID),
    collectStatusIssues: (accounts) => collectStatusIssuesFromLastError("nostr-nip17", accounts),
    buildChannelSummary: ({ snapshot }) => ({
      configured: snapshot.configured ?? false,
      publicKey: snapshot.publicKey ?? null,
      running: snapshot.running ?? false,
      lastStartAt: snapshot.lastStartAt ?? null,
      lastStopAt: snapshot.lastStopAt ?? null,
      lastError: snapshot.lastError ?? null,
    }),
    buildAccountSnapshot: ({ account, runtime }) => ({
      accountId: account.accountId,
      name: account.name,
      enabled: account.enabled,
      configured: account.configured,
      publicKey: account.publicKey,
      running: runtime?.running ?? false,
      lastStartAt: runtime?.lastStartAt ?? null,
      lastStopAt: runtime?.lastStopAt ?? null,
      lastError: runtime?.lastError ?? null,
      lastInboundAt: runtime?.lastInboundAt ?? null,
      lastOutboundAt: runtime?.lastOutboundAt ?? null,
    }),
  },

  gateway: {
    startAccount: async (ctx) => {
      const account = ctx.account;
      ctx.setStatus({
        accountId: account.accountId,
        publicKey: account.publicKey,
      });
      ctx.log?.info(`[${account.accountId}] Starting NIP-17 provider (pubkey: ${account.publicKey})`);

      if (!account.configured) throw new Error("NIP-17 private key not configured");

      const runtime = getNip17Runtime();

      const bus = await startNip17Bus({
        accountId: account.accountId,
        privateKey: account.privateKey,
        relays: account.relays,
        discoveryRelays: account.config.discoveryRelays,
        onMessage: async (senderPubkey, text, sendDm, media, failedMedia, messageKind, reactFn, parentContext, rumorMeta) => {
          const hasMedia = media && media.length > 0;
          const hasFailedMedia = failedMedia && failedMedia.length > 0;
          const mediaDesc = hasMedia ? ` with ${media.length} media attachment(s)` : "";
          ctx.log?.info(`[${account.accountId}] NIP-17 DM from ${senderPubkey}${mediaDesc}: ${text.slice(0, 50)}...`);

          // One helper for every reaction call site (receipt + onReplyStart +
          // event-driven). reactFn already reports failures via onError.
          const reactionFirer = createReactionFirer({
            toggles: account.config.reactionToggle,
            reactFn,
          });
          const replyReactionHooks = createReplyReactionHooks(
            reactionFirer,
            pickThinking,
            EVENT_EMOJI,
          );

          // Receipt: fires before any guard / model selection so the sender
          // sees something even when the reply pipeline short-circuits.
          reactionFirer.fireIfEnabled("receipt", RECEIPT_EMOJI);

          const cfg = runtime.config.current({ clone: true });

          // Resolve agent route for this channel
          let route = runtime.channel.routing.resolveAgentRoute({
            cfg,
            channel: "nostr-nip17",
            accountId: account.accountId,
            peer: { kind: "direct", id: senderPubkey },
          });

          const routing = buildInboundDispatchContext({
            route: {
              sessionKey: route.sessionKey,
              mainSessionKey: route.mainSessionKey,
            },
            rumorMeta,
            parentContext,
            threadsEnabled: account.config.threads?.enabled ?? true,
            inheritFromParent: account.config.threads?.inheritFromParent ?? true,
            onThreadWarning: (message) =>
              ctx.log?.warn?.(`[${account.accountId}] ${message}`),
          });

          route = {
            ...route,
            sessionKey: routing.sessionKey,
            lastRoutePolicy: routing.lastRoutePolicy,
          };

          const replyFn = createInboundReplyFn({
            sendDm,
            threadId: routing.threadId,
            subject: routing.subject,
            onError: (error, errorContext) => ctx.log?.error?.(`[${account.accountId}] ${errorContext}: ${error.message}`),
            errorContext: `reply to ${senderPubkey}`,
          });

          // Build inbound context with media attachments
          let enhancedBody = text;
          let mediaPaths: string[] = [];
          let mediaTypes: string[] = [];
          let untrustedStructuredContext: ReturnType<typeof prepareNonTextInboundMedia>["untrustedStructuredContext"];

          if (hasMedia) {
            for (let idx = 0; idx < media.length; idx++) {
              const m = media[idx];
              if (!m.mimeType?.startsWith("text/")) {
                continue;
              }

              const extension = m.mimeType ? `.${m.mimeType.split("/")[1]}` : "";
              const name = `attachment-${idx + 1}${extension}`;
              const base64Content = m.dataUrl.includes(",")
                ? m.dataUrl.split(",")[1]
                : m.dataUrl;

              try {
                const decoded = Buffer.from(base64Content, "base64").toString("utf8");
                enhancedBody += `\n\n[File: ${name}]\n${decoded}\n[End of file]`;
                ctx.log?.info?.(
                  `[${account.accountId}] Included text file content in body: ${decoded.length} chars`,
                );
              } catch (err) {
                ctx.log?.error?.(`[${account.accountId}] Failed to decode text attachment: ${err}`);
              }
            }
          }

          if (hasMedia || hasFailedMedia) {
            const stateDir = process.env.OPENCLAW_STATE_DIR || path.join(os.homedir(), ".openclaw");
            const tempDir = path.join(stateDir, "media", "nostr-nip17", Date.now().toString());
            const hasNonTextMedia = (media ?? []).some((item) => !item.mimeType?.startsWith("text/"));
            if (hasNonTextMedia) {
              fs.mkdirSync(tempDir, { recursive: true });
            }

            const prepared = prepareNonTextInboundMedia({
              media: media ?? [],
              busFailures: failedMedia ?? [],
              messageKind: messageKind ?? 14,
              writeFile: (filePath, data) => {
                fs.writeFileSync(filePath, data);
                ctx.log?.info?.(
                  `[${account.accountId}] Saved attachment to ${filePath} (${data.length} bytes)`,
                );
              },
              makeTempPath: (index, mimeType) => {
                const extension = mimeType ? `.${mimeType.split("/")[1]}` : "";
                return path.join(tempDir, `attachment-${index}${extension}`);
              },
            });

            mediaPaths = prepared.mediaPaths;
            mediaTypes = prepared.mediaTypes;
            untrustedStructuredContext = prepared.untrustedStructuredContext;

            for (const failure of prepared.failedMedia) {
              if (failure.stage === "save") {
                ctx.log?.error?.(
                  `[${account.accountId}] Failed to save attachment ${failure.index}: ${failure.error}`,
                );
              }
            }
          }

          const parentStructuredContext = buildReplyParentStructuredContext(parentContext);
          const transcriptionStructuredContext = buildTranscriptionStructuredContext(
            rumorMeta.tags,
          );
          const mergedStructuredContext = [
            ...(routing.threadStructuredContext ?? []),
            ...(transcriptionStructuredContext ?? []),
            ...(parentStructuredContext ?? []),
            ...(untrustedStructuredContext ?? []),
          ];
          const ctxPayload = runtime.channel.reply.finalizeInboundContext({
            Body: enhancedBody,
            RawBody: text,
            CommandBody: enhancedBody,
            From: `nostr:${senderPubkey}`,
            To: senderPubkey,
            SenderId: senderPubkey,
            SessionKey: routing.sessionKey,
            MessageThreadId: routing.messageThreadId,
            AccountId: account.accountId,
            ChatType: "direct",
            CommandAuthorized: true,
            Provider: "nostr-nip17",
            Surface: "nostr-nip17",
            OriginatingChannel: "nostr-nip17",
            MediaPaths: mediaPaths.length > 0 ? mediaPaths : undefined,
            MediaTypes: mediaTypes.length > 0 ? mediaTypes : undefined,
            UntrustedStructuredContext:
              mergedStructuredContext.length > 0 ? mergedStructuredContext : undefined,
          });

          // Build reply prefix options
          const { onModelSelected, ...prefixOptions } = createReplyPrefixOptions({
            cfg,
            agentId: route.agentId,
            channel: "nostr-nip17",
            accountId: account.accountId,
          });

          const notifyDeliveryFailure = createDeliveryFailureNotifier(replyFn);
          const deliver = createNostrDeliverHandler({
            replyFn,
            log: ctx.log,
            accountId: account.accountId,
            senderPubkey,
            localMediaGuidance: account.config.outboundMedia?.localMediaGuidance,
            // A reply may carry `[[expression:<mood>]]`; the plugin strips it
            // and publishes the kind-1178 mood rumor to this same peer.
            publishExpression: (expression) =>
              bus.sendExpression(senderPubkey, expression),
          });

          // Dispatch reply through the full pipeline.
          // dispatcherOptions: delivery + typing-side hooks (onReplyStart lives here).
          // replyOptions: agent-lifecycle hooks (tool/plan/compaction) and onModelSelected,
          // which the prefix template needs to interpolate {{model}} post-fallback.
          await runWithSessionConflictRetry({
            onRetry: (err) => ctx.log?.warn?.(`[${account.accountId}] ${err.message}`),
            run: async () => {
              await runtime.channel.reply.dispatchReplyWithBufferedBlockDispatcher({
                ctx: ctxPayload,
                cfg,
                dispatcherOptions: {
                  ...prefixOptions,
                  onReplyStart: replyReactionHooks.onReplyStart,
                  deliver,
                  onError: (err: unknown, info?: { kind?: string }) => {
                    const kind = info?.kind ?? "unknown";
                    ctx.log?.error?.(
                      `[${account.accountId}] NIP-17 dispatch error (${kind}): ${String(err)}`,
                    );
                    void notifyDeliveryFailure(err);
                  },
                },
                replyOptions: {
                  onModelSelected,
                  onToolStart: replyReactionHooks.onToolStart,
                  onPlanUpdate: replyReactionHooks.onPlanUpdate,
                  onCompactionStart: replyReactionHooks.onCompactionStart,
                },
              });
              // OpenClaw may end the turn with NO_REPLY and never call deliver(final).
              await deliver.flushHeldBlocks();
            },
          });
        },
        onError: (error, context) => {
          ctx.log?.error?.(`[${account.accountId}] NIP-17 error (${context}): ${error.message}`);
        },
        onConnect: (relay) => {
          ctx.log?.info?.(`[${account.accountId}] Connected to relay: ${relay}`);
        },
        onDisconnect: (relay) => {
          ctx.log?.warn?.(`[${account.accountId}] Disconnected from relay: ${relay}`);
        },
        onEose: (relays) => {
          ctx.log?.info?.(`[${account.accountId}] EOSE from: ${relays}`);
        },
      });

      setActiveNip17Bus(account.accountId, bus);
      ctx.log?.info(`[${account.accountId}] NIP-17 provider started on ${account.relays.length} relay(s)`);

      // Return a promise that stays pending until abort signal fires.
      // This keeps the channel "alive" from the framework's perspective.
      // Without this, the framework sees the resolved promise as "channel exited"
      // and triggers the auto-restart loop.
      return new Promise<{ stop: () => void }>((resolve) => {
        const abortHandler = () => {
          bus.close();
          deleteActiveNip17Bus(account.accountId);
          ctx.log?.info(`[${account.accountId}] NIP-17 provider stopped`);
          resolve({ stop: () => {} });
        };
        if (ctx.abortSignal?.aborted) {
          abortHandler();
        } else {
          ctx.abortSignal?.addEventListener("abort", abortHandler, { once: true });
        }
      });
    },
  },
};
