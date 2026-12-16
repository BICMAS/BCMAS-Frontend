"use client";

import Link from "next/link";
import { useState } from "react";
import { DownloadIcon } from "lucide-react";
import { toast } from "sonner";

import { FormDialog, TextDialog } from "@/components/bcms/dialogs";
import { AssessmentBadge, day, LevelSelect, Loaded, Panel } from "@/components/bcms/parts";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { bcmsDownload, bcmsSend } from "@/lib/bcms-client";
import { useBcms, useBcmsAction, useCan } from "@/lib/bcms-client/hooks";
import { levelText } from "@/lib/bcms-client/levels";
import type { Assessment, AssessmentItem, Decision, Evidence } from "@/lib/bcms-client/types";
import { useSessionStore } from "@/stores/session-store";

import { DecisionDialog, EvidenceDialog, ExtensionDialog, ReviewerDialog, WrittenExample } from "./live-assessment-dialogs";
import { canDecide, canDecideSecond, canDisagree, evidenceItems, selfAssessmentOpen } from "./rules";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECISION: Record<Decision["decision"], [string, "success" | "warning" | "error"]> = {
  verified: ["Verified", "success"],
  more_evidence: ["More evidence asked for", "warning"],
  not_verified: ["Not verified", "error"],
};
const KIND = { work: "Work example", certificate: "Certificate", explanation: "Explanation" } as const;

/** An assessment by its id, or the signed-in employee's own ("current"): the open one, or their latest results. */
export function LiveAssessment({ assessmentId, results = false }: { assessmentId: string; results?: boolean }) {
  const path = UUID.test(assessmentId) ? `/assessments/${assessmentId}` : results ? "/assessments/mine/results" : "/assessments/mine";
  const resource = useBcms<{ assessment: Assessment | null }>(path);
  return (
    <Loaded resource={resource} rows={6}>
      {({ assessment }) =>
        assessment ? (
          <Detail assessment={assessment} onAssessment={(next) => resource.setData({ assessment: next })} />
        ) : (
          <EmptyState
            title={results ? "No results yet" : "No assessment is open"}
            description={results ? "Your results appear here once they are released." : "When a cycle starts, your assessment appears here."}
            action={
              <Link href="/me/skills" className={buttonVariants({ variant: "secondary" })}>
                Role &amp; skills
              </Link>
            }
          />
        )
      }
    </Loaded>
  );
}

type Open =
  | { kind: "evidence" | "submit" | "extension" | "reviewer" | "adjustment" }
  | { kind: "respond"; index: number; request: string }
  | { kind: "decide" | "second" | "assign" | "disagree"; item: AssessmentItem };

function Detail({ assessment: a, onAssessment }: { assessment: Assessment; onAssessment: (a: Assessment) => void }) {
  const userId = useSessionStore((s) => s.user.id.replace(/^live-/, ""));
  const manages = useCan("assessments.manage") && a.viewer.canSeeAll;
  const { busy, run } = useBcmsAction();
  const [open, setOpen] = useState<Open | null>(null);
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const path = `/assessments/${a.id}`;
  const rating = selfAssessmentOpen(a, today);
  const evidenceFor = evidenceItems(a, today);
  const canRun = (a.viewer.isReviewer || manages) && !a.releasedAt && a.cycle.status === "active";
  const close = () => setOpen(null);
  const saved = (next: Assessment) => {
    close();
    onAssessment(next);
  };
  async function send(method: "POST" | "PUT", sub: string, body: unknown, success?: string) {
    const reply = await run(() => bcmsSend<{ assessment: Assessment }>(method, `${path}${sub}`, body), success);
    if (reply.ok) saved(reply.data.assessment);
  }
  const rated = a.items.filter((i) => i.self !== null).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={a.viewer.isEmployee ? a.cycle.name : a.employee.name}
        description={`${a.employee.jobRoleTitle} · ${a.viewer.isEmployee ? a.cycle.period : a.cycle.name}`}
        actions={
          <>
            <AssessmentBadge status={a.status} />
            {canRun ? (
              <>
                {a.submittedAt ? null : (
                  <Button type="button" variant="secondary" onClick={() => setOpen({ kind: "extension" })}>
                    Give more time
                  </Button>
                )}
                <Button type="button" variant="secondary" onClick={() => setOpen({ kind: "reviewer" })}>
                  Change reviewer
                </Button>
              </>
            ) : null}
            {rating ? (
              <Button type="button" onClick={() => setOpen({ kind: "submit" })} disabled={rated < a.items.length}>
                Submit
              </Button>
            ) : null}
          </>
        }
      />

      <Panel title="Progress">
        <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-4">
          {[
            ["Self-assessment", a.submittedAt ? `Submitted ${day(a.submittedAt)}` : `${rated} of ${a.items.length} rated`],
            ["Deadline", `${day(a.deadline)}${a.extension ? " (extended)" : ""}`],
            ["Reviewer", a.reviewer?.name ?? "—"],
            ["Results", a.releasedAt ? `Released ${day(a.releasedAt)}` : "Not released"],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="font-bold text-navy">{value}</dd>
            </div>
          ))}
        </dl>
        {rating ? (
          <p className="mt-4 text-sm text-slate-600">
            Rate yourself on every skill, then submit. Your ratings are saved as you go.
            {a.cycle.evidenceRequiredFrom ? ` Add evidence for any skill you rate ${a.cycle.evidenceRequiredFrom} or above.` : ""}
          </p>
        ) : null}
        {a.viewer.isEmployee && !a.submittedAt && !rating ? <p className="mt-4 text-sm text-slate-600">The time to submit has passed. Ask your reviewer for more time if you need it.</p> : null}
        {a.viewer.isEmployee && a.releasedAt && a.disagreeUntil && today <= a.disagreeUntil ? (
          <p className="mt-4 text-sm text-slate-600">If you disagree with a level, say so by {day(a.disagreeUntil)}. Someone else will look again.</p>
        ) : null}
      </Panel>

      <Panel title={`Skills (${a.items.length})`}>
        <ul className="divide-y divide-border-slate">
          {a.items.map((item) => (
            <li key={item.id} className="space-y-3 py-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="font-bold text-navy">
                    {item.name} {item.essential ? <Badge variant="info">Essential</Badge> : null} <Result item={item} />
                  </p>
                  <p className="text-xs text-slate-500">
                    The role needs {levelText(item.required)}
                    {rating ? "" : ` · self-rated ${levelText(item.self)}`}
                  </p>
                </div>
                {rating ? (
                  <div className="w-full sm:w-56">
                    <LevelSelect
                      aria-label={`Your level for ${item.name}`}
                      value={item.self}
                      disabled={busy}
                      onChange={(level) => (level === null ? undefined : void send("PUT", `/items/${item.id}/self-rating`, { level }))}
                    />
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {canDecide(a, item) ? (
                      <Button type="button" size="sm" variant={item.decision ? "secondary" : "default"} aria-label={`${item.decision ? "Change decision for" : "Decide"} ${item.name}`} onClick={() => setOpen({ kind: "decide", item })}>
                        {item.decision ? "Change decision" : "Decide"}
                      </Button>
                    ) : null}
                    {canDecideSecond(item, userId) ? (
                      <Button type="button" size="sm" onClick={() => setOpen({ kind: "second", item })}>
                        Decide the disagreement
                      </Button>
                    ) : null}
                    {manages && item.disagreement && !item.disagreement.outcome ? (
                      <Button type="button" size="sm" variant="secondary" onClick={() => setOpen({ kind: "assign", item })}>
                        {item.disagreement.reviewerUserId ? "Change second reviewer" : "Assign second reviewer"}
                      </Button>
                    ) : null}
                    {canDisagree(a, item, today) ? (
                      <Button type="button" size="sm" variant="secondary" aria-label={`Disagree with ${item.name}`} onClick={() => setOpen({ kind: "disagree", item })}>
                        Disagree
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
              {rating ? <WrittenExample assessmentId={a.id} item={item} onSaved={onAssessment} /> : item.written ? <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">{item.written}</p> : null}
              {item.decision ? <DecisionNote decision={item.decision} /> : null}
              {item.disagreement ? (
                <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  <strong>Disagreement raised {day(item.disagreement.at)}:</strong> {item.disagreement.reason}
                  {item.disagreement.outcome ? ` · ${item.disagreement.outcome === "upheld" ? "The level was upheld." : "The level was changed."}` : " · Waiting for a second review."}
                </p>
              ) : null}
              {item.evidenceIds.length ? (
                <p className="text-xs text-slate-500">
                  Evidence:{" "}
                  {a.evidence
                    .filter((e) => item.evidenceIds.includes(e.id))
                    .map((e) => e.title)
                    .join(", ")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </Panel>

      <Panel
        title={`Evidence (${a.evidence.length})`}
        actions={
          evidenceFor.length ? (
            <Button type="button" size="sm" onClick={() => setOpen({ kind: "evidence" })}>
              Add evidence
            </Button>
          ) : null
        }
      >
        {a.evidence.length ? (
          <ul className="divide-y divide-border-slate">
            {a.evidence.map((e) => (
              <EvidenceRow key={e.id} assessment={a} evidence={e} />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No evidence yet.</p>
        )}
      </Panel>

      {a.adjustments.length || (a.viewer.isEmployee && a.cycle.status === "active") ? (
        <Panel
          title="Reasonable adjustments"
          description="Changes that help someone take part fairly, such as another format or more time."
          actions={
            a.viewer.isEmployee && a.cycle.status === "active" ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => setOpen({ kind: "adjustment" })}>
                Ask for an adjustment
              </Button>
            ) : null
          }
        >
          <ul className="divide-y divide-border-slate text-sm">
            {a.adjustments.map((r) => (
              <li key={r.index} className="space-y-1 py-3">
                <p className="text-navy">{r.request}</p>
                {r.response ? (
                  <p className="text-slate-600">
                    <strong>{typeof r.response.by === "string" ? r.response.by : (r.response.by?.name ?? "Reply")}:</strong> {r.response.text}
                  </p>
                ) : a.viewer.isReviewer || manages ? (
                  <Button type="button" size="sm" variant="secondary" onClick={() => setOpen({ kind: "respond", index: r.index, request: r.request })}>
                    Reply
                  </Button>
                ) : (
                  <p className="text-slate-500">Waiting for a reply.</p>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {a.events.length ? (
        <details className="rounded-xl border border-border-slate bg-white p-6 text-sm">
          <summary className="cursor-pointer font-bold text-navy">Activity</summary>
          <ul className="mt-4 space-y-2">
            {a.events.map((e, i) => (
              <li key={i} className="text-slate-600">
                <span className="text-slate-400">{day(e.at)}</span> {e.actor}: {e.action}
                {e.detail ? ` (${e.detail})` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {open?.kind === "evidence" ? <EvidenceDialog assessmentId={a.id} items={evidenceFor} today={today} onClose={close} onSaved={saved} /> : null}
      {open?.kind === "decide" || open?.kind === "second" ? <DecisionDialog assessmentId={a.id} item={open.item} second={open.kind === "second"} onClose={close} onSaved={saved} /> : null}
      {open?.kind === "assign" ? <ReviewerDialog assessmentId={a.id} item={open.item} onClose={close} onSaved={saved} /> : null}
      {open?.kind === "reviewer" ? <ReviewerDialog assessmentId={a.id} onClose={close} onSaved={saved} /> : null}
      {open?.kind === "extension" ? <ExtensionDialog assessmentId={a.id} endsOn={a.cycle.endsOn} verifyBy={a.cycle.verifyBy} onClose={close} onSaved={saved} /> : null}
      {open?.kind === "submit" ? (
        <FormDialog
          title="Submit your self-assessment?"
          description={`${a.reviewer?.name ?? "Your reviewer"} will see it. You cannot change your ratings afterwards.`}
          submitLabel="Submit"
          busy={busy}
          onClose={close}
          onSubmit={() => void send("POST", "/submit", undefined, "Self-assessment submitted")}
        />
      ) : null}
      {open?.kind === "disagree" ? (
        <TextDialog
          title={`Disagree with ${open.item.name}?`}
          description="You can do this once for each skill."
          label="Why do you disagree?"
          submitLabel="Send"
          minLength={15}
          busy={busy}
          onClose={close}
          onSubmit={(reason) => void send("POST", `/items/${open.item.id}/disagreement`, { reason }, "Sent for a second review")}
        />
      ) : null}
      {open?.kind === "adjustment" ? (
        <TextDialog
          title="Ask for an adjustment"
          label="What would help?"
          submitLabel="Send"
          minLength={3}
          maxLength={500}
          busy={busy}
          onClose={close}
          onSubmit={(request) => void send("POST", "/adjustments", { request }, "Request sent")}
        />
      ) : null}
      {open?.kind === "respond" ? (
        <TextDialog
          title="Reply to the request"
          description={open.request}
          label="Reply"
          submitLabel="Send"
          minLength={3}
          busy={busy}
          onClose={close}
          onSubmit={(text) => void send("POST", `/adjustments/${open.index}/response`, { text }, "Reply sent")}
        />
      ) : null}
    </div>
  );
}

function Result({ item }: { item: AssessmentItem }) {
  if (item.outcome?.awaitingEvidence) return <Badge variant="warning">Waiting for evidence</Badge>;
  if (item.outcome) {
    return (
      <Badge variant={item.outcome.result === "verified" ? "success" : "error"}>
        {item.outcome.result === "verified" ? "Verified" : "Not verified"}
        {item.outcome.level !== null ? ` at ${item.outcome.level}` : ""}
      </Badge>
    );
  }
  return item.decision ? <Badge variant={DECISION[item.decision.decision][1]}>{DECISION[item.decision.decision][0]}</Badge> : null;
}

function DecisionNote({ decision }: { decision: Decision }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-600">
      <p>
        <strong>{decision.by?.name ?? "Reviewer"}</strong>
        {typeof decision.level === "number" ? ` · ${levelText(decision.level)}` : ""} · {day(decision.at)}
      </p>
      {decision.feedback ? <p className="mt-1">{decision.feedback}</p> : null}
      {decision.nextAction ? (
        <p className="mt-1">
          <strong>Next:</strong> {decision.nextAction}
        </p>
      ) : null}
    </div>
  );
}

function EvidenceRow({ assessment, evidence }: { assessment: Assessment; evidence: Evidence }) {
  return (
    <li className="space-y-2 py-4 text-sm">
      <p className="font-bold text-navy">
        {evidence.title} <Badge variant="secondary">{KIND[evidence.kind]}</Badge>
      </p>
      <p className="text-xs text-slate-500">
        Added {day(evidence.addedAt)}
        {evidence.workDate ? ` · work done ${day(evidence.workDate)}` : ""} · for{" "}
        {assessment.items
          .filter((i) => evidence.skillKeys.includes(i.skillKey))
          .map((i) => i.name)
          .join(", ")}
      </p>
      {evidence.notes ? <p className="text-slate-600">{evidence.notes}</p> : null}
      {evidence.files.length ? (
        <div className="flex flex-wrap gap-2">
          {evidence.files.map((file) => (
            <Button
              key={file.id}
              type="button"
              size="sm"
              variant="secondary"
              onClick={() =>
                void bcmsDownload(`/assessments/${assessment.id}/evidence/${evidence.id}/files/${file.id}`, file.fileName).then((problem) => {
                  if (problem) toast.error(problem);
                })
              }
            >
              <DownloadIcon aria-hidden /> {file.fileName}
            </Button>
          ))}
        </div>
      ) : null}
    </li>
  );
}
