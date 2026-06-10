import type { Event } from "nostr-tools";
import { unwrapEvent } from "nostr-tools/nip59";
import { mergeRelayUrls, queryDiscoveryRelays } from "./discovery-relays.js";
import type { RumorCache, RumorRecord } from "./rumor-cache.js";
import type { UntrustedStructuredContextEntry } from "./untrusted-context.js";

const HEX_EVENT_ID = /^[0-9a-fA-F]{64}$/;
export const PARENT_WRAP_SCAN_LIMIT = 300;

export interface ResolvedParent {
  status: "resolved";
  parentId: string;
  record: RumorRecord;
}

export interface ParentUnavailable {
  status: "unavailable";
  parentId: string;
  reason: "not_found";
}

export type ParentContext = ResolvedParent | ParentUnavailable;

export function parseParentEventId(tags: string[][] | undefined): string | undefined {
  if (!tags) return undefined;

  for (const tag of tags) {
    if (tag[0] !== "e" || !tag[1]) continue;
    const id = tag[1].trim();
    if (!HEX_EVENT_ID.test(id)) continue;
    return id.toLowerCase();
  }

  return undefined;
}

export function eventToRumorRecord(event: Event): RumorRecord {
  return {
    id: event.id,
    kind: event.kind,
    content: event.content ?? "",
    tags: event.tags ?? [],
    pubkey: event.pubkey,
    created_at: event.created_at,
  };
}

function rumorFromFetchedEvent(event: Event, sk: Uint8Array): RumorRecord | undefined {
  if (event.kind === 1059) {
    try {
      const rumor = unwrapEvent(event, sk) as unknown as Event;
      if (rumor.kind !== 14 && rumor.kind !== 15) return undefined;
      return eventToRumorRecord(rumor);
    } catch {
      return undefined;
    }
  }

  if (event.kind === 14 || event.kind === 15) {
    return eventToRumorRecord(event);
  }

  return undefined;
}

function toResolved(parentId: string, record: RumorRecord): ResolvedParent {
  return {
    status: "resolved",
    parentId,
    record,
  };
}

function toUnavailable(parentId: string): ParentUnavailable {
  return {
    status: "unavailable",
    parentId,
    reason: "not_found",
  };
}

export async function resolveParentRumor(params: {
  parentId: string;
  cache: RumorCache;
  pool: { querySync: (relays: string[], filter: Record<string, unknown>) => Promise<Event[]> };
  sk: Uint8Array;
  pk: string;
  relays: string[];
  discoveryRelays: string[] | undefined;
  startupLookbackSec: number;
  onError?: (error: Error, context: string) => void;
}): Promise<ParentContext> {
  const { parentId, cache, pool, sk, pk, relays, discoveryRelays, startupLookbackSec, onError } =
    params;

  const cached = cache.get(parentId);
  if (cached) {
    return toResolved(parentId, cached);
  }

  const queryRelays = mergeRelayUrls(relays, queryDiscoveryRelays(discoveryRelays));

  try {
    const byId = await pool.querySync(queryRelays, { ids: [parentId] });
    for (const event of byId ?? []) {
      const record = rumorFromFetchedEvent(event, sk);
      if (record && record.id === parentId) {
        cache.put(record);
        return toResolved(parentId, record);
      }
    }
  } catch (err) {
    onError?.(err as Error, `fetch parent rumor by id ${parentId}`);
  }

  try {
    const since = Math.max(0, Math.floor(Date.now() / 1000) - startupLookbackSec);
    const wraps = await pool.querySync(queryRelays, {
      kinds: [1059],
      "#p": [pk],
      since,
      limit: PARENT_WRAP_SCAN_LIMIT,
    } as Record<string, unknown>);

    for (const wrap of wraps ?? []) {
      const record = rumorFromFetchedEvent(wrap, sk);
      if (record && record.id === parentId) {
        cache.put(record);
        return toResolved(parentId, record);
      }
    }
  } catch (err) {
    onError?.(err as Error, `scan gift wraps for parent rumor ${parentId}`);
  }

  return toUnavailable(parentId);
}

export function buildReplyParentStructuredContext(
  parentContext: ParentContext | undefined,
): UntrustedStructuredContextEntry[] | undefined {
  if (!parentContext) return undefined;

  if (parentContext.status === "resolved") {
    const { record, parentId } = parentContext;
    return [
      {
        label: "Reply parent message",
        source: "nostr-nip17",
        type: "reply_parent",
        payload: {
          parent_id: parentId,
          kind: record.kind,
          pubkey: record.pubkey,
          created_at: record.created_at,
          content: record.content,
        },
      },
    ];
  }

  return [
    {
      label: "Reply parent unavailable",
      source: "nostr-nip17",
      type: "parent_unavailable",
      payload: {
        parent_id: parentContext.parentId,
        reason: parentContext.reason,
      },
    },
  ];
}
