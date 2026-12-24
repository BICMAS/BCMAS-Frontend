"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CalendarPlusIcon, PlusIcon } from "lucide-react";

import { FormDialog, TextDialog } from "@/components/bcms/dialogs";
import { BcmsProblem, day, LevelSelect, Loaded, NativeSelect, Panel } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { Field } from "@/components/shared/field";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { StatCard } from "@/components/shared/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDepartments } from "@/features/employees/components/live-employee-form";
import { bcmsSend, query } from "@/lib/bcms-client";
import { useBcms, useBcmsAction, useCan } from "@/lib/bcms-client/hooks";
import type { AssessmentSummary, Cycle } from "@/lib/bcms-client/types";

import { AssessmentTable } from "./live-assessment-lists";

const STATUS = { scheduled: ["Scheduled", "secondary"], active: ["Active", "success"], completed: ["Completed", "info"] } as const;
export const CycleBadge = ({ status }: { status: Cycle["status"] }) => <Badge variant={STATUS[status][1]}>{STATUS[status][0]}</Badge>;
const scopeName = (cycle: Cycle) => (typeof cycle.scope === "string" ? cycle.scope : cycle.scope.name);

/** Capability assessment cycles (GET /assessment-cycles). */
export function LiveCycles() {
  const router = useRouter();
  const canManage = useCan("assessments.manage");
  const [status, setStatus] = useState("");
  const [year, setYear] = useState("");
  const [dialog, setDialog] = useState<"create" | "schedule" | null>(null);
  const list = useBcms<{ cycles: Cycle[] }>(`/assessment-cycles${query({ status, year: /^\d{4}$/.test(year) ? year : "" })}`);
  const columns: DataTableColumn<Cycle>[] = [
    {
      id: "name",
      header: "Cycle",
      cell: (c) => (
        <Link href={`/assessments/${c.id}`} className="font-bold text-navy hover:underline" onClick={(e) => e.stopPropagation()}>
          {c.name}
        </Link>
      ),
    },
    { id: "scope", header: "Who", cell: scopeName },
    { id: "period", header: "Period", cell: (c) => c.period },
    { id: "ends", header: "Self-assessment ends", cell: (c) => day(c.endsOn) },
    { id: "verify", header: "Verify by", cell: (c) => day(c.verifyBy ?? c.verificationDeadline) },
    { id: "people", header: "People", cell: (c) => c.assessmentCount },
    { id: "status", header: "Status", cell: (c) => <CycleBadge status={c.status} /> },
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Assessment Cycles"
        description="When people rate their skills and reviewers decide."
        actions={
          canManage ? (
            <>
              <Button type="button" variant="secondary" onClick={() => setDialog("schedule")}>
                <CalendarPlusIcon aria-hidden /> Schedule a year
              </Button>
              <Button type="button" onClick={() => setDialog("create")}>
                <PlusIcon aria-hidden /> New cycle
              </Button>
            </>
          ) : null
        }
      />
      <div className="flex flex-col gap-3 rounded-xl border border-border-slate bg-white p-4 sm:flex-row">
        <NativeSelect aria-label="Status" className="sm:w-56" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Any status</option>
          <option value="scheduled">Scheduled</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
        </NativeSelect>
        <Input aria-label="Year" className="sm:w-32" inputMode="numeric" maxLength={4} placeholder="Any year" value={year} onChange={(e) => setYear(e.target.value)} />
      </div>
      {list.error ? (
        <BcmsProblem error={list.error} onRetry={list.reload} />
      ) : list.data ? (
        <DataTable columns={columns} data={list.data.cycles} emptyMessage="No cycles yet." onRowClick={(c) => router.push(`/assessments/${c.id}`)} />
      ) : (
        <LoadingSkeleton variant="table" rows={4} />
      )}
      {dialog ? (
        <NewCycleDialog
          mode={dialog}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            list.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function NewCycleDialog({ mode, onClose, onDone }: { mode: "create" | "schedule"; onClose: () => void; onDone: () => void }) {
  const departments = useDepartments();
  const { busy, run } = useBcmsAction();
  const [form, setForm] = useState({ name: "", scope: "all", year: String(new Date().getFullYear()), cyclesPerYear: 2, number: 1 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const single = mode === "create";
  async function submit() {
    const problems: Record<string, string> = {};
    const year = Number(form.year);
    if (single && form.name.trim().length < 3) problems.name = "Use at least 3 characters";
    if (!Number.isInteger(year) || year < 2020 || year > 2100) problems.year = "Enter a year";
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const shared = { scope: form.scope, year, cyclesPerYear: form.cyclesPerYear };
    const reply = single
      ? await run(() => bcmsSend("POST", "/assessment-cycles", { ...shared, name: form.name.trim(), number: form.number }), "Cycle created")
      : await run(
          () => bcmsSend<{ created: number }>("POST", "/assessment-cycles/schedule", shared),
          ({ created }) => (created ? `${created} ${created === 1 ? "cycle" : "cycles"} scheduled` : "Every cycle of that year already exists"),
        );
    if (reply.ok) onDone();
    else setErrors(reply.fields);
  }
  return (
    <FormDialog
      title={single ? "New cycle" : "Schedule a year"}
      description={single ? "It starts as scheduled. Activate it when you are ready." : "Creates the cycles of the year that do not exist yet."}
      submitLabel={single ? "Create" : "Schedule"}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      {single ? (
        <Field label="Name" htmlFor="cycle-name" error={errors.name}>
          <Input id="cycle-name" value={form.name} maxLength={120} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
        </Field>
      ) : null}
      <Field label="Who" htmlFor="cycle-scope" error={errors.scope}>
        <NativeSelect id="cycle-scope" value={form.scope} onChange={(e) => setForm((f) => ({ ...f, scope: e.target.value }))}>
          <option value="all">Entire organisation</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.label}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Year" htmlFor="cycle-year" error={errors.year}>
          <Input id="cycle-year" type="number" value={form.year} onChange={(e) => setForm((f) => ({ ...f, year: e.target.value }))} />
        </Field>
        <Field label="Cycles a year" htmlFor="cycle-count">
          <NativeSelect id="cycle-count" value={form.cyclesPerYear} onChange={(e) => setForm((f) => ({ ...f, cyclesPerYear: Number(e.target.value), number: Math.min(f.number, Number(e.target.value)) }))}>
            {[1, 2, 3, 4].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </NativeSelect>
        </Field>
        {single ? (
          <Field label="Which one" htmlFor="cycle-number" error={errors.number}>
            <NativeSelect id="cycle-number" value={form.number} onChange={(e) => setForm((f) => ({ ...f, number: Number(e.target.value) }))}>
              {Array.from({ length: form.cyclesPerYear }, (_, i) => (
                <option key={i}>{i + 1}</option>
              ))}
            </NativeSelect>
          </Field>
        ) : null}
      </div>
    </FormDialog>
  );
}

type NotIncluded = { name: string; reason: string };

function ReasonList({ title, description, people }: { title: string; description?: string; people: NotIncluded[] }) {
  if (!people.length) return null;
  return (
    <Panel title={`${title} (${people.length})`} description={description}>
      <ul className="max-h-72 divide-y divide-border-slate overflow-y-auto text-sm">
        {people.map((p, i) => (
          <li key={i} className="flex justify-between gap-4 py-2">
            <span className="font-bold text-navy">{p.name}</span>
            <span className="text-right text-slate-500">{p.reason}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** One cycle: activate it, follow its assessments, calibrate, release the results and close it. */
export function LiveCycle({ cycleId }: { cycleId: string }) {
  const resource = useBcms<{ cycle: Cycle }>(`/assessment-cycles/${cycleId}`);
  return <Loaded resource={resource}>{({ cycle }) => <CycleDetail cycle={cycle} reload={resource.reload} />}</Loaded>;
}

function CycleDetail({ cycle, reload }: { cycle: Cycle; reload: () => void }) {
  const canManage = useCan("assessments.manage");
  const { busy, run } = useBcmsAction();
  const [dialog, setDialog] = useState<"activate" | "calibrate" | "release" | "close" | null>(null);
  const [skipped, setSkipped] = useState<NotIncluded[]>([]);
  const list = useBcms<{ assessments: AssessmentSummary[] }>(cycle.status === "scheduled" ? null : `/assessment-cycles/${cycle.id}/assessments`);
  const path = `/assessment-cycles/${cycle.id}`;
  const all = list.data?.assessments ?? [];
  const submitted = all.filter((a) => a.submittedAt).length;
  const released = all.filter((a) => a.releasedAt).length;
  const refresh = () => {
    setDialog(null);
    reload();
    list.reload();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={cycle.name}
        description={`${scopeName(cycle)} · ${cycle.period}`}
        breadcrumbs={
          <Link href="/assessments/cycles" className="text-sm text-slate-500 hover:underline">
            Assessment Cycles
          </Link>
        }
        actions={
          <>
            <CycleBadge status={cycle.status} />
            {canManage && cycle.status === "scheduled" ? (
              <Button type="button" onClick={() => setDialog("activate")}>
                Activate
              </Button>
            ) : null}
            {canManage && cycle.status === "active" ? (
              <>
                <Button type="button" variant="secondary" onClick={() => setDialog("calibrate")}>
                  {cycle.calibration ? "Edit calibration note" : "Record calibration"}
                </Button>
                <Button type="button" variant="secondary" disabled={!cycle.calibration} title={cycle.calibration ? undefined : "Record the calibration note first"} onClick={() => setDialog("release")}>
                  Release results
                </Button>
                <Button type="button" variant="destructive" onClick={() => setDialog("close")}>
                  Close cycle
                </Button>
              </>
            ) : null}
          </>
        }
      />
      {cycle.status === "scheduled" ? (
        <p className="rounded-xl border border-border-slate bg-white p-6 text-sm text-slate-600">
          Activating opens an assessment for everyone in scope whose job role mapping is confirmed, whose role has an approved skills profile, and whose line manager can sign in.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="People" value={String(cycle.assessmentCount)} />
            <StatCard label="Submitted" value={list.data ? String(submitted) : "…"} />
            <StatCard label="Released" value={list.data ? String(released) : "…"} />
            <StatCard label="Not included" value={String(cycle.excluded?.length ?? 0)} />
          </div>
          <Panel title="Dates">
            <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-4">
              {[
                ["Starts", day(cycle.startsOn)],
                ["Self-assessment ends", day(cycle.endsOn)],
                ["Verify by", day(cycle.verifyBy)],
                ["Evidence needed from", cycle.evidenceRequiredFrom ? `Level ${cycle.evidenceRequiredFrom}` : "Never"],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-slate-500">{label}</dt>
                  <dd className="font-bold text-navy">{value}</dd>
                </div>
              ))}
            </dl>
            {cycle.calibration ? (
              <p className="mt-4 text-sm text-slate-600">
                <strong>Calibration ({day(cycle.calibration.at)}):</strong> {cycle.calibration.note}
              </p>
            ) : null}
          </Panel>
          <ReasonList title="Not released" description="Release again once these are ready." people={skipped} />
          <Panel title="Assessments">{list.error ? <BcmsProblem error={list.error} onRetry={list.reload} /> : list.data ? <AssessmentTable assessments={all} /> : <LoadingSkeleton variant="table" rows={4} />}</Panel>
          <ReasonList title="Not included" description="These people were in scope but could not be assessed." people={cycle.excluded ?? []} />
        </>
      )}

      {dialog === "activate" ? <ActivateDialog cycle={cycle} onClose={() => setDialog(null)} onDone={refresh} /> : null}
      {dialog === "calibrate" ? (
        <TextDialog
          title="Calibration note"
          description="Record how reviewers' decisions were compared, before results are released."
          label="Note"
          submitLabel="Save note"
          minLength={15}
          maxLength={5000}
          initial={cycle.calibration?.note ?? ""}
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={(note) => void run(() => bcmsSend("POST", `${path}/calibration`, { note }), "Calibration recorded").then((reply) => reply.ok && refresh())}
        />
      ) : null}
      {dialog === "release" ? (
        <FormDialog
          title="Release results?"
          description="Employees see the results of every assessment that is fully decided. This cannot be undone. Unfinished ones are left for later."
          submitLabel="Release"
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={() =>
            void run(
              () => bcmsSend<{ released: number; skipped: NotIncluded[] }>("POST", `${path}/release`),
              (r) => `${r.released} released${r.skipped.length ? `, ${r.skipped.length} not ready` : ""}`,
            ).then((reply) => {
              if (!reply.ok) return;
              setSkipped(reply.data.skipped);
              refresh();
            })
          }
        />
      ) : null}
      {dialog === "close" ? (
        <FormDialog
          title="Close this cycle?"
          description={submitted < all.length ? `${all.length - submitted} people have not submitted and will no longer be able to.` : "Nobody can change these assessments afterwards."}
          submitLabel="Close cycle"
          destructive
          busy={busy}
          onClose={() => setDialog(null)}
          onSubmit={() => void run(() => bcmsSend("POST", `${path}/close`), "Cycle closed").then((reply) => reply.ok && refresh())}
        />
      ) : null}
    </div>
  );
}

function ActivateDialog({ cycle, onClose, onDone }: { cycle: Cycle; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useBcmsAction();
  const [form, setForm] = useState({ startsOn: "", endsOn: "", verifyBy: cycle.verificationDeadline ?? "" });
  const [evidenceFrom, setEvidenceFrom] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [nobody, setNobody] = useState<NotIncluded[]>([]);
  async function submit() {
    const { startsOn, endsOn, verifyBy } = form;
    if (!startsOn || !endsOn || !verifyBy) return setProblem("Choose all three dates.");
    if (startsOn > endsOn || endsOn > verifyBy) return setProblem("The dates must run in order.");
    setProblem(null);
    const reply = await run(
      () => bcmsSend<{ assessed: number; excluded: NotIncluded[] }>("POST", `/assessment-cycles/${cycle.id}/activate`, { ...form, evidenceRequiredFrom: evidenceFrom }),
      (r) => `Activated for ${r.assessed} ${r.assessed === 1 ? "person" : "people"}${r.excluded.length ? `; ${r.excluded.length} not included` : ""}`,
    );
    if (reply.ok) onDone();
    else setNobody((reply.details as { excluded?: NotIncluded[] } | null)?.excluded ?? []);
  }
  return (
    <FormDialog wide title={`Activate ${cycle.name}`} description="Opens an assessment for everyone who is ready." submitLabel="Activate" busy={busy} onClose={onClose} onSubmit={() => void submit()}>
      <div className="grid gap-4 sm:grid-cols-3">
        {(
          [
            ["startsOn", "Starts"],
            ["endsOn", "Self-assessment ends"],
            ["verifyBy", "Reviewers decide by"],
          ] as const
        ).map(([key, label]) => (
          <Field key={key} label={label} htmlFor={`cycle-${key}`}>
            <Input id={`cycle-${key}`} type="date" value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
          </Field>
        ))}
      </div>
      <Field label="Evidence needed from" htmlFor="cycle-evidence" hint="People who rate themselves at this level or above must add evidence.">
        <LevelSelect id="cycle-evidence" value={evidenceFrom} onChange={setEvidenceFrom} placeholder="Never required" />
      </Field>
      {problem ? (
        <p role="alert" className="text-sm text-error">
          {problem}
        </p>
      ) : null}
      <ReasonList title="Nobody can be assessed yet" people={nobody} />
    </FormDialog>
  );
}
