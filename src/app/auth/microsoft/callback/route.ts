import { cookies } from "next/headers";

import { getNavigationConfig } from "@/config/navigation";
import { bcmsApiConfig, clientIp, finishMicrosoft } from "@/lib/bcms-api";
import { MICROSOFT_COOKIE } from "@/lib/bcms-api/microsoft-cookie";
import { safeNextPath } from "@/lib/bcms-api/public-paths";
import { keepSignIn } from "@/lib/bcms-api/sign-in-routes";

/** A relative address, so it stays right behind a proxy that changes the host. */
const go = (location: string) => new Response(null, { status: 303, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer" } });

function saved(value: string | undefined): { state?: unknown; next?: unknown } {
  try {
    return (JSON.parse(value ?? "{}") as { state?: unknown; next?: unknown } | null) ?? {};
  } catch {
    return {};
  }
}

/** Microsoft sends the person back here with a code, which BCMS exchanges for their session. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const store = await cookies();
  const { state: expected, next } = saved(store.get(MICROSOFT_COOKIE)?.value);
  store.delete({ name: MICROSOFT_COOKIE, path: "/auth/microsoft" });

  if (params.get("error") === "access_denied") return go("/login?microsoft=cancelled");
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state || state !== expected) return go("/login?microsoft=expired");

  const config = bcmsApiConfig();
  const result = await finishMicrosoft(config, { code, state, ip: clientIp(request) });
  const kept = await keepSignIn(config, result);
  if (kept === "mfa") return go("/mfa");
  if (!result.ok) return go(result.status >= 500 ? "/login?microsoft=unavailable" : "/login?microsoft=refused");
  return go(safeNextPath(typeof next === "string" ? next : null) ?? getNavigationConfig(result.user.portal).defaultHref);
}
