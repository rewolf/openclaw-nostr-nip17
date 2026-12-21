/**
 * Origin policy for the `rawResourceUrl` Fambox Sharing returns, enforced before the kind-1179
 * pointer is published. The pointer is what the recipient's viewer fetches, so a misconfigured or
 * compromised Sharing service must not be able to aim it at an unexpected origin.
 */

export const ALLOWED_RAW_ORIGINS_SETTING = "canvas.allowedRawOrigins";

/** Raised when the returned URL is unusable or on an origin we were not told to trust. */
export class RawResourceUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RawResourceUrlError";
  }
}

/**
 * Normalize one `canvas.allowedRawOrigins` entry to a bare origin (`https://sharing.fambox`).
 * Throws a message naming `where` when the entry is not an http(s) origin without credentials.
 */
export function normalizeAllowedOrigin(entry: string, where: string): string {
  const fail = (reason: string) =>
    new Error(`${where}.allowedRawOrigins entry "${entry}" ${reason} (expected an origin like https://sharing.fambox)`);
  let url: URL;
  try {
    url = new URL(entry.trim());
  } catch {
    throw fail("is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw fail("must use http: or https:");
  if (url.username || url.password) throw fail("must not contain credentials");
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    throw fail("must be an origin only, without a path, query or fragment");
  }
  return url.origin;
}

export interface RawUrlOriginCheck {
  rawResourceUrl: string;
  /** Configured Sharing base URL; its origin is always allowed. */
  sharingBaseUrl: string;
  /** Extra origins from `canvas.allowedRawOrigins`, already normalized; they extend the default. */
  allowedRawOrigins?: readonly string[];
}

/**
 * Throw {@link RawResourceUrlError} unless `rawResourceUrl` is an http(s) URL without credentials
 * whose origin is the Sharing base origin or listed in `allowedRawOrigins`. Messages name the
 * origin only, never the full URL (its path can carry the share token).
 *
 * Returns the normalized WHATWG `href` of the URL that was validated. Callers must publish that
 * string, not the original: WHATWG strips tabs/newlines and turns backslashes into slashes, so a
 * consumer that parses the raw string differently would otherwise fetch something else.
 */
export function assertAllowedRawResourceUrl(check: RawUrlOriginCheck): string {
  let url: URL;
  try {
    url = new URL(check.rawResourceUrl);
  } catch {
    throw new RawResourceUrlError("Sharing returned a rawResourceUrl that is not a valid URL; nothing was published");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new RawResourceUrlError(
      `Sharing returned a rawResourceUrl with protocol "${url.protocol}"; only http: and https: are allowed. Nothing was published`,
    );
  }
  if (url.username || url.password) {
    throw new RawResourceUrlError(
      `Sharing returned a rawResourceUrl on ${url.origin} that contains credentials; nothing was published`,
    );
  }

  const allowed = new Set<string>([new URL(check.sharingBaseUrl).origin, ...(check.allowedRawOrigins ?? [])]);
  if (!allowed.has(url.origin)) {
    throw new RawResourceUrlError(
      `Sharing returned a rawResourceUrl on origin ${url.origin}, which is neither the sharingBaseUrl origin ` +
        `nor listed in ${ALLOWED_RAW_ORIGINS_SETTING}. If that is the correct public base (SHARE_PUBLIC_BASE_URL), ` +
        `add "${url.origin}" to ${ALLOWED_RAW_ORIGINS_SETTING}. Nothing was published; the uploaded private share ` +
        `expires with its TTL`,
    );
  }
  return url.href;
}
