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
