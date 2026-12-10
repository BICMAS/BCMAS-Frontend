"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Field } from "@/components/shared/field";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getMockUser } from "@/config/mock-users";
import { SetupDetails } from "@/features/accounts/components/setup-details";
import { SETUP_METHOD_HINT, SETUP_METHOD_LABEL, setupMethods, type Setup } from "@/features/accounts/services/accounts";
import { BcmsDrafts } from "@/features/platform/components/bcms-drafts";
import { BcmsSubscriptionTiers, useBcmsSubscriptionTiers } from "@/features/platform/components/bcms-subscription-tiers";
import { PlatformGate } from "@/features/platform/components/platform-gate";
import {
  checkSlugAvailable,
  createBcmsOrganisation,
  type CreateOrganisationReply,
  draftBaseline,
  draftBody,
  draftChanges,
  fetchBcmsFeatures,
  provisionBcmsDraft,
  saveBcmsOrganisationDraft,
  updateBcmsOrganisationDraft,
} from "@/features/platform/services/bcms-organisations";
import {
  discardProvisioningDraft,
  ENTITLEMENT_CODE,
  ENTITLEMENT_DESCRIPTION,
  entitlementOptions,
  entitlementsFromCodes,
  getProvisioningDraft,
  PLAN_ENTITLEMENTS,
  planDefaults,
  PROVISIONING_SECONDS,
  provisionTenant,
  saveProvisioningDraft,
  tenantById,
  tenantPlans,
  type ProvisionDraft,
} from "@/features/platform/services/mock-platform";
import { usePlatformRevision } from "@/features/platform/use-platform-store";
import type { BcmsFeature, BcmsOrganisation, CreatedOrganisation, CreateOrganisationInput, OrganisationDraft, OrganisationDraftInput } from "@/lib/bcms-api";
import { useSessionStore } from "@/stores/session-store";

const schema = z.object({
  legalName: z.string().trim().min(2, "Enter the legal entity name"),
  slug: z
    .string()
    .trim()
    .min(2, "Enter a URL slug")
    .regex(/^[a-z0-9-]+$/, "Use lowercase letters, numbers, and hyphens"),
  plan: z.string().trim().min(1, "Choose a subscription tier"),
  entitlements: z.array(z.string()).min(1, "Choose at least one feature"),
  adminName: z.string().trim().min(2, "Enter the admin name"),
  adminEmail: z.string().trim().email("Enter a valid admin email"),
  setupMethod: z.enum(setupMethods),
});

type ProvisionInput = z.infer<typeof schema>;

const selectClass =
  "h-11 w-full rounded-lg border border-border-slate bg-slate-50 px-4 text-sm font-bold text-navy outline-none focus-visible:ring-2 focus-visible:ring-navy";

const emptyDraft: ProvisionInput = {
  legalName: "",
  slug: "",
  plan: "Enterprise Plus",
  entitlements: [...PLAN_ENTITLEMENTS["Enterprise Plus"]],
  adminName: "",
  adminEmail: "",
  setupMethod: "code",
};

export function ProvisionTenantView() {
  usePlatformRevision();
  const actor = useSessionStore((state) => state.user.name);
  const form = useForm<ProvisionInput>({
    resolver: zodResolver(schema),
    defaultValues: { ...emptyDraft, ...getProvisioningDraft() },
  });
  const [pending, setPending] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  /** An organisation just created in BCMS. Its setup details are shown once and never stored. */
  const [bcmsCreated, setBcmsCreated] = useState<CreatedOrganisation | null>(null);
  /** The BCMS draft this form saves to: Save Draft updates it (PATCH) instead of creating another. */
  const [bcmsDraft, setBcmsDraft] = useState<OrganisationDraft | null>(null);
  /** That draft as BCMS has it, so a save sends only what changed. */
  const [baseline, setBaseline] = useState<OrganisationDraftInput | null>(null);
  /** Bumped after each draft save, so the drafts list reloads. */
  const [draftsVersion, setDraftsVersion] = useState(0);
  const created = createdId ? tenantById(createdId) : null;
  const admin = created?.adminUserId ? getMockUser(created.adminUserId) : null;

  const plan = useWatch({ control: form.control, name: "plan" });
  const setupMethod = useWatch({ control: form.control, name: "setupMethod" });
  const chosen = useWatch({ control: form.control, name: "entitlements" });

  // Subscription tiers come from BCMS. Without them (BCMS unreachable, or the sample accounts),
  // the sample plans are offered instead, and the form says so.
  const bcms = useBcmsSubscriptionTiers();
  const tiersLoading = bcms.tiers.state === "loading";
  const liveTiers = bcms.tiers.state === "loaded" && bcms.tiers.tiers.length > 0 ? bcms.tiers.tiers : null;
  const planOptions = liveTiers ? [...new Set(liveTiers.map((tier) => tier.name))] : tenantPlans;
  const tierNamed = (name: string) => liveTiers?.find((tier) => tier.name === name);
  // Features BCMS offers that this app does not know by name, e.g. "saml", listed after the ones it does.
  const [bcmsFeatures, setBcmsFeatures] = useState<BcmsFeature[]>([]);
  const extraFeatures = bcmsFeatures.filter((f) => entitlementsFromCodes([f.code]).length === 0);
  const featureOptions = [
    ...entitlementOptions.map((name) => ({ name: name as string, code: ENTITLEMENT_CODE[name], description: ENTITLEMENT_DESCRIPTION[name] })),
    ...extraFeatures.map((f) => ({ name: f.name, code: f.code, description: f.description ?? "" })),
  ];
  const extrasIn = (codes: string[]) => extraFeatures.filter((f) => codes.includes(f.code) || codes.includes(f.name)).map((f) => f.name);
  const defaultsFor = (name: string): string[] | null => {
    const tierFeatures = tierNamed(name)?.features ?? [];
    const known = planDefaults(name, tierFeatures);
    return known ? [...known, ...extrasIn(tierFeatures)] : null;
  };
  const defaults = defaultsFor(plan);
  const matchesPlan = defaults != null && chosen.length === defaults.length && defaults.every((e) => chosen.includes(e));
  // With the BCMS tiers in hand, this page creates organisations in BCMS; otherwise sample tenants.
  const liveMode = liveTiers != null;
  const tierHint = liveTiers
    ? "From BCMS."
    : bcms.tiers.state === "failed"
      ? `Sample plans: ${bcms.tiers.message}`
      : bcms.tiers.state === "loaded"
        ? "Sample plans: BCMS has no subscription tiers yet."
        : "Loading tiers from BCMS…";

  // When the BCMS tiers arrive, a plan they do not offer (the sample default, an old draft) gives way to the first tier.
  useEffect(() => {
    if (!liveTiers) return;
    const current = form.getValues("plan");
    if (liveTiers.some((tier) => tier.name === current)) return;
    const first = liveTiers[0]!;
    form.setValue("plan", first.name, { shouldDirty: true });
    const firstDefaults = planDefaults(first.name, first.features);
    if (firstDefaults) form.setValue("entitlements", firstDefaults, { shouldDirty: true });
  }, [liveTiers, form]);

  useEffect(() => {
    if (!liveMode) return;
    let current = true;
    void fetchBcmsFeatures().then((features) => {
      if (current) setBcmsFeatures(features);
    });
    return () => {
      current = false;
    };
  }, [liveMode]);

  /** On leaving the address field: says at once when another organisation already has it. */
  async function checkSlug() {
    if (!liveMode) return;
    const slug = form.getValues("slug").trim();
    if (!slug || slug === bcmsDraft?.slug || !schema.shape.slug.safeParse(slug).success) return;
    const available = await checkSlugAvailable(slug);
    // The answer is stale if the address has been changed since.
    if (available === false && form.getValues("slug").trim() === slug) {
      form.setError("slug", { type: "taken", message: "Another organisation already uses this address." });
    }
  }

  /** Saves the filled-in fields as a draft in BCMS: a new draft, or over the one this form is continuing. */
  async function saveDraftInBcms() {
    const values = form.getValues();
    const body = draftBody({
      legalName: values.legalName,
      slug: values.slug,
      tierCode: tierNamed(values.plan)?.code ?? null,
      adminName: values.adminName,
      adminEmail: values.adminEmail,
    });
    // A draft BCMS already has is updated with only the changed fields; otherwise a new draft is created.
    const changes = bcmsDraft?.id ? draftChanges(baseline ?? {}, body) : body;
    if (!changes) {
      toast.message("No changes to save");
      return;
    }
    const result = bcmsDraft?.id ? await updateBcmsOrganisationDraft(bcmsDraft.id, changes) : await saveBcmsOrganisationDraft(changes);
    form.clearErrors();
    if (!result.ok) {
      for (const [field, message] of Object.entries(result.fields)) {
        form.setError(field as keyof ProvisionInput, { message });
      }
      toast.error(result.message);
      return;
    }
    setBcmsDraft(result.draft);
    setBaseline((before) => ({ ...before, ...changes, admin: { ...before?.admin, ...changes.admin } }));
    setDraftsVersion((v) => v + 1);
    toast.success("Draft saved in BCMS", { description: result.draft.name ?? result.draft.slug ?? undefined });
  }

  /** Loads a BCMS draft into the form; Save Draft then updates it. */
  function continueDraft(draft: BcmsOrganisation) {
    const blank = blankForm();
    const tier = liveTiers?.find((t) => (t.code ?? t.name) === draft.subscriptionTier);
    const plan = tier?.name ?? blank.plan;
    const features = [...entitlementsFromCodes(draft.features), ...extrasIn(draft.features)];
    form.reset({
      ...blank,
      legalName: draft.name,
      slug: draft.slug ?? "",
      plan,
      entitlements: features.length > 0 ? features : (defaultsFor(plan) ?? blank.entitlements),
      adminName: draft.admin.name ?? "",
      adminEmail: draft.admin.email ?? "",
    });
    setBcmsDraft({ id: draft.id, name: draft.name, slug: draft.slug, status: draft.status });
    setBaseline(draftBaseline(draft));
    setBcmsCreated(null);
    setCreatedId(null);
  }

  /** Stops continuing a draft: the next Save Draft creates a new one. */
  function startNew() {
    setBcmsDraft(null);
    setBaseline(null);
    form.reset(blankForm());
  }

  async function saveDraft() {
    setPending(true);
    try {
      if (liveMode) {
        await saveDraftInBcms();
        return;
      }
      // A draft keeps whatever has been entered so far; nothing is required yet.
      const draft: ProvisionDraft = form.getValues();
      await saveProvisioningDraft(draft);
      toast.success("Provisioning draft saved");
    } finally {
      setPending(false);
    }
  }

  /** A fresh form: on the first BCMS tier when there are tiers, else the sample default. */
  function blankForm(): ProvisionInput {
    const first = liveTiers?.[0];
    if (!first) return emptyDraft;
    return { ...emptyDraft, plan: first.name, entitlements: planDefaults(first.name, first.features) ?? emptyDraft.entitlements };
  }

  /** Saves the form over the draft, then provisions it, so no second organisation is created with its address. */
  async function provisionSavedDraft(id: string, input: CreateOrganisationInput): Promise<CreateOrganisationReply> {
    const { features, ...fields } = input;
    const saved = await updateBcmsOrganisationDraft(id, { ...draftChanges(baseline ?? {}, fields), features });
    if (!saved.ok) return saved;
    const result = await provisionBcmsDraft(id);
    if (!result.ok) return result;
    // BCMS may answer with little more than the id; the rest is what was just saved.
    const o = result.organisation;
    return {
      ok: true,
      organisation: {
        ...o,
        name: o.name || input.name,
        slug: o.slug || input.slug,
        subscriptionTier: o.subscriptionTier || input.subscriptionTier,
        admin: { name: o.admin.name || input.admin.name, email: o.admin.email || input.admin.email },
      },
    };
  }

  async function createInBcms(values: ProvisionInput) {
    const tier = tierNamed(values.plan);
    const input = {
      name: values.legalName.trim(),
      slug: values.slug.trim(),
      // BCMS identifies tiers by code (e.g. STANDARD); the name only when a tier has no code.
      subscriptionTier: tier?.code ?? values.plan,
      features: featureOptions.filter((f) => values.entitlements.includes(f.name)).map((f) => f.code),
      admin: { name: values.adminName.trim(), email: values.adminEmail.trim() },
    };
    const result = bcmsDraft?.id ? await provisionSavedDraft(bcmsDraft.id, input) : await createBcmsOrganisation(input);
    if (!result.ok) {
      for (const [field, message] of Object.entries(result.fields)) {
        form.setError(field as keyof ProvisionInput, { message });
      }
      toast.error(result.message);
      return;
    }
    setCreatedId(null);
    setSetup(null);
    setBcmsCreated(result.organisation);
    setBcmsDraft(null);
    setBaseline(null);
    setDraftsVersion((v) => v + 1);
    await discardProvisioningDraft();
    form.reset(blankForm());
    toast.success("Organisation created in BCMS", { description: result.organisation.name });
  }

  async function launch(values: ProvisionInput) {
    setPending(true);
    try {
      if (liveMode) {
        await createInBcms(values);
        return;
      }
      const record = await provisionTenant({ ...values, planBillingPeriod: tierNamed(values.plan)?.billingPeriod ?? null }, actor);
      setBcmsCreated(null);
      setCreatedId(record.id);
      setSetup(record.setup);
      form.reset(emptyDraft);
      toast.success("Tenant provisioning started", { description: record.externalId });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Provisioning failed");
    } finally {
      setPending(false);
    }
  }

  function toggleEntitlement(option: string, on: boolean) {
    const next = on ? [...chosen, option] : chosen.filter((item) => item !== option);
    form.setValue(
      "entitlements",
      featureOptions.map((f) => f.name).filter((name) => next.includes(name)),
      { shouldDirty: true, shouldValidate: form.formState.isSubmitted },
    );
  }

  return (
    <PlatformGate>
      <div className="mx-auto max-w-4xl">
        <PageHeader
          title="New Tenant Provisioning"
          description="Set up a new enterprise customer: their workspace address, subscription and features, and the first HR Admin."
        />

        {created ? (
          <section
            aria-label="Provisioned tenant"
            className="mb-8 space-y-2 rounded-2xl border border-border-slate bg-white p-6"
          >
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm font-bold text-navy">{created.name}</p>
              <Badge variant={created.status === "Active" ? "success" : "info"}>{created.status}</Badge>
            </div>
            <p className="text-sm text-slate-500">
              {created.externalId} · {created.slug}.bicmas.com · {created.plan} · Renewal: {created.renewal}
            </p>
            {admin ? (
              <p className="text-sm text-slate-600">
                {created.status === "Active"
                  ? `${admin.name} (${admin.email}) can now sign in and choose ${created.name} on Select Workspace.`
                  : created.status === "Awaiting Admin"
                    ? `Waiting for ${admin.name} (${admin.email}) to activate their account.`
                    : `${admin.name} (${admin.email}) can sign in once provisioning finishes (about ${PROVISIONING_SECONDS} seconds) and their account is activated.`}
              </p>
            ) : null}
            {setup ? (
              <div className="space-y-2 border-t border-border-slate pt-4">
                <h2 className="text-sm font-bold text-navy">First admin account</h2>
                <SetupDetails setup={setup} />
                {setup.code ? (
                  <p className="text-xs text-slate-500">
                    Call a number from the contract, not one given in an email. If the code is lost, create a new one in the Tenant Directory.
                  </p>
                ) : null}
              </div>
            ) : null}
            <Link href="/platform/tenants" className="text-sm font-bold text-navy underline underline-offset-4">
              View in Tenant Directory
            </Link>
          </section>
        ) : null}

        {bcmsCreated ? (
          <section aria-label="Created organisation" className="mb-8 space-y-2 rounded-2xl border border-border-slate bg-white p-6">
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm font-bold text-navy">{bcmsCreated.name}</p>
              <Badge variant="success">Created in BCMS</Badge>
              {bcmsCreated.status ? (
                <Badge variant="info" className="capitalize">
                  {bcmsCreated.status}
                </Badge>
              ) : null}
            </div>
            <p className="text-sm text-slate-500">
              {bcmsCreated.slug}
              {bcmsCreated.subscriptionTier ? ` · ${bcmsCreated.subscriptionTier}` : ""}
              {bcmsCreated.id ? ` · ID ${bcmsCreated.id}` : ""}
            </p>
            {bcmsCreated.admin.email ? (
              <p className="text-sm text-slate-600">
                First HR Admin: {bcmsCreated.admin.name ? `${bcmsCreated.admin.name} (${bcmsCreated.admin.email})` : bcmsCreated.admin.email}
              </p>
            ) : null}
            {bcmsCreated.activationCode || bcmsCreated.inviteUrl ? (
              <div className="space-y-1 border-t border-border-slate pt-4 text-sm text-navy">
                <h2 className="font-bold">First admin setup</h2>
                {bcmsCreated.activationCode ? (
                  <p>
                    Activation code: <span className="font-mono font-bold">{bcmsCreated.activationCode}</span>
                  </p>
                ) : null}
                {bcmsCreated.inviteUrl ? <p className="break-all">Setup link: {bcmsCreated.inviteUrl}</p> : null}
                <p className="text-xs text-slate-500">Shown once. Give it to the admin over a channel from the contract.</p>
              </div>
            ) : (
              <p className="text-xs text-slate-500">BCMS sends the first admin their invitation.</p>
            )}
          </section>
        ) : null}

        <BcmsSubscriptionTiers {...bcms} />

        {liveMode ? <BcmsDrafts version={draftsVersion} continuingId={bcmsDraft?.id ?? null} onContinue={continueDraft} /> : null}

        {liveMode && bcmsDraft?.id ? (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-info-soft px-4 py-3 text-sm text-info-soft-foreground" role="status">
            <span>
              Continuing draft <span className="font-bold">{bcmsDraft.name ?? bcmsDraft.slug ?? bcmsDraft.id}</span>. Save Draft updates it.
            </span>
            <button type="button" className="text-xs font-bold underline underline-offset-4" onClick={startNew} disabled={pending}>
              Start a new organisation
            </button>
          </div>
        ) : null}

        <form className="grid grid-cols-1 gap-8 md:grid-cols-2" onSubmit={form.handleSubmit(launch)}>
          <section className="space-y-6 rounded-2xl border border-border-slate bg-white p-8 shadow-sm">
            <h2 className="text-sm font-bold tracking-wider text-navy uppercase">General Configuration</h2>
            <Field label="Legal Entity Name" htmlFor="legalName" error={form.formState.errors.legalName?.message}>
              <Input id="legalName" placeholder="e.g. Acme Corp" {...form.register("legalName")} />
            </Field>
            <Field label="Tenant URL Slug" htmlFor="slug" error={form.formState.errors.slug?.message} hint=".bicmas.com">
              <Input id="slug" placeholder="acme" {...form.register("slug", { onBlur: () => void checkSlug() })} />
            </Field>
            <Field label="Subscription Tier" htmlFor="plan" hint={tierHint} error={form.formState.errors.plan?.message}>
              <select
                id="plan"
                className={selectClass}
                disabled={tiersLoading}
                {...form.register("plan", {
                  onChange: (event: { target: { value: string } }) => {
                    const next = defaultsFor(event.target.value);
                    if (next) form.setValue("entitlements", next, { shouldDirty: true });
                  },
                })}
              >
                {planOptions.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </Field>
          </section>

          <section className="space-y-4 rounded-2xl border border-border-slate bg-white p-8 shadow-sm">
            <h2 className="text-sm font-bold tracking-wider text-navy uppercase">Features</h2>
            <p className="text-xs text-slate-500">
              {defaults == null
                ? `${plan} lists no features this app recognises. Choose them for this customer.`
                : matchesPlan
                  ? `${plan} defaults. Add or remove features for this customer.`
                  : `Customised from the ${plan} defaults.`}
            </p>
            <fieldset className="space-y-3">
              <legend className="sr-only">Features</legend>
              {featureOptions.map(({ name: option, code, description }) => (
                <label key={code} className="flex items-start gap-3 text-navy">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4"
                    checked={chosen.includes(option)}
                    onChange={(event) => toggleEntitlement(option, event.target.checked)}
                  />
                  <span>
                    <span className="block text-sm font-medium">{option}</span>
                    <span className="block text-xs text-slate-500">{description}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {form.formState.errors.entitlements?.message ? (
              <p className="text-xs font-medium text-destructive" role="alert">
                {form.formState.errors.entitlements.message}
              </p>
            ) : null}
          </section>

          <section className="space-y-6 rounded-2xl border border-border-slate bg-white p-8 shadow-sm md:col-span-2">
            <div>
              <h2 className="text-sm font-bold tracking-wider text-navy uppercase">Initial Admin Account</h2>
              <p className="mt-1 text-xs text-slate-500">
                This person becomes the tenant&apos;s HR Admin and can invite everyone else. They choose their own password.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <Field label="Admin Name" htmlFor="adminName" error={form.formState.errors.adminName?.message}>
                <Input id="adminName" placeholder="Full Name" {...form.register("adminName")} />
              </Field>
              <Field label="Admin Email" htmlFor="adminEmail" error={form.formState.errors.adminEmail?.message}>
                <Input id="adminEmail" type="email" placeholder="admin@customer.com" {...form.register("adminEmail")} />
              </Field>
              {/* BCMS decides how the first admin is invited, so the choice is only for sample tenants. */}
              {liveMode ? null : (
                <Field label="Account setup" htmlFor="setupMethod" hint={SETUP_METHOD_HINT[setupMethod]} className="md:col-span-2">
                  <select id="setupMethod" className={selectClass} {...form.register("setupMethod")}>
                    {setupMethods.map((option) => (
                      <option key={option} value={option}>
                        {SETUP_METHOD_LABEL[option]}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
            </div>
          </section>

          <div className="flex flex-col gap-4 rounded-3xl bg-[#0B1E3B] p-8 text-white md:col-span-2 md:flex-row md:items-center md:justify-between">
            <div>
              <h2 className="text-lg font-bold">Ready to Launch?</h2>
              <p className="mt-1 text-xs text-white/60">
                {liveMode
                  ? bcmsDraft
                    ? bcmsDraft.id
                      ? `Draft saved in BCMS (ID ${bcmsDraft.id}). Saving again updates it.`
                      : "Draft saved in BCMS. Saving again creates another draft."
                    : "Creates the organisation in BCMS with its first HR Admin. Save Draft keeps what is filled in so far in BCMS."
                  : `Sample tenant: provisioning takes about ${PROVISIONING_SECONDS} seconds. The tenant is Active once its first admin has set up their account.`}
              </p>
            </div>
            <div className="flex gap-4">
              <Button
                type="button"
                variant="ghost"
                className="text-white hover:bg-white/10 hover:text-green-lime"
                disabled={pending}
                onClick={saveDraft}
              >
                Save Draft
              </Button>
              <Button type="submit" variant="accent" disabled={pending || tiersLoading}>
                Provision Resources
              </Button>
            </div>
          </div>
        </form>
      </div>
    </PlatformGate>
  );
}
