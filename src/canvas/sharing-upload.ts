/** Private, recipient-targeted upload of a compiled canvas bundle to Fambox Sharing. */

export const SHARING_UPLOAD_PATH = "/api/share/upload";
/** Targeted private shares may live up to 7 days (TODO-3718). */
export const MAX_SHARE_TTL_MINUTES = 10080;
export const DEFAULT_UPLOAD_TIMEOUT_MS = 30_000;

export interface SharingUploadParams {
  /** Sharing origin, e.g. `https://sharing.fambox` (no trailing slash needed). */
  baseUrl: string;
  /** Bearer for the publishing agent's own Fambox identity. Never logged. */
  token: string;
  /** Share owner id sent for OpenAPI compatibility; Sharing derives ownership from the bearer. */
  userId: string;
  /** Fambox household username allowed to open the share. */
  recipient: string;
  fileName: string;
  shareName?: string;
  bytes: Uint8Array;
  ttlMinutes: number;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface SharingUploadResult {
  /** Filename-suffixed `/raw` URL the viewer fetches with the recipient's session. */
  rawResourceUrl: string;
  shareToken?: string;
}

export class SharingUploadError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "SharingUploadError";
    this.status = status;
  }
}

function truncate(text: string, max = 300): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function sharingUploadUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, "")}${SHARING_UPLOAD_PATH}`;
}

/** Pull the upload fields out of Sharing's `{ success, data }` envelope (or a bare body). */
function parseUploadResponse(body: unknown): SharingUploadResult {
  const envelope = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (envelope.success === false) {
    const error = envelope.error as { message?: string } | string | undefined;
    const message = typeof error === "string" ? error : error?.message;
    throw new SharingUploadError(`Sharing rejected the upload: ${message ?? "unknown error"}`);
  }
  const data = (envelope.data && typeof envelope.data === "object" ? envelope.data : envelope) as Record<
    string,
    unknown
  >;
  const rawResourceUrl = typeof data.rawResourceUrl === "string" ? data.rawResourceUrl.trim() : "";
  if (!rawResourceUrl) {
    throw new SharingUploadError(
      "Sharing upload succeeded but returned no rawResourceUrl (is SHARE_PUBLIC_BASE_URL set on the Sharing service?)",
    );
  }
  return {
    rawResourceUrl,
    shareToken: typeof data.shareToken === "string" ? data.shareToken : undefined,
  };
}

/**
 * Upload the compiled `.canvas.js` as `visibility: "private"` targeted at `recipient`.
 * Throws {@link SharingUploadError} with the HTTP status on failure so nothing is published.
 */
export async function uploadCanvasBundle(params: SharingUploadParams): Promise<SharingUploadResult> {
  if (!Number.isInteger(params.ttlMinutes) || params.ttlMinutes < 1 || params.ttlMinutes > MAX_SHARE_TTL_MINUTES) {
    throw new Error(`Canvas ttlMinutes must be an integer between 1 and ${MAX_SHARE_TTL_MINUTES}`);
  }

  const form = new FormData();
  form.append("files", new Blob([Uint8Array.from(params.bytes)], { type: "text/javascript" }), params.fileName);
  form.append("userId", params.userId);
  form.append("visibility", "private");
  form.append("expirationValue", String(params.ttlMinutes));
  form.append("recipient", params.recipient);
  form.append("fileName", params.fileName);
  if (params.shareName) form.append("shareName", params.shareName);

  const url = sharingUploadUrl(params.baseUrl);
  const fetchImpl = params.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${params.token}` },
      body: form,
      signal: AbortSignal.timeout(params.timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new SharingUploadError(`Sharing upload request to ${url} failed: ${reason}`);
  }

  const text = await response.text();
  if (!response.ok) {
    throw new SharingUploadError(
      `Sharing upload to ${url} failed with HTTP ${response.status}: ${truncate(text)}`,
      response.status,
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new SharingUploadError(`Sharing upload returned non-JSON body: ${truncate(text)}`, response.status);
  }
  return parseUploadResponse(body);
}
