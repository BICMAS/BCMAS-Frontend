import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { FrameworkSettingsView, getFramework } from "@/features/skills";
import { LiveFrameworkSettings } from "@/features/skills/components/live-skills";

export const metadata: Metadata = {
  title: "Framework Settings",
};

export default async function FrameworkSettingsPage() {
  const levels = await getFramework();
  return <LiveSwitch live={<LiveFrameworkSettings />} sample={<FrameworkSettingsView initialLevels={levels} />} />;
}
