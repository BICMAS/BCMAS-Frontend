"use client";

import { useState } from "react";
import { toast } from "sonner";

import { BcmsProblem, day } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { bcmsDownload, bcmsSend, problemsOf, type BcmsFailure, type BcmsReply } from "@/lib/bcms-client";
import { useBcms, useBcmsAction, type BcmsResource } from "@/lib/bcms-client/hooks";

import {
  evidenceLinkedTo,
  gainsThisYear,
  goalCurrentLevel,
  goalDueLabel,
  goalKind,
  timelineFromBcms,
  type BcmsEvidence,
  type BcmsGoal,
  type BcmsGoalList,
  type BcmsTimelineEvent,
} from "../services/live-growth";
import { GoalNotFound, GoalScreen } from "./growth-journey-view";
import { GrowthHubScreen } from "./growth-hub-view";
import { ProgressScreen } from "./progress-timeline-view";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** As many timeline events as BCMS returns at once. */
const TIMELINE = "/me/timeline?limit=200";

type Timeline = { events: BcmsTimelineEvent[] };

function toastFailure(reply: BcmsFailure) {
  const problems = problemsOf(reply);
  toast.error(reply.message, problems.length ? { description: problems.join(" ") } : undefined);
}

/** Waits for every resource; shows the first problem, with Try again reloading them all. */
function Waiting({ resources, rows = 5 }: { resources: Pick<BcmsResource<unknown>, "error" | "reload">[]; rows?: number }) {
  const failed = resources.find((r) => r.error)?.error;
  if (failed) return <BcmsProblem error={failed} onRetry={() => resources.forEach((r) => r.reload())} />;
  return <LoadingSkeleton variant="table" rows={rows} />;
}

/** The Growth Hub from BCMS: the employee's goals, their evidence locker and verified skills. */
export function LiveGrowthHub() {
  const goals = useBcms<BcmsGoalList>("/me/goals");
  const evidence = useBcms<{ evidence: BcmsEvidence[] }>("/me/evidence");
  const timeline = useBcms<Timeline>(TIMELINE);

  if (!goals.data || !evidence.data || !timeline.data) return <Waiting resources={[goals, evidence, timeline]} />;

  const gains = gainsThisYear(timeline.data.events, new Date());
  const files = new Map(evidence.data.evidence.map((e) => [e.id, e.files]));

  return (
    <GrowthHubScreen
      data={{
        goals: goals.data.goals
          .filter((g) => g.status !== "cancelled")
          .map((g) => ({
            id: g.id,
            title: g.title,
            kind: goalKind(g),
            currentLevel: goalCurrentLevel(g),
            targetLevel: g.targetLevel,
            dueLabel: goalDueLabel(g),
            progress: g.progress,
          })),
        evidence: evidence.data.evidence.map((e) => ({
          id: e.id,
          title: e.title,
          fileName: e.files[0]?.fileName ?? "",
          fileNames: e.files.map((f) => f.fileName),
          linkedTo: evidenceLinkedTo(e),
          when: day(e.createdAt),
          // The line manager's review in BCMS.
          status: e.review?.status ?? "awaiting_review",
          reviewNote: e.review?.status === "needs_more" ? e.review.note : null,
        })),
        progress: goals.data.summary.averageProgress ?? 0,
        summary: gains.length ? (
          <>
            You&apos;ve had <strong>{gains.length === 1 ? "1 skill" : `${gains.length} skills`} verified</strong> this year. Keep going.
          </>
        ) : (
          "Add evidence to your goals to build towards verification."
        ),
        gains: gains.map((g) => ({ name: g.name, label: `Verified L${g.level}` })),
      }}
      onCreate={async (title) => {
        const reply = await bcmsSend<{ goal: BcmsGoal }>("POST", "/me/goals", { title: title.trim() });
        if (!reply.ok) {
          toastFailure(reply);
          return null;
        }
        goals.reload();
        return reply.data.goal.id;
      }}
      onOpenEvidence={async (id) => {
        for (const file of files.get(id) ?? []) {
          const problem = await bcmsDownload(`/me/evidence/${id}/files/${file.id}`, file.fileName);
          if (problem) {
            toast.error(problem);
            return;
          }
        }
      }}
    />
  );
}

/** Progress, and completing or reopening, for a live goal (BCMS refuses progress on a closed goal). */
function GoalProgress({ goal, onSaved }: { goal: BcmsGoal; onSaved: (goal: BcmsGoal) => void }) {
  const [value, setValue] = useState(String(goal.progress));
  const { busy, run } = useBcmsAction();
  const active = goal.status === "active";
  const progress = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(progress) && progress >= 0 && progress <= 100;

  const save = async (patch: Record<string, unknown>, message: string) => {
    const reply: BcmsReply<{ goal: BcmsGoal }> = await run(() => bcmsSend("PATCH", `/me/goals/${goal.id}`, patch), message);
    if (reply.ok) {
      onSaved(reply.data.goal);
      setValue(String(reply.data.goal.progress));
    }
  };

  return (
    <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-border-slate pt-4">
      <label className="text-[10px] font-bold tracking-widest text-slate-400 uppercase">
        Progress (%)
        <Input
          type="number"
          min={0}
          max={100}
          className="mt-2 w-24 font-medium normal-case"
          value={value}
          disabled={!active || busy}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={!active || busy || !valid || progress === goal.progress}
        onClick={() => void save({ progress }, "Progress saved")}
      >
        Save progress
      </Button>
      {active ? (
        <Button type="button" size="sm" disabled={busy} onClick={() => void save({ status: "completed" }, "Goal completed")}>
          Mark complete
        </Button>
      ) : (
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void save({ status: "active" }, "Goal reopened")}>
          Reopen goal
        </Button>
      )}
    </div>
  );
}

/** One goal from BCMS, with the evidence added for it. */
export function LiveGoal({ goalId }: { goalId: string }) {
  const valid = UUID.test(goalId);
  const resource = useBcms<{ goal: BcmsGoal }>(valid ? `/me/goals/${goalId}` : null);
  if (!valid || resource.error?.status === 404) return <GoalNotFound />;
  if (!resource.data) return <Waiting resources={[resource]} />;

  const { goal } = resource.data;
  const practices = [...new Set((goal.evidence ?? []).map((e) => e.title))];
  return (
    <GoalScreen
      goal={{
        title: goal.title,
        kind: goalKind(goal),
        dueLabel: goalDueLabel(goal),
        objective: goal.description || "No description yet.",
        progress: goal.progress,
        learning: null,
        practices: practices.length ? practices : ["No practice evidence yet."],
      }}
      progressControls={<GoalProgress key={goal.updatedAt} goal={goal} onSaved={(g) => resource.setData({ goal: g })} />}
    />
  );
}

/** Submit Evidence and the Growth Journey from BCMS. Evidence goes to the employee's own locker. */
export function LiveProgress() {
  const goals = useBcms<BcmsGoalList>("/me/goals?status=active");
  const timeline = useBcms<Timeline>(TIMELINE);
  if (!goals.data || !timeline.data) return <Waiting resources={[goals, timeline]} />;

  return (
    <ProgressScreen
      goals={goals.data.goals.map((g) => ({ id: g.id, title: g.title }))}
      events={timelineFromBcms(timeline.data.events)}
      savedMessage="Evidence added to your locker"
      onSubmit={async ({ goalId, title, notes, files }) => {
        const body = new FormData();
        body.append("title", title);
        body.append("kind", "work");
        if (notes) body.append("notes", notes);
        if (goalId) body.append("goalId", goalId);
        for (const file of files) body.append("files", file);
        const reply = await bcmsSend<{ evidence: BcmsEvidence }>("POST", "/me/evidence", body);
        if (!reply.ok) {
          toastFailure(reply);
          return false;
        }
        timeline.reload();
        return true;
      }}
    />
  );
}
