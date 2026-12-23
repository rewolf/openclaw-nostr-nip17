import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CanvasConfigSchema } from "../config-schema.js";
import { compileCanvas } from "./compiler.js";
import { CANVAS_SDK_DTS } from "./sdk-types.js";

const read = (relative: string) => readFileSync(new URL(`../../${relative}`, import.meta.url), "utf8");

describe("canvas docs stay in sync with the SDK declaration", () => {
  it.each(["docs/technical/canvases.md", "skills/publish-canvas/SKILL.md"])(
    "%s embeds the exact sdk.d.ts",
    (file) => {
      expect(read(file)).toContain(CANVAS_SDK_DTS.trimEnd());
    },
  );

  it("README links the canvas docs and skill", () => {
    const readme = read("README.md");
    expect(readme).toContain("docs/technical/canvases.md");
    expect(readme).toContain("skills/publish-canvas/SKILL.md");
  });

  it("README documents every canvas.* config key", () => {
    const readme = read("README.md");
    for (const key of Object.keys(CanvasConfigSchema.shape)) {
      expect(readme).toContain(`| \`canvas.${key}\``);
    }
  });

  it("canvases.md documents the hardening settings and the upgrade notes", () => {
    const doc = read("docs/technical/canvases.md");
    for (const key of Object.keys(CanvasConfigSchema.shape)) {
      expect(doc).toContain(key);
    }
    for (const heading of ["### Staging root", "### Typecheck confinement", "### `rawResourceUrl` origin check", "### Sensitive keys"]) {
      expect(doc).toContain(heading);
    }
    expect(doc).toContain("## Upgrading from the TODO-3720 behavior");
  });

  it("the skill tells the agent about reference directives and sourceRoots", () => {
    const skill = read("skills/publish-canvas/SKILL.md");
    expect(skill).toContain("canvas.sourceRoots");
    expect(skill).toContain("reference path");
  });

  it("the skill links its bundled theme reference", () => {
    const skill = read("skills/publish-canvas/SKILL.md");
    expect(skill).toContain("THEMES.md");
    const themes = read("skills/publish-canvas/THEMES.md");
    for (const id of ["miami-daylight", "pastel-terminal", "pastel-lab", "tron-grid", "cyber-blueprint"]) {
      expect(themes).toContain(`id: "${id}"`);
    }
  });

  it("the skill ships in the package and is self-contained", () => {
    const pkg = JSON.parse(read("package.json")) as { files: string[] };
    expect(pkg.files).toContain("skills/**");
    const skill = read("skills/publish-canvas/SKILL.md");
    expect(skill).not.toContain("docs/technical");
    expect(read("docs/technical/canvases.md")).toContain("## Install the skill");
  });

  it("the skill's example canvas typechecks and bundles", async () => {
    const match = /```tsx\n([\s\S]*?)```/.exec(read("skills/publish-canvas/SKILL.md"));
    expect(match).not.toBeNull();
    const stagingDir = await mkdtemp(path.join(os.tmpdir(), "canvas-docs-test-"));
    try {
      const compiled = await compileCanvas({ source: match![1]!, canvasId: "loan-calculator", stagingDir });
      expect(compiled.sha256).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      await rm(stagingDir, { recursive: true, force: true });
    }
  });
});
