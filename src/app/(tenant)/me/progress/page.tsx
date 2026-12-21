import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveProgress, ProgressTimelineView } from "@/features/me";

export const metadata: Metadata = {
  title: "Progress Timeline",
};

export default function ProgressTimelinePage() {
  return <LiveSwitch live={<LiveProgress />} sample={<ProgressTimelineView />} />;
}
