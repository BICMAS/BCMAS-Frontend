import { z } from "zod";

import { allUsers, getMockOrganisation } from "@/config/mock-users";
import { mockLatency } from "@/lib/mock/delay";
import type { MockUser } from "@/types/user";

/**
 * Organisation Settings: the HR Admin's tenant profile, branding and approval workflows.
 *
 * SAMPLE DATA: kept in the browser per organisation until BCMS has an endpoint for these settings.
 * The backend must check that the caller is this organisation's HR Admin and validate the logo.
 */

export const DEFAULT_PRIMARY = "#102B4E";
export const DEFAULT_ACCENT = "#72C900";
/** Logos are kept as data URLs, so they stay small. */
export const MAX_LOGO_BYTES = 512 * 1024;
export const LOGO_TYPES = ["image/png", "image/svg+xml"] as const;

export const PROFILE_VERIFICATION = {
  manager_only: { label: "Manager Only", hint: "The line manager verifies an employee's skills profile." },
  manager_and_hr: { label: "Manager + HR", hint: "The line manager verifies, then an HR Admin confirms." },
} as const;
export type ProfileVerificationFlow = keyof typeof PROFILE_VERIFICATION;

export const SKILL_ADDITION = {
  auto_approve: { label: "Auto-Approve", hint: "New skills join the framework as soon as they are added." },
  hr_admin: { label: "HR Admin Approval", hint: "An HR Admin approves each new skill before it is used." },
} as const;
export type SkillAdditionFlow = keyof typeof SKILL_ADDITION;

export type OrganisationSettings = {
  organisationId: string;
  legalName: string;
  adminEmail: string;
  /** A PNG or SVG data URL. */
  logo: string | null;
  primaryColor: string;
  accentColor: string;
  profileVerification: ProfileVerificationFlow;
  skillAddition: SkillAdditionFlow;
  updatedAt: string | null;
  updatedBy: string | null;
};

export type SettingsInput = Omit<OrganisationSettings, "organisationId" | "updatedAt" | "updatedBy">;

const HEX = /^#[0-9A-Fa-f]{6}$/;
const LOGO = /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

export const settingsSchema = z.object({
  legalName: z.string().trim().min(2, "Enter the legal entity name.").max(200, "Use 200 characters or fewer."),
  adminEmail: z.string().trim().toLowerCase().email("Enter a valid email address.").max(320),
  logo: z
    .string()
    .regex(LOGO, "Upload a PNG or SVG logo.")
    .refine((url) => Math.floor(((url.length - url.indexOf(",") - 1) * 3) / 4) <= MAX_LOGO_BYTES, "The logo must be 512 KB or smaller.")
    .nullable(),
  primaryColor: z.string().regex(HEX, "Use a hex colour such as #102B4E."),
  accentColor: z.string().regex(HEX, "Use a hex colour such as #72C900."),
  profileVerification: z.enum(Object.keys(PROFILE_VERIFICATION) as [ProfileVerificationFlow, ...ProfileVerificationFlow[]]),
  skillAddition: z.enum(Object.keys(SKILL_ADDITION) as [SkillAdditionFlow, ...SkillAdditionFlow[]]),
});

export class SettingsError extends Error {
  constructor(
    message: string,
    readonly fields: Partial<Record<keyof SettingsInput, string>> = {},
  ) {
    super(message);
  }
}

type Actor = Pick<MockUser, "id" | "name" | "portal" | "organisationId">;

const STORAGE_KEY = "bcms-org-settings-v1";
let state: Record<string, OrganisationSettings> | null = null;
let revision = 0;
const listeners = new Set<() => void>();

function db(): Record<string, OrganisationSettings> {
  if (state) return state;
  if (typeof window === "undefined") return {};
  state = {};
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (raw) state = JSON.parse(raw) as Record<string, OrganisationSettings>;
  } catch {
    /* Unreadable storage: start from the defaults. */
  }
  return state;
}

function emit() {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* Storage full or blocked: the change still applies to this page. */
  }
  revision += 1;
  listeners.forEach((listener) => listener());
}

export function subscribeOrgSettings(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function orgSettingsRevision() {
  db();
  return revision;
}

/** Test helper: back to the defaults. */
export function resetOrgSettings() {
  state = {};
  revision += 1;
  listeners.forEach((listener) => listener());
}

function defaults(organisationId: string): OrganisationSettings {
  const admin = allUsers().find((u) => u.organisationId === organisationId && u.portal === "organisation_admin");
  return {
    organisationId,
    legalName: getMockOrganisation(organisationId).name,
    adminEmail: admin?.email ?? "",
    logo: null,
    primaryColor: DEFAULT_PRIMARY,
    accentColor: DEFAULT_ACCENT,
    profileVerification: "manager_only",
    skillAddition: "auto_approve",
    updatedAt: null,
    updatedBy: null,
  };
}

export function getOrganisationSettings(organisationId: string): OrganisationSettings {
  return { ...defaults(organisationId), ...db()[organisationId] };
}

/** Saves the whole settings form. Only this organisation's HR Admin may. */
export async function saveOrganisationSettings(actor: Actor, input: SettingsInput): Promise<OrganisationSettings> {
  if (actor.portal !== "organisation_admin") throw new SettingsError("Only the HR Admin can change Organisation Settings.");
  const parsed = settingsSchema.safeParse(input);
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((issue) => [String(issue.path[0]), issue.message]));
    throw new SettingsError("Check the highlighted settings.", fields);
  }
  await mockLatency(300);
  const saved: OrganisationSettings = {
    ...parsed.data,
    primaryColor: parsed.data.primaryColor.toUpperCase(),
    accentColor: parsed.data.accentColor.toUpperCase(),
    organisationId: actor.organisationId,
    updatedAt: new Date().toISOString(),
    updatedBy: actor.name,
  };
  db()[actor.organisationId] = saved;
  emit();
  return { ...saved };
}

/** Reads an uploaded logo as a data URL, after checking its type and size. */
export function readLogo(file: File): Promise<string> {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) return Promise.reject(new SettingsError("Upload a PNG or SVG logo."));
  if (file.size > MAX_LOGO_BYTES) return Promise.reject(new SettingsError("The logo must be 512 KB or smaller."));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new SettingsError("That file could not be read."));
    reader.readAsDataURL(file);
  });
}

/* ── subscription summary ──────────────────────────────────────────────── */

/** Seats and storage each sample plan includes. A BCMS tier this app does not know shows no limit. */
export const PLAN_LIMITS: Record<string, { users: number; storageGb: number; summary: string }> = {
  "Enterprise Plus": { users: 5000, storageGb: 100, summary: "Unlimited roles, up to 5,000 users" },
  Standard: { users: 500, storageGb: 25, summary: "Core capability features, up to 500 users" },
  "Pilot / Trial": { users: 50, storageGb: 5, summary: "Trial workspace, up to 50 users" },
};

/** "Annual", "Monthly" or "Trial", from the tenant's renewal text. */
export function billingCycle(renewal: string) {
  if (/^trial/i.test(renewal)) return "Trial";
  if (/month/i.test(renewal)) return "Monthly";
  return "Annual";
}
