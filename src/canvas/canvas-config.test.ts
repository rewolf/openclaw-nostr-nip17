import path from "node:path";
import { describe, expect, it } from "vitest";
import { Nip17ConfigSchema } from "../config-schema.js";
import { DEFAULT_CANVAS_TTL_MINUTES, resolveCanvasSettings } from "./canvas-config.js";
import { defaultStagingDir } from "./staging-root.js";

const ANDREW = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";

const valid = {
  sharingBaseUrl: "https://sharing.fambox",
  sharingToken: "fat_x",
  recipientUsers: { [ANDREW]: "rewolf" },
};

describe("resolveCanvasSettings", () => {
  it("applies defaults (7-day ttl, tmp staging dir, agent user id)", () => {
    const settings = resolveCanvasSettings(valid);
    expect(settings.ttlMinutes).toBe(10080);
    expect(settings.ttlMinutes).toBe(DEFAULT_CANVAS_TTL_MINUTES);
    expect(settings.sharingUserId).toBe("agent");
    expect(settings.stagingDir).toBe(defaultStagingDir());
    expect(settings.stagingDir).toContain("openclaw-nostr-nip17-canvas");
  });

  it("defaults the staging dir to a per-user path", () => {
    const uid = process.getuid?.();
    const settings = resolveCanvasSettings(valid);
    expect(path.basename(settings.stagingDir)).toBe(
      uid === undefined ? "openclaw-nostr-nip17-canvas" : `openclaw-nostr-nip17-canvas-${uid}`,
    );
  });

  it("keeps explicit overrides", () => {
    const settings = resolveCanvasSettings({
      ...valid,
      ttlMinutes: 60,
      stagingDir: " /var/canvas ",
      sharingUserId: "dusty",
    });
    expect(settings).toMatchObject({ ttlMinutes: 60, stagingDir: "/var/canvas", sharingUserId: "dusty" });
  });

  it("defaults allowedRawOrigins to [] and leaves sourceRoots unset", () => {
    const settings = resolveCanvasSettings(valid);
    expect(settings.allowedRawOrigins).toEqual([]);
    expect(settings.sourceRoots).toBeUndefined();
  });

  it("normalizes and de-duplicates allowedRawOrigins, rejecting bad entries by key", () => {
    const settings = resolveCanvasSettings({
      ...valid,
      allowedRawOrigins: ["https://Share.Example/", "https://share.example", "http://192.168.1.20:3000"],
    });
    expect(settings.allowedRawOrigins).toEqual(["https://share.example", "http://192.168.1.20:3000"]);
    expect(() => resolveCanvasSettings({ ...valid, allowedRawOrigins: ["https://x.example/path"] })).toThrow(
      /channels\.nostr-nip17\.canvas\.allowedRawOrigins/,
    );
    expect(() =>
      resolveCanvasSettings({ ...valid, allowedRawOrigins: ["https://u:p@x.example"] }, { accountId: "emma" }),
    ).toThrow(/accounts\.emma\.canvas\.allowedRawOrigins entry .* credentials/);
  });

  it("resolves sourceRoots and requires absolute paths", () => {
    expect(resolveCanvasSettings({ ...valid, sourceRoots: ["/srv/canvases/", " /home/agent/work "] }).sourceRoots).toEqual([
      "/srv/canvases",
      "/home/agent/work",
    ]);
    expect(resolveCanvasSettings({ ...valid, sourceRoots: [] }).sourceRoots).toEqual([]);
    expect(() => resolveCanvasSettings({ ...valid, sourceRoots: ["relative/dir"] })).toThrow(
      /canvas\.sourceRoots entry "relative\/dir" must be an absolute/,
    );
  });

  it("names the missing key when unconfigured", () => {
    expect(() => resolveCanvasSettings(undefined)).toThrow(/canvas\.sharingBaseUrl/);
    expect(() => resolveCanvasSettings({ ...valid, sharingToken: " " })).toThrow(/canvas\.sharingToken/);
    expect(() => resolveCanvasSettings({ ...valid, recipientUsers: {} })).toThrow(/canvas\.recipientUsers/);
    expect(() => resolveCanvasSettings({ ...valid, sharingBaseUrl: "ftp://x" })).toThrow(/http\(s\)/);
  });

  it("points at the account path for non-default accounts", () => {
    expect(() => resolveCanvasSettings(undefined, { accountId: "emma" })).toThrow(
      /channels\.nostr-nip17\.accounts\.emma\.canvas\.sharingBaseUrl/,
    );
  });
});

describe("Nip17ConfigSchema canvas", () => {
  it("accepts a canvas block and rejects an out-of-range ttl", () => {
    expect(Nip17ConfigSchema.safeParse({ privateKey: "k", canvas: valid }).success).toBe(true);
    expect(Nip17ConfigSchema.safeParse({ privateKey: "k", canvas: { ttlMinutes: 10081 } }).success).toBe(false);
  });

  it("accepts allowedRawOrigins and sourceRoots at top level and per account", () => {
    const extras = { allowedRawOrigins: ["https://share.example"], sourceRoots: ["/srv/canvases"] };
    expect(Nip17ConfigSchema.safeParse({ canvas: extras, accounts: { emma: { canvas: extras } } }).success).toBe(true);
    expect(Nip17ConfigSchema.safeParse({ canvas: { sourceRoots: "/srv" } }).success).toBe(false);
  });
});
