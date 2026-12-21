import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveTeamMatrix, TeamMatrixView } from "@/features/ld";

export const metadata: Metadata = {
  title: "Team Development Matrix",
};

export default function Page() {
  return <LiveSwitch live={<LiveTeamMatrix />} sample={<TeamMatrixView />} />;
}
