"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckIcon, CopyIcon, MailIcon, PencilIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { toast } from "sonner";

import { Field } from "@/components/shared/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useBcmsSubscriptionTiers } from "@/features/platform/components/bcms-subscription-tiers";
import {
  getBcmsOrganisation,
  listBcmsOrganisations,
  organisationPatch,
  resendBcmsAdminInvite,
  setBcmsOrganisationActive,
  updateBcmsOrganisation,
  type EditField,
  type OrganisationEdit,
  type ResendInviteReply,
} from "@/features/platform/services/bcms-organisations";
import {
  ENTITLEMENT_CODE,
  ENTITLEMENT_DESCRIPTION,
  entitlementOptions,
  entitlementsFromCodes,
} from "@/features/platform/services/mock-platform";
import type { BcmsOrganisation, SubscriptionTier } from "@/lib/bcms-api";

type ListState =
  | { state: "loading" }
  | { state: "loaded"; organisations: BcmsOrganisation[] }
  | { state: "failed"; message: string };

const selectClass =
  "h-10 w-full rounded-lg border border-border-slate bg-white px-3 text-sm font-bold text-navy outline-none focus-visible:ring-2 focus-visible:ring-navy";

function statusVariant(status: string | null) {
  const s = (status ?? "").toLowerCase();
  if (s === "active") return "success" as const;
  if (s === "suspended" || s === "disabled") return "error" as const;
  return "info" as const;
}

/** Suspended when BCMS says isActive: false, or its status says so. */
const isSuspended = (org: BcmsOrganisation) => org.isActive === false || org.status?.toLowerCase() === "suspended";

type InviteState = { organisation: BcmsOrganisation; reply: Extract<ResendInviteReply, { ok: true }> };

/** The resent invitation: whether BCMS emailed it, and the link to copy and pass on when email is not arriving. */
function InviteDialog({ invite, onClose }: { invite: InviteState; onClose: () => void }) {
  const { organisation, reply } = invite;
  const [copied, setCopied] = useState(false);
  const who = reply.admin.email ?? reply.admin.name ?? "the admin";

  async function copy() {
    if (!reply.inviteUrl) return;
    try {
      await navigator.clipboard.writeText(reply.inviteUrl);
      setCopied(true);
      toast.success("Invite link copied");
    } catch {
      toast.error("Could not copy. Select the link and copy it yourself.");
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Invitation resent</DialogTitle>
          <DialogDescription>
            {reply.inviteSent
              ? `BCMS emailed a new set-password link to ${who} for ${organisation.name}.`
              : `BCMS could not email ${who}. Copy the link below and send it to them another way.`}{" "}
            Earlier links no longer work.
          </DialogDescription>
        </DialogHeader>
        {reply.inviteUrl ? (
          <div className="space-y-2">
            <label htmlFor="invite-link" className="text-xs font-bold tracking-wide text-slate-500 uppercase">
              Set-password link
            </label>
            <div className="flex gap-2">
              <Input id="invite-link" readOnly value={reply.inviteUrl} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
              <Button type="button" variant="outline" onClick={() => void copy()} aria-label="Copy invite link">
                {copied ? <CheckIcon className="size-4" aria-hidden /> : <CopyIcon className="size-4" aria-hidden />}
                {copied ? "Copied" : "Copy link"}
              </Button>
            </div>
            <p className="text-xs text-slate-500">Anyone with this link can set this admin&apos;s password. Send it only to {who}. It can be used once.</p>
          </div>
        ) : (
          <p className="text-sm text-slate-600">BCMS did not return the link, so it can only arrive by email.</p>
        )}
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Confirms Suspend ({"isActive": false}) or Reactivate ({"isActive": true}). */
function ActiveDialog({ organisation, onClose, onDone }: { organisation: BcmsOrganisation; onClose: () => void; onDone: (o: BcmsOrganisation) => void }) {
  const [pending, setPending] = useState(false);
  const reactivate = isSuspended(organisation);

  async function confirm() {
    setPending(true);
    try {
      const result = await setBcmsOrganisationActive(organisation.id, reactivate);
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(reactivate ? "Organisation reactivated" : "Organisation suspended", { description: organisation.name });
      // A reply without the flag still means it was saved.
      onDone({ ...result.organisation, isActive: reactivate, status: result.organisation.status ?? (reactivate ? "active" : "suspended") });
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{reactivate ? `Reactivate ${organisation.name}?` : `Suspend ${organisation.name}?`}</DialogTitle>
          <DialogDescription>
            {reactivate
              ? "Its people can sign in and use BICMAS again."
              : "Its people can no longer sign in or use BICMAS until it is reactivated. Its data is kept."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" variant={reactivate ? "default" : "destructive"} disabled={pending} onClick={() => void confirm()}>
            {pending ? "Saving…" : reactivate ? "Reactivate" : "Suspend organisation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Feature codes the organisation has that this app does not know: kept as they are when saving. */
const unknownCodes = (org: BcmsOrganisation) => {
  const known = new Set(Object.values(ENTITLEMENT_CODE));
  return org.features.filter((code) => !known.has(code) && entitlementsFromCodes([code]).length === 0);
};

/** Organisations in BCMS, with an editor that saves only the changed fields. Platform Super Admin only (checked by the server). */
export function BcmsOrganisations() {
  const [list, setList] = useState<ListState>({ state: "loading" });
  const [editing, setEditing] = useState<BcmsOrganisation | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  /** Name or address to search for (GET /organisations?search=). */
  const [search, setSearch] = useState("");
  /** The organisation the Suspend / Reactivate confirmation is for. */
  const [toggling, setToggling] = useState<BcmsOrganisation | null>(null);
  /** The organisation whose admin invitation is being resent, then the result to show. */
  const [resending, setResending] = useState<string | null>(null);
  const [invite, setInvite] = useState<InviteState | null>(null);
  const tiers = useBcmsSubscriptionTiers();
  const tierOptions = tiers.tiers.state === "loaded" ? tiers.tiers.tiers : [];

  const show = useCallback((result: Awaited<ReturnType<typeof listBcmsOrganisations>>) => {
    setList(result.ok ? { state: "loaded", organisations: result.organisations } : { state: "failed", message: result.message });
  }, []);

  const reload = useCallback(() => {
    setList({ state: "loading" });
    void listBcmsOrganisations({ search }).then(show);
  }, [show, search]);

  // Loads on open, and again 300 ms after the search stops changing. An older answer never replaces a newer one.
  useEffect(() => {
    let current = true;
    const timer = setTimeout(
      () =>
        void listBcmsOrganisations({ search }).then((result) => {
          if (current) show(result);
        }),
      search ? 300 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [show, search]);

  /** Edits start from the organisation as BCMS has it now (GET /organisations/{id}), not the list row. */
  async function edit(row: BcmsOrganisation) {
    setOpening(row.id);
    try {
      const result = await getBcmsOrganisation(row.id);
      if (result.ok) {
        setEditing(result.organisation);
      } else {
        toast.error(result.message);
      }
    } finally {
      setOpening(null);
    }
  }

  /** A fresh set-password link for the admin who has not signed in yet: emailed by BCMS, and shown to copy. */
  async function resend(row: BcmsOrganisation) {
    setResending(row.id);
    try {
      const reply = await resendBcmsAdminInvite(row.id);
      if (reply.ok) setInvite({ organisation: row, reply });
      else toast.error(reply.message);
    } finally {
      setResending(null);
    }
  }

  function saved(organisation: BcmsOrganisation) {
    setEditing(null);
    // Show the saved values at once, then reload so the list matches BCMS.
    setList((current) =>
      current.state === "loaded"
        ? { state: "loaded", organisations: current.organisations.map((o) => (o.id === organisation.id && organisation.name ? organisation : o)) }
        : current,
    );
    reload();
  }

  function toggled(organisation: BcmsOrganisation) {
    setToggling(null);
    setList((current) =>
      current.state === "loaded" ? { state: "loaded", organisations: current.organisations.map((o) => (o.id === organisation.id ? { ...o, ...organisation } : o)) } : current,
    );
    reload();
  }

  const tierLabel = (code: string | null) => (code ? tierOptions.find((t) => (t.code ?? t.name) === code)?.name ?? code : "—");

  return (
    <section className="mb-4 rounded-xl border border-border-slate bg-white p-4" aria-labelledby="bcms-orgs-title">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 id="bcms-orgs-title" className="text-sm font-bold text-navy">
            Organisations in BCMS
          </h2>
          <p className="mt-1 text-xs text-slate-500">Live organisations. Edit sends only the fields you change; Suspend stops sign-in until reactivated.</p>
        </div>
        <Button type="button" variant="secondary" size="sm" className="gap-2" disabled={list.state === "loading"} onClick={reload}>
          <RefreshCwIcon className="size-3.5" aria-hidden />
          Refresh
        </Button>
      </div>

      <div className="relative mt-4 max-w-xs">
        <SearchIcon className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search organisations…"
          className="pl-9"
          aria-label="Search organisations"
          maxLength={100}
        />
      </div>

      <div aria-live="polite" aria-busy={list.state === "loading"} className="mt-4">
        {list.state === "loading" ? <p className="text-xs text-slate-500">Loading organisations…</p> : null}
        {list.state === "failed" ? <p className="text-xs font-bold text-error">{list.message}</p> : null}
        {list.state === "loaded" && list.organisations.length === 0 ? (
          <p className="text-xs text-slate-500">{search.trim() ? `No organisations match “${search.trim()}”.` : "BCMS has no organisations yet."}</p>
        ) : null}
        {list.state === "loaded" && list.organisations.length > 0 ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-[10px] tracking-widest text-slate-400 uppercase">
                <th className="py-2 font-bold">Organisation</th>
                <th className="py-2 font-bold">Tier</th>
                <th className="py-2 font-bold">First admin</th>
                <th className="py-2 font-bold">Status</th>
                <th className="py-2 text-right font-bold">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.organisations.map((org) => (
                <tr key={org.id} className="border-t border-border-slate">
                  <td className="py-3">
                    <p className="font-bold text-navy">{org.name}</p>
                    <p className="font-mono text-[10px] text-slate-400">{org.slug ?? org.id}</p>
                  </td>
                  <td className="py-3 text-xs font-bold text-navy">{tierLabel(org.subscriptionTier)}</td>
                  <td className="py-3 text-xs text-slate-600">{org.admin.email ?? "—"}</td>
                  <td className="py-3">
                    {org.status ? (
                      <Badge variant={statusVariant(org.status)} className="capitalize">
                        {org.status}
                      </Badge>
                    ) : null}
                  </td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wide text-navy uppercase disabled:opacity-50"
                      onClick={() => void edit(org)}
                      disabled={opening !== null}
                      aria-label={`Edit ${org.name}`}
                    >
                      <PencilIcon className="size-3" aria-hidden />
                      {opening === org.id ? "Opening…" : "Edit"}
                    </button>
                    {org.status?.toLowerCase() === "draft" ? null : (
                      <button
                        type="button"
                        className="ml-3 inline-flex items-center gap-1 text-[10px] font-bold tracking-wide text-navy uppercase disabled:opacity-50"
                        onClick={() => void resend(org)}
                        disabled={resending !== null}
                        aria-label={`Resend the admin invite for ${org.name}`}
                      >
                        <MailIcon className="size-3" aria-hidden />
                        {resending === org.id ? "Sending…" : "Resend invite"}
                      </button>
                    )}
                    {org.status?.toLowerCase() === "draft" ? null : (
                      <button
                        type="button"
                        className="ml-3 text-[10px] font-bold tracking-wide text-navy uppercase"
                        onClick={() => setToggling(org)}
                      >
                        {isSuspended(org) ? "Reactivate" : "Suspend"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>

      {invite ? <InviteDialog invite={invite} onClose={() => setInvite(null)} /> : null}

      {toggling ? <ActiveDialog organisation={toggling} onClose={() => setToggling(null)} onDone={toggled} /> : null}

      {editing ? <EditOrganisationDialog key={editing.id} organisation={editing} tiers={tierOptions} onClose={() => setEditing(null)} onSaved={saved} /> : null}
    </section>
  );
}

function EditOrganisationDialog({
  organisation,
  tiers,
  onClose,
  onSaved,
}: {
  organisation: BcmsOrganisation;
  tiers: SubscriptionTier[];
  onClose: () => void;
  onSaved: (organisation: BcmsOrganisation) => void;
}) {
  const [values, setValues] = useState<OrganisationEdit>({
    name: organisation.name,
    subscriptionTier: organisation.subscriptionTier ?? "",
    features: organisation.features,
    adminName: organisation.admin.name ?? "",
    adminEmail: organisation.admin.email ?? "",
  });
  const [errors, setErrors] = useState<Partial<Record<EditField, string>>>({});
  const [pending, setPending] = useState(false);

  const kept = unknownCodes(organisation);
  const chosen = entitlementsFromCodes(values.features);
  const patch = organisationPatch(organisation, values);
  // The tier the organisation is on stays selectable even when the tier list does not include it.
  const options = tiers.map((t) => ({ value: t.code ?? t.name, label: t.name }));
  if (organisation.subscriptionTier && !options.some((o) => o.value === organisation.subscriptionTier)) {
    options.unshift({ value: organisation.subscriptionTier, label: organisation.subscriptionTier });
  }

  function setFeature(option: (typeof entitlementOptions)[number], on: boolean) {
    const next = on ? [...chosen, option] : chosen.filter((e) => e !== option);
    setValues((v) => ({ ...v, features: [...entitlementOptions.filter((e) => next.includes(e)).map((e) => ENTITLEMENT_CODE[e]), ...kept] }));
  }

  async function save() {
    if (!patch) return;
    const problems: Partial<Record<EditField, string>> = {};
    if (values.name.trim().length < 2) problems.name = "Enter the organisation name";
    if (chosen.length === 0) problems.features = "Choose at least one feature";
    if (values.adminEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.adminEmail.trim())) problems.adminEmail = "Enter a valid email";
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    setPending(true);
    try {
      const result = await updateBcmsOrganisation(organisation.id, patch);
      if (!result.ok) {
        setErrors(result.fields);
        toast.error(result.message);
        return;
      }
      toast.success("Organisation updated", { description: values.name.trim() });
      onSaved(result.organisation);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit organisation</DialogTitle>
          <DialogDescription>
            {organisation.name}
            {organisation.slug ? ` (${organisation.slug})` : ""}. Only the fields you change are sent to BCMS.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <Field label="Organisation name" htmlFor="org-name" error={errors.name}>
            <Input id="org-name" value={values.name} onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))} />
          </Field>
          <Field label="Subscription tier" htmlFor="org-tier" error={errors.subscriptionTier}>
            <select
              id="org-tier"
              className={selectClass}
              value={values.subscriptionTier}
              onChange={(e) => setValues((v) => ({ ...v, subscriptionTier: e.target.value }))}
            >
              {values.subscriptionTier === "" ? <option value="">Choose a tier</option> : null}
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-xs font-bold text-navy">Features</legend>
            {entitlementOptions.map((option) => (
              <label key={option} className="flex items-start gap-3 text-navy">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4"
                  checked={chosen.includes(option)}
                  onChange={(e) => setFeature(option, e.target.checked)}
                />
                <span>
                  <span className="block text-sm font-medium">{option}</span>
                  <span className="block text-xs text-slate-500">{ENTITLEMENT_DESCRIPTION[option]}</span>
                </span>
              </label>
            ))}
            {kept.length > 0 ? <p className="text-xs text-slate-500">Also kept: {kept.join(", ")}</p> : null}
            {errors.features ? (
              <p className="text-xs font-medium text-destructive" role="alert">
                {errors.features}
              </p>
            ) : null}
          </fieldset>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="First admin name" htmlFor="org-admin-name" error={errors.adminName}>
              <Input id="org-admin-name" value={values.adminName} onChange={(e) => setValues((v) => ({ ...v, adminName: e.target.value }))} />
            </Field>
            <Field label="First admin email" htmlFor="org-admin-email" hint="Changes this admin's email; it does not add a new admin." error={errors.adminEmail}>
              <Input
                id="org-admin-email"
                type="email"
                value={values.adminEmail}
                onChange={(e) => setValues((v) => ({ ...v, adminEmail: e.target.value }))}
              />
            </Field>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={pending || !patch} onClick={() => void save()}>
            {pending ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
