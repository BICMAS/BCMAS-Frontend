"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import { assessmentLink, hrAttemptView, scoreWrittenAnswer } from "../services/delivery";
import { liveRecruitment } from "../services/live-recruitment";
import type { Application, LiveAttempt } from "../types";
import { CameraLogPanel } from "./camera-log";
import { ExtraTime, ExtraTimeSection } from "./outcome-and-time";
import { formatDateTime, runAction, runCommand } from "./recruitment-shared";

const EVENT_LABEL: Record<string, string> = {
  invited: "Invitation sent",
  resent: "Invitation resent (new link)",
  opened: "Link opened",
  started: "Started",
  resumed: "Resumed",
  autosaved: "Autosaved",
  support_requested: "Support requested",
  extra_time: "Extra time added",
  time_expired: "Time allowed ended",
  submitted: "Submitted",
};

/** HR's view of a candidate's assessment (guide §13). Answers appear only after submission. */
export function AssessmentResults({
  organisationId,
  applicationId,
  actor,
}: {
  organisationId: string;
  applicationId: string;
  actor: string;
}) {
  const view = hrAttemptView(organisationId, applicationId);
  if (!view) {
    return (
      <p className="rounded-xl border border-border-slate bg-white p-6 text-sm text-slate-500">
        Not invited yet. Use Send Assessment Invitation once you have reviewed the CV evidence.
      </p>
    );
  }
  const { attempt, version } = view;
  const score = attempt.score;
  const link = assessmentLink(attempt.token);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border-slate bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-bold text-navy">
              {attempt.assessmentName} v{attempt.assessmentVersion}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Invited {formatDateTime(attempt.invitedAt)} · link expires {formatDateTime(attempt.expiresAt)} · threshold snapshot v
              {attempt.thresholdSnapshotVersion}
              {attempt.resentCount ? ` · resent ${attempt.resentCount}×` : ""}
            </p>
          </div>
          <Badge variant={attempt.status === "submitted" ? "success" : attempt.status === "expired" ? "warning" : "info"}>
            {attempt.status === "in_progress" ? "In progress" : attempt.status.charAt(0).toUpperCase() + attempt.status.slice(1)}
          </Badge>
        </div>
        {attempt.status !== "submitted" ? (
          <p className="mt-3 text-xs text-slate-500">
            Candidate link (sent to their confirmed email):{" "}
            <a href={link} target="_blank" rel="noreferrer" className="font-mono text-navy underline">
              {link}
            </a>
            . You cannot see or change answers until the candidate submits.
          </p>
        ) : null}
      </section>

      {score ? (
        <section className="rounded-2xl border border-border-slate bg-white p-6 shadow-sm" aria-label="Assessment result">
          <h2 className="font-bold text-navy">Result</h2>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Score", score.percent === null ? "Pending" : `${score.percent}%`],
              ["Pass threshold", `${score.threshold}%`],
              ["Objective", `${score.objectivePoints}/${score.objectiveMax}`],
              ["Written", score.writtenMax ? `${score.writtenPoints}/${score.writtenMax}` : "—"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border-slate p-3">
                <p className="text-lg font-bold text-navy">{value}</p>
                <p className="text-xs text-slate-500">{label}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-sm text-navy">
            <Badge variant={score.outcome === "passed" ? "success" : score.outcome === "not_passed" ? "error" : "warning"}>
              {score.outcome === "passed" ? "Met the threshold" : score.outcome === "not_passed" ? "Below the threshold" : "Awaiting written scoring"}
            </Badge>{" "}
            {score.reason}
          </p>
          <p className="mt-2 text-xs text-slate-500">
            Scoring rule {score.scoringRuleVersion} · scored {formatDateTime(score.scoredAt)}. The Hiring Manager can override
            progression with a recorded reason.
          </p>
        </section>
      ) : null}

      {attempt.status === "submitted" && version ? (
        <section className="space-y-3" aria-label="Answers">
          <h2 className="font-bold text-navy">Answers</h2>
          {version.items.map((item, i) => {
            const answer = attempt.answers[item.id];
            if (item.responseType !== "case_response") {
              const chosen = item.options.find((o) => o.id === answer?.optionId);
              const correct = answer?.optionId === item.scoring.correctOptionId;
              return (
                <article key={item.id} className="rounded-xl border border-border-slate bg-white p-4">
                  <p className="text-xs font-semibold text-slate-500">
                    Q{i + 1} · {item.competency}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-navy">{item.text}</p>
                  <p className="mt-2 text-sm">
                    {chosen ? chosen.text : <span className="text-slate-400">Not answered</span>}{" "}
                    <Badge variant={correct ? "success" : "secondary"}>{correct ? `+${item.scoring.points}` : "0"}</Badge>
                  </p>
                </article>
              );
            }
            return (
              <WrittenAnswer
                key={item.id}
                index={i}
                item={item}
                text={answer?.text ?? ""}
                scored={attempt.writtenScores[item.id]}
                locked={!!score && score.outcome !== "awaiting_written_scoring"}
                onScore={(value, comment) =>
                  runAction(
                    () => scoreWrittenAnswer(organisationId, applicationId, item.id, value, comment, actor),
                    "Written answer scored.",
                  )
                }
              />
            );
          })}
        </section>
      ) : null}

      <ExtraTime attempt={attempt} organisationId={organisationId} actor={actor} />

      <CameraLogPanel organisationId={organisationId} applicationId={applicationId} stage="assessment" actor={actor} record={attempt} />

      <EventList events={attempt.events} />
    </div>
  );
}

const LIVE_STATE: Record<LiveAttempt["state"], { label: string; variant: "success" | "warning" | "info" }> = {
  invited: { label: "Invited", variant: "info" },
  in_progress: { label: "In progress", variant: "info" },
  submitted: { label: "Submitted", variant: "success" },
  expired: { label: "Expired", variant: "warning" },
};

/**
 * HR's view of a candidate's assessments from BCMS, newest first. BCMS scores the choice questions
 * itself; each answered written question is marked 0-5 here against its rubric, and the score is
 * worked out once every one is marked.
 */
export function LiveAssessmentResults({ organisationId, candidate }: { organisationId: string; candidate: Application }) {
  const attempts = candidate.liveAssessments;
  if (!attempts) return <p className="rounded-xl border border-border-slate bg-white p-6 text-sm text-slate-500">Loading assessment results…</p>;
  if (!attempts.length) {
    return (
      <p className="rounded-xl border border-border-slate bg-white p-6 text-sm text-slate-500">
        Not invited yet. Use Send Assessment Invitation once you have reviewed the CV evidence.
      </p>
    );
  }
  return (
    <div className="space-y-6">
      {attempts.map((attempt) => (
        <LiveAttemptView key={attempt.id} attempt={attempt} organisationId={organisationId} applicationId={candidate.id} />
      ))}
    </div>
  );
}

function LiveAttemptView({ attempt, organisationId, applicationId }: { attempt: LiveAttempt; organisationId: string; applicationId: string }) {
  const state = LIVE_STATE[attempt.state];
  const submitted = attempt.state === "submitted";
  const outcome =
    attempt.passed === true
      ? { label: "Met the pass mark", variant: "success" as const }
      : attempt.passed === false
        ? { label: "Below the pass mark", variant: "error" as const }
        : attempt.awaitingMarking
          ? { label: "Awaiting written scoring", variant: "warning" as const }
          : null;
  return (
    <div className="space-y-4" aria-label={`${attempt.assessmentName} attempt`}>
      <section className="rounded-2xl border border-border-slate bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-bold text-navy">
              {attempt.assessmentName}
              {attempt.version ? ` v${attempt.version}` : ""}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Invited {formatDateTime(attempt.invitedAt)}
              {submitted && attempt.submittedAt
                ? ` · submitted ${formatDateTime(attempt.submittedAt)}`
                : ` · link expires ${formatDateTime(attempt.expiresAt)}`}
            </p>
          </div>
          <div className="flex gap-2">
            {attempt.late ? <Badge variant="warning">Over the time allowed</Badge> : null}
            <Badge variant={state.variant}>{state.label}</Badge>
          </div>
        </div>
        {!submitted ? <p className="mt-3 text-xs text-slate-500">You cannot see the answers until the candidate submits.</p> : null}
      </section>

      {submitted ? (
        <section className="rounded-2xl border border-border-slate bg-white p-6 shadow-sm" aria-label="Assessment result">
          <h2 className="font-bold text-navy">Result</h2>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Score", attempt.score === null ? "Pending" : `${attempt.score}%`],
              ["Questions", attempt.total === null ? "—" : String(attempt.total)],
              ["Choice answers correct", attempt.correct === null ? "—" : String(attempt.correct)],
              ["Written to mark", attempt.written.length ? String(attempt.awaitingMarking) : "—"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-border-slate p-3">
                <p className="text-lg font-bold text-navy">{value}</p>
                <p className="text-xs text-slate-500">{label}</p>
              </div>
            ))}
          </div>
          {outcome ? (
            <p className="mt-3 text-sm text-navy">
              <Badge variant={outcome.variant}>{outcome.label}</Badge>
            </p>
          ) : null}
          <p className="mt-2 text-xs text-slate-500">
            Each question counts the same; a written mark of 5/5 counts as one correct answer. Unanswered questions score 0.
          </p>
        </section>
      ) : null}

      {submitted && attempt.written.length ? (
        <section className="space-y-3" aria-label="Written answers">
          <h2 className="font-bold text-navy">Written answers</h2>
          {attempt.written.map((w, i) => (
            <WrittenAnswer
              key={w.questionId}
              index={i}
              item={{ id: `${attempt.id}-${w.questionId}`, text: w.text, competency: w.title, scoring: { rubric: w.rubric } }}
              text={w.answer ?? ""}
              scored={w.mark ? { score: w.mark.score, maxScore: w.mark.maxScore, scorer: w.mark.by, at: w.mark.at, comment: w.mark.comment || undefined } : undefined}
              locked={false}
              maxScore={w.maxScore}
              onScore={(score, comment) => {
                void runCommand(
                  () => liveRecruitment.markWritten(organisationId, applicationId, attempt.id, w.questionId, score, comment),
                  "Written answer scored.",
                );
                return true;
              }}
            />
          ))}
        </section>
      ) : null}

      <ExtraTimeSection
        entries={attempt.extraTime}
        open={!submitted}
        onAdd={(minutes, reason) =>
          runCommand(() => liveRecruitment.giveExtraTime(organisationId, applicationId, attempt.id, minutes, reason), "Extra time added.")
        }
      />

      {attempt.camera ? (
        <CameraLogPanel
          organisationId={organisationId}
          applicationId={applicationId}
          stage="assessment"
          actor=""
          record={{ camera: attempt.camera, status: attempt.state, startedAt: attempt.startedAt, submittedAt: attempt.submittedAt }}
          onAllow={(reason) =>
            runCommand(
              () => liveRecruitment.waiveCamera(organisationId, applicationId, attempt.id, reason),
              "Candidate can continue without a camera.",
            )
          }
        />
      ) : null}

      <EventList events={attempt.events} />
    </div>
  );
}

function EventList({ events }: { events: Array<{ type: string; at: string; note?: string }> }) {
  if (!events.length) return null;
  return (
    <section className="rounded-2xl border border-border-slate bg-white p-5" aria-label="Attempt events">
      <h2 className="font-bold text-navy">Attempt and technical events</h2>
      <ul className="mt-2 space-y-1 text-sm text-slate-600">
        {[...events].reverse().map((e, i) => (
          <li key={`${e.type}-${e.at}-${i}`}>
            <span className="font-semibold text-navy">{EVENT_LABEL[e.type] ?? e.type}</span> · {formatDateTime(e.at)}
            {e.note ? <span className="text-slate-500"> — {e.note}</span> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function WrittenAnswer({
  index,
  item,
  text,
  scored,
  locked,
  onScore,
  maxScore,
}: {
  index: number;
  item: { id: string; text: string; competency: string; scoring: { rubric?: Array<{ score: number; descriptor: string }> } };
  text: string;
  scored?: { score: number; maxScore: number; scorer: string; at: string; comment?: string };
  locked: boolean;
  onScore: (score: number, comment: string) => boolean;
  /** Offer every whole score from 0 up to this (BCMS marks 0-5), each with its rubric line when it has one. */
  maxScore?: number;
}) {
  const [value, setValue] = useState<number | null>(scored?.score ?? null);
  const [comment, setComment] = useState(scored?.comment ?? "");
  const rubric = item.scoring.rubric ?? [];
  return (
    <article className="rounded-xl border border-border-slate bg-white p-4">
      <p className="text-xs font-semibold text-slate-500">
        Q{index + 1} · {item.competency} · written answer
      </p>
      <p className="mt-1 text-sm font-semibold text-navy">{item.text}</p>
      <blockquote className="mt-2 rounded-lg bg-slate-50 p-3 text-sm whitespace-pre-wrap text-navy">
        {text.trim() || <span className="text-slate-400">No answer given (scores 0).</span>}
      </blockquote>
      {text.trim() ? (
        <fieldset className="mt-3 space-y-1" disabled={locked}>
          <legend className="text-xs font-bold text-navy">Score against the approved rubric</legend>
          {(maxScore
            ? Array.from({ length: maxScore + 1 }, (_, n) => ({
                score: n,
                descriptor: rubric.find((l) => l.score === n)?.descriptor ?? (n === 0 ? "No relevant evidence in the answer." : ""),
              }))
            : [{ score: 0, descriptor: "No relevant evidence in the answer." }, ...rubric]
          ).map((level) => (
            <label key={level.score} className="flex items-start gap-2 text-sm text-slate-600">
              <input
                type="radio"
                name={`score-${item.id}`}
                className="mt-1"
                checked={value === level.score}
                onChange={() => setValue(level.score)}
                aria-label={`Score ${level.score}`}
              />
              <span>
                <span className="font-bold text-navy">{level.score}</span>
                {level.descriptor ? ` – ${level.descriptor}` : ""}
              </span>
            </label>
          ))}
          <label className="mt-2 block text-xs font-bold text-navy">
            Evidence for this score (optional)
            <Textarea className="mt-1 font-normal" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
          {!locked ? (
            <Button type="button" size="sm" className="mt-2" disabled={value === null} onClick={() => value !== null && onScore(value, comment)}>
              Save score
            </Button>
          ) : null}
        </fieldset>
      ) : null}
      {scored ? (
        <p className="mt-2 text-xs text-slate-500">
          Scored {scored.score}/{scored.maxScore} by {scored.scorer} · {formatDateTime(scored.at)}
          {scored.comment ? ` — "${scored.comment}"` : ""}
        </p>
      ) : null}
    </article>
  );
}
