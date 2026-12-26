/**
 * CV bank (sample data): CVs the recruitment team may look at again when new roles open.
 *
 * Rules for the backend:
 *  - A CV enters the bank only with the person's own consent to that use, which is separate from
 *    their consent for one application: an opt-in box on the application form, or HR recording
 *    how the person agreed (who recorded it, when, and how). The consent wording is stored.
 *  - Each entry is kept for CV_BANK_MONTHS from when consent was given, then deleted (a scheduled
 *    job). Adding the same email again renews the entry instead of making a second one.
 *  - The person gets an email with a personal link that deletes their CV straight away, with no
 *    login. HR can also delete an entry. Deleted means deleted, including the stored file.
 *  - Banked CVs are private to the organisation's recruitment users (HRBPs).
 *  - A fit check uses the AI talent agent (talent.analyze_cv) against a vacancy's role profile.
 *    It is a screening signal only and never contacts or rejects anyone by itself.
 *  - The bank never turns a person into an applicant: "Invite to apply" emails the vacancy's
 *    public link, and they apply normally, agreeing to that vacancy's privacy statement.
 *  - Opting in while applying should be one request with the application in the backend; here
 *    the application page calls addApplicationToBank straight after submitApplication.
 */
import type { CvAnalysis } from "@ai/contracts";
import { getMockOrganisation } from "@/config/mock-users";

import { cvRequirements } from "./candidates";
import { forgetCvFile } from "./cv-text";
import {
  CV_BANK_CONSENT,
  CV_BANK_MONTHS,
  CV_MAX_BYTES,
  CV_TYPES,
  RecruitmentError,
  getPublicVacancy,
  isRecruitmentLive,
  publicApplyPath,
  recruitmentStore,
} from "./vacancies";

import type { CvBankEntry, CvBankEvent, CvFile, Vacancy } from "../types";

export { CV_BANK_MONTHS };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const data = () => recruitmentStore.data();
const nowIso = () => new Date().toISOString();

/** The opt-in wording a candidate or HR agrees to, for one organisation. */
export function cvBankConsentText(organisationId: string) {
  return CV_BANK_CONSENT.replace("{organisation}", getMockOrganisation(organisationId).name).replace("{months}", String(CV_BANK_MONTHS));
}

export function withdrawCvPath(token: string) {
  return `/withdraw-cv/${token}`;
}

function newToken() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function expiry(from: Date) {
  const d = new Date(from);
  d.setMonth(d.getMonth() + CV_BANK_MONTHS);
  return d.toISOString();
}

const isActive = (e: CvBankEntry, now = nowIso()) => e.expiresAt > now;

/* ── queries ───────────────────────────────────────────────────────────── */

export type CvBankFilters = { query?: string; location?: string };

/** Words in the query must all appear somewhere in the person's details or CV text. */
function matchesQuery(e: CvBankEntry, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [e.fullName, e.email, e.headline, e.location, e.fromVacancy, e.cvText].filter(Boolean).join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}

/** Banked CVs still within their consent period, newest first. */
export function listCvBank(organisationId: string, filters: CvBankFilters = {}): CvBankEntry[] {
  const now = nowIso();
  const location = filters.location?.trim().toLowerCase();
  return data()
    .cvBank.filter(
      (e) =>
        e.organisationId === organisationId &&
        isActive(e, now) &&
        (!location || (e.location ?? "").toLowerCase() === location) &&
        matchesQuery(e, filters.query ?? ""),
    )
    .map((e) => structuredClone(e))
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt));
}

export function getCvBankEntry(organisationId: string, id: string): CvBankEntry | null {
  return listCvBank(organisationId).find((e) => e.id === id) ?? null;
}

export function cvBankLocations(organisationId: string) {
  return [...new Set(listCvBank(organisationId).flatMap((e) => (e.location ? [e.location] : [])))].sort();
}

export function cvBankCounts(organisationId: string) {
  const list = listCvBank(organisationId);
  const soon = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const recent = new Date(Date.now() - 30 * 86_400_000).toISOString();
  return {
    total: list.length,
    addedLast30Days: list.filter((e) => e.addedAt >= recent).length,
    expiringIn30Days: list.filter((e) => e.expiresAt <= soon).length,
  };
}

/** Vacancies a banked CV can be checked against: not closed, with a role profile to compare with. */
export function vacanciesForFitCheck(organisationId: string): Vacancy[] {
  // Live: a BCMS job role's skills are read when a fit check runs, so any vacancy with a role counts.
  const live = isRecruitmentLive();
  return data().vacancies.filter((v) => v.organisationId === organisationId && v.status !== "closed" && (live ? !!v.roleId : cvRequirements(v)));
}

/** Why a person cannot be invited to apply for a vacancy now, or null if they can. */
export function invitationBlocker(entry: CvBankEntry, vacancy: Vacancy): string | null {
  if (!vacancy.publicToken) return "This vacancy is not published yet.";
  const closed = getPublicVacancy(vacancy.publicToken)?.closedReason;
  if (closed) return closed;
  if (data().applications.some((a) => a.vacancyId === vacancy.id && a.email === entry.email)) return `${entry.fullName} has already applied for this vacancy.`;
  if (entry.invitations.some((i) => i.vacancyId === vacancy.id)) return `${entry.fullName} has already been invited to apply.`;
  return null;
}

export function matchFor(entry: CvBankEntry, vacancyId: string) {
  return entry.matches.find((m) => m.vacancyId === vacancyId) ?? null;
}

/** Short fit signal for lists: never a pass/fail. */
export function fitSignal(analysis: CvAnalysis): { label: string; tone: "success" | "info" | "warning" } {
  if (analysis.coverage_pct >= 60) return { label: `Strong evidence (${analysis.coverage_pct}%)`, tone: "success" };
  if (analysis.evidence_found + analysis.unclear > 0) return { label: `Some evidence (${analysis.coverage_pct}%)`, tone: "info" };
  return { label: "Little evidence", tone: "warning" };
}

/* ── adding ────────────────────────────────────────────────────────────── */

type NewEntry = Omit<CvBankEntry, "id" | "addedAt" | "expiresAt" | "withdrawToken" | "matches" | "invitations" | "history">;

/** Adds a CV, or renews the person's existing entry (same email), and emails them the removal link. */
function upsert(input: NewEntry, actor: string, note: string): CvBankEntry {
  const store = data();
  const now = new Date();
  const event: CvBankEvent = { action: "Added", actor, at: now.toISOString(), note };
  let entry = store.cvBank.find((e) => e.organisationId === input.organisationId && e.email === input.email && isActive(e));
  if (entry) {
    Object.assign(entry, input, { expiresAt: expiry(now), matches: [] });
    entry.history.push({ ...event, action: "Renewed" });
  } else {
    store.cvBank = store.cvBank.filter((e) => !(e.organisationId === input.organisationId && e.email === input.email));
    entry = {
      ...input,
      id: recruitmentStore.nextId("cvb"),
      addedAt: now.toISOString(),
      expiresAt: expiry(now),
      withdrawToken: newToken(),
      matches: [],
      invitations: [],
      history: [event],
    };
    store.cvBank.push(entry);
  }
  const org = getMockOrganisation(entry.organisationId);
  const until = new Date(entry.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  store.outbox.push({
    id: recruitmentStore.nextId("mail"),
    organisationId: entry.organisationId,
    vacancyId: null,
    applicationId: entry.applicationId,
    cvBankEntryId: entry.id,
    to: entry.email,
    subject: `Your CV is in the ${org.name} CV bank`,
    body: `Dear ${entry.fullName},\n\nAs you agreed, we will keep your CV until ${until} so our recruitment team can contact you about other suitable roles. We will not share it outside ${org.name}.\n\nTo remove your CV at any time, open this link: ${withdrawCvPath(entry.withdrawToken)}\n\n${org.name} Recruitment`,
    kind: "cv_bank_added",
    at: now.toISOString(),
  });
  recruitmentStore.save();
  return structuredClone(entry);
}

/** A candidate ticked "keep my CV" while applying. Returns the bank entry id. */
export function addApplicationToBank(applicationId: string): string {
  const store = data();
  const app = store.applications.find((a) => a.id === applicationId);
  if (!app) throw new RecruitmentError("Application not found.");
  const vacancy = store.vacancies.find((v) => v.id === app.vacancyId);
  const entry = upsert(
    {
      organisationId: app.organisationId,
      fullName: app.fullName,
      email: app.email,
      phone: app.phone,
      location: vacancy?.location ?? null,
      headline: vacancy?.title ?? null,
      cv: { ...app.cv },
      cvText: app.cvText,
      source: "application",
      applicationId: app.id,
      fromVacancy: vacancy?.title ?? null,
      consentText: cvBankConsentText(app.organisationId),
      consentAt: nowIso(),
      consentRecordedBy: "Candidate",
      consentNote: null,
    },
    "Candidate",
    `Opted in while applying for ${vacancy?.title ?? "a vacancy"}`,
  );
  return entry.id;
}

export type CvBankInput = {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  headline: string;
  cv: CvFile | null;
  cvText: string | null;
  /** HR confirms the person agreed to the CV bank wording. */
  consentConfirmed: boolean;
  /** How and when they agreed, e.g. "Agreed by email on 3 March". */
  consentNote: string;
};

export function emptyCvBankInput(): CvBankInput {
  return { fullName: "", email: "", phone: "", location: "", headline: "", cv: null, cvText: null, consentConfirmed: false, consentNote: "" };
}

export function validateCvBankInput(input: CvBankInput): Partial<Record<keyof CvBankInput, string>> {
  const errors: Partial<Record<keyof CvBankInput, string>> = {};
  if (input.fullName.trim().length < 2) errors.fullName = "Enter the person's full name.";
  if (!EMAIL.test(input.email.trim())) errors.email = "Enter a valid email address.";
  if (input.phone.trim() && !/^[+\d][\d\s()-]{6,19}$/.test(input.phone.trim())) errors.phone = "Enter a valid phone number or leave it blank.";
  if (!input.cv) errors.cv = "Choose the CV file (PDF or DOCX).";
  else if (!CV_TYPES.some((ext) => input.cv!.fileName.toLowerCase().endsWith(ext))) errors.cv = "The CV must be a PDF or DOCX file.";
  else if (input.cv.sizeBytes > CV_MAX_BYTES) errors.cv = "The CV must be 5 MB or smaller.";
  else if (input.cv.sizeBytes === 0) errors.cv = "The CV file is empty.";
  if (!input.consentConfirmed) errors.consentConfirmed = "Only add a CV when the person has agreed to the CV bank.";
  if (input.consentNote.trim().length < 5) errors.consentNote = "Say how and when the person agreed.";
  return errors;
}

/** HR adds a CV (a referral, walk-in or speculative CV) after the person agreed. Returns the entry id. */
export function addCvToBank(organisationId: string, input: CvBankInput, actor: string): string {
  const first = Object.values(validateCvBankInput(input))[0];
  if (first) throw new RecruitmentError(first);
  const entry = upsert(
    {
      organisationId,
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim() || null,
      location: input.location.trim() || null,
      headline: input.headline.trim() || null,
      cv: { ...input.cv! },
      cvText: input.cvText?.trim() ? input.cvText.trim().slice(0, 60_000) : null,
      source: "hr_added",
      applicationId: null,
      fromVacancy: null,
      consentText: cvBankConsentText(organisationId),
      consentAt: nowIso(),
      consentRecordedBy: actor,
      consentNote: input.consentNote.trim(),
    },
    actor,
    "Added by HR with the person's agreement",
  );
  return entry.id;
}

/* ── using ─────────────────────────────────────────────────────────────── */

function find(organisationId: string, id: string) {
  const entry = data().cvBank.find((e) => e.id === id && e.organisationId === organisationId && isActive(e));
  if (!entry) throw new RecruitmentError("This CV is no longer in the CV bank.");
  return entry;
}

function findVacancy(organisationId: string, vacancyId: string) {
  const vacancy = data().vacancies.find((v) => v.id === vacancyId && v.organisationId === organisationId);
  if (!vacancy) throw new RecruitmentError("Vacancy not found in your organisation.");
  return vacancy;
}

/** Saves an AI fit check of a banked CV against a vacancy, replacing any earlier one. */
export function saveFitCheck(organisationId: string, id: string, vacancyId: string, result: CvAnalysis, actor: string) {
  const entry = find(organisationId, id);
  const vacancy = findVacancy(organisationId, vacancyId);
  const at = nowIso();
  entry.matches = entry.matches.filter((m) => m.vacancyId !== vacancyId);
  entry.matches.push({
    vacancyId,
    vacancyTitle: vacancy.title,
    analysis: { result, analysedAt: at, analysedBy: actor, roleTitle: vacancy.roleTitle ?? result.role_title },
  });
  entry.history.push({ action: "Fit checked", actor, at, note: `${vacancy.title}: ${result.coverage_pct}% of requirements evidenced` });
  recruitmentStore.save();
}

/** Emails the person the vacancy's public application link. They decide whether to apply. */
export function inviteToApply(organisationId: string, id: string, vacancyId: string, actor: string) {
  const entry = find(organisationId, id);
  const vacancy = findVacancy(organisationId, vacancyId);
  const blocker = invitationBlocker(entry, vacancy);
  if (blocker) throw new RecruitmentError(blocker);
  const org = getMockOrganisation(organisationId);
  const at = nowIso();
  const closes = new Date(vacancy.closingDate).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  entry.invitations.push({ vacancyId, vacancyTitle: vacancy.title, by: actor, at });
  entry.history.push({ action: "Invited to apply", actor, at, note: vacancy.title });
  data().outbox.push({
    id: recruitmentStore.nextId("mail"),
    organisationId,
    vacancyId,
    applicationId: null,
    cvBankEntryId: entry.id,
    to: entry.email,
    subject: `A role at ${org.name} you may be interested in: ${vacancy.title}`,
    body: `Dear ${entry.fullName},\n\nYour CV is in our CV bank, and we think you may be a good fit for our ${vacancy.title} vacancy (${vacancy.location}). If you are interested, please apply by ${closes}: ${publicApplyPath(vacancy.publicToken!)}\n\nApplying is your choice, and you will go through the same steps as every other applicant.\n\nTo remove your CV from our CV bank, open this link: ${withdrawCvPath(entry.withdrawToken)}\n\n${org.name} Recruitment`,
    kind: "cv_bank_invitation",
    at,
  });
  recruitmentStore.save();
}

/** Emails about one banked CV, newest first. */
export function cvBankEmails(organisationId: string, id: string) {
  return data()
    .outbox.filter((m) => m.organisationId === organisationId && m.cvBankEntryId === id)
    .map((m) => ({ ...m }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

/* ── removal ───────────────────────────────────────────────────────────── */

function remove(entry: CvBankEntry) {
  const store = data();
  store.cvBank = store.cvBank.filter((e) => e !== entry);
  forgetCvFile(entry.id);
  recruitmentStore.save();
}

/** HR deletes an entry, e.g. when the person asks by phone. */
export function removeFromBank(organisationId: string, id: string) {
  remove(find(organisationId, id));
}

/** What the public removal page shows before the person confirms. Null if the link is not valid. */
export function withdrawalFor(token: string): { organisationName: string; fullName: string } | null {
  const entry = data().cvBank.find((e) => e.withdrawToken === token && isActive(e));
  return entry ? { organisationName: getMockOrganisation(entry.organisationId).name, fullName: entry.fullName } : null;
}

/** The person removes their own CV with their emailed link. */
export function withdrawCv(token: string) {
  const entry = data().cvBank.find((e) => e.withdrawToken === token && isActive(e));
  if (!entry) throw new RecruitmentError("This link is not valid, or your CV has already been removed.");
  remove(entry);
}

/** Deletes entries past their consent period (a scheduled job in the backend). Returns how many. */
export function purgeExpiredCvs() {
  const store = data();
  const now = nowIso();
  const expired = store.cvBank.filter((e) => !isActive(e, now));
  if (!expired.length) return 0;
  store.cvBank = store.cvBank.filter((e) => isActive(e, now));
  expired.forEach((e) => forgetCvFile(e.id));
  recruitmentStore.save();
  return expired.length;
}
