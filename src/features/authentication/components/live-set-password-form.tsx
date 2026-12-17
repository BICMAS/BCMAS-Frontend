"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRoundIcon, Loader2Icon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getNavigationConfig } from "@/config/navigation";
import { AuthCard } from "@/features/authentication/components/auth-card";
import { PasswordField } from "@/features/authentication/components/password-field";
import { PasswordStrength } from "@/features/authentication/components/password-strength";
import { TextField } from "@/features/authentication/components/text-field";
import { setPasswordSchema, type SetPasswordInput } from "@/features/authentication/schemas/auth-schemas";
import { liveSetPassword } from "@/features/authentication/services/live-auth";
import { useSessionStore } from "@/stores/session-store";

/** The token from an invitation link: `?token=` or `#token=` (also `#code=`). */
function tokenFromAddress() {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.slice(1));
  return query.get("token") ?? hash.get("token") ?? hash.get("code");
}

/** Read once per visit: the address is cleaned straight after, so later reads must not change it. */
let linkToken: string | null | undefined;
const readLinkToken = () => (linkToken === undefined ? (linkToken = tokenFromAddress()) : linkToken);
const noSubscription = () => () => {};

/**
 * Sets the person's password with the BCMS backend, from an invitation or a reset email: its link, or a
 * typed code. `sentTo` is the address a reset email was just asked for.
 */
export function LiveSetPasswordForm({ purpose = "invite", sentTo }: { purpose?: "invite" | "reset"; sentTo?: string }) {
  const reset = purpose === "reset";
  const router = useRouter();
  const setLiveUser = useSessionStore((s) => s.setLiveUser);
  const token = useSyncExternalStore(noSubscription, readLinkToken, () => null);
  const [tokenRejected, setTokenRejected] = useState(false);
  const fromLink = Boolean(token) && !tokenRejected;
  const { control, handleSubmit, formState, setError, setValue } = useForm<SetPasswordInput>({
    resolver: zodResolver(setPasswordSchema),
    defaultValues: { token: "", password: "", confirmPassword: "" },
    mode: "onTouched",
  });
  const password = useWatch({ control, name: "password" }) ?? "";

  useEffect(() => {
    if (token) {
      setValue("token", token);
      // Keep the token out of the address bar, history and anything the page links to.
      window.history.replaceState(null, "", window.location.pathname);
    }
    return () => {
      linkToken = undefined;
    };
  }, [token, setValue]);

  const onSubmit = handleSubmit(async (values) => {
    const result = await liveSetPassword(values.token.trim(), values.password, purpose);
    if (!result.ok) {
      if (result.fields?.password) setError("password", { message: result.fields.password });
      if (result.code === "INVALID_TOKEN" || result.fields?.token) {
        setError("token", { message: result.fields?.token ?? result.message });
        setTokenRejected(true);
      } else {
        toast.error(result.message);
      }
      return;
    }
    if (result.user) {
      setLiveUser(result.user);
      toast.success(`Password set. Welcome, ${result.user.name}.`);
      router.push(getNavigationConfig(result.user.portal).defaultHref);
    } else {
      toast.success("Password set. Sign in with your new password.");
      router.push("/login");
    }
  });

  return (
    <AuthCard>
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-xl bg-navy">
          <KeyRoundIcon className="size-5 text-green-lime" aria-hidden />
        </div>
        <h1 className="text-2xl font-bold text-navy">{reset ? "Set a new password" : "Set your password"}</h1>
        <p className="mt-2 text-sm text-slate-500">
          {fromLink
            ? "Choose a password for your BCMS account."
            : sentTo
              ? `If an account exists for ${sentTo}, an email is on its way. Open its link, or enter its code here.`
              : reset
                ? "Enter the code from your reset email, then choose a password."
                : "Enter the code your administrator gave you, then choose a password."}
        </p>
      </div>
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        {!fromLink ? (
          <TextField control={control} name="token" label={reset ? "Code from your email" : "Activation code"} autoComplete="off" maxLength={2048} className="font-mono" />
        ) : null}
        <div className="space-y-3">
          <PasswordField control={control} name="password" label="New Password" autoComplete="new-password" />
          <PasswordStrength password={password} />
        </div>
        <PasswordField control={control} name="confirmPassword" label="Confirm Password" autoComplete="new-password" />
        <Button type="submit" className="h-auto w-full py-3 shadow-md shadow-navy/10" disabled={formState.isSubmitting}>
          {formState.isSubmitting ? <Loader2Icon className="size-4 animate-spin" aria-label="Please wait" /> : "Set Password"}
        </Button>
      </form>
      <p className="mt-6 text-center text-xs">
        <Link href="/login" className="font-bold text-slate-400 hover:text-navy">
          Back to login
        </Link>
      </p>
    </AuthCard>
  );
}
