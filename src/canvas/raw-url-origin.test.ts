import { describe, expect, it } from "vitest";
import { assertAllowedRawResourceUrl, normalizeAllowedOrigin, RawResourceUrlError } from "./raw-url-origin.js";

const BASE = "https://sharing.fambox";
const url = (origin: string) => `${origin}/api/share/tok/counter.canvas.js?raw`;

describe("assertAllowedRawResourceUrl", () => {
  it("returns the normalized WHATWG href of the URL it validated", () => {
    const check = { sharingBaseUrl: BASE };
    expect(assertAllowedRawResourceUrl({ ...check, rawResourceUrl: url(BASE) })).toBe(url(BASE));
    expect(assertAllowedRawResourceUrl({ ...check, rawResourceUrl: "https://sharing.fambox/api/share/t/x\t.canvas\n.js?raw" })).toBe(
      "https://sharing.fambox/api/share/t/x.canvas.js?raw",
    );
    expect(assertAllowedRawResourceUrl({ ...check, rawResourceUrl: "https://sharing.fambox\\api\\share\\t\\x.canvas.js" })).toBe(
      "https://sharing.fambox/api/share/t/x.canvas.js",
    );
    expect(assertAllowedRawResourceUrl({ ...check, rawResourceUrl: "HTTPS://Sharing.Fambox:443/a b" })).toBe(
      "https://sharing.fambox/a%20b",
    );
  });

  it("accepts the sharingBaseUrl origin", () => {
    expect(() => assertAllowedRawResourceUrl({ rawResourceUrl: url(BASE), sharingBaseUrl: `${BASE}/` })).not.toThrow();
  });

  it("accepts an allowlisted foreign origin and keeps the default same-origin allowance", () => {
    const check = { sharingBaseUrl: BASE, allowedRawOrigins: ["https://public.example"] };
    expect(() => assertAllowedRawResourceUrl({ ...check, rawResourceUrl: url("https://public.example") })).not.toThrow();
    expect(() => assertAllowedRawResourceUrl({ ...check, rawResourceUrl: url(BASE) })).not.toThrow();
  });

  it("rejects a non-allowlisted origin, naming it and the setting to change", () => {
    const err = (() => {
      try {
        assertAllowedRawResourceUrl({ rawResourceUrl: url("https://evil.example"), sharingBaseUrl: BASE });
      } catch (e) {
        return e as Error;
      }
    })();
    expect(err).toBeInstanceOf(RawResourceUrlError);
    expect(err!.message).toContain("https://evil.example");
    expect(err!.message).toContain("canvas.allowedRawOrigins");
    expect(err!.message).not.toContain("/api/share/tok");
  });

  it("treats a different port or scheme as a different origin", () => {
    expect(() => assertAllowedRawResourceUrl({ rawResourceUrl: url("https://sharing.fambox:8443"), sharingBaseUrl: BASE })).toThrow(
      /origin https:\/\/sharing\.fambox:8443/,
    );
    expect(() => assertAllowedRawResourceUrl({ rawResourceUrl: url("http://sharing.fambox"), sharingBaseUrl: BASE })).toThrow(
      /origin http:\/\/sharing\.fambox/,
    );
  });

  it("accepts both http: and https: (LAN-only households)", () => {
    const lan = "http://192.168.1.20:3000";
    expect(() => assertAllowedRawResourceUrl({ rawResourceUrl: url(lan), sharingBaseUrl: lan })).not.toThrow();
    expect(() => assertAllowedRawResourceUrl({ rawResourceUrl: url(BASE), sharingBaseUrl: BASE })).not.toThrow();
  });

  it("rejects userinfo even on an allowed origin, without echoing it", () => {
    const rawResourceUrl = "https://user:pw@sharing.fambox/api/share/tok/x.canvas.js?raw";
    const err = (() => {
      try {
        assertAllowedRawResourceUrl({ rawResourceUrl, sharingBaseUrl: BASE });
      } catch (e) {
        return e as Error;
      }
    })();
    expect(err).toBeInstanceOf(RawResourceUrlError);
    expect(err!.message).toMatch(/credentials/);
    expect(err!.message).not.toContain("pw");
    expect(() =>
      assertAllowedRawResourceUrl({ rawResourceUrl: "https://user@sharing.fambox/x", sharingBaseUrl: BASE }),
    ).toThrow(/credentials/);
  });

  it("rejects unparsable and non-http(s) URLs", () => {
    expect(() => assertAllowedRawResourceUrl({ rawResourceUrl: "not a url", sharingBaseUrl: BASE })).toThrow(/not a valid URL/);
    expect(() => assertAllowedRawResourceUrl({ rawResourceUrl: "file:///etc/passwd", sharingBaseUrl: BASE })).toThrow(
      /only http: and https:/,
    );
    expect(() => assertAllowedRawResourceUrl({ rawResourceUrl: "javascript:alert(1)", sharingBaseUrl: BASE })).toThrow(
      /only http: and https:/,
    );
  });
});

describe("normalizeAllowedOrigin", () => {
  const where = "channels.nostr-nip17.canvas";

  it("normalizes to a bare origin", () => {
    expect(normalizeAllowedOrigin("https://Sharing.Fambox/", where)).toBe("https://sharing.fambox");
    expect(normalizeAllowedOrigin(" http://192.168.1.20:3000 ", where)).toBe("http://192.168.1.20:3000");
    expect(normalizeAllowedOrigin("https://sharing.fambox:443", where)).toBe("https://sharing.fambox");
  });

  it.each([
    ["ftp://x.example", /http: or https:/],
    ["https://user:pw@x.example", /credentials/],
    ["https://x.example/some/path", /origin only/],
    ["https://x.example/?q=1", /origin only/],
    ["sharing.fambox", /not a valid URL/],
  ])("rejects %s, naming the setting", (entry, reason) => {
    expect(() => normalizeAllowedOrigin(entry, where)).toThrow(reason);
    expect(() => normalizeAllowedOrigin(entry, where)).toThrow(`${where}.allowedRawOrigins`);
  });
});
