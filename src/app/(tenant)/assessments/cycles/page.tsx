import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveCycles } from "@/features/capability/components/live/live-cycles";
import { AssessmentCyclesView } from "@/features/ld";

export const metadata: Metadata = {
  title: "Assessment Cycles",
};

export default function Page() {
  return <LiveSwitch live={<LiveCycles />} sample={<AssessmentCyclesView />} />;
}
