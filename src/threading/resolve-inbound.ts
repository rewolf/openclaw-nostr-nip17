import type { ParentContext } from "../inbound-parent-context.js";
import { parseThreadTag, parseThreadTagWithWarnings } from "./tags.js";

export function resolveInboundThreadId(params: {
  tags: string[][] | undefined;
  parentContext?: ParentContext;
  inheritFromParent: boolean;
  enabled: boolean;
  onWarning?: (message: string) => void;
}): string | undefined {
  if (!params.enabled) {
    return undefined;
  }

  const parsed = parseThreadTagWithWarnings(params.tags);
  if (parsed.warnings) {
    for (const warning of parsed.warnings) {
      params.onWarning?.(warning);
    }
  }
  if (parsed.threadId) {
    return parsed.threadId;
  }

  if (params.inheritFromParent && params.parentContext?.status === "resolved") {
    return parseThreadTag(params.parentContext.record.tags);
  }

  return undefined;
}
