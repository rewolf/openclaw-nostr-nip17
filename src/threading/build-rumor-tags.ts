import {
  buildKind14ImetaTags,
  type Kind14ImetaAttachment,
} from "../kind14-imeta-tags.js";
import { normalizeThreadId } from "./tags.js";

export function buildDmRumorTags(params: {
  peerPubkey: string;
  threadId?: string;
  subject?: string;
  imeta?: readonly Kind14ImetaAttachment[];
}): string[][] {
  const tags: string[][] = [["p", params.peerPubkey]];

  const threadId = params.threadId ? normalizeThreadId(params.threadId) : undefined;
  if (threadId) {
    tags.push(["thread", threadId]);
  }

  const subject = params.subject?.trim();
  if (subject) {
    tags.push(["subject", subject]);
  }

  tags.push(...buildKind14ImetaTags(params.imeta ?? []));
  return tags;
}
