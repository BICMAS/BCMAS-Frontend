import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveOrganisationSettings, OrganisationSettingsView } from "@/features/organisation";

export const metadata: Metadata = {
  title: "Organisation Settings",
};

export default function Page() {
  return <LiveSwitch live={<LiveOrganisationSettings />} sample={<OrganisationSettingsView />} />;
}
