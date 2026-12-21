"use client";

import { CopyIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { FormDialog } from "@/components/bcms/dialogs";
import { BcmsProblem } from "@/components/bcms/parts";
import { Field } from "@/components/shared/field";
import { LoadingSkeleton } from "@/components/shared/loading-skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { bcmsSend } from "@/lib/bcms-client";
import { useBcms } from "@/lib/bcms-client/hooks";

import {
  changesOf,
  fieldsOf,
  LIVE_ADDITION,
  LIVE_VERIFICATION,
  logoProblem,
  valuesOf,
  type BcmsOrgSettings,
  type BcmsSso,
} from "../services/live-org-settings";
import { OrganisationSettingsScreen, type SettingsErrors, type SettingsValues } from "./organisation-settings-view";

type Settings = { settings: BcmsOrgSettings };
type Sso = { settings: BcmsSso };

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That file could not be read."));
    reader.readAsDataURL(file);
  });
}

/** The organisation's profile, branding, approval rules and sign-in, from BCMS. */
export function LiveOrganisationSettings() {
  const settings = useBcms<Settings>("/org/settings");
  const sso = useBcms<Sso>("/org/sso");
  // A new screen after each save starts the form from what BCMS saved.
  const [version, setVersion] = useState(0);
  const [signIn, setSignIn] = useState(false);
  // The logo chosen and not yet saved, with the preview the form shows for it.
  const chosen = useRef<{ preview: string; file: File } | null>(null);

  if (!settings.data) {
    return (
      <div>
        <PageHeader title="Organisation Settings" />
        {settings.error ? <BcmsProblem error={settings.error} onRetry={settings.reload} /> : <LoadingSkeleton variant="table" rows={6} />}
      </div>
    );
  }
  const current = settings.data.settings;

  async function save(form: SettingsValues): Promise<SettingsErrors | null> {
    const saved = valuesOf(current);
    let latest = current;
    if (form.logo !== saved.logo) {
      const file = chosen.current?.preview === form.logo ? chosen.current.file : null;
      const body = new FormData();
      if (file) body.append("file", file);
      const reply = form.logo === null ? await bcmsSend<Settings>("DELETE", "/org/settings/logo") : file ? await bcmsSend<Settings>("PUT", "/org/settings/logo", body) : null;
      if (reply && !reply.ok) {
        toast.error(reply.message);
        return { logo: reply.message };
      }
      if (reply) latest = reply.data.settings;
    }
    const changes = changesOf(saved, form);
    if (Object.keys(changes).length) {
      const reply = await bcmsSend<Settings>("PUT", "/org/settings", changes);
      if (!reply.ok) {
        // The logo may already be saved: keep it, and the rest of the form as it is.
        if (latest !== current) settings.setData({ settings: latest });
        toast.error(reply.message);
        return fieldsOf(reply.fields);
      }
      latest = reply.data.settings;
    }
    chosen.current = null;
    settings.setData({ settings: latest });
    setVersion((v) => v + 1);
    toast.success("Organisation settings saved");
    return null;
  }

  return (
    <>
      <OrganisationSettingsScreen
        key={version}
        saved={valuesOf(current)}
        tenantId={current.reference ?? current.slug ?? ""}
        tenantIdHint={current.slug ? `Sign-in address: ${current.slug}` : undefined}
        verificationFlows={LIVE_VERIFICATION}
        additionFlows={LIVE_ADDITION}
        logo={{
          accept: "image/png,image/jpeg,image/svg+xml,image/webp",
          hint: "PNG, JPEG, SVG or WebP, up to 2 MB. Recommended: 512x512px with transparent background.",
          read: async (file) => {
            const problem = logoProblem(file);
            if (problem) throw new Error(problem);
            const preview = await readAsDataUrl(file);
            chosen.current = { preview, file };
            return preview;
          },
        }}
        microsoftConnected={Boolean(sso.data?.settings.microsoft.enabled && sso.data.settings.microsoft.tenantId)}
        onConfigureSignIn={sso.data ? () => setSignIn(true) : undefined}
        onSave={save}
      />
      {signIn && sso.data ? (
        <SignInDialog
          sso={sso.data.settings}
          onClose={() => setSignIn(false)}
          onSaved={(next) => {
            sso.setData({ settings: next });
            setSignIn(false);
          }}
        />
      ) : null}
    </>
  );
}

/** Microsoft sign-in and the sign-in code (`PUT /org/sso`). */
function SignInDialog({ sso, onClose, onSaved }: { sso: BcmsSso; onClose: () => void; onSaved: (sso: BcmsSso) => void }) {
  const [enabled, setEnabled] = useState(sso.microsoft.enabled);
  const [tenantId, setTenantId] = useState(sso.microsoft.tenantId ?? "");
  const [mfaRequired, setMfaRequired] = useState(sso.mfaRequired);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (enabled && !tenantId.trim()) {
      setProblem("Enter your Microsoft tenant ID to turn on Microsoft sign-in.");
      return;
    }
    setBusy(true);
    const reply = await bcmsSend<Sso>("PUT", "/org/sso", { microsoft: { enabled, tenantId: tenantId.trim() || null }, mfaRequired });
    setBusy(false);
    if (!reply.ok) {
      setProblem(reply.fields["microsoft.tenantId"] ?? (reply.code === "TENANT_ID_REQUIRED" ? reply.message : null));
      toast.error(reply.message);
      return;
    }
    toast.success("Sign-in settings saved");
    onSaved(reply.data.settings);
  }

  return (
    <FormDialog title="Sign-in settings" description="How people in your organisation sign in to BCMS." submitLabel="Save" busy={busy} onClose={onClose} onSubmit={() => void submit()}>
      <label className="flex items-center justify-between gap-4 text-sm font-medium text-navy">
        Allow sign-in with Microsoft
        <Switch checked={enabled} aria-label="Allow sign-in with Microsoft" onCheckedChange={(next) => (setEnabled(next), setProblem(null))} />
      </label>
      {sso.microsoft.available ? null : (
        <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
          Microsoft sign-in is not set up on the BCMS server yet. People can only use it once BICMAS has added the Microsoft app details.
        </p>
      )}
      <Field label="Microsoft tenant ID" htmlFor="sso-tenant" hint="The Directory (tenant) ID from Microsoft Entra ID." error={problem ?? undefined}>
        <Input
          id="sso-tenant"
          value={tenantId}
          placeholder="72f988bf-86f1-41af-91ab-2d7cd011db47"
          className="font-mono"
          aria-invalid={Boolean(problem)}
          onChange={(e) => (setTenantId(e.target.value), setProblem(null))}
        />
      </Field>
      {sso.microsoft.redirectUri ? (
        <Field label="Redirect URI" htmlFor="sso-redirect" hint="BCMS's address for Microsoft sign-in, if your IT team asks for it.">
          <div className="flex items-center gap-2">
            <Input id="sso-redirect" value={sso.microsoft.redirectUri} readOnly className="flex-1 bg-slate-100 font-mono text-slate-500" />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Copy redirect URI"
              onClick={() => void navigator.clipboard?.writeText(sso.microsoft.redirectUri ?? "").then(() => toast.success("Redirect URI copied"), () => toast.error("Copy failed"))}
            >
              <CopyIcon />
            </Button>
          </div>
        </Field>
      ) : null}
      <label className="flex items-center justify-between gap-4 text-sm font-medium text-navy">
        <span>
          Require a sign-in code
          <span className="block text-xs font-normal text-slate-500">People signing in with a password also enter a one-time code.</span>
        </span>
        <Switch checked={mfaRequired} aria-label="Require a sign-in code" onCheckedChange={setMfaRequired} />
      </label>
    </FormDialog>
  );
}
