import type { Metadata } from "next";

import {
  DepartmentsWorkspace,
  getDepartments,
} from "@/features/organisation";
import { LiveProblem } from "@/features/organisation/components/live-problem";
import { loadLiveStructure } from "@/features/organisation/services/live-structure";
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
  // Signed in live: the departments from BCMS. Otherwise the sample ones.
  const live = await loadLiveStructure();
  if (live && !live.ok) return <LiveProblem title="Departments & Roles" path="/org/departments" problem={live} />;
  const departments = live ? live.departments : await getDepartments();

  return (
    <DepartmentsWorkspace
      initialDepartments={departments}
      live={live !== null}
      openCreateOnMount={params.action === "new"}
    />
  );
}
