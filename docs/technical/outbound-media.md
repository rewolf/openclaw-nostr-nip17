# Outbound media (kind-14 imeta)

The `nostr-nip17` channel supports **outbound** attachments only as **public `http(s)` URLs** embedded in kind-14 `imeta` tags (NIP-92). This matches the public-URL path already supported for **inbound** kind-14 media.

## Supported

| Agent sends | Plugin behavior |
|-------------|-----------------|
| `message(action=send, media="https://cdn.example.com/photo.jpg", message="here")` | Publishes kind-14 DM with caption + `imeta url https://...` (and `m image/jpeg` when the extension is recognized) |
| Final reply with standalone `MEDIA:https://cdn.example.com/photo.jpg` | Same — the directive is stripped from visible text and attached as `imeta` |
| `media` with `http://...` | Same as HTTPS |
| Caption only, no `media` | Text-only kind-14 DM |

## Not supported (rejected)

Local paths, `file://`, OpenClaw `media://` references, `data:` URLs, inline `buffer` payloads, and other non-URL sources are **rejected** with a tool/delivery error. The agent must upload the file elsewhere and retry with a public URL.

This includes the common OpenClaw shortcut `MEDIA:/local/path.png` — that path is not reachable by Nostr recipients.

## Proactive agent guidance

The plugin injects `agentPrompt.messageToolHints` on `nostr-nip17` sessions so the model is told **before** it replies that only public URLs work. When `outboundMedia.localMediaGuidance` is set, that text is appended to the hints.

Reply delivery also parses leftover `MEDIA:` lines, strips them from the caption, attaches public URLs as `imeta`, and rejects local paths with the same guidance (so a bad `MEDIA:/tmp/...` does not leak as plain text).

## Configurable agent guidance

When outbound media is rejected, the error message includes `outboundMedia.localMediaGuidance` if configured. Use this to describe your deployment’s upload workflow (skills, Blossom, presigned S3, etc.).

```json
{
  "channels": {
    "nostr-nip17": {
      "outboundMedia": {
        "localMediaGuidance": "Do not upload confidential files. For non-sensitive sharing, use the share-file-non-privately skill, then send the returned HTTPS URL as media."
      }
    }
  }
}
```

Also add the outbound-media notes from [agent workspace context](./agent-context.md) to `AGENTS.md` so they compete with OpenClaw’s built-in `MEDIA:<path>` instruction.

## Privacy note

Public URL `imeta` attachments are **world-readable** to anyone who can fetch the URL. Do not point at private or signed URLs you would not want leaked via relay metadata.

## Related

- [Agent workspace context](./agent-context.md)
- [Delivery troubleshooting](./delivery.md)
