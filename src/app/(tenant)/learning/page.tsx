import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveLearningLibrary, LearningCatalogueView } from "@/features/ld";

export const metadata: Metadata = {
  title: "Learning Catalogue",
};

export default function Page() {
  return <LiveSwitch live={<LiveLearningLibrary />} sample={<LearningCatalogueView />} />;
}
