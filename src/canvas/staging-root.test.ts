import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compileCanvas } from "./compiler.js";
import { defaultStagingDir, ensureStagingRoot } from "./staging-root.js";

const posix = process.platform !== "win32";
const describePosix = posix ? describe : describe.skip;

let base: string;

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), "canvas-staging-root-test-"));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("defaultStagingDir", () => {
  it("is per user when a uid is available", () => {
    expect(defaultStagingDir({ getuid: () => 1234 })).toBe(
      path.join(os.tmpdir(), "openclaw-nostr-nip17-canvas-1234"),
    );
  });

  it("falls back to the shared name where there is no uid (Windows)", () => {
    expect(defaultStagingDir({})).toBe(path.join(os.tmpdir(), "openclaw-nostr-nip17-canvas"));
  });
});

describePosix("ensureStagingRoot", () => {
  const uid = () => process.getuid!();

  it("creates a missing root owner-only", async () => {
    const root = path.join(base, "fresh");
    await ensureStagingRoot(root, { getuid: uid });
    const info = await stat(root);
    expect(info.isDirectory()).toBe(true);
    expect(info.mode & 0o077).toBe(0);
  });

  it("accepts a pre-existing root that is owned by us with no group/other bits", async () => {
    const root = path.join(base, "safe");
    await mkdir(root, { mode: 0o700 });
    await expect(ensureStagingRoot(root, { getuid: uid })).resolves.toBeUndefined();
  });

  it("rejects a symlink root, naming the path and the fix", async () => {
    const target = path.join(base, "target");
    await mkdir(target, { mode: 0o700 });
    const root = path.join(base, "link");
    await symlink(target, root);
    const err = await ensureStagingRoot(root, { getuid: uid }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain(root);
    expect(err.message).toMatch(/symlink/);
    expect(err.message).toContain("canvas.stagingDir");
  });

  it("rejects a root that is not a directory", async () => {
    const root = path.join(base, "file");
    await writeFile(root, "x");
    await expect(ensureStagingRoot(root, { getuid: uid })).rejects.toThrow(/not a directory/);
  });

  it("rejects a root owned by another user", async () => {
    const root = path.join(base, "foreign");
    await mkdir(root, { mode: 0o700 });
    const err = await ensureStagingRoot(root, { getuid: () => uid() + 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain(root);
    expect(err.message).toMatch(/owned by uid \d+, not the current uid/);
  });

  it.each([0o750, 0o705, 0o777])("rejects a root with mode %o, naming chmod 700", async (mode) => {
    const root = path.join(base, `mode-${mode.toString(8)}`);
    await mkdir(root, { mode: 0o700 });
    await chmod(root, mode);
    const err = await ensureStagingRoot(root, { getuid: uid }).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain(root);
    expect(err.message).toContain(`chmod 700 ${root}`);
  });

  it("skips the owner and mode checks when getuid is unavailable", async () => {
    const root = path.join(base, "open");
    await mkdir(root, { mode: 0o700 });
    await chmod(root, 0o777);
    await expect(ensureStagingRoot(root, {})).resolves.toBeUndefined();
  });

  it("still rejects a symlink when getuid is unavailable", async () => {
    const target = path.join(base, "target");
    await mkdir(target);
    const root = path.join(base, "link");
    await symlink(target, root);
    await expect(ensureStagingRoot(root, {})).rejects.toThrow(/symlink/);
  });
});

describePosix("compileCanvas staging root", () => {
  const source = "export default function X() { return <div />; }";

  it("rejects a pre-existing group/other-accessible configured stagingDir before staging anything", async () => {
    const root = path.join(base, "shared");
    await mkdir(root, { mode: 0o700 });
    await chmod(root, 0o755);
    await expect(compileCanvas({ source, canvasId: "x", stagingDir: root })).rejects.toThrow(/chmod 700/);
  });

  it("accepts a safe pre-existing configured stagingDir", async () => {
    const root = path.join(base, "mine");
    await mkdir(root, { mode: 0o700 });
    const compiled = await compileCanvas({ source, canvasId: "x", stagingDir: root });
    await compiled.cleanup();
  });
});
