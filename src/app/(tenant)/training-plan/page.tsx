import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveTrainingPlan, TrainingPlanView } from "@/features/ld";

export const metadata: Metadata = {
  title: "Training Plan",
};

export default function Page() {
  return <LiveSwitch live={<LiveTrainingPlan />} sample={<TrainingPlanView />} />;
}
