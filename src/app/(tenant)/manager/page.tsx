import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveTeamDashboard } from "@/features/manager/components/live-team";
import { TeamDashboardView } from "@/features/manager";

export const metadata: Metadata = {
  title: "Team Dashboard",
};

export default function Page() {
  return <LiveSwitch live={<LiveTeamDashboard />} sample={<TeamDashboardView />} />;
}
