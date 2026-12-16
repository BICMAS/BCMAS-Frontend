import type { Metadata } from "next";
import { Suspense } from "react";

import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { LiveSwitch } from "@/components/bcms/live-switch";
import {
  listEmployees,
  listMappingRoles,
  listMappingWorkspaces,
  MappingWorkspaceView,
} from "@/features/employees";
import { LiveMappingView } from "@/features/employees/components/live-mapping-view";

export const metadata: Metadata = {
  title: "Mapping Workspace",
};

export default async function MappingWorkspacePage() {
  const [employees, roles, workspaces] = await Promise.all([
    listEmployees(),
    listMappingRoles(),
    listMappingWorkspaces(),
  ]);

  return (
    <Suspense fallback={<LoadingSkeleton rows={3} />}>
      <LiveSwitch
        live={<LiveMappingView title="Mapping Workspace" description="Confirm the job role of each person whose mapping is still pending." start="pending" />}
        sample={<MappingWorkspaceView employees={employees} roles={roles} workspaces={workspaces} />}
      />
    </Suspense>
  );
}
