import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  lockedMessage,
  lockoutMs,
  deviceRemembered,
  enforcement,
  hashBackupCode,
  newBackupCodes,
  normalizeBackupCode,
  signDevice,
  stepUpFresh,
  twoFactorRequired,
} from "./two-factor-rules";

const DAY = 86_400_000;
const now = new Date("2026-12-06T12:00:00Z");

describe("owner enforcement", () => {
  it("is required only for owners of paid workspaces", () => {
    expect(twoFactorRequired([{ role: "OWNER", workspace: { plan: "FREE" } }])).toBe(false);
    expect(twoFactorRequired([{ role: "ADMIN", workspace: { plan: "AGENCY" } }])).toBe(false);
    expect(twoFactorRequired([{ role: "AGENT", workspace: { plan: "PRO" } }, { role: "OWNER", workspace: { plan: "BUSINESS" } }])).toBe(true);
  });
  it("gives 7 days of grace, then blocks", () => {
    const first = enforcement({ required: true, enabled: false, dueAt: null, now });
    expect(first).toEqual({ state: "grace", dueAt: new Date(now.getTime() + 7 * DAY) });
    expect(enforcement({ required: true, enabled: false, dueAt: first.dueAt, now: new Date(now.getTime() + 7 * DAY - 1) }).state).toBe("grace");
    expect(enforcement({ required: true, enabled: false, dueAt: first.dueAt, now: new Date(now.getTime() + 7 * DAY) }).state).toBe("blocked");
  });
  it("is satisfied once enabled, and off when not required", () => {
    expect(enforcement({ required: true, enabled: true, dueAt: new Date(0), now }).state).toBe("on");
    expect(enforcement({ required: false, enabled: false, dueAt: new Date(0), now }).state).toBe("off");
  });
});

describe("remember this device", () => {
  const secret = "s".repeat(32);
  const enabledAt = new Date("2026-12-01T00:00:00Z");
  const { value, expires } = signDevice(secret, "u1", enabledAt, now);

  it("lasts 30 days for the same user and setup", () => {
    expect(expires.getTime() - now.getTime()).toBe(30 * DAY);
    expect(deviceRemembered(secret, "u1", enabledAt, value, new Date(now.getTime() + 29 * DAY))).toBe(true);
    expect(deviceRemembered(secret, "u1", enabledAt, value, new Date(now.getTime() + 30 * DAY))).toBe(false);
  });
  it("is refused for another user, a re-done setup, another secret, or tampering", () => {
    expect(deviceRemembered(secret, "u2", enabledAt, value, now)).toBe(false);
    expect(deviceRemembered(secret, "u1", new Date(enabledAt.getTime() + 1), value, now)).toBe(false);
    expect(deviceRemembered("t".repeat(32), "u1", enabledAt, value, now)).toBe(false);
    const [exp, mac] = value.split(".");
    expect(deviceRemembered(secret, "u1", enabledAt, `${Number(exp) + DAY}.${mac}`, now)).toBe(false);
    expect(deviceRemembered(secret, "u1", enabledAt, undefined, now)).toBe(false);
  });
});

describe("backup codes", () => {
  it("makes 10 distinct readable codes, hashed per user, forgiving case/dashes", () => {
    const codes = newBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    const c = codes[0]!;
    expect(normalizeBackupCode(` ${c.toUpperCase()} `)).toBe(c.replace("-", ""));
    expect(hashBackupCode("k", "u1", c)).toBe(hashBackupCode("k", "u1", c.toUpperCase().replace("-", " ")));
    expect(hashBackupCode("k", "u1", c)).not.toBe(hashBackupCode("k", "u2", c));
  });
});

describe("code lockout", () => {
  it("locks on every 5th wrong code: 15 min, doubling, max 24 h", () => {
    expect(lockoutMs(4)).toBe(0);
    expect(lockoutMs(5)).toBe(15 * 60_000);
    expect(lockoutMs(6)).toBe(0);
    expect(lockoutMs(10)).toBe(30 * 60_000);
    expect(lockoutMs(15)).toBe(60 * 60_000);
    expect(lockoutMs(100)).toBe(24 * 3_600_000);
  });
  it("says how long to wait", () => {
    expect(lockedMessage(new Date(now.getTime() + 15 * 60_000), now)).toMatch(/15 minutes/);
    expect(lockedMessage(new Date(now.getTime() + 4 * 3_600_000), now)).toMatch(/4 hours/);
  });
});

describe("step-up", () => {
  it("stays fresh for 15 minutes", () => {
    expect(stepUpFresh(null, now)).toBe(false);
    expect(stepUpFresh(new Date(now.getTime() - 14 * 60_000), now)).toBe(true);
    expect(stepUpFresh(new Date(now.getTime() - 15 * 60_000), now)).toBe(false);
  });

  // Every sensitive server action must check the step-up before doing anything.
  const guarded: [string, string[]][] = [
    ["src/app/(dashboard)/ai-key/actions.ts", ["connectOpenRouter", "saveManualKey", "updateAiSettings", "disconnectAi"]],
    ["src/app/(dashboard)/billing/actions.ts", ["startCheckout", "openPortal", "buyTopup"]],
    ["src/app/(dashboard)/developers/actions.ts", ["createApiKey", "addEndpoint", "rotateEndpointSecret"]],
    ["src/app/(dashboard)/settings/actions.ts", ["deleteWorkspaceAction", "addAlertChannel", "rotateWebhookSecret"]],
    ["src/app/(dashboard)/team/actions.ts", ["inviteMember", "changeRole"]],
  ];
  for (const [file, fns] of guarded)
    for (const fn of fns)
      it(`${fn} requires a fresh step-up`, () => {
        const src = readFileSync(file, "utf8");
        const start = src.indexOf(`export async function ${fn}(`);
        expect(start).toBeGreaterThan(-1);
        const body = src.slice(start, src.indexOf("\n}\n", start));
        const lines = body.split("\n").slice(1, 4).join("\n");
        expect(lines).toMatch(/stepUpError\(\)/);
      });
  it("sensitive pages render the step-up card", () => {
    for (const page of ["ai-key", "billing", "developers"])
      expect(readFileSync(`src/app/(dashboard)/${page}/page.tsx`, "utf8")).toMatch(/stepUpNeeded\(\)[\s\S]*<StepUpCard/);
  });
});
