import type { SessionUser } from "@/lib/bcms-api/session-user";

/** Sign in against the BCMS backend instead of the sample accounts (`NEXT_PUBLIC_AUTH_MODE=live`). */
export function liveAuthEnabled() {
  return process.env.NEXT_PUBLIC_AUTH_MODE === "live";
}

export type LiveSignInResult =
  | { ok: true; user: SessionUser }
  | { ok: false; message: string; fields?: Partial<Record<"email" | "password", string>> };

export async function liveSignIn(email: string, password: string): Promise<LiveSignInResult> {
  let response: Response;
  try {
    response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    return { ok: false, message: "Could not reach BCMS. Check your connection and try again." };
  }
  const body = (await response.json().catch(() => null)) as
    | { user?: SessionUser; error?: { message?: string; fields?: Record<string, string> } }
    | null;
  if (response.ok && body?.user) return { ok: true, user: body.user };
  const fields = body?.error?.fields;
  return {
    ok: false,
    message: body?.error?.message ?? "Sign-in failed. Try again.",
    fields: fields ? { email: fields.email, password: fields.password } : undefined,
  };
}

export type LiveSession = { status: "signed-in"; user: SessionUser } | { status: "signed-out" } | { status: "unavailable" };

/** Asks the backend (through this app's server) who is signed in. */
export async function fetchLiveSession(): Promise<LiveSession> {
  try {
    const response = await fetch("/api/auth/me", { cache: "no-store" });
    if (response.status === 401) return { status: "signed-out" };
    const body = (await response.json().catch(() => null)) as { user?: SessionUser } | null;
    return response.ok && body?.user ? { status: "signed-in", user: body.user } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

export type LiveSetPasswordResult =
  | { ok: true; user: SessionUser | null }
  | { ok: false; code: string | null; message: string; fields?: Partial<Record<"token" | "password", string>> };

/** Sets the first password from an invitation token or code. `user` is set when the backend also signed them in. */
export async function liveSetPassword(token: string, password: string): Promise<LiveSetPasswordResult> {
  let response: Response;
  try {
    response = await fetch("/api/auth/set-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password }),
    });
  } catch {
    return { ok: false, code: null, message: "Could not reach BCMS. Check your connection and try again." };
  }
  const body = (await response.json().catch(() => null)) as
    | { user?: SessionUser | null; error?: { code?: string; message?: string; fields?: Record<string, string> } }
    | null;
  if (response.ok) return { ok: true, user: body?.user ?? null };
  const fields = body?.error?.fields;
  return {
    ok: false,
    code: body?.error?.code ?? null,
    message: body?.error?.message ?? "Your password could not be set. Try again.",
    fields: fields ? { token: fields.token, password: fields.password } : undefined,
  };
}

/** Ends the session on this app's server (best effort). */
export async function liveSignOut() {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
}
