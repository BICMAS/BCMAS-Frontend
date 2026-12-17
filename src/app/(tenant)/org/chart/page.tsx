import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { getOrgChart, OrgChartView } from "@/features/organisation";
import { LiveOrgChart } from "@/features/organisation/components/live-org-chart";

export const metadata: Metadata = {
  title: "Org Chart",
};

export default async function OrgChartPage() {
  const root = await getOrgChart();
  return <LiveSwitch live={<LiveOrgChart />} sample={<OrgChartView root={root} />} />;
}
