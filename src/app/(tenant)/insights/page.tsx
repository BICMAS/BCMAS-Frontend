import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveExecutiveInsights, ExecutiveInsightsView } from "@/features/insights";

export const metadata: Metadata = {
  title: "Executive Insights",
};

export default function Page() {
  return <LiveSwitch live={<LiveExecutiveInsights />} sample={<ExecutiveInsightsView />} />;
}
