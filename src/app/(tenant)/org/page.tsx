import type { Metadata } from "next";
import { PageSuspense } from "@/components/shared/page-suspense";
import { OrgOverviewView } from "@/features/organisation";

export const metadata: Metadata = {
  title: "Organisation Overview",
};

export default function OrganisationOverviewPage() {
  // Signed in live, the overview reads the session cookie and fetches from BCMS, so it streams in.
  return (
    <PageSuspense>
      <OrgOverviewView />
    </PageSuspense>
  );
}
