import type { Metadata } from "next";

import {
  DepartmentsWorkspace,
  getDepartments,
} from "@/features/organisation";
import { PageSuspense } from "@/components/shared/page-suspense";

export const metadata: Metadata = {
  title: "Departments",
};

type PageProps = {
  searchParams: Promise<{ action?: string }>;
};

// Reads URL data, so the page streams in behind its own Suspense boundary.
export default function DepartmentsPage(props: PageProps) {
  return (
    <PageSuspense>
      <DepartmentsPageContent {...props} />
    </PageSuspense>
  );
}

async function DepartmentsPageContent({ searchParams }: PageProps) {
  const params = await searchParams;
  const departments = await getDepartments();

  return (
    <DepartmentsWorkspace
      initialDepartments={departments}
      openCreateOnMount={params.action === "new"}
    />
  );
}
