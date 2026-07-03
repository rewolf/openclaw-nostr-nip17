import { describe, expect, it } from "vitest";
import { describeNip17MessageTool, nip17MessageActions } from "./message-actions.js";

const TEST_PRIVATE_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("nip17MessageActions", () => {
  it("advertises send when a configured account exists", () => {
    const discovery = describeNip17MessageTool({
      cfg: {
        channels: {
          "nostr-nip17": {
            privateKey: TEST_PRIVATE_KEY,
          },
        },
      },
    });

    expect(discovery).toEqual({ actions: ["send"] });
  });

  it("returns null when no configured account exists", () => {
    const discovery = describeNip17MessageTool({
      cfg: {
        channels: {
          "nostr-nip17": {
            enabled: false,
          },
        },
      },
    });

    expect(discovery).toBeNull();
  });

  it("prepares send payloads for the durable core path", () => {
    const payload = { text: "hello" };
    const prepared = nip17MessageActions.prepareSendPayload?.({
      ctx: {
        channel: "nostr-nip17",
        action: "send",
        cfg: {},
        params: {},
      },
      to: "abc123",
      payload,
    });

    expect(prepared).toBe(payload);
  });

  it("extracts tool send targets from message tool args", () => {
    const send = nip17MessageActions.extractToolSend?.({
      args: {
        action: "send",
        to: "npub1example",
        accountId: "work",
      },
    });

    expect(send).toEqual({
      to: "npub1example",
      accountId: "work",
    });
  });
});
