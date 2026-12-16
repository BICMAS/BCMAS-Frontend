import { passToBcms } from "@/lib/bcms-api/passthrough";

/** Same-origin pass-through to the BCMS endpoints listed in src/lib/bcms-api/passthrough. Never cached. */
type Context = { params: Promise<{ path: string[] }> };

async function handle(request: Request, context: Context): Promise<Response> {
  const { path } = await context.params;
  return passToBcms(request, path);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
