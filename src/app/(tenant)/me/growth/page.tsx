import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveGrowthHub, GrowthHubView } from "@/features/me";

export const metadata: Metadata = {
  title: "Growth Hub",
};

export default function GrowthHubPage() {
  return <LiveSwitch live={<LiveGrowthHub />} sample={<GrowthHubView />} />;
}
