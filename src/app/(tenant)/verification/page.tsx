import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveVerificationOverview } from "@/features/capability/components/live/live-assessment-lists";
import { VerificationOverviewView } from "@/features/verification";

export const metadata: Metadata = {
  title: "Verification Overview",
};

export default function Page() {
  return <LiveSwitch live={<LiveVerificationOverview />} sample={<VerificationOverviewView />} />;
}
