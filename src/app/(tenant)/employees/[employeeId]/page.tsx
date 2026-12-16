import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EmployeeProfileView, getEmployee } from "@/features/employees";
import { LiveEmployeeProfile } from "@/features/employees/components/live-employee-profile";
import { liveAuthEnabled } from "@/features/authentication/services/live-auth";
import { LiveSwitch } from "@/components/bcms/live-switch";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Employee Profile",
};

type PageProps = {
  params: Promise<{ employeeId: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function EmployeeProfilePage(props: PageProps) {
  return (
    <PageSuspense>
      <EmployeeProfilePageContent {...props} />
    </PageSuspense>
  );
}

async function EmployeeProfilePageContent({ params }: PageProps) {
  const { employeeId } = await params;
  const employee = await getEmployee(employeeId);
  if (!employee && !liveAuthEnabled()) notFound();
  return (
    <LiveSwitch
      live={<LiveEmployeeProfile employeeId={employeeId} />}
      sample={employee ? <EmployeeProfileView employee={employee} /> : <p className="text-sm text-slate-500">This employee is not in the sample data.</p>}
    />
  );
}
