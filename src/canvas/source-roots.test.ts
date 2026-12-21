import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertInsideSourceRoots, isInside } from "./source-roots.js";

let base: string;

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(os.tmpdir(), "canvas-source-roots-test-")));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

describe("isInside", () => {
  it("matches the root itself and descendants but not siblings or prefixes", () => {
    expect(isInside("/a/b", "/a/b")).toBe(true);
    expect(isInside("/a/b", "/a/b/c/d.canvas.tsx")).toBe(true);
    expect(isInside("/a/b", "/a/bc/d.canvas.tsx")).toBe(false);
    expect(isInside("/a/b", "/a/d.canvas.tsx")).toBe(false);
    expect(isInside("/a/b", "/etc/passwd")).toBe(false);
  });
});

describe("assertInsideSourceRoots", () => {
  it("does nothing when no roots are configured", async () => {
    await expect(assertInsideSourceRoots("/anywhere/x.canvas.tsx", undefined)).resolves.toBeUndefined();
  });

  it("accepts a path inside a root (any of several)", async () => {
    const rootA = path.join(base, "a");
    const rootB = path.join(base, "b");
    await mkdir(rootA);
    await mkdir(path.join(rootB, "sub"), { recursive: true });
    const file = path.join(rootB, "sub", "x.canvas.tsx");
    await writeFile(file, "x");
    await expect(assertInsideSourceRoots(file, [rootA, rootB])).resolves.toBeUndefined();
  });

  it("rejects a path outside every root, naming the setting and the roots", async () => {
    const root = path.join(base, "allowed");
    await mkdir(root);
    const outside = path.join(base, "elsewhere.canvas.tsx");
    await writeFile(outside, "x");
    const err = await assertInsideSourceRoots(outside, [root]).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("canvas.sourceRoots");
    expect(err.message).toContain(root);
    // The resolved path of an out-of-root file is never echoed (weak existence / symlink-target oracle).
    expect(err.message).not.toContain(outside);
  });

  it("rejects a symlink escape: the caller's realpath lands outside the root", async () => {
    const root = path.join(base, "allowed");
    const secret = path.join(base, "secret");
    await mkdir(root);
    await mkdir(secret);
    await writeFile(path.join(secret, "s.canvas.tsx"), "x");
    await symlink(path.join(secret, "s.canvas.tsx"), path.join(root, "link.canvas.tsx"));
    const resolved = await realpath(path.join(root, "link.canvas.tsx"));
    await expect(assertInsideSourceRoots(resolved, [root])).rejects.toThrow(/outside the allowed canvas\.sourceRoots/);
  });

  it("accepts a root that is itself a symlink to a directory holding the file (roots are realpath'd too)", async () => {
    const real = path.join(base, "real");
    await mkdir(real);
    const file = path.join(real, "x.canvas.tsx");
    await writeFile(file, "x");
    const rootLink = path.join(base, "root-link");
    await symlink(real, rootLink);
    await expect(assertInsideSourceRoots(file, [rootLink])).resolves.toBeUndefined();
  });

  it("ignores a root that does not exist and treats an empty list as allowing nothing", async () => {
    const file = path.join(base, "x.canvas.tsx");
    await writeFile(file, "x");
    await expect(assertInsideSourceRoots(file, [path.join(base, "missing")])).rejects.toThrow(/canvas\.sourceRoots/);
    await expect(assertInsideSourceRoots(file, [])).rejects.toThrow(/none configured/);
  });
});
