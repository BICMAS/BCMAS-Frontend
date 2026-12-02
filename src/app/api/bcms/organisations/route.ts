import { z } from "zod";

import { createOrganisation, isSameOrigin, listOrganisations } from "@/lib/bcms-api";
import { apiError, apiOk, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

const body = z.object({
  name: z.string().trim().min(2).max(200),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/),
  subscriptionTier: z.string().trim().min(1).max(100),
  features: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).min(1).max(50),
  admin: z.object({ name: z.string().trim().min(2).max(200), email: z.string().trim().toLowerCase().email().max(320) }),
});

/** Creates an organisation in BCMS (`POST /api/v1/organisations`). Platform Super Admin only, from this app's own pages. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join("."), issue.message]));
    return Response.json(
      { error: { code: "BAD_REQUEST", message: "Check the organisation details.", fields } },
      { status: 400, headers: { "cache-control": "no-store" } },
    );
  }
  const result = await createOrganisation(admin.config, admin.token, { ...parsed.data, features: [...new Set(parsed.data.features)] });
  if (result.ok) return Response.json({ organisation: result.organisation }, { status: 201, headers: { "cache-control": "no-store" } });
  return Response.json(
    { error: { code: result.code, message: result.message, ...(result.fields ? { fields: result.fields } : {}) } },
    { status: result.status, headers: { "cache-control": "no-store" } },
  );
}

/** The organisations in BCMS (`GET /api/v1/organisations`, optionally `?status=draft` and `?search=`). Platform Super Admin only. */
export async function GET(request: Request) {
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  // ?status=draft lists drafts; other filters are not passed on.
  const status = new URL(request.url).searchParams.get("status");
  if (status !== null && !/^[a-z_]{1,32}$/.test(status)) return apiError(400, "BAD_STATUS", "That is not an organisation status.");
  // ?search= is passed on as typed (trimmed, at most 100 characters).
  const search = (new URL(request.url).searchParams.get("search") ?? "").trim().slice(0, 100);
  const result = await listOrganisations(admin.config, admin.token, { ...(status ? { status } : {}), ...(search ? { search } : {}) });
  return result.ok ? apiOk({ organisations: result.organisations }) : apiError(result.status, result.code, result.message);
}
