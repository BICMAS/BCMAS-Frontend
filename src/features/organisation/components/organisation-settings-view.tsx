"use client";

import Link from "next/link";
import { CameraIcon, CopyIcon, HeadsetIcon, ImageIcon, LinkIcon, Trash2Icon, UnlinkIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";

import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { setupMethodFor } from "@/features/accounts/services/accounts";
import { createSupportTicket, platformRevision, subscribePlatform, tenantForOrganisation, type TenantRecord, type TicketPriority } from "@/features/platform/services/mock-platform";
import { cn } from "@/lib/utils";
import { useSessionStore } from "@/stores/session-store";
import type { MockUser } from "@/types/user";

import {
  billingCycle,
  getOrganisationSettings,
  orgSettingsRevision,
  PLAN_LIMITS,
  PROFILE_VERIFICATION,
  readLogo,
  saveOrganisationSettings,
  SettingsError,
  SKILL_ADDITION,
  subscribeOrgSettings,
  type OrganisationSettings,
  type ProfileVerificationFlow,
  type SettingsInput,
  type SkillAdditionFlow,
} from "../services/org-settings";

const selectClass =
  "h-11 w-full rounded-lg border border-border-slate bg-slate-50 px-4 text-sm font-bold text-navy outline-none focus-visible:ring-2 focus-visible:ring-navy";
const NUMBER = new Intl.NumberFormat("en-GB");
const SAVED_AT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

type Errors = Partial<Record<keyof SettingsInput, string>>;

function inputOf(settings: OrganisationSettings): SettingsInput {
  const { legalName, adminEmail, logo, primaryColor, accentColor, profileVerification, skillAddition } = settings;
  return { legalName, adminEmail, logo, primaryColor, accentColor, profileVerification, skillAddition };
}

export function OrganisationSettingsView() {
  const revision = useSyncExternalStore(subscribeOrgSettings, orgSettingsRevision, () => -1);
  useSyncExternalStore(subscribePlatform, platformRevision, () => -1);
  const user = useSessionStore((s) => s.user);
  if (revision === -1) return null;
  if (user.portal !== "organisation_admin") {
    return <p className="text-sm text-slate-500">Organisation Settings are available to the HR Admin.</p>;
  }
  const saved = getOrganisationSettings(user.organisationId);
  // A new key after each save starts the form from what was saved.
  return <SettingsForm key={`${user.organisationId}-${saved.updatedAt ?? "default"}`} actor={user} saved={saved} />;
}

function SettingsForm({ actor, saved }: { actor: MockUser; saved: OrganisationSettings }) {
  const [form, setForm] = useState<SettingsInput>(() => inputOf(saved));
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [flows, setFlows] = useState(false);
  const [contact, setContact] = useState<string | null>(null);
  const tenant = tenantForOrganisation(actor.organisationId);
  const dirty = JSON.stringify(form) !== JSON.stringify(inputOf(saved));

  const set = <K extends keyof SettingsInput>(key: K, value: SettingsInput[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: undefined }));
  };

  async function save() {
    setBusy(true);
    try {
      await saveOrganisationSettings(actor, form);
      toast.success("Organisation settings saved");
    } catch (error) {
      if (error instanceof SettingsError) setErrors(error.fields);
      toast.error(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Organisation Settings"
        description={`Manage your tenant profile, branding, and billing preferences for ${saved.legalName}.`}
        breadcrumbs={
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem>System Settings</BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Organisation Profile</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        }
        actions={
          <>
            {dirty ? (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => (setForm(inputOf(saved)), setErrors({}))}>
                Discard changes
              </Button>
            ) : saved.updatedAt ? (
              <span className="text-xs text-slate-400">
                Saved {SAVED_AT.format(new Date(saved.updatedAt))} by {saved.updatedBy}
              </span>
            ) : null}
            <Button type="button" disabled={!dirty || busy} onClick={() => void save()}>
              {busy ? "Saving…" : "Save Global Settings"}
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
        <div className="space-y-8 lg:col-span-2">
          <Section title="Organisation Profile">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <Field label="Legal Entity Name" htmlFor="org-legal-name" error={errors.legalName}>
                <Input id="org-legal-name" value={form.legalName} maxLength={200} onChange={(e) => set("legalName", e.target.value)} aria-invalid={Boolean(errors.legalName)} />
              </Field>
              <Field label="Tenant ID" htmlFor="org-tenant-id" hint={tenant ? undefined : "This workspace has no platform tenant record."}>
                <div className="flex items-center gap-2">
                  <Input id="org-tenant-id" value={tenant?.externalId ?? actor.organisationId} readOnly className="flex-1 bg-slate-100 font-mono text-slate-500" />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Copy tenant ID"
                    onClick={() =>
                      void navigator.clipboard
                        ?.writeText(tenant?.externalId ?? actor.organisationId)
                        .then(() => toast.success("Tenant ID copied"), () => toast.error("Copy failed"))
                    }
                  >
                    <CopyIcon />
                  </Button>
                </div>
              </Field>
              <Field label="Admin Contact Email" htmlFor="org-admin-email" error={errors.adminEmail} className="md:col-span-2">
                <Input id="org-admin-email" type="email" value={form.adminEmail} onChange={(e) => set("adminEmail", e.target.value)} aria-invalid={Boolean(errors.adminEmail)} />
              </Field>
            </div>
          </Section>

          <Section title="Organisation Branding">
            <div className="flex flex-col gap-10 md:flex-row">
              <LogoPicker logo={form.logo} error={errors.logo} onChange={(logo) => set("logo", logo)} />
              <div className="flex-1 space-y-4">
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Primary Brand Identity</p>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <ColourField id="org-primary" label="Primary Color" value={form.primaryColor} error={errors.primaryColor} onChange={(v) => set("primaryColor", v)} />
                  <ColourField id="org-accent" label="Accent Color" value={form.accentColor} error={errors.accentColor} onChange={(v) => set("accentColor", v)} />
                </div>
              </div>
            </div>
          </Section>

          <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
            <Section title="Approval Workflows" footer={<FooterButton onClick={() => setFlows(true)}>Configure Flows</FooterButton>}>
              <div className="space-y-4">
                <FlowRow label="Profile Verification" value={PROFILE_VERIFICATION[form.profileVerification].label} strong />
                <FlowRow label="New Skill Addition" value={SKILL_ADDITION[form.skillAddition].label} strong={form.skillAddition !== "auto_approve"} />
              </div>
            </Section>
            <Section
              title="Integrations"
              footer={
                <Link href="/settings/users" className={cn(buttonVariants({ variant: "outline" }), footerClass)}>
                  Manage Directory
                </Link>
              }
            >
              <div className="space-y-4">
                <Integration name="Microsoft Entra" connected={setupMethodFor(actor.organisationId) === "sso"} />
                <Integration name="Workday HCM" connected={false} />
              </div>
            </Section>
          </div>
        </div>

        <div className="space-y-6">
          {tenant ? <Subscription tenant={tenant} onBilling={() => setContact("Billing enquiry")} /> : null}
          <div className="relative overflow-hidden rounded-2xl bg-navy p-6 text-white shadow-xl shadow-navy/20">
            <HeadsetIcon className="absolute -right-4 -bottom-4 size-20 text-white/10" aria-hidden />
            <h4 className="mb-3 text-xs font-bold uppercase tracking-widest opacity-60">Enterprise Support</h4>
            <p className="mb-6 text-[11px] leading-relaxed opacity-80">Your dedicated account manager is available for custom configuration support.</p>
            <button
              type="button"
              disabled={!tenant}
              onClick={() => setContact("")}
              className="w-full rounded-lg bg-white/10 py-2 text-[10px] font-bold uppercase tracking-widest transition-all hover:bg-white/20 disabled:opacity-50"
            >
              Contact BICMAS Success
            </button>
          </div>
        </div>
      </div>

      {flows ? (
        <FlowsDialog
          profileVerification={form.profileVerification}
          skillAddition={form.skillAddition}
          onClose={() => setFlows(false)}
          onApply={(profileVerification, skillAddition) => {
            set("profileVerification", profileVerification);
            set("skillAddition", skillAddition);
            setFlows(false);
          }}
        />
      ) : null}
      {contact !== null && tenant ? <ContactDialog tenant={tenant} actor={actor} topic={contact} onClose={() => setContact(null)} /> : null}
    </div>
  );
}

/* ── pieces ────────────────────────────────────────────────────────────── */

const footerClass = "h-auto w-full py-2 text-[10px] font-bold uppercase tracking-widest";

function Section({ title, children, footer }: { title: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <section className="flex flex-col overflow-hidden rounded-2xl border border-border-slate bg-white shadow-sm">
      <div className="border-b border-border-slate bg-slate-50/50 px-8 py-5">
        <h3 className="text-sm font-bold uppercase tracking-wider text-navy">{title}</h3>
      </div>
      <div className="flex flex-1 flex-col p-8">
        <div className="flex-1">{children}</div>
        {footer ? <div className="mt-auto pt-6">{footer}</div> : null}
      </div>
    </section>
  );
}

function FooterButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" className={footerClass} onClick={onClick}>
      {children}
    </Button>
  );
}

function FlowRow({ label, value, strong }: { label: string; value: string; strong: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-xs font-medium text-slate-600">{label}</span>
      <Badge variant={strong ? "default" : "secondary"} className="text-[9px] uppercase">
        {value}
      </Badge>
    </div>
  );
}

function Integration({ name, connected }: { name: string; connected: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div className={cn("flex size-8 items-center justify-center rounded-lg", connected ? "bg-blue-50 text-blue-600" : "bg-slate-50 text-slate-400")}>
        {connected ? <LinkIcon className="size-4" /> : <UnlinkIcon className="size-4" />}
      </div>
      <div className="flex-1">
        <p className="text-xs font-bold text-navy">{name}</p>
        <p className={cn("text-[9px] font-bold uppercase", connected ? "text-green-deep" : "text-slate-400")}>{connected ? "Connected" : "Not Configured"}</p>
      </div>
    </div>
  );
}

function LogoPicker({ logo, error, onChange }: { logo: string | null; error?: string; onChange: (logo: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <div className="w-48 shrink-0">
      <p className="mb-4 text-[10px] font-bold uppercase tracking-widest text-slate-400">Organisation Logo</p>
      <div className="relative w-32">
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="flex size-32 items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-border-slate bg-slate-100 text-slate-400 transition-all hover:border-green-lime hover:bg-green-lime/5"
          aria-label={logo ? "Change logo" : "Upload logo"}
        >
          {/* A data URL, so next/image adds nothing. An SVG in <img> cannot run scripts. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {logo ? <img src={logo} alt="Organisation logo" className="size-full object-contain p-3" /> : <ImageIcon className="size-7" />}
        </button>
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="absolute -right-2 -bottom-2 flex size-8 items-center justify-center rounded-full border-2 border-white bg-navy text-white shadow-lg"
          aria-label="Choose logo file"
        >
          <CameraIcon className="size-3" />
        </button>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/png,image/svg+xml"
        className="sr-only"
        data-testid="logo-input"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          try {
            onChange(await readLogo(file));
            setProblem(null);
          } catch (err) {
            setProblem(err instanceof Error ? err.message : "That file could not be used.");
          }
        }}
      />
      {problem || error ? (
        <p className="mt-4 text-xs font-medium text-error-soft-foreground">{problem ?? error}</p>
      ) : (
        <p className="mt-4 text-[9px] leading-relaxed text-slate-400">PNG or SVG, up to 512 KB. Recommended: 512x512px with transparent background.</p>
      )}
      {logo ? (
        <button type="button" onClick={() => onChange(null)} className="mt-2 flex items-center gap-1 text-[10px] font-bold text-slate-500 hover:text-navy">
          <Trash2Icon className="size-3" /> Remove logo
        </button>
      ) : null}
    </div>
  );
}

function ColourField({ id, label, value, error, onChange }: { id: string; label: string; value: string; error?: string; onChange: (value: string) => void }) {
  const valid = /^#[0-9A-Fa-f]{6}$/.test(value);
  return (
    <div>
      <div className="flex items-center gap-4 rounded-xl border border-border-slate bg-slate-50 p-4">
        <label className="relative size-10 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-white shadow-sm" style={{ backgroundColor: valid ? value : "#ffffff" }}>
          <span className="sr-only">Pick {label.toLowerCase()}</span>
          <input type="color" value={valid ? value.toLowerCase() : "#000000"} onChange={(e) => onChange(e.target.value.toUpperCase())} className="absolute inset-0 cursor-pointer opacity-0" />
        </label>
        <div className="min-w-0 flex-1">
          <label htmlFor={id} className="text-[10px] font-bold uppercase text-slate-400">
            {label}
          </label>
          <input
            id={id}
            value={value}
            maxLength={7}
            onChange={(e) => onChange(e.target.value.trim())}
            aria-invalid={Boolean(error)}
            className="block w-full bg-transparent font-mono text-xs font-bold text-navy outline-none"
          />
        </div>
      </div>
      {error ? <p className="mt-2 text-xs font-medium text-error-soft-foreground">{error}</p> : null}
    </div>
  );
}

function Subscription({ tenant, onBilling }: { tenant: TenantRecord; onBilling: () => void }) {
  const limits = PLAN_LIMITS[tenant.plan];
  const cycle = billingCycle(tenant.renewal);
  return (
    <>
      <section className="overflow-hidden rounded-2xl border border-border-slate bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-border-slate bg-slate-50/50 px-6 py-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-navy">Subscription</h3>
          <Badge variant={tenant.status === "Active" ? "success" : tenant.status === "Suspended" ? "error" : "warning"} className="text-[9px] uppercase">
            {tenant.status}
          </Badge>
        </div>
        <div className="p-6">
          <div className="mb-6">
            <h4 className="text-sm font-bold text-navy">BCMS {tenant.plan}</h4>
            {limits ? <p className="mt-1 text-xs text-slate-400">{limits.summary}</p> : null}
          </div>
          <dl className="space-y-4 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500">Billing Cycle:</dt>
              <dd className="font-bold text-navy">{cycle}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">{cycle === "Trial" ? "Trial ends:" : "Next Invoice:"}</dt>
              <dd className="font-bold text-navy">{cycle === "Monthly" ? "Monthly" : tenant.renewal.replace(/^Trial ends\s*/i, "")}</dd>
            </div>
          </dl>
          <div className="mt-4 border-t border-slate-100 pt-4">
            <Button type="button" variant="outline" className={cn(footerClass, "py-2.5")} onClick={onBilling}>
              Manage Billing
            </Button>
          </div>
        </div>
      </section>
      <div className="rounded-2xl border border-border-slate bg-white p-6 shadow-sm">
        <h4 className="mb-6 text-xs font-bold uppercase tracking-wider text-navy">Resource Utilisation</h4>
        <div className="space-y-6">
          <Usage label="User Slots" used={tenant.users} limit={limits?.users} format={(n) => NUMBER.format(n)} tone="bg-green-deep" />
          <Usage label="Storage Used" used={tenant.storageGb} limit={limits?.storageGb} format={(n) => `${n} GB`} tone="bg-navy" />
        </div>
      </div>
    </>
  );
}

function Usage({ label, used, limit, format, tone }: { label: string; used: number; limit?: number; format: (n: number) => string; tone: string }) {
  const percent = limit ? Math.min(100, (used / limit) * 100) : null;
  return (
    <div>
      <div className="mb-2 flex justify-between text-[10px] font-bold">
        <span className="uppercase text-slate-400">{label}</span>
        <span className="text-navy">
          {format(used)}
          {limit ? ` / ${format(limit)}` : ""}
        </span>
      </div>
      {percent !== null ? (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} aria-valuemin={0} aria-valuemax={100}>
          <div className={cn("h-full", percent >= 90 ? "bg-error-soft-foreground" : tone)} style={{ width: `${percent}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function FlowsDialog({
  profileVerification,
  skillAddition,
  onApply,
  onClose,
}: {
  profileVerification: ProfileVerificationFlow;
  skillAddition: SkillAdditionFlow;
  onApply: (profileVerification: ProfileVerificationFlow, skillAddition: SkillAdditionFlow) => void;
  onClose: () => void;
}) {
  const [verification, setVerification] = useState(profileVerification);
  const [addition, setAddition] = useState(skillAddition);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Approval workflows</DialogTitle>
          <DialogDescription>Choose who approves changes. Save Global Settings to apply them.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Profile Verification" htmlFor="flow-verification" hint={PROFILE_VERIFICATION[verification].hint}>
            <select id="flow-verification" className={selectClass} value={verification} onChange={(e) => setVerification(e.target.value as ProfileVerificationFlow)}>
              {Object.entries(PROFILE_VERIFICATION).map(([value, { label }]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="New Skill Addition" htmlFor="flow-skill" hint={SKILL_ADDITION[addition].hint}>
            <select id="flow-skill" className={selectClass} value={addition} onChange={(e) => setAddition(e.target.value as SkillAdditionFlow)}>
              {Object.entries(SKILL_ADDITION).map(([value, { label }]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={() => onApply(verification, addition)}>
            Apply
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ContactDialog({ tenant, actor, topic, onClose }: { tenant: TenantRecord; actor: MockUser; topic: string; onClose: () => void }) {
  const [category, setCategory] = useState(topic);
  const [priority, setPriority] = useState<TicketPriority>("Medium");
  const [busy, setBusy] = useState(false);
  const valid = category.trim().length >= 5;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Contact BICMAS Success</DialogTitle>
          <DialogDescription>Your account manager sees this request on the BICMAS platform and replies by email.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!valid) return;
            setBusy(true);
            const ticket = await createSupportTicket({ tenantId: tenant.id, category, priority, actorName: actor.name });
            setBusy(false);
            if (!ticket) {
              toast.error("BICMAS could not log this request. Try again.");
              return;
            }
            toast.success(`Request ${ticket.id} sent to BICMAS`);
            onClose();
          }}
        >
          <Field label="What do you need help with?" htmlFor="contact-topic" hint="At least 5 characters.">
            <Textarea id="contact-topic" value={category} maxLength={300} onChange={(e) => setCategory(e.target.value)} rows={4} />
          </Field>
          <Field label="Priority" htmlFor="contact-priority">
            <select id="contact-priority" className={selectClass} value={priority} onChange={(e) => setPriority(e.target.value as TicketPriority)}>
              {(["Low", "Medium", "High"] as const).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </Field>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {busy ? "Sending…" : "Send request"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
