"use client";

import { useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/bcms/dialogs";
import { day, LevelSelect, NativeSelect } from "@/components/bcms/parts";
import { Field } from "@/components/shared/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcms, useBcmsAction } from "@/lib/bcms-client/hooks";
import { levelText } from "@/lib/bcms-client/levels";
import type { Assessment, AssessmentItem, Evidence } from "@/lib/bcms-client/types";

import { decisionProblems, needsReason, type DecisionDraft } from "./rules";

type Saved = { onClose: () => void; onSaved: (assessment: Assessment) => void };

/** The reviewer's decision on a skill, or the second reviewer's on a disagreement. */
export function DecisionDialog({ assessmentId, item, second, onClose, onSaved }: { assessmentId: string; item: AssessmentItem; second: boolean } & Saved) {
  const { busy, run } = useBcmsAction();
  const [tried, setTried] = useState(false);
  const [draft, setDraft] = useState<DecisionDraft>({ decision: "verified", level: item.recommendation?.level ?? null, feedback: "", adjustmentReason: "", nextAction: "" });
  const errors = tried ? decisionProblems(item, draft) : {};
  const set = <K extends keyof DecisionDraft>(key: K, value: DecisionDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const choices: [DecisionDraft["decision"], string][] = [
    ["verified", `Verified: at level ${item.required} or above`],
    ["not_verified", `Not verified: below level ${item.required}`],
    // A second review must end with a level.
    ...(second ? [] : ([["more_evidence", "Ask for more evidence"]] as [DecisionDraft["decision"], string][])),
  ];

  async function submit() {
    setTried(true);
    if (Object.keys(decisionProblems(item, draft)).length) return;
    const body = {
      decision: draft.decision,
      feedback: draft.feedback.trim(),
      ...(draft.decision === "more_evidence" ? {} : { level: draft.level }),
      ...(draft.decision === "not_verified" ? { nextAction: draft.nextAction.trim() } : {}),
      ...(needsReason(item, draft) ? { adjustmentReason: draft.adjustmentReason.trim() } : {}),
    };
    const path = `/assessments/${assessmentId}/items/${item.id}/${second ? "disagreement/decision" : "decision"}`;
    const reply = await run(() => bcmsSend<{ assessment: Assessment }>("POST", path, body), "Decision saved");
    if (reply.ok) onSaved(reply.data.assessment);
  }

  return (
    <FormDialog
      wide
      title={`${second ? "Second review" : "Decide"}: ${item.name}`}
      description={`The role needs ${levelText(item.required)}. They rated themselves ${levelText(item.self)}.`}
      submitLabel="Save decision"
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <fieldset className="space-y-2 text-sm">
        <legend className="text-eyebrow mb-2">Decision</legend>
        {choices.map(([value, label]) => (
          <label key={value} className="flex items-center gap-3">
            <input type="radio" name="decision" className="size-4 accent-navy" checked={draft.decision === value} onChange={() => setDraft((d) => ({ ...d, decision: value, level: null }))} />
            {label}
          </label>
        ))}
      </fieldset>
      {draft.decision !== "more_evidence" ? (
        <Field label="Level seen" htmlFor="decision-level" error={errors.level}>
          <LevelSelect
            id="decision-level"
            from={draft.decision === "verified" ? item.required : 0}
            to={draft.decision === "verified" ? 7 : item.required - 1}
            value={draft.level}
            onChange={(level) => set("level", level)}
          />
        </Field>
      ) : null}
      {needsReason(item, draft) ? (
        <Field label={`Why not the recommended level ${item.recommendation?.level}?`} htmlFor="decision-reason" error={errors.adjustmentReason}>
          <Textarea id="decision-reason" maxLength={1000} value={draft.adjustmentReason} onChange={(e) => set("adjustmentReason", e.target.value)} />
        </Field>
      ) : null}
      <Field label="Feedback" htmlFor="decision-feedback" hint="The employee sees this." error={errors.feedback}>
        <Textarea id="decision-feedback" maxLength={3000} value={draft.feedback} onChange={(e) => set("feedback", e.target.value)} />
      </Field>
      {draft.decision === "not_verified" ? (
        <Field label="Next action" htmlFor="decision-next" hint="What will help them reach the level." error={errors.nextAction}>
          <Textarea id="decision-next" maxLength={1000} value={draft.nextAction} onChange={(e) => set("nextAction", e.target.value)} />
        </Field>
      ) : null}
    </FormDialog>
  );
}

const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024;
const ACCEPT = ".pdf,.png,.jpg,.jpeg,.gif,.webp,.doc,.docx,.ppt,.pptx,.xls,.xlsx";

/** Evidence for one or more skills: files, or a written explanation. */
export function EvidenceDialog({ assessmentId, items, today, onClose, onSaved }: { assessmentId: string; items: AssessmentItem[]; today: string } & Saved) {
  const { busy, run } = useBcmsAction();
  const [tried, setTried] = useState(false);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<Evidence["kind"]>("work");
  const [notes, setNotes] = useState("");
  const [workDate, setWorkDate] = useState("");
  const [chosen, setChosen] = useState<string[]>(items.length === 1 ? [items[0]!.id] : []);
  const [files, setFiles] = useState<File[]>([]);
  const written = kind === "explanation";
  const problems = {
    title: title.trim() ? undefined : "Give it a title",
    skills: chosen.length ? undefined : "Choose at least one skill",
    notes: written && notes.trim().length < 20 ? "Write at least 20 characters" : undefined,
    files: written ? undefined : files.length === 0 ? "Attach at least one file" : undefined,
    workDate: workDate && workDate > today ? "The date cannot be in the future" : undefined,
  };
  const errors = tried ? problems : ({} as typeof problems);

  async function submit() {
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    const body = new FormData();
    body.append("title", title.trim());
    body.append("kind", kind);
    if (notes.trim()) body.append("notes", notes.trim());
    if (workDate) body.append("workDate", workDate);
    // Skill ids are UUIDs, so one comma-separated value is safe.
    body.append("skillIds", chosen.join(","));
    if (!written) for (const file of files) body.append("files", file);
    const reply = await run(() => bcmsSend<{ assessment: Assessment }>("POST", `/assessments/${assessmentId}/evidence`, body), "Evidence added");
    if (reply.ok) onSaved(reply.data.assessment);
  }

  return (
    <FormDialog wide title="Add evidence" submitLabel="Add evidence" busy={busy} onClose={onClose} onSubmit={() => void submit()}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" htmlFor="evidence-title" error={errors.title}>
          <Input id="evidence-title" value={title} maxLength={160} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Type" htmlFor="evidence-kind">
          <NativeSelect id="evidence-kind" value={kind} onChange={(e) => setKind(e.target.value as Evidence["kind"])}>
            <option value="work">Work example</option>
            <option value="certificate">Certificate</option>
            <option value="explanation">Written explanation</option>
          </NativeSelect>
        </Field>
      </div>
      <fieldset className="text-sm">
        <legend className="text-eyebrow mb-2">Skills it supports</legend>
        <div className="max-h-40 space-y-2 overflow-y-auto">
          {items.map((item) => (
            <label key={item.id} className="flex items-center gap-3">
              <input type="checkbox" className="size-4 accent-navy" checked={chosen.includes(item.id)} onChange={() => setChosen((c) => (c.includes(item.id) ? c.filter((id) => id !== item.id) : [...c, item.id]))} />
              {item.name}
            </label>
          ))}
        </div>
        {errors.skills ? <p className="mt-1 text-xs text-error">{errors.skills}</p> : null}
      </fieldset>
      {written ? null : (
        <Field label="Files" htmlFor="evidence-files" hint="PDF, image, Word, PowerPoint or Excel. Up to 10 files of 10 MB." error={errors.files}>
          <input
            id="evidence-files"
            type="file"
            multiple
            accept={ACCEPT}
            className="block w-full text-sm"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              if (picked.some((f) => f.size > MAX_BYTES)) toast.error("Each file must be 10 MB or smaller.");
              if (picked.length > MAX_FILES) toast.error(`Attach up to ${MAX_FILES} files.`);
              setFiles(picked.filter((f) => f.size <= MAX_BYTES).slice(0, MAX_FILES));
            }}
          />
          {files.length ? <p className="text-xs text-slate-500">{files.map((f) => f.name).join(", ")}</p> : null}
        </Field>
      )}
      <Field label={written ? "Explanation" : "Notes"} htmlFor="evidence-notes" error={errors.notes}>
        <Textarea id="evidence-notes" value={notes} maxLength={3000} rows={written ? 6 : 3} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <Field label="When you did the work" htmlFor="evidence-date" hint="Optional." error={errors.workDate}>
        <Input id="evidence-date" type="date" max={today} value={workDate} onChange={(e) => setWorkDate(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** Changes who reviews, or assigns a second reviewer to a disagreement. */
export function ReviewerDialog({ assessmentId, item, onClose, onSaved }: { assessmentId: string; item?: AssessmentItem } & Saved) {
  const options = useBcms<{ options: { id: string; name: string; email: string }[] }>(`/assessments/${assessmentId}/reviewer-options`);
  const { busy, run } = useBcmsAction();
  const [reviewerUserId, setReviewer] = useState("");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  // The second reviewer must not be the person who made the original decision.
  const people = (options.data?.options ?? []).filter((o) => !item || o.id !== item.decision?.by?.id);
  async function submit() {
    setTried(true);
    if (!reviewerUserId || (!item && reason.trim().length < 3)) return;
    const reply = await run(
      () =>
        item
          ? bcmsSend<{ assessment: Assessment }>("POST", `/assessments/${assessmentId}/items/${item.id}/disagreement/reviewer`, { reviewerUserId })
          : bcmsSend<{ assessment: Assessment }>("POST", `/assessments/${assessmentId}/reviewer`, { reviewerUserId, reason: reason.trim() }),
      item ? "Second reviewer assigned" : "Reviewer changed",
    );
    if (reply.ok) onSaved(reply.data.assessment);
  }
  return (
    <FormDialog title={item ? `Second reviewer for ${item.name}` : "Change reviewer"} submitLabel={item ? "Assign" : "Change reviewer"} busy={busy} onClose={onClose} onSubmit={() => void submit()}>
      <Field label="Reviewer" htmlFor="new-reviewer" error={options.error?.message ?? (tried && !reviewerUserId ? "Choose someone" : undefined)}>
        <NativeSelect id="new-reviewer" value={reviewerUserId} disabled={!options.data} onChange={(e) => setReviewer(e.target.value)}>
          <option value="">{options.loading ? "Loading…" : people.length ? "Choose someone" : "Nobody else can review this"}</option>
          {people.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} ({o.email})
            </option>
          ))}
        </NativeSelect>
      </Field>
      {item ? null : (
        <Field label="Reason" htmlFor="reviewer-reason" error={tried && reason.trim().length < 3 ? "Give a reason" : undefined}>
          <Textarea id="reviewer-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      )}
    </FormDialog>
  );
}

/** Gives one employee more time: after the cycle's self-assessment ends, and no later than reviewers must decide. */
export function ExtensionDialog({ assessmentId, endsOn, verifyBy, onClose, onSaved }: { assessmentId: string; endsOn: string | null; verifyBy: string | null } & Saved) {
  const { busy, run } = useBcmsAction();
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const outOfRange = !until || (endsOn !== null && until <= endsOn) || (verifyBy !== null && until > verifyBy);
  const range = `After ${day(endsOn)} and no later than ${day(verifyBy)}.`;
  return (
    <FormDialog
      title="Give more time"
      submitLabel="Extend"
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (outOfRange || reason.trim().length < 3) return;
        void run(() => bcmsSend<{ assessment: Assessment }>("POST", `/assessments/${assessmentId}/extension`, { until, reason: reason.trim() }), "Deadline extended").then((reply) => {
          if (reply.ok) onSaved(reply.data.assessment);
        });
      }}
    >
      <Field label="New deadline" htmlFor="extension-until" hint={range} error={tried && outOfRange ? range : undefined}>
        <Input id="extension-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
      </Field>
      <Field label="Reason" htmlFor="extension-reason" error={tried && reason.trim().length < 3 ? "Give a reason" : undefined}>
        <Textarea id="extension-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** The employee's written example for a skill, saved when they choose to. */
export function WrittenExample({ assessmentId, item, onSaved }: { assessmentId: string; item: AssessmentItem; onSaved: (assessment: Assessment) => void }) {
  const { busy, run } = useBcmsAction();
  const [text, setText] = useState(item.written ?? "");
  const changed = text.trim() !== (item.written ?? "");
  return (
    <Field label="Your example" htmlFor={`written-${item.id}`} hint="Optional. Say what you did and what came of it.">
      <Textarea id={`written-${item.id}`} rows={3} maxLength={1500} value={text} onChange={(e) => setText(e.target.value)} />
      {changed ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() =>
            void run(() => bcmsSend<{ assessment: Assessment }>("PUT", `/assessments/${assessmentId}/items/${item.id}/written`, { text: text.trim() }), "Example saved").then((reply) => {
              if (reply.ok) onSaved(reply.data.assessment);
            })
          }
        >
          {busy ? "Saving…" : "Save example"}
        </Button>
      ) : null}
    </Field>
  );
}
