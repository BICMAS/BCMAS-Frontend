import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { PageSuspense } from "@/components/shared/page-suspense";
import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import { getSkill, SkillDetailView } from "@/features/skills";
import { LiveSkillDetail } from "@/features/skills/components/live-skills";

export const metadata: Metadata = {
  title: "Skill Detail",
};

type PageProps = {
  params: Promise<{ skillId: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function SkillDetailPage(props: PageProps) {
  return (
    <PageSuspense>
      <SkillDetailPageContent {...props} />
    </PageSuspense>
  );
}

async function SkillDetailPageContent({ params }: PageProps) {
  const { skillId } = await params;
  const skill = await getSkill(skillId);
  // Signed in through BCMS, the skill comes from BCMS, so the sample data need not have it.
  if (!skill && !liveAuthEnabled()) notFound();
  return (
    <LiveSwitch
      live={<LiveSkillDetail skillId={skillId} />}
      sample={skill ? <SkillDetailView skill={skill} /> : <p className="text-sm text-slate-500">This skill is not in the sample data.</p>}
    />
  );
}
