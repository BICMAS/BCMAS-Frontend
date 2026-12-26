"use client";

import { useCallback, useMemo, useState } from "react";

import { BcmsProblem } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { FrameworkSettingsView } from "@/features/skills/components/framework-settings-view";
import { GenerateSkillsButton } from "@/features/skills/components/generate-skills-dialog";
import { NewSkillDialog } from "@/features/skills/components/new-skill-dialog";
import { SkillDetailView } from "@/features/skills/components/skill-detail-view";
import { SkillsLibraryView } from "@/features/skills/components/skills-library-view";
import {
  type BcmsDuplicatePair,
  type BcmsFrameworkLevel,
  type BcmsSkill,
  DEFAULT_FRAMEWORK,
  DUPLICATES_PATH,
  duplicateSkill,
  FRAMEWORK_PATH,
  frameworkFromBcms,
  frameworkToBcms,
  isShown,
  levelsToSave,
  saveFramework,
  skillFromBcms,
  skillPath,
  SKILLS_PATH,
  updateSkill,
} from "@/features/skills/services/live-skills";
import type { FrameworkLevel, SkillLevel, SkillRecord } from "@/features/skills/types";
import type { BcmsFailure } from "@/lib/bcms-client";
import type { JobRoleSummary } from "@/lib/bcms-client/types";
import { useBcms, useBcmsAction, useCan } from "@/lib/bcms-client/hooks";

/** Changing skills and the framework needs structure.manage; BCMS checks again on every call. */
const MANAGE = "structure.manage";

function Waiting({ title, error, onRetry }: { title: string; error: BcmsFailure | null; onRetry: () => void }) {
  return (
    <div className="space-y-6">
      <PageHeader title={title} />
      {error ? <BcmsProblem error={error} onRetry={onRetry} /> : <LoadingSkeleton variant="table" rows={5} />}
    </div>
  );
}

/** The organisation's skills library from BCMS: drafts and published skills, with likely duplicates. */
export function LiveSkillsLibrary() {
  const skills = useBcms<{ skills: BcmsSkill[] }>(SKILLS_PATH);
  const framework = useBcms<{ levels: BcmsFrameworkLevel[] }>(FRAMEWORK_PATH);
  const duplicates = useBcms<{ pairs: BcmsDuplicatePair[] }>(DUPLICATES_PATH);
  const canEdit = useCan(MANAGE);
  const { run } = useBcmsAction();
  // Generate with AI bases its suggestions on the job roles; only fetched for people who can add skills.
  const jobRoles = useBcms<{ jobRoles: JobRoleSummary[] }>(canEdit ? "/job-roles" : null);
  // The library view keeps its own list, so it starts again from BCMS after skills are added.
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const { reload } = skills;

  const roles = useMemo(
    () => (jobRoles.data?.jobRoles ?? []).filter((r) => r.isActive).map((r) => ({ title: r.title, department: r.department?.name ?? null })),
    [jobRoles.data],
  );
  const existing = useMemo(() => (skills.data?.skills ?? []).map((s) => s.name), [skills.data]);
  const shown = useMemo(() => (skills.data?.skills ?? []).filter(isShown), [skills.data]);
  const levels = framework.data?.levels ?? DEFAULT_FRAMEWORK;
  // Until BCMS answers (or if it can't), there are no duplicate suggestions to show.
  const duplicateSkillIds = useMemo(
    () => [...new Set((duplicates.data?.pairs ?? []).flatMap((p) => p.skills.map((s) => s.id)))],
    [duplicates.data],
  );
  const onAdded = useCallback(() => {
    reload();
    setRevision((n) => n + 1);
  }, [reload]);

  const onDuplicate = useCallback(
    async (skill: SkillRecord) => {
      const own = skills.data?.skills.find((s) => s.id === skill.id)?.levels ?? [];
      const reply = await run(() => duplicateSkill(skill, own));
      return reply.ok ? skillFromBcms(reply.data.skill, levels) : null;
    },
    [run, skills.data, levels],
  );

  if (!skills.data) return <Waiting title="Skills Library" error={skills.error} onRetry={skills.reload} />;
  return (
    <>
      <SkillsLibraryView
        key={`${revision}-${skills.data.skills.length}-${framework.data ? "f" : ""}`}
        initialSkills={shown.map((s) => skillFromBcms(s, levels))}
        onDuplicate={onDuplicate}
        duplicateSkillIds={duplicateSkillIds}
        canEdit={canEdit}
        extraActions={canEdit ? <GenerateSkillsButton existing={existing} roles={roles} onAdded={onAdded} /> : null}
        onNewSkill={() => setCreating(true)}
      />
      {creating ? <NewSkillDialog onCreated={onAdded} onClose={() => setCreating(false)} /> : null}
    </>
  );
}

/**
 * One skill from BCMS. Its levels show its own descriptions, or the organisation's framework where it
 * has none; a level changed here becomes the skill's own. Publish and Save draft set its status.
 */
export function LiveSkillDetail({ skillId }: { skillId: string }) {
  const skill = useBcms<{ skill: BcmsSkill }>(skillPath(skillId));
  const framework = useBcms<{ levels: BcmsFrameworkLevel[] }>(FRAMEWORK_PATH);
  const canEdit = useCan(MANAGE);
  const { run } = useBcmsAction();
  const { setData } = skill;

  const current = skill.data?.skill.levels;
  const frameworkLevels = framework.data?.levels;
  const onSave = useCallback(
    async (details: { name: string; description: string }, status: SkillRecord["status"], edited: SkillLevel[]) => {
      const levels = levelsToSave(edited, frameworkLevels ?? DEFAULT_FRAMEWORK, current ?? []);
      const reply = await run(() =>
        updateSkill(skillId, { ...details, status: status === "published" ? "published" : "draft", levels }),
      );
      if (reply.ok) setData(reply.data);
      return reply.ok;
    },
    [run, setData, skillId, current, frameworkLevels],
  );

  if (!skill.data || !framework.data) {
    const failed = skill.error ?? framework.error;
    return <Waiting title="Skill Detail" error={failed} onRetry={skill.error ? skill.reload : framework.reload} />;
  }
  return (
    <SkillDetailView
      key={skill.data.skill.id}
      skill={skillFromBcms(skill.data.skill, framework.data.levels)}
      onSave={onSave}
      canEdit={canEdit}
    />
  );
}

/** The organisation's seven levels from BCMS: their names and descriptions can change. */
export function LiveFrameworkSettings() {
  const framework = useBcms<{ levels: BcmsFrameworkLevel[] }>(FRAMEWORK_PATH);
  const canEdit = useCan(MANAGE);
  const { run } = useBcmsAction();

  const save = useCallback(
    async (levels: BcmsFrameworkLevel[]): Promise<FrameworkLevel[] | null> => {
      const reply = await run(() => saveFramework(levels));
      return reply.ok ? frameworkFromBcms(reply.data.levels) : null;
    },
    [run],
  );

  if (!framework.data) return <Waiting title="Framework Settings" error={framework.error} onRetry={framework.reload} />;
  return (
    <FrameworkSettingsView
      initialLevels={frameworkFromBcms(framework.data.levels)}
      onSave={(levels) => save(frameworkToBcms(levels))}
      onReset={() => save(DEFAULT_FRAMEWORK)}
      fixedScale
      canEdit={canEdit}
    />
  );
}
