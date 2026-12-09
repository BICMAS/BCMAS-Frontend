import type { Metadata } from "next";

import { OrganisationSettingsView } from "@/features/organisation";

export const metadata: Metadata = {
  title: "Organisation Settings",
};

export default function Page() {
  return <OrganisationSettingsView />;
}
