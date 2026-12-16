"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { AssessmentBadge, day, Loaded, Panel } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { useBcms } from "@/lib/bcms-client/hooks";
import { levelText } from "@/lib/bcms-client/levels";
import type { AssessmentSummary, Disagreement } from "@/lib/bcms-client/types";
import { useSessionStore } from "@/stores/session-store";

/** Where this person opens someone's assessment: the HR Business Partner portal has no Verification pages. */
function useAssessmentHref() {
  const hrbp = useSessionStore((s) => s.user.portal === "hr_ld_admin");
  return (id: string) => (hrbp ? `/me/assessments/${id}/review` : `/verification/evidence/${id}`);
}

export function AssessmentTable({ assessments, emptyMessage = "No assessments." }: { assessments: AssessmentSummary[]; emptyMessage?: string }) {
  const router = useRouter();
  const href = useAssessmentHref();
  const columns: DataTableColumn<AssessmentSummary>[] = [
    {
      id: "employee",
      header: "Employee",
      cell: (a) => (
        <div>
          <Link href={href(a.id)} className="font-bold text-navy hover:underline" onClick={(e) => e.stopPropagation()}>
            {a.employee.name}
          </Link>
          <p className="text-xs text-slate-500">{a.employee.jobRoleTitle}</p>
        </div>
      ),
    },
    { id: "cycle", header: "Cycle", cell: (a) => a.cycle.name },
    { id: "reviewer", header: "Reviewer", cell: (a) => a.reviewer?.name ?? "—" },
    { id: "progress", header: "Decided", cell: (a) => `${a.counts.decided} of ${a.counts.skills}` },
    { id: "submitted", header: "Submitted", cell: (a) => day(a.submittedAt) },
    { id: "status", header: "Status", cell: (a) => <AssessmentBadge status={a.status} /> },
  ];
  return <DataTable columns={columns} data={assessments} emptyMessage={emptyMessage} onRowClick={(a) => router.push(href(a.id))} />;
}

/** Assessments the signed-in person reviews in active cycles (GET /assessments/review-queue). */
export function LiveReviewQueue() {
  const queue = useBcms<{ assessments: AssessmentSummary[] }>("/assessments/review-queue");
  return (
    <div className="space-y-6">
      <PageHeader title="Verification Queue" description="Assessments you review in the current cycles." />
      <Loaded resource={queue}>{({ assessments }) => <AssessmentTable assessments={assessments} emptyMessage="You have nobody to review right now." />}</Loaded>
    </div>
  );
}

/** Released results the signed-in person may see (GET /assessments/results). */
export function LiveResults() {
  const results = useBcms<{ assessments: AssessmentSummary[] }>("/assessments/results");
  return (
    <div className="space-y-6">
      <PageHeader title="Verification Results" description="The latest released assessment of each person you can see." />
      <Loaded resource={results}>{({ assessments }) => <AssessmentTable assessments={assessments} emptyMessage="No results have been released yet." />}</Loaded>
    </div>
  );
}

/** Reviews waiting and levels employees disagree with (GET /disagreements). */
export function LiveVerificationOverview() {
  const href = useAssessmentHref();
  const queue = useBcms<{ assessments: AssessmentSummary[] }>("/assessments/review-queue");
  const disagreements = useBcms<{ disagreements: Disagreement[] }>("/disagreements");
  return (
    <div className="space-y-6">
      <PageHeader
        title="Verification"
        description="Reviews and second reviews."
        actions={
          <Link href="/verification/results" className={buttonVariants({ variant: "secondary" })}>
            Released results
          </Link>
        }
      />
      <Panel title="For you to review">
        <Loaded resource={queue}>
          {({ assessments }) => {
            const ready = assessments.filter((a) => a.submittedAt && a.counts.decided < a.counts.skills);
            return <AssessmentTable assessments={ready} emptyMessage="Nothing is waiting for your decision." />;
          }}
        </Loaded>
      </Panel>
      <Panel title="Disagreements" description="Someone other than the original reviewer decides these.">
        <Loaded resource={disagreements}>
          {({ disagreements: open }) =>
            open.length === 0 ? (
              <p className="text-sm text-slate-500">No open disagreements.</p>
            ) : (
              <ul className="divide-y divide-border-slate text-sm">
                {open.map((d) => (
                  <li key={`${d.assessmentId}-${d.skill.id}`} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <p className="font-bold text-navy">
                        {d.employee}: {d.skill.name}{" "}
                        {d.secondReviewer ? <Badge variant="info">With {d.secondReviewer.name ?? "a second reviewer"}</Badge> : <Badge variant="warning">No second reviewer</Badge>}
                      </p>
                      <p className="text-xs text-slate-500">
                        {d.cycle.name} · original level {levelText(d.originalDecision?.level)} · raised {day(d.at)}
                      </p>
                      <p className="mt-1 text-slate-600">“{d.reason}”</p>
                    </div>
                    <Link href={href(d.assessmentId)} className={buttonVariants({ size: "sm", variant: "secondary" })}>
                      Open
                    </Link>
                  </li>
                ))}
              </ul>
            )
          }
        </Loaded>
      </Panel>
    </div>
  );
}
