import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, afterEach } from "vitest";
import { createRumorCache, type RumorRecord } from "./rumor-cache.js";

function makeRecord(id: string): RumorRecord {
  return {
    id,
    kind: 14,
    content: `message ${id}`,
    tags: [["p", "abc".repeat(21)]],
    pubkey: "def".repeat(21),
    created_at: 1700000000,
  };
}

describe("createRumorCache", () => {
  let tempDir: string;

  afterEach(async () => {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("returns undefined for missing ids", () => {
    const cache = createRumorCache();
    expect(cache.get("missing")).toBeUndefined();
  });

  it("stores and retrieves records", () => {
    const cache = createRumorCache();
    const record = makeRecord("a".repeat(64));
    cache.put(record);
    expect(cache.get(record.id)).toEqual(record);
  });

  it("evicts oldest entries when over maxEntries", () => {
    const cache = createRumorCache({ maxEntries: 2 });
    const first = makeRecord("1".repeat(64));
    const second = makeRecord("2".repeat(64));
    const third = makeRecord("3".repeat(64));

    cache.put(first);
    cache.put(second);
    cache.put(third);

    expect(cache.get(first.id)).toBeUndefined();
    expect(cache.get(second.id)).toEqual(second);
    expect(cache.get(third.id)).toEqual(third);
  });

  it("touches entries on get so LRU keeps recently read items", () => {
    const cache = createRumorCache({ maxEntries: 2 });
    const first = makeRecord("1".repeat(64));
    const second = makeRecord("2".repeat(64));
    const third = makeRecord("3".repeat(64));

    cache.put(first);
    cache.put(second);
    cache.get(first.id);
    cache.put(third);

    expect(cache.get(second.id)).toBeUndefined();
    expect(cache.get(first.id)).toEqual(first);
    expect(cache.get(third.id)).toEqual(third);
  });

  it("round-trips through disk on load and flush", async () => {
    tempDir = await mkdtemp(join(tmpdir(), "rumor-cache-"));
    const accountId = "test-account";

    const writer = createRumorCache({ cacheDir: tempDir, maxEntries: 10 });
    const record = makeRecord("f".repeat(64));
    await writer.load(accountId);
    writer.put(record);
    await writer.flush();

    const reader = createRumorCache({ cacheDir: tempDir, maxEntries: 10 });
    await reader.load(accountId);
    expect(reader.get(record.id)).toEqual(record);

    const raw = await readFile(join(tempDir, `${accountId}.json`), "utf-8");
    const parsed = JSON.parse(raw);
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0].id).toBe(record.id);
  });
});
