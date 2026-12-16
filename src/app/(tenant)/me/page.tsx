import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveEmployeeHome } from "@/features/me/components/live-me";
import { EmployeeHomeView } from "@/features/me";

export const metadata: Metadata = {
  title: "Employee Home",
};

export default function EmployeeHomePage() {
  return <LiveSwitch live={<LiveEmployeeHome />} sample={<EmployeeHomeView />} />;
}
