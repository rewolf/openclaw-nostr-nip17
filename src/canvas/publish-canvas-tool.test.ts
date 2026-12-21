import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ANDREW = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";

const publishCanvasMock = vi.fn();
const sendCanvas = vi.fn();
let channelConfig: Record<string, unknown> = {};

vi.mock("openclaw/plugin-sdk/core", () => ({
  DEFAULT_ACCOUNT_ID: "default",
  jsonResult: (value: unknown) => ({ json: value }),
}));
vi.mock("../runtime.js", () => ({
  getNip17Runtime: () => ({ config: { current: () => ({ channels: { "nostr-nip17": channelConfig } }) } }),
}));
vi.mock("../bus-registry.js", () => ({
  ensureActiveBus: async () => ({ sendCanvas }),
}));
vi.mock("./publish-canvas.js", () => ({
  publishCanvas: (...args: unknown[]) => publishCanvasMock(...args),
}));

const { createPublishCanvasTool, publishCanvasForAccount, registerPublishCanvasTool } = await import(
  "./publish-canvas-tool.js"
);

const canvas = {
  sharingBaseUrl: "https://sharing.fambox",
  sharingToken: "fat_x",
  recipientUsers: { [ANDREW]: "rewolf" },
};

beforeEach(() => {
  publishCanvasMock.mockReset().mockResolvedValue({ canvasId: "counter" });
  channelConfig = {
    privateKey: "11".repeat(32),
    allowFrom: [ANDREW],
    canvas,
    accounts: { emma: { privateKey: "22".repeat(32), canvas: { ...canvas, ttlMinutes: 60 } } },
  };
});

describe("publishCanvasForAccount", () => {
  it("resolves the account's canvas settings, allowFrom and bus", async () => {
    await publishCanvasForAccount({ canvasId: "counter", title: "Counter", source: "x", sessionKey: "s" });

    const args = publishCanvasMock.mock.calls[0]![0];
    expect(args).toMatchObject({
      canvasId: "counter",
      accountId: "default",
      sessionKey: "s",
      allowFrom: [ANDREW],
      settings: { sharingBaseUrl: "https://sharing.fambox", ttlMinutes: 10080 },
    });
    expect(args.bus.sendCanvas).toBe(sendCanvas);
  });

  it("uses the requested non-default account's merged canvas config", async () => {
    await publishCanvasForAccount({ canvasId: "counter", title: "Counter", source: "x", accountId: "emma" });
    expect(publishCanvasMock.mock.calls[0]![0]).toMatchObject({
      accountId: "emma",
      settings: { ttlMinutes: 60 },
    });
  });

  it("fails clearly when canvas publishing is not configured or args are missing", async () => {
    channelConfig = { privateKey: "11".repeat(32) };
    await expect(
      publishCanvasForAccount({ canvasId: "counter", title: "Counter", source: "x" }),
    ).rejects.toThrow(/canvas\.sharingBaseUrl/);
    await expect(publishCanvasForAccount({ title: "Counter" })).rejects.toThrow(/canvasId and title/);
    expect(publishCanvasMock).not.toHaveBeenCalled();
  });
});

describe("publish_canvas tool", () => {
  const api = { logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, registerTool: vi.fn() };

  it("is named publish_canvas and returns the publish details as JSON", async () => {
    const tool = createPublishCanvasTool(api as never, { sessionKey: "sess" });
    expect(tool.name).toBe("publish_canvas");
    const result = await tool.execute("call-1", { canvasId: "counter", title: "Counter", source: "x" });
    expect(result).toEqual({ json: { canvasId: "counter" } });
    expect(publishCanvasMock.mock.calls[0]![0].sessionKey).toBe("sess");
  });

  it("registers as an optional tool", () => {
    registerPublishCanvasTool(api as never);
    const [factory, options] = api.registerTool.mock.calls[0]!;
    expect(options).toMatchObject({ name: "publish_canvas", optional: true });
    expect(factory({ sessionKey: "k" }).name).toBe("publish_canvas");
  });

  it("is declared in the plugin manifest as an optional contract tool", () => {
    const manifest = JSON.parse(readFileSync(new URL("../../openclaw.plugin.json", import.meta.url), "utf8"));
    expect(manifest.contracts.tools).toContain("publish_canvas");
    expect(manifest.toolMetadata.publish_canvas.optional).toBe(true);
    const channel = manifest.channelConfigs["nostr-nip17"].schema.properties;
    expect(channel.canvas.properties.recipientUsers).toBeDefined();
    expect(channel.accounts.additionalProperties.properties.canvas).toBeDefined();
  });
});
