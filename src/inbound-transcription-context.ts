import { parseTranscriptionTag } from "./threading/tags.js";
import type { UntrustedStructuredContextEntry } from "./untrusted-context.js";

/**
 * When the inbound rumor carries `["transcription", "stt"]`, inject a short
 * untrusted structured note so the LLM can treat the body as speech-to-text
 * (possible transcript noise) rather than purely typed intent.
 */
export function buildTranscriptionStructuredContext(
  tags: string[][] | undefined,
): UntrustedStructuredContextEntry[] | undefined {
  const source = parseTranscriptionTag(tags);
  if (!source) return undefined;

  return [
    {
      label: "Transcribed message (speech-to-text)",
      source: "nostr-nip17",
      type: "transcription",
      payload: {
        source,
        note: "Message body was contributed by speech-to-text. Calibrate for possible transcription errors; do not treat wording quirks as deliberate intent without corroboration.",
      },
    },
  ];
}
