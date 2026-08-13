import type { ParentContext } from "../inbound-parent-context.js";
import {
  type InboundRumorMeta,
  parseSubjectTag,
  resolveInboundThreadId,
  resolveNip17SessionKey,
} from "../threading/index.js";
import type { UntrustedStructuredContextEntry } from "../untrusted-context.js";

export type InboundRouteSnapshot = {
  sessionKey: string;
  mainSessionKey: string;
};

export type InboundDispatchContext = {
  sessionKey: string;
  threadId?: string;
  subject?: string;
  messageThreadId?: string;
  lastRoutePolicy: "main" | "session";
  threadStructuredContext?: UntrustedStructuredContextEntry[];
};

export function deriveLastRoutePolicy(params: {
  sessionKey: string;
  mainSessionKey: string;
}): "main" | "session" {
  return params.sessionKey === params.mainSessionKey ? "main" : "session";
}

export function buildInboundDispatchContext(params: {
  route: InboundRouteSnapshot;
  rumorMeta: InboundRumorMeta;
  parentContext?: ParentContext;
  threadsEnabled?: boolean;
  inheritFromParent?: boolean;
  onThreadWarning?: (message: string) => void;
}): InboundDispatchContext {
  const threadsEnabled = params.threadsEnabled ?? true;
  const inheritFromParent = params.inheritFromParent ?? true;

  const threadId = resolveInboundThreadId({
    tags: params.rumorMeta.tags,
    parentContext: params.parentContext,
    inheritFromParent,
    enabled: threadsEnabled,
    onWarning: params.onThreadWarning,
  });

  const sessionKey = resolveNip17SessionKey({
    baseSessionKey: params.route.sessionKey,
    threadId,
  });

  const subject = threadsEnabled ? parseSubjectTag(params.rumorMeta.tags) : undefined;

  const threadStructuredContext =
    subject && threadId
      ? [
          {
            label: "Thread subject",
            source: "nostr-nip17",
            type: "thread_subject",
            payload: {
              subject,
              thread_id: threadId,
            },
          } satisfies UntrustedStructuredContextEntry,
        ]
      : undefined;

  return {
    sessionKey,
    ...(threadId ? { threadId, messageThreadId: threadId } : {}),
    ...(subject ? { subject } : {}),
    lastRoutePolicy: deriveLastRoutePolicy({
      sessionKey,
      mainSessionKey: params.route.mainSessionKey,
    }),
    ...(threadStructuredContext ? { threadStructuredContext } : {}),
  };
}
