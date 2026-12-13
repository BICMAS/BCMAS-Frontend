/**
 * Pages anyone may open without signing in: the sign-in screens, the public candidate pages
 * (their link token is the credential) and the error pages. Everything else needs a session
 * when sign-in is live.
 */
const PUBLIC_PREFIXES = [
  "/login",
  "/activate",
  "/set-password",
  "/forgot-password",
  "/reset-password",
  "/invite",
  "/apply",
  "/assessment",
  "/interview",
  "/withdraw-cv",
  "/access-denied",
  "/account-locked",
];

export function isPublicPath(pathname: string) {
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** A same-site path to return to after signing in, or null for anything else. */
export function safeNextPath(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null;
  return isPublicPath(value.split(/[?#]/)[0]!) ? null : value;
}
