/** Cross-origin callers that may POST without our cookies: the widget API, Stripe, inbound email and the bearer-key REST API. */
export const CSRF_EXEMPT = /^\/api\/(public\/|v1\/|stripe\/webhook$|email\/inbound$)/;

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

export type OriginCheck = {
  method: string;
  path: string;
  origin: string | null;
  secFetchSite: string | null;
  host: string | null;
  forwardedHost: string | null;
  appOrigin: string;
};

/**
 * Defense in depth on top of Next's Server Action origin check: every state-changing request to the
 * app must come from our own origin. Browsers send Origin on POST; when it's missing we fall back to
 * Sec-Fetch-Site. Requests with neither (curl, server-to-server) carry no victim's cookies, so pass.
 */
export function isSameOriginRequest(r: OriginCheck): boolean {
  if (SAFE.has(r.method.toUpperCase()) || CSRF_EXEMPT.test(r.path)) return true;
  if (r.origin) {
    if (r.origin === r.appOrigin) return true;
    let host: string;
    try {
      host = new URL(r.origin).host;
    } catch {
      return false; // includes Origin: null (sandboxed iframes, data: URLs)
    }
    const self = r.forwardedHost?.split(",")[0]?.trim() || r.host;
    return !!self && host === self;
  }
  return !r.secFetchSite || r.secFetchSite === "same-origin" || r.secFetchSite === "none";
}
