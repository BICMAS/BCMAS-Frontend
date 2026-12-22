"use client";

import { SendIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/bcms/dialogs";
import { NativeSelect } from "@/components/bcms/parts";
import { Field } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { BcmsOrgAssessment } from "@/features/assessment-library/services/live-library";
import { EmployeePicker } from "@/features/employees/components/live-employee-form";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcms, useBcmsAction } from "@/lib/bcms-client/hooks";

/** What BCMS answers when an assessment is given (POST /talent/assessments). */
type GiveReply = { assessments: { id: string }[]; skipped: { employeeId: string; name: string | null; reason: string }[] };
type Person = { id: string; name: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** HR gives an approved assessment from the library to employees, to take on the AI Talent Assessment page. */
export function GiveAssessmentButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <SendIcon aria-hidden /> Give to Employees
      </Button>
      {open ? <GiveAssessmentDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function GiveAssessmentDialog({ onClose }: { onClose: () => void }) {
  const library = useBcms<{ assessments: BcmsOrgAssessment[] }>("/org-assessments?status=approved");
  const { busy, run } = useBcmsAction();
  const [assessmentId, setAssessmentId] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [type, setType] = useState<"development" | "promotion">("development");
  const [dueAt, setDueAt] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<GiveReply["skipped"]>([]);

  async function submit() {
    const problems: Record<string, string> = {};
    if (!assessmentId) problems.orgAssessmentId = "Choose an assessment";
    if (!people.length) problems.employeeIds = "Add at least one employee";
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const reply = await run(() =>
      bcmsSend<GiveReply>("POST", "/talent/assessments", {
        orgAssessmentId: assessmentId,
        employeeIds: people.map((p) => p.id),
        type,
        dueAt: dueAt || null,
      }),
    );
    if (!reply.ok) return setErrors(reply.fields);
    const { assessments, skipped } = reply.data;
    if (assessments.length) toast.success(`Given to ${plural(assessments.length, "employee")}`);
    if (!skipped.length) return onClose();
    // Keep the dialog open to say who could not be given it, and why.
    setSkipped(skipped);
    setPeople((current) => current.filter((p) => skipped.some((s) => s.employeeId === p.id)));
  }

  const approved = library.data?.assessments ?? [];
  return (
    <FormDialog
      title="Give an assessment to employees"
      description="They take it on the AI Talent Assessment page. Each person is assessed against the skills of their job role."
      submitLabel="Give Assessment"
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <Field label="Assessment" htmlFor="give-assessment" error={errors.orgAssessmentId ?? library.error?.message}>
        <NativeSelect id="give-assessment" value={assessmentId} disabled={!library.data} onChange={(e) => setAssessmentId(e.target.value)}>
          <option value="">{library.loading ? "Loading…" : approved.length ? "Choose an approved assessment" : "No approved assessments yet"}</option>
          {approved.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Employees" htmlFor="give-employee" error={errors.employeeIds}>
        <EmployeePicker
          id="give-employee"
          label="Add employee"
          value={null}
          onChange={(person) => person && setPeople((current) => (current.some((p) => p.id === person.id) ? current : [...current, person]))}
        />
        {people.length ? (
          <ul className="mt-2 flex flex-wrap gap-2" aria-label="Chosen employees">
            {people.map((p) => (
              <li key={p.id} className="flex items-center gap-1 rounded-full bg-slate-100 py-1 pr-1 pl-3 text-xs font-semibold text-navy">
                {p.name}
                <Button type="button" variant="ghost" size="icon-sm" className="size-6" aria-label={`Remove ${p.name}`} onClick={() => setPeople((current) => current.filter((x) => x.id !== p.id))}>
                  <XIcon aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Purpose" htmlFor="give-type">
          <NativeSelect id="give-type" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
            <option value="development">Development</option>
            <option value="promotion">Promotion</option>
          </NativeSelect>
        </Field>
        <Field label="Due date (optional)" htmlFor="give-due" error={errors.dueAt}>
          <Input id="give-due" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
        </Field>
      </div>
      {skipped.length ? (
        <div role="status" className="rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground">
          <p className="font-bold">Not given to {plural(skipped.length, "employee")}:</p>
          <ul className="mt-1 list-disc pl-5">
            {skipped.map((s) => (
              <li key={s.employeeId}>
                {s.name ?? "Unknown employee"}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </FormDialog>
  );
}
