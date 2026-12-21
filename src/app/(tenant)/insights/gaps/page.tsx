import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveGapAnalysis, GapAnalysisView } from "@/features/insights";

export const metadata: Metadata = {
  title: "Capability Gap Analysis",
};

export default function Page() {
  return <LiveSwitch live={<LiveGapAnalysis />} sample={<GapAnalysisView />} />;
}
