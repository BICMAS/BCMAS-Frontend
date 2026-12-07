"use client";

import Link from "next/link";
import { useState } from "react";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { frameworkLevels, skillDefinition } from "@/features/skills/services/mock-skills";
import { cn } from "@/lib/utils";
import type { MockUser } from "@/types/user";

import {
  assessmentsInCycle,
  activeCycle,
  assignSecondReviewer,
  cycleOf,
  cycleStats,
  decide,
  decideSecondReview,
  defaultLevel,
  differsFromRecommendation,
  getAssessment,
  grantExtension,
  interviewReady,
  latestResults,
  levelDescription,
  levelLabel,
  openDisagreements,
  reassignReviewer,
  respondToAdjustment,
  reviewerOptions,
  reviewQueue,
  selfAssessmentClosed,
  stageOf,
  type DecisionInput,
} from "../services/capability";
import { AI_AVATAR, MIN_ADJUSTMENT_REASON } from "../services/ai-assessor";
import { capabilityMatch, evidenceWarnings, gapOf, verifiedLevel } from "../services/scoring";
import {
  DECISION_LABEL,
  STAGE_LABEL,
  type AssessmentItem,
  type CapabilityAssessment,
  type CriterionJudgement,
  type Recommendation,
  type VerificationDecision,
} from "../types";
import { downloadText, formatDay, runCapability, WithCapabilityUser } from "../use-capability";
import { EvidenceList } from "./evidence";
import { MatchCards } from "./results";
import { AuditTrail, PriorityBadge, StageBadge } from "./shared";

const selectClass = "h-10 rounded-lg border border-border-slate bg-white px-3 text-sm text-navy";

const DETAIL: Record<VerificationDecision, string> = {
  verified: "The information supports the required level. Confirm the recommended level, or record another with a reason.",
  more_evidence: "Ask for clarification, further evidence or a workplace observation. Verification stays pending.",
  not_verified: "The required level is not yet supported. Record the level shown, why, and the next action.",
};

const JUDGEMENT: Record<CriterionJudgement, { label: string; variant: "success" | "warning" | "secondary" }> = {
  met: { label: "Shown", variant: "success" },
  partial: { label: "Partly", variant: "warning" },
  not_evidenced: { label: "Not shown", variant: "secondary" },
};

const CONFIDENCE: Record<Recommendation["confidence"], "success" | "info" | "warning"> = { high: "success", medium: "info", low: "warning" };

const recLabel = (level: number | null) => (level === null ? "No level (insufficient information)" : levelLabel(level));

const GUIDANCE = "Provide feedback on the evidence submitted, observed strengths, areas requiring improvement and recommended next steps.";

/* ── Review one employee's assessment ─────────────────────────────────── */

export function EvidenceReviewView({ evidenceId }: { evidenceId: string }) {
  return <WithCapabilityUser>{(user) => <ReviewAssessment user={user} id={evidenceId} />}</WithCapabilityUser>;
}

function ReviewAssessment({ user, id }: { user: MockUser; id: string }) {
  const a = getAssessment(user, id);
  if (!a || a.employeeEmail.toLowerCase() === user.email.toLowerCase()) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-500">This assessment is not in your queue.</p>
        <Link href="/verification/team" className="text-sm font-bold text-navy">
          Back to the queue
        </Link>
      </div>
    );
  }
  const isReviewer = a.reviewer.userId === user.id;
  const decided = a.items.filter((i) => i.verification).length;
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title={a.employeeName}
        description={`${a.roleTitle} · profile ${a.profileVersion} · ${cycleOf(a)?.name ?? ""} · reviewer ${a.reviewer.name}`}
        actions={<StageBadge stage={stageOf(a)} />}
      />
      {a.releasedAt ? <MatchCards items={a.items} /> : null}
      {!a.submittedAt ? (
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
          {selfAssessmentClosed(a)
            ? "Self-assessment closed before the employee submitted. Agree an extension if there is a good reason."
            : "The employee has not submitted this self-assessment yet, so nothing can be decided."}
        </p>
      ) : !interviewReady(a) ? (
        <p className="rounded-xl bg-info-soft p-4 text-sm text-info-soft-foreground" role="status">
          The employee has not finished the AI interview yet. You can read the self-assessment and evidence; decisions open once the BCMS recommendation is
          ready.
        </p>
      ) : (
        <p className="text-sm text-slate-500" aria-live="polite">
          {decided} of {a.items.length} skills decided
        </p>
      )}
      {a.interview ? <InterviewSummary assessment={a} /> : null}
      {!a.submittedAt && (isReviewer || user.portal === "organisation_admin") ? <Extension user={user} assessment={a} /> : null}
      <AdjustmentRequests user={user} assessment={a} />
      {a.items.map((item) => (
        <SkillReview key={item.skillId} user={user} assessment={a} item={item} isReviewer={isReviewer} />
      ))}
      {!a.releasedAt && (isReviewer || user.portal === "organisation_admin") ? <HandOver user={user} assessment={a} /> : null}
      <AuditTrail events={a.events} />
    </div>
  );
}

function InterviewSummary({ assessment: a }: { assessment: CapabilityAssessment }) {
  const talk = a.interview!;
  const minutes = Math.round(talk.elapsedSeconds / 60);
  const technical = talk.events.filter((e) => e.kind === "voice_unavailable" || e.kind === "time_up");
  return (
    <section className="space-y-1 rounded-2xl border border-border-slate bg-white p-6 text-sm text-slate-600" aria-label="AI interview">
      <h2 className="font-bold text-navy">AI Avatar interview</h2>
      <p>
        {talk.status === "submitted"
          ? `Submitted ${formatDay(talk.submittedAt!)} · about ${minutes} of ${talk.plannedMinutes} minutes · by ${talk.mode === "voice" ? "voice" : "typing"} · ${talk.turns.filter((t) => t.answer.trim()).length} answers`
          : talk.status === "started"
            ? `In progress · about ${minutes} of ${talk.plannedMinutes} minutes so far`
            : "Not started"}
        {talk.consentAt ? ` · consent recorded ${formatDay(talk.consentAt)}` : ""}
      </p>
      {technical.map((e) => (
        <p key={`${e.kind}-${e.at}`} className="text-xs text-slate-500">
          {e.kind === "time_up" ? "Time up" : "Voice unavailable"}: {e.detail}
        </p>
      ))}
      {talk.closingNote.trim() ? (
        <p>
          <span className="font-bold text-navy">Wrap-up:</span> {talk.closingNote}
        </p>
      ) : null}
    </section>
  );
}

function RecommendationPanel({ item, rec }: { item: AssessmentItem; rec: Recommendation }) {
  const levels = [...new Set([item.required, rec.level ?? item.required])];
  return (
    <section className="space-y-3 rounded-xl border border-info/30 bg-info-soft/40 p-4 text-sm" aria-label={`BCMS recommendation for ${item.name}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-bold text-navy">BCMS recommends: {recLabel(rec.level)}</p>
        <Badge variant={CONFIDENCE[rec.confidence]}>Confidence: {rec.confidence}</Badge>
      </div>
      <p className="text-slate-600">{rec.rationale}</p>
      {rec.flags.map((f) => (
        <p key={f} className="rounded-lg bg-warning-soft px-3 py-2 text-warning-soft-foreground">
          {f}
        </p>
      ))}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="text-xs font-bold text-navy">Strengths demonstrated</p>
          {rec.strengths.length ? (
            <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-600">
              {rec.strengths.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-slate-500">None clearly shown yet.</p>
          )}
        </div>
        <div>
          <p className="text-xs font-bold text-navy">Not yet demonstrated</p>
          {rec.notYetDemonstrated.length ? (
            <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-600">
              {rec.notYetDemonstrated.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-slate-500">Nothing missing for the next level.</p>
          )}
        </div>
      </div>
      {rec.furtherInformation.length ? (
        <div>
          <p className="text-xs font-bold text-navy">Further information to ask for</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-slate-600">
            {rec.furtherInformation.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <details>
        <summary className="cursor-pointer text-xs font-bold text-navy">Rubric criteria and evidence references</summary>
        <ul className="mt-2 space-y-2">
          {rec.criteria
            .filter((c) => levels.includes(c.level))
            .map((c) => (
              <li key={c.id} className="rounded-lg bg-white p-3">
                <p className="flex flex-wrap items-center gap-2 text-navy">
                  <Badge variant={JUDGEMENT[c.judgement].variant}>{JUDGEMENT[c.judgement].label}</Badge>
                  Level {c.level}: {c.text}
                </p>
                {c.reference ? (
                  <blockquote className="mt-2 border-l-2 border-border-slate pl-3 text-slate-600">
                    “{c.reference.quote}”<span className="block text-xs text-slate-400">{c.reference.label}</span>
                  </blockquote>
                ) : null}
              </li>
            ))}
        </ul>
        <p className="mt-2 text-xs text-slate-500">Coverage by level: {rec.coverage.map((c) => `L${c.level} ${c.percent}%`).join(" · ")}</p>
      </details>
      <p className="text-xs text-slate-500">
        {rec.engine.model} {rec.engine.version} · {rec.engine.configVersion} · rubric {rec.engine.rubricVersion} · {formatDay(rec.generatedAt)}. Confidence
        shows how sufficient and consistent the information is; it is not a psychometric score. You verify the level.
      </p>
    </section>
  );
}

function SkillReview({
  user,
  assessment: a,
  item,
  isReviewer,
}: {
  user: MockUser;
  assessment: CapabilityAssessment;
  item: AssessmentItem;
  isReviewer: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const v = item.verification;
  const secondReviewer = !!item.disagreement && !item.disagreement.outcome && item.disagreement.reviewer?.userId === user.id;
  const ready = interviewReady(a);
  const canDecide = isReviewer && !!a.submittedAt && ready && (a.releasedAt ? !v : true);
  const showForm = secondReviewer || (canDecide && (!v || editing));
  const turns = a.interview?.turns.filter((t) => t.skillId === item.skillId && t.answer.trim()) ?? [];
  const rec = item.recommendation ?? null;
  const definition = skillDefinition(item.skillId);
  return (
    <section className="space-y-4 rounded-2xl border border-border-slate bg-white p-6" aria-label={item.name}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-bold text-navy">{item.name}</h2>
          {definition ? <p className="text-sm text-slate-500">{definition}</p> : null}
        </div>
        {v ? <PriorityBadge item={item} /> : <Badge variant="secondary">Not decided</Badge>}
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        {[
          ["Required", levelLabel(item.required)],
          ["Self-rated", item.self === null ? "Not rated" : levelLabel(item.self)],
          ["BCMS recommended", rec ? recLabel(rec.level) : ready && a.submittedAt ? "None" : "Pending"],
          ["Manager verified", v && v.decision !== "more_evidence" ? levelLabel(v.level) : "Pending"],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className="font-semibold text-navy">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
        <span className="font-bold text-navy">What the required level looks like:</span> {levelDescription(item.skillId, item.required)}
      </p>
      <div className="text-sm">
        <p className="text-xs font-bold text-navy">Written answer</p>
        <p className="text-slate-600">{item.written?.trim() || "No written answer."}</p>
      </div>
      {a.interview ? (
        <details className="text-sm" open={showForm && turns.length > 0}>
          <summary className="cursor-pointer text-xs font-bold text-navy">
            Interview with {AI_AVATAR.name} ({turns.length} answer{turns.length === 1 ? "" : "s"})
          </summary>
          {turns.length ? (
            <dl className="mt-2 space-y-2">
              {turns.map((t) => (
                <div key={`${t.kind}-${t.question}`}>
                  <dt className="text-xs font-bold text-slate-500">
                    {t.kind === "core" ? "Main question" : "Follow-up"}: {t.question}
                  </dt>
                  <dd className="text-slate-600">{t.answer}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-2 text-slate-500">Not answered yet.</p>
          )}
        </details>
      ) : null}
      <div>
        <p className="mb-1 text-xs font-bold text-navy">Evidence</p>
        <EvidenceList item={item} skills={a.items.map((i) => ({ skillId: i.skillId, name: i.name }))} />
      </div>
      {showForm
        ? evidenceWarnings(item).map((w) => (
            <p key={w} className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground">
              {w}
            </p>
          ))
        : null}
      {rec ? (
        <RecommendationPanel item={item} rec={rec} />
      ) : a.submittedAt && ready && a.interview ? (
        <p className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning-soft-foreground">
          No BCMS recommendation: the employee did not complete the AI interview. Decide from the self-assessment and evidence.
        </p>
      ) : null}
      {v ? (
        <div className="space-y-1 text-sm text-slate-600">
          <p>
            <span className="font-bold text-navy">{DECISION_LABEL[v.decision]}</span>
            {v.level === null ? "" : ` · ${levelLabel(v.level)}`}
            {v.late ? " · after the deadline" : ""} · {v.by}, {formatDay(v.at)}. {v.feedback}
          </p>
          {v.recommendation && v.decision !== "more_evidence" ? (
            <p className="text-xs text-slate-500">
              BCMS recommended {recLabel(v.recommendation.level)}
              {v.adjustmentReason ? `. Reason for the difference: ${v.adjustmentReason}` : "."}
            </p>
          ) : null}
          {v.nextAction ? <p className="text-xs text-slate-500">Next action: {v.nextAction}</p> : null}
        </div>
      ) : null}
      {item.disagreement ? <DisagreementNote user={user} assessment={a} item={item} /> : null}
      {canDecide && v && !editing && !secondReviewer ? (
        <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(true)}>
          Change decision
        </Button>
      ) : null}
      {showForm ? (
        <DecisionForm
          key={`${item.skillId}-${secondReviewer}`}
          item={item}
          second={secondReviewer}
          onSubmit={(input) => {
            const act = () => (secondReviewer ? decideSecondReview(user, a.id, item.skillId, input) : decide(user, a.id, item.skillId, input));
            if (runCapability(act, "Verification submitted")) setEditing(false);
          }}
        />
      ) : null}
    </section>
  );
}

function DecisionForm({ item, second, onSubmit }: { item: AssessmentItem; second: boolean; onSubmit: (input: DecisionInput) => void }) {
  const options: VerificationDecision[] = second ? ["verified", "not_verified"] : ["verified", "more_evidence", "not_verified"];
  const [decision, setDecision] = useState<VerificationDecision | "">("");
  const [level, setLevel] = useState<number | null>(null);
  const [feedback, setFeedback] = useState("");
  const [reason, setReason] = useState("");
  const [nextAction, setNextAction] = useState("");
  const rec = item.recommendation ?? null;
  const below = Array.from({ length: item.required }, (_, i) => i);
  const atOrAbove = frameworkLevels()
    .map((l) => l.rank)
    .filter((l) => l >= item.required);
  const needsReason = decision !== "more_evidence" && differsFromRecommendation(item, level);
  const id = `feedback-${item.skillId}`;
  const ready =
    !!decision &&
    !!feedback.trim() &&
    (decision === "more_evidence" || level !== null) &&
    (!needsReason || reason.trim().length >= MIN_ADJUSTMENT_REASON) &&
    (decision !== "not_verified" || nextAction.trim().length >= 5);
  return (
    <form
      className="space-y-3 border-t border-border-slate pt-4"
      aria-label={`Decision for ${item.name}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (decision) onSubmit({ decision, level, feedback, adjustmentReason: needsReason ? reason : undefined, nextAction });
      }}
    >
      <h3 className="text-sm font-bold text-navy">{second ? "Second review" : "Manager Validation"}</h3>
      {rec ? <p className="text-xs text-slate-500">BCMS recommends {recLabel(rec.level)}. The level you record starts from it.</p> : null}
      {options.map((option) => (
        <label
          key={option}
          className={cn("flex cursor-pointer gap-3 rounded-xl border p-3", decision === option ? "border-navy bg-slate-50" : "border-border-slate")}
        >
          <input
            type="radio"
            name={`decision-${item.skillId}`}
            className="mt-1"
            checked={decision === option}
            onChange={() => {
              setDecision(option);
              setLevel(defaultLevel(item, option));
            }}
          />
          <span>
            <span className="block text-sm font-bold text-navy">{DECISION_LABEL[option]}</span>
            <span className="text-xs text-slate-500">{DETAIL[option]}</span>
          </span>
        </label>
      ))}
      {decision === "not_verified" || decision === "verified" ? (
        <label className="block text-xs font-bold text-navy">
          Verified level
          <select
            className={cn(selectClass, "mt-1 block font-normal")}
            value={level ?? ""}
            onChange={(e) => setLevel(e.target.value === "" ? null : Number(e.target.value))}
          >
            {level === null ? <option value="">Choose…</option> : null}
            {(decision === "verified" ? atOrAbove : below).map((l) => (
              <option key={l} value={l}>
                {levelLabel(l)}
                {rec?.level === l ? " (BCMS recommended)" : ""}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {needsReason ? (
        <label className="block text-xs font-bold text-navy">
          Reason for changing the BCMS recommendation *
          <Textarea className="mt-1 font-normal" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      ) : null}
      {decision === "not_verified" ? (
        <label className="block text-xs font-bold text-navy">
          Next action *
          <Input
            className="mt-1 font-normal"
            value={nextAction}
            placeholder="For example: coaching on scenario modelling, then new evidence next cycle"
            onChange={(e) => setNextAction(e.target.value)}
          />
        </label>
      ) : null}
      <label className="block text-xs font-bold text-navy" htmlFor={id}>
        Feedback for Employee *
      </label>
      <Textarea id={id} rows={3} required value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={GUIDANCE} />
      <Button type="submit" disabled={!ready}>
        Submit Verification
      </Button>
    </form>
  );
}

function DisagreementNote({ user, assessment: a, item }: { user: MockUser; assessment: CapabilityAssessment; item: AssessmentItem }) {
  const [reviewer, setReviewer] = useState("");
  const d = item.disagreement!;
  const options = reviewerOptions(a, item.verification ? [item.verification.byUserId] : []);
  return (
    <div className="space-y-2 rounded-xl bg-info-soft p-4 text-sm text-info-soft-foreground">
      <p>
        <span className="font-bold">Employee disagrees:</span> {d.reason}
      </p>
      <p>
        {d.outcome
          ? `Second review by ${d.outcome.by}: ${d.outcome.changed ? "level changed" : "level unchanged"}.`
          : d.reviewer
            ? `Second reviewer: ${d.reviewer.name}.`
            : "No second reviewer yet."}
      </p>
      {user.portal === "organisation_admin" && !d.outcome ? (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            runCapability(() => assignSecondReviewer(user, a.id, item.skillId, reviewer), "Second reviewer assigned");
          }}
        >
          <select className={selectClass} aria-label={`Second reviewer for ${item.name}`} value={reviewer} onChange={(e) => setReviewer(e.target.value)}>
            <option value="">Choose reviewer…</option>
            {options.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} ({u.roleLabel})
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" variant="secondary" disabled={!reviewer}>
            Assign
          </Button>
        </form>
      ) : null}
    </div>
  );
}

function AdjustmentRequests({ user, assessment: a }: { user: MockUser; assessment: CapabilityAssessment }) {
  const [text, setText] = useState("");
  const canAnswer = a.reviewer.userId === user.id || user.portal === "organisation_admin";
  if (!a.adjustments.length) return null;
  return (
    <section className="space-y-2 rounded-2xl border border-border-slate bg-white p-6" aria-label="Adjustment requests">
      <h2 className="font-bold text-navy">Adjustment requests</h2>
      {a.adjustments.map((r, i) => (
        <div key={r.at} className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm text-navy">
          <p>{r.request}</p>
          {r.response ? (
            <p className="text-xs text-slate-500">
              {r.response.by}: {r.response.text}
            </p>
          ) : canAnswer ? (
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (runCapability(() => respondToAdjustment(user, a.id, i, text), "Response sent")) setText("");
              }}
            >
              <Input aria-label="Response" value={text} onChange={(e) => setText(e.target.value)} />
              <Button type="submit" size="sm" variant="secondary" disabled={!text.trim()}>
                Respond
              </Button>
            </form>
          ) : null}
        </div>
      ))}
    </section>
  );
}

/** More time to self-assess, up to the verification deadline. */
function Extension({ user, assessment: a }: { user: MockUser; assessment: CapabilityAssessment }) {
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  return (
    <form
      className="space-y-3 rounded-2xl border border-border-slate bg-white p-6"
      aria-label="Extension"
      onSubmit={(e) => {
        e.preventDefault();
        if (runCapability(() => grantExtension(user, a.id, until, reason), "Extension agreed")) setReason("");
      }}
    >
      <h2 className="font-bold text-navy">Extension</h2>
      {a.extension ? (
        <p className="text-sm text-slate-600">
          Until {formatDay(a.extension.until)}, agreed by {a.extension.by}: {a.extension.reason}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Input className="max-w-44" type="date" aria-label="Extend until" value={until} onChange={(e) => setUntil(e.target.value)} />
        <Input className="max-w-sm" aria-label="Reason for extension" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button type="submit" variant="secondary" disabled={!until || !reason.trim()}>
          Agree extension
        </Button>
      </div>
    </form>
  );
}

/** Conflict of interest, or a reviewer who is absent. */
function HandOver({ user, assessment: a }: { user: MockUser; assessment: CapabilityAssessment }) {
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  return (
    <form
      className="space-y-3 rounded-2xl border border-border-slate bg-white p-6"
      aria-label="Change reviewer"
      onSubmit={(e) => {
        e.preventDefault();
        runCapability(() => reassignReviewer(user, a.id, to, reason), "Reviewer changed");
      }}
    >
      <h2 className="font-bold text-navy">Change reviewer</h2>
      <p className="text-sm text-slate-500">
        Use this for a conflict of interest, for example a close connection to the employee or the evidence, or if the reviewer is away.
      </p>
      <div className="flex flex-wrap gap-2">
        <select className={selectClass} aria-label="New reviewer" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose reviewer…</option>
          {reviewerOptions(a, [a.reviewer.userId]).map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} ({u.roleLabel})
            </option>
          ))}
        </select>
        <Input className="max-w-sm" aria-label="Reason for change" placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        <Button type="submit" variant="secondary" disabled={!to || !reason.trim()}>
          Change reviewer
        </Button>
      </div>
    </form>
  );
}

/* ── Queues and results ───────────────────────────────────────────────── */

function Row({ a, label }: { a: CapabilityAssessment; label: string }) {
  const decided = a.items.filter((i) => i.verification).length;
  return (
    <article className="rounded-2xl border border-border-slate bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-navy">{a.employeeName}</h2>
          <p className="text-sm text-slate-500">
            {a.roleTitle} · {a.department}
          </p>
        </div>
        <StageBadge stage={stageOf(a)} />
      </div>
      <p className="mt-3 text-sm text-slate-600">
        {a.items.filter((i) => i.self !== null).length} of {a.items.length} skills self-rated · {decided} decided
        {a.adjustments.some((r) => !r.response) ? " · adjustment requested" : ""}
      </p>
      <Link href={`/verification/evidence/${a.id}`} className={cn(buttonVariants({ variant: a.submittedAt ? "default" : "secondary" }), "mt-4")}>
        {label}
      </Link>
    </article>
  );
}

export function TeamVerificationView() {
  return (
    <WithCapabilityUser>
      {(user) => {
        const queue = reviewQueue(user);
        const second = openDisagreements(user).filter((d) => d.item.disagreement?.reviewer?.userId === user.id);
        return (
          <div className="mx-auto max-w-5xl space-y-6">
            <PageHeader
              breadcrumbs={<p className="text-[11px] font-bold tracking-[0.1em] text-slate-400 uppercase">Assessment Hub / Team Verification</p>}
              title="Team Verification Hub"
              description="Review the self-assessments and evidence your team members have submitted."
              actions={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    downloadText(
                      "team-verification.txt",
                      queue.map((a) => `${a.employeeName},${STAGE_LABEL[stageOf(a)]}`),
                    )
                  }
                >
                  Export Team Status
                </Button>
              }
            />
            {second.map(({ assessment, item }) => (
              <p key={`${assessment.id}-${item.skillId}`} className="rounded-xl bg-info-soft p-4 text-sm text-info-soft-foreground">
                Second review for {assessment.employeeName}: {item.name}.{" "}
                <Link href={`/verification/evidence/${assessment.id}`} className="font-bold underline">
                  Open
                </Link>
              </p>
            ))}
            {queue.length ? (
              queue.map((a) => <Row key={a.id} a={a} label={a.submittedAt ? "Start Verification" : "View progress"} />)
            ) : (
              <p className="rounded-2xl border border-dashed border-border-slate p-8 text-center text-sm text-slate-500">
                You have no assessments to review in an active cycle.
              </p>
            )}
          </div>
        );
      }}
    </WithCapabilityUser>
  );
}

export function VerificationOverviewView() {
  return (
    <WithCapabilityUser>
      {(user) => {
        const cycle = activeCycle(user.organisationId);
        const list = cycle ? assessmentsInCycle(user, cycle.id) : [];
        const stats = cycle ? cycleStats(user, cycle.id).overall : null;
        const disputes = openDisagreements(user);
        return (
          <div className="mx-auto max-w-6xl space-y-8">
            <PageHeader
              title="Capability Verification Hub"
              description={
                cycle ? `${cycle.name} · verification due ${cycle.verifyBy ? formatDay(cycle.verifyBy) : cycle.verificationDeadline}` : "No cycle is active."
              }
              actions={
                <Link href="/verification/results" className={cn(buttonVariants({ variant: "secondary" }))}>
                  Released results
                </Link>
              }
            />
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[
                ["Pending Verification", String(stats?.selfAssessed ?? 0)],
                ["Verified Employees", String(stats?.verified ?? 0)],
                ["Not yet submitted", String(stats?.remaining ?? 0)],
                ["Open disagreements", String(disputes.length)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-2xl border border-border-slate bg-white p-6 shadow-sm">
                  <p className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">{label}</p>
                  <p className="mt-2 text-3xl font-bold text-navy">{value}</p>
                </div>
              ))}
            </div>
            {disputes.length ? (
              <section className="space-y-2 rounded-2xl border border-border-slate bg-white p-6">
                <h2 className="font-bold text-navy">Disagreements</h2>
                {disputes.map(({ assessment, item }) => (
                  <p key={`${assessment.id}-${item.skillId}`} className="text-sm text-navy">
                    <Link href={`/verification/evidence/${assessment.id}`} className="font-bold underline">
                      {assessment.employeeName}: {item.name}
                    </Link>{" "}
                    · {item.disagreement?.reviewer ? `with ${item.disagreement.reviewer.name}` : "needs a second reviewer"}
                  </p>
                ))}
              </section>
            ) : null}
            <div className="grid gap-4 md:grid-cols-2">
              {list.map((a) => (
                <Row key={a.id} a={a} label="Open" />
              ))}
            </div>
          </div>
        );
      }}
    </WithCapabilityUser>
  );
}

export function VerificationResultsView() {
  return (
    <WithCapabilityUser>
      {(user) => {
        const results = latestResults(user);
        return (
          <div className="mx-auto max-w-5xl space-y-6">
            <PageHeader
              title="Verification results"
              description="Latest released results. Use them for development; they are not used alone to decide pay, promotion, discipline or dismissal."
              actions={
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    downloadText(
                      "verification-audit.txt",
                      results.flatMap((a) => [`${a.employeeName} (${a.roleTitle})`, ...a.events.map((e) => `  ${e.at}  ${e.actor}  ${e.action}  ${e.detail}`)]),
                    )
                  }
                >
                  Export Full Audit
                </Button>
              }
            />
            {results.map((a) => {
              const match = capabilityMatch(a.items);
              const gaps = a.items.filter((i) => (gapOf(i) ?? 0) > 0);
              return (
                <article key={a.id} className="space-y-3 rounded-2xl border border-border-slate bg-white p-6">
                  <div className="flex flex-wrap justify-between gap-2">
                    <h2 className="font-bold text-navy">
                      <Link href={`/verification/evidence/${a.id}`} className="hover:underline">
                        {a.employeeName}
                      </Link>
                    </h2>
                    <p className="text-sm text-slate-600">
                      {match.percent}% match · {match.met} of {match.total} skills met · {match.counted} counted · {cycleOf(a)?.name}
                    </p>
                  </div>
                  {gaps.map((i) => (
                    <p key={i.skillId} className="flex flex-wrap items-center gap-2 text-sm text-navy">
                      <PriorityBadge item={i} /> {i.name}: Level {verifiedLevel(i)} of {i.required}
                    </p>
                  ))}
                </article>
              );
            })}
            {results.length ? null : <p className="text-sm text-slate-500">No results have been released.</p>}
          </div>
        );
      }}
    </WithCapabilityUser>
  );
}
