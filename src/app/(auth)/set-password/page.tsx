import type { Metadata } from "next";

import { ActivateAccountForm } from "@/features/authentication";

export const metadata: Metadata = {
  title: "Set Your Password",
};

/** Where an invitation link lands (`/set-password?token=…`); the same screen as Activate Account. */
export default function Page() {
  return <ActivateAccountForm />;
}
