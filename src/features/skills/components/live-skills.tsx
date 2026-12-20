"use client";

import { useCallback } from "react";

import { BcmsProblem } from "@/components/bcms/parts";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { FrameworkSettingsView } from "@/features/skills/components/framework-settings-view";
import { SkillDetailView } from "@/features/skills/components/skill-detail-view";
import { SkillsLibraryView } from "@/features/skills/components/skills-library-view";
import {
  type BcmsFrameworkLevel,
  type BcmsSkill,
  DEFAULT_FRAMEWORK,
  duplicateSkill,
  FRAMEWORK_PATH,
  frameworkFromBcms,
  frameworkToBcms,
  saveFramework,
  skillFromBcms,
  skillPath,
  SKILLS_PATH,
  updateSkill,
} from "@/features/skills/services/live-skills";
import type { FrameworkLevel, SkillRecord } from "@/features/skills/types";
import type { BcmsFailure } from "@/lib/bcms-client";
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

/** The organisation's skills library from BCMS, inactive skills included (shown as drafts). */
export function LiveSkillsLibrary() {
  const skills = useBcms<{ skills: BcmsSkill[] }>(SKILLS_PATH);
  const canEdit = useCan(MANAGE);
  const { run } = useBcmsAction();

  const onDuplicate = useCallback(
    async (skill: SkillRecord) => {
      const reply = await run(() => duplicateSkill(skill));
      return reply.ok ? skillFromBcms(reply.data.skill, DEFAULT_FRAMEWORK) : null;
    },
    [run],
  );

  if (!skills.data) return <Waiting title="Skills Library" error={skills.error} onRetry={skills.reload} />;
  return (
    <SkillsLibraryView
      initialSkills={skills.data.skills.map((s) => skillFromBcms(s, DEFAULT_FRAMEWORK))}
      onDuplicate={onDuplicate}
      showDuplicateSuggestions={false}
      canEdit={canEdit}
    />
  );
}

/** One skill from BCMS, with the organisation's levels. Publish makes it active; Save draft, inactive. */
export function LiveSkillDetail({ skillId }: { skillId: string }) {
  const skill = useBcms<{ skill: BcmsSkill }>(skillPath(skillId));
  const framework = useBcms<{ levels: BcmsFrameworkLevel[] }>(FRAMEWORK_PATH);
  const canEdit = useCan(MANAGE);
  const { run } = useBcmsAction();
  const { setData } = skill;

  const onSave = useCallback(
    async (details: { name: string; description: string }, status: SkillRecord["status"]) => {
      const reply = await run(() => updateSkill(skillId, { ...details, isActive: status === "published" }));
      if (reply.ok) setData(reply.data);
      return reply.ok;
    },
    [run, setData, skillId],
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
      levelsReadOnly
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
