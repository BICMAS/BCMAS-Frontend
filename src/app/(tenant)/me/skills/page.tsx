import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveMySkills } from "@/features/me/components/live-me";
import { MySkillsView } from "@/features/me";

export const metadata: Metadata = {
  title: "My Skills",
};

export default function MySkillsPage() {
  return <LiveSwitch live={<LiveMySkills />} sample={<MySkillsView />} />;
}
