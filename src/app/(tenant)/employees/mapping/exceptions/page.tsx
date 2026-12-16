import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import {
  listMappingExceptions,
  MappingExceptionsView,
} from "@/features/employees";
import { LiveMappingView } from "@/features/employees/components/live-mapping-view";

export const metadata: Metadata = {
  title: "Mapping Exceptions",
};

export default async function MappingExceptionsPage() {
  const { rows, metrics } = await listMappingExceptions();
  return (
    <LiveSwitch
      live={<LiveMappingView title="Mapping Exceptions" description="People whose job role does not fit what they do. Give them another role, or confirm it." start="exception" />}
      sample={<MappingExceptionsView initialRows={rows} initialMetrics={metrics} />}
    />
  );
}
