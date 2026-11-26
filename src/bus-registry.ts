import { DEFAULT_ACCOUNT_ID } from "openclaw/plugin-sdk/core";
import { startNip17Bus, type Nip17BusHandle } from "./nip17-bus.js";
import { getNip17Runtime } from "./runtime.js";
import { resolveNip17Account } from "./types.js";

const activeBuses = new Map<string, Nip17BusHandle>();

export function getActiveNip17Bus(accountId: string): Nip17BusHandle | undefined {
  return activeBuses.get(accountId);
}

export function setActiveNip17Bus(accountId: string, bus: Nip17BusHandle): void {
  activeBuses.set(accountId, bus);
}

export function deleteActiveNip17Bus(accountId: string): void {
  activeBuses.delete(accountId);
}

export async function ensureActiveBus(accountId: string): Promise<Nip17BusHandle> {
  const existing = activeBuses.get(accountId);
  if (existing) return existing;

  const runtime = getNip17Runtime();
  const cfg = runtime.config.current({ clone: true });
  const account = resolveNip17Account({ cfg, accountId });
  if (!account.configured) {
    throw new Error(`NIP-17 account ${accountId} is not configured`);
  }

  // Lazily start an outbound-capable bus when the framework has not already
  // started this account in the current plugin instance.
  const bus = await startNip17Bus({
    accountId: account.accountId,
    privateKey: account.privateKey,
    relays: account.relays,
    discoveryRelays: account.config.discoveryRelays,
    onMessage: async () => {},
    onError: () => {},
  });
  activeBuses.set(account.accountId, bus);
  return bus;
}

export function resolveActiveBusForAccount(accountId?: string | null): Nip17BusHandle | undefined {
  const aid = accountId ?? DEFAULT_ACCOUNT_ID;
  return activeBuses.get(aid) ?? activeBuses.get(DEFAULT_ACCOUNT_ID);
}
