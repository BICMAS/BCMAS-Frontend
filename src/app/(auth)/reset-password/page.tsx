import type { Metadata } from "next";

import { ForgotPasswordForm } from "@/features/authentication";
import { LiveSetPasswordForm } from "@/features/authentication/components/live-set-password-form";
import { liveAuthEnabled } from "@/features/authentication/services/live-auth";

export const metadata: Metadata = {
  title: "Reset Password",
};

/** With live sign-in, the link in BCMS's reset email opens here (`?token=`). */
export default function Page() {
  return liveAuthEnabled() ? <LiveSetPasswordForm purpose="reset" /> : <ForgotPasswordForm />;
}
