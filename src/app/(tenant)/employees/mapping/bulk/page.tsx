import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import {
  BulkMappingView,
  listBulkMappingRows,
  listMappingRoles,
} from "@/features/employees";
import { LiveMappingView } from "@/features/employees/components/live-mapping-view";

export const metadata: Metadata = {
  title: "Bulk Mapping",
};

export default async function BulkMappingPage() {
  const [rows, roles] = await Promise.all([
    listBulkMappingRows(),
    listMappingRoles(),
  ]);
  return (
    <LiveSwitch
      live={<LiveMappingView title="Bulk Mapping" description="Select people and give them a job role together." start="unmapped" />}
      sample={<BulkMappingView initialRows={rows} roles={roles} />}
    />
  );
}
