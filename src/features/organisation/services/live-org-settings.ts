import type { FlowOption, SettingsErrors, SettingsValues } from "../components/organisation-settings-view";
import { DEFAULT_ACCENT, DEFAULT_PRIMARY } from "./org-settings";

/** BCMS's organisation settings (`/org/settings`, organisation admins only). */
export type BcmsOrgSettings = {
  legalName: string;
  reference: string | null;
  slug: string | null;
  adminEmail: string | null;
  /** BCMS's own path, e.g. /api/v1/tenants/acme/logo?v=123. */
  logoUrl: string | null;
  primaryColour: string | null;
  accentColour: string | null;
  profileVerification: string;
  skillAddition: string;
  industry?: string | null;
  /** ISO 3166 alpha-2, like "NG". */
  country?: string | null;
  countryName?: string | null;
};

/** The organisation's sign-in settings (`/org/sso`, organisation admins only). */
export type BcmsSso = {
  microsoft: { enabled: boolean; tenantId: string | null; available: boolean; redirectUri: string | null };
  mfaRequired: boolean;
};

/** BCMS's rules for skills profiles. */
export const LIVE_VERIFICATION: Record<string, FlowOption> = {
  approval_required: { label: "Approval Required", hint: "A submitted skills profile is published once it is approved.", strong: true },
  auto_publish: { label: "Auto-Publish", hint: "Submitting a skills profile publishes it, with no separate review.", strong: false },
};
export const LIVE_ADDITION: Record<string, FlowOption> = {
  library_or_custom: { label: "Library or Custom", hint: "Skills profiles can use skills from the library or add their own.", strong: false },
  library_only: { label: "Library Only", hint: "Skills profiles can only use active skills from the skills library.", strong: true },
};

export const LIVE_LOGO_TYPES = ["image/png", "image/jpeg", "image/svg+xml", "image/webp"];
export const LIVE_LOGO_BYTES = 2 * 1024 * 1024;

/** The logo through this app's pass-through, which sends it without the session. */
export const logoSrc = (url: string | null) => (url ? url.replace(/^\/api\/v1\//, "/api/bcms/v1/") : null);

export function valuesOf(s: BcmsOrgSettings): SettingsValues {
  return {
    legalName: s.legalName,
    adminEmail: s.adminEmail ?? "",
    logo: logoSrc(s.logoUrl),
    primaryColor: (s.primaryColour ?? DEFAULT_PRIMARY).toUpperCase(),
    accentColor: (s.accentColour ?? DEFAULT_ACCENT).toUpperCase(),
    profileVerification: s.profileVerification,
    skillAddition: s.skillAddition,
    industry: s.industry ?? "",
    country: s.country ?? "",
  };
}

/** What `PUT /org/settings` takes: only the settings that changed. The logo has its own endpoint. */
export function changesOf(saved: SettingsValues, form: SettingsValues): Record<string, string | null> {
  const changes: Record<string, string | null> = {};
  if (form.legalName.trim() !== saved.legalName) changes.legalName = form.legalName.trim();
  if (form.adminEmail.trim() !== saved.adminEmail) changes.adminEmail = form.adminEmail.trim() || null;
  if (form.primaryColor.toUpperCase() !== saved.primaryColor) changes.primaryColour = form.primaryColor;
  if (form.accentColor.toUpperCase() !== saved.accentColor) changes.accentColour = form.accentColor;
  if (form.profileVerification !== saved.profileVerification) changes.profileVerification = form.profileVerification;
  if (form.skillAddition !== saved.skillAddition) changes.skillAddition = form.skillAddition;
  if ((form.industry ?? "").trim() !== (saved.industry ?? "")) changes.industry = form.industry?.trim() || null;
  if ((form.country ?? "") !== (saved.country ?? "")) changes.country = form.country || null;
  return changes;
}

const FIELD: Record<string, keyof SettingsValues> = {
  legalName: "legalName",
  adminEmail: "adminEmail",
  primaryColour: "primaryColor",
  accentColour: "accentColor",
  profileVerification: "profileVerification",
  skillAddition: "skillAddition",
  industry: "industry",
  country: "country",
};

/** BCMS's problems by its field names, as the form's. */
export function fieldsOf(fields: Record<string, string>): SettingsErrors {
  return Object.fromEntries(Object.entries(fields).flatMap(([key, message]) => (FIELD[key] ? [[FIELD[key], message]] : [])));
}

/** Checks a logo before it is shown and sent: BCMS takes PNG, JPEG, SVG or WebP up to 2 MB. */
export function logoProblem(file: File): string | null {
  if (!LIVE_LOGO_TYPES.includes(file.type)) return "Use a PNG, JPEG, SVG or WebP image.";
  if (file.size > LIVE_LOGO_BYTES) return "The logo must be 2 MB or smaller.";
  return null;
}
