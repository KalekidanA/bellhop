import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const res = NextResponse.next();
  const ref = request.nextUrl.searchParams.get("ref");
  if (ref && /^[a-z0-9]{4,32}$/i.test(ref) && !request.cookies.has("bh_ref")) {
    res.cookies.set("bh_ref", ref, { maxAge: 60 * 60 * 24 * 30, sameSite: "lax", path: "/", httpOnly: true });
  }
  return res;
}

export const config = { matcher: ["/((?!_next/|api/|widget.js|favicon).*)"] };
