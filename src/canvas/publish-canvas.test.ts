import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateSecretKey, getPublicKey } from "nostr-tools";
import { createRumor, createSeal, createWrap, unwrapEvent } from "nostr-tools/nip59";
import type { ResolvedCanvasSettings } from "./canvas-config.js";
import { CanvasCompileError, MAX_CANVAS_SOURCE_BYTES, compileCanvas, type CompiledCanvas } from "./compiler.js";
import { publishCanvas, readCanvasSource, type CanvasPublishBus } from "./publish-canvas.js";
import { SharingUploadError } from "./sharing-upload.js";

const ANDREW = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";
const THREAD = "0f8fad5b-d9cb-469f-a165-70867728950e";
const RAW = "https://sharing.fambox/api/share/tok/counter.canvas.js?raw";
const SHA = "c".repeat(64);
const NOW = 1_700_000_000;

const settings: ResolvedCanvasSettings = {
  sharingBaseUrl: "https://sharing.fambox",
  sharingToken: "fat_secret",
  sharingUserId: "dusty",
  recipientUsers: { [ANDREW]: "rewolf" },
  ttlMinutes: 10080,
  stagingDir: "/tmp/unused",
  allowedRawOrigins: [],
};

const cleanup = vi.fn(async () => {});

const compiled: CompiledCanvas = {
  cleanup,
  canvasId: "counter",
  js: Buffer.from("module.exports = {};"),
  sha256: SHA,
  fileName: "counter.canvas.js",
  jsPath: "/tmp/unused/counter/counter.canvas.js",
  sourcePath: "/tmp/unused/counter/counter.canvas.tsx",
};

function makeHarness() {
  cleanup.mockReset().mockResolvedValue(undefined);
  const compile = vi.fn(async () => compiled);
  const upload = vi.fn(async () => ({ rawResourceUrl: RAW, shareToken: "tok" }));
  const sendCanvas = vi.fn(async () => ({ rumorId: "r".repeat(64), wrapId: "w".repeat(64) }));
  const bus: CanvasPublishBus = { sendCanvas };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { compile, upload, sendCanvas, bus, log, deps: { compile, upload, nowSec: () => NOW } };
}

const baseParams = {
  canvasId: "counter",
  title: "Counter",
  source: "export default () => null",
  accountId: "default",
  settings,
  sessionKey: `agent:main:nostr-nip17:direct:${ANDREW}`,
};

describe("publishCanvas", () => {
  it("compiles, uploads privately for the mapped username, then publishes kind 1179", async () => {
    const h = makeHarness();
    const details = await publishCanvas({ ...baseParams, bus: h.bus, deps: h.deps, log: h.log, summary: "hi" });

    expect(h.compile).toHaveBeenCalledWith({
      source: baseParams.source,
      canvasId: "counter",
      stagingDir: "/tmp/unused",
    });
    expect(h.upload).toHaveBeenCalledWith({
      baseUrl: "https://sharing.fambox",
      token: "fat_secret",
      userId: "dusty",
      recipient: "rewolf",
      fileName: "counter.canvas.js",
      shareName: "Counter",
      bytes: compiled.js,
      ttlMinutes: 10080,
    });

    const [toPubkey, template] = h.sendCanvas.mock.calls[0]! as unknown as [string, { kind: number; content: string; tags: string[][]; created_at: number }];
    expect(toPubkey).toBe(ANDREW);
    expect(template.kind).toBe(1179);
    expect(template.content).toBe("hi");
    expect(template.created_at).toBe(NOW);
    expect(template.tags).toEqual([
      ["p", ANDREW],
      ["d", "counter"],
      ["title", "Counter"],
      ["url", RAW],
      ["x", SHA],
      ["format", "tsx-cjs-v1"],
      ["expiration", String(NOW + 10080 * 60)],
    ]);

    expect(details).toMatchObject({
      canvasId: "counter",
      rumorId: "r".repeat(64),
      wrapId: "w".repeat(64),
      to: ANDREW,
      recipient: "rewolf",
      url: RAW,
      sha256: SHA,
      expiresAt: NOW + 10080 * 60,
    });
    expect(details.threadId).toBeUndefined();

    const info = h.log.info.mock.calls[0]![0] as string;
    expect(info).toContain("d=counter");
    expect(info).toContain(`rumorId=${"r".repeat(64)}`);
    expect(info).not.toContain("fat_secret");
  });

  it("auto-populates the thread tag from a threaded session and honors e / explicit overrides", async () => {
    const h = makeHarness();
    const parent = "b".repeat(64);
    await publishCanvas({
      ...baseParams,
      sessionKey: `agent:main:nostr-nip17:direct:${ANDREW}:thread:${THREAD}`,
      parentRumorId: parent,
      bus: h.bus,
      deps: h.deps,
    });
    const template = (h.sendCanvas.mock.calls[0] as unknown as [string, { tags: string[][] }])[1];
    expect(template.tags).toContainEqual(["thread", THREAD]);
    expect(template.tags).toContainEqual(["e", parent]);

    const other = "1f8fad5b-d9cb-469f-a165-70867728950e";
    const h2 = makeHarness();
    const details = await publishCanvas({ ...baseParams, threadId: other, bus: h2.bus, deps: h2.deps });
    expect(details.threadId).toBe(other);
  });

  it("does not upload or publish when compilation fails, and passes diagnostics through", async () => {
    const h = makeHarness();
    h.compile.mockRejectedValueOnce(new CanvasCompileError("typecheck", "counter.canvas.tsx(1,1): error TS2322: nope"));

    const err = await publishCanvas({ ...baseParams, bus: h.bus, deps: h.deps, log: h.log }).catch((e) => e);

    expect(err).toBeInstanceOf(CanvasCompileError);
    expect(err.message).toContain("TS2322");
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.sendCanvas).not.toHaveBeenCalled();
    expect(h.log.error.mock.calls[0]![0]).toContain("canvas compile failed d=counter");
  });

  it("does not publish when the upload fails", async () => {
    const h = makeHarness();
    h.upload.mockRejectedValueOnce(new SharingUploadError("Sharing upload failed with HTTP 403", 403));

    await expect(publishCanvas({ ...baseParams, bus: h.bus, deps: h.deps, log: h.log })).rejects.toThrow(/HTTP 403/);

    expect(h.sendCanvas).not.toHaveBeenCalled();
    expect(h.log.error.mock.calls[0]![0]).toContain("canvas upload failed d=counter");
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("fails closed before compiling when the recipient has no Fambox username", async () => {
    const h = makeHarness();
    const stranger = "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d";
    await expect(
      publishCanvas({ ...baseParams, to: stranger, bus: h.bus, deps: h.deps }),
    ).rejects.toThrow(/canvas\.recipientUsers/);
    expect(h.compile).not.toHaveBeenCalled();
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("rejects bad metadata before compile or upload", async () => {
    for (const bad of [
      { title: " " },
      { canvasId: "Not Valid!" },
      { threadId: "nope" },
      { parentRumorId: "nope" },
    ]) {
      const h = makeHarness();
      await expect(publishCanvas({ ...baseParams, ...bad, bus: h.bus, deps: h.deps })).rejects.toThrow();
      expect(h.compile).not.toHaveBeenCalled();
      expect(h.upload).not.toHaveBeenCalled();
    }
  });

  describe("rawResourceUrl origin check", () => {
    const publishWithUrl = async (rawResourceUrl: string, overrides: Partial<ResolvedCanvasSettings> = {}) => {
      const h = makeHarness();
      h.upload.mockResolvedValueOnce({ rawResourceUrl, shareToken: "tok" });
      let details: Awaited<ReturnType<typeof publishCanvas>> | undefined;
      let error: Error | undefined;
      try {
        details = await publishCanvas({
          ...baseParams,
          settings: { ...settings, ...overrides },
          bus: h.bus,
          deps: h.deps,
          log: h.log,
        });
      } catch (err) {
        error = err as Error;
      }
      return { h, details, error };
    };

    it("publishes when the URL is on the sharingBaseUrl origin", async () => {
      const { h, details } = await publishWithUrl("https://sharing.fambox/api/share/t/x.canvas.js?raw");
      expect(details?.url).toBe("https://sharing.fambox/api/share/t/x.canvas.js?raw");
      expect(h.sendCanvas).toHaveBeenCalledTimes(1);
    });

    it("publishes and reports the normalized URL it validated, not the raw string Sharing returned", async () => {
      const returned = [
        "https://sharing.fambox/api/share/t/co\tun\nter.canvas.js?raw",
        "https://sharing.fambox\\api\\share\\t\\counter.canvas.js?raw",
      ];
      for (const raw of returned) {
        const { h, details, error } = await publishWithUrl(raw);
        expect(error).toBeUndefined();
        const normalized = new URL(raw).href;
        expect(normalized).not.toBe(raw);
        expect(normalized).toMatch(/^https:\/\/sharing\.fambox\/api\/share\/t\/counter\.canvas\.js\?raw$/);
        const template = (h.sendCanvas.mock.calls[0] as unknown as [string, { tags: string[][] }])[1];
        expect(template.tags).toContainEqual(["url", normalized]);
        expect(template.tags.filter((t) => t[0] === "url")).toHaveLength(1);
        expect(details?.url).toBe(normalized);
      }
    });

    it("publishes when the URL is on an allowlisted foreign origin", async () => {
      const { h, error } = await publishWithUrl("https://share.example.org/api/share/t/x.canvas.js?raw", {
        allowedRawOrigins: ["https://share.example.org"],
      });
      expect(error).toBeUndefined();
      expect(h.sendCanvas).toHaveBeenCalledTimes(1);
    });

    it("aborts before publishing for a non-allowlisted origin and names the setting", async () => {
      const { h, error } = await publishWithUrl("https://evil.example/api/share/t/x.canvas.js?raw");
      expect(error?.message).toContain("https://evil.example");
      expect(error?.message).toContain("canvas.allowedRawOrigins");
      expect(h.sendCanvas).not.toHaveBeenCalled();
      expect(h.log.error.mock.calls[0]![0]).toContain("canvas url-check failed d=counter");
      expect(h.log.warn.mock.calls[0]![0]).toContain("expires via ttl");
      expect(cleanup).toHaveBeenCalledTimes(1);
    });

    it("aborts before publishing when the URL carries userinfo", async () => {
      const { h, error } = await publishWithUrl("https://user:pw@sharing.fambox/api/share/t/x.canvas.js?raw");
      expect(error?.message).toMatch(/credentials/);
      expect(h.sendCanvas).not.toHaveBeenCalled();
    });

    it("accepts an http: URL on an http: sharingBaseUrl (LAN)", async () => {
      const { h, error } = await publishWithUrl("http://192.168.1.20:3000/api/share/t/x.canvas.js?raw", {
        sharingBaseUrl: "http://192.168.1.20:3000",
      });
      expect(error).toBeUndefined();
      expect(h.sendCanvas).toHaveBeenCalledTimes(1);
    });
  });

  it("logs and rethrows a publish failure after upload", async () => {
    const h = makeHarness();
    h.sendCanvas.mockRejectedValueOnce(new Error("relays down"));
    await expect(publishCanvas({ ...baseParams, bus: h.bus, deps: h.deps, log: h.log })).rejects.toThrow(
      /relays down/,
    );
    expect(h.log.error.mock.calls[0]![0]).toContain("canvas publish failed d=counter");
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it("removes the staging directory after a successful publish, and only warns if cleanup fails", async () => {
    const h = makeHarness();
    await publishCanvas({ ...baseParams, bus: h.bus, deps: h.deps, log: h.log });
    expect(cleanup).toHaveBeenCalledTimes(1);

    const h2 = makeHarness();
    cleanup.mockRejectedValueOnce(new Error("EBUSY"));
    await expect(publishCanvas({ ...baseParams, bus: h2.bus, deps: h2.deps, log: h2.log })).resolves.toBeDefined();
    expect(h2.log.warn.mock.calls[0]![0]).toContain("staging cleanup failed d=counter");
  });

  it("produces a wrap the recipient can unwrap to the kind-1179 pointer", async () => {
    const authorSk = generateSecretKey();
    const recipientSk = generateSecretKey();
    const recipientPk = getPublicKey(recipientSk);
    const h = makeHarness();
    h.sendCanvas.mockImplementation((async (toPubkey: string, template: Parameters<CanvasPublishBus["sendCanvas"]>[1]) => {
      const rumor = createRumor(template, authorSk);
      const wrap = createWrap(createSeal(rumor, authorSk, toPubkey), toPubkey);
      return { rumorId: rumor.id, wrapId: wrap.id, wrap };
    }) as never);

    await publishCanvas({
      ...baseParams,
      to: recipientPk,
      settings: { ...settings, recipientUsers: { [recipientPk]: "rewolf" } },
      bus: h.bus,
      deps: h.deps,
    });

    const result = await h.sendCanvas.mock.results[0]!.value as unknown as { wrap: Parameters<typeof unwrapEvent>[0] };
    const inner = unwrapEvent(result.wrap, recipientSk) as { kind: number; tags: string[][] };
    expect(inner.kind).toBe(1179);
    expect(inner.tags).toContainEqual(["d", "counter"]);
    expect(inner.tags).toContainEqual(["url", RAW]);
    expect(inner.tags).toContainEqual(["x", SHA]);
  });
});

describe("readCanvasSource", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "canvas-source-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns inline source or reads a .canvas.tsx path", async () => {
    expect(await readCanvasSource({ source: "const a = 1" })).toBe("const a = 1");
    const file = path.join(dir, "x.canvas.tsx");
    await writeFile(file, "const b = 2");
    expect(await readCanvasSource({ sourcePath: file })).toBe("const b = 2");
  });

  it("requires exactly one source, the right extension, and a readable file", async () => {
    await expect(readCanvasSource({})).rejects.toThrow(/exactly one/);
    await expect(readCanvasSource({ source: "a", sourcePath: "b.canvas.tsx" })).rejects.toThrow(/exactly one/);
    await expect(readCanvasSource({ sourcePath: path.join(dir, "x.tsx") })).rejects.toThrow(/\.canvas\.tsx/);
    await expect(readCanvasSource({ sourcePath: path.join(dir, "missing.canvas.tsx") })).rejects.toThrow(
      /Could not read/,
    );
  });

  it("follows a symlink only when it resolves to a .canvas.tsx file", async () => {
    const real = path.join(dir, "real.canvas.tsx");
    await writeFile(real, "const c = 3");
    const okLink = path.join(dir, "link.canvas.tsx");
    await symlink(real, okLink);
    expect(await readCanvasSource({ sourcePath: okLink })).toBe("const c = 3");

    const secret = path.join(dir, "secret.json");
    await writeFile(secret, '{"token":"hunter2"}');
    const evilLink = path.join(dir, "evil.canvas.tsx");
    await symlink(secret, evilLink);
    const err = await readCanvasSource({ sourcePath: evilLink }).catch((e) => e);
    expect(err.message).toMatch(/not a \.canvas\.tsx file/);
    expect(err.message).not.toContain("hunter2");
  });

  it("rejects a .canvas.tsx path that is a directory", async () => {
    const asDir = path.join(dir, "dir.canvas.tsx");
    await mkdir(asDir);
    await expect(readCanvasSource({ sourcePath: asDir })).rejects.toThrow(/not a regular file/);
  });

  describe("size cap", () => {
    const over = MAX_CANVAS_SOURCE_BYTES + 1;

    it("rejects an oversize file from its stat size without reading it", async () => {
      const file = path.join(dir, "big.canvas.tsx");
      await writeFile(file, "x".repeat(over));
      const readFile = vi.fn(async () => Buffer.from("never"));
      const err = await readCanvasSource({ sourcePath: file }, { io: { readFile } }).catch((e) => e);
      expect(err.message).toContain(`Canvas source is ${over} bytes; the limit is ${MAX_CANVAS_SOURCE_BYTES}`);
      expect(readFile).not.toHaveBeenCalled();
    });

    it("accepts a file exactly at the cap", async () => {
      const file = path.join(dir, "edge.canvas.tsx");
      await writeFile(file, "x".repeat(MAX_CANVAS_SOURCE_BYTES));
      expect((await readCanvasSource({ sourcePath: file })).length).toBe(MAX_CANVAS_SOURCE_BYTES);
    });

    it("still rejects when the file grew after stat (post-read backstop)", async () => {
      const file = path.join(dir, "grew.canvas.tsx");
      await writeFile(file, "small");
      const readFile = vi.fn(async () => Buffer.alloc(over));
      await expect(readCanvasSource({ sourcePath: file }, { io: { readFile } })).rejects.toThrow(/the limit is 262144/);
      expect(readFile).toHaveBeenCalledTimes(1);
    });

    it("still rejects an oversize inline source (at compile)", async () => {
      const source = "x".repeat(over);
      expect(await readCanvasSource({ source })).toBe(source);
      await expect(compileCanvas({ source, canvasId: "big", stagingDir: dir })).rejects.toThrow(
        /the limit is 262144/,
      );
    });
  });

  describe("sourceRoots", () => {
    let root: string;
    let outside: string;
    beforeEach(async () => {
      root = await realpath(await mkdtemp(path.join(os.tmpdir(), "canvas-root-")));
      outside = await realpath(await mkdtemp(path.join(os.tmpdir(), "canvas-outside-")));
    });
    afterEach(async () => {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    });

    it("reads a file inside a configured root", async () => {
      const file = path.join(root, "in.canvas.tsx");
      await writeFile(file, "const a = 1");
      expect(await readCanvasSource({ sourcePath: file }, { sourceRoots: [root] })).toBe("const a = 1");
    });

    it("rejects a file outside every root without reading it", async () => {
      const file = path.join(outside, "out.canvas.tsx");
      await writeFile(file, "const a = 1");
      const readFile = vi.fn(async () => Buffer.from("never"));
      const err = await readCanvasSource({ sourcePath: file }, { sourceRoots: [root], io: { readFile } }).catch((e) => e);
      expect(err.message).toContain("canvas.sourceRoots");
      expect(readFile).not.toHaveBeenCalled();
    });

    it("reports an out-of-root symlink to a non-.canvas.tsx file as a sourceRoots error only, without the target", async () => {
      const target = path.join(outside, "id_rsa-secret.txt");
      await writeFile(target, "top secret");
      const link = path.join(root, "evil.canvas.tsx");
      await symlink(target, link);
      const readFile = vi.fn(async () => Buffer.from("never"));
      const err = await readCanvasSource({ sourcePath: link }, { sourceRoots: [root], io: { readFile } }).catch((e) => e);
      expect(err.message).toContain("canvas.sourceRoots");
      expect(err.message).toContain(root);
      expect(err.message).toContain(link);
      expect(err.message).not.toMatch(/not a \.canvas\.tsx file/);
      expect(err.message).not.toContain(target);
      expect(err.message).not.toContain(outside);
      expect(readFile).not.toHaveBeenCalled();
    });

    it("does not echo the resolved realpath of an out-of-root .canvas.tsx symlink either", async () => {
      const target = path.join(outside, "hidden-name.canvas.tsx");
      await writeFile(target, "const a = 1");
      const link = path.join(root, "link.canvas.tsx");
      await symlink(target, link);
      const err = await readCanvasSource({ sourcePath: link }, { sourceRoots: [root] }).catch((e) => e);
      expect(err.message).toContain("canvas.sourceRoots");
      expect(err.message).not.toContain("hidden-name");
      expect(err.message).not.toContain(outside);
    });

    it("still reports the .canvas.tsx suffix error for an in-root symlink to a non-.canvas.tsx file", async () => {
      const target = path.join(root, "notes.txt");
      await writeFile(target, "x");
      const link = path.join(root, "ok.canvas.tsx");
      await symlink(target, link);
      await expect(readCanvasSource({ sourcePath: link }, { sourceRoots: [root] })).rejects.toThrow(
        /not a \.canvas\.tsx file/,
      );
    });

    it("rejects a symlink inside the root that escapes it", async () => {
      await writeFile(path.join(outside, "secret.canvas.tsx"), "const secret = 1");
      const link = path.join(root, "link.canvas.tsx");
      await symlink(path.join(outside, "secret.canvas.tsx"), link);
      await expect(readCanvasSource({ sourcePath: link }, { sourceRoots: [root] })).rejects.toThrow(
        /canvas\.sourceRoots/,
      );
    });

    it("leaves inline source and unset roots unaffected", async () => {
      expect(await readCanvasSource({ source: "const i = 1" }, { sourceRoots: [root] })).toBe("const i = 1");
      const file = path.join(outside, "free.canvas.tsx");
      await writeFile(file, "const f = 1");
      expect(await readCanvasSource({ sourcePath: file })).toBe("const f = 1");
    });
  });
});
