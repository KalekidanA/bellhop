import { NextResponse, type NextRequest } from "next/server";
import { isSameOriginRequest } from "@/lib/csrf";

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const h = request.headers;
  const appOrigin = new URL(process.env.APP_URL ?? request.nextUrl.origin).origin;
  if (!isSameOriginRequest({ method: request.method, path: pathname, origin: h.get("origin"), secFetchSite: h.get("sec-fetch-site"), host: h.get("host"), forwardedHost: h.get("x-forwarded-host"), appOrigin })) {
    return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 });
  }
  const res = NextResponse.next();
  const ref = request.nextUrl.searchParams.get("ref");
  if (!pathname.startsWith("/api/") && ref && /^[a-z0-9]{4,32}$/i.test(ref) && !request.cookies.has("bh_ref")) {
    res.cookies.set("bh_ref", ref, { maxAge: 60 * 60 * 24 * 30, sameSite: "lax", path: "/", httpOnly: true, secure: process.env.NODE_ENV === "production" });
  }
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|widget[.]|favicon).*)"] };
