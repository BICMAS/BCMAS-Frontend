import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveTemplateLibrary } from "@/features/assessment-library/components/live-templates";
import { CentralLibraryView } from "@/features/assessment-library";

export const metadata: Metadata = {
  title: "Central Assessment Library",
};

export default function Page() {
  return <LiveSwitch live={<LiveTemplateLibrary />} sample={<CentralLibraryView />} />;
}
