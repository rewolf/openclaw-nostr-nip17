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
});
