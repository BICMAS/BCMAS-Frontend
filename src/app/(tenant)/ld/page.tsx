import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LdDashboardView, LiveLdDashboard } from "@/features/ld";

export const metadata: Metadata = {
  title: "L&D Dashboard",
};

export default function Page() {
  return <LiveSwitch live={<LiveLdDashboard />} sample={<LdDashboardView />} />;
}
