import { createHash } from "node:crypto";

import { cookies } from "next/headers";

import { bcmsApiConfig, getCurrentUser } from "@/lib/bcms-api";
import type { SessionUser } from "@/lib/bcms-api/session-user";

/**
 * Who is asking for a paid avatar call (a video session or a spoken reply).
 *
 * Outside production nothing is checked, as before. In production every call needs a BCMS session
 * that BCMS confirms with /auth/me, so a stranger cannot spend the credit. The caller's id then keys
 * the per-person limits, and a coaching session also needs the organisation's AI Coaching feature.
 * Public candidate interviews have no session, so they get no video in production.
 */
export type AvatarCaller = { ok: true; id: string } | { ok: false; response: Response };

type Env = Record<string, string | undefined>;

/** Confirmed sessions are remembered briefly, so each spoken reply does not wait for BCMS. */
const CONFIRMED_FOR_MS = 60_000;
const confirmed = new Map<string, { user: SessionUser; until: number }>();

const refuse = (status: number, error: string): AvatarCaller => ({ ok: false, response: Response.json({ error }, { status }) });

/** "AI Coaching", "ai-coaching" and "ai_coaching" are the same feature. */
const featureCode = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "_");

export function signInRequired(env: Env = process.env) {
  return env.NODE_ENV === "production";
}

/** Whether this browser has a BCMS session cookie at all; cheap, for saying whether video is offered. */
export async function hasSession(env: Env = process.env) {
  if (!signInRequired(env)) return true;
  return Boolean((await cookies()).get(bcmsApiConfig(env).sessionCookie)?.value);
}

export async function avatarCaller(purpose: "coach" | "interview" | "speech", env: Env = process.env, now = Date.now()): Promise<AvatarCaller> {
  if (!signInRequired(env)) return { ok: true, id: "local" };
  const config = bcmsApiConfig(env);
  const token = config.baseUrl ? (await cookies()).get(config.sessionCookie)?.value : undefined;
  if (!token) return refuse(401, "signed_out");

  const key = createHash("sha256").update(token).digest("hex");
  const cached = confirmed.get(key);
  let user = cached && cached.until > now ? cached.user : null;
  if (!user) {
    const me = await getCurrentUser(config, token);
    if (!me.ok) {
      confirmed.delete(key);
      return me.status === 401 ? refuse(401, "signed_out") : refuse(502, "provider");
    }
    user = me.user;
    for (const [k, v] of confirmed) if (v.until <= now) confirmed.delete(k);
    confirmed.set(key, { user, until: now + CONFIRMED_FOR_MS });
  }

  // BCMS may not list the features; then it alone decides, as it does for the rest of the app.
  if (purpose === "coach" && Array.isArray(user.features) && !user.features.map(featureCode).includes("ai_coaching")) {
    return refuse(403, "plan");
  }
  return { ok: true, id: user.id };
}

/** Test helper. */
export function forgetConfirmedSessions() {
  confirmed.clear();
}
