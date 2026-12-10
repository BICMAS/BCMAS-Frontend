import { z } from "zod";

import { createAccessRole, isSameOrigin, listAccessRoles } from "@/lib/bcms-api";
import { apiError, apiOk, requireSignedIn } from "@/lib/bcms-api/platform-admin";

/** The body of `POST /api/v1/roles`, e.g. `{"name":"HR Manager","description":"…","permissions":["users.view"]}`. */
const createBody = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(60, "Use 60 characters or fewer"),
    description: z.string().trim().max(300, "Use 300 characters or fewer").nullable().optional(),
    permissions: z.array(z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/)).max(100),
  })
  .strict();

/** The organisation's access roles from BCMS (`GET /api/v1/roles`). BCMS requires `roles.view`. */
export async function GET() {
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const result = await listAccessRoles(session.config, session.token);
  return result.ok ? apiOk({ roles: result.roles }) : apiError(result.status, result.code, result.message);
}

/** Creates an access role in BCMS (`POST /api/v1/roles`). BCMS requires `roles.manage`. From this app's own pages only. */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return apiError(403, "FORBIDDEN", "Not allowed.");
  const session = await requireSignedIn();
  if (!session.ok) return session.response;
  const parsed = createBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((issue) => [issue.path.join(".") || "body", issue.message]));
    return Response.json({ error: { code: "BAD_REQUEST", message: "Check the role's details.", fields } }, { status: 400, headers: { "cache-control": "no-store" } });
  }
  const input = { ...parsed.data, permissions: [...new Set(parsed.data.permissions)] };
  const result = await createAccessRole(session.config, session.token, input);
  if (result.ok) return Response.json({ role: result.role }, { status: 201, headers: { "cache-control": "no-store" } });
  return Response.json(
    { error: { code: result.code, message: result.message, ...(result.fields ? { fields: result.fields } : {}) } },
    { status: result.status, headers: { "cache-control": "no-store" } },
  );
}
