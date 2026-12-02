import { z } from "zod";

import { getOrganisation, isSameOrigin, updateOrganisation } from "@/lib/bcms-api";
import { apiError, apiOk, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

const ORG_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Only the fields being changed, e.g. `{"subscriptionTier":"ENTERPRISE_PLUS","admin":{"email":"gary@globex.com"}}`. */
const patch = z
  .object({
    name: z.string().trim().min(2).max(200).optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, "Use lowercase letters, numbers, and hyphens")
      .optional(),
    subscriptionTier: z.string().trim().min(1).max(100).optional(),
    features: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).min(1).max(50).optional(),
    admin: z
      .object({
        name: z.string().trim().min(2).max(200).optional(),
        email: z.string().trim().toLowerCase().email().max(320).optional(),
      })
      .strict()
      .refine((admin) => Object.keys(admin).length > 0, "Change the admin's name or email.")
      .optional(),
    // false suspends the organisation, true reactivates it.
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, "Nothing to change.");

type Context = { params: Promise<{ id: string }> };

/** Edits an organisation in BCMS (`PATCH /api/v1/organisations/{id}`). Platform Super Admin only, from this app's own pages. */
export async function PATCH(request: Request, context: Context) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const { id } = await context.params;
  if (!ORG_ID.test(id)) return apiError(400, "BAD_ID", "That is not an organisation ID.");
  const parsed = patch.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join(".") || "body", issue.message]));
    return Response.json({ error: { code: "BAD_REQUEST", message: "Check the changes.", fields } }, { status: 400, headers: { "cache-control": "no-store" } });
  }
  const body = parsed.data.features ? { ...parsed.data, features: [...new Set(parsed.data.features)] } : parsed.data;
  const result = await updateOrganisation(admin.config, admin.token, id, body);
  if (result.ok) return Response.json({ organisation: result.organisation }, { headers: { "cache-control": "no-store" } });
  return Response.json(
    { error: { code: result.code, message: result.message, ...(result.fields ? { fields: result.fields } : {}) } },
    { status: result.status, headers: { "cache-control": "no-store" } },
  );
}

/** One organisation or draft from BCMS (`GET /api/v1/organisations/{id}`). Platform Super Admin only. */
export async function GET(_request: Request, context: Context) {
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const { id } = await context.params;
  if (!ORG_ID.test(id)) return apiError(400, "BAD_ID", "That is not an organisation ID.");
  const result = await getOrganisation(admin.config, admin.token, id);
  return result.ok ? apiOk({ organisation: result.organisation }) : apiError(result.status, result.code, result.message);
}
