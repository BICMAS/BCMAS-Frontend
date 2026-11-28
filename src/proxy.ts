import { NextResponse, type NextRequest } from "next/server";

import { isPublicPath } from "@/lib/bcms-api/public-paths";

/**
 * When sign-in is live, a page needs the session cookie; without one the person goes to sign-in
 * and comes back afterwards. Whether the token is still valid is checked against the backend's
 * /auth/me once the page opens (LiveSessionGuard), because only the backend can tell.
 */
export function proxy(request: NextRequest) {
  if (process.env.NEXT_PUBLIC_AUTH_MODE !== "live") return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  if (pathname === "/" || isPublicPath(pathname)) return NextResponse.next();
  const cookie = process.env.AUTH_SESSION_COOKIE || "bcms_session";
  if (request.cookies.get(cookie)?.value) return NextResponse.next();
  const login = new URL("/login", request.url);
  login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = {
  // Pages only: not the API routes, Next.js files or files in public/.
  matcher: ["/((?!api|_next/static|_next/image|favicon\\.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
