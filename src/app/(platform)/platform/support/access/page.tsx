import type { Metadata } from "next";
import { Suspense } from "react";

import { LiveSwitch } from "@/components/bcms/live-switch";
import { LiveAssumedAccess, AssumedAccessView } from "@/features/platform";

export const metadata: Metadata = {
  title: "Assumed Access",
};

export default function Page() {
  return (
    <Suspense fallback={null}>
      <LiveSwitch live={<LiveAssumedAccess />} sample={<AssumedAccessView />} />
    </Suspense>
  );
}
