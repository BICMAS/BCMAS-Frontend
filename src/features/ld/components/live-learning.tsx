"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { FormDialog } from "@/components/bcms/dialogs";
import { BcmsProblem, day, NativeSelect } from "@/components/bcms/parts";
import { Field } from "@/components/shared/field";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { bcmsGet, bcmsSend, type BcmsFailure } from "@/lib/bcms-client";
import { useBcms, useBcmsAction, useCan, type BcmsResource as Resource } from "@/lib/bcms-client/hooks";
import type { EmployeeList } from "@/lib/bcms-client/types";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/session-store";

import {
  RESOURCE_TYPE_LABEL,
  RESOURCE_TYPES,
  resourceMeta,
  resourceTags,
  STATUS_CHOICE_LABEL,
  statusChoices,
  trainingCompletion,
  trainingFormat,
  trainingStatus,
  type BcmsPlan,
  type BcmsPlanSummary,
  type BcmsResource,
  type BcmsTraining,
  type BcmsTrainingList,
  type BcmsTrainingStatus,
  type ResourceType,
} from "../services/live-learning";
import { LearningCatalogueScreen, type LibraryItem } from "./learning-catalogue-view";
import { TrainingPlanScreen, type PlanRow } from "./training-plan-view";

type Resources = { resources: BcmsResource[] };
type Plans = { plans: BcmsPlanSummary[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Waits for every resource; shows the first problem, with Try again reloading them all. */
function Waiting({ resources, rows = 5 }: { resources: Pick<Resource<unknown>, "error" | "reload">[]; rows?: number }) {
  const failed = resources.find((r) => r.error)?.error;
  if (failed) return <BcmsProblem error={failed} onRetry={() => resources.forEach((r) => r.reload())} />;
  return <LoadingSkeleton variant="table" rows={rows} />;
}

// ---------------------------------------------------------------------------------------------
// Learning and Development Library
// ---------------------------------------------------------------------------------------------

const EMPTY_ASSET = { title: "", type: "course" as ResourceType, provider: "", url: "", description: "", minutes: "" };

function RegisterAssetDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState(EMPTY_ASSET);
  const [tried, setTried] = useState(false);
  const { busy, run } = useBcmsAction();
  const set = (patch: Partial<typeof EMPTY_ASSET>) => setForm((f) => ({ ...f, ...patch }));
  const minutes = form.minutes.trim() ? Number(form.minutes) : null;
  const problems = {
    title: form.title.trim().length < 3 ? "Give the resource a title" : undefined,
    url: form.url.trim() && !/^https?:\/\/\S+$/i.test(form.url.trim()) ? "Use a full web address, starting with https://" : undefined,
    minutes: minutes !== null && (!Number.isInteger(minutes) || minutes < 1) ? "Enter whole minutes" : undefined,
  };
  const valid = !Object.values(problems).some(Boolean);

  return (
    <FormDialog
      title="Register Asset"
      description="Add a learning resource to your organisation's library."
      submitLabel="Register"
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!valid) return;
        void run(
          () =>
            bcmsSend("POST", "/learning/resources", {
              title: form.title.trim(),
              type: form.type,
              provider: form.provider.trim(),
              ...(form.url.trim() ? { url: form.url.trim() } : {}),
              description: form.description.trim(),
              ...(minutes ? { durationMinutes: minutes } : {}),
            }),
          "Resource registered",
        ).then((reply) => {
          if (reply.ok) onSaved();
        });
      }}
    >
      <Field label="Title" htmlFor="asset-title" error={tried ? problems.title : undefined}>
        <Input id="asset-title" value={form.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Type" htmlFor="asset-type">
          <NativeSelect id="asset-type" value={form.type} onChange={(e) => set({ type: e.target.value as ResourceType })}>
            {RESOURCE_TYPES.map((t) => (
              <option key={t} value={t}>
                {RESOURCE_TYPE_LABEL[t]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Provider" htmlFor="asset-provider">
          <Input id="asset-provider" value={form.provider} maxLength={120} onChange={(e) => set({ provider: e.target.value })} />
        </Field>
      </div>
      <Field label="Link" htmlFor="asset-url" error={tried ? problems.url : undefined}>
        <Input id="asset-url" type="url" placeholder="https://" value={form.url} onChange={(e) => set({ url: e.target.value })} />
      </Field>
      <Field label="Length in minutes" htmlFor="asset-minutes" error={tried ? problems.minutes : undefined}>
        <Input id="asset-minutes" type="number" min={1} value={form.minutes} onChange={(e) => set({ minutes: e.target.value })} />
      </Field>
      <Field label="Description" htmlFor="asset-description">
        <Textarea id="asset-description" rows={3} maxLength={4000} value={form.description} onChange={(e) => set({ description: e.target.value })} />
      </Field>
    </FormDialog>
  );
}

/** The organisation's learning resources from BCMS. Employees enrol themselves; learning managers register and sort resources. */
export function LiveLearningLibrary() {
  const canManage = useCan("learning.manage");
  const employeeId = useSessionStore((s) => s.liveUser?.employeeId ?? null);
  const resources = useBcms<Resources>("/learning/resources");
  const mine = useBcms<BcmsTrainingList>(employeeId ? "/training-plan?mine=true" : null);
  const [registering, setRegistering] = useState(false);
  const { busy, run } = useBcmsAction();

  if (!resources.data) return <Waiting resources={[resources]} />;

  const enrolled = new Set((mine.data?.training ?? []).filter((t) => t.status !== "cancelled").map((t) => t.resource?.id));
  const items: LibraryItem[] = resources.data.resources.map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description,
    provider: r.provider || "—",
    category: r.type,
    tags: resourceTags(r),
    skills: r.skills.flatMap((s) => (s.name ? [s.name] : [])),
    meta: resourceMeta(r),
    href: r.url,
    // Enrolling adds the resource to the employee's own training, so it needs their employee record.
    action: !employeeId
      ? null
      : enrolled.has(r.id)
        ? { label: "Enrolled", disabled: true, onClick: () => undefined }
        : {
            label: "Enrol",
            disabled: busy || !mine.data,
            onClick: () =>
              void run(() => bcmsSend("POST", "/training-plan", { employeeId, resourceId: r.id }), `Enrolled in ${r.title}`).then((reply) => {
                if (reply.ok) mine.reload();
              }),
          },
  }));

  return (
    <LearningCatalogueScreen
      categories={RESOURCE_TYPES.map((id) => ({ id, label: RESOURCE_TYPE_LABEL[id] }))}
      items={items}
      canEdit={canManage}
      onCategoryChange={(item, type) =>
        void run(() => bcmsSend("PATCH", `/learning/resources/${item.id}`, { type }), `${item.title} moved to ${RESOURCE_TYPE_LABEL[type as ResourceType]}`).then(() =>
          resources.reload(),
        )
      }
      onRegister={canManage ? () => setRegistering(true) : undefined}
    >
      {registering ? (
        <RegisterAssetDialog
          onClose={() => setRegistering(false)}
          onSaved={() => {
            setRegistering(false);
            resources.reload();
          }}
        />
      ) : null}
    </LearningCatalogueScreen>
  );
}

// ---------------------------------------------------------------------------------------------
// Training Plan
// ---------------------------------------------------------------------------------------------

function AllocateDialog({
  employees,
  employeeId: initialEmployee,
  onClose,
  onSaved,
}: {
  employees: BcmsPlanSummary["employee"][];
  employeeId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const library = useBcms<Resources>("/learning/resources");
  const [employeeId, setEmployeeId] = useState(initialEmployee);
  const [resourceId, setResourceId] = useState("");
  const [title, setTitle] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [tried, setTried] = useState(false);
  const { busy, run } = useBcmsAction();
  const problems = {
    employee: employeeId ? undefined : "Choose the employee",
    title: !resourceId && title.trim().length < 3 ? "Choose a resource or give the training a title" : undefined,
  };

  return (
    <FormDialog
      title="Allocate Training"
      description="The employee is told about it in their notifications."
      submitLabel="Allocate"
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problems.employee || problems.title) return;
        void run(
          () =>
            bcmsSend("POST", "/training-plan", {
              employeeId,
              ...(resourceId ? { resourceId } : { title: title.trim() }),
              ...(dueDate ? { dueDate } : {}),
              ...(notes.trim() ? { notes: notes.trim() } : {}),
            }),
          "Training allocated",
        ).then((reply) => {
          if (reply.ok) onSaved();
        });
      }}
    >
      <Field label="Employee" htmlFor="allocate-employee" error={tried ? problems.employee : undefined}>
        <NativeSelect id="allocate-employee" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">Choose an employee</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Learning resource" htmlFor="allocate-resource">
        <NativeSelect id="allocate-resource" value={resourceId} onChange={(e) => setResourceId(e.target.value)} disabled={!library.data}>
          <option value="">Other training (give it a title)</option>
          {(library.data?.resources ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.title}
            </option>
          ))}
        </NativeSelect>
      </Field>
      {resourceId ? null : (
        <Field label="Training title" htmlFor="allocate-title" error={tried ? problems.title : undefined}>
          <Input id="allocate-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </Field>
      )}
      <Field label="Due date" htmlFor="allocate-due">
        <Input id="allocate-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </Field>
      <Field label="Notes" htmlFor="allocate-notes">
        <Textarea id="allocate-notes" rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

function StatusPicker({ training, onSaved }: { training: BcmsTraining; onSaved: () => void }) {
  const { busy, run } = useBcmsAction();
  const choices = statusChoices(training);
  if (!choices.length) return null;
  const options = choices.includes(training.status) ? choices : [training.status, ...choices];
  return (
    <NativeSelect
      aria-label={`Status of ${training.title} for ${training.employee.name}`}
      className="mt-2 h-8 text-xs"
      value={training.status}
      disabled={busy}
      onChange={(e) =>
        void run(() => bcmsSend("PATCH", `/training-plan/${training.id}`, { status: e.target.value as BcmsTrainingStatus }), "Status updated").then(onSaved)
      }
    >
      {options.map((s) => (
        <option key={s} value={s}>
          {STATUS_CHOICE_LABEL[s]}
        </option>
      ))}
    </NativeSelect>
  );
}

/** Training allocated in BCMS, and employees with gaps that have none yet. */
export function LiveTrainingPlan() {
  const portal = useSessionStore((s) => s.user.portal);
  const canAllocate = useCan("learning.manage") || portal === "line_manager";
  const canListEmployees = useSessionStore((s) => s.liveUser?.permissions?.includes("employees.view") ?? false);
  const training = useBcms<BcmsTrainingList>("/training-plan");
  const plans = useBcms<Plans>("/development-plans");
  const directory = useBcms<EmployeeList>(canListEmployees ? "/employees?pageSize=200" : null);
  const [allocating, setAllocating] = useState<string | null>(null);

  if (!training.data || !plans.data) return <Waiting resources={[training, plans]} />;

  const people = new Map(plans.data.plans.map((p) => [p.employee.id, p.employee]));
  const codes = new Map((directory.data?.employees ?? []).map((e) => [e.id, e.employeeCode]));
  const reload = () => {
    training.reload();
    plans.reload();
  };
  const person = (id: string, name: string) => ({
    employeeName: name,
    employeeId: codes.get(id) ?? "—",
    department: people.get(id)?.department?.name ?? "—",
    jobRole: people.get(id)?.jobRole?.title ?? "—",
  });

  const allocated: PlanRow[] = training.data.training.map((t) => ({
    id: t.id,
    ...person(t.employee.id, t.employee.name),
    skillGap: t.skill?.name ?? "—",
    requiredProficiency: null,
    currentProficiency: null,
    intervention: t.title,
    format: trainingFormat(t),
    provider: t.resource?.provider || null,
    startDate: t.startedAt ? day(t.startedAt) : null,
    completionDate: trainingCompletion(t),
    status: trainingStatus(t),
    statusControl: <StatusPicker training={t} onSaved={reload} />,
  }));
  const withOpenTraining = new Set(training.data.training.filter((t) => t.status === "assigned" || t.status === "in_progress").map((t) => t.employee.id));
  const awaiting: PlanRow[] = plans.data.plans
    .filter((p) => p.gaps > 0 && !withOpenTraining.has(p.employee.id))
    .map((p) => ({
      id: `gaps-${p.employee.id}`,
      ...person(p.employee.id, p.employee.name),
      skillGap: p.gaps === 1 ? "1 skill gap" : `${p.gaps} skill gaps`,
      requiredProficiency: null,
      currentProficiency: null,
      intervention: null,
      format: null,
      provider: null,
      startDate: null,
      completionDate: null,
      status: null,
      ...(canAllocate ? { onAllocate: () => setAllocating(p.employee.id) } : {}),
    }));

  return (
    <>
      <TrainingPlanScreen
        rows={[...allocated, ...awaiting]}
        actions={
          canAllocate ? (
            <Button type="button" variant="secondary" onClick={() => setAllocating("")}>
              Allocate Training
            </Button>
          ) : null
        }
      />
      {allocating !== null ? (
        <AllocateDialog
          employees={plans.data.plans.map((p) => p.employee)}
          employeeId={allocating}
          onClose={() => setAllocating(null)}
          onSaved={() => {
            setAllocating(null);
            reload();
          }}
        />
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// One employee's development plan (/growth/<employee id>)
// ---------------------------------------------------------------------------------------------

const lvl = (value: number | null) => (value == null ? "—" : `L${value}`);

export function LiveDevelopmentPlan({ employeeId }: { employeeId: string }) {
  const valid = UUID.test(employeeId);
  const resource = useBcms<{ plan: BcmsPlan }>(valid ? `/development-plans/${employeeId}` : null);
  if (!valid || resource.error?.status === 404) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-500">This growth pathway is not in the current plans.</p>
        <Link href="/ld" className="text-sm font-bold text-navy">
          Back to Growth Dashboard
        </Link>
      </div>
    );
  }
  if (!resource.data) return <Waiting resources={[resource]} />;
  const { plan } = resource.data;
  const role = [plan.employee.jobRole?.title, plan.employee.department?.name].filter(Boolean).join(" · ");

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        breadcrumbs={<p className="text-[11px] font-bold tracking-[0.1em] text-slate-400 uppercase">{plan.employee.name}</p>}
        title="Development Plan"
        description={`${role ? `${role}. ` : ""}Capability match ${plan.score === null ? "not known yet" : `${plan.score}%`}.`}
      />
      <ol className="space-y-4">
        <li className="rounded-2xl border border-border-slate bg-white p-5">
          <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">1. Identified Skill Gaps</p>
          {plan.priorities.length ? (
            <ul className="mt-2 space-y-1 text-sm text-navy">
              {plan.priorities.map((p) => (
                <li key={p.skillKey}>
                  <span className="font-bold">{p.name}</span>: verified {lvl(p.verifiedLevel)}, required {lvl(p.requiredLevel)}. {p.reason}.
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-slate-500">No skill gaps in verified results.</p>
          )}
        </li>
        <li className="rounded-2xl border border-border-slate bg-white p-5">
          <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">2. Development Objectives</p>
          {plan.goals.length ? (
            <ul className="mt-2 space-y-1 text-sm text-navy">
              {plan.goals.map((g) => (
                <li key={g.id}>
                  {g.title} · {g.status === "completed" ? "Completed" : `${g.progress}%`}
                  {g.dueDate && g.status === "active" ? ` · due ${day(g.dueDate)}` : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-slate-500">No development goals yet.</p>
          )}
        </li>
        <li className="rounded-2xl border border-border-slate bg-white p-5">
          <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">3. Recommended Learning</p>
          {plan.suggestedResources.length ? (
            <ul className="mt-2 space-y-2">
              {plan.suggestedResources.map((r) => (
                <li key={r.id}>
                  <Link href="/learning" className="block text-sm font-bold text-navy">
                    {r.title}
                  </Link>
                  <p className="text-xs text-slate-500">{[RESOURCE_TYPE_LABEL[r.type], r.provider, resourceMeta(r)].filter(Boolean).join(" · ")}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-slate-500">No library resources match these gaps yet.</p>
          )}
        </li>
        <li className="rounded-2xl border border-border-slate bg-white p-5">
          <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">4. Allocated Training</p>
          {plan.training.length ? (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-navy">
              {plan.training.map((t) => (
                <li key={t.id}>
                  {t.title} · {trainingStatus(t)}
                  {trainingCompletion(t) ? ` · ${trainingCompletion(t)}` : ""}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm text-slate-500">No training allocated yet.</p>
          )}
        </li>
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Team Development Matrix
// ---------------------------------------------------------------------------------------------

/** How many people the matrix shows: each needs its own plan from BCMS. */
const MATRIX_LIMIT = 30;
const MATRIX_SKILLS = 6;

function cellClass(skill: BcmsPlan["skills"][number] | undefined) {
  if (!skill || skill.gap === null) return "bg-slate-100 text-slate-500";
  if (skill.gap <= 0) return "bg-green-100 text-green-700";
  if (skill.gap === 1) return "bg-amber-100 text-amber-700";
  return "bg-red-100 text-red-700";
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** Each person's plan, for the matrix's skill columns. */
function usePlans(ids: string[]) {
  const key = ids.join(",");
  const [version, setVersion] = useState(0);
  const [state, setState] = useState<{ key: string; version: number; plans: BcmsPlan[]; error: BcmsFailure | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let current = true;
    void Promise.all(key.split(",").map((id) => bcmsGet<{ plan: BcmsPlan }>(`/development-plans/${id}`))).then((replies) => {
      if (!current) return;
      const failed = replies.find((r): r is BcmsFailure => !r.ok) ?? null;
      setState({ key, version, plans: replies.flatMap((r) => (r.ok ? [r.data.plan] : [])), error: failed });
    });
    return () => {
      current = false;
    };
  }, [key, version]);
  const settled = state?.key === key && state.version === version ? state : null;
  return {
    plans: !key ? [] : (settled?.plans ?? null),
    error: settled?.error ?? null,
    reload: () => setVersion((v) => v + 1),
  };
}

export function LiveTeamMatrix() {
  const list = useBcms<Plans>("/development-plans");
  const [department, setDepartment] = useState("all");
  const [role, setRole] = useState("all");
  const all = list.data?.plans ?? [];
  const departments = [...new Set(all.map((p) => p.employee.department?.name).filter((d): d is string => Boolean(d)))].sort();
  const roles = [...new Set(all.map((p) => p.employee.jobRole?.title).filter((r): r is string => Boolean(r)))].sort();
  const shown = all
    .filter((p) => (department === "all" || p.employee.department?.name === department) && (role === "all" || p.employee.jobRole?.title === role))
    .slice(0, MATRIX_LIMIT);
  const details = usePlans(list.data ? shown.map((p) => p.employee.id) : []);

  if (!list.data) return <Waiting resources={[list]} />;

  const plans = details.plans ?? [];
  // The skills with the most people below the required level come first.
  const counts = new Map<string, { name: string; gaps: number }>();
  for (const plan of plans) {
    for (const s of plan.skills) {
      const entry = counts.get(s.skillKey) ?? { name: s.name, gaps: 0 };
      if ((s.gap ?? 0) > 0) entry.gaps += 1;
      counts.set(s.skillKey, entry);
    }
  }
  const skills = [...counts.entries()].sort((a, b) => b[1].gaps - a[1].gaps || a[1].name.localeCompare(b[1].name)).slice(0, MATRIX_SKILLS);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PageHeader
        breadcrumbs={<p className="text-[11px] font-bold tracking-[0.1em] text-slate-400 uppercase">Growth Hub / Team Matrix</p>}
        title="Team Development Matrix"
        description="Map skill gaps across your entire department and assign learning pathways in bulk to accelerate capability growth."
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <select
            className="rounded-lg border border-border-slate bg-white px-3 py-2 text-xs font-bold text-navy"
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
            aria-label="Department"
          >
            <option value="all">All departments</option>
            {departments.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
          <select
            className="rounded-lg border border-border-slate bg-white px-3 py-2 text-xs font-bold text-navy"
            value={role}
            onChange={(event) => setRole(event.target.value)}
            aria-label="Role"
          >
            <option value="all">All roles</option>
            {roles.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </div>
        <div className="flex gap-4 text-[10px] font-bold tracking-widest text-slate-400 uppercase">
          <span className="text-red-600">Critical Gap</span>
          <span className="text-green-deep">Target Met</span>
        </div>
      </div>

      {details.error ? (
        <BcmsProblem error={details.error} onRetry={details.reload} />
      ) : details.plans === null ? (
        <LoadingSkeleton variant="table" rows={4} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border-slate bg-white shadow-sm">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-[10px] font-bold tracking-widest text-navy uppercase">
                <th className="px-4 py-4">Employees</th>
                {skills.map(([key, s]) => (
                  <th key={key} className="px-4 py-4">
                    {s.name}
                  </th>
                ))}
                <th className="px-4 py-4">Readiness</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((plan) => {
                const bySkill = new Map(plan.skills.map((s) => [s.skillKey, s]));
                return (
                  <tr key={plan.employee.id} className="border-t border-border-slate">
                    <td className="px-4 py-4">
                      <Link href={`/growth/${plan.employee.id}`} className="flex items-center gap-3 font-bold text-navy">
                        <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-slate-100 text-[10px] text-slate-500">
                          {initials(plan.employee.name)}
                        </span>
                        {plan.employee.name}
                      </Link>
                    </td>
                    {skills.map(([key]) => {
                      const s = bySkill.get(key);
                      return (
                        <td key={key} className="px-4 py-4">
                          <span className={cn("rounded px-2 py-0.5 text-[10px] font-bold", cellClass(s))}>{lvl(s?.verifiedLevel ?? s?.selfAssessedLevel ?? null)}</span>
                        </td>
                      );
                    })}
                    <td className="px-4 py-4 font-bold text-navy">{plan.score === null ? "—" : `${plan.score}%`}</td>
                  </tr>
                );
              })}
              {plans.length === 0 ? (
                <tr>
                  <td colSpan={skills.length + 2} className="px-4 py-10 text-center text-sm text-slate-500">
                    No one to show for these filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
