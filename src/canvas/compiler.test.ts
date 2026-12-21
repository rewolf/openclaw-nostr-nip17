import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CanvasCompileError, compileCanvas, sha256Hex, withTimeout } from "./compiler.js";
import { CANVAS_SDK_DTS } from "./sdk-types.js";

const GOOD = `
import { useState, useMemo, useTheme, useCanvasState, type CSSProperties } from "@homelab/canvas-sdk";

export default function Counter() {
  const theme = useTheme();
  const [count, setCount] = useState(0);
  const [label] = useCanvasState("label", "Clicks");
  const doubled = useMemo(() => count * 2, [count]);
  const style: CSSProperties = { color: theme.colors.text, fontFamily: theme.fontFamily };
  return (
    <button style={style} onClick={() => setCount(count + 1)}>
      {label}: {count} ({doubled})
    </button>
  );
}
`;

let stagingDir: string;

beforeEach(async () => {
  stagingDir = await mkdtemp(path.join(os.tmpdir(), "canvas-compiler-test-"));
});

afterEach(async () => {
  await rm(stagingDir, { recursive: true, force: true });
});

describe("withTimeout", () => {
  it("resolves with the result when it settles in time", async () => {
    await expect(withTimeout(async () => 42, 1000, () => new Error("late"))).resolves.toBe(42);
  });

  it("rejects with the timeout error (after running its hook) when the work hangs", async () => {
    const hook = vi.fn(() => new Error("timed out"));
    await expect(withTimeout(() => new Promise<never>(() => {}), 5, hook)).rejects.toThrow("timed out");
    expect(hook).toHaveBeenCalledTimes(1);
  });
});

describe("compileCanvas", () => {
  it("typechecks and bundles to CJS with react and the SDK left external", async () => {
    const compiled = await compileCanvas({ source: GOOD, canvasId: "counter", stagingDir });
    const text = compiled.js.toString("utf8");

    expect(compiled.fileName).toBe("counter.canvas.js");
    expect(text).toContain('require("@homelab/canvas-sdk")');
    expect(text).toContain('require("react/jsx-runtime")');
    expect(text).toContain("module.exports");
    expect(text).not.toContain("createElement(");
  });

  it("hashes the exact compiled bytes that are written to disk", async () => {
    const compiled = await compileCanvas({ source: GOOD, canvasId: "counter", stagingDir });
    const onDisk = await readFile(compiled.jsPath);

    expect(onDisk.equals(compiled.js)).toBe(true);
    expect(compiled.sha256).toBe(createHash("sha256").update(onDisk).digest("hex"));
    expect(compiled.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex(Buffer.from("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("stages the SDK declaration and tsconfig next to the source", async () => {
    const compiled = await compileCanvas({ source: GOOD, canvasId: "counter", stagingDir });
    const dir = path.dirname(compiled.sourcePath);
    expect(await readFile(path.join(dir, "sdk.d.ts"), "utf8")).toBe(CANVAS_SDK_DTS);
    const tsconfig = JSON.parse(await readFile(path.join(dir, "tsconfig.json"), "utf8"));
    expect(tsconfig.compilerOptions.noEmit).toBe(true);
    expect(tsconfig.compilerOptions.jsx).toBe("react-jsx");
  });

  it("returns type errors to the agent and does not emit a bundle", async () => {
    const source = `
      import { useState } from "@homelab/canvas-sdk";
      export default function Bad() {
        const [n] = useState(0);
        const s: string = n;
        return <div>{s}</div>;
      }
    `;
    const err = await compileCanvas({ source, canvasId: "bad", stagingDir }).catch((e) => e);

    expect(err).toBeInstanceOf(CanvasCompileError);
    expect(err.phase).toBe("typecheck");
    expect(err.diagnostics).toContain("bad.canvas.tsx(");
    expect(err.diagnostics).toContain("TS2322");
    expect(err.message).toContain("Canvas typecheck failed");
    expect(await readdir(stagingDir)).toEqual([]);
  });

  it("stages each compile in its own directory and cleanup() removes it", async () => {
    const [a, b] = await Promise.all([
      compileCanvas({ source: GOOD, canvasId: "counter", stagingDir }),
      compileCanvas({ source: GOOD, canvasId: "counter", stagingDir }),
    ]);
    expect(path.dirname(a.jsPath)).not.toBe(path.dirname(b.jsPath));
    expect(a.sha256).toBe(b.sha256);
    expect(await readdir(stagingDir)).toHaveLength(2);

    await a.cleanup();
    await a.cleanup();
    expect(await readdir(stagingDir)).toEqual([path.basename(path.dirname(b.jsPath))]);
    await b.cleanup();
    expect(await readdir(stagingDir)).toEqual([]);
  });

  it("aborts a typecheck that exceeds the timeout and leaves no staging files", async () => {
    const err = await compileCanvas({ source: GOOD, canvasId: "slow", stagingDir, timeoutMs: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(CanvasCompileError);
    expect(err.phase).toBe("typecheck");
    expect(err.diagnostics).toContain("timed out after 0 ms");
    expect(await readdir(stagingDir)).toEqual([]);
  });

  it("rejects imports that the viewer does not provide", async () => {
    const source = `import _ from "lodash"; export default function X() { return <div>{String(_)}</div>; }`;
    const err = await compileCanvas({ source, canvasId: "lodash", stagingDir }).catch((e) => e);
    expect(err).toBeInstanceOf(CanvasCompileError);
    expect(err.diagnostics).toContain("TS2307");
  });

  it("rejects an invalid canvas id and empty or oversized source before staging", async () => {
    await expect(compileCanvas({ source: GOOD, canvasId: "../evil", stagingDir })).rejects.toThrow(/canvasId/);
    await expect(compileCanvas({ source: "  ", canvasId: "empty", stagingDir })).rejects.toThrow(/empty/);
    await expect(
      compileCanvas({ source: "x".repeat(300 * 1024), canvasId: "big", stagingDir }),
    ).rejects.toThrow(/limit/);
  });
});
