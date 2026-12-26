import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { RoutePlaceholder } from "@/components/shared/route-placeholder";
import { LiveSecuritySettings } from "@/features/authentication/components/live-security-settings";

export const metadata: Metadata = {
  title: "Security Settings",
};

export default function Page() {
  return <LiveSwitch live={<LiveSecuritySettings />} sample={<RoutePlaceholder title="Security Settings" />} />;
}
