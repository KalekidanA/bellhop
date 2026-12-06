import "server-only";
import { headers } from "next/headers";
import { clientIpFrom, namedLimiter } from "./rate-limit";

// [burst, refill per second] per IP, and per email where one is given.
const LIMITS = {
  login: { ip: [20, 1 / 6], email: [8, 1 / 60] },
  signup: { ip: [5, 1 / 120] },
  magic: { ip: [5, 1 / 30], email: [3, 1 / 300] },
  token: { ip: [20, 1 / 6] },
  workspace: { ip: [5, 1 / 300] },
  // Per user: 10 tries, then one every 30 s (~2,900 guesses a day against 1-in-333,333 odds per guess).
  twofactor: { ip: [20, 1 / 6], email: [10, 1 / 30] },
  recovery: { ip: [3, 1 / 600], email: [2, 1 / 3600] },
} satisfies Record<string, { ip: [number, number]; email?: [number, number] }>;

export type AuthLimit = keyof typeof LIMITS;

/** Returns an error message when this IP (or email) is over its budget for `kind`, else null. */
export async function authRateLimited(kind: AuthLimit, email?: string) {
  const conf: { ip: [number, number]; email?: [number, number] } = LIMITS[kind];
  let wait = namedLimiter(`auth:${kind}:ip`, conf.ip).take(clientIpFrom(await headers()));
  if (!wait && conf.email && email) wait = namedLimiter(`auth:${kind}:email`, conf.email).take(email.toLowerCase());
  if (!wait) return null;
  const mins = Math.ceil(wait / 60);
  return `Too many attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`;
}
