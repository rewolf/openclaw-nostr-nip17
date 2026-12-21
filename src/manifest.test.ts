import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { CanvasConfigSchema, isSensitiveField, Nip17AccountConfigSchema } from "./config-schema.js";

type Hints = Record<string, { sensitive?: boolean }>;
type JsonSchemaObject = { properties: Record<string, JsonSchemaObject & { additionalProperties?: JsonSchemaObject }> };

const manifest = JSON.parse(readFileSync(new URL("../openclaw.plugin.json", import.meta.url), "utf8")) as {
  channelConfigs: Record<string, { uiHints: Hints; schema: JsonSchemaObject }>;
};
const channel = manifest.channelConfigs["nostr-nip17"]!;

/** Config paths whose values are secrets; the manifest and the zod schema must both flag them. */
const SENSITIVE_PATHS = [
  "privateKey",
  "canvas.sharingToken",
  "accounts.*.privateKey",
  "accounts.*.canvas.sharingToken",
];

const isSensitiveInSchema = isSensitiveField;

describe("sensitive config keys", () => {
  it.each(SENSITIVE_PATHS)("manifest uiHints marks %s sensitive", (key) => {
    expect(channel.uiHints[key]?.sensitive).toBe(true);
  });

  it("flags only the secret keys in the manifest", () => {
    const flagged = Object.entries(channel.uiHints)
      .filter(([, hint]) => hint.sensitive)
      .map(([key]) => key)
      .sort();
    expect(flagged).toEqual([...SENSITIVE_PATHS].sort());
  });

  it("zod schema flags privateKey and canvas.sharingToken sensitive (and nothing else near them)", () => {
    expect(isSensitiveInSchema(Nip17AccountConfigSchema.shape.privateKey)).toBe(true);
    expect(isSensitiveInSchema(CanvasConfigSchema.shape.sharingToken)).toBe(true);
    expect(isSensitiveInSchema(CanvasConfigSchema.shape.sharingBaseUrl)).toBe(false);
    expect(isSensitiveInSchema(Nip17AccountConfigSchema.shape.name)).toBe(false);
  });

  it("the annotation adds no unknown keyword to the generated JSON Schema", () => {
    const json = JSON.stringify(z.toJSONSchema(Nip17AccountConfigSchema));
    expect(json).not.toContain("sensitive");
  });

  it("the sensitive annotation does not change validation", () => {
    expect(Nip17AccountConfigSchema.safeParse({ privateKey: "nsec1x", canvas: { sharingToken: "fat_x" } }).success).toBe(true);
    expect(Nip17AccountConfigSchema.safeParse({ privateKey: 1 }).success).toBe(false);
  });
});

describe("manifest canvas schema", () => {
  const canvasKeys = Object.keys(CanvasConfigSchema.shape).sort();
  const topLevel = channel.schema.properties.canvas!;
  const perAccount = channel.schema.properties.accounts!.additionalProperties!.properties.canvas!;

  it.each([
    ["top level", topLevel],
    ["per account", perAccount],
  ])("%s declares every canvas.* config key", (_label, schema) => {
    expect(Object.keys(schema.properties).sort()).toEqual(canvasKeys);
  });

  it("declares the new hardening keys", () => {
    expect(canvasKeys).toEqual(expect.arrayContaining(["allowedRawOrigins", "sourceRoots"]));
  });
});
