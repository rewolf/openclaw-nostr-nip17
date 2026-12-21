import { describe, expect, it } from "vitest";
import { pubkeyToNpub } from "../nip17-bus.js";
import {
  normalizeRecipientUsers,
  resolveCanvasRecipient,
  resolveCanvasUsername,
} from "./canvas-recipient.js";

const ANDREW = "7b484f7b96960deffc0a42961cf1de90a43268d67accce9ec50a04e6b0092593";
const LEIGH = "3bf0c63fcb93463407af97a5e5ee64fa883d107ef9e558472c4eb9aaaefa459d";

describe("resolveCanvasUsername", () => {
  it("maps hex and npub keys case-insensitively", () => {
    expect(resolveCanvasUsername(ANDREW, { [ANDREW]: "rewolf" })).toBe("rewolf");
    expect(resolveCanvasUsername(ANDREW.toUpperCase(), { [pubkeyToNpub(ANDREW)]: "rewolf" })).toBe("rewolf");
    expect(resolveCanvasUsername(pubkeyToNpub(LEIGH), { [ANDREW]: "rewolf", [LEIGH]: " leigh " })).toBe("leigh");
  });

  it("fails closed when the pubkey is not mapped, even with a single entry", () => {
    expect(() => resolveCanvasUsername(LEIGH, { [ANDREW]: "rewolf" })).toThrow(/canvas\.recipientUsers/);
    expect(() => resolveCanvasUsername(LEIGH, undefined)).toThrow(/No Fambox username/);
  });

  it("rejects malformed map entries", () => {
    expect(() => normalizeRecipientUsers({ nope: "rewolf" })).toThrow(/not a valid npub or hex/);
    expect(() => normalizeRecipientUsers({ [ANDREW]: "  " })).toThrow(/empty Fambox username/);
  });

  it("rejects the same pubkey mapped as npub and hex to different usernames, but allows agreement", () => {
    expect(() => normalizeRecipientUsers({ [ANDREW]: "rewolf", [pubkeyToNpub(ANDREW)]: "other" })).toThrow(
      /twice \(as npub and hex\).*"rewolf" and "other"/,
    );
    expect(normalizeRecipientUsers({ [ANDREW]: "rewolf", [pubkeyToNpub(ANDREW)]: " rewolf " }).get(ANDREW)).toBe(
      "rewolf",
    );
  });
});

describe("resolveCanvasRecipient", () => {
  const recipientUsers = { [ANDREW]: "rewolf", [LEIGH]: "leigh" };

  it("prefers explicit to, then the session peer", () => {
    expect(resolveCanvasRecipient({ to: pubkeyToNpub(LEIGH), recipientUsers })).toEqual({
      pubkey: LEIGH,
      username: "leigh",
    });
    expect(
      resolveCanvasRecipient({ sessionKey: `agent:main:nostr-nip17:direct:${ANDREW}`, recipientUsers }),
    ).toEqual({ pubkey: ANDREW, username: "rewolf" });
  });

  it("falls back to a sole allowFrom pubkey", () => {
    expect(resolveCanvasRecipient({ allowFrom: [pubkeyToNpub(LEIGH)], recipientUsers })).toEqual({
      pubkey: LEIGH,
      username: "leigh",
    });
  });

  it("falls back to the sole recipientUsers entry when nothing else identifies the peer", () => {
    expect(resolveCanvasRecipient({ allowFrom: ["a", "b"], recipientUsers: { [ANDREW]: "rewolf" } })).toEqual({
      pubkey: ANDREW,
      username: "rewolf",
    });
  });

  it("errors naming publish_canvas when the peer is ambiguous", () => {
    expect(() => resolveCanvasRecipient({ recipientUsers })).toThrow(/publish_canvas requires `to`/);
  });

  it("errors when the resolved peer has no username", () => {
    expect(() => resolveCanvasRecipient({ to: LEIGH, recipientUsers: { [ANDREW]: "rewolf" } })).toThrow(
      /No Fambox username/,
    );
  });
});
