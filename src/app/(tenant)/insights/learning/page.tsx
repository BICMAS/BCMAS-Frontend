import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveLearningReport, LearningReportView } from "@/features/insights";

export const metadata: Metadata = {
  title: "Learning Report",
};

export default function Page() {
  return <LiveSwitch live={<LiveLearningReport />} sample={<LearningReportView />} />;
}
