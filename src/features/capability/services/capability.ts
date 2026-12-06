/**
 * Employee capability assessment: cycles, self-assessment, evidence, verification and results
 * (sample data). One store drives the employee, manager and admin screens.
 *
 * Behaviour the backend must provide (methodology):
 *  - HR Admins create, activate and close cycles. HRBPs view only.
 *  - Only employees with an approved mapping to an approved role profile are assessed. The profile
 *    is copied when the cycle is activated, so later profile changes do not alter a live assessment.
 *  - Employees rate every skill, add evidence and submit once. Self-ratings never become results.
 *  - Reviewers can ask for an AI suggestion (services/evidence-assist.ts). It is advisory: the
 *    reviewer decides, and the suggestion they started from is recorded with the decision.
 *  - Self-assessment closes at the end of the cycle's last day, unless an extension is agreed.
 *    Decisions after the verification deadline are accepted and flagged late.
 *  - Only the assigned reviewer decides, with feedback every time. Verified records the required level
 *    or a higher one the evidence supports;
 *    Not verified records the lower level the evidence supports; More evidence returns the skill.
 *  - Results stay hidden until every skill has a decision, calibration is recorded and an
 *    HR Admin releases them.
 *  - Within 10 working days an employee may disagree; a different reviewer looks again.
 *  - Every action is logged.
 *
 * Part 2, the AI capability assessment (Assessment Module FRD, services/ai-assessor.ts):
 *  - Assigned with the assessment. It opens once the self-assessment is submitted and closes with it.
 *  - The avatar assessor asks about every skill; the employee answers by voice or typing.
 *  - On submit the AI recommends a level per skill. Only the HRBP confirms or overrides each one,
 *    never for themselves, and an override needs a reason.
 *  - The line manager can decide only after the HRBP has confirmed the AI scores. Results from
 *    before the AI assessment existed have no AI part and are verified as before.
 */
import { mockUsers } from "@/config/mock-users";
import { mockEmployees } from "@/features/employees/data/mock-employees";
import { buildSchedule, ORGANISATION_SCOPE, type CyclesPerYear } from "@/features/ld/assessment-schedule";
import { listRoleRecords, roleDepartments } from "@/features/roles/services/mock-roles";
import { isEssentialSkill } from "@/features/roles/services/essential-skills";
import type { RoleRecord } from "@/features/roles/types";
import { frameworkLevels, skillLevelDescription } from "@/features/skills/services/mock-skills";
import type { MockUser } from "@/types/user";

import type {
  AiCapabilityAssessment,
  AssessmentItem,
  AssessmentStage,
  CapabilityAssessment,
  CapabilityCycle,
  Verification,
  VerificationDecision,
} from "../types";
import { assessmentQuestions, MAX_AI_ANSWER, MIN_OVERRIDE_REASON, recommendScore } from "./ai-assessor";
import { capabilityMatch, disagreeBy, gapOf, hasRecentWorkEvidence, verifiedLevel } from "./scoring";

export class CapabilityError extends Error {}

type Person = Pick<MockUser, "id" | "name" | "email" | "portal" | "organisationId">;

const GEC = "org-gec";
const MICHAEL = { userId: "user-michael", name: "Michael Kyle" };
const ADMIN = "Sarah Jenkins";
/** Behavioural skills in a role profile have no level, so the independent level applies. */
export const DEFAULT_REQUIRED_LEVEL = 3;

const iso = (offsetDays = 0) => new Date(Date.now() + offsetDays * 86_400_000).toISOString();
/** Local calendar day, so a deadline runs to the end of that day. */
const today = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/* ── scale ─────────────────────────────────────────────────────────────── */

export function levelLabel(level: number | null): string {
  if (level === null) return "Not verified";
  if (level === 0) return "Below Level 1";
  const found = frameworkLevels().find((l) => l.rank === level);
  return found ? `Level ${level} – ${found.label}` : `Level ${level}`;
}

function rankOf(label: string) {
  return frameworkLevels().find((l) => l.label.toLowerCase() === label.trim().toLowerCase())?.rank ?? DEFAULT_REQUIRED_LEVEL;
}

/** The skill's own description of a level, or the framework's when the skill has none. */
export function levelDescription(skillId: string, level: number) {
  return skillLevelDescription(skillId, level) ?? frameworkLevels().find((l) => l.rank === level)?.description ?? "";
}

function itemsFor(role: RoleRecord): AssessmentItem[] {
  const base = { essential: false, self: null, evidence: [], verification: null, disagreement: null };
  return [
    ...role.technicalSkills.map((s) => ({
      ...structuredClone(base),
      skillId: s.skillId,
      name: s.name,
      category: "technical" as const,
      required: rankOf(s.levelLabel),
      essential: isEssentialSkill(role.id, s.name),
    })),
    ...role.behaviouralSkills.map((name) => ({
      ...structuredClone(base),
      skillId: `beh-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      name,
      category: "behavioural" as const,
      essential: isEssentialSkill(role.id, name),
      required: DEFAULT_REQUIRED_LEVEL,
    })),
  ];
}

/* ── seed and store ────────────────────────────────────────────────────── */

type State = { cycles: CapabilityCycle[]; assessments: CapabilityAssessment[] };

/** The AI capability assessment assigned with each new assessment: the plan's questions per skill. */
function newAiAssessment(items: AssessmentItem[]): AiCapabilityAssessment {
  return {
    status: "assigned",
    mode: null,
    startedAt: null,
    submittedAt: null,
    reviewedAt: null,
    skills: items.map((item) => {
      const questions = assessmentQuestions(item);
      return { skillId: item.skillId, name: item.name, questions, answers: questions.map(() => ""), recommendation: null, review: null };
    }),
  };
}

function makeAssessment(cycleId: string, employeeId: string): CapabilityAssessment {
  const e = mockEmployees.find((x) => x.id === employeeId)!;
  const role = listRoleRecords().find((r) => r.id === e.roleId)!;
  return {
    id: `${cycleId}-${e.id}`,
    cycleId,
    organisationId: GEC,
    employeeId: e.id,
    employeeName: e.name,
    employeeEmail: e.email,
    department: e.departmentName,
    roleId: role.id,
    roleTitle: role.title,
    profileVersion: role.profileVersions[0]?.version ?? "V1.0",
    reviewer: { ...MICHAEL },
    items: itemsFor(role),
    ai: null,
    submittedAt: null,
    extension: null,
    releasedAt: null,
    adjustments: [],
    events: [{ at: iso(-20), actor: "System", action: "Assessment opened", detail: role.title }],
  };
}

function seed(): State {
  const year = new Date().getFullYear();
  const cycle = (id: string, number: number, over: Partial<CapabilityCycle>, cycleYear = year): CapabilityCycle => {
    const w = buildSchedule(2, cycleYear)[number - 1]!;
    return {
      id,
      organisationId: GEC,
      name: `${cycleYear} H${number} Capability Review`,
      scope: ORGANISATION_SCOPE,
      year: cycleYear,
      cyclesPerYear: 2,
      number,
      period: w.period,
      verificationDeadline: w.verificationDeadline,
      status: "active",
      startsOn: today(-20),
      endsOn: today(12),
      verifyBy: today(26),
      createdBy: ADMIN,
      calibration: null,
      excluded: [
        { name: "Robert Chen", reason: "Role mapping is not approved" },
        { name: "Priya Shah", reason: "Role mapping is not approved" },
        { name: "Tom Nguyen", reason: "Not mapped to a role" },
        { name: "Aisha Khan", reason: "Role profile is not approved" },
      ],
      ...over,
    };
  };
  // Released before the AI capability assessment existed: no AI part.
  const previous = makeAssessment("cycle-h1", "emp-8721");
  const levels = [4, 3, 4, 4, 3, 3, 3, 2];
  previous.items.forEach((item, i) => {
    const level = levels[i]!;
    item.self = Math.min(5, level + (i === 1 ? 1 : 0));
    item.verification = {
      decision: level >= item.required ? "verified" : "not_verified",
      level,
      late: false,
      feedback: level >= item.required ? "Clear evidence of the required standard." : "Good progress. Show this in a second, independent piece of work.",
      by: MICHAEL.name,
      byUserId: MICHAEL.userId,
      at: iso(-150),
    };
  });
  previous.submittedAt = iso(-160);
  previous.releasedAt = iso(-140);
  previous.events.push(
    { at: iso(-160), actor: "James Miller", action: "Self-assessment submitted", detail: "8 skills" },
    { at: iso(-140), actor: ADMIN, action: "Results released", detail: "Calibration recorded" },
  );

  const james = withAi(makeAssessment("cycle-h2", "emp-8721"));
  james.items[0]!.self = 4;
  james.items[0]!.evidence.push({
    id: "ev-james-1",
    title: "Payment gateway migration",
    fileNames: ["PaymentGateway_Arch_V2.pdf"],
    notes: "I led the migration of the core payment gateway to Azure. The diagram shows the multi-region design I defined.",
    workDate: today(-60),
    addedAt: iso(-10),
  });
  james.items[2]!.self = 3;

  const elena = withAi(makeAssessment("cycle-h2", "emp-7710"));
  elena.items.forEach((item, i) => {
    item.self = [4, 4, 4, 3, 3, 2, 3, 3][i]!;
    if (i !== 3) {
      item.evidence.push({
        id: `ev-elena-${i}`,
        title: `${item.name} – project example`,
        fileNames: [`${item.name.replace(/[^A-Za-z]+/g, "_")}.pdf`],
        notes: "From the data platform rebuild.",
        workDate: today(i === 1 ? -500 : -45),
        addedAt: iso(-6),
      });
    }
  });
  elena.submittedAt = iso(-4);
  elena.events.push({ at: iso(-4), actor: "Elena Rodriguez", action: "Self-assessment submitted", detail: "8 skills" });
  // Elena has taken the AI assessment; her recommended scores wait for the HRBP.
  const ai = elena.ai!;
  ai.skills.forEach((skill, i) => {
    const item = elena.items[i]!;
    const top = Math.max(...frameworkLevels().map((l) => l.rank));
    skill.answers =
      i === 3
        ? ["I am still learning this area and would ask for guidance.", "", ""]
        : [
            `I would agree the goal with the team first. ${levelDescription(item.skillId, item.required)}`,
            "In the data platform rebuild I led this work end to end, and we delivered on time.",
            i % 3 === 0 && item.required < top
              ? `Yes, last quarter. ${levelDescription(item.skillId, item.required + 1)}`
              : "Not yet. I would ask a senior colleague to coach me through it.",
          ];
    skill.recommendation = recommendScore(item, skill.answers, iso(-3));
  });
  Object.assign(ai, { status: "scored", mode: "voice", startedAt: iso(-3), submittedAt: iso(-3) });
  elena.events.push(
    { at: iso(-3), actor: "Elena Rodriguez", action: "AI assessment submitted", detail: `${ai.skills.length} skills, with ${AI_NAME}` },
    { at: iso(-3), actor: "System", action: "AI scores recommended", detail: "Waiting for the HRBP to confirm" },
  );

  // Earlier completed cycles, for trends.
  const past = (id: string, number: number, cycleYear: number, start: number) =>
    cycle(
      id,
      number,
      {
        status: "completed",
        startsOn: today(start),
        endsOn: today(start + 40),
        verifyBy: today(start + 50),
        calibration: { by: ADMIN, at: iso(start + 59), note: "Decisions compared across departments." },
        excluded: [],
      },
      cycleYear,
    );
  const earlier = [past("cycle-py-h1", 1, year - 1, -560), past("cycle-py-h2", 2, year - 1, -380)];
  const h1 = cycle("cycle-h1", 1, {
    status: "completed",
    startsOn: today(-200),
    endsOn: today(-160),
    verifyBy: today(-150),
    calibration: { by: ADMIN, at: iso(-141), note: "Architect decisions compared with the data team." },
  });

  return {
    cycles: [cycle("cycle-h2", 2, {}), h1, ...earlier],
    assessments: [james, elena, previous, ...demoResults([...earlier, h1])],
  };
}

const AI_NAME = "Zara";

function withAi(a: CapabilityAssessment): CapabilityAssessment {
  a.ai = newAiAssessment(a.items);
  return a;
}

/* ── demo results ──────────────────────────────────────────────────────── */

/**
 * Released results for sample colleagues across departments, so reports and Executive Insights have
 * something to show. They are not in the employee directory, never in the active cycle, and are
 * reviewed by their own managers, so the sample line manager's and employee's views are unchanged.
 */
const DEMO_PEOPLE: Array<{ name: string; department: string; roleId: string; manager: string }> = [
  { name: "Daniel Owusu", department: "IT Infrastructure", roleId: "role-ssa", manager: "Grace Mensah" },
  { name: "Mei Lin", department: "IT Infrastructure", roleId: "role-ssa", manager: "Grace Mensah" },
  { name: "Samuel Adeyemi", department: "IT Infrastructure", roleId: "role-ssa", manager: "Grace Mensah" },
  { name: "Hannah Becker", department: "IT Infrastructure", roleId: "role-ssa", manager: "Grace Mensah" },
  { name: "Ravi Menon", department: "IT Infrastructure", roleId: "role-ssa", manager: "Grace Mensah" },
  { name: "Lucia Fernandes", department: "Commercial", roleId: "role-sales-exec", manager: "Peter Boateng" },
  { name: "Kwabena Asare", department: "Commercial", roleId: "role-sales-exec", manager: "Peter Boateng" },
  { name: "Sofia Rossi", department: "Commercial", roleId: "role-sales-exec", manager: "Peter Boateng" },
  { name: "Omar Haddad", department: "Commercial", roleId: "role-sales-exec", manager: "Peter Boateng" },
  { name: "Chloe Martin", department: "Commercial", roleId: "role-sales-exec", manager: "Peter Boateng" },
  { name: "Yaw Darko", department: "Modern Trade", roleId: "role-kam", manager: "Nadia Ali" },
  { name: "Isabel Cruz", department: "Modern Trade", roleId: "role-kam", manager: "Nadia Ali" },
  { name: "Tunde Bakare", department: "Modern Trade", roleId: "role-kam", manager: "Nadia Ali" },
  { name: "Emma Wilson", department: "Modern Trade", roleId: "role-kam", manager: "Nadia Ali" },
  { name: "Fatima Sesay", department: "Finance & Accounting", roleId: "role-fc", manager: "George Lamptey" },
  { name: "Jonas Weber", department: "Finance & Accounting", roleId: "role-fc", manager: "George Lamptey" },
  { name: "Ama Ofori", department: "Finance & Accounting", roleId: "role-fc", manager: "George Lamptey" },
];

/** People in the sample organisation: the employee directory plus the demo colleagues. */
export function sampleWorkforceSize(organisationId: string) {
  return organisationId === GEC ? mockEmployees.length + DEMO_PEOPLE.length : 0;
}

/** How each department tends to score against its requirements (levels), so the departments differ. */
const DEMO_BIAS: Record<string, number> = { "IT Infrastructure": -0.8, Commercial: -1.4, "Modern Trade": -1.6, "Finance & Accounting": -1.0 };

function demoNoise(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  return (h % 1000) / 1000;
}

/** Results for each demo person in each cycle (oldest first); people improve a little each cycle. */
function demoResults(cycles: CapabilityCycle[]): CapabilityAssessment[] {
  const roles = listRoleRecords();
  const top = Math.max(...frameworkLevels().map((l) => l.rank));
  return cycles.flatMap((cycle, round) =>
    DEMO_PEOPLE.flatMap((person, n) => {
      const role = roles.find((r) => r.id === person.roleId);
      const items = role ? itemsFor(role) : [];
      // Two people joined after the first cycle.
      if (!role || !items.length || (round === 0 && n % 8 === 7)) return [];
      const opened = new Date(`${cycle.startsOn}T09:00:00`).toISOString();
      const submitted = new Date(`${cycle.endsOn}T09:00:00`).toISOString();
      const released = cycle.calibration!.at;
      const employeeId = `demo-${person.name.toLowerCase().replace(/[^a-z]+/g, "-")}`;
      const reviewer = { userId: `${employeeId}-manager`, name: person.manager };
      items.forEach((item) => {
        const shift = (DEMO_BIAS[person.department] ?? 0) + round * 0.3 + (demoNoise(`${person.name}|${item.skillId}`) * 2.4 - 1.2);
        const level = Math.max(1, Math.min(top, Math.round(item.required + shift)));
        item.self = Math.min(top, level + (demoNoise(`${person.name}|self|${item.skillId}`) > 0.6 ? 1 : 0));
        item.evidence = [
          { id: `ev-${employeeId}-${cycle.id}-${item.skillId}`, title: `${item.name} – work example`, fileNames: ["example.pdf"], notes: "", workDate: cycle.startsOn!, addedAt: opened },
        ];
        item.verification = {
          decision: level >= item.required ? "verified" : "not_verified",
          level,
          late: false,
          feedback: level >= item.required ? "Clear evidence of the required standard." : "Good progress; show this in another piece of work.",
          by: reviewer.name,
          byUserId: reviewer.userId,
          at: submitted,
        };
      });
      return [
        {
          id: `${cycle.id}-${employeeId}`,
          cycleId: cycle.id,
          organisationId: GEC,
          employeeId,
          employeeName: person.name,
          employeeEmail: `${employeeId.slice(5)}@gec.example`,
          department: person.department,
          roleId: role.id,
          roleTitle: role.title,
          profileVersion: role.profileVersions[0]?.version ?? "V1.0",
          reviewer,
          items,
          submittedAt: submitted,
          extension: null,
          releasedAt: released,
          adjustments: [],
          events: [
            { at: opened, actor: "System", action: "Assessment opened", detail: role.title },
            { at: submitted, actor: person.name, action: "Self-assessment submitted", detail: `${items.length} skills` },
            { at: released, actor: ADMIN, action: "Results released", detail: "Calibration recorded" },
          ],
        },
      ];
    }),
  );
}

// v4 adds the AI capability assessment; older saved data is ignored.
const STORAGE_KEY = "bcms-capability-v4";
let state: State | null = null;
let loaded = false;
let revision = 0;
let sequence = 0;
const listeners = new Set<() => void>();

function db(): State {
  if (!state) state = seed();
  if (!loaded && typeof window !== "undefined") {
    loaded = true;
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (raw) state = JSON.parse(raw) as State;
    } catch {
      /* Keep the seed data when stored JSON cannot be read. */
    }
  }
  return state;
}

function save() {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* Storage unavailable: changes still apply for this page. */
  }
  revision += 1;
  listeners.forEach((l) => l());
}

export function subscribeCapability(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function capabilityRevision() {
  return revision;
}

/** Test helper: back to the seed data. */
export function resetCapability() {
  state = seed();
  loaded = true;
  revision += 1;
  listeners.forEach((l) => l());
}

const nextId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(sequence += 1)}`;

/* ── access ────────────────────────────────────────────────────────────── */

const isAdmin = (u: Person) => u.portal === "organisation_admin";
const isOrgViewer = (u: Person) => isAdmin(u) || u.portal === "hr_ld_admin";
const isOwner = (a: CapabilityAssessment, u: Person) => a.employeeEmail.toLowerCase() === u.email.toLowerCase();

function requireAdmin(u: Person) {
  if (!isAdmin(u)) throw new CapabilityError("Only an HR Admin can do this.");
}

/** Line Managers and HR Admins can review; never one's own assessment. */
export function reviewerOptions(a: CapabilityAssessment, excludeUserIds: string[] = []) {
  return mockUsers.filter(
    (u) =>
      u.organisationId === a.organisationId &&
      (u.portal === "line_manager" || u.portal === "organisation_admin") &&
      u.email.toLowerCase() !== a.employeeEmail.toLowerCase() &&
      !excludeUserIds.includes(u.id),
  );
}

function canSee(a: CapabilityAssessment, u: Person) {
  return (
    a.organisationId === u.organisationId &&
    (isOwner(a, u) ||
      isOrgViewer(u) ||
      a.reviewer.userId === u.id ||
      a.items.some((i) => i.disagreement?.reviewer?.userId === u.id))
  );
}

/** The employee does not see decisions or levels until release (requests for evidence are shown). */
function viewFor(a: CapabilityAssessment, u: Person): CapabilityAssessment {
  const copy = structuredClone(a);
  if (isOwner(a, u) && !a.releasedAt) {
    copy.items.forEach((item) => {
      if (item.verification && item.verification.decision !== "more_evidence") item.verification = null;
    });
    copy.events = copy.events.filter((e) => e.action !== "Decision recorded");
  }
  return copy;
}

/* ── queries ───────────────────────────────────────────────────────────── */

export function listCapabilityCycles(organisationId: string): CapabilityCycle[] {
  return structuredClone(db().cycles.filter((c) => c.organisationId === organisationId));
}

export function getCapabilityCycle(organisationId: string, id: string) {
  return listCapabilityCycles(organisationId).find((c) => c.id === id) ?? null;
}

export function activeCycle(organisationId: string) {
  return listCapabilityCycles(organisationId).find((c) => c.status === "active") ?? null;
}

export function getAssessment(user: Person, id: string): CapabilityAssessment | null {
  const found = db().assessments.find((a) => a.id === id);
  return found && canSee(found, user) ? viewFor(found, user) : null;
}

/** The employee's assessment in the active cycle. */
export function myAssessment(user: Person): CapabilityAssessment | null {
  const active = db().cycles.filter((c) => c.status === "active").map((c) => c.id);
  const found = db().assessments.find((a) => isOwner(a, user) && a.organisationId === user.organisationId && active.includes(a.cycleId));
  return found ? viewFor(found, user) : null;
}

/** The employee's latest released results. */
export function myLatestResults(user: Person): CapabilityAssessment | null {
  return latestReleased(db().assessments.filter((a) => isOwner(a, user) && a.organisationId === user.organisationId))[0] ?? null;
}

function latestReleased(list: CapabilityAssessment[]): CapabilityAssessment[] {
  const seen = new Set<string>();
  return list
    .filter((a) => a.releasedAt)
    .sort((a, b) => b.releasedAt!.localeCompare(a.releasedAt!))
    .filter((a) => !seen.has(a.employeeId) && seen.add(a.employeeId))
    .map((a) => structuredClone(a));
}

/** Latest released results per employee the person may see (HR and admins: everyone; managers: their own). */
export function latestResults(user: Person) {
  return latestReleased(db().assessments.filter((a) => canSee(a, user)));
}

/** Assessments a person reviews in active cycles. */
export function reviewQueue(user: Person) {
  const active = db().cycles.filter((c) => c.status === "active").map((c) => c.id);
  return structuredClone(
    db().assessments.filter((a) => a.reviewer.userId === user.id && a.organisationId === user.organisationId && active.includes(a.cycleId)),
  );
}

export function assessmentsInCycle(user: Person, cycleId: string) {
  return structuredClone(db().assessments.filter((a) => a.cycleId === cycleId && canSee(a, user)));
}

export function cycleOf(a: CapabilityAssessment) {
  return structuredClone(db().cycles.find((c) => c.id === a.cycleId) ?? null);
}

export function stageOf(a: CapabilityAssessment): AssessmentStage {
  if (a.releasedAt) return "released";
  if (!a.submittedAt) return a.items.some((i) => i.self !== null || i.evidence.length) ? "in_progress" : "not_started";
  if (a.ai && a.ai.status !== "reviewed" && !a.items.some((i) => i.verification)) {
    return a.ai.status === "assigned" || a.ai.status === "started" ? "ai_assessment" : "ai_review";
  }
  if (a.items.every((i) => i.verification)) {
    return a.items.some((i) => i.verification?.decision === "more_evidence") ? "more_evidence" : "reviewed";
  }
  return a.items.some((i) => i.verification?.decision === "more_evidence") ? "more_evidence" : "awaiting_verification";
}

/** Disagreements waiting for a second reviewer or their decision. */
export function openDisagreements(user: Person) {
  return db()
    .assessments.filter((a) => a.organisationId === user.organisationId)
    .flatMap((a) =>
      a.items
        .filter((i) => i.disagreement && !i.disagreement.outcome && (isAdmin(user) || i.disagreement.reviewer?.userId === user.id))
        .map((i) => ({ assessment: structuredClone(a), item: structuredClone(i) })),
    );
}

/* ── monitoring (methodology §8) ───────────────────────────────────────── */

export type CycleStats = {
  total: number;
  selfAssessed: number;
  verified: number;
  remaining: number;
  /** Average days from submission to the last decision. */
  averageDays: number | null;
  /** Average self-rating minus verified level, over skills with both. */
  selfVsVerified: number | null;
  skillsMetPct: number | null;
  gapsClosed: number;
  lateDecisions: number;
};

const average = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

function statsFor(list: CapabilityAssessment[]): CycleStats {
  const decided = (a: CapabilityAssessment) => a.items.every((i) => verifiedLevel(i) !== null);
  const items = list.flatMap((a) => a.items).filter((i) => verifiedLevel(i) !== null);
  const days = list
    .filter((a) => a.submittedAt && decided(a))
    .map((a) => {
      const last = Math.max(...a.items.map((i) => Date.parse(i.verification!.at)));
      return Math.max(0, (last - Date.parse(a.submittedAt!)) / 86_400_000);
    });
  let gapsClosed = 0;
  for (const a of list) {
    const before = db().assessments
      .filter((p) => p.employeeId === a.employeeId && p.organisationId === a.organisationId && p.id !== a.id && p.releasedAt && (!a.releasedAt || p.releasedAt < a.releasedAt))
      .sort((x, y) => y.releasedAt!.localeCompare(x.releasedAt!))[0];
    for (const item of a.items) {
      const old = before?.items.find((i) => i.skillId === item.skillId);
      if (old && (gapOf(old) ?? 0) > 0 && gapOf(item) === 0) gapsClosed += 1;
    }
  }
  return {
    total: list.length,
    selfAssessed: list.filter((a) => a.submittedAt && !decided(a)).length,
    verified: list.filter(decided).length,
    remaining: list.filter((a) => !a.submittedAt).length,
    averageDays: round1(average(days)),
    selfVsVerified: round1(average(items.filter((i) => i.self !== null).map((i) => i.self! - verifiedLevel(i)!))),
    skillsMetPct: items.length ? Math.round((100 * items.filter((i) => gapOf(i) === 0).length) / items.length) : null,
    gapsClosed,
    lateDecisions: items.filter((i) => i.verification!.late).length,
  };
}

export function cycleStats(user: Person, cycleId: string) {
  const list = assessmentsInCycle(user, cycleId);
  const group = (key: (a: CapabilityAssessment) => string) =>
    [...new Set(list.map(key))].sort().map((name) => ({ name, ...statsFor(list.filter((a) => key(a) === name)) }));
  return { overall: statsFor(list), byDepartment: group((a) => a.department), byReviewer: group((a) => a.reviewer.name) };
}

/** Gaps from the latest released results, for the Training Plan. */
export function releasedGaps(user: Person) {
  return latestResults(user).flatMap((a) =>
    a.items.filter((i) => (gapOf(i) ?? 0) > 0).map((i) => ({ assessment: a, item: i, level: verifiedLevel(i)! })),
  );
}

/* ── cycles (HR Admin) ───────────────────────────────────────── */

export type NewCycle = { name: string; scope: string; year: number; cyclesPerYear: CyclesPerYear; number: number };

export function createCapabilityCycle(user: Person, input: NewCycle): string {
  requireAdmin(user);
  const name = input.name.trim();
  if (name.length < 3) throw new CapabilityError("Enter a cycle name of at least 3 characters.");
  const window = buildSchedule(input.cyclesPerYear, input.year)[input.number - 1];
  if (!window) throw new CapabilityError("Choose a cycle from the timetable.");
  const clash = db().cycles.some(
    (c) => c.organisationId === user.organisationId && c.scope === input.scope && c.year === input.year && c.cyclesPerYear === input.cyclesPerYear && c.number === input.number,
  );
  if (clash) throw new CapabilityError("That cycle already exists for this scope and year.");
  const cycle: CapabilityCycle = {
    id: nextId("cycle"),
    organisationId: user.organisationId,
    ...input,
    name,
    period: window.period,
    verificationDeadline: window.verificationDeadline,
    status: "scheduled",
    startsOn: null,
    endsOn: null,
    verifyBy: null,
    createdBy: user.name,
    calibration: null,
    excluded: [],
  };
  db().cycles.unshift(cycle);
  save();
  return cycle.id;
}

/** Saves a timetable as scheduled cycles; cycles that already exist are left alone. */
export function scheduleProgramme(user: Person, scope: string, cyclesPerYear: CyclesPerYear, year: number): number {
  requireAdmin(user);
  let created = 0;
  for (const w of buildSchedule(cyclesPerYear, year)) {
    const exists = db().cycles.some(
      (c) => c.organisationId === user.organisationId && c.scope === scope && c.year === year && c.cyclesPerYear === cyclesPerYear && c.number === w.cycle,
    );
    if (exists) continue;
    createCapabilityCycle(user, { name: `${year} Cycle ${w.cycle} of ${cyclesPerYear} – ${scope}`, scope, year, cyclesPerYear, number: w.cycle });
    created += 1;
  }
  return created;
}

function inScope(scope: string, e: (typeof mockEmployees)[number]) {
  if (scope === ORGANISATION_SCOPE) return true;
  const department = roleDepartments.find((d) => d.name === scope);
  return department ? e.departmentId === department.id : e.departmentName === scope;
}

/** Why an employee cannot be assessed, or null. */
function exclusion(e: (typeof mockEmployees)[number]): string | null {
  if (!e.roleId) return "Not mapped to a role";
  if (e.mappingStatus !== "aligned") return "Role mapping is not approved";
  const role = listRoleRecords().find((r) => r.id === e.roleId);
  if (!role || !["approved", "published"].includes(role.status)) return "Role profile is not approved";
  if (!itemsFor(role).length) return "Role profile has no skills";
  return null;
}

/** Opens a cycle with exact dates and creates an assessment for everyone eligible. */
export function activateCycle(user: Person, id: string, dates: { startsOn: string; endsOn: string; verifyBy: string }) {
  requireAdmin(user);
  const cycle = db().cycles.find((c) => c.id === id && c.organisationId === user.organisationId);
  if (!cycle) throw new CapabilityError("Cycle not found.");
  if (cycle.status !== "scheduled") throw new CapabilityError("Only a scheduled cycle can be activated.");
  if (!dates.startsOn || !dates.endsOn || !dates.verifyBy) throw new CapabilityError("Enter all three dates.");
  if (dates.startsOn > dates.endsOn || dates.endsOn > dates.verifyBy) {
    throw new CapabilityError("The dates must run in order: start, self-assessment end, verification deadline.");
  }
  const activeIds = db().cycles.filter((c) => c.organisationId === user.organisationId && c.status === "active").map((c) => c.id);
  // Sample employees belong to the seeded organisation.
  const people = user.organisationId === GEC ? mockEmployees.filter((e) => inScope(cycle.scope, e)) : [];
  const excluded: CapabilityCycle["excluded"] = [];
  const created: CapabilityAssessment[] = [];
  for (const e of people) {
    const reason =
      exclusion(e) ??
      (db().assessments.some((a) => a.employeeId === e.id && activeIds.includes(a.cycleId)) ? "Already in an active cycle" : null);
    if (reason) excluded.push({ name: e.name, reason });
    else {
      const a = withAi(makeAssessment(cycle.id, e.id));
      a.events = [{ at: iso(), actor: user.name, action: "Assessment opened", detail: cycle.name }];
      created.push(a);
    }
  }
  if (!created.length) throw new CapabilityError("Nobody in this scope can be assessed yet. Check role mapping and role profiles.");
  Object.assign(cycle, dates, { status: "active", excluded });
  db().assessments.push(...created);
  save();
  return { assessed: created.length, excluded };
}

export function closeCycle(user: Person, id: string) {
  requireAdmin(user);
  const cycle = db().cycles.find((c) => c.id === id && c.organisationId === user.organisationId);
  if (!cycle || cycle.status !== "active") throw new CapabilityError("Only an active cycle can be closed.");
  const waiting = db().assessments.filter((a) => a.cycleId === id && a.submittedAt && !a.releasedAt).length;
  if (waiting) throw new CapabilityError(`${waiting} submitted assessment${waiting === 1 ? " is" : "s are"} not released yet.`);
  cycle.status = "completed";
  save();
}

/* ── employee ──────────────────────────────────────────────────────────── */

function own(user: Person, id: string) {
  const a = db().assessments.find((x) => x.id === id && isOwner(x, user) && x.organisationId === user.organisationId);
  if (!a) throw new CapabilityError("This assessment is not yours.");
  return a;
}

function itemOf(a: CapabilityAssessment, skillId: string) {
  const item = a.items.find((i) => i.skillId === skillId);
  if (!item) throw new CapabilityError("That skill is not part of this assessment.");
  return item;
}

function requireOpen(a: CapabilityAssessment) {
  if (db().cycles.find((c) => c.id === a.cycleId)?.status !== "active") throw new CapabilityError("This assessment cycle is not open.");
}

/** Last day to self-assess: the cycle's end date, or this person's extension. */
export function selfAssessmentEnds(a: CapabilityAssessment) {
  return a.extension?.until ?? db().cycles.find((c) => c.id === a.cycleId)?.endsOn ?? null;
}

/** True when the self-assessment was not submitted in time. */
export function selfAssessmentClosed(a: CapabilityAssessment) {
  const ends = selfAssessmentEnds(a);
  return !a.submittedAt && ends !== null && today() > ends;
}

function requireInTime(a: CapabilityAssessment) {
  if (selfAssessmentClosed(a)) throw new CapabilityError("Self-assessment has closed. Ask your reviewer or HR Admin for an extension.");
}

/** Agreed by the reviewer or an HR Admin; never past the verification deadline. */
export function grantExtension(user: Person, id: string, until: string, reason: string) {
  const a = db().assessments.find((x) => x.id === id && x.organisationId === user.organisationId);
  if (!a || (!isAdmin(user) && a.reviewer.userId !== user.id)) throw new CapabilityError("Only the reviewer or an HR Admin can agree an extension.");
  if (a.submittedAt) throw new CapabilityError("This self-assessment has already been submitted.");
  requireOpen(a);
  const cycle = db().cycles.find((c) => c.id === a.cycleId)!;
  if (!until || until < today() || (cycle.endsOn && until <= cycle.endsOn)) throw new CapabilityError("Choose a date after the cycle's end date.");
  if (cycle.verifyBy && until > cycle.verifyBy) throw new CapabilityError("The extension cannot go past the verification deadline.");
  if (!reason.trim()) throw new CapabilityError("Give a reason.");
  a.extension = { until, reason: reason.trim(), by: user.name, at: iso() };
  log(a, user.name, "Extension agreed", `Until ${until}: ${reason.trim()}`);
  save();
}

function log(a: CapabilityAssessment, actor: string, action: string, detail: string) {
  a.events.push({ at: iso(), actor, action, detail });
}

export function saveSelfRating(user: Person, id: string, skillId: string, level: number) {
  const a = own(user, id);
  requireOpen(a);
  if (a.submittedAt) throw new CapabilityError("You have already submitted this self-assessment.");
  requireInTime(a);
  if (!frameworkLevels().some((l) => l.rank === level)) throw new CapabilityError("Choose a level from the scale.");
  itemOf(a, skillId).self = level;
  save();
}

export type NewEvidence = { title: string; fileNames: string[]; notes: string; workDate: string };

/** Evidence can be added until a decision is made, when more is requested, and with a disagreement. */
function evidenceTarget(user: Person, id: string, skillId: string) {
  const a = own(user, id);
  const item = itemOf(a, skillId);
  const decision = item.verification?.decision;
  const disputed = !!item.disagreement && !item.disagreement.outcome;
  if (!disputed) {
    if (!a.releasedAt || decision !== "more_evidence") requireOpen(a);
    requireInTime(a);
    if (decision && decision !== "more_evidence") throw new CapabilityError("This skill has already been reviewed.");
  }
  return { a, item };
}

function checkWorkDate(workDate: string) {
  if (!workDate) throw new CapabilityError("Say when the work was done.");
  if (workDate > today()) throw new CapabilityError("The work date cannot be in the future.");
}

/** New evidence for a skill waiting on more evidence sends it back to the reviewer. */
function returnForVerification(a: CapabilityAssessment, item: AssessmentItem) {
  if (item.verification?.decision !== "more_evidence") return;
  item.verification = null;
  log(a, a.employeeName, "Returned for verification", item.name);
}

export function addCapabilityEvidence(user: Person, id: string, skillId: string, input: NewEvidence) {
  const { a, item } = evidenceTarget(user, id, skillId);
  if (!input.title.trim()) throw new CapabilityError("Give the evidence a title.");
  if (!input.fileNames.length) throw new CapabilityError("Attach at least one file.");
  checkWorkDate(input.workDate);
  item.evidence.push({
    id: nextId("ev"),
    title: input.title.trim(),
    fileNames: [...input.fileNames],
    notes: input.notes.trim(),
    workDate: input.workDate,
    addedAt: iso(),
  });
  log(a, a.employeeName, "Evidence added", `${item.name}: ${input.title.trim()}`);
  // Back to the reviewer; the earlier request stays in the log.
  returnForVerification(a, item);
  save();
}

/** Skills in the active assessment that can take evidence now (Growth Hub uses this). */
export function evidenceTargets(user: Person): Array<{ assessmentId: string; skillId: string; name: string }> {
  const found = db().assessments.find((a) => isOwner(a, user) && a.organisationId === user.organisationId && db().cycles.some((c) => c.id === a.cycleId && c.status === "active"));
  if (!found || selfAssessmentClosed(found)) return [];
  return found.items
    .filter((i) => (!found.releasedAt && !i.verification) || i.verification?.decision === "more_evidence")
    .map((i) => ({ assessmentId: found.id, skillId: i.skillId, name: i.name }));
}

export function submitSelfAssessment(user: Person, id: string) {
  const a = own(user, id);
  requireOpen(a);
  if (a.submittedAt) throw new CapabilityError("You have already submitted this self-assessment.");
  requireInTime(a);
  const missing = a.items.filter((i) => i.self === null);
  if (missing.length) throw new CapabilityError(`Rate every skill first. ${missing.length} left: ${missing.map((i) => i.name).join(", ")}.`);
  a.submittedAt = iso();
  log(a, a.employeeName, "Self-assessment submitted", `${a.items.length} skills, shared with ${a.reviewer.name}`);
  save();
}

/* ── AI capability assessment ──────────────────────────────────────────── */

export function aiAssessmentClosed(a: CapabilityAssessment) {
  const ends = selfAssessmentEnds(a);
  return !!a.ai && !a.ai.submittedAt && ends !== null && today() > ends;
}

function ownAi(user: Person, id: string) {
  const a = own(user, id);
  if (!a.ai) throw new CapabilityError("This assessment has no AI part.");
  requireOpen(a);
  if (!a.submittedAt) throw new CapabilityError("Submit your self-assessment first.");
  if (a.ai.submittedAt) throw new CapabilityError("You have already submitted the AI assessment.");
  if (aiAssessmentClosed(a)) throw new CapabilityError("The AI assessment has closed. Ask your reviewer or HR Admin for an extension.");
  return { a, ai: a.ai };
}

export function startAiAssessment(user: Person, id: string, mode: "voice" | "text") {
  const { a, ai } = ownAi(user, id);
  if (!ai.startedAt) {
    ai.startedAt = iso();
    log(a, a.employeeName, "AI assessment started", `${ai.skills.length} skills, answering by ${mode === "voice" ? "voice" : "typing"}`);
  }
  ai.status = "started";
  ai.mode = mode;
  save();
}

export function saveAiAnswer(user: Person, id: string, skillId: string, index: number, answer: string) {
  const { ai } = ownAi(user, id);
  if (ai.status !== "started") throw new CapabilityError("Start the AI assessment first.");
  const skill = ai.skills.find((s) => s.skillId === skillId);
  if (!skill || index < 0 || index >= skill.questions.length) throw new CapabilityError("That question is not part of this assessment.");
  skill.answers[index] = answer.slice(0, MAX_AI_ANSWER);
  save();
}

/** Submits the answers; the AI then recommends a score per skill for the HRBP to confirm. */
export function submitAiAssessment(user: Person, id: string) {
  const { a, ai } = ownAi(user, id);
  if (ai.status !== "started") throw new CapabilityError("Start the AI assessment first.");
  const missing = ai.skills.filter((s) => !s.answers.some((x) => x.trim()));
  if (missing.length) throw new CapabilityError(`Answer at least one question for every skill. ${missing.length} left: ${missing.map((s) => s.name).join(", ")}.`);
  const at = iso();
  ai.submittedAt = at;
  ai.status = "submitted";
  log(a, a.employeeName, "AI assessment submitted", `${ai.skills.length} skills, with ${AI_NAME}`);
  ai.skills.forEach((skill) => {
    skill.recommendation = recommendScore(itemOf(a, skill.skillId), skill.answers, at);
  });
  ai.status = "scored";
  log(a, "System", "AI scores recommended", "Waiting for the HRBP to confirm");
  save();
}

/** Only the HRBP confirms the AI's recommended scores. */
export function canConfirmAiScores(user: Pick<Person, "portal">) {
  return user.portal === "hr_ld_admin";
}

/** AI assessments in open cycles that HR can see: waiting for the HRBP first. */
export function aiReviewQueue(user: Person): CapabilityAssessment[] {
  if (!isOrgViewer(user)) return [];
  const active = db().cycles.filter((c) => c.status === "active" && c.organisationId === user.organisationId).map((c) => c.id);
  const order = { scored: 0, reviewed: 1 } as Record<string, number>;
  return structuredClone(
    db()
      .assessments.filter((a) => active.includes(a.cycleId) && a.organisationId === user.organisationId && (a.ai?.status === "scored" || a.ai?.status === "reviewed"))
      .sort((x, y) => (order[x.ai!.status] ?? 2) - (order[y.ai!.status] ?? 2) || x.employeeName.localeCompare(y.employeeName)),
  );
}

export type AiScoreReviewInput = { decision: "confirmed" | "overridden"; level?: number | null; reason?: string };

export function reviewAiScore(user: Person, id: string, skillId: string, input: AiScoreReviewInput) {
  if (!canConfirmAiScores(user)) throw new CapabilityError("Only the HRBP confirms AI scores.");
  const a = db().assessments.find((x) => x.id === id && x.organisationId === user.organisationId);
  if (!a?.ai) throw new CapabilityError("AI assessment not found.");
  if (isOwner(a, user)) throw new CapabilityError("You cannot confirm your own AI scores.");
  requireOpen(a);
  if (a.ai.status !== "scored") throw new CapabilityError("These AI scores are not waiting for confirmation.");
  const skill = a.ai.skills.find((s) => s.skillId === skillId);
  if (!skill?.recommendation) throw new CapabilityError("That skill has no recommended score.");
  const reason = (input.reason ?? "").trim();
  let level = skill.recommendation.level;
  if (input.decision === "overridden") {
    const top = Math.max(...frameworkLevels().map((l) => l.rank));
    if (input.level === null || input.level === undefined || !Number.isInteger(input.level) || input.level < 0 || input.level > top) {
      throw new CapabilityError("Choose the level the answers support.");
    }
    if (input.level === skill.recommendation.level) throw new CapabilityError("That is the recommended level. Confirm it instead.");
    if (reason.length < MIN_OVERRIDE_REASON) throw new CapabilityError(`Give a reason for the override (at least ${MIN_OVERRIDE_REASON} characters).`);
    level = input.level;
  }
  skill.review = { decision: input.decision, level, reason, by: user.name, byUserId: user.id, at: iso() };
  const recommended = skill.recommendation.level === null ? "no score" : levelLabel(skill.recommendation.level);
  log(
    a,
    user.name,
    input.decision === "confirmed" ? "AI score confirmed" : "AI score overridden",
    `${skill.name}: ${level === null ? "no score" : levelLabel(level)}${input.decision === "overridden" ? ` (AI recommended ${recommended}): ${reason}` : ""}`,
  );
  if (a.ai.skills.every((s) => s.review)) {
    a.ai.status = "reviewed";
    a.ai.reviewedAt = iso();
    log(a, user.name, "AI assessment confirmed", `All ${a.ai.skills.length} scores; ready for ${a.reviewer.name} to verify`);
  }
  save();
}

export function requestAdjustment(user: Person, id: string, request: string) {
  const a = own(user, id);
  if (!request.trim()) throw new CapabilityError("Say what you need.");
  a.adjustments.push({ request: request.trim().slice(0, 500), at: iso(), response: null });
  log(a, a.employeeName, "Adjustment requested", request.trim().slice(0, 500));
  save();
}

export function canDisagree(a: CapabilityAssessment, item: AssessmentItem, now = new Date()) {
  return !!a.releasedAt && !item.disagreement && verifiedLevel(item) !== null && now <= disagreeBy(a.releasedAt);
}

export function disagree(user: Person, id: string, skillId: string, reason: string) {
  const a = own(user, id);
  const item = itemOf(a, skillId);
  if (!a.releasedAt) throw new CapabilityError("Results have not been released yet.");
  if (item.disagreement) throw new CapabilityError("You have already asked for a second review of this skill.");
  if (!canDisagree(a, item)) throw new CapabilityError("The time to ask for a second review has passed.");
  if (reason.trim().length < 15) throw new CapabilityError("Explain why you disagree (at least 15 characters).");
  item.disagreement = { reason: reason.trim(), at: iso(), reviewer: null, outcome: null };
  log(a, a.employeeName, "Second review requested", `${item.name}: ${reason.trim()}`);
  save();
}

/* ── reviewers ─────────────────────────────────────────────────────────── */

export type DecisionInput = {
  decision: VerificationDecision;
  level?: number | null;
  feedback: string;
  /** The AI suggestion the reviewer started from, if any. */
  aiSuggestion?: { decision: VerificationDecision; level: number | null } | null;
};

function buildVerification(user: Person, a: CapabilityAssessment, item: AssessmentItem, input: DecisionInput, second = false): Verification {
  if (!input.feedback.trim()) throw new CapabilityError("Feedback is required with every decision.");
  let level: number | null = null;
  if (input.decision === "verified") {
    if (!hasRecentWorkEvidence(item)) {
      throw new CapabilityError("Verified needs at least one piece of evidence from the last 12 months.");
    }
    level = input.level ?? item.required;
    const top = Math.max(...frameworkLevels().map((l) => l.rank));
    if (!Number.isInteger(level) || level < item.required || level > top) {
      throw new CapabilityError(`Verified means Level ${item.required} or above.`);
    }
  } else if (input.decision === "not_verified") {
    if (input.level === null || input.level === undefined) throw new CapabilityError("Choose the level the evidence supports.");
    if (!Number.isInteger(input.level) || input.level < 0 || input.level >= item.required) {
      throw new CapabilityError(`Not verified means a level below the required Level ${item.required}.`);
    }
    level = input.level;
  }
  const verifyBy = db().cycles.find((c) => c.id === a.cycleId)?.verifyBy;
  const late = !second && !!verifyBy && today() > verifyBy;
  const aiSuggestion = input.aiSuggestion ? { decision: input.aiSuggestion.decision, level: input.aiSuggestion.level } : null;
  return { decision: input.decision, level, late, feedback: input.feedback.trim(), by: user.name, byUserId: user.id, at: iso(), aiSuggestion };
}

const describeDecision = (d: { decision: VerificationDecision; level: number | null }) =>
  d.decision === "more_evidence" ? "More evidence requested" : `${d.decision === "verified" ? "Verified" : "Not verified"}: ${levelLabel(d.level)}`;
const describe = (v: Verification) =>
  `${describeDecision(v)}${v.aiSuggestion ? ` (started from AI suggestion: ${describeDecision(v.aiSuggestion)})` : ""}`;

export function decide(user: Person, id: string, skillId: string, input: DecisionInput) {
  const a = db().assessments.find((x) => x.id === id && x.organisationId === user.organisationId);
  if (!a || a.reviewer.userId !== user.id) throw new CapabilityError("Only the assigned reviewer can decide.");
  if (isOwner(a, user)) throw new CapabilityError("You cannot review your own assessment.");
  if (!a.submittedAt) throw new CapabilityError("The employee has not submitted this self-assessment yet.");
  if (a.ai && a.ai.status !== "reviewed") throw new CapabilityError("Wait for the HRBP to confirm the AI assessment scores.");
  const item = itemOf(a, skillId);
  // After release, only a skill whose requested evidence has arrived can still be decided.
  if (a.releasedAt && item.verification) throw new CapabilityError("Results have been released. Changes go through a second review.");
  item.verification = buildVerification(user, a, item, input);
  log(a, user.name, input.decision === "more_evidence" ? "More evidence requested" : "Decision recorded", `${item.name} – ${describe(item.verification)}`);
  save();
}

/** Conflict of interest or an absent manager: an admin, or the reviewer, hands the assessment on. */
export function reassignReviewer(user: Person, id: string, newReviewerId: string, reason: string) {
  const a = db().assessments.find((x) => x.id === id && x.organisationId === user.organisationId);
  if (!a || (!isAdmin(user) && a.reviewer.userId !== user.id)) throw new CapabilityError("Only the reviewer or an HR Admin can change the reviewer.");
  if (a.releasedAt) throw new CapabilityError("Results have already been released.");
  if (!reason.trim()) throw new CapabilityError("Give a reason.");
  const next = reviewerOptions(a, [a.reviewer.userId]).find((u) => u.id === newReviewerId);
  if (!next) throw new CapabilityError("Choose another eligible reviewer.");
  log(a, user.name, "Reviewer changed", `${a.reviewer.name} → ${next.name}: ${reason.trim()}`);
  a.reviewer = { userId: next.id, name: next.name };
  save();
}

export function respondToAdjustment(user: Person, id: string, index: number, text: string) {
  const a = db().assessments.find((x) => x.id === id && x.organisationId === user.organisationId);
  if (!a || (!isAdmin(user) && a.reviewer.userId !== user.id)) throw new CapabilityError("You cannot answer this request.");
  const request = a.adjustments[index];
  if (!request || request.response) throw new CapabilityError("This request has already been answered.");
  if (!text.trim()) throw new CapabilityError("Write a response.");
  request.response = { text: text.trim(), by: user.name, at: iso() };
  log(a, user.name, "Adjustment answered", text.trim());
  save();
}

/* ── calibration, release and second review ────────────────────────────── */

export function recordCalibration(user: Person, cycleId: string, note: string) {
  requireAdmin(user);
  const cycle = db().cycles.find((c) => c.id === cycleId && c.organisationId === user.organisationId);
  if (!cycle) throw new CapabilityError("Cycle not found.");
  if (note.trim().length < 15) throw new CapabilityError("Say which decisions were compared and what was agreed (at least 15 characters).");
  cycle.calibration = { by: user.name, at: iso(), note: note.trim() };
  save();
}

/** Makes reviewed assessments final and visible to their employees. */
export function releaseResults(user: Person, cycleId: string): number {
  requireAdmin(user);
  const cycle = db().cycles.find((c) => c.id === cycleId && c.organisationId === user.organisationId);
  if (!cycle) throw new CapabilityError("Cycle not found.");
  if (!cycle.calibration) throw new CapabilityError("Record the calibration before releasing results.");
  // A skill still waiting for evidence does not hold the rest back; it is reported as not verified.
  const ready = db().assessments.filter((a) => a.cycleId === cycleId && a.submittedAt && !a.releasedAt && a.items.every((i) => i.verification) && a.items.some((i) => verifiedLevel(i) !== null));
  if (!ready.length) throw new CapabilityError("No assessment has a decision for every skill yet.");
  for (const a of ready) {
    a.releasedAt = iso();
    const m = capabilityMatch(a.items);
    log(a, user.name, "Results released", `${m.percent}% match, ${m.met} of ${m.total} skills met, ${m.counted} counted`);
  }
  save();
  return ready.length;
}

export function assignSecondReviewer(user: Person, id: string, skillId: string, reviewerId: string) {
  requireAdmin(user);
  const a = db().assessments.find((x) => x.id === id && x.organisationId === user.organisationId);
  if (!a) throw new CapabilityError("Assessment not found.");
  const item = itemOf(a, skillId);
  if (!item.disagreement || item.disagreement.outcome) throw new CapabilityError("There is no open disagreement for this skill.");
  const next = reviewerOptions(a, [item.verification!.byUserId]).find((u) => u.id === reviewerId);
  if (!next) throw new CapabilityError("The second reviewer must be a different, eligible person.");
  item.disagreement.reviewer = { userId: next.id, name: next.name };
  log(a, user.name, "Second reviewer assigned", `${item.name}: ${next.name}`);
  save();
}

export function decideSecondReview(user: Person, id: string, skillId: string, input: DecisionInput) {
  const a = db().assessments.find((x) => x.id === id && x.organisationId === user.organisationId);
  const item = a && itemOf(a, skillId);
  if (!a || !item?.disagreement?.reviewer || item.disagreement.reviewer.userId !== user.id) {
    throw new CapabilityError("Only the assigned second reviewer can decide.");
  }
  if (item.disagreement.outcome) throw new CapabilityError("This second review is finished.");
  if (input.decision === "more_evidence") throw new CapabilityError("A second review ends with a level.");
  const before = item.verification!.level;
  item.verification = buildVerification(user, a, item, input, true);
  item.disagreement.outcome = { changed: item.verification.level !== before, by: user.name, at: iso() };
  log(a, user.name, "Second review decided", `${item.name} – ${describe(item.verification)}${item.disagreement.outcome.changed ? "" : " (unchanged)"}`);
  save();
}
