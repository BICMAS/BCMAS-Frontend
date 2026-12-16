import type { Metadata } from "next";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { UserManagementView } from "@/features/accounts";
import { LiveUsersView } from "@/features/accounts/components/live-users-view";

export const metadata: Metadata = {
  title: "User Management",
};

export default function Page() {
  return <LiveSwitch live={<LiveUsersView />} sample={<UserManagementView />} />;
}
