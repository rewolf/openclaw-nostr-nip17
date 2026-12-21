import { describe, expect, it, vi } from "vitest";
import { SharingUploadError, uploadCanvasBundle } from "./sharing-upload.js";

const RAW = "https://sharing.fambox/api/share/tok123/counter.canvas.js?raw";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const baseParams = {
  baseUrl: "https://sharing.fambox/",
  token: "fat_secret",
  userId: "dusty",
  recipient: "rewolf",
  fileName: "counter.canvas.js",
  shareName: "Counter",
  bytes: new TextEncoder().encode("module.exports = {};"),
  ttlMinutes: 10080,
};

describe("uploadCanvasBundle", () => {
  it("posts a private 7-day targeted share and returns rawResourceUrl", async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      void init;
      return jsonResponse({ success: true, data: { rawResourceUrl: RAW, shareToken: "tok123" } });
    });

    const result = await uploadCanvasBundle({ ...baseParams, fetchImpl: fetchImpl as typeof fetch });

    expect(result).toEqual({ rawResourceUrl: RAW, shareToken: "tok123" });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://sharing.fambox/api/share/upload");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer fat_secret");

    const form = init?.body as FormData;
    expect(form.get("visibility")).toBe("private");
    expect(form.get("expirationValue")).toBe("10080");
    expect(form.get("recipient")).toBe("rewolf");
    expect(form.get("userId")).toBe("dusty");
    expect(form.get("fileName")).toBe("counter.canvas.js");
    expect(form.get("shareName")).toBe("Counter");
    const file = form.get("files") as File;
    expect(file.name).toBe("counter.canvas.js");
    expect(await file.text()).toBe("module.exports = {};");
  });

  it("accepts a bare (non-enveloped) response body", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ rawResourceUrl: RAW }));
    await expect(
      uploadCanvasBundle({ ...baseParams, fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).resolves.toEqual({ rawResourceUrl: RAW, shareToken: undefined });
  });

  it("reports HTTP failures with status and body but never the bearer", async () => {
    const fetchImpl = vi.fn(async () => new Response("recipient unknown", { status: 400 }));
    const err = await uploadCanvasBundle({
      ...baseParams,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }).catch((e) => e);

    expect(err).toBeInstanceOf(SharingUploadError);
    expect(err.status).toBe(400);
    expect(err.message).toContain("HTTP 400");
    expect(err.message).toContain("recipient unknown");
    expect(err.message).not.toContain("fat_secret");
  });

  it("fails when Sharing returns no rawResourceUrl", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ success: true, data: { shareToken: "t" } }));
    await expect(
      uploadCanvasBundle({ ...baseParams, fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow(/rawResourceUrl/);
  });

  it("surfaces success:false envelopes and network errors", async () => {
    const rejected = vi.fn(async () => jsonResponse({ success: false, error: { message: "nope" } }));
    await expect(
      uploadCanvasBundle({ ...baseParams, fetchImpl: rejected as unknown as typeof fetch }),
    ).rejects.toThrow(/nope/);

    const down = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    });
    await expect(
      uploadCanvasBundle({ ...baseParams, fetchImpl: down as unknown as typeof fetch }),
    ).rejects.toThrow(/ECONNREFUSED/);
  });

  it("rejects a ttl outside the 7-day targeted-share limit before any request", async () => {
    const fetchImpl = vi.fn();
    await expect(
      uploadCanvasBundle({ ...baseParams, ttlMinutes: 10081, fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toThrow(/ttlMinutes/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
