"use client";

import { CopyIcon, DownloadIcon, KeyRoundIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { day, Loaded, Panel } from "@/components/bcms/parts";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcms, useBcmsAction } from "@/lib/bcms-client/hooks";

/** How many of the person's backup codes are left (`GET /auth/mfa/backup-codes`). */
export type BackupCodeStatus = { total: number; remaining: number; createdAt: string | null };

/**
 * Security Settings from BCMS: the person's backup codes. A backup code works once, in place of the
 * emailed sign-in code. Making new codes needs the password and replaces the old ones; BCMS shows
 * the new codes only this once.
 */
export function LiveSecuritySettings() {
  const status = useBcms<BackupCodeStatus>("/auth/mfa/backup-codes");
  const { busy, run } = useBcmsAction();
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (!password) return;
    const reply = await run(() => bcmsSend<{ codes: string[]; createdAt: string }>("POST", "/auth/mfa/backup-codes", { password }), "New backup codes made");
    setPassword("");
    if (reply.ok) {
      setCodes(reply.data.codes);
      status.setData({ total: reply.data.codes.length, remaining: reply.data.codes.length, createdAt: reply.data.createdAt });
    }
  }

  const text = codes ? `BCMS backup codes. Each works once.\n\n${codes.join("\n")}\n` : "";

  return (
    <div className="space-y-6">
      <PageHeader title="Security Settings" description="Keep a way into your account if you can't get the emailed sign-in code." />
      <Panel
        title="Backup codes"
        description="When your organisation asks for a sign-in code, you can use a backup code instead. Each code works once. Keep them somewhere safe, away from your password."
      >
        <Loaded resource={status}>
          {(s) => (
            <div className="space-y-5">
              <p className="text-sm text-navy" aria-label="Backup code status">
                {s.total
                  ? `${s.remaining} of ${s.total} codes left${s.createdAt ? `, made ${day(s.createdAt)}` : ""}.`
                  : "You have no backup codes yet."}
                {s.total && s.remaining <= 2 ? " Make new ones soon." : ""}
              </p>

              {codes ? (
                <div className="space-y-3 rounded-xl border border-warning/40 bg-warning-soft p-4">
                  <p className="text-sm font-bold text-warning-soft-foreground">Save these codes now. They won&apos;t be shown again.</p>
                  <ol className="grid grid-cols-2 gap-2 font-mono text-sm text-navy sm:grid-cols-5" aria-label="Your new backup codes">
                    {codes.map((code) => (
                      <li key={code}>{code}</li>
                    ))}
                  </ol>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void navigator.clipboard?.writeText(text).then(() => toast.success("Codes copied"), () => toast.error("Copy failed"))}
                    >
                      <CopyIcon aria-hidden />
                      Copy
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
                        const link = document.createElement("a");
                        link.href = url;
                        link.download = "bcms-backup-codes.txt";
                        link.click();
                        URL.revokeObjectURL(url);
                      }}
                    >
                      <DownloadIcon aria-hidden />
                      Download
                    </Button>
                    <Button type="button" size="sm" onClick={() => setCodes(null)}>
                      I&apos;ve saved them
                    </Button>
                  </div>
                </div>
              ) : (
                <form onSubmit={(e) => void create(e)} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="block flex-1 text-xs font-bold text-navy" htmlFor="backup-password">
                    Your password
                    <Input
                      id="backup-password"
                      className="mt-1 font-normal"
                      type="password"
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </label>
                  <Button type="submit" disabled={busy || !password}>
                    <KeyRoundIcon aria-hidden />
                    {busy ? "Making codes…" : s.total ? "Make New Codes" : "Make Backup Codes"}
                  </Button>
                </form>
              )}
              {s.total && !codes ? <p className="text-xs text-slate-500">Making new codes stops the old ones working.</p> : null}
            </div>
          )}
        </Loaded>
      </Panel>
    </div>
  );
}
