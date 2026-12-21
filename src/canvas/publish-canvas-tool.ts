import { Type } from "typebox";
import {
  DEFAULT_ACCOUNT_ID,
  jsonResult,
  type AnyAgentTool,
  type OpenClawPluginApi,
} from "openclaw/plugin-sdk/core";
import { ensureActiveBus } from "../bus-registry.js";
import { getNip17Runtime } from "../runtime.js";
import { resolveNip17Account } from "../types.js";
import { resolveCanvasSettings } from "./canvas-config.js";
import { CANVAS_FORMAT } from "./canvas-rumor.js";
import { publishCanvas, type PublishCanvasDetails, type PublishCanvasLog } from "./publish-canvas.js";

const publishCanvasParameters = Type.Object({
  canvasId: Type.String({
    description:
      "Stable canvas id (lowercase slug or UUID). Re-publishing the same id updates that canvas in the viewer.",
  }),
  title: Type.String({ description: "Short display title (max 120 characters)." }),
  sourcePath: Type.Optional(
    Type.String({
      description: "Path to a single self-contained .canvas.tsx on the OpenClaw host. Use this or `source`.",
    }),
  ),
  source: Type.Optional(
    Type.String({ description: "Inline .canvas.tsx source (default export is the React component). Use this or `sourcePath`." }),
  ),
  summary: Type.Optional(Type.String({ description: "Optional short plain-text summary (max 500 characters)." })),
  to: Type.Optional(
    Type.String({
      description:
        "Recipient npub or hex pubkey. Defaults to the active nostr-nip17 direct peer, sole allowFrom, or sole canvas.recipientUsers entry.",
    }),
  ),
  threadId: Type.Optional(
    Type.String({ description: "Thread UUID. Defaults to the thread of the current session, if any." }),
  ),
  parentRumorId: Type.Optional(
    Type.String({ description: "Optional 64-char hex id of the message this canvas answers." }),
  ),
  accountId: Type.Optional(
    Type.String({ description: "NIP-17 account id (defaults to the default account)." }),
  ),
});

export type PublishCanvasToolDetails = PublishCanvasDetails;

type PublishCanvasToolParams = {
  canvasId?: string;
  title?: string;
  sourcePath?: string;
  source?: string;
  summary?: string;
  to?: string;
  threadId?: string;
  parentRumorId?: string;
  accountId?: string;
};

/** Resolve account config + bus and run the compile → upload → publish pipeline. */
export async function publishCanvasForAccount(
  params: PublishCanvasToolParams & {
    sessionKey?: string | null;
    log?: PublishCanvasLog;
  },
): Promise<PublishCanvasDetails> {
  if (typeof params.canvasId !== "string" || typeof params.title !== "string") {
    throw new Error("publish_canvas requires canvasId and title");
  }
  const accountId = params.accountId?.trim() || DEFAULT_ACCOUNT_ID;
  const cfg = getNip17Runtime().config.current({ clone: true });
  const account = resolveNip17Account({ cfg, accountId });
  const settings = resolveCanvasSettings(account.config.canvas, { accountId });
  const bus = await ensureActiveBus(accountId);

  return publishCanvas({
    canvasId: params.canvasId,
    title: params.title,
    source: params.source,
    sourcePath: params.sourcePath,
    summary: params.summary,
    to: params.to,
    threadId: params.threadId,
    parentRumorId: params.parentRumorId,
    accountId,
    sessionKey: params.sessionKey,
    allowFrom: account.config.allowFrom,
    settings,
    bus,
    log: params.log,
  });
}

function buildToolExecute(api: OpenClawPluginApi, sessionKey?: string | null) {
  return async (_toolCallId: string, rawParams: unknown) => {
    const details = await publishCanvasForAccount({
      ...(rawParams as PublishCanvasToolParams),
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

export function createPublishCanvasTool(
  api: OpenClawPluginApi,
  opts?: { sessionKey?: string | null },
): AnyAgentTool {
  return {
    name: "publish_canvas",
    label: "Publish canvas",
    description:
      "Compile a single .canvas.tsx on the host (typecheck + bundle), upload the bundle as a private Fambox share " +
      `for the recipient, and send a gift-wrapped kind-1179 pointer (${CANVAS_FORMAT}) so the chat app can show it. ` +
      "Compile errors are returned verbatim and nothing is sent; fix them and call again with the same canvasId.",
    parameters: publishCanvasParameters,
    execute: buildToolExecute(api, opts?.sessionKey),
  };
}

/** Register the send-only publish_canvas agent tool on the plugin API. */
export function registerPublishCanvasTool(api: OpenClawPluginApi): void {
  api.registerTool(
    (ctx) => createPublishCanvasTool(api, { sessionKey: ctx.sessionKey }),
    {
      name: "publish_canvas",
      optional: true,
      promptGuidance:
        "Call publish_canvas to deliver an interactive view (table, calculator, drill, visual) as a single " +
        "self-contained .canvas.tsx importing only from @homelab/canvas-sdk. It appears in the chat sidebar, not as a chat bubble.",
    },
  );
}
