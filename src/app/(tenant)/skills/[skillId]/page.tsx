import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { getSkill, SkillDetailView } from "@/features/skills";
import { PageSuspense } from "@/components/shared/page-suspense";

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
  if (!skill) notFound();
  return <SkillDetailView skill={skill} />;
}
