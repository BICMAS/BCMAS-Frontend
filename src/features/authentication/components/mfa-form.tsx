"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeftIcon, Loader2Icon, ShieldHalfIcon } from "lucide-react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getNavigationConfig } from "@/config/navigation";
import { AuthCard } from "@/features/authentication/components/auth-card";
import { OtpInputs } from "@/features/authentication/components/otp-inputs";
import {
  mfaSchema,
  type MfaInput,
} from "@/features/authentication/schemas/auth-schemas";
import {
  mockResendMfaCode,
  mockVerifyMfa,
} from "@/features/authentication/services/mock-auth";
import { liveAuthEnabled, liveResendMfa, liveVerifyBackupCode, liveVerifyMfa } from "@/features/authentication/services/live-auth";
import { safeNextPath } from "@/lib/bcms-api/public-paths";
import { hardNavigate } from "@/lib/hard-navigate";
import { useSessionStore } from "@/stores/session-store";

export function MfaForm() {
  const router = useRouter();
  const [resending, setResending] = useState(false);
  const live = liveAuthEnabled();
  const setLiveUser = useSessionStore((s) => s.setLiveUser);
  // Live: one of the person's backup codes instead of the emailed code.
  const [usingBackup, setUsingBackup] = useState(false);
  const [backupCode, setBackupCode] = useState("");
  const [backupError, setBackupError] = useState<string | null>(null);
  const [verifyingBackup, setVerifyingBackup] = useState(false);

  const form = useForm<MfaInput>({
    resolver: zodResolver(mfaSchema),
    defaultValues: { code: "" },
  });

  const { control, handleSubmit, formState, setError } = form;
  const submitting = formState.isSubmitting;

  const onSubmit = handleSubmit(async (values) => {
    if (live) {
      const result = await liveVerifyMfa(values.code);
      if (result.ok) {
        setLiveUser(result.user);
        const next = safeNextPath(new URLSearchParams(window.location.search).get("next"));
        return hardNavigate(next ?? getNavigationConfig(result.user.portal).defaultHref);
      }
      toast.error(result.message);
      if (result.code === "MFA_EXPIRED") router.push("/login");
      else setError("code", { message: result.message });
      return;
    }
    const result = await mockVerifyMfa(values.code);
    if (result.status === "error") {
      toast.error(result.message);
      setError("code", { message: result.message });
      return;
    }
    toast.success(result.message ?? "Verified");
    router.push(result.redirectTo);
  });

  const onBackupSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const typed = backupCode.replace(/[\s-]/g, "");
    if (!/^[A-Za-z0-9]{12}$/.test(typed)) {
      setBackupError("A backup code is 12 letters and numbers, like ABCD-EFGH-JKLM.");
      return;
    }
    setVerifyingBackup(true);
    try {
      const result = await liveVerifyBackupCode(backupCode);
      if (result.ok) {
        setLiveUser(result.user);
        const next = safeNextPath(new URLSearchParams(window.location.search).get("next"));
        return hardNavigate(next ?? getNavigationConfig(result.user.portal).defaultHref);
      }
      toast.error(result.message);
      if (result.code === "MFA_EXPIRED") router.push("/login");
      else setBackupError(result.message);
    } finally {
      setVerifyingBackup(false);
    }
  };

  const onResend = async () => {
    setResending(true);
    try {
      if (live) {
        const result = await liveResendMfa();
        if (result.ok) toast.success("Code resent");
        else toast.error(result.message);
        return;
      }
      const result = await mockResendMfaCode();
      toast.success(result.message ?? "Code resent");
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthCard
      footer={
        <Link
          href="/login"
          className="inline-flex items-center justify-center gap-2 text-xs font-bold text-slate-400 hover:text-navy"
        >
          <ArrowLeftIcon className="size-3" aria-hidden />
          Back to login
        </Link>
      }
    >
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full border border-blue-100 bg-blue-50 text-navy">
          <ShieldHalfIcon className="size-7" aria-hidden />
        </div>
        <h2 className="text-2xl font-bold text-navy">
          Two-factor authentication
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-500">
          {usingBackup
            ? "Enter one of the backup codes you saved when you set them up."
            : live
              ? "Enter the 6-digit code we sent you to secure your sign-in."
              : "Enter the 6-digit code from your authenticator app to secure your sign-in."}
        </p>
        {live ? null : <p className="mt-2 text-[11px] text-slate-400">Demo code: 123456</p>}
      </div>

      {usingBackup ? (
        <form onSubmit={onBackupSubmit} className="space-y-6" noValidate>
          <label className="block space-y-2 text-xs font-bold text-navy" htmlFor="mfa-backup-code">
            Backup code
            <Input
              id="mfa-backup-code"
              className="font-mono uppercase tracking-widest"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="XXXX-XXXX-XXXX"
              maxLength={20}
              value={backupCode}
              disabled={verifyingBackup}
              aria-invalid={Boolean(backupError)}
              onChange={(e) => {
                setBackupCode(e.target.value);
                setBackupError(null);
              }}
            />
          </label>
          {backupError ? <p className="text-center text-xs font-medium text-error-soft-foreground">{backupError}</p> : null}
          <p className="text-center text-[11px] text-slate-400">Each backup code works once.</p>
          <div className="space-y-4">
            <Button type="submit" className="h-auto w-full py-3 shadow-md shadow-navy/10" disabled={verifyingBackup}>
              {verifyingBackup ? (
                <>
                  <Loader2Icon className="size-4 animate-spin" />
                  Verifying…
                </>
              ) : (
                "Verify & Continue"
              )}
            </Button>
            <div className="text-center">
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 text-xs font-bold text-slate-400 hover:text-navy"
                onClick={() => {
                  setUsingBackup(false);
                  setBackupError(null);
                }}
              >
                Use the emailed code instead
              </Button>
            </div>
          </div>
        </form>
      ) : (
      <form onSubmit={onSubmit} className="space-y-8" noValidate>
        <Controller
          control={control}
          name="code"
          render={({ field, fieldState }) => (
            <div className="space-y-2">
              <OtpInputs
                value={field.value}
                onChange={field.onChange}
                disabled={submitting}
                error={fieldState.invalid}
              />
              {fieldState.error?.message ? (
                <p className="text-center text-xs font-medium text-error-soft-foreground">
                  {fieldState.error.message}
                </p>
              ) : null}
            </div>
          )}
        />

        <div className="space-y-4">
          <Button
            type="submit"
            className="h-auto w-full py-3 shadow-md shadow-navy/10"
            disabled={submitting}
          >
            {submitting ? (
              <>
                <Loader2Icon className="size-4 animate-spin" />
                Verifying…
              </>
            ) : (
              "Verify & Continue"
            )}
          </Button>

          <div className="flex flex-col gap-3 text-center">
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-xs font-bold text-green-deep"
              disabled={resending || submitting}
              onClick={onResend}
            >
              {resending ? "Sending…" : "Resend code"}
            </Button>
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-xs font-bold text-slate-400 hover:text-navy"
              onClick={() => {
                if (live) {
                  setUsingBackup(true);
                  return;
                }
                toast.message("Use a backup recovery code", {
                  description: "Backup codes will be available when MFA is connected to a real provider.",
                });
              }}
            >
              Use a backup recovery code
            </Button>
          </div>
        </div>
      </form>
      )}
    </AuthCard>
  );
}
