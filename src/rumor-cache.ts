import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

const CACHE_DIR = join(homedir(), ".openclaw", "state", "nostr-nip17", "rumor-cache");
const DEFAULT_MAX_ENTRIES = 2000;
const PERSIST_DEBOUNCE_MS = 2000;

export interface RumorRecord {
  id: string;
  kind: number;
  content: string;
  tags: string[][];
  pubkey: string;
  created_at: number;
}

interface PersistedRumorCache {
  entries: RumorRecord[];
}

export interface RumorCache {
  get(id: string): RumorRecord | undefined;
  put(record: RumorRecord): void;
  load(accountId: string): Promise<void>;
  flush(): Promise<void>;
}

function cacheFilePath(accountId: string): string {
  return join(CACHE_DIR, `${accountId}.json`);
}

export function createRumorCache(options?: {
  maxEntries?: number;
  cacheDir?: string;
}): RumorCache {
  const maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const cacheDir = options?.cacheDir ?? CACHE_DIR;
  const entries = new Map<string, RumorRecord>();
  let accountId: string | null = null;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let persistInFlight: Promise<void> | null = null;

  function filePath(): string {
    if (!accountId) {
      throw new Error("Rumor cache accountId not set");
    }
    return join(cacheDir, `${accountId}.json`);
  }

  function schedulePersist(): void {
    if (!accountId) return;
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistInFlight = persistNow().catch(() => {
        // Caller may pass onError at bus layer; cache failures are non-fatal.
      });
    }, PERSIST_DEBOUNCE_MS);
  }

  async function persistNow(): Promise<void> {
    if (!accountId) return;
    await mkdir(cacheDir, { recursive: true });
    const data: PersistedRumorCache = {
      entries: Array.from(entries.values()),
    };
    await writeFile(filePath(), JSON.stringify(data, null, 2));
  }

  return {
    get(id: string): RumorRecord | undefined {
      const record = entries.get(id);
      if (!record) return undefined;
      // Touch for LRU: re-insert moves to end of Map iteration order.
      entries.delete(id);
      entries.set(id, record);
      return record;
    },

    put(record: RumorRecord): void {
      if (entries.has(record.id)) {
        entries.delete(record.id);
      }
      entries.set(record.id, record);
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (!oldest) break;
        entries.delete(oldest);
      }
      schedulePersist();
    },

    async load(id: string): Promise<void> {
      accountId = id;
      try {
        const raw = await readFile(filePath(), "utf-8");
        const parsed = JSON.parse(raw) as PersistedRumorCache;
        for (const record of parsed.entries ?? []) {
          if (record?.id) {
            entries.set(record.id, record);
          }
        }
        while (entries.size > maxEntries) {
          const oldest = entries.keys().next().value;
          if (!oldest) break;
          entries.delete(oldest);
        }
      } catch {
        // Missing or corrupt cache — start fresh.
      }
    },

    async flush(): Promise<void> {
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      if (persistInFlight) {
        await persistInFlight;
      }
      await persistNow();
    },
  };
}
