import type {
  ChannelMessageActionAdapter,
  ChannelMessageActionDiscoveryContext,
  ChannelMessageToolDiscovery,
  ChannelToolSend,
} from "openclaw/plugin-sdk/channel-contract";
import {
  listNip17AccountIds,
  resolveNip17Account,
} from "./types.js";

function normalizeOptionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function listSendableAccounts(cfg: ChannelMessageActionDiscoveryContext["cfg"], accountId?: string | null) {
  const accounts = accountId
    ? [resolveNip17Account({ cfg, accountId })]
    : listNip17AccountIds(cfg).map((listedAccountId) =>
        resolveNip17Account({ cfg, accountId: listedAccountId }),
      );
  return accounts.filter((account) => account.enabled && account.configured);
}

export function describeNip17MessageTool({
  cfg,
  accountId,
}: ChannelMessageActionDiscoveryContext): ChannelMessageToolDiscovery | null {
  return listSendableAccounts(cfg, accountId).length > 0 ? { actions: ["send"] } : null;
}

function extractNip17ToolSend(args: Record<string, unknown>): ChannelToolSend | null {
  if (normalizeOptionalString(args.action) !== "send") {
    return null;
  }
  const to = normalizeOptionalString(args.to) ?? normalizeOptionalString(args.target);
  if (!to) {
    return null;
  }
  return {
    to,
    accountId: normalizeOptionalString(args.accountId),
  };
}

export const nip17MessageActions: ChannelMessageActionAdapter = {
  describeMessageTool: describeNip17MessageTool,
  prepareSendPayload: ({ ctx, payload }) => (ctx.action === "send" ? payload : null),
  extractToolSend: ({ args }) => extractNip17ToolSend(args),
};
