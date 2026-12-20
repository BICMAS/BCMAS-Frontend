import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { listSkills, SkillsLibraryView } from "@/features/skills";
import { LiveSkillsLibrary } from "@/features/skills/components/live-skills";

export const metadata: Metadata = {
  title: "Skills Library",
};

export default async function SkillsPage() {
  const skills = await listSkills();
  return <LiveSwitch live={<LiveSkillsLibrary />} sample={<SkillsLibraryView initialSkills={skills} />} />;
}
