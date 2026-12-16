"use client";

import Link from "next/link";
import { useState } from "react";

import { AssessmentBadge, day, LevelSelect, Loaded, Panel } from "@/components/bcms/parts";
import { PageHeader } from "@/components/shared/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { CapabilityBadge } from "@/features/manager/components/live-team";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcms, useBcmsAction } from "@/lib/bcms-client/hooks";
import { levelText } from "@/lib/bcms-client/levels";
import type { Assessment, MemberCapabilities } from "@/lib/bcms-client/types";
import { useSessionStore } from "@/stores/session-store";

/** The current capability assessment, when there is one (GET /assessments/mine). */
function MyAssessment() {
  const mine = useBcms<{ assessment: Assessment | null }>("/assessments/mine");
  const results = useBcms<{ assessment: Assessment | null }>("/assessments/mine/results");
  // Not part of the organisation's plan: nothing to say.
  if (mine.error?.status === 403) return null;
  const released = results.data?.assessment;
  return (
    <Panel title="Capability assessment">
      <Loaded resource={mine} rows={2}>
        {({ assessment }) => (
          <div className="space-y-4 text-sm">
            {assessment ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-bold text-navy">
                    {assessment.cycle.name} <AssessmentBadge status={assessment.status} />
                  </p>
                  <p className="text-xs text-slate-500">
                    {assessment.submittedAt ? `Submitted ${day(assessment.submittedAt)}` : `Due ${day(assessment.deadline)}`}
                    {assessment.reviewer ? ` · reviewed by ${assessment.reviewer.name}` : ""}
                  </p>
                </div>
                <Link href="/me/assessments/current/start" className={buttonVariants({ size: "sm" })}>
                  {assessment.submittedAt ? "Open" : "Continue"}
                </Link>
              </div>
            ) : (
              <p className="text-slate-500">You have no assessment open at the moment.</p>
            )}
            {released && released.id !== assessment?.id ? (
              <Link href="/me/assessments/current/results" className="font-bold text-navy underline">
                Latest results: {released.cycle.name}
              </Link>
            ) : null}
          </div>
        )}
      </Loaded>
    </Panel>
  );
}

/** The employee's home: their assessment and the skills furthest from what their role needs. */
export function LiveEmployeeHome() {
  const firstName = useSessionStore((s) => s.user.name.split(" ")[0]);
  const me = useBcms<{ employee: MemberCapabilities }>("/me/capabilities");
  return (
    <div className="space-y-6">
      <PageHeader title={`Hello, ${firstName}!`} description="Your assessment and your skills at a glance." />
      <MyAssessment />
      <Loaded resource={me}>
        {({ employee }) => {
          const gaps = employee.skills.filter((s) => (s.gap ?? 0) > 0).sort((a, b) => b.gap! - a.gap!);
          return (
            <Panel
              title={employee.jobRole?.title ?? "Your skills"}
              description={`${employee.summary.skillsVerified} of ${employee.summary.skillsRequired} skills verified`}
              actions={
                <Link href="/me/skills" className={buttonVariants({ size: "sm", variant: "secondary" })}>
                  Role &amp; skills
                </Link>
              }
            >
              {gaps.length ? (
                <ul className="divide-y divide-border-slate text-sm">
                  {gaps.slice(0, 5).map((s) => (
                    <li key={s.skillKey} className="flex justify-between py-2">
                      <span className="font-bold text-navy">{s.name}</span>
                      <span className="text-slate-500">
                        {levelText(s.verifiedLevel)} → {levelText(s.requiredLevel)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">{employee.summary.skillsVerified ? "No gaps in your verified skills." : "Your gaps appear here once skills are verified."}</p>
              )}
            </Panel>
          );
        }}
      </Loaded>
    </div>
  );
}

/** The employee's role, its skills and their own rating of each (GET and PUT /me/capabilities). */
export function LiveMySkills() {
  const resource = useBcms<{ employee: MemberCapabilities }>("/me/capabilities");
  return (
    <div className="space-y-6">
      <PageHeader title="Role & Skills" description="What your role needs, and where you are." />
      <MyAssessment />
      <Loaded resource={resource}>{({ employee }) => <Skills employee={employee} onEmployee={(next) => resource.setData({ employee: next })} />}</Loaded>
    </div>
  );
}

function Skills({ employee, onEmployee }: { employee: MemberCapabilities; onEmployee: (employee: MemberCapabilities) => void }) {
  const { busy, run } = useBcmsAction();
  const [rated, setRated] = useState<Record<string, number>>({});
  const skills = Object.entries(rated).map(([skillKey, level]) => ({ skillKey, level }));
  return (
    <Panel
      title={employee.jobRole?.title ?? "You are not mapped to a job role yet"}
      description={employee.manager ? `What you rate here goes to ${employee.manager.fullName} to verify.` : "Rate yourself on the skills your role needs."}
      actions={
        skills.length ? (
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() =>
              void run(() => bcmsSend<{ employee: MemberCapabilities }>("PUT", "/me/capabilities", { skills }), "Sent to your manager").then((reply) => {
                if (!reply.ok) return;
                setRated({});
                onEmployee(reply.data.employee);
              })
            }
          >
            {busy ? "Sending…" : `Send ${skills.length} ${skills.length === 1 ? "rating" : "ratings"}`}
          </Button>
        ) : null
      }
    >
      {employee.skills.length === 0 ? <p className="text-sm text-slate-500">Your role has no approved skills yet.</p> : null}
      <ul className="divide-y divide-border-slate">
        {employee.skills.map((skill) => (
          <li key={skill.skillKey} className="grid gap-3 py-4 md:grid-cols-[1fr_14rem] md:items-center">
            <div>
              <p className="text-sm font-bold text-navy">
                {skill.name} <CapabilityBadge status={skill.status} />
              </p>
              <p className="text-xs text-slate-500">
                Needs {levelText(skill.requiredLevel)} · verified {levelText(skill.verifiedLevel)}
              </p>
            </div>
            <LevelSelect
              from={0}
              aria-label={`Your level for ${skill.name}`}
              placeholder="Not rated"
              value={rated[skill.skillKey] ?? skill.selfAssessedLevel}
              onChange={(level) =>
                setRated((current) => {
                  const next = { ...current };
                  if (level === null || level === skill.selfAssessedLevel) delete next[skill.skillKey];
                  else next[skill.skillKey] = level;
                  return next;
                })
              }
            />
          </li>
        ))}
      </ul>
    </Panel>
  );
}
