export interface Kind14ImetaAttachment {
  url: string;
  mimeType?: string;
  blurhash?: string;
  size?: number;
  dimensions?: { width: number; height: number };
  sha256?: string;
}

export function parseKind14ImetaTags(tags: string[][]): Kind14ImetaAttachment[] {
  const attachments: Kind14ImetaAttachment[] = [];

  for (const tag of tags) {
    if (tag[0] !== "imeta") continue;

    const attachment: Kind14ImetaAttachment = { url: "" };

    for (let i = 1; i < tag.length; i++) {
      const part = tag[i];
      if (part.startsWith("url ")) {
        attachment.url = part.slice(4).trim();
      } else if (part.startsWith("m ")) {
        attachment.mimeType = part.slice(2).trim();
      } else if (part.startsWith("blurhash ")) {
        attachment.blurhash = part.slice(9).trim();
      } else if (part.startsWith("size ")) {
        const size = parseInt(part.slice(5).trim(), 10);
        if (!Number.isNaN(size)) {
          attachment.size = size;
        }
      } else if (part.startsWith("dim ")) {
        const dims = part.slice(4).trim().split("x");
        if (dims.length === 2) {
          const width = parseInt(dims[0], 10);
          const height = parseInt(dims[1], 10);
          if (!Number.isNaN(width) && !Number.isNaN(height)) {
            attachment.dimensions = { width, height };
          }
        }
      } else if (part.startsWith("x ")) {
        attachment.sha256 = part.slice(2).trim().toLowerCase();
      }
    }

    if (attachment.url) {
      attachments.push(attachment);
    }
  }

  return attachments;
}

/** Build a single NIP-92 imeta tag for kind-14 outbound media. */
export function buildKind14ImetaTag(attachment: Kind14ImetaAttachment): string[] {
  const parts = [`url ${attachment.url.trim()}`];
  if (attachment.mimeType?.trim()) {
    parts.push(`m ${attachment.mimeType.trim()}`);
  }
  if (attachment.blurhash?.trim()) {
    parts.push(`blurhash ${attachment.blurhash.trim()}`);
  }
  if (attachment.size !== undefined && Number.isFinite(attachment.size)) {
    parts.push(`size ${attachment.size}`);
  }
  if (attachment.dimensions) {
    parts.push(`dim ${attachment.dimensions.width}x${attachment.dimensions.height}`);
  }
  if (attachment.sha256?.trim()) {
    parts.push(`x ${attachment.sha256.trim().toLowerCase()}`);
  }
  return ["imeta", ...parts];
}

export function buildKind14ImetaTags(attachments: readonly Kind14ImetaAttachment[]): string[][] {
  return attachments.map((attachment) => buildKind14ImetaTag(attachment));
}
