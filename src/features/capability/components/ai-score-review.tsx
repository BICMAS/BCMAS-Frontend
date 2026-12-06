"use client";

import Link from "next/link";
import { useState } from "react";

import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { frameworkLevels } from "@/features/skills/services/mock-skills";
import { cn } from "@/lib/utils";
import type { MockUser } from "@/types/user";

import { AI_ASSESSOR, MIN_OVERRIDE_REASON } from "../services/ai-assessor";
import { aiReviewQueue, canConfirmAiScores, cycleOf, getAssessment, levelLabel, reviewAiScore } from "../services/capability";
import type { AiJudgement, AiSkillAssessment, AssessmentItem, CapabilityAssessment } from "../types";
import { formatDay, runCapability, WithCapabilityUser } from "../use-capability";
import { AuditTrail } from "./shared";

const JUDGEMENT: Record<AiJudgement, { label: string; variant: "success" | "warning" | "secondary" }> = {
  met: { label: "Met", variant: "success" },
  partial: { label: "Partly", variant: "warning" },
  not_evidenced: { label: "Not shown", variant: "secondary" },
};

const score = (level: number | null) => (level === null ? "No score" : levelLabel(level));

export function aiStatusLabel(a: CapabilityAssessment) {
  const ai = a.ai;
  if (!ai) return "No AI assessment";
  if (ai.status === "reviewed") return "Confirmed by the HRBP";
  if (ai.status === "scored") return `${ai.skills.filter((s) => s.review).length} of ${ai.skills.length} scores confirmed`;
  return ai.status === "assigned" ? "Not started" : ai.status === "started" ? "In progress" : "Submitted";
}

/* ── Queue ──────────────────────────────────────────────────────────────── */

export function AiScoreQueueView() {
  return (
    <WithCapabilityUser>
      {(user) => {
        const queue = aiReviewQueue(user);
        return (
          <div className="mx-auto max-w-5xl space-y-6">
            <PageHeader
              breadcrumbs={<p className="text-[11px] font-bold tracking-[0.1em] text-slate-400 uppercase">Capability Assessment / AI Score Review</p>}
              title="AI Score Review"
              description={
                canConfirmAiScores(user)
                  ? "Check the AI's recommended score for every skill. Confirm it, or override it with a reason. Reviewers can verify once you have confirmed."
                  : "AI capability assessments in open cycles. Only the HRBP confirms the recommended scores."
              }
            />
            {queue.length ? (
              queue.map((a) => (
                <article key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border-slate bg-white p-6">
                  <div>
                    <h2 className="text-lg font-bold text-navy">{a.employeeName}</h2>
                    <p className="text-sm text-slate-500">
                      {a.roleTitle} · {a.department} · {cycleOf(a)?.name}
                    </p>
                    <p className="mt-1 text-sm text-slate-600">{aiStatusLabel(a)}</p>
                  </div>
                  <Link
                    href={`/assessments/ai-review/${a.id}`}
                    className={cn(
                      buttonVariants({
                        variant: a.ai?.status === "scored" && canConfirmAiScores(user) ? "default" : "secondary",
                      }),
                    )}
                  >
                    {a.ai?.status === "scored" && canConfirmAiScores(user) ? "Review scores" : "View"}
                  </Link>
                </article>
              ))
            ) : (
              <p className="rounded-2xl border border-dashed border-border-slate p-8 text-center text-sm text-slate-500">
                No AI assessments are waiting. They appear here when an employee submits their AI assessment.
              </p>
            )}
          </div>
        );
      }}
    </WithCapabilityUser>
  );
}

/* ── One employee ───────────────────────────────────────────────────────── */

export function AiScoreReviewView({ assessmentId }: { assessmentId: string }) {
  return <WithCapabilityUser>{(user) => <Review user={user} id={assessmentId} />}</WithCapabilityUser>;
}

function Review({ user, id }: { user: MockUser; id: string }) {
  const a = getAssessment(user, id);
  if (!a?.ai || !["hr_ld_admin", "organisation_admin"].includes(user.portal)) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-slate-500">This AI assessment is not available to you.</p>
        <Link href="/assessments/ai-review" className="text-sm font-bold text-navy">
          Back to AI Score Review
        </Link>
      </div>
    );
  }
  const ai = a.ai;
  const canAct = canConfirmAiScores(user) && ai.status === "scored" && a.employeeEmail.toLowerCase() !== user.email.toLowerCase();
  const items = new Map(a.items.map((i) => [i.skillId, i]));
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        breadcrumbs={
          <Link href="/assessments/ai-review" className="text-[11px] font-bold tracking-[0.1em] text-slate-400 uppercase hover:text-navy">
            AI Score Review
          </Link>
        }
        title={a.employeeName}
        description={`${a.roleTitle} · ${cycleOf(a)?.name ?? ""} · submitted ${ai.submittedAt ? formatDay(ai.submittedAt) : "—"} · answered by ${ai.mode === "voice" ? "voice" : "typing"}`}
        actions={<Badge variant={ai.status === "reviewed" ? "success" : "info"}>{aiStatusLabel(a)}</Badge>}
      />
      {!ai.submittedAt ? (
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">The employee has not submitted the AI assessment yet.</p>
      ) : !canConfirmAiScores(user) ? (
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Only the HRBP confirms AI scores. You can read them here.</p>
      ) : null}
      <p className="text-xs text-slate-500">
        Recommended by {AI_ASSESSOR.name} from the answers only, against each level&apos;s description. The self-rating is shown for context and is not part of
        the score.
      </p>
      {ai.skills.map((skill) => (
        <SkillScore key={skill.skillId} user={user} assessment={a} skill={skill} item={items.get(skill.skillId)!} canAct={canAct} />
      ))}
      <AuditTrail events={a.events} />
    </div>
  );
}

function SkillScore({
  user,
  assessment: a,
  skill,
  item,
  canAct,
}: {
  user: MockUser;
  assessment: CapabilityAssessment;
  skill: AiSkillAssessment;
  item: AssessmentItem;
  canAct: boolean;
}) {
  const [overriding, setOverriding] = useState(false);
  const rec = skill.recommendation;
  const r = skill.review;
  const shownLevels = rec ? [...new Set([item.required, rec.level ?? item.required])] : [];
  return (
    <section aria-label={skill.name} className="space-y-4 rounded-2xl border border-border-slate bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-bold text-navy">{skill.name}</h2>
          <p className="text-sm text-slate-500">
            Required {levelLabel(item.required)} · self-rated {item.self === null ? "—" : levelLabel(item.self)}
          </p>
        </div>
        {rec ? <Badge variant={rec.level === null ? "secondary" : rec.level >= item.required ? "success" : "warning"}>AI: {score(rec.level)}</Badge> : null}
      </div>
      {rec ? (
        <>
          <p className="text-sm text-slate-600">{rec.rationale}</p>
          <p className="text-xs text-slate-500">Coverage by level: {rec.coverage.map((c) => `L${c.level} ${c.percent}%`).join(" · ")}</p>
          <ul className="space-y-2" aria-label={`Criteria for ${skill.name}`}>
            {rec.criteria
              .filter((c) => shownLevels.includes(c.level))
              .map((c) => (
                <li key={c.id} className="rounded-lg bg-slate-50 p-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2 text-navy">
                    <Badge variant={JUDGEMENT[c.judgement].variant}>{JUDGEMENT[c.judgement].label}</Badge>
                    Level {c.level}: {c.text}
                  </p>
                  {c.quote ? <blockquote className="mt-2 border-l-2 border-border-slate pl-3 text-slate-600">“{c.quote}”</blockquote> : null}
                </li>
              ))}
          </ul>
        </>
      ) : null}
      <details>
        <summary className="cursor-pointer text-xs font-bold text-navy">Questions and answers</summary>
        <dl className="mt-2 space-y-2">
          {skill.questions.map((q, i) => (
            <div key={q}>
              <dt className="text-xs font-bold text-slate-500">{q}</dt>
              <dd className="text-sm text-slate-600">{skill.answers[i]?.trim() || "No answer"}</dd>
            </div>
          ))}
        </dl>
      </details>
      {r ? (
        <p className="rounded-lg bg-success-soft px-3 py-2 text-sm text-success-soft-foreground">
          {r.decision === "confirmed" ? `Confirmed: ${score(r.level)}` : `Overridden to ${score(r.level)}: ${r.reason}`} · {r.by}, {formatDay(r.at)}
        </p>
      ) : canAct && rec ? (
        overriding ? (
          <OverrideForm
            skill={skill}
            onCancel={() => setOverriding(false)}
            onSave={(level, reason) =>
              runCapability(
                () =>
                  reviewAiScore(user, a.id, skill.skillId, {
                    decision: "overridden",
                    level,
                    reason,
                  }),
                "Score overridden",
              )
            }
          />
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() =>
                runCapability(
                  () =>
                    reviewAiScore(user, a.id, skill.skillId, {
                      decision: "confirmed",
                    }),
                  "Score confirmed",
                )
              }
            >
              Confirm {score(rec.level)}
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setOverriding(true)}>
              Override
            </Button>
          </div>
        )
      ) : null}
    </section>
  );
}

function OverrideForm({ skill, onCancel, onSave }: { skill: AiSkillAssessment; onCancel: () => void; onSave: (level: number, reason: string) => void }) {
  const [level, setLevel] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const options = [0, ...frameworkLevels().map((l) => l.rank)].filter((l) => l !== skill.recommendation?.level);
  return (
    <form
      className="space-y-3 border-t border-border-slate pt-4"
      aria-label={`Override ${skill.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (level !== null) onSave(level, reason);
      }}
    >
      <label className="block text-xs font-bold text-navy">
        Level the answers support
        <select
          className="mt-1 block h-10 rounded-lg border border-border-slate bg-white px-3 text-sm font-normal text-navy"
          value={level ?? ""}
          onChange={(e) => setLevel(e.target.value === "" ? null : Number(e.target.value))}
        >
          <option value="">Choose…</option>
          {options.map((l) => (
            <option key={l} value={l}>
              {levelLabel(l)}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-xs font-bold text-navy">
        Reason for the override *
        <Textarea className="mt-1 font-normal" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={level === null || reason.trim().length < MIN_OVERRIDE_REASON}>
          Save override
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
