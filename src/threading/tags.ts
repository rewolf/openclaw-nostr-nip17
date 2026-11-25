const UUID_HYPHENATED =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_COMPACT = /^[0-9a-f]{32}$/i;

export function normalizeThreadId(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (UUID_HYPHENATED.test(trimmed) || UUID_COMPACT.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return undefined;
}

export function parseThreadTag(tags: string[][] | undefined): string | undefined {
  return parseThreadTagWithWarnings(tags).threadId;
}

export function parseThreadTagWithWarnings(tags: string[][] | undefined): {
  threadId?: string;
  warnings?: string[];
} {
  if (!tags) return {};

  const warnings: string[] = [];
  let threadId: string | undefined;
  let sawThreadTag = false;

  for (const tag of tags) {
    if (tag[0] !== "thread" || !tag[1]) continue;
    sawThreadTag = true;
    const normalized = normalizeThreadId(tag[1]);
    if (!threadId && normalized) {
      threadId = normalized;
      continue;
    }
    if (threadId && normalized && normalized !== threadId) {
      warnings.push("multiple thread tags; using first valid");
    }
  }

  if (sawThreadTag && !threadId) {
    warnings.push("thread tag present but value is not a valid UUID");
  }

  return {
    ...(threadId ? { threadId } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  };
}

export function parseSubjectTag(tags: string[][] | undefined): string | undefined {
  if (!tags) return undefined;

  for (const tag of tags) {
    if (tag[0] !== "subject" || tag[1] == null) continue;
    const trimmed = String(tag[1]).trim();
    if (trimmed) return trimmed;
  }

  return undefined;
}

/**
 * Source-only transcription provenance on the NIP-17 rumor.
 * Version one recognizes `["transcription", "stt"]` only (no confidence field).
 */
export function parseTranscriptionTag(
  tags: string[][] | undefined,
): "stt" | undefined {
  if (!tags) return undefined;

  for (const tag of tags) {
    if (tag[0] !== "transcription" || tag[1] == null) continue;
    const source = String(tag[1]).trim().toLowerCase();
    if (source === "stt") return "stt";
  }

  return undefined;
}
