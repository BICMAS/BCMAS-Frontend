import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { BulkUploadView, getOrgUploads } from "@/features/organisation";

export const metadata: Metadata = {
  title: "Bulk Upload",
};

export default async function BulkUploadPage() {
  const uploads = await getOrgUploads();
  return <LiveSwitch live={<BulkUploadView initialUploads={[]} live />} sample={<BulkUploadView initialUploads={uploads} />} />;
}
