import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveResults } from "@/features/capability/components/live/live-assessment-lists";
import { VerificationResultsView } from "@/features/verification";

export const metadata: Metadata = {
  title: "Verification Results",
};

export default function Page() {
  return <LiveSwitch live={<LiveResults />} sample={<VerificationResultsView />} />;
}
