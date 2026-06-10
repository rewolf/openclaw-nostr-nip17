# Outbound media (kind-14 imeta)

The `nostr-nip17` channel supports **outbound** attachments only as **public `http(s)` URLs** embedded in kind-14 `imeta` tags (NIP-92). This matches the public-URL path already supported for **inbound** kind-14 media.

## Supported

| Agent sends | Plugin behavior |
|-------------|-----------------|
| `message(action=send, media="https://cdn.example.com/photo.jpg", message="here")` | Publishes kind-14 DM with caption + `imeta url https://...` (and `m image/jpeg` when the extension is recognized) |
| `media` with `http://...` | Same as HTTPS |
| Caption only, no `media` | Text-only kind-14 DM |

## Not supported (rejected)

Local paths, `file://`, OpenClaw `media://` references, `data:` URLs, inline `buffer` payloads, and other non-URL sources are **rejected** with a tool error. The agent must upload the file elsewhere and retry with a public URL.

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

## Privacy note

Public URL `imeta` attachments are **world-readable** to anyone who can fetch the URL. Do not point at private or signed URLs you would not want leaked via relay metadata.

## Related

- [Agent workspace context](./agent-context.md)
- [Delivery troubleshooting](./delivery.md)
