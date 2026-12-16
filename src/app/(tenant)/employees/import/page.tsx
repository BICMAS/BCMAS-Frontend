import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import {
  EmployeeImportView,
  listEmployeeImports,
} from "@/features/employees";
import { LiveEmployeeImport } from "@/features/employees/components/live-employee-import";

export const metadata: Metadata = {
  title: "Bulk Employee Import",
};

export default async function EmployeeImportPage() {
  const imports = await listEmployeeImports();
  return <LiveSwitch live={<LiveEmployeeImport />} sample={<EmployeeImportView initialImports={imports} />} />;
}
