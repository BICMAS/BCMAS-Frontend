"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DownloadIcon } from "lucide-react";
import { toast } from "sonner";

import { day, LevelSelect, Loaded, MappingBadge, Panel } from "@/components/bcms/parts";
import { DataTable, type DataTableColumn } from "@/components/shared/data-table";
import { PageHeader } from "@/components/shared/page-header";
import { SearchField } from "@/components/shared/search-field";
import { StatCard } from "@/components/shared/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { BcmsEvidence } from "@/features/me/services/live-growth";
import { bcmsDownload, bcmsSend } from "@/lib/bcms-client";
import { useBcms, useBcmsAction } from "@/lib/bcms-client/hooks";
import { levelText } from "@/lib/bcms-client/levels";
import type { Capability, MemberCapabilities, SkillGap, TeamMember, TeamOverview } from "@/lib/bcms-client/types";

const percent = (value: number | null) => (value === null ? "—" : `${Math.round(value)}%`);
const PRIORITY = { critical: "error", moderate: "warning", minor: "secondary" } as const;

/** The Manager Hub: the signed-in manager's direct reports (GET /manager/team/overview). */
export function LiveTeamDashboard() {
  const overview = useBcms<TeamOverview>("/manager/team/overview?gapLimit=all");
  const [exporting, setExporting] = useState(false);
  return (
    <Loaded resource={overview}>
      {({ team, cards, actions, skillGaps, pendingVerification }) => (
        <div className="space-y-6">
          <PageHeader
            title="Team Dashboard"
            description={team.name ? `${team.name} team` : undefined}
            actions={
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={exporting}
                  onClick={() => {
                    setExporting(true);
                    void bcmsDownload("/manager/team/export", "team-report.csv").then((problem) => {
                      setExporting(false);
                      if (problem) toast.error(problem);
                    });
                  }}
                >
                  <DownloadIcon aria-hidden /> {exporting ? "Exporting…" : "Export team report"}
                </Button>
                <Link href="/manager/team" className={buttonVariants()}>
                  Open the team
                </Link>
              </>
            }
          />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatCard label="Team size" value={String(cards.teamSize)} />
            <StatCard label="Average capability" value={percent(cards.averageCapabilityScore.percent)} />
            <StatCard label="Waiting for you" value={String(cards.pendingVerification)} />
            {cards.skillsImproved.available ? (
              <StatCard label="Skills improved" value={cards.skillsImproved.value === null ? "—" : String(cards.skillsImproved.value)} />
            ) : null}
          </div>
          <ActionCentre actions={(actions ?? []).filter((a) => a.available)} />
          <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Waiting for your verification">
              {pendingVerification.employees.length === 0 ? (
                <p className="text-sm text-slate-500">Nobody is waiting.</p>
              ) : (
                <ul className="divide-y divide-border-slate text-sm">
                  {pendingVerification.employees.map((e) => (
                    <li key={e.employeeId} className="flex items-center justify-between gap-3 py-3">
                      <div>
                        <p className="font-bold text-navy">{e.fullName}</p>
                        <p className="text-xs text-slate-500">
                          {e.skillsToDecide} {e.skillsToDecide === 1 ? "skill" : "skills"} · submitted {day(e.submittedAt)}
                        </p>
                      </div>
                      <Link href={`/manager/team/${e.employeeId}`} className={buttonVariants({ size: "sm", variant: "secondary" })}>
                        Review
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Team skill gaps" description="How far verified levels fall short of what each role needs.">
              <SkillGaps gaps={skillGaps.items} />
            </Panel>
          </div>
        </div>
      )}
    </Loaded>
  );
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Where each Manager Action Centre action is done, and how its count reads. */
const ACTIONS: Record<string, { href: string; detail: (n: number) => string }> = {
  complete_assessments: { href: "/manager/team", detail: (n) => `${plural(n, "person has", "people have")} skills not yet assessed` },
  verify_capabilities: { href: "/verification/team", detail: (n) => `${plural(n, "person is", "people are")} waiting for your verification` },
  review_development_plans: { href: "/ai/plans", detail: (n) => `${plural(n, "plan needs", "plans need")} attention` },
  follow_up_learning: { href: "/training-plan", detail: (n) => `${plural(n, "learning activity is", "learning activities are")} overdue` },
};

/** The Manager Action Centre: what BCMS says needs the manager, each linking to where it is done. */
function ActionCentre({ actions }: { actions: NonNullable<TeamOverview["actions"]> }) {
  const shown = actions.filter((a) => a.key in ACTIONS);
  if (!shown.length) return null;
  return (
    <Panel title="Manager Action Centre" description="Pending actions that need your attention.">
      <ul className="divide-y divide-border-slate text-sm">
        {shown.map((a) => (
          <li key={a.key} className="flex items-center justify-between gap-3 py-3">
            <div>
              <p className="font-bold text-navy">{a.label}</p>
              <p className="text-xs text-slate-500">{a.pending ? ACTIONS[a.key]!.detail(a.pending) : "Nothing pending"}</p>
            </div>
            <Link href={ACTIONS[a.key]!.href} className={buttonVariants({ size: "sm", variant: a.pending ? "default" : "secondary" })}>
              Open
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function SkillGaps({ gaps }: { gaps: SkillGap[] }) {
  if (!gaps.length) return <p className="text-sm text-slate-500">No gaps among verified skills.</p>;
  return (
    <ul className="max-h-96 divide-y divide-border-slate overflow-y-auto text-sm">
      {gaps.map((gap) => (
        <li key={gap.skillKey} className="flex items-center justify-between gap-3 py-3">
          <div>
            <p className="font-bold text-navy">{gap.name}</p>
            <p className="text-xs text-slate-500">
              {gap.averageGap} {gap.averageGap === 1 ? "level" : "levels"} short on average · {gap.employeesAffected} of {gap.employeesAssessed} people
            </p>
          </div>
          <Badge variant={PRIORITY[gap.priority] ?? "secondary"}>{gap.priority}</Badge>
        </li>
      ))}
    </ul>
  );
}

/** The manager's direct reports (GET /manager/team). */
export function LiveTeamDirectory() {
  const router = useRouter();
  const team = useBcms<{ members: TeamMember[] }>("/manager/team");
  const [search, setSearch] = useState("");
  const columns: DataTableColumn<TeamMember>[] = [
    {
      id: "name",
      header: "Team member",
      cell: (m) => (
        <div>
          <Link href={`/manager/team/${m.id}`} className="font-bold text-navy hover:underline" onClick={(e) => e.stopPropagation()}>
            {m.fullName}
          </Link>
          <p className="text-xs text-slate-500">{m.email}</p>
        </div>
      ),
    },
    { id: "role", header: "Job role", cell: (m) => m.jobRole?.title ?? "—" },
    { id: "mapping", header: "Mapping", cell: (m) => <MappingBadge status={m.mappingStatus} /> },
    { id: "verified", header: "Skills verified", cell: (m) => `${m.summary.skillsVerified} of ${m.summary.skillsRequired}` },
    { id: "pending", header: "Waiting for you", cell: (m) => (m.summary.pendingVerification ? <Badge variant="warning">{m.summary.pendingVerification}</Badge> : "—") },
    { id: "score", header: "Capability", cell: (m) => percent(m.summary.score) },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title="Team Directory" description="Your direct reports and where their skills stand." />
      <Loaded resource={team}>
        {({ members }) => (
          <>
            <SearchField value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name or job role…" aria-label="Search the team" />
            <DataTable
              columns={columns}
              data={members.filter((m) => `${m.fullName} ${m.jobRole?.title ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()))}
              emptyMessage={members.length ? "Nobody matches." : "Nobody reports to you in BCMS yet."}
              onRowClick={(m) => router.push(`/manager/team/${m.id}`)}
            />
          </>
        )}
      </Loaded>
    </div>
  );
}

const SKILL_STATUS: Record<Capability["status"], ["success" | "warning" | "secondary", string]> = {
  verified: ["success", "Verified"],
  pending_verification: ["warning", "To verify"],
  not_assessed: ["secondary", "Not assessed"],
};
export const CapabilityBadge = ({ status }: { status: Capability["status"] }) => <Badge variant={SKILL_STATUS[status][0]}>{SKILL_STATUS[status][1]}</Badge>;

/** One report's skills, with the manager's decision on each (POST /manager/team/members/{id}/capabilities/verify). */
export function LiveMemberDetail({ memberId }: { memberId: string }) {
  const resource = useBcms<{ member: MemberCapabilities }>(`/manager/team/members/${memberId}/capabilities`);
  return (
    <Loaded resource={resource}>
      {({ member }) => (
        <div className="space-y-6">
          <Member member={member} onMember={(next) => resource.setData({ member: next })} />
          <MemberEvidence memberId={member.id} />
        </div>
      )}
    </Loaded>
  );
}

const REVIEW_BADGE = {
  accepted: { label: "Accepted", variant: "success" },
  needs_more: { label: "More Needed", variant: "warning" },
} as const;

/**
 * The report's own evidence from their Growth Hub, newest first: the manager accepts each piece or
 * asks for more with a note (POST /manager/team/members/{id}/evidence/{evidenceId}/review). The
 * report is notified either way.
 */
function MemberEvidence({ memberId }: { memberId: string }) {
  const resource = useBcms<{ evidence: BcmsEvidence[] }>(`/manager/team/members/${memberId}/evidence`);
  const { busy, run } = useBcmsAction();
  const [asking, setAsking] = useState<string | null>(null);
  const [note, setNote] = useState("");

  async function review(evidence: BcmsEvidence, status: "accepted" | "needs_more") {
    const reply = await run(
      () =>
        bcmsSend<{ evidence: BcmsEvidence }>("POST", `/manager/team/members/${memberId}/evidence/${evidence.id}/review`, {
          status,
          ...(status === "needs_more" ? { note: note.trim() } : {}),
        }),
      status === "accepted" ? `Accepted "${evidence.title}"` : `Asked for more on "${evidence.title}"`,
    );
    if (reply.ok) {
      setAsking(null);
      setNote("");
      resource.setData({ evidence: (resource.data?.evidence ?? []).map((e) => (e.id === evidence.id ? reply.data.evidence : e)) });
    }
  }

  async function open(evidence: BcmsEvidence, file: BcmsEvidence["files"][number]) {
    const problem = await bcmsDownload(`/manager/team/members/${memberId}/evidence/${evidence.id}/files/${file.id}`, file.fileName);
    if (problem) toast.error(problem);
  }

  return (
    <Panel title="Evidence" description="What they have added to their Growth Hub. Accept it, or say what more you need.">
      <Loaded resource={resource}>
        {({ evidence }) =>
          evidence.length === 0 ? (
            <p className="text-sm text-slate-500">They have not added any evidence yet.</p>
          ) : (
            <ul className="divide-y divide-border-slate">
              {evidence.map((e) => (
                <li key={e.id} className="space-y-2 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-navy">
                        {e.title}{" "}
                        <Badge variant={e.review ? REVIEW_BADGE[e.review.status].variant : "info"}>
                          {e.review ? REVIEW_BADGE[e.review.status].label : "Awaiting Review"}
                        </Badge>
                      </p>
                      <p className="text-xs text-slate-500">
                        {e.goal ? `Goal: ${e.goal.title}` : e.skill ? `Skill: ${e.skill.name}` : "Not linked"} · {day(e.createdAt)}
                      </p>
                      {e.notes ? <p className="mt-1 text-xs text-slate-600">{e.notes}</p> : null}
                      {e.review?.status === "needs_more" && e.review.note ? <p className="mt-1 text-xs text-slate-500">You asked: {e.review.note}</p> : null}
                      {e.files.length ? (
                        <div className="mt-1 flex flex-wrap gap-2">
                          {e.files.map((f) => (
                            <button key={f.id} type="button" className="text-xs font-bold text-navy underline" onClick={() => void open(e, f)}>
                              {f.fileName}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    {asking === e.id ? null : (
                      <div className="flex gap-2">
                        <Button type="button" size="sm" disabled={busy || e.review?.status === "accepted"} onClick={() => void review(e, "accepted")}>
                          Accept
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => {
                            setAsking(e.id);
                            setNote("");
                          }}
                        >
                          Ask for More
                        </Button>
                      </div>
                    )}
                  </div>
                  {asking === e.id ? (
                    <div className="space-y-2">
                      <label className="block text-xs font-bold text-navy">
                        What more do you need?
                        <Textarea className="mt-1 font-normal" rows={2} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
                      </label>
                      <div className="flex gap-2">
                        <Button type="button" size="sm" disabled={busy || note.trim().length < 3} onClick={() => void review(e, "needs_more")}>
                          Send
                        </Button>
                        <Button type="button" size="sm" variant="secondary" onClick={() => setAsking(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </Panel>
  );
}

function Member({ member, onMember }: { member: MemberCapabilities; onMember: (member: MemberCapabilities) => void }) {
  const { busy, run } = useBcmsAction();
  const [chosen, setChosen] = useState<Record<string, number>>({});
  const decisions = Object.entries(chosen).map(([skillKey, verifiedLevel]) => ({ skillKey, verifiedLevel }));

  async function save() {
    const reply = await run(
      () => bcmsSend<{ member: MemberCapabilities }>("POST", `/manager/team/members/${member.id}/capabilities/verify`, { decisions }),
      `${decisions.length} ${decisions.length === 1 ? "skill" : "skills"} verified`,
    );
    if (reply.ok) {
      setChosen({});
      onMember(reply.data.member);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={member.fullName}
        description={member.jobRole?.title ?? "Not mapped to a job role"}
        breadcrumbs={
          <Link href="/manager/team" className="text-sm text-slate-500 hover:underline">
            Team Directory
          </Link>
        }
        actions={
          decisions.length ? (
            <Button type="button" disabled={busy} onClick={() => void save()}>
              {busy ? "Saving…" : `Save ${decisions.length} ${decisions.length === 1 ? "decision" : "decisions"}`}
            </Button>
          ) : null
        }
      />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Capability" value={percent(member.summary.score)} />
        <StatCard label="Verified" value={`${member.summary.skillsVerified} of ${member.summary.skillsRequired}`} />
        <StatCard label="To verify" value={String(member.summary.pendingVerification)} />
        <StatCard label="Not assessed" value={String(member.summary.notAssessed)} />
      </div>
      <Panel title="Skills" description="Choose the level you have seen, then save your decisions.">
        {member.skills.length === 0 ? <p className="text-sm text-slate-500">Their job role has no approved skills yet.</p> : null}
        <ul className="divide-y divide-border-slate">
          {member.skills.map((skill) => (
            <li key={skill.skillKey} className="grid gap-3 py-4 md:grid-cols-[1fr_14rem] md:items-center">
              <div>
                <p className="text-sm font-bold text-navy">
                  {skill.name} <CapabilityBadge status={skill.status} />
                </p>
                <p className="text-xs text-slate-500">
                  Needs {levelText(skill.requiredLevel)} · says {levelText(skill.selfAssessedLevel)} · verified {levelText(skill.verifiedLevel)}
                  {skill.gap !== null && skill.gap > 0 ? ` · ${skill.gap} short` : ""}
                </p>
              </div>
              <LevelSelect
                from={0}
                aria-label={`Verified level for ${skill.name}`}
                placeholder="No change"
                value={chosen[skill.skillKey] ?? null}
                onChange={(level) =>
                  setChosen((current) => {
                    const next = { ...current };
                    if (level === null) delete next[skill.skillKey];
                    else next[skill.skillKey] = level;
                    return next;
                  })
                }
              />
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
