import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import {
  EmployeeDirectoryView,
  getEmployeeDirectoryMetrics,
  listEmployees,
} from "@/features/employees";
import { LiveEmployeesView } from "@/features/employees/components/live-employees-view";

export const metadata: Metadata = {
  title: "Employee Directory",
};

export default async function EmployeesPage() {
  const [employees, metrics] = await Promise.all([
    listEmployees(),
    getEmployeeDirectoryMetrics(),
  ]);
  return (
    <LiveSwitch
      live={<LiveEmployeesView />}
      sample={<EmployeeDirectoryView initialEmployees={employees} metrics={metrics} />}
    />
  );
}
