import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveReviewQueue } from "@/features/capability/components/live/live-assessment-lists";
import { TeamVerificationView } from "@/features/verification";

export const metadata: Metadata = {
  title: "Team Verification",
};

export default function Page() {
  return <LiveSwitch live={<LiveReviewQueue />} sample={<TeamVerificationView />} />;
}
