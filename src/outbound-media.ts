import {
  buildKind14ImetaTag,
  type Kind14ImetaAttachment,
} from "./kind14-imeta-tags.js";

const PUBLIC_HTTP_URL_RE = /^https?:\/\//i;

const EXTENSION_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
};

export class UnsupportedOutboundMediaError extends Error {
  readonly guidance?: string;

  constructor(message: string, guidance?: string) {
    super(message);
    this.name = "UnsupportedOutboundMediaError";
    this.guidance = guidance;
  }
}

export function stripAgentMediaPrefix(value: string): string {
  const trimmed = value.trim();
  if (/^media:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/^\s*MEDIA\s*:\s*/i, "").trim();
}

/**
 * Extract standalone `MEDIA:` lines from assistant text (legacy OpenClaw
 * attachment directives). Lines inside code fences are left alone.
 */
export function splitMediaDirectivesFromText(raw: string): {
  text: string;
  mediaUrls: string[];
} {
  const trimmedRaw = raw.trimEnd();
  if (!trimmedRaw.trim()) {
    return { text: "", mediaUrls: [] };
  }

  const mediaUrls: string[] = [];
  const keptLines: string[] = [];
  let inFence = false;

  for (const line of trimmedRaw.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      keptLines.push(line);
      continue;
    }
    if (inFence) {
      keptLines.push(line);
      continue;
    }

    const trimmedStart = line.trimStart();
    if (!/^MEDIA\s*:/i.test(trimmedStart)) {
      keptLines.push(line);
      continue;
    }

    const afterPrefix = stripAgentMediaPrefix(trimmedStart);
    if (!afterPrefix) {
      keptLines.push(line);
      continue;
    }

    // One MEDIA line may list multiple space-separated URLs/paths.
    for (const part of afterPrefix.split(/\s+/).filter(Boolean)) {
      mediaUrls.push(part);
    }
  }

  return {
    text: keptLines.join("\n").trimEnd(),
    mediaUrls,
  };
}

/** Prefer multi-attachment fields, then legacy single fields. */
export function collectPayloadMediaUrls(payload: {
  mediaUrls?: readonly (string | null | undefined)[] | null;
  mediaUrl?: string | null;
  mediaPath?: string | null;
}): string[] {
  const fromList = (payload.mediaUrls ?? [])
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter(Boolean);
  if (fromList.length > 0) {
    return fromList;
  }
  for (const single of [payload.mediaUrl, payload.mediaPath]) {
    const trimmed = typeof single === "string" ? single.trim() : "";
    if (trimmed) {
      return [trimmed];
    }
  }
  return [];
}

/**
 * Normalize a deliverable reply: merge structured media fields with any
 * leftover standalone `MEDIA:` lines in text, and strip those lines from
 * the caption that will be sent.
 */
export function normalizeOutboundReplyMedia(payload: {
  text?: string | null;
  mediaUrls?: readonly (string | null | undefined)[] | null;
  mediaUrl?: string | null;
  mediaPath?: string | null;
}): { text: string; mediaUrls: string[] } {
  const split = splitMediaDirectivesFromText(payload.text ?? "");
  const seen = new Set<string>();
  const mediaUrls: string[] = [];
  for (const value of [
    ...collectPayloadMediaUrls(payload),
    ...split.mediaUrls,
  ]) {
    const normalized = stripAgentMediaPrefix(value);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    mediaUrls.push(normalized);
  }
  return { text: split.text, mediaUrls };
}

export function buildOutboundKind14ImetaAttachments(
  mediaUrls: readonly string[],
  localMediaGuidance?: string,
): Kind14ImetaAttachment[] {
  return mediaUrls.map((mediaUrl) =>
    buildOutboundKind14ImetaAttachment(mediaUrl, localMediaGuidance),
  );
}

/** True when the value is a public http(s) URL suitable for kind-14 imeta. */
export function isPublicHttpMediaUrl(value: string): boolean {
  const normalized = stripAgentMediaPrefix(value);
  return Boolean(normalized) && PUBLIC_HTTP_URL_RE.test(normalized);
}

export function buildUnsupportedLocalMediaMessage(guidance?: string): string {
  const base =
    "nostr-nip17 does not support local or inline media attachments. Outbound media must be a public http(s) URL (kind-14 imeta).";
  const trimmedGuidance = guidance?.trim();
  if (!trimmedGuidance) {
    return base;
  }
  return `${base}\n\n${trimmedGuidance}`;
}

export function assertPublicHttpMediaUrl(params: {
  mediaUrl: string;
  localMediaGuidance?: string;
}): string {
  const normalized = stripAgentMediaPrefix(params.mediaUrl);
  if (!normalized) {
    throw new UnsupportedOutboundMediaError(
      buildUnsupportedLocalMediaMessage(params.localMediaGuidance),
      params.localMediaGuidance,
    );
  }
  if (!isPublicHttpMediaUrl(normalized)) {
    throw new UnsupportedOutboundMediaError(
      buildUnsupportedLocalMediaMessage(params.localMediaGuidance),
      params.localMediaGuidance,
    );
  }
  return normalized;
}

export function inferMimeTypeFromPublicUrl(url: string): string | undefined {
  const withoutQuery = url.split(/[?#]/, 1)[0] ?? url;
  const dot = withoutQuery.lastIndexOf(".");
  if (dot === -1) {
    return undefined;
  }
  const ext = withoutQuery.slice(dot).toLowerCase();
  return EXTENSION_MIME[ext];
}

export function buildOutboundKind14ImetaAttachment(
  mediaUrl: string,
  localMediaGuidance?: string,
): Kind14ImetaAttachment {
  const url = assertPublicHttpMediaUrl({ mediaUrl, localMediaGuidance });
  const mimeType = inferMimeTypeFromPublicUrl(url);
  return mimeType ? { url, mimeType } : { url };
}

export function buildOutboundKind14ImetaTags(mediaUrl: string): string[][] {
  return [buildKind14ImetaTag(buildOutboundKind14ImetaAttachment(mediaUrl))];
}
