import type { AppRole, UserPortal } from "@/types";

import type { SessionUser } from "./session-user";

/**
 * Server-only connection to the BCMS backend.
 *
 * The browser only calls this app's own `/api/auth/*` routes. They forward to the backend and keep
 * the access token in an httpOnly cookie, so page scripts can never read it.
 *
 * Settings (server only; never NEXT_PUBLIC_*):
 *   BCMS_API_URL         e.g. https://bcms-backend.up.railway.app (off when missing)
 *   AUTH_SESSION_COOKIE  cookie that holds the token (default bcms_session)
 */

export type BcmsApiConfig = {
  baseUrl: string | null;
  sessionCookie: string;
  production: boolean;
};

export function bcmsApiConfig(env: Record<string, string | undefined> = process.env): BcmsApiConfig {
  return {
    baseUrl: validBaseUrl(env.BCMS_API_URL),
    sessionCookie: env.AUTH_SESSION_COOKIE || "bcms_session",
    production: env.NODE_ENV === "production",
  };
}

/** HTTPS only, except a backend running on this computer. */
function validBaseUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    return url.origin + url.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

/** Only pages of this app may sign people in. */
export function isSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** The person's own address, so the backend's rate limit counts them and not this server. */
export function clientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || request.headers.get("x-real-ip")?.trim();
  return ip && /^[0-9a-fA-F:.]{2,45}$/.test(ip) ? ip : null;
}

/* ── reading the backend's replies ─────────────────────────────────────── */

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

/** The first string under any of these keys, looking in the body, `data` and `tokens`. */
function pick(body: Json, keys: string[]): string | null {
  for (const place of [body, body.data, body.tokens, isObject(body.data) ? body.data.tokens : null]) {
    if (!isObject(place)) continue;
    for (const key of keys) {
      const found = text(place[key]);
      if (found) return found;
    }
  }
  return null;
}

export function tokenFrom(body: Json): string | null {
  return pick(body, ["accessToken", "access_token", "token", "jwt", "idToken"]);
}

const DEFAULT_SESSION_SECONDS = 8 * 3600;
const MAX_SESSION_SECONDS = 24 * 3600;

/** Cookie lifetime: the backend's own expiry when it gives one, at most a day. */
export function sessionSeconds(body: Json): number {
  for (const place of [body, body.data, body.tokens]) {
    if (!isObject(place)) continue;
    const value = Number(place.expiresIn ?? place.expires_in);
    if (Number.isFinite(value) && value > 0) return Math.min(Math.floor(value), MAX_SESSION_SECONDS);
  }
  return DEFAULT_SESSION_SECONDS;
}

function userObject(body: Json): Json | null {
  for (const place of [body.user, isObject(body.data) ? body.data.user : null, body.data, body]) {
    if (isObject(place) && (text(place.email) || text(place.id) || text(place._id))) return place;
  }
  return null;
}

/** Backend role names in any common spelling, mapped to the least powerful portal that fits. */
export function portalFor(role: string | null): UserPortal {
  const r = (role ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (r.includes("platform") || r.includes("superadmin")) return "platform_super_admin";
  if (r.includes("hrbp") || r.includes("businesspartner") || r.includes("hrld") || r === "ldadmin") return "hr_ld_admin";
  if (r.includes("hradmin") || r.includes("organisationadmin") || r.includes("organizationadmin") || r.includes("orgadmin") || r === "admin") {
    return "organisation_admin";
  }
  if (r.includes("manager")) return "line_manager";
  return "employee";
}

const ROLE_LABEL: Record<UserPortal, AppRole> = {
  platform_super_admin: "Platform Super Admin",
  organisation_admin: "HR Admin",
  hr_ld_admin: "HRBP",
  line_manager: "Line Manager",
  employee: "Employee",
};

function roleName(user: Json): string | null {
  const role = user.role ?? user.portal ?? user.roleName ?? (Array.isArray(user.roles) ? user.roles[0] : null);
  return text(role) ?? (isObject(role) ? text(role.name) ?? text(role.code) : null);
}

/** The backend's `is_super_admin` flag, in either spelling. */
export function isSuperAdmin(user: Json): boolean {
  return user.isSuperAdmin === true || user.is_super_admin === true || user.superAdmin === true;
}

/** Two letters on a coloured square, for people with no photo. */
function initialsAvatar(name: string) {
  const letters = name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase() || "?";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#0b2545"/><text x="32" y="41" font-family="Arial" font-size="24" font-weight="700" fill="#fff" text-anchor="middle">${letters}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function sessionUserFrom(user: Json): SessionUser | null {
  const email = text(user.email);
  const id = text(user.id) ?? text(user._id) ?? text(user.userId) ?? email;
  if (!id || !email) return null;
  const org = isObject(user.organisation) ? user.organisation : isObject(user.organization) ? user.organization : isObject(user.tenant) ? user.tenant : null;
  const organisationId =
    text(user.organisationId) ?? text(user.organizationId) ?? text(user.tenantId) ?? text(user.orgId) ?? (org ? text(org.id) ?? text(org._id) : null) ?? "unknown";
  const organisationName = (org ? text(org.name) : null) ?? text(user.organisationName) ?? text(user.organizationName) ?? "Your organisation";
  const full = [text(user.firstName), text(user.lastName)].filter(Boolean).join(" ");
  const name = text(user.name) ?? text(user.fullName) ?? (full || null) ?? email;
  // A platform super admin has no role row (role_id is null), only the is_super_admin flag.
  const portal = isSuperAdmin(user) ? "platform_super_admin" : portalFor(roleName(user));
  return {
    id: `live-${id}`,
    name,
    email,
    roleLabel: ROLE_LABEL[portal],
    portal,
    jobTitle: text(user.jobTitle) ?? text(user.title) ?? ROLE_LABEL[portal],
    avatarUrl: text(user.avatarUrl) ?? text(user.photoUrl) ?? initialsAvatar(name),
    organisationId,
    organisationName,
    features: org && Array.isArray(org.features) ? org.features.map(text).filter((f): f is string => f !== null) : null,
    ...(Array.isArray(user.permissions) ? { permissions: user.permissions.map(text).filter((p): p is string => p !== null) } : {}),
    ...(text(user.employeeId) ? { employeeId: text(user.employeeId)! } : {}),
    unreadNotifications: 0,
  };
}

/* ── sign-in ───────────────────────────────────────────────────────────── */

export type SignInFailure = {
  ok: false;
  status: number;
  code: string;
  message: string;
  /** Field problems from the backend's validation (`email`, `password`). */
  fields?: Record<string, string>;
  retryAfterSeconds?: number;
  /** With `MFA_REQUIRED`: what the code is sent back with. Server only. */
  mfaToken?: string;
};
export type SignInResult = { ok: true; token: string; maxAgeSeconds: number; user: SessionUser } | SignInFailure;

const UNAVAILABLE: SignInFailure = { ok: false, status: 502, code: "UNAVAILABLE", message: "Sign-in is unavailable right now. Try again shortly." };

async function readJson(response: Response): Promise<Json | null> {
  try {
    const body: unknown = await response.json();
    return isObject(body) ? body : null;
  } catch {
    return null;
  }
}

/** Seconds from `Retry-After`, or the `t=` part of the IETF `RateLimit` header. */
function retryAfter(response: Response): number | undefined {
  const plain = Number(response.headers.get("retry-after"));
  if (Number.isFinite(plain) && plain > 0) return plain;
  const t = /\bt=(\d+)/.exec(response.headers.get("ratelimit") ?? "")?.[1];
  return t ? Number(t) : undefined;
}

function failure(response: Response, body: Json | null): SignInFailure {
  const error = isObject(body?.error) ? body.error : null;
  const fields: Record<string, string> = {};
  if (error && Array.isArray(error.details)) {
    for (const d of error.details) {
      if (isObject(d) && text(d.path) && text(d.message)) fields[text(d.path)!] = text(d.message)!;
    }
  }
  const status = response.status;
  if (status >= 500) return UNAVAILABLE;
  const code = (error && text(error.code)) || (status === 429 ? "RATE_LIMITED" : status === 401 ? "INVALID_CREDENTIALS" : "SIGN_IN_FAILED");
  const fallback =
    status === 429 ? "Too many sign-in attempts. Wait a few minutes and try again." : status === 401 ? "Invalid email or password." : "Sign-in failed.";
  return {
    ok: false,
    status: [400, 401, 403, 423, 429].includes(status) ? status : 400,
    code,
    // The backend's words are shown as they are; it already avoids saying which part was wrong.
    message: (error && text(error.message)) || fallback,
    ...(Object.keys(fields).length ? { fields } : {}),
    ...(status === 429 ? { retryAfterSeconds: retryAfter(response) } : {}),
  };
}

const TIMEOUT_MS = 15_000;

export async function signIn(
  config: BcmsApiConfig,
  input: { email: string; password: string; ip: string | null },
  fetchImpl: typeof fetch = fetch,
): Promise<SignInResult> {
  if (!config.baseUrl) return UNAVAILABLE;
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (input.ip) headers["x-forwarded-for"] = input.ip;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/auth/login`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email: input.email, password: input.password }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return UNAVAILABLE;
  }
  const body = await readJson(response);
  if (!response.ok) return failure(response, body);
  if (!body) return UNAVAILABLE;
  return sessionFrom(config, body, fetchImpl);
}

/** The session in a sign-in reply, or that a code is still needed. */
async function sessionFrom(config: BcmsApiConfig, body: Json, fetchImpl: typeof fetch): Promise<SignInResult> {
  const mfaToken = pick(body, ["mfaToken"]);
  if (mfaToken) return { ok: false, status: 401, code: "MFA_REQUIRED", message: "Enter the code we sent you.", mfaToken };
  const token = tokenFrom(body);
  if (!token) return UNAVAILABLE;
  let user = userObject(body);
  if (!user || !text(user.email)) user = await currentUser(config, token, fetchImpl);
  const sessionUser = user ? sessionUserFrom(user) : null;
  if (!sessionUser) return UNAVAILABLE;
  return { ok: true, token, maxAgeSeconds: sessionSeconds(body), user: sessionUser };
}

export type CurrentUserResult = { ok: true; user: SessionUser } | { ok: false; status: 401 | 502 };

/** `GET /auth/me`: who the token belongs to. 401 means the session is over; 502 that the backend could not say. */
export async function getCurrentUser(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<CurrentUserResult> {
  if (!config.baseUrl) return { ok: false, status: 502 };
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/auth/me`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, status: 502 };
  }
  if (response.status === 401 || response.status === 403) return { ok: false, status: 401 };
  const body = response.ok ? await readJson(response) : null;
  const found = body ? userObject(body) : null;
  const user = found ? sessionUserFrom(found) : null;
  return user ? { ok: true, user } : { ok: false, status: 502 };
}

/** `GET /auth/me`, for a login reply that does not include the person. */
export async function currentUser(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<Json | null> {
  if (!config.baseUrl) return null;
  try {
    const response = await fetchImpl(`${config.baseUrl}/api/v1/auth/me`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    const body = response.ok ? await readJson(response) : null;
    return body ? userObject(body) : null;
  } catch {
    return null;
  }
}

/* ── setting a password from an invitation ─────────────────────────────── */

export type SetPasswordResult =
  | { ok: true; session: { token: string; maxAgeSeconds: number; user: SessionUser } | null }
  | SignInFailure;

/**
 * `POST /auth/set-password` with the invitation token and the person's new password, or
 * `POST /auth/reset-password` with the token from the reset email. When the
 * reply also signs the person in (a token and a user), the session is returned; otherwise they sign in.
 */
export async function setPassword(
  config: BcmsApiConfig,
  input: { token: string; password: string; ip: string | null },
  fetchImpl: typeof fetch = fetch,
  endpoint: "set-password" | "reset-password" = "set-password",
): Promise<SetPasswordResult> {
  if (!config.baseUrl) return UNAVAILABLE;
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (input.ip) headers["x-forwarded-for"] = input.ip;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/auth/${endpoint}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ token: input.token, password: input.password }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return UNAVAILABLE;
  }
  const body = await readJson(response);
  if (!response.ok) return failure(response, body);
  const token = body ? tokenFrom(body) : null;
  const found = body ? userObject(body) : null;
  const user = token && found ? sessionUserFrom(found) : null;
  return { ok: true, session: token && user ? { token, maxAgeSeconds: sessionSeconds(body!), user } : null };
}

/* ── forgotten password, codes, Microsoft and signing out ──────────────── */

/** Posts to an /auth endpoint that needs no session. Null when BCMS could not be reached. */
async function postAuth(config: BcmsApiConfig, path: string, body: unknown, ip: string | null, fetchImpl: typeof fetch): Promise<Response | null> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (ip) headers["x-forwarded-for"] = ip;
  try {
    return await fetchImpl(`${config.baseUrl}/api/v1/auth/${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return null;
  }
}

/** `POST /auth/forgot-password`. BCMS answers the same whether or not the email has an account. */
export async function forgotPassword(config: BcmsApiConfig, input: { email: string; ip: string | null }, fetchImpl: typeof fetch = fetch): Promise<{ ok: true } | SignInFailure> {
  const response = config.baseUrl ? await postAuth(config, "forgot-password", { email: input.email }, input.ip, fetchImpl) : null;
  if (!response) return UNAVAILABLE;
  return response.ok ? { ok: true } : failure(response, await readJson(response));
}

/** `POST /auth/mfa/verify`: finishes a sign-in that needs a code, with the emailed code or one backup code. */
export async function verifyMfa(
  config: BcmsApiConfig,
  input: { mfaToken: string; ip: string | null } & ({ code: string } | { backupCode: string }),
  fetchImpl: typeof fetch = fetch,
): Promise<SignInResult> {
  const answer = "backupCode" in input ? { backupCode: input.backupCode } : { code: input.code };
  const response = config.baseUrl ? await postAuth(config, "mfa/verify", { mfaToken: input.mfaToken, ...answer }, input.ip, fetchImpl) : null;
  if (!response) return UNAVAILABLE;
  const body = await readJson(response);
  if (!response.ok) return failure(response, body);
  return body ? sessionFrom(config, body, fetchImpl) : UNAVAILABLE;
}

/** `POST /auth/mfa/resend`: at most every 30 seconds, 5 times. A reply may carry a new `mfaToken`. */
export async function resendMfa(config: BcmsApiConfig, input: { mfaToken: string; ip: string | null }, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; mfaToken: string } | SignInFailure> {
  const response = config.baseUrl ? await postAuth(config, "mfa/resend", { mfaToken: input.mfaToken }, input.ip, fetchImpl) : null;
  if (!response) return UNAVAILABLE;
  const body = await readJson(response);
  if (!response.ok) return failure(response, body);
  return { ok: true, mfaToken: (body && pick(body, ["mfaToken"])) ?? input.mfaToken };
}

/**
 * `GET /auth/microsoft/start`: Microsoft's sign-in page for this person's organisation, and the `state`
 * that must come back. Only an address at Microsoft is accepted.
 */
export async function startMicrosoft(config: BcmsApiConfig, input: { email: string; ip: string | null }, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; url: string; state: string } | SignInFailure> {
  if (!config.baseUrl) return UNAVAILABLE;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/auth/microsoft/start?${new URLSearchParams({ email: input.email, redirect: "true" })}`, {
      headers: { accept: "application/json", ...(input.ip ? { "x-forwarded-for": input.ip } : {}) },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return UNAVAILABLE;
  }
  if (response.status >= 400) return failure(response, await readJson(response));
  try {
    const url = new URL(response.headers.get("location") ?? "");
    const state = url.searchParams.get("state");
    if (url.protocol === "https:" && url.hostname === "login.microsoftonline.com" && state) return { ok: true, url: url.href, state };
  } catch {
    // Not an address: reported below.
  }
  return UNAVAILABLE;
}

/** `POST /auth/microsoft/callback` with what Microsoft sent back: signs the person in. */
export async function finishMicrosoft(config: BcmsApiConfig, input: { code: string; state: string; ip: string | null }, fetchImpl: typeof fetch = fetch): Promise<SignInResult> {
  const response = config.baseUrl ? await postAuth(config, "microsoft/callback", { code: input.code, state: input.state }, input.ip, fetchImpl) : null;
  if (!response) return UNAVAILABLE;
  const body = await readJson(response);
  if (!response.ok) return failure(response, body);
  return body ? sessionFrom(config, body, fetchImpl) : UNAVAILABLE;
}

/** `POST /auth/logout`: ends this session in BCMS. True when BCMS confirmed it. */
export async function signOut(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!config.baseUrl) return false;
  try {
    const response = await fetchImpl(`${config.baseUrl}/api/v1/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ everywhere: false }),
      signal: AbortSignal.timeout(5_000),
      cache: "no-store",
    });
    return response.ok;
  } catch {
    return false;
  }
}

/* ── tenants ───────────────────────────────────────────────────────────── */

export type BcmsTenant = { slug: string; name: string; status: string };
export type TenantLookupResult =
  | { ok: true; tenant: BcmsTenant }
  | { ok: false; status: 400 | 404 | 429 | 502; code: string; message: string };

/** Tenant addresses: lowercase letters, digits and single hyphens. */
export function tenantSlug(raw: string): string | null {
  const slug = raw.trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug) ? slug : null;
}

/** `GET /tenants/{slug}`: the organisation that uses this address. The token is sent when there is one. */
export async function getTenant(
  config: BcmsApiConfig,
  rawSlug: string,
  token: string | null = null,
  fetchImpl: typeof fetch = fetch,
): Promise<TenantLookupResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." } as const;
  const slug = tenantSlug(rawSlug);
  if (!slug) return { ok: false, status: 400, code: "BAD_SLUG", message: "Use lowercase letters, numbers and hyphens." };
  if (!config.baseUrl) return unavailable;
  const headers: Record<string, string> = { accept: "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/tenants/${encodeURIComponent(slug)}`, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return unavailable;
  }
  const body = await readJson(response);
  if (response.status === 404) {
    const error = isObject(body?.error) ? body.error : null;
    return { ok: false, status: 404, code: (error && text(error.code)) || "TENANT_NOT_FOUND", message: "No organisation uses this address." };
  }
  if (response.status === 429) return { ok: false, status: 429, code: "RATE_LIMITED", message: "Too many lookups. Wait a minute and try again." };
  const found = response.ok && body ? (isObject(body.tenant) ? body.tenant : isObject(body.data) ? body.data : null) : null;
  const name = found ? text(found.name) : null;
  if (!found || !name) return unavailable;
  return { ok: true, tenant: { slug: text(found.slug) ?? slug, name, status: text(found.status) ?? "unknown" } };
}

/* ── subscription tiers ────────────────────────────────────────────────── */

export type SubscriptionTier = {
  id: string;
  name: string;
  code: string | null;
  description: string | null;
  /** Price per billing period, as BCMS gives it (a number or a formatted string). */
  price: string | null;
  billingPeriod: string | null;
  maxUsers: number | null;
  features: string[];
};
export type SubscriptionTiersResult =
  | { ok: true; tiers: SubscriptionTier[] }
  | { ok: false; status: 401 | 403 | 429 | 502; code: string; message: string };

const firstText = (item: Json, keys: string[]) => {
  for (const key of keys) {
    const value = item[key];
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    const found = text(value);
    if (found) return found;
  }
  return null;
};

const firstNumber = (item: Json, keys: string[]) => {
  for (const key of keys) {
    const value = Number(item[key]);
    if (item[key] != null && item[key] !== "" && Number.isFinite(value)) return value;
  }
  return null;
};

/** The list in any of the usual places: the body itself, `tiers`, `subscriptionTiers`, `items` or `data`. */
function tierList(body: unknown): unknown[] | null {
  if (Array.isArray(body)) return body;
  if (!isObject(body)) return null;
  for (const key of ["tiers", "subscriptionTiers", "subscription_tiers", "items", "data"]) {
    const value = body[key];
    if (Array.isArray(value)) return value;
    if (isObject(value)) {
      const inner = tierList(value);
      if (inner) return inner;
    }
  }
  return null;
}

function featureNames(item: Json): string[] {
  const raw = item.features ?? item.entitlements ?? item.modules ?? item.featureFlags;
  if (Array.isArray(raw)) {
    return raw
      .map((f) => (isObject(f) ? text(f.name) ?? text(f.label) ?? text(f.code) ?? text(f.key) : text(f)))
      .filter((f): f is string => Boolean(f));
  }
  // { aiCoaching: true, reports: false } → the enabled ones
  if (isObject(raw)) return Object.entries(raw).filter(([, on]) => on === true).map(([name]) => name);
  return [];
}

const ENUM_CODE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/** "Pilot / Trial" → "PILOT_TRIAL": BCMS tier codes are the display names in upper snake case. */
export function tierCodeFromName(name: string): string | null {
  const code = name.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return code || null;
}

export function subscriptionTierFrom(value: unknown): SubscriptionTier | null {
  if (typeof value === "string" && value.trim()) {
    const name = value.trim();
    return { id: name, name, code: tierCodeFromName(name), description: null, price: null, billingPeriod: null, maxUsers: null, features: [] };
  }
  if (!isObject(value)) return null;
  const name = firstText(value, ["name", "label", "title", "displayName", "tier"]);
  if (!name) return null;
  // The code BCMS validates against (e.g. PILOT_TRIAL): wherever the list puts it, an enum-like id,
  // or else derived from the name. Sending the display name itself is always refused.
  const id = firstText(value, ["id", "_id", "tierId"]);
  const code =
    firstText(value, ["code", "key", "slug", "tierCode", "value", "enum", "enumValue", "identifier"]) ??
    (id && ENUM_CODE.test(id) ? id : null) ??
    tierCodeFromName(name);
  const amount = firstText(value, ["priceMonthly", "monthlyPrice", "price", "amount", "pricePerUser"]);
  const currency = firstText(value, ["currency", "currencyCode"]);
  return {
    id: id ?? code ?? name,
    name,
    code,
    description: firstText(value, ["description", "summary"]),
    price: amount ? (currency ? `${amount} ${currency}` : amount) : null,
    billingPeriod: firstText(value, ["billingPeriod", "billingCycle", "interval", "period"]),
    maxUsers: firstNumber(value, ["maxUsers", "max_users", "userLimit", "seatLimit", "seats", "maxEmployees", "maxSeats"]),
    features: featureNames(value),
  };
}

/** `GET /organisations/subscription-tiers`: the plans an organisation can be on. Needs a signed-in token. */
export async function getSubscriptionTiers(
  config: BcmsApiConfig,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SubscriptionTiersResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." } as const;
  if (!config.baseUrl) return unavailable;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/organisations/subscription-tiers`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return unavailable;
  }
  if (response.status === 401) return { ok: false, status: 401, code: "SESSION_ENDED", message: "Your session has ended. Please sign in again." };
  if (response.status === 403) return { ok: false, status: 403, code: "FORBIDDEN", message: "BCMS did not allow this account to see subscription tiers." };
  if (response.status === 429) return { ok: false, status: 429, code: "RATE_LIMITED", message: "Too many requests. Wait a minute and try again." };
  if (!response.ok) return unavailable;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return unavailable;
  }
  const list = tierList(body);
  if (!list) return unavailable;
  return { ok: true, tiers: list.map(subscriptionTierFrom).filter((t): t is SubscriptionTier => t !== null) };
}

/* ── creating an organisation ──────────────────────────────────────────── */

/** The body of `POST /organisations`, exactly as BCMS takes it. */
export type CreateOrganisationInput = {
  name: string;
  slug: string;
  /** A tier code from /organisations/subscription-tiers, e.g. "STANDARD". */
  subscriptionTier: string;
  /** Feature codes, e.g. "ld_library", "ai_coaching". */
  features: string[];
  admin: { name: string; email: string };
};

export type CreatedOrganisation = {
  id: string | null;
  name: string;
  slug: string;
  subscriptionTier: string | null;
  status: string | null;
  features: string[];
  admin: { name: string | null; email: string | null };
  /** First-admin setup details, when BCMS returns them. Shown once, never stored. */
  activationCode: string | null;
  inviteUrl: string | null;
};

export type CreateOrganisationResult =
  | { ok: true; organisation: CreatedOrganisation }
  | { ok: false; status: 400 | 401 | 403 | 409 | 429 | 502; code: string; message: string; fields?: Record<string, string> };

function createdOrganisationFrom(body: Json, input: CreateOrganisationInput): CreatedOrganisation {
  const data = isObject(body.data) ? body.data : null;
  const org =
    (isObject(body.organisation) && body.organisation) ||
    (isObject(body.organization) && body.organization) ||
    (data && isObject(data.organisation) && data.organisation) ||
    (data && isObject(data.organization) && data.organization) ||
    data ||
    body;
  const adminObject =
    (isObject(body.admin) && body.admin) || (data && isObject(data.admin) && data.admin) || (isObject(org.admin) && org.admin) || null;
  const places = [adminObject, data, body].filter(isObject);
  const firstIn = (keys: string[]) => {
    for (const place of places) {
      const found = firstText(place, keys);
      if (found) return found;
    }
    return null;
  };
  const tier = org.subscriptionTier;
  return {
    id: firstText(org, ["id", "_id", "organisationId", "organizationId"]),
    name: text(org.name) ?? input.name,
    slug: text(org.slug) ?? input.slug,
    subscriptionTier: (isObject(tier) ? firstText(tier, ["code", "name"]) : text(tier)) ?? input.subscriptionTier,
    status: text(org.status),
    features: Array.isArray(org.features) ? org.features.map((f) => (isObject(f) ? text(f.code) ?? text(f.name) : text(f))).filter((f): f is string => Boolean(f)) : input.features,
    admin: {
      name: (adminObject && text(adminObject.name)) ?? input.admin.name,
      email: (adminObject && text(adminObject.email)) ?? input.admin.email,
    },
    activationCode: firstIn(["activationCode", "inviteCode", "setupCode"]),
    inviteUrl: firstIn(["inviteUrl", "inviteLink", "activationUrl", "activationLink", "setupUrl"]),
  };
}

/** Field problems from a BCMS validation error: `details: [{ path, message }]`, path as "admin.email" or ["admin", "email"]. */
function fieldErrors(body: Json | null): Record<string, string> | undefined {
  const error = body && isObject(body.error) ? body.error : null;
  if (!error || !Array.isArray(error.details)) return undefined;
  const fields: Record<string, string> = {};
  for (const detail of error.details) {
    if (!isObject(detail)) continue;
    const path = Array.isArray(detail.path) ? detail.path.join(".") : text(detail.path) ?? text(detail.field);
    const message = text(detail.message);
    if (path && message && !fields[path]) fields[path] = message;
  }
  return Object.keys(fields).length ? fields : undefined;
}

/** `POST /organisations`: creates the organisation and its first HR Admin. Never retried: it is not idempotent. */
export async function createOrganisation(
  config: BcmsApiConfig,
  token: string,
  input: CreateOrganisationInput,
  fetchImpl: typeof fetch = fetch,
): Promise<CreateOrganisationResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now. The organisation may not have been created; check the Tenant Directory before trying again." } as const;
  if (!config.baseUrl) return unavailable;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/organisations`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return unavailable;
  }
  const body = await readJson(response);
  const error = body && isObject(body.error) ? body.error : null;
  const backendMessage = error ? text(error.message) : null;
  const backendCode = error ? text(error.code) : null;
  if (response.ok) return { ok: true, organisation: createdOrganisationFrom(body ?? {}, input) };
  switch (response.status) {
    case 400:
    case 422:
      return { ok: false, status: 400, code: backendCode ?? "BAD_REQUEST", message: backendMessage ?? "BCMS did not accept these details.", fields: fieldErrors(body) };
    case 409:
      return { ok: false, status: 409, code: backendCode ?? "CONFLICT", message: backendMessage ?? "That address or admin email is already in use.", fields: fieldErrors(body) };
    case 401:
      return { ok: false, status: 401, code: "SESSION_ENDED", message: "Your session has ended. Please sign in again." };
    case 403:
      return { ok: false, status: 403, code: "FORBIDDEN", message: backendMessage ?? "BCMS did not allow this account to create organisations." };
    case 429:
      return { ok: false, status: 429, code: "RATE_LIMITED", message: "Too many requests. Wait a minute and try again." };
    default:
      return unavailable;
  }
}

/* ── listing and editing organisations ─────────────────────────────────── */

export type BcmsOrganisation = {
  id: string;
  name: string;
  slug: string | null;
  /** Tier code, e.g. "STANDARD". */
  subscriptionTier: string | null;
  status: string | null;
  /** False when the organisation is suspended; null when BCMS does not say. */
  isActive: boolean | null;
  /** Feature codes, e.g. "ld_library". */
  features: string[];
  admin: { name: string | null; email: string | null };
  /** Its HR Admins, from `GET /organisations/{id}` only; "invited" until they set a password. */
  admins?: BcmsOrganisationAdmin[];
};

export type BcmsOrganisationAdmin = { id: string; name: string | null; email: string | null; status: string | null };

/** An admin's name ("Ada Obi" from name, or firstName + lastName) and email. */
function adminNameAndEmail(value: Json): { name: string | null; email: string | null } {
  const full = [text(value.firstName), text(value.lastName)].filter(Boolean).join(" ");
  return { name: text(value.name) ?? (full || null), email: text(value.email) };
}

function organisationAdminFrom(value: unknown): BcmsOrganisationAdmin | null {
  if (!isObject(value)) return null;
  const id = firstText(value, ["id", "_id", "userId"]);
  if (!id) return null;
  return { id, ...adminNameAndEmail(value), status: text(value.status)?.toLowerCase() ?? null };
}

/** Only the fields being changed. Admin fields are changed one by one, e.g. `{ admin: { email } }`. */
export type OrganisationPatch = {
  name?: string;
  /** Drafts only, usually: the workspace address of a live organisation rarely changes. */
  slug?: string;
  subscriptionTier?: string;
  features?: string[];
  admin?: { name?: string; email?: string };
  /** false suspends the organisation; true reactivates it. */
  isActive?: boolean;
};

type OrgFailure = { ok: false; status: 400 | 401 | 403 | 404 | 409 | 429 | 502; code: string; message: string; fields?: Record<string, string> };
export type OrganisationsResult = { ok: true; organisations: BcmsOrganisation[] } | OrgFailure;
export type UpdateOrganisationResult = { ok: true; organisation: BcmsOrganisation } | OrgFailure;

export function organisationFrom(value: unknown): BcmsOrganisation | null {
  if (!isObject(value)) return null;
  const id = firstText(value, ["id", "_id", "organisationId", "organizationId"]);
  // A draft may have only a slug so far.
  const name = text(value.name) ?? text(value.slug);
  if (!id || !name) return null;
  const tier = value.subscriptionTier ?? value.tier ?? value.plan;
  const activeFlag = value.isActive ?? value.active;
  const isActive = typeof activeFlag === "boolean" ? activeFlag : null;
  const admins = Array.isArray(value.admins)
    ? value.admins.map(organisationAdminFrom).filter((a): a is BcmsOrganisationAdmin => a !== null)
    : null;
  const admin =
    (isObject(value.admin) && value.admin) ||
    (isObject(value.primaryAdmin) && value.primaryAdmin) ||
    // Drafts carry the admin typed into the form as draftAdmin.
    (isObject(value.draftAdmin) && value.draftAdmin) ||
    (Array.isArray(value.admins) && isObject(value.admins[0]) ? adminNameAndEmail(value.admins[0]) : null);
  return {
    id,
    name,
    slug: text(value.slug),
    subscriptionTier: isObject(tier) ? firstText(tier, ["code", "name"]) : text(tier),
    status: text(value.status) ?? (isActive === false ? "suspended" : isActive === true ? "active" : null),
    isActive,
    features: Array.isArray(value.features)
      ? value.features.map((f) => (isObject(f) ? text(f.code) ?? text(f.name) : text(f))).filter((f): f is string => Boolean(f))
      : [],
    admin: { name: admin ? text(admin.name) : null, email: admin ? text(admin.email) : text(value.adminEmail) },
    ...(admins ? { admins } : {}),
  };
}

/** The organisation in a reply: bare, or under `organisation` / `organization` / `data`. */
function organisationIn(body: Json | null): BcmsOrganisation | null {
  if (!body) return null;
  const data = isObject(body.data) ? body.data : null;
  for (const place of [body.organisation, body.organization, data?.organisation, data?.organization, data, body]) {
    const found = organisationFrom(place);
    if (found) return found;
  }
  return null;
}

function orgFailure(response: Response, body: Json | null, notFound: string): OrgFailure {
  const error = body && isObject(body.error) ? body.error : null;
  const message = error ? text(error.message) : null;
  const code = error ? text(error.code) : null;
  switch (response.status) {
    case 400:
    case 422:
      return { ok: false, status: 400, code: code ?? "BAD_REQUEST", message: message ?? "BCMS did not accept these details.", fields: fieldErrors(body) };
    case 401:
      return { ok: false, status: 401, code: "SESSION_ENDED", message: "Your session has ended. Please sign in again." };
    case 403:
      return { ok: false, status: 403, code: "FORBIDDEN", message: message ?? "BCMS did not allow this account to do that." };
    case 404:
      return { ok: false, status: 404, code: code ?? "NOT_FOUND", message: notFound };
    case 409:
      return { ok: false, status: 409, code: code ?? "CONFLICT", message: message ?? "That conflicts with another organisation.", fields: fieldErrors(body) };
    case 429:
      return { ok: false, status: 429, code: "RATE_LIMITED", message: "Too many requests. Wait a minute and try again." };
    default:
      return { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." };
  }
}

/** The list in a reply: the body itself, or under `organisations` / `organizations` / `items` / `data` (one level deep). */
function organisationList(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (!isObject(raw)) return null;
  for (const place of [raw, isObject(raw.data) ? raw.data : null]) {
    if (!place) continue;
    for (const key of ["organisations", "organizations", "items", "data"]) {
      if (Array.isArray(place[key])) return place[key] as unknown[];
    }
  }
  return null;
}

/** `GET /organisations`: the organisations a Platform Super Admin can see (follows `next_cursor`/`nextCursor`, up to 10 pages). */
export async function listOrganisations(
  config: BcmsApiConfig,
  token: string,
  filter: { status?: string; search?: string } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<OrganisationsResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." } as const;
  if (!config.baseUrl) return unavailable;
  const organisations: BcmsOrganisation[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const url = new URL(`${config.baseUrl}/api/v1/organisations`);
    if (filter.status) url.searchParams.set("status", filter.status);
    if (filter.search) url.searchParams.set("search", filter.search);
    if (cursor) url.searchParams.set("cursor", cursor);
    let response: Response;
    try {
      response = await fetchImpl(url.toString(), {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch {
      return unavailable;
    }
    let raw: unknown = null;
    try {
      raw = await response.json();
    } catch {
      raw = null;
    }
    const body = isObject(raw) ? raw : null;
    if (!response.ok) return orgFailure(response, body, "BCMS has no organisation list.");
    const list = organisationList(raw);
    if (!list) return unavailable;
    organisations.push(...list.map(organisationFrom).filter((o): o is BcmsOrganisation => o !== null));
    cursor = body ? firstText(body, ["next_cursor", "nextCursor"]) ?? (isObject(body.meta) ? firstText(body.meta, ["next_cursor", "nextCursor"]) : null) : null;
    if (!cursor) break;
  }
  return { ok: true, organisations };
}

/** `GET /organisations/{id}`: one organisation (or draft) in full. */
export async function getOrganisation(config: BcmsApiConfig, token: string, id: string, fetchImpl: typeof fetch = fetch): Promise<UpdateOrganisationResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." } as const;
  if (!config.baseUrl) return unavailable;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/organisations/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return unavailable;
  }
  const body = await readJson(response);
  if (!response.ok) return orgFailure(response, body, "That organisation does not exist in BCMS.");
  const organisation = organisationIn(body);
  return organisation ? { ok: true, organisation } : unavailable;
}

export type ResendInviteResult = { ok: true; inviteSent: boolean; inviteUrl: string | null } | OrgFailure;

/**
 * `POST /organisations/{id}/admins/{userId}/resend-invite`: a fresh set-password link for an admin who
 * has not set a password yet. Earlier links stop working. BCMS emails it and returns it, so it can be
 * copied when email is not arriving. Not retried: each call issues a new link.
 */
export async function resendAdminInvite(
  config: BcmsApiConfig,
  token: string,
  organisationId: string,
  userId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ResendInviteResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." } as const;
  if (!config.baseUrl) return unavailable;
  let response: Response;
  try {
    response = await fetchImpl(
      `${config.baseUrl}/api/v1/organisations/${encodeURIComponent(organisationId)}/admins/${encodeURIComponent(userId)}/resend-invite`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      },
    );
  } catch {
    return unavailable;
  }
  const body = await readJson(response);
  if (!response.ok) return orgFailure(response, body, "That admin is not in this organisation.");
  const data = body && isObject(body.data) ? body.data : body;
  if (!data || typeof data.inviteSent !== "boolean") return unavailable;
  const url = firstText(data, ["inviteUrl", "inviteLink", "setupUrl"]);
  // Only an http(s) link is shown and copied.
  const inviteUrl = url && /^https?:\/\//i.test(url) ? url : null;
  return { ok: true, inviteSent: data.inviteSent, inviteUrl };
}

/** `PATCH /organisations/{id}` with only the changed fields. Not retried. */
export async function updateOrganisation(
  config: BcmsApiConfig,
  token: string,
  id: string,
  patch: OrganisationPatch,
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateOrganisationResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now. Reload the list to see whether the change was saved." } as const;
  if (!config.baseUrl) return unavailable;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/organisations/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(patch),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return unavailable;
  }
  const body = await readJson(response);
  if (!response.ok) return orgFailure(response, body, "That organisation no longer exists in BCMS.");
  const organisation = organisationIn(body);
  // A reply without the organisation still means it was saved; the caller reloads the list.
  return organisation ? { ok: true, organisation } : { ok: true, organisation: { id, name: patch.name ?? "", slug: patch.slug ?? null, subscriptionTier: patch.subscriptionTier ?? null, status: null, isActive: patch.isActive ?? null, features: patch.features ?? [], admin: { name: patch.admin?.name ?? null, email: patch.admin?.email ?? null } } };
}

/* ── organisation drafts ───────────────────────────────────────────────── */

/** `POST /organisations/drafts`: any part of a new organisation, e.g. `{ name, slug, subscriptionTier, admin: { name } }`. */
export type OrganisationDraftInput = {
  name?: string;
  slug?: string;
  subscriptionTier?: string;
  features?: string[];
  admin?: { name?: string; email?: string };
};

export type OrganisationDraft = { id: string | null; name: string | null; slug: string | null; status: string | null };

export type OrganisationDraftResult = { ok: true; draft: OrganisationDraft } | OrgFailure;

/** Saves a partly filled organisation as a draft in BCMS. Not retried: each call may create a draft. */
export async function createOrganisationDraft(
  config: BcmsApiConfig,
  token: string,
  input: OrganisationDraftInput,
  fetchImpl: typeof fetch = fetch,
): Promise<OrganisationDraftResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now. The draft may not have been saved." } as const;
  if (!config.baseUrl) return unavailable;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/organisations/drafts`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return unavailable;
  }
  const body = await readJson(response);
  if (!response.ok) return orgFailure(response, body, "BCMS cannot save organisation drafts.");
  const data = body && isObject(body.data) ? body.data : null;
  const draft =
    [body?.draft, data?.draft, body?.organisation, body?.organization, data?.organisation, data?.organization, data, body].find(
      (place): place is Json => isObject(place) && Boolean(firstText(place, ["id", "_id", "draftId", "organisationId"]) ?? text(place.name)),
    ) ?? null;
  return {
    ok: true,
    draft: {
      id: draft ? firstText(draft, ["id", "_id", "draftId", "organisationId"]) : null,
      name: (draft && text(draft.name)) ?? input.name ?? null,
      slug: (draft && text(draft.slug)) ?? input.slug ?? null,
      status: draft ? text(draft.status) : null,
    },
  };
}

/* ── platform overview (Super Admin dashboard) ─────────────────────────── */

export type OverviewStat = { key: string; label: string; value: number };
export type OverviewPoint = { label: string; values: Record<string, number> };
export type OverviewOrganisation = { id: string | null; name: string; subscriptionTier: string | null; status: string | null; users: number | null };
export type PlatformOverview = {
  /** Headline counts, e.g. total / active / suspended organisations, users. */
  stats: OverviewStat[];
  /** One point per month, oldest first; each with one or more counts. */
  trend: OverviewPoint[];
  /** The organisations the overview lists (top or most recent), at most `limit`. */
  organisations: OverviewOrganisation[];
};
export type PlatformOverviewResult = { ok: true; overview: PlatformOverview } | OrgFailure;

/** "activeOrganisations" / "active_organisations" → "Active organisations". */
export function labelFromKey(key: string) {
  const words = key.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

function overviewStats(data: Json): OverviewStat[] {
  const place = [data.stats, data.totals, data.summary, data.kpis, data.counts].find(isObject) ?? data;
  const stats: OverviewStat[] = [];
  for (const [key, raw] of Object.entries(place)) {
    // { organisations: { total: 12, active: 10 } } → "Organisations: total", "Organisations: active"
    if (isObject(raw)) {
      for (const [inner, value] of Object.entries(raw)) {
        const n = finite(value);
        if (n !== null) stats.push({ key: `${key}.${inner}`, label: `${labelFromKey(key)}: ${labelFromKey(inner).toLowerCase()}`, value: n });
      }
      continue;
    }
    const n = finite(raw);
    if (n !== null) stats.push({ key, label: labelFromKey(key), value: n });
  }
  return stats;
}

const MONTH_KEYS = ["month", "label", "period", "date", "monthStart"];

function overviewTrend(data: Json): OverviewPoint[] {
  const list = [data.trend, data.monthly, data.months, data.growth, data.series, data.activity, data.timeline].find(Array.isArray) as unknown[] | undefined;
  if (!list) return [];
  return list.filter(isObject).flatMap((item) => {
    const label = firstText(item, MONTH_KEYS);
    if (!label) return [];
    const values: Record<string, number> = {};
    for (const [key, value] of Object.entries(item)) {
      const n = finite(value);
      if (n !== null && !MONTH_KEYS.includes(key) && key !== "year") values[key] = n;
    }
    return Object.keys(values).length > 0 ? [{ label, values }] : [];
  });
}

function overviewOrganisations(data: Json): OverviewOrganisation[] {
  const list = [
    data.topOrganisations,
    data.topOrganizations,
    data.recentOrganisations,
    data.recentOrganizations,
    data.organisations,
    data.organizations,
    data.top,
    data.recent,
  ].find(Array.isArray) as unknown[] | undefined;
  if (!list) return [];
  return list.filter(isObject).flatMap((item) => {
    const name = text(item.name) ?? text(item.slug);
    if (!name) return [];
    const tier = item.subscriptionTier ?? item.tier;
    const activeFlag = item.isActive ?? item.active;
    return [
      {
        id: firstText(item, ["id", "_id", "organisationId"]),
        name,
        subscriptionTier: isObject(tier) ? firstText(tier, ["code", "name"]) : text(tier),
        status: text(item.status) ?? (activeFlag === false ? "suspended" : activeFlag === true ? "active" : null),
        users: firstNumber(item, ["users", "userCount", "usersCount", "employees", "memberCount", "seats"]),
      },
    ];
  });
}

/** `GET /platform/overview?months=&limit=`: the Platform Super Admin dashboard. */
export async function getPlatformOverview(
  config: BcmsApiConfig,
  token: string,
  query: { months: number; limit: number },
  fetchImpl: typeof fetch = fetch,
): Promise<PlatformOverviewResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." } as const;
  if (!config.baseUrl) return unavailable;
  const url = new URL(`${config.baseUrl}/api/v1/platform/overview`);
  url.searchParams.set("months", String(query.months));
  url.searchParams.set("limit", String(query.limit));
  let response: Response;
  try {
    response = await fetchImpl(url.toString(), {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return unavailable;
  }
  const body = await readJson(response);
  if (!response.ok) return orgFailure(response, body, "BCMS has no platform overview.");
  if (!body) return unavailable;
  const data = isObject(body.data) ? body.data : body;
  return { ok: true, overview: { stats: overviewStats(data), trend: overviewTrend(data), organisations: overviewOrganisations(data) } };
}

/* ── roles (HR Admin) ──────────────────────────────────────────────────── */

export type BcmsRoleRequirement = {
  skillId: string;
  name: string | null;
  /** The required proficiency level, 1–7 (SFIA), when BCMS gives one as a number. */
  level: number | null;
  /** The level as BCMS words it, e.g. "Level 3" or "Advanced". */
  levelLabel: string | null;
  category: "technical" | "behavioural";
};

export type BcmsRole = {
  id: string;
  title: string;
  departmentId: string | null;
  departmentName: string | null;
  /** The skills-profile lifecycle: draft, awaiting_review, approved, changes_requested or published. */
  status: string | null;
  profileVersion: string | null;
  overview: string | null;
  jobDescription: string | null;
  employeeCount: number | null;
  updatedAt: string | null;
  requirements: BcmsRoleRequirement[];
  /** False when the role has been deactivated. */
  isActive: boolean;
  /** Accepted skills out of all skills in the profile; null when BCMS leaves it out. */
  coverage: { approved: number; total: number } | null;
};

export type RoleResult = { ok: true; role: BcmsRole } | OrgFailure;

/** The value under the first of these keys, in snake_case or camelCase alike. */
const field = (item: Json, keys: string[]) => keys.map((k) => item[k]).find((v) => v !== undefined && v !== null);

function requirementFrom(value: unknown): BcmsRoleRequirement | null {
  if (!isObject(value)) return null;
  const skill = isObject(value.skill) ? value.skill : null;
  const skillId = firstText(value, ["skill_id", "skillId"]) ?? (skill ? firstText(skill, ["id", "_id"]) : null) ?? firstText(value, ["id"]);
  if (!skillId) return null;
  const rawLevel = field(value, ["required_level", "requiredLevel", "level", "proficiency_level", "proficiencyLevel"]);
  const level = typeof rawLevel === "number" ? rawLevel : isObject(rawLevel) ? firstNumber(rawLevel, ["level", "value"]) : firstNumber(value, ["required_level", "requiredLevel", "level"]);
  const levelLabel = isObject(rawLevel) ? firstText(rawLevel, ["label", "name"]) : typeof rawLevel === "string" && !/^\d+$/.test(rawLevel.trim()) ? text(rawLevel) : null;
  const category = (text(value.category) ?? (skill ? text(skill.category) : null) ?? "").toLowerCase();
  return {
    skillId,
    name: firstText(value, ["name", "skill_name", "skillName"]) ?? (skill ? text(skill.name) : null),
    level: level !== null && level >= 1 && level <= 7 ? Math.round(level) : null,
    levelLabel,
    category: category.startsWith("behav") ? "behavioural" : "technical",
  };
}

/** A role as BCMS describes it (BE-024 `RoleDTO`), tolerating camelCase and a few common shapes. */
export function roleFrom(value: unknown): BcmsRole | null {
  if (!isObject(value)) return null;
  const id = firstText(value, ["id", "_id", "role_id", "roleId"]);
  const title = firstText(value, ["title", "name", "role_title", "roleTitle"]);
  if (!id || !title) return null;
  const department = field(value, ["department", "dept"]);
  const profile = isObject(value.profile) ? value.profile : null;
  const rawRequirements =
    [value.requirements, value.skills, value.skill_requirements, value.skillRequirements, profile?.requirements].find(Array.isArray) ?? [];
  const count = firstNumber(value, ["employee_count", "employeeCount", "employees_count", "headcount"]);
  return {
    id,
    title,
    departmentId: isObject(department) ? firstText(department, ["id", "_id"]) : firstText(value, ["department_id", "departmentId"]),
    departmentName: isObject(department) ? firstText(department, ["name", "title"]) : text(department) ?? firstText(value, ["department_name", "departmentName"]),
    status: (firstText(value, ["status", "profile_status", "profileStatus"]) ?? (profile ? text(profile.status) : null))?.toLowerCase() ?? null,
    profileVersion: firstText(value, ["current_profile_version", "currentProfileVersion", "profile_version", "profileVersion", "version"]),
    overview: firstText(value, ["overview", "summary", "description"]),
    jobDescription: firstText(value, ["job_description", "jobDescription"]),
    employeeCount: count !== null && count >= 0 ? Math.floor(count) : null,
    updatedAt: firstText(value, ["updated_at", "updatedAt", "last_updated", "lastUpdated"]),
    isActive: value.isActive !== false && value.is_active !== false,
    requirements: (rawRequirements as unknown[]).map(requirementFrom).filter((r): r is BcmsRoleRequirement => r !== null),
    coverage: coverageFrom(value.coverage),
  };
}

function coverageFrom(value: unknown): BcmsRole["coverage"] {
  if (!isObject(value)) return null;
  const approved = firstNumber(value, ["approved"]);
  const total = firstNumber(value, ["total"]);
  return approved !== null && total !== null && approved >= 0 && total >= approved ? { approved, total } : null;
}

/** The role in a reply: bare, or under `jobRole` / `role` / `data` (and `data.jobRole` / `data.role`). */
function roleIn(body: Json | null): BcmsRole | null {
  if (!body) return null;
  const data = isObject(body.data) ? body.data : null;
  for (const place of [body.jobRole, body.role, data?.jobRole, data?.role, data, body]) {
    const found = roleFrom(place);
    if (found) return found;
  }
  return null;
}

/**
 * `GET /job-roles/{id}`: one job role (a position) with its job description and skills profile.
 * Not BCMS's `/roles`, which are access roles (what a user may do).
 */
export async function getRole(config: BcmsApiConfig, token: string, id: string, fetchImpl: typeof fetch = fetch): Promise<RoleResult> {
  const unavailable = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." } as const;
  if (!config.baseUrl) return unavailable;
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1/job-roles/${encodeURIComponent(id)}`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return unavailable;
  }
  const body = await readJson(response);
  if (!response.ok) return orgFailure(response, body, "That role does not exist in BCMS.");
  const role = roleIn(body);
  return role ? { ok: true, role } : unavailable;
}

/* ── organisation overview and access roles (HR Admin) ─────────────────── */

/** A call to BCMS with the session's token (GET, or POST when there is a body, unless `method` says otherwise). */
async function call(
  config: BcmsApiConfig,
  token: string,
  path: string,
  fetchImpl: typeof fetch,
  body?: unknown,
  method: "GET" | "POST" | "PATCH" | "DELETE" = body === undefined ? "GET" : "POST",
): Promise<{ ok: true; body: Json | null; status: number } | { ok: false; response: Response | null; body: Json | null }> {
  if (!config.baseUrl) return { ok: false, response: null, body: null };
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}/api/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, response: null, body: null };
  }
  const json = await readJson(response);
  return response.ok ? { ok: true, body: json, status: response.status } : { ok: false, response, body: json };
}

const UNAVAILABLE_ORG = { ok: false, status: 502, code: "UNAVAILABLE", message: "BCMS is unavailable right now." } as const;

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);
const percentOf = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : 0);

export type BcmsOrgOverview = {
  /** The organisation's industry and country, when its admin has set them. */
  organisation: { industry: string | null; country: string | null; countryName: string | null };
  totals: { departments: number; roles: number; approvedProfiles: number; awaitingApproval: number; draftProfiles: number; workforce: number };
  /** Role profiles by department: approved, pending (awaiting review) and draft. */
  profileDistribution: { departmentId: string; name: string; label: string; approved: number; pending: number; draft: number }[];
  structureHealth: { approvedProfilesPercent: number; employeeRoleMappingPercent: number; mappedEmployees: number };
};

export type OrgOverviewResult = { ok: true; overview: BcmsOrgOverview } | OrgFailure;

export function orgOverviewFrom(value: unknown): BcmsOrgOverview | null {
  if (!isObject(value)) return null;
  const data = isObject(value.data) ? value.data : value;
  const totals = isObject(data.totals) ? data.totals : null;
  if (!totals) return null;
  const health = isObject(data.structureHealth) ? data.structureHealth : {};
  const bars = Array.isArray(data.profileDistribution) ? data.profileDistribution : [];
  const organisation = isObject(data.organisation) ? data.organisation : {};
  return {
    organisation: { industry: text(organisation.industry), country: text(organisation.country), countryName: text(organisation.countryName) },
    totals: {
      departments: count(totals.departments),
      roles: count(totals.roles),
      approvedProfiles: count(totals.approvedProfiles),
      awaitingApproval: count(totals.awaitingApproval),
      draftProfiles: count(totals.draftProfiles),
      workforce: count(totals.workforce),
    },
    profileDistribution: bars.filter(isObject).flatMap((bar) => {
      const name = text(bar.name) ?? text(bar.label);
      if (!name) return [];
      return [
        {
          departmentId: text(bar.departmentId) ?? name,
          name,
          label: text(bar.label) ?? name,
          approved: count(bar.approved),
          pending: count(bar.pending),
          draft: count(bar.draft),
        },
      ];
    }),
    structureHealth: {
      approvedProfilesPercent: percentOf(health.approvedProfilesPercent),
      employeeRoleMappingPercent: percentOf(health.employeeRoleMappingPercent),
      mappedEmployees: count(health.mappedEmployees),
    },
  };
}

/** `GET /org/overview`: the HR Admin's organisation at a glance (needs `structure.view`). */
export async function getOrgOverview(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<OrgOverviewResult> {
  const result = await call(config, token, "/org/overview", fetchImpl);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS has no overview for this organisation.") : UNAVAILABLE_ORG;
  const overview = orgOverviewFrom(result.body);
  return overview ? { ok: true, overview } : UNAVAILABLE_ORG;
}

/** An access role: what its holders may do in the organisation. Not a job role (`/job-roles`). */
export type BcmsAccessRole = {
  id: string;
  name: string;
  description: string | null;
  /** Permission keys, e.g. "users.view". */
  permissions: string[];
  /** The built-in Organisation Admin role, which has every permission and cannot be changed. */
  isSystem: boolean;
  userCount: number | null;
};

export type BcmsPermission = { key: string; description: string };

export function accessRoleFrom(value: unknown): BcmsAccessRole | null {
  if (!isObject(value)) return null;
  const id = text(value.id) ?? text(value._id);
  const name = text(value.name);
  if (!id || !name) return null;
  const users = value.userCount;
  return {
    id,
    name,
    description: text(value.description),
    permissions: Array.isArray(value.permissions) ? value.permissions.map(text).filter((p): p is string => Boolean(p)) : [],
    isSystem: value.isSystem === true,
    userCount: typeof users === "number" && Number.isFinite(users) ? users : null,
  };
}

export type AccessRolesResult = { ok: true; roles: BcmsAccessRole[] } | OrgFailure;
export type AccessRoleResult = { ok: true; role: BcmsAccessRole } | OrgFailure;
export type PermissionsResult = { ok: true; permissions: BcmsPermission[] } | OrgFailure;

/** `GET /roles`: the organisation's access roles, the Organisation Admin first (needs `roles.view`). */
export async function listAccessRoles(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<AccessRolesResult> {
  const result = await call(config, token, "/roles", fetchImpl);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS has no access roles here.") : UNAVAILABLE_ORG;
  const raw = result.body && Array.isArray(result.body.roles) ? result.body.roles : null;
  if (!raw) return UNAVAILABLE_ORG;
  return { ok: true, roles: raw.map(accessRoleFrom).filter((r): r is BcmsAccessRole => r !== null) };
}

/** `GET /roles/permissions`: every permission an access role can grant, for the role form's checklist. */
export async function listPermissions(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<PermissionsResult> {
  const result = await call(config, token, "/roles/permissions", fetchImpl);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS has no permission list.") : UNAVAILABLE_ORG;
  const raw = result.body && Array.isArray(result.body.permissions) ? result.body.permissions : null;
  if (!raw) return UNAVAILABLE_ORG;
  return {
    ok: true,
    permissions: raw.filter(isObject).flatMap((p) => {
      const key = text(p.key);
      return key ? [{ key, description: text(p.description) ?? key }] : [];
    }),
  };
}

export type CreateAccessRoleInput = { name: string; description?: string | null; permissions: string[] };

/**
 * `POST /roles` `{ name, description?, permissions[] }` → 201 `{ role }` (needs `roles.manage`). BCMS
 * refuses a name already in use (409) and permissions the caller does not hold (403). Not retried.
 */
export async function createAccessRole(
  config: BcmsApiConfig,
  token: string,
  input: CreateAccessRoleInput,
  fetchImpl: typeof fetch = fetch,
): Promise<AccessRoleResult> {
  const result = await call(config, token, "/roles", fetchImpl, input);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS could not find where to add this role.") : UNAVAILABLE_ORG;
  const role = accessRoleFrom(result.body && isObject(result.body.role) ? result.body.role : null);
  return role ? { ok: true, role } : UNAVAILABLE_ORG;
}

/* ── departments ───────────────────────────────────────────────────────── */

const UNAVAILABLE_WRITE = {
  ok: false,
  status: 502,
  code: "UNAVAILABLE",
  message: "BCMS is unavailable right now. Reload the page to see whether the change was saved.",
} as const;

export type BcmsDepartment = {
  id: string;
  name: string;
  shortName: string | null;
  isCore: boolean;
  roleCount: number;
  teamSize: number;
  healthPercent: number;
  /** The department it sits under; null at the top level. */
  parentId: string | null;
  /** 1 at the top level, 2 for its sub-departments, and so on (BCMS allows 5). */
  level: number;
  /** Names from the top level down to this department. */
  path: string[];
  childCount: number;
  /** Totals for the department and everything under it. */
  withSubDepartments: { departments: number; roleCount: number; teamSize: number };
};

/** `parentId: null` moves a department to the top level. */
export type DepartmentInput = { name: string; shortName?: string | null; isCore?: boolean; parentId?: string | null };
export type DepartmentsResult = { ok: true; departments: BcmsDepartment[] } | OrgFailure;
/** The department is null when BCMS saved it but did not return it. */
export type DepartmentResult = { ok: true; department: BcmsDepartment | null } | OrgFailure;
export type DoneResult = { ok: true } | OrgFailure;

export function departmentFrom(value: unknown): BcmsDepartment | null {
  if (!isObject(value)) return null;
  const id = text(value.id);
  const name = text(value.name);
  if (!id || !name) return null;
  return {
    id,
    name,
    shortName: text(value.shortName),
    isCore: value.isCore === true,
    roleCount: count(value.roleCount),
    teamSize: count(value.teamSize),
    healthPercent: percentOf(value.healthPercent),
    ...treeOf(value, name),
  };
}

/** Where a department sits. BCMS before sub-departments sent none of this: every department is then top level. */
function treeOf(value: Record<string, unknown>, name: string): Pick<BcmsDepartment, "parentId" | "level" | "path" | "childCount" | "withSubDepartments"> {
  const parentId = isObject(value.parent) ? text(value.parent.id) : text(value.parentId);
  const path = Array.isArray(value.path) && value.path.every((p) => typeof p === "string") && value.path.length ? (value.path as string[]) : [name];
  const totals = isObject(value.withSubDepartments) ? value.withSubDepartments : null;
  return {
    parentId,
    level: typeof value.level === "number" && value.level >= 1 ? Math.floor(value.level) : path.length,
    path,
    childCount: count(value.childCount),
    withSubDepartments: {
      departments: totals ? count(totals.departments) || 1 : 1,
      roleCount: totals ? count(totals.roleCount) : count(value.roleCount),
      teamSize: totals ? count(totals.teamSize) : count(value.teamSize),
    },
  };
}

const departmentPath = (id: string) => `/org/departments/${encodeURIComponent(id)}`;
const NO_DEPARTMENT = "That department no longer exists in BCMS.";

/** `GET /org/departments`: every department (needs `structure.view`). */
export async function listDepartments(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<DepartmentsResult> {
  const result = await call(config, token, "/org/departments", fetchImpl);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS has no departments here.") : UNAVAILABLE_ORG;
  const raw = result.body?.departments;
  if (!Array.isArray(raw)) return UNAVAILABLE_ORG;
  return { ok: true, departments: raw.map(departmentFrom).filter((d): d is BcmsDepartment => d !== null) };
}

/** `POST /org/departments` (needs `structure.manage`). Not retried. */
export async function createDepartment(config: BcmsApiConfig, token: string, input: DepartmentInput, fetchImpl: typeof fetch = fetch): Promise<DepartmentResult> {
  const result = await call(config, token, "/org/departments", fetchImpl, input);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS could not find where to add this department.") : UNAVAILABLE_WRITE;
  return { ok: true, department: departmentFrom(result.body?.department) };
}

/** `PATCH /org/departments/{id}` (needs `structure.manage`). */
export async function updateDepartment(config: BcmsApiConfig, token: string, id: string, patch: Partial<DepartmentInput>, fetchImpl: typeof fetch = fetch): Promise<DepartmentResult> {
  const result = await call(config, token, departmentPath(id), fetchImpl, patch, "PATCH");
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, NO_DEPARTMENT) : UNAVAILABLE_WRITE;
  return { ok: true, department: departmentFrom(result.body?.department) };
}

/** `DELETE /org/departments/{id}` (needs `structure.manage`). */
export async function deleteDepartment(config: BcmsApiConfig, token: string, id: string, fetchImpl: typeof fetch = fetch): Promise<DoneResult> {
  const result = await call(config, token, departmentPath(id), fetchImpl, undefined, "DELETE");
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, NO_DEPARTMENT) : UNAVAILABLE_WRITE;
  return { ok: true };
}

/** `GET /org/departments/export`: the departments as a CSV file (needs `structure.view`). */
export async function exportDepartments(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; csv: ArrayBuffer } | OrgFailure> {
  if (!config.baseUrl) return UNAVAILABLE_ORG;
  try {
    const response = await fetchImpl(`${config.baseUrl}/api/v1/org/departments/export`, {
      headers: { authorization: `Bearer ${token}`, accept: "text/csv, application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) return orgFailure(response, await readJson(response), "BCMS has no departments to export.");
    if (!response.headers.get("content-type")?.startsWith("text/csv")) return UNAVAILABLE_ORG;
    // Bytes, so the byte-order mark Excel needs is kept.
    return { ok: true, csv: await response.arrayBuffer() };
  } catch {
    return UNAVAILABLE_ORG;
  }
}

/* ── job roles ─────────────────────────────────────────────────────────── */

export type JobRoleInput = { title: string; departmentId: string; overview: string };
export type JobRolePatch = Partial<JobRoleInput> & { isActive?: boolean };
export type JobRolesResult = { ok: true; roles: BcmsRole[] } | OrgFailure;
/** The role is null when BCMS saved it but did not return it. */
export type JobRoleResult = { ok: true; role: BcmsRole | null } | OrgFailure;

const jobRolePath = (id: string) => `/job-roles/${encodeURIComponent(id)}`;
const NO_JOB_ROLE = "That role no longer exists in BCMS.";

/** `GET /job-roles`: every job role, deactivated ones included, by title. */
export async function listJobRoles(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<JobRolesResult> {
  const result = await call(config, token, "/job-roles?includeInactive=true&sort=title&order=asc", fetchImpl);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS has no job roles here.") : UNAVAILABLE_ORG;
  const raw = result.body?.jobRoles;
  if (!Array.isArray(raw)) return UNAVAILABLE_ORG;
  return { ok: true, roles: raw.map(roleFrom).filter((r): r is BcmsRole => r !== null) };
}

/** `POST /job-roles`. Not retried. */
export async function createJobRole(config: BcmsApiConfig, token: string, input: JobRoleInput, fetchImpl: typeof fetch = fetch): Promise<JobRoleResult> {
  const result = await call(config, token, "/job-roles", fetchImpl, input);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, NO_DEPARTMENT) : UNAVAILABLE_WRITE;
  return { ok: true, role: roleIn(result.body) };
}

/** `PATCH /job-roles/{id}`; `isActive: false` deactivates the role. */
export async function updateJobRole(config: BcmsApiConfig, token: string, id: string, patch: JobRolePatch, fetchImpl: typeof fetch = fetch): Promise<JobRoleResult> {
  const result = await call(config, token, jobRolePath(id), fetchImpl, patch, "PATCH");
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, NO_JOB_ROLE) : UNAVAILABLE_WRITE;
  return { ok: true, role: roleIn(result.body) };
}

/** `DELETE /job-roles/{id}`. */
export async function deleteJobRole(config: BcmsApiConfig, token: string, id: string, fetchImpl: typeof fetch = fetch): Promise<DoneResult> {
  const result = await call(config, token, jobRolePath(id), fetchImpl, undefined, "DELETE");
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, NO_JOB_ROLE) : UNAVAILABLE_WRITE;
  return { ok: true };
}

/* ── new organisations: features, address check, provisioning a draft ──── */

export type BcmsFeature = { code: string; name: string; description: string | null };

export function featureFrom(value: unknown): BcmsFeature | null {
  if (typeof value === "string" && value.trim()) return { code: value.trim(), name: labelFromKey(value.trim()), description: null };
  if (!isObject(value)) return null;
  const code = firstText(value, ["code", "key", "id", "slug"]);
  if (!code) return null;
  return { code, name: firstText(value, ["name", "label", "title"]) ?? labelFromKey(code), description: text(value.description) };
}

/** `GET /organisations/features`: the features an organisation can have. */
export async function listFeatures(config: BcmsApiConfig, token: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; features: BcmsFeature[] } | OrgFailure> {
  const result = await call(config, token, "/organisations/features", fetchImpl);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS lists no features.") : UNAVAILABLE_ORG;
  const raw = [result.body?.features, result.body?.items, result.body?.data].find(Array.isArray) as unknown[] | undefined;
  if (!raw) return UNAVAILABLE_ORG;
  return { ok: true, features: raw.map(featureFrom).filter((f): f is BcmsFeature => f !== null) };
}

/** `GET /organisations/slug-availability?slug=`: whether a workspace address is free. */
export async function slugAvailable(config: BcmsApiConfig, token: string, slug: string, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; available: boolean } | OrgFailure> {
  const result = await call(config, token, `/organisations/slug-availability?slug=${encodeURIComponent(slug)}`, fetchImpl);
  if (!result.ok) return result.response ? orgFailure(result.response, result.body, "BCMS cannot check addresses.") : UNAVAILABLE_ORG;
  const data = isObject(result.body?.data) ? result.body.data : result.body;
  const available = data?.available ?? data?.isAvailable;
  return typeof available === "boolean" ? { ok: true, available } : UNAVAILABLE_ORG;
}

/** `POST /organisations/{id}/provision`: turns a draft into a live organisation with its first HR Admin. Not retried. */
export async function provisionDraft(
  config: BcmsApiConfig,
  token: string,
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; organisation: CreatedOrganisation } | OrgFailure> {
  const result = await call(config, token, `/organisations/${encodeURIComponent(id)}/provision`, fetchImpl, undefined, "POST");
  if (!result.ok) {
    return result.response
      ? orgFailure(result.response, result.body, "That draft no longer exists in BCMS.")
      : { ...UNAVAILABLE_WRITE, message: "BCMS is unavailable right now. Check the Tenant Directory before trying again: the organisation may have been created." };
  }
  const blank: CreateOrganisationInput = { name: "", slug: "", subscriptionTier: "", features: [], admin: { name: "", email: "" } };
  return { ok: true, organisation: { ...createdOrganisationFrom(result.body ?? {}, blank), id } };
}
