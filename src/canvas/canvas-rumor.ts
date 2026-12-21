import { normalizePubkey } from "../nip17-bus.js";
import { normalizeThreadId } from "../threading/tags.js";
import { normalizeCanvasId } from "./canvas-id.js";

/** Inner kind for a canvas pointer rumor (bundle lives on Fambox Sharing, not the relay). */
export const CANVAS_KIND = 1179;

/** Bundle format identifier: TSX compiled to CommonJS, react + SDK provided by the host. */
export const CANVAS_FORMAT = "tsx-cjs-v1";

export interface CanvasRumorTemplate {
  kind: typeof CANVAS_KIND;
  content: string;
  tags: string[][];
  created_at: number;
}

export interface CanvasRumorParams {
  /** Recipient pubkey as hex or npub; normalized to lowercase hex. */
  recipientPubkey: string;
  canvasId: string;
  title: string;
  /** `rawResourceUrl` returned by Fambox Sharing. */
  url: string;
  /** SHA-256 hex of the exact compiled `.canvas.js` bytes. */
  sha256: string;
  /** Optional short plain-text summary shown with the canvas. */
  summary?: string;
  /** Optional unix-seconds expiry (matches the share expiry). */
  expirationSec?: number;
  threadId?: string;
  /** Optional rumor id this canvas answers. */
  parentRumorId?: string;
  createdAtSec?: number;
}

const HEX64 = /^[0-9a-f]{64}$/;
export const MAX_CANVAS_TITLE_LENGTH = 120;
export const MAX_CANVAS_SUMMARY_LENGTH = 500;

function requireHex64(label: string, value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!HEX64.test(normalized)) {
    throw new Error(`Canvas ${label} must be 64-char hex`);
  }
  return normalized;
}

function requireHttpUrl(value: string): string {
  const trimmed = value.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Canvas url is not a valid URL: ${trimmed}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Canvas url must be http(s), got ${parsed.protocol}`);
  }
  return trimmed;
}

/** Trim and validate the display title (also used up front so bad input never costs an upload). */
export function normalizeCanvasTitle(value: unknown): string {
  const title = typeof value === "string" ? value.trim() : "";
  if (!title) {
    throw new Error("Canvas title is required");
  }
  if (title.length > MAX_CANVAS_TITLE_LENGTH) {
    throw new Error(`Canvas title must be at most ${MAX_CANVAS_TITLE_LENGTH} characters`);
  }
  return title;
}

/** Trim and validate the optional plain-text summary (rumor `content`). */
export function normalizeCanvasSummary(value: unknown): string {
  const summary = typeof value === "string" ? value.trim() : "";
  if (summary.length > MAX_CANVAS_SUMMARY_LENGTH) {
    throw new Error(`Canvas summary must be at most ${MAX_CANVAS_SUMMARY_LENGTH} characters`);
  }
  return summary;
}

/**
 * Build inner kind-1179 rumor fields for gift-wrap publish.
 * `created_at` is wall-clock seconds so chat LWW can trust it (outer wraps stay randomized).
 */
export function buildCanvasRumorTemplate(params: CanvasRumorParams): CanvasRumorTemplate {
  const recipient = normalizePubkey(params.recipientPubkey);
  const canvasId = normalizeCanvasId(params.canvasId);
  const title = normalizeCanvasTitle(params.title);
  const summary = normalizeCanvasSummary(params.summary);

  const tags: string[][] = [
    ["p", recipient],
    ["d", canvasId],
    ["title", title],
    ["url", requireHttpUrl(params.url)],
    ["x", requireHex64("sha256", params.sha256)],
    ["format", CANVAS_FORMAT],
  ];

  if (params.expirationSec !== undefined) {
    if (!Number.isInteger(params.expirationSec) || params.expirationSec <= 0) {
      throw new Error("Canvas expiration must be a positive integer of unix seconds");
    }
    tags.push(["expiration", String(params.expirationSec)]);
  }

  if (params.threadId !== undefined) {
    const threadId = normalizeThreadId(params.threadId);
    if (!threadId) {
      throw new Error("Canvas threadId must be a UUID");
    }
    tags.push(["thread", threadId]);
  }

  if (params.parentRumorId !== undefined) {
    tags.push(["e", requireHex64("parent rumor id", params.parentRumorId)]);
  }

  return {
    kind: CANVAS_KIND,
    content: summary,
    tags,
    created_at: params.createdAtSec ?? Math.floor(Date.now() / 1000),
  };
}
