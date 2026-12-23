import { describe, expect, it, vi } from "vitest";
import {
  createDeliveryFailureNotifier,
  createInboundReplyFn,
  createNostrDeliverHandler,
  DELIVERY_FAILURE_NOTICE,
  formatDeliveryFailureNotice,
  isSilentDeliverText,
  mergeHeldDeliverChunks,
  SILENT_REPLY_TOKEN,
} from "./reply-delivery.js";

describe("createInboundReplyFn", () => {
  it("rethrows when sendDm rejects and still calls onError", async () => {
    const sendError = new Error("relay down");
    const sendDm = vi.fn().mockRejectedValue(sendError);
    const onError = vi.fn();

    const replyFn = createInboundReplyFn({
      sendDm,
      onError,
      errorContext: "reply to abc123",
    });

    await expect(replyFn("hello")).rejects.toThrow("relay down");
    expect(sendDm).toHaveBeenCalledWith("hello", {});
    expect(onError).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledWith(sendError, "reply to abc123");
  });

  it("passes threadId and subject to sendDm", async () => {
    const sendDm = vi.fn().mockResolvedValue(undefined);
    const replyFn = createInboundReplyFn({
      sendDm,
      threadId: "a1b2c3d4-e5f6-4123-89ab-ef1234567890",
      subject: "Trip planning",
      errorContext: "reply to abc123",
    });

    await replyFn("hello");

    expect(sendDm).toHaveBeenCalledWith("hello", {
      threadId: "a1b2c3d4-e5f6-4123-89ab-ef1234567890",
      subject: "Trip planning",
    });
  });

  it("delivery failure notifier uses the same threaded replyFn", async () => {
    const sendDm = vi.fn().mockResolvedValue(undefined);
    const replyFn = createInboundReplyFn({
      sendDm,
      threadId: "a1b2c3d4-e5f6-4123-89ab-ef1234567890",
      errorContext: "reply to abc123",
    });
    const notify = createDeliveryFailureNotifier(replyFn);

    await notify(new Error("first"));

    expect(sendDm).toHaveBeenCalledWith(formatDeliveryFailureNotice(), {
      threadId: "a1b2c3d4-e5f6-4123-89ab-ef1234567890",
    });
  });

  it("resolves when sendDm succeeds", async () => {
    const sendDm = vi.fn().mockResolvedValue(undefined);
    const onError = vi.fn();

    const replyFn = createInboundReplyFn({
      sendDm,
      onError,
      errorContext: "reply to abc123",
    });

    await replyFn("hello");
    expect(onError).not.toHaveBeenCalled();
  });
});

describe("silent / held-block helpers", () => {
  it("treats empty and NO_REPLY as silent", () => {
    expect(isSilentDeliverText("")).toBe(true);
    expect(isSilentDeliverText("   ")).toBe(true);
    expect(isSilentDeliverText(SILENT_REPLY_TOKEN)).toBe(true);
    expect(isSilentDeliverText("hello")).toBe(false);
  });

  it("merges held chunks and drops consecutive duplicate text", () => {
    expect(
      mergeHeldDeliverChunks([
        { text: "one", mediaUrls: ["https://cdn.example/a.png"] },
        { text: "one", mediaUrls: ["https://cdn.example/a.png"] },
        { text: "two", mediaUrls: ["https://cdn.example/b.png"] },
      ]),
    ).toEqual({
      text: "one\n\ntwo",
      mediaUrls: ["https://cdn.example/a.png", "https://cdn.example/b.png"],
    });
  });
});

describe("createNostrDeliverHandler", () => {
  const senderPubkey = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";
  const accountId = "default";

  function makeLog() {
    return {
      info: vi.fn(),
      error: vi.fn(),
    };
  }

  it("does not log success when replyFn rejects", async () => {
    const log = makeLog();
    const replyFn = vi.fn().mockRejectedValue(new Error("send failed"));
    const onDeliveryError = vi.fn();

    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
      onDeliveryError,
    });

    await expect(
      deliver({ text: "hello" }, { kind: "final" }),
    ).rejects.toThrow("send failed");

    expect(log.info).not.toHaveBeenCalled();
    expect(onDeliveryError).toHaveBeenCalledOnce();
    expect(onDeliveryError.mock.calls[0][1]).toEqual({ kind: "final" });
  });

  it("logs success with kind when a final replyFn resolves", async () => {
    const log = makeLog();
    const replyFn = vi.fn().mockResolvedValue(undefined);

    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
    });

    await deliver({ text: "hello" }, { kind: "final" });

    expect(replyFn).toHaveBeenCalledWith("hello", {});
    expect(log.info).toHaveBeenCalledOnce();
    expect(String(log.info.mock.calls[0][0])).toMatch(/final/i);
    expect(String(log.info.mock.calls[0][0])).toContain(senderPubkey.slice(0, 8));
  });

  it("drops tool progress instead of sending a DM", async () => {
    const log = makeLog();
    const replyFn = vi.fn();
    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
    });

    await deliver(
      { text: "⚠️ 🛠️ Exec failed: which yt-dlp" },
      { kind: "tool" },
    );

    expect(replyFn).not.toHaveBeenCalled();
    expect(String(log.info.mock.calls[0][0])).toMatch(/skipped tool/i);
  });

  it("holds mid-turn blocks and sends only the final", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
    });

    await deliver(
      { text: "1. Let me check if the pages have transcripts:" },
      { kind: "block" },
    );
    await deliver({ text: "1. Yes\n2. Done\n3. Reverted\n4. Cool" }, { kind: "final" });

    expect(replyFn).toHaveBeenCalledOnce();
    expect(replyFn).toHaveBeenCalledWith("1. Yes\n2. Done\n3. Reverted\n4. Cool", {});
  });

  it("flushes held blocks as one DM when the final is silent", async () => {
    const log = makeLog();
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
    });

    await deliver({ text: "Let me check the pages:" }, { kind: "block" });
    await deliver({ text: "Still looking…" }, { kind: "block" });
    await deliver({ text: SILENT_REPLY_TOKEN }, { kind: "final" });

    expect(replyFn).toHaveBeenCalledOnce();
    expect(replyFn).toHaveBeenCalledWith(
      "Let me check the pages:\n\nStill looking…",
      {},
    );
    expect(String(log.info.mock.calls[0][0])).toMatch(/held-blocks/i);
  });

  it("flushes held blocks after dispatch when no final is delivered", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
    });

    await deliver({ text: "Working on it…" }, { kind: "block" });
    expect(replyFn).not.toHaveBeenCalled();

    await deliver.flushHeldBlocks();

    expect(replyFn).toHaveBeenCalledOnce();
    expect(replyFn).toHaveBeenCalledWith("Working on it…", {});
  });

  it("does not flush held blocks after a visible final already sent", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
    });

    await deliver({ text: "prologue" }, { kind: "block" });
    await deliver({ text: "the answer" }, { kind: "final" });
    await deliver.flushHeldBlocks();

    expect(replyFn).toHaveBeenCalledOnce();
    expect(replyFn).toHaveBeenCalledWith("the answer", {});
  });

  it("skips replyFn for empty text", async () => {
    const log = makeLog();
    const replyFn = vi.fn();

    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
    });

    await deliver({ text: "   " }, { kind: "final" });

    expect(replyFn).not.toHaveBeenCalled();
    expect(log.info).not.toHaveBeenCalled();
  });

  it("strips MEDIA lines and sends public URL as imeta", async () => {
    const log = makeLog();
    const replyFn = vi.fn().mockResolvedValue(undefined);

    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
    });

    await deliver(
      {
        text: "Here is the diagram.\n\nMEDIA:https://cdn.example/diagram.png",
      },
      { kind: "final" },
    );

    expect(replyFn).toHaveBeenCalledWith("Here is the diagram.", {
      imetaAttachments: [
        { url: "https://cdn.example/diagram.png", mimeType: "image/png" },
      ],
    });
    expect(String(log.info.mock.calls[0][0])).toMatch(/1 media/);
  });

  it("rejects local MEDIA paths with configured guidance", async () => {
    const log = makeLog();
    const replyFn = vi.fn();
    const guidance = "Upload with share-file-non-privately, then retry with HTTPS.";

    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
      localMediaGuidance: guidance,
    });

    await expect(
      deliver(
        { text: "Diagram\nMEDIA:/tmp/local.png" },
        { kind: "final" },
      ),
    ).rejects.toThrow(/local or inline media/);

    expect(replyFn).not.toHaveBeenCalled();
    expect(String(log.error.mock.calls[0][0])).toContain(guidance);
  });

  it("delivers media-only payloads from structured mediaUrl", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
    });

    await deliver(
      { mediaUrl: "https://cdn.example/only.png" },
      { kind: "final" },
    );

    expect(replyFn).toHaveBeenCalledWith("", {
      imetaAttachments: [
        { url: "https://cdn.example/only.png", mimeType: "image/png" },
      ],
    });
  });
});

describe("createDeliveryFailureNotifier", () => {
  it("sends the fixed notice once on first failure", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const notify = createDeliveryFailureNotifier(replyFn);

    await notify(new Error("first"));
    await notify(new Error("second"));

    expect(replyFn).toHaveBeenCalledOnce();
    expect(replyFn).toHaveBeenCalledWith(formatDeliveryFailureNotice());
    expect(formatDeliveryFailureNotice()).toBe(DELIVERY_FAILURE_NOTICE);
  });

  it("does not throw when the notice send fails and stays latched", async () => {
    const replyFn = vi.fn().mockRejectedValue(new Error("relay down"));
    const notify = createDeliveryFailureNotifier(replyFn);

    await expect(notify(new Error("first"))).resolves.toBeUndefined();
    await notify(new Error("second"));

    expect(replyFn).toHaveBeenCalledOnce();
  });
});

describe("createNostrDeliverHandler expression directive", () => {
  const senderPubkey =
    "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";
  const accountId = "default";

  it("strips the directive and publishes the mood", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const publishExpression = vi.fn().mockResolvedValue({ rumorId: "r1" });

    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
      publishExpression,
    });

    await deliver(
      { text: "Done — recorded it.\n\n[[expression:happy]]" },
      { kind: "final" },
    );

    expect(publishExpression).toHaveBeenCalledOnce();
    expect(publishExpression).toHaveBeenCalledWith("happy");
    expect(replyFn).toHaveBeenCalledWith("Done — recorded it.", {});
  });

  it("still sends the reply when publishing the mood fails", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const log = {
      info: vi.fn(),
      error: vi.fn(),
    };
    const publishExpression = vi.fn().mockRejectedValue(new Error("relay down"));

    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
      publishExpression,
    });

    await deliver({ text: "Result.\n[[expression:focused]]" }, { kind: "final" });

    expect(replyFn).toHaveBeenCalledWith("Result.", {});
    expect(log.error).toHaveBeenCalledOnce();
  });

  it("drops an unknown mood value and sends the cleaned reply", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const log = {
      info: vi.fn(),
      error: vi.fn(),
    };
    const publishExpression = vi.fn();

    const deliver = createNostrDeliverHandler({
      replyFn,
      log,
      accountId,
      senderPubkey,
      publishExpression,
    });

    await deliver({ text: "hmm\n[[expression:excited]]" }, { kind: "final" });

    expect(publishExpression).not.toHaveBeenCalled();
    expect(replyFn).toHaveBeenCalledWith("hmm", {});
    expect(String(log.info.mock.calls[0][0])).toMatch(/ignored/i);
  });

  it("publishes just the expression and skips the DM when the directive is all there is", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const publishExpression = vi.fn().mockResolvedValue(undefined);

    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
      publishExpression,
    });

    await deliver({ text: "[[expression:sleepy]]" }, { kind: "final" });

    expect(publishExpression).toHaveBeenCalledWith("sleepy");
    expect(replyFn).not.toHaveBeenCalled();
  });

  it("publishes a mood carried by a visible reply, not by a silent one", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const publishExpression = vi.fn();

    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
      publishExpression,
    });

    await deliver({ text: `${SILENT_REPLY_TOKEN} [[expression:happy]]` }, { kind: "final" });

    expect(publishExpression).not.toHaveBeenCalled();
    expect(replyFn).not.toHaveBeenCalled();
  });

  it("treats a reply that is only the directive as expression-only", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const publishExpression = vi.fn().mockResolvedValue(undefined);

    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
      publishExpression,
    });

    await deliver({ text: "[[expression:happy]]" }, { kind: "final" });

    expect(publishExpression).toHaveBeenCalledWith("happy");
    expect(replyFn).not.toHaveBeenCalled();
  });

  it("strips a directive that arrives via held blocks flush", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const publishExpression = vi.fn().mockResolvedValue(undefined);

    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
      publishExpression,
    });

    await deliver({ text: "All done here.\n\n[[expression:happy]]" }, { kind: "block" });
    await deliver.flushHeldBlocks();

    expect(publishExpression).toHaveBeenCalledWith("happy");
    expect(replyFn).toHaveBeenCalledWith("All done here.", {});
  });

  it("ignores directives in mid-turn blocks (they are not sent)", async () => {
    const replyFn = vi.fn().mockResolvedValue(undefined);
    const publishExpression = vi.fn();

    const deliver = createNostrDeliverHandler({
      replyFn,
      accountId,
      senderPubkey,
      publishExpression,
    });

    await deliver({ text: "Checking… [[expression:thinking]]" }, { kind: "block" });
    await deliver({ text: "All set. [[expression:happy]]" }, { kind: "final" });

    expect(publishExpression).toHaveBeenCalledOnce();
    expect(publishExpression).toHaveBeenCalledWith("happy");
    expect(replyFn).toHaveBeenCalledWith("All set.", {});
  });
});
