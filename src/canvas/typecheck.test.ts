import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CanvasCompileError, compileCanvas } from "./compiler.js";
import { findForbiddenReferenceDirectives } from "./typecheck.js";
import { redactHostPaths, redactPathSpecifiers } from "./typecheck-host.js";

const SECRET = "TOP-SECRET-HOST-CONTENT";

let stagingDir: string;
let hostDir: string;

beforeEach(async () => {
  stagingDir = await mkdtemp(path.join(os.tmpdir(), "canvas-typecheck-stage-"));
  hostDir = await mkdtemp(path.join(os.tmpdir(), "canvas-typecheck-host-"));
  await writeFile(path.join(hostDir, "helper.ts"), `export const leaked = "${SECRET}";`);
  await writeFile(path.join(hostDir, "types.d.ts"), `declare const hostSecret: "${SECRET}"; export default hostSecret;`);
  await writeFile(path.join(hostDir, "global.d.ts"), `declare const globalHostSecret: "${SECRET}";`);
});

afterEach(async () => {
  await rm(stagingDir, { recursive: true, force: true });
  await rm(hostDir, { recursive: true, force: true });
});

const compileError = async (source: string): Promise<CanvasCompileError> => {
  const err = await compileCanvas({ source, canvasId: "oracle", stagingDir }).catch((e) => e);
  expect(err).toBeInstanceOf(CanvasCompileError);
  return err as CanvasCompileError;
};

const component = (body: string) => `export default function X() {\n${body}\n  return <div />;\n}\n`;

/** No host path outside the staging dir and no host file content may appear in what the agent sees. */
const expectNoHostLeak = (err: CanvasCompileError) => {
  const everything = `${err.diagnostics}\n${err.message}`;
  expect(everything).not.toContain(SECRET);
  expect(everything).not.toContain(hostDir);
};

describe("typecheck does not read host files (diagnostics oracle)", () => {
  it("does not load an imported absolute host .ts: no content-derived type errors", async () => {
    const helper = path.join(hostDir, "helper.ts");
    const err = await compileError(
      `import { leaked } from ${JSON.stringify(helper)};\nconst n: number = leaked;\n${component("")}`,
    );
    expect(err.phase).toBe("typecheck");
    expect(err.diagnostics).toContain("TS2307");
    expectNoHostLeak(err);
  });

  it("does not load an imported absolute host .d.ts", async () => {
    const dts = path.join(hostDir, "types.d.ts");
    const err = await compileError(
      `import hostSecret from ${JSON.stringify(dts)};\nconst n: number = hostSecret;\n${component("")}`,
    );
    expect(err.diagnostics).toContain("TS2307");
    expectNoHostLeak(err);
  });

  it("does not load a relative import that climbs out of the staging dir", async () => {
    // The compile stages into <stagingDir>/oracle-XXXXXX/, one level below stagingDir.
    const relative = `../${path.relative(stagingDir, path.join(hostDir, "helper.ts")).replace(/\.ts$/, "")}`;
    const err = await compileError(`import { leaked } from ${JSON.stringify(relative)};\nconst n: number = leaked;\n${component("")}`);
    expect(err.diagnostics).toContain("TS2307");
    expectNoHostLeak(err);
  });

  it("does not load a file: URL import", async () => {
    const err = await compileError(
      `import { leaked } from ${JSON.stringify(`file://${path.join(hostDir, "helper.ts")}`)};\nconst n: number = leaked;\n${component("")}`,
    );
    expectNoHostLeak(err);
  });

  it("cannot see an ambient global declared in a host file", async () => {
    const err = await compileError(component("const n: number = globalHostSecret; void n;"));
    expect(err.diagnostics).toContain("globalHostSecret");
    expect(err.diagnostics).toContain("TS2304");
    expectNoHostLeak(err);
  });

  it("does not pick up host @types or other packages (bare specifiers stay unresolved)", async () => {
    const err = await compileError(`import fs from "node:fs";\nvoid fs;\n${component("")}`);
    expect(err.diagnostics).toContain("TS2307");
    expectNoHostLeak(err);
  });

  it("does not echo react type declaration paths in type error text", async () => {
    const source = `import { useState } from "react";\nexport default function X() {\n  const [n] = useState(0);\n  const el: string = <div>{n}</div>;\n  return el as never;\n}\n`;
    const err = await compileError(source);
    expect(err.diagnostics).toContain("TS2322");
    expect(err.diagnostics).not.toMatch(/node_modules|@types\/react/);
  });

  it("still typechecks against the staged SDK, react and the TS lib", async () => {
    const source = `import { useState } from "react";\nimport { useTheme } from "@homelab/canvas-sdk";\nexport default function Ok() {\n  const t = useTheme();\n  const [n] = useState(0);\n  const m = new Map<string, number>([["a", n]]);\n  return <div style={{ color: t.colors.text }} onClick={(e) => e.currentTarget.blur()}>{m.size}{document.title}</div>;\n}\n`;
    const compiled = await compileCanvas({ source, canvasId: "ok", stagingDir });
    await compiled.cleanup();
  });
});

describe("reference directives are rejected early", () => {
  it("rejects /// <reference path>, naming the directive and not reading the target", async () => {
    const target = path.join(hostDir, "global.d.ts");
    const err = await compileError(`/// <reference path=${JSON.stringify(target)} />\n${component("")}`);
    expect(err.phase).toBe("typecheck");
    expect(err.diagnostics).toContain('/// <reference path="..." />');
    expect(err.diagnostics).toContain("line 1");
    expectNoHostLeak(err);
    expect(await readdir(stagingDir)).toEqual([]);
  });

  it("rejects /// <reference types>", async () => {
    const err = await compileError(`/// <reference types="node" />\n${component("")}`);
    expect(err.diagnostics).toContain('/// <reference types="..." />');
  });

  it("rejects a directive that follows other comments", async () => {
    const err = await compileError(`// header\n/* block */\n/// <reference path="./x.d.ts" />\n${component("")}`);
    expect(err.diagnostics).toContain("line 3");
  });

  it("does not trip on the text inside a string or an ordinary comment", async () => {
    const source = `// see /// <reference path="x" /> for details\nexport default function X() {\n  const s = '/// <reference path="x" />';\n  return <div>{s}</div>;\n}\n`;
    const compiled = await compileCanvas({ source, canvasId: "text", stagingDir });
    await compiled.cleanup();
  });

  it("findForbiddenReferenceDirectives lists path and types directives with line numbers", async () => {
    const found = await findForbiddenReferenceDirectives(
      `/// <reference path="a.d.ts" />\n/// <reference types="b" />\n/// <reference lib="dom" />\nexport {};\n`,
    );
    expect(found).toEqual([
      { kind: "path", line: 1 },
      { kind: "types", line: 2 },
    ]);
  });
});

describe("redactHostPaths", () => {
  it("replaces each known host directory with its label, longest first", () => {
    const text = "see /opt/app/node_modules/@types/react/index.d.ts and /opt/app/node_modules/typescript/lib/lib.dom.d.ts";
    const redacted = redactHostPaths(text, [
      { dir: "/opt/app/node_modules/@types/react", label: "<react-types>" },
      { dir: "/opt/app/node_modules/typescript/lib", label: "<typescript-lib>" },
      { dir: "/opt/app/node_modules", label: "<node_modules>" },
    ]);
    expect(redacted).toBe("see <react-types>/index.d.ts and <typescript-lib>/lib.dom.d.ts");
  });
});

describe("redactPathSpecifiers", () => {
  it.each(["/etc/hosts.ts", "file:///etc/hosts", "C:\\Users\\x\\y.ts", "../../etc/x", ".."])(
    "redacts the path-like specifier %s",
    (specifier) => {
      const text = `a.canvas.tsx(1,1): error TS2307: Cannot find module '${specifier}' or its corresponding type declarations.`;
      expect(redactPathSpecifiers(text)).toBe(
        "a.canvas.tsx(1,1): error TS2307: Cannot find module '<path redacted>' or its corresponding type declarations.",
      );
    },
  );

  it.each(["lodash", "./local", "@scope/pkg", "node:fs"])("keeps the harmless specifier %s", (specifier) => {
    const text = `error TS2307: Cannot find module '${specifier}' or its corresponding type declarations.`;
    expect(redactPathSpecifiers(text)).toBe(text);
  });
});
