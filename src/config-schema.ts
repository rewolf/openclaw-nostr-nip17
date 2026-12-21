import { z } from "zod";

const allowFromEntry = z.union([z.string(), z.number()]);

/**
 * Fields that hold secrets. Mirrors `uiHints[...].sensitive` in `openclaw.plugin.json`
 * (`channelConfigs.nostr-nip17.uiHints`), which is what OpenClaw reads to redact the value in
 * config UIs and logs; a test keeps the two in sync. A private registry (not `z.globalRegistry`)
 * is used on purpose: global metadata is emitted into the generated JSON Schema as an unknown
 * keyword, which a strict validator could reject.
 */
const sensitiveFields = z.registry<{ sensitive: true }>();

/** Optional secret-valued string, registered as sensitive. */
const sensitiveString = () => z.string().optional().register(sensitiveFields, { sensitive: true });

/** Is this config field annotated as holding a secret? */
export function isSensitiveField(schema: z.ZodType): boolean {
  return sensitiveFields.get(schema)?.sensitive === true;
}

export const ReactionToggleSchema = z.object({
  receipt: z.boolean().optional(),
  onReplyStart: z.boolean().optional(),
  onToolStart: z.boolean().optional(),
  onPlanUpdate: z.boolean().optional(),
  onCompactionStart: z.boolean().optional(),
});

export const ThreadsSchema = z.object({
  enabled: z.boolean().optional(),
  inheritFromParent: z.boolean().optional(),
});

export const OutboundMediaSchema = z.object({
  /**
   * Shown to the agent when outbound media is not a public http(s) URL
   * (local paths, buffers, media:// refs, etc.). Use this to describe how
   * the agent should upload files and retry with a URL.
   */
  localMediaGuidance: z.string().optional(),
});

/** Publishing canvases (kind 1179) via the `publish_canvas` tool. */
export const CanvasConfigSchema = z.object({
  /** Fambox Sharing origin, e.g. https://sharing.fambox */
  sharingBaseUrl: z.string().optional(),
  /** Bearer for this agent's own Fambox identity (needs permission to upload shares). Sensitive. */
  sharingToken: sensitiveString(),
  /** Share owner id sent with uploads (Sharing derives ownership from the bearer). */
  sharingUserId: z.string().optional(),
  /** Recipient Nostr pubkey (hex or npub) → Fambox household username. */
  recipientUsers: z.record(z.string(), z.string()).optional(),
  /** Share lifetime in minutes (1-10080, default 10080 = 7 days). */
  ttlMinutes: z.number().int().min(1).max(10080).optional(),
  /**
   * Directory where canvases are staged and compiled. Default `<tmpdir>/openclaw-nostr-nip17-canvas-<uid>`.
   * Must be a real directory owned by the plugin's user with no group/other permission bits.
   */
  stagingDir: z.string().optional(),
  /**
   * Extra origins (e.g. https://sharing.fambox) the `rawResourceUrl` returned by Sharing may use.
   * The origin of `sharingBaseUrl` is always allowed; this list extends that, never replaces it.
   */
  allowedRawOrigins: z.array(z.string()).optional(),
  /**
   * Absolute directories `publish_canvas` `sourcePath` must lie inside (compared after `realpath`).
   * Unset: no restriction. Inline `source` is unaffected.
   */
  sourceRoots: z.array(z.string()).optional(),
});

/** Per-account config (also doubles as top-level base config). */
export const Nip17AccountConfigSchema = z.object({
  name: z.string().optional(),
  enabled: z.boolean().optional(),
  /** Nostr private key (nsec or 64-char hex). Sensitive. */
  privateKey: sensitiveString(),
  relays: z.array(z.string()).optional(),
  /**
   * Extra relays for kind-10050 publish/query. Omit for built-in public discovery relays.
   * Set to [] to use only `relays` (private relay mode — no public relay contact).
   */
  discoveryRelays: z.array(z.string()).optional(),
  dmPolicy: z.enum(["pairing", "allowlist", "open", "disabled"]).optional(),
  allowFrom: z.array(allowFromEntry).optional(),
  groupAllowFrom: z.array(allowFromEntry).optional(),
  reactionToggle: ReactionToggleSchema.optional(),
  threads: ThreadsSchema.optional(),
  outboundMedia: OutboundMediaSchema.optional(),
  canvas: CanvasConfigSchema.optional(),
});

export const Nip17ConfigSchema = Nip17AccountConfigSchema.extend({
  accounts: z.record(z.string(), Nip17AccountConfigSchema).optional(),
});

export type CanvasConfig = z.infer<typeof CanvasConfigSchema>;
export type Nip17AccountConfig = z.infer<typeof Nip17AccountConfigSchema>;
export type Nip17Config = z.infer<typeof Nip17ConfigSchema>;
