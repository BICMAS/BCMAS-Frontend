"use client";

import type {
  AssessmentReportEnvelope,
  CommitInstruction,
} from "@ai/contracts";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useLiveMode } from "@/components/bcms/live-switch";
import { bcmsSend, type BcmsFailure } from "@/lib/bcms-client";

import { useAiAction } from "../../hooks/use-ai-query";
import { AiDisclaimer, AiInlineError, StatusBadge } from "../shared/ai-states";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** BE-063: the only write a confirmed score may make, a rubric row of this assessment. */
const scoreWrite = (assessmentId: string) =>
  new RegExp(
    `^/talent/assessments/${escape(assessmentId)}/rubric/[A-Za-z0-9_-]+$`,
  );

/** BE-067: the only write an approved report may make, a report on this assessment. */
const reportWrite = (assessmentId: string) =>
  `/talent/assessments/${assessmentId}/reports`;

const savableScore = (assessmentId: string) => (c: CommitInstruction) =>
  c.method === "PATCH" && scoreWrite(assessmentId).test(c.path);

/**
 * After the assessor confirms the AI scores: signed in through BCMS, each confirmed score is saved to the
 * assessment record (BE-063). A retry only sends the scores that were not saved.
 */
export function ScoreSaveStep({
  assessmentId,
  plan,
  onSaved,
}: {
  assessmentId: string;
  plan: CommitInstruction[];
  onSaved: () => void;
}) {
  const live = useLiveMode() === "live";
  const [saved, setSaved] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savable = plan.every(savableScore(assessmentId));
  const done = saved.size === plan.length;

  if (!live || !savable) {
    return (
      <p className="text-navy">
        Confirmed scores are saved to the assessment record via {plan.length}{" "}
        update(s) ({plan[0]!.endpoint_id}, {plan[0]!.endpoint_status}).
        {live ? " This screen cannot save them to the HR system." : ""}
      </p>
    );
  }

  const save = async () => {
    setError(null);
    setSaving(true);
    const now = new Set(saved);
    for (const instruction of plan) {
      if (now.has(instruction.path)) continue;
      const reply = await bcmsSend<unknown>(
        instruction.method,
        instruction.path,
        instruction.body,
      );
      if (!reply.ok) {
        setError((reply as BcmsFailure).message);
        break;
      }
      now.add(instruction.path);
    }
    setSaved(now);
    setSaving(false);
    if (now.size === plan.length) onSaved();
  };

  if (done)
    return (
      <p className="text-navy">Confirmed scores saved to the HR system.</p>
    );
  return (
    <div className="space-y-3">
      <p className="text-navy">
        {saved.size
          ? `${saved.size} of ${plan.length} scores saved to the HR system. Try again to save the rest.`
          : `Scores confirmed. Save the ${plan.length} score(s) to the HR system to add them to the assessment record.`}
      </p>
      {error ? (
        <p
          role="alert"
          className="rounded-lg bg-error-soft px-3 py-2 text-sm text-error-soft-foreground"
        >
          <span className="font-semibold">Not saved.</span> {error}
        </p>
      ) : null}
      <Button type="button" disabled={saving} onClick={save}>
        {saving
          ? "Saving…"
          : saved.size
            ? "Try again"
            : "Save scores to HR system"}
      </Button>
    </div>
  );
}

/** The AI's assessment report for the assessor to approve, then attach to the assessment record (BE-067). */
export function ReportReview({
  envelope,
  onChange,
}: {
  envelope: AssessmentReportEnvelope;
  onChange: (updated: AssessmentReportEnvelope) => void;
}) {
  const [reason, setReason] = useState("");
  const resolve = useAiAction((c, decision: "accepted" | "rejected") =>
    c.resolveDraft(envelope.draft.draft_id, {
      decision,
      reason: reason.trim() || null,
      expected_version: envelope.version,
    }),
  );
  const { draft } = envelope;
  const report = draft.payload;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-navy">
          Assessment report{report.title ? `: ${report.title}` : ""}
          <StatusBadge status={draft.status} />
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-navy">{report.summary}</p>
        <ul className="space-y-2">
          {report.competencies.map((c) => (
            <li
              key={c.rubric_row_id}
              className="rounded-lg border border-border-slate p-3"
            >
              <span className="font-semibold text-navy">{c.skill_name}</span>
              <span className="text-slate-500">
                {" "}
                · level {c.confirmed_level} of {c.required_level} required
                {c.gap ? ` · gap ${c.gap}` : ""}
              </span>
              {c.feedback ? (
                <p className="mt-1 text-slate-600">{c.feedback}</p>
              ) : null}
            </li>
          ))}
        </ul>
        {report.strengths.length ? (
          <p className="text-slate-600">
            Strengths: {report.strengths.join("; ")}
          </p>
        ) : null}
        {report.development_recommendations.length ? (
          <ul className="list-disc space-y-1 pl-5 text-slate-600">
            {report.development_recommendations.map((r) => (
              <li key={r.skill_id + r.recommendation}>{r.recommendation}</li>
            ))}
          </ul>
        ) : null}
        {report.participant_feedback ? (
          <p className="text-slate-600">
            Feedback for the participant: {report.participant_feedback}
          </p>
        ) : null}
        {draft.status === "open" && envelope.can_resolve ? (
          <div className="space-y-3 rounded-xl bg-slate-50 p-4">
            <Label htmlFor={`reason-${draft.draft_id}`}>
              Comment (required to reject)
            </Label>
            <Textarea
              id={`reason-${draft.draft_id}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
            />
            <AiInlineError error={resolve.error} />
            <div className="flex gap-2">
              <Button
                type="button"
                disabled={resolve.pending}
                onClick={async () =>
                  onChange(
                    ((await resolve.run(
                      "accepted",
                    )) as AssessmentReportEnvelope | null) ?? envelope,
                  )
                }
              >
                Approve report
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={resolve.pending || !reason.trim()}
                onClick={async () =>
                  onChange(
                    ((await resolve.run(
                      "rejected",
                    )) as AssessmentReportEnvelope | null) ?? envelope,
                  )
                }
              >
                Reject
              </Button>
            </div>
          </div>
        ) : null}
        {draft.status === "open" && !envelope.can_resolve ? (
          <p className="text-slate-500">
            Waiting for HR to review this report.
          </p>
        ) : null}
        {(draft.status === "accepted" || draft.status === "edited") &&
        envelope.commit_plan.length ? (
          <ReportSaveStep envelope={envelope} onChange={onChange} />
        ) : null}
        {draft.status === "committed" && draft.resolution?.committed_ref ? (
          <p className="text-navy">
            Saved to the HR system as report{" "}
            {draft.resolution.committed_ref.resource_id}.
          </p>
        ) : null}
        <AiDisclaimer>{draft.disclaimer}</AiDisclaimer>
      </CardContent>
    </Card>
  );
}

/** Signed in through BCMS: attaches the approved report (BE-067), then tells the AI service the saved report's ID. */
function ReportSaveStep({
  envelope,
  onChange,
}: {
  envelope: AssessmentReportEnvelope;
  onChange: (updated: AssessmentReportEnvelope) => void;
}) {
  const live = useLiveMode() === "live";
  const instruction =
    envelope.commit_plan.length === 1 ? envelope.commit_plan[0] : undefined;
  /** The report BCMS saved, kept so that a retry only tells the AI service and never saves twice. */
  const [savedId, setSavedId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const commit = useAiAction((c, id: string) =>
    c.reportCommit(envelope.draft.draft_id, {
      system: "backend",
      resource_type: "assessment_report",
      resource_id: id,
    }),
  );
  const savable =
    instruction !== undefined &&
    instruction.method === "POST" &&
    instruction.path === reportWrite(envelope.draft.payload.assessment_id);

  if (!live || !savable) {
    return (
      <p className="text-slate-500">
        {live
          ? "This screen cannot save the report to the HR system."
          : "Sample data: this screen does not save the report to the HR system."}
      </p>
    );
  }

  const save = async () => {
    setSaveError(null);
    let id = savedId;
    if (!id) {
      setSaving(true);
      const reply = await bcmsSend<{ report: { id: string } }>(
        instruction.method,
        instruction.path,
        instruction.body,
      );
      setSaving(false);
      if (!reply.ok) return setSaveError(reply.message);
      id = reply.data.report.id;
      setSavedId(id);
    }
    const updated = await commit.run(id);
    if (updated) onChange(updated as AssessmentReportEnvelope);
  };

  return (
    <div className="space-y-3 rounded-xl border border-border-slate p-4">
      <p className="text-navy">
        {savedId
          ? `Saved to the HR system as report ${savedId}, but the AI service has not recorded it yet. Try again to record it.`
          : "Approved. Save the report to the HR system to add it to the assessment record."}
      </p>
      {saveError ? (
        <p
          role="alert"
          className="rounded-lg bg-error-soft px-3 py-2 text-sm text-error-soft-foreground"
        >
          <span className="font-semibold">Not saved.</span> {saveError}
        </p>
      ) : null}
      <AiInlineError error={commit.error} />
      <Button type="button" disabled={saving || commit.pending} onClick={save}>
        {saving || commit.pending
          ? "Saving…"
          : savedId
            ? "Try again"
            : "Save report to HR system"}
      </Button>
    </div>
  );
}
