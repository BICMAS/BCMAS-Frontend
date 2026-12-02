import { z } from "zod";

import { createOrganisationDraft, isSameOrigin } from "@/lib/bcms-api";
import { apiError, requirePlatformAdmin } from "@/lib/bcms-api/platform-admin";

/** Any part of a new organisation, e.g. `{"name":"Globex Ltd","slug":"globex","subscriptionTier":"PILOT_TRIAL","admin":{"name":"Gary Globex"}}`. */
const draft = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, "Use lowercase letters, numbers, and hyphens")
      .optional(),
    subscriptionTier: z.string().trim().min(1).max(100).optional(),
    features: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).max(50).optional(),
    admin: z
      .object({
        name: z.string().trim().min(1).max(200).optional(),
        email: z.string().trim().toLowerCase().email("Enter a valid admin email").max(320).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((body) => Boolean(body.name || body.slug), "Enter at least the name or the URL slug.");

/** Saves a new organisation as a draft in BCMS (`POST /api/v1/organisations/drafts`). Platform Super Admin only, from this app's own pages. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const admin = await requirePlatformAdmin();
  if (!admin.ok) return admin.response;
  const parsed = draft.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join(".") || "body", issue.message]));
    const message = parsed.error.issues.find((issue) => issue.path.length === 0)?.message ?? "Check the draft details.";
    return Response.json({ error: { code: "BAD_REQUEST", message, fields } }, { status: 400, headers: { "cache-control": "no-store" } });
  }
  const result = await createOrganisationDraft(admin.config, admin.token, parsed.data);
  if (result.ok) return Response.json({ draft: result.draft }, { status: 201, headers: { "cache-control": "no-store" } });
  return Response.json(
    { error: { code: result.code, message: result.message, ...(result.fields ? { fields: result.fields } : {}) } },
    { status: result.status, headers: { "cache-control": "no-store" } },
  );
}
