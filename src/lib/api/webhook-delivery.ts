import { SIGNATURE_HEADER, signWebhook } from "@/lib/webhook-signing";

export { EVENT_TYPES, isEventType, type EventType } from "./event-types";

/** Delay before attempt 2, 3, …: 1 min, 5 min, 30 min, 2 h, 6 h → 6 attempts over ~8.6 hours. */
export const RETRY_DELAYS_SECONDS = [60, 300, 1800, 7200, 21600] as const;
export const MAX_ATTEMPTS = RETRY_DELAYS_SECONDS.length + 1;
export const DELIVERY_TIMEOUT_MS = 10_000;

/** When to try again after `attempts` failed attempts, or null to give up. */
export function nextRetryAt(attempts: number, now: Date) {
  const delay = RETRY_DELAYS_SECONDS[attempts - 1];
  return delay === undefined ? null : new Date(now.getTime() + delay * 1000);
}

export function eventBody(o: { eventId: string; type: string; data: unknown; now?: Date }) {
  return JSON.stringify({ id: o.eventId, type: o.type, created: Math.floor((o.now ?? new Date()).getTime() / 1000), data: o.data });
}

/** Headers for one attempt. The signature is fresh each attempt (new timestamp), the body never changes. */
export function deliveryHeaders(o: { secret: string; body: string; type: string; eventId: string; now?: Date }) {
  return {
    "content-type": "application/json",
    "user-agent": "Ostel-Webhooks/1.0",
    [SIGNATURE_HEADER]: signWebhook(o.secret, o.body, Math.floor((o.now ?? new Date()).getTime() / 1000)),
    "Ostel-Event": o.type,
    "Ostel-Delivery": o.eventId,
  };
}

export type PostResult = { status: number } | { error: string };
export type DeliveryOutcome = {
  status: "SUCCEEDED" | "PENDING" | "FAILED";
  attempts: number;
  responseStatus: number | null;
  error: string | null;
  nextAttemptAt: Date | null;
};

/**
 * Runs one delivery attempt with an injected `post` and returns what to store. A 2xx is success;
 * anything else (non-2xx, redirect, timeout, network error) is retried on the schedule above,
 * then FAILED. Pure apart from `post`, so retries and signing are unit-tested.
 */
export async function attemptDelivery(o: {
  delivery: { eventId: string; type: string; body: string; attempts: number };
  secret: string;
  now: Date;
  post: (headers: Record<string, string>, body: string) => Promise<PostResult>;
}): Promise<DeliveryOutcome> {
  const attempts = o.delivery.attempts + 1;
  let result: PostResult;
  try {
    result = await o.post(deliveryHeaders({ secret: o.secret, body: o.delivery.body, type: o.delivery.type, eventId: o.delivery.eventId, now: o.now }), o.delivery.body);
  } catch (err) {
    result = { error: err instanceof Error ? err.message : String(err) };
  }
  const responseStatus = "status" in result ? result.status : null;
  if (responseStatus !== null && responseStatus >= 200 && responseStatus < 300)
    return { status: "SUCCEEDED", attempts, responseStatus, error: null, nextAttemptAt: null };
  const error = ("error" in result ? result.error : `Responded ${responseStatus}`).slice(0, 300);
  const next = nextRetryAt(attempts, o.now);
  return { status: next ? "PENDING" : "FAILED", attempts, responseStatus, error, nextAttemptAt: next };
}
