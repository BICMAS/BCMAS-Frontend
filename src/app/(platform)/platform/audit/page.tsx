import type { Metadata } from "next";
import { Suspense } from "react";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LivePlatformAudit, PlatformAuditView } from "@/features/platform";

export const metadata: Metadata = {
  title: "Platform Audit Logs",
};

export default function Page() {
  return (
    <Suspense fallback={null}>
      <LiveSwitch live={<LivePlatformAudit />} sample={<PlatformAuditView />} />
    </Suspense>
  );
}
