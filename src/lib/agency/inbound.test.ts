import { describe, expect, it } from "vitest";
import { inboundToken, isAutomated, parseAddress, replySubject, stripQuoted } from "./inbound";

const D = "in.bellhop.thalorlabs.app";

describe("email channel helpers", () => {
  it("finds the workspace token among recipients", () => {
    expect(inboundToken(["Support <abc123xyz@in.bellhop.thalorlabs.app>"], D)).toBe("abc123xyz");
    expect(inboundToken(["other@x.com", "abc123xyz+tag@IN.bellhop.thalorlabs.app"], D)).toBe("abc123xyz");
    expect(inboundToken(["abc123xyz@evil.com"], D)).toBeNull();
    expect(inboundToken(["a@in.bellhop.thalorlabs.app"], D)).toBeNull();
  });
  it("flags auto-replies, bounces, lists and our own address", () => {
    expect(isAutomated("Jane <jane@acme.com>", {}, D)).toBe(false);
    expect(isAutomated("jane@acme.com", { "Auto-Submitted": "auto-replied" }, D)).toBe(true);
    expect(isAutomated("jane@acme.com", { "Auto-Submitted": "no" }, D)).toBe(false);
    expect(isAutomated("noreply@shop.com", {}, D)).toBe(true);
    expect(isAutomated("MAILER-DAEMON@mx.com", {}, D)).toBe(true);
    expect(isAutomated("news@shop.com", { "List-Unsubscribe": "<mailto:x>" }, D)).toBe(true);
    expect(isAutomated("abc123xyz@in.bellhop.thalorlabs.app", {}, D)).toBe(true);
  });
  it("strips quoted history", () => {
    expect(stripQuoted("Thanks!\n\nOn Tue, Dec 1, 2026 at 9:00 Bot <a@b> wrote:\n> old")).toBe("Thanks!");
    expect(stripQuoted("Yes\n> quoted\nmore")).toBe("Yes\nmore");
  });
  it("parses addresses and reply subjects", () => {
    expect(parseAddress('"Jane D" <Jane@Acme.com>')).toBe("jane@acme.com");
    expect(replySubject("Hours?")).toBe("Re: Hours?");
    expect(replySubject("RE: Hours?")).toBe("RE: Hours?");
    expect(replySubject(null)).toBe("Re: Your message");
  });
});
