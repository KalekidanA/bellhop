import { afterEach, describe, expect, it, vi } from "vitest";
import { captureError, log, parseDsn, redactFields, sentryEnvelope } from "./log";

const DSN = "https://abc123@o1.ingest.sentry.io/4507";

describe("structured logs", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes one JSON line with secrets redacted", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    log.warn("job.retry", { error: "401 for sk-or-v1-abcdefghijklmnopqrstuvwx", token: "ostk_live", kind: "deliver_alert" });
    const line = JSON.parse(spy.mock.calls[0]![0] as string);
    expect(line).toMatchObject({ level: "warn", event: "job.retry", kind: "deliver_alert", token: "[redacted]" });
    expect(line.error).not.toContain("abcdefghijklmnop");
  });

  it("redacts secret-named fields and secret-looking values only", () => {
    expect(redactFields({ apiKey: "x", password: "y", tokenCount: 12, msg: "sk_live_ABCDEFGHIJKLMNOP" })).toEqual({
      apiKey: "[redacted]",
      password: "[redacted]",
      tokenCount: 12,
      msg: "sk_live_AB…[redacted]",
    });
  });
});

describe("Sentry (optional)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("parses a DSN into the envelope endpoint", () => {
    expect(parseDsn(DSN)).toEqual({ endpoint: "https://o1.ingest.sentry.io/api/4507/envelope/", key: "abc123", dsn: DSN });
    expect(parseDsn("not a url")).toBeNull();
    expect(parseDsn(undefined)).toBeNull();
  });

  it("builds a redacted envelope", () => {
    const [header, item, event] = sentryEnvelope(DSN, "failed with sk-ant-abcdefghijklmnop", { authorization: "Bearer x" }).split("\n").map((l) => JSON.parse(l));
    expect(header.dsn).toBe(DSN);
    expect(item).toEqual({ type: "event" });
    expect(event.message.formatted).not.toContain("abcdefghijklmnop");
    expect(event.extra.authorization).toBe("[redacted]");
  });

  it("does nothing without a DSN and never throws when Sentry is down", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetchMock);
    await captureError("x", {}, undefined);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(captureError("x", {}, DSN)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith("https://o1.ingest.sentry.io/api/4507/envelope/", expect.objectContaining({ method: "POST" }));
    expect(fetchMock.mock.calls[0]![1].headers["X-Sentry-Auth"]).toContain("sentry_key=abc123");
  });
});
