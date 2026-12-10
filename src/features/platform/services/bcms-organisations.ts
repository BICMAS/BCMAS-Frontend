import type {
  BcmsFeature,
  BcmsOrganisation,
  CreatedOrganisation,
  CreateOrganisationInput,
  OrganisationDraft,
  OrganisationDraftInput,
  OrganisationPatch,
  PlatformOverview,
} from "@/lib/bcms-api";

/** Form fields of New Tenant Provisioning, for the field problems BCMS reports. */
export type ProvisionField = "legalName" | "slug" | "plan" | "entitlements" | "adminName" | "adminEmail";

const FIELD_FOR: Record<string, ProvisionField> = {
  name: "legalName",
  slug: "slug",
  subscriptionTier: "plan",
  features: "entitlements",
  "admin.name": "adminName",
  "admin.email": "adminEmail",
};

export type CreateOrganisationReply =
  | { ok: true; organisation: CreatedOrganisation }
  | { ok: false; message: string; fields: Partial<Record<ProvisionField, string>> };

/** Creates the organisation in BCMS through this app's /api/bcms/organisations route. */
export async function createBcmsOrganisation(input: CreateOrganisationInput): Promise<CreateOrganisationReply> {
  let response: Response;
  try {
    response = await fetch("/api/bcms/organisations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    return {
      ok: false,
      message: "Could not reach BCMS. The organisation may not have been created; check the Tenant Directory before trying again.",
      fields: {},
    };
  }
  const body = (await response.json().catch(() => null)) as
    | { organisation?: CreatedOrganisation; error?: { message?: string; fields?: Record<string, string> } }
    | null;
  if (response.ok && body?.organisation) return { ok: true, organisation: body.organisation };
  return { ok: false, message: body?.error?.message ?? "Creating the organisation failed. Try again.", fields: provisionFields(body?.error?.fields) };
}

/** BCMS field paths ("admin.email", "features.2") as form fields. */
function provisionFields(raw: Record<string, string> | undefined): Partial<Record<ProvisionField, string>> {
  const fields: Partial<Record<ProvisionField, string>> = {};
  for (const [path, message] of Object.entries(raw ?? {})) {
    const field = FIELD_FOR[path] ?? FIELD_FOR[path.split(".")[0]!];
    if (field && !fields[field]) fields[field] = message;
  }
  return fields;
}

export type SaveDraftReply =
  | { ok: true; draft: OrganisationDraft }
  | { ok: false; message: string; fields: Partial<Record<ProvisionField, string>> };

/** Saves the filled-in part of a new organisation as a draft in BCMS (POST through /api/bcms/organisations/drafts). */
export async function saveBcmsOrganisationDraft(input: OrganisationDraftInput): Promise<SaveDraftReply> {
  let response: Response;
  try {
    response = await fetch("/api/bcms/organisations/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    return { ok: false, message: "Could not reach BCMS. The draft may not have been saved.", fields: {} };
  }
  const body = (await response.json().catch(() => null)) as
    | { draft?: OrganisationDraft; error?: { message?: string; fields?: Record<string, string> } }
    | null;
  if (response.ok && body?.draft) return { ok: true, draft: body.draft };
  return { ok: false, message: body?.error?.message ?? "Saving the draft failed. Try again.", fields: provisionFields(body?.error?.fields) };
}

/** Provisions a saved draft as it stands in BCMS (POST through /api/bcms/organisations/{id}/provision). */
export async function provisionBcmsDraft(id: string): Promise<CreateOrganisationReply> {
  let response: Response;
  try {
    response = await fetch(`/api/bcms/organisations/${encodeURIComponent(id)}/provision`, { method: "POST" });
  } catch {
    return {
      ok: false,
      message: "Could not reach BCMS. The organisation may already be created; check the Tenant Directory before trying again.",
      fields: {},
    };
  }
  const body = (await response.json().catch(() => null)) as
    | { organisation?: CreatedOrganisation; error?: { message?: string; fields?: Record<string, string> } }
    | null;
  if (response.ok && body?.organisation) return { ok: true, organisation: body.organisation };
  return { ok: false, message: body?.error?.message ?? "Provisioning the draft failed. Try again.", fields: provisionFields(body?.error?.fields) };
}

/** Whether a workspace address is free, or null when BCMS cannot say (it is checked again on saving). */
export async function checkSlugAvailable(slug: string): Promise<boolean | null> {
  try {
    const response = await fetch(`/api/bcms/organisations/slug-availability?slug=${encodeURIComponent(slug)}`, { cache: "no-store" });
    const body = (await response.json()) as { available?: unknown };
    return response.ok && typeof body.available === "boolean" ? body.available : null;
  } catch {
    return null;
  }
}

/** The features BCMS offers, or none when it cannot say: the form then offers the ones this app knows. */
export async function fetchBcmsFeatures(): Promise<BcmsFeature[]> {
  try {
    const response = await fetch("/api/bcms/organisations/features", { cache: "no-store" });
    const body = (await response.json()) as { features?: BcmsFeature[] };
    return response.ok && Array.isArray(body.features) ? body.features : [];
  } catch {
    return [];
  }
}

/** Form values of New Tenant Provisioning that a draft can carry. */
export type DraftFormValues = { legalName: string; slug: string; tierCode: string | null; adminName: string; adminEmail: string };

/** The draft body: only the fields filled in so far. Features are chosen when the organisation is created. */
export function draftBody(values: DraftFormValues): OrganisationDraftInput {
  const body: OrganisationDraftInput = {};
  const name = values.legalName.trim();
  const slug = values.slug.trim().toLowerCase();
  if (name) body.name = name;
  if (slug) body.slug = slug;
  if (values.tierCode) body.subscriptionTier = values.tierCode;
  const adminName = values.adminName.trim();
  const adminEmail = values.adminEmail.trim();
  if (adminName || adminEmail) body.admin = { ...(adminName ? { name: adminName } : {}), ...(adminEmail ? { email: adminEmail } : {}) };
  return body;
}

/** The organisations in BCMS, through this app's /api/bcms/organisations route; `status: "draft"` for drafts, `search` by name. */
export async function listBcmsOrganisations(
  filter: { status?: string; search?: string } = {},
): Promise<{ ok: true; organisations: BcmsOrganisation[] } | { ok: false; message: string }> {
  let response: Response;
  try {
    const params = new URLSearchParams();
    if (filter.status) params.set("status", filter.status);
    if (filter.search?.trim()) params.set("search", filter.search.trim());
    const query = params.toString() ? `?${params.toString()}` : "";
    response = await fetch(`/api/bcms/organisations${query}`, { cache: "no-store" });
  } catch {
    return { ok: false, message: "Could not reach BCMS. Check your connection and try again." };
  }
  const body = (await response.json().catch(() => null)) as { organisations?: BcmsOrganisation[]; error?: { message?: string } } | null;
  if (response.ok && Array.isArray(body?.organisations)) return { ok: true, organisations: body.organisations };
  return { ok: false, message: body?.error?.message ?? "Could not load organisations. Try again." };
}

/** One organisation or draft in full (GET through /api/bcms/organisations/{id}). */
export async function getBcmsOrganisation(id: string): Promise<{ ok: true; organisation: BcmsOrganisation } | { ok: false; message: string }> {
  let response: Response;
  try {
    response = await fetch(`/api/bcms/organisations/${encodeURIComponent(id)}`, { cache: "no-store" });
  } catch {
    return { ok: false, message: "Could not reach BCMS. Check your connection and try again." };
  }
  const body = (await response.json().catch(() => null)) as { organisation?: BcmsOrganisation; error?: { message?: string } } | null;
  if (response.ok && body?.organisation) return { ok: true, organisation: body.organisation };
  return { ok: false, message: body?.error?.message ?? "Could not load the organisation. Try again." };
}

export type ResendInviteReply =
  | { ok: true; admin: { name: string | null; email: string | null }; inviteSent: boolean; inviteUrl: string | null }
  | { ok: false; message: string };

/**
 * Resends the invitation of the organisation's first admin who has not set a password yet, and
 * returns the new set-password link. Earlier links stop working.
 */
export async function resendBcmsAdminInvite(organisationId: string): Promise<ResendInviteReply> {
  const loaded = await getBcmsOrganisation(organisationId);
  if (!loaded.ok) return loaded;
  const admins = loaded.organisation.admins ?? [];
  const invited = admins.find((a) => a.status === "invited");
  if (!invited) {
    return {
      ok: false,
      message: admins.length > 0 ? "Every admin of this organisation has already set a password." : "BCMS lists no admin for this organisation.",
    };
  }
  let response: Response;
  try {
    response = await fetch(
      `/api/bcms/organisations/${encodeURIComponent(organisationId)}/admins/${encodeURIComponent(invited.id)}/resend-invite`,
      { method: "POST", cache: "no-store" },
    );
  } catch {
    return { ok: false, message: "Could not reach BCMS. Check your connection and try again." };
  }
  const body = (await response.json().catch(() => null)) as
    | { inviteSent?: boolean; inviteUrl?: string | null; error?: { message?: string } }
    | null;
  if (response.ok && typeof body?.inviteSent === "boolean") {
    return { ok: true, admin: { name: invited.name, email: invited.email }, inviteSent: body.inviteSent, inviteUrl: body.inviteUrl ?? null };
  }
  return { ok: false, message: body?.error?.message ?? "Could not resend the invitation. Try again." };
}

/** Edit-dialog fields, for the field problems BCMS reports. */
export type EditField = "name" | "subscriptionTier" | "features" | "adminName" | "adminEmail";
const EDIT_FIELD_FOR: Record<string, EditField> = {
  name: "name",
  subscriptionTier: "subscriptionTier",
  features: "features",
  "admin.name": "adminName",
  "admin.email": "adminEmail",
};

export type UpdateOrganisationReply =
  | { ok: true; organisation: BcmsOrganisation }
  | { ok: false; message: string; fields: Partial<Record<EditField, string>> };

type PatchReply =
  | { ok: true; organisation: BcmsOrganisation }
  | { ok: false; message: string | null; fields: Record<string, string>; unreachable: boolean };

async function patchOrganisation(id: string, patch: OrganisationPatch): Promise<PatchReply> {
  let response: Response;
  try {
    response = await fetch(`/api/bcms/organisations/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
    });
  } catch {
    return { ok: false, message: null, fields: {}, unreachable: true };
  }
  const body = (await response.json().catch(() => null)) as
    | { organisation?: BcmsOrganisation; error?: { message?: string; fields?: Record<string, string> } }
    | null;
  if (response.ok && body?.organisation) return { ok: true, organisation: body.organisation };
  return { ok: false, message: body?.error?.message ?? null, fields: body?.error?.fields ?? {}, unreachable: false };
}

/** Saves only the changed fields of an organisation in BCMS (PATCH through /api/bcms/organisations/{id}). */
export async function updateBcmsOrganisation(id: string, patch: OrganisationPatch): Promise<UpdateOrganisationReply> {
  const result = await patchOrganisation(id, patch);
  if (result.ok) return result;
  if (result.unreachable) return { ok: false, message: "Could not reach BCMS. Reload the list to see whether the change was saved.", fields: {} };
  const fields: Partial<Record<EditField, string>> = {};
  for (const [path, message] of Object.entries(result.fields)) {
    const field = EDIT_FIELD_FOR[path] ?? EDIT_FIELD_FOR[path.split(".")[0]!];
    if (field && !fields[field]) fields[field] = message;
  }
  return { ok: false, message: result.message ?? "Saving the changes failed. Try again.", fields };
}

/** Saves the provisioning form over an existing BCMS draft (PATCH), instead of creating another draft. */
export async function updateBcmsOrganisationDraft(id: string, input: OrganisationDraftInput): Promise<SaveDraftReply> {
  const result = await patchOrganisation(id, input);
  if (result.ok) {
    const o = result.organisation;
    return { ok: true, draft: { id: o.id, name: o.name, slug: o.slug, status: o.status } };
  }
  if (result.unreachable) return { ok: false, message: "Could not reach BCMS. The draft may not have been saved.", fields: {} };
  return { ok: false, message: result.message ?? "Saving the draft failed. Try again.", fields: provisionFields(result.fields) };
}

/** Edit-dialog values. */
export type OrganisationEdit = { name: string; subscriptionTier: string; features: string[]; adminName: string; adminEmail: string };

/** The PATCH body: only what differs from the organisation as loaded. Null when nothing changed. */
export function organisationPatch(original: BcmsOrganisation, edit: OrganisationEdit): OrganisationPatch | null {
  const patch: OrganisationPatch = {};
  const name = edit.name.trim();
  if (name && name !== original.name) patch.name = name;
  if (edit.subscriptionTier && edit.subscriptionTier !== (original.subscriptionTier ?? "")) patch.subscriptionTier = edit.subscriptionTier;
  // Compared as sets; sent in the order chosen (the app's feature order), e.g. ["ld_library","assessments","reports","multi_bu"].
  const before = [...new Set(original.features)].sort().join(",");
  const after = [...new Set(edit.features)];
  if (after.length > 0 && [...after].sort().join(",") !== before) patch.features = after;
  const admin: NonNullable<OrganisationPatch["admin"]> = {};
  const adminName = edit.adminName.trim();
  const adminEmail = edit.adminEmail.trim().toLowerCase();
  if (adminName && adminName !== (original.admin.name ?? "")) admin.name = adminName;
  if (adminEmail && adminEmail !== (original.admin.email ?? "").toLowerCase()) admin.email = adminEmail;
  if (Object.keys(admin).length > 0) patch.admin = admin;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** Suspends (`false`) or reactivates (`true`) an organisation: PATCH `{"isActive": …}`. */
export async function setBcmsOrganisationActive(
  id: string,
  isActive: boolean,
): Promise<{ ok: true; organisation: BcmsOrganisation } | { ok: false; message: string }> {
  const result = await patchOrganisation(id, { isActive });
  if (result.ok) return result;
  if (result.unreachable) return { ok: false, message: "Could not reach BCMS. Reload the list to see whether the change was saved." };
  return { ok: false, message: result.message ?? (isActive ? "Reactivating failed. Try again." : "Suspending failed. Try again.") };
}

/**
 * The PATCH for a draft: only the fields that differ from what BCMS has (`baseline`), admin fields
 * one by one, e.g. `{"subscriptionTier":"ENTERPRISE_PLUS","admin":{"email":"gary@globex.com"}}`. Null when nothing changed.
 */
export function draftChanges(baseline: OrganisationDraftInput, next: OrganisationDraftInput): OrganisationDraftInput | null {
  const changes: OrganisationDraftInput = {};
  if (next.name !== undefined && next.name !== baseline.name) changes.name = next.name;
  if (next.slug !== undefined && next.slug !== baseline.slug) changes.slug = next.slug;
  if (next.subscriptionTier !== undefined && next.subscriptionTier !== baseline.subscriptionTier) changes.subscriptionTier = next.subscriptionTier;
  const admin: NonNullable<OrganisationDraftInput["admin"]> = {};
  if (next.admin?.name !== undefined && next.admin.name !== baseline.admin?.name) admin.name = next.admin.name;
  if (next.admin?.email !== undefined && next.admin.email.toLowerCase() !== baseline.admin?.email?.toLowerCase()) admin.email = next.admin.email;
  if (Object.keys(admin).length > 0) changes.admin = admin;
  return Object.keys(changes).length > 0 ? changes : null;
}

/** A BCMS organisation as a draft body, to compare the form against. */
export function draftBaseline(organisation: BcmsOrganisation): OrganisationDraftInput {
  return {
    name: organisation.name,
    ...(organisation.slug ? { slug: organisation.slug } : {}),
    ...(organisation.subscriptionTier ? { subscriptionTier: organisation.subscriptionTier } : {}),
    admin: {
      ...(organisation.admin.name ? { name: organisation.admin.name } : {}),
      ...(organisation.admin.email ? { email: organisation.admin.email } : {}),
    },
  };
}

/** The Super Admin dashboard from BCMS (GET through /api/bcms/platform/overview). */
export async function fetchPlatformOverview(query = { months: 5, limit: 5 }): Promise<{ ok: true; overview: PlatformOverview } | { ok: false; message: string }> {
  let response: Response;
  try {
    response = await fetch(`/api/bcms/platform/overview?months=${query.months}&limit=${query.limit}`, { cache: "no-store" });
  } catch {
    return { ok: false, message: "Could not reach BCMS. Check your connection and try again." };
  }
  const body = (await response.json().catch(() => null)) as { overview?: PlatformOverview; error?: { message?: string } } | null;
  if (response.ok && body?.overview) return { ok: true, overview: body.overview };
  return { ok: false, message: body?.error?.message ?? "Could not load the platform overview. Try again." };
}
