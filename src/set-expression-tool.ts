import { Type } from "typebox";
import {
  DEFAULT_ACCOUNT_ID,
  jsonResult,
  type AnyAgentTool,
  type OpenClawPluginApi,
} from "openclaw/plugin-sdk/core";
import { ensureActiveBus } from "./bus-registry.js";
import { CLOSED_EXPRESSIONS } from "./expression-vocabulary.js";
import { resolveExpressionRecipient } from "./expression-peer.js";
import { getNip17Runtime } from "./runtime.js";
import { resolveNip17Account } from "./types.js";

const setExpressionParameters = Type.Object({
  expression: Type.String({
    description: `Closed-vocabulary mood string (${CLOSED_EXPRESSIONS.join(", ")}). Unknown values coerce to neutral.`,
  }),
  to: Type.Optional(
    Type.String({
      description:
        "Recipient npub or hex pubkey. Defaults to the active nostr-nip17 direct peer or sole allowFrom.",
    }),
  ),
  accountId: Type.Optional(
    Type.String({
      description: "NIP-17 account id (defaults to the default account).",
    }),
  ),
});

export type SetExpressionToolDetails = {
  expression: string;
  coerced: boolean;
  rumorId: string;
  wrapId: string;
  to: string;
  accountId: string;
};

export async function publishSetExpression(params: {
  expression: string;
  to?: string;
  accountId?: string;
  sessionKey?: string | null;
  allowFrom?: readonly (string | number)[] | null;
  log?: {
    info?: (msg: string) => void;
    warn?: (msg: string) => void;
    error?: (msg: string) => void;
  };
}): Promise<SetExpressionToolDetails> {
  const accountId = params.accountId?.trim() || DEFAULT_ACCOUNT_ID;
  const bus = await ensureActiveBus(accountId);

  let allowFrom = params.allowFrom;
  if (allowFrom === undefined) {
    try {
      const cfg = getNip17Runtime().config.current({ clone: true });
      allowFrom = resolveNip17Account({ cfg, accountId }).config.allowFrom;
    } catch {
      allowFrom = undefined;
    }
  }

  const recipient = resolveExpressionRecipient({
    to: params.to,
    sessionKey: params.sessionKey,
    allowFrom,
  });

  try {
    const result = await bus.sendExpression(recipient, params.expression);
    const summary =
      `expression published rumorId=${result.rumorId} wrapId=${result.wrapId}` +
      ` account=${accountId}` +
      (result.coerced ? " coerced=true" : "");
    params.log?.info?.(summary);
    if (result.coerced) {
      params.log?.warn?.(
        `set_expression coerced input to ${result.expression} (rumorId=${result.rumorId})`,
      );
    }
    return {
      expression: result.expression,
      coerced: result.coerced,
      rumorId: result.rumorId,
      wrapId: result.wrapId,
      to: recipient,
      accountId,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    params.log?.error?.(`expression publish failed account=${accountId}: ${message}`);
    throw err;
  }
}

function buildToolExecute(api: OpenClawPluginApi, sessionKey?: string | null) {
  return async (
    _toolCallId: string,
    rawParams: unknown,
  ) => {
    const params = rawParams as {
      expression?: string;
      to?: string;
      accountId?: string;
    };
    if (typeof params.expression !== "string" || !params.expression.trim()) {
      throw new Error("set_expression requires a non-empty expression string");
    }

    const details = await publishSetExpression({
      expression: params.expression,
      to: params.to,
      accountId: params.accountId,
      sessionKey,
      log: {
        info: (msg) => api.logger.info(msg),
        warn: (msg) => api.logger.warn(msg),
        error: (msg) => api.logger.error(msg),
      },
    });

    return jsonResult(details);
  };
}

export function createSetExpressionTool(
  api: OpenClawPluginApi,
  opts?: { sessionKey?: string | null },
): AnyAgentTool {
  return {
    name: "set_expression",
    label: "Set expression",
    description:
      "Publish the agent's current mood as a gift-wrapped Nostr expression rumor (kind 1178) to the human chat peer. " +
      `Use a closed vocabulary value: ${CLOSED_EXPRESSIONS.join(", ")}.`,
    parameters: setExpressionParameters,
    execute: buildToolExecute(api, opts?.sessionKey),
  };
}

/** Register the send-only set_expression agent tool on the plugin API. */
export function registerSetExpressionTool(api: OpenClawPluginApi): void {
  api.registerTool(
    (ctx) => createSetExpressionTool(api, { sessionKey: ctx.sessionKey }),
    {
      name: "set_expression",
      optional: true,
      promptGuidance:
        "Call set_expression with a closed mood string when your emotional state changes. " +
        "This updates the peer Face panel; it does not send a chat bubble. " +
        "Preferred shortcut for normal replies: append `[[expression:<mood>]]` on its own line — the channel strips it and publishes the mood, so no extra tool call is needed.",
    },
  );
}
