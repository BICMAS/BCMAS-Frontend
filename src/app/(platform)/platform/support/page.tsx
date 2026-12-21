import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveSupportManagement, SupportManagementView } from "@/features/platform";

export const metadata: Metadata = {
  title: "Support Management",
};

export default function Page() {
  return <LiveSwitch live={<LiveSupportManagement />} sample={<SupportManagementView />} />;
}
