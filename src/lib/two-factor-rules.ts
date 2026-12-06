import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const GRACE_DAYS = 7;
export const REMEMBER_DAYS = 30;
export const STEP_UP_MINUTES = 15;
export const BACKUP_CODE_COUNT = 10;
export const PENDING_MINUTES = 10;

const DAY = 86_400_000;

type Membership = { role: string; workspace: { plan: string } };

/** Owners of any paid workspace (incl. agency clients they own) must use two-step login. */
export const twoFactorRequired = (memberships: Membership[]) =>
  memberships.some((m) => m.role === "OWNER" && m.workspace.plan !== "FREE");

export type Enforcement = { state: "off" | "on" | "grace" | "blocked"; dueAt: Date | null };

/** `dueAt` null while required means the grace period starts now. */
export function enforcement(input: { required: boolean; enabled: boolean; dueAt: Date | null; now: Date }): Enforcement {
  if (input.enabled) return { state: "on", dueAt: null };
  if (!input.required) return { state: "off", dueAt: null };
  const dueAt = input.dueAt ?? new Date(input.now.getTime() + GRACE_DAYS * DAY);
  return { state: input.now < dueAt ? "grace" : "blocked", dueAt };
}

export const stepUpFresh = (stepUpAt: Date | null | undefined, now: Date) =>
  !!stepUpAt && now.getTime() - stepUpAt.getTime() < STEP_UP_MINUTES * 60_000;

// "Remember this device": `<expiresMs>.<hmac>` bound to the user and to when two-step was turned on,
// so turning it off/on again (or a reset by support) forgets every remembered device.
const deviceMac = (secret: string, userId: string, enabledAt: Date, expires: number) =>
  createHmac("sha256", secret).update(`ostel-device:${userId}:${enabledAt.getTime()}:${expires}`).digest("base64url");

export const deviceCookieName = (userId: string) =>
  `ostel_device_${createHmac("sha256", "ostel-device-name").update(userId).digest("hex").slice(0, 12)}`;

export function signDevice(secret: string, userId: string, enabledAt: Date, now: Date) {
  const expires = now.getTime() + REMEMBER_DAYS * DAY;
  return { value: `${expires}.${deviceMac(secret, userId, enabledAt, expires)}`, expires: new Date(expires) };
}

export function deviceRemembered(secret: string, userId: string, enabledAt: Date, value: string | undefined, now: Date) {
  const m = /^(\d{10,16})\.([\w-]{20,})$/.exec(value ?? "");
  if (!m) return false;
  const expires = Number(m[1]);
  if (expires <= now.getTime()) return false;
  const expected = Buffer.from(deviceMac(secret, userId, enabledAt, expires));
  const given = Buffer.from(m[2]!);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

const CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** `xxxxx-xxxxx`, ~49 bits each. */
export function newBackupCodes(count = BACKUP_CODE_COUNT) {
  return Array.from({ length: count }, () => {
    let s = "";
    for (const b of randomBytes(10)) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}

export const normalizeBackupCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "");

export const hashBackupCode = (secret: string, userId: string, code: string) =>
  createHmac("sha256", secret).update(`backup:${userId}:${normalizeBackupCode(code)}`).digest("hex");

export const looksLikeTotp = (code: string) => /^\d{6}$/.test(code.replace(/\s/g, ""));

/** Every 5th wrong code in a row locks code entry: 15 min, then 30, 60… up to 24 h. 0 = no lock. */
export const LOCK_EVERY = 5;
export function lockoutMs(failures: number) {
  if (failures <= 0 || failures % LOCK_EVERY !== 0) return 0;
  return Math.min(15 * 60_000 * 2 ** (failures / LOCK_EVERY - 1), 24 * 3_600_000);
}

export function lockedMessage(until: Date, now: Date) {
  const mins = Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 60_000));
  const wait = mins >= 90 ? `${Math.round(mins / 60)} hours` : `${mins} minute${mins === 1 ? "" : "s"}`;
  return `Too many wrong codes. For your safety, code entry is paused for ${wait}.`;
}
