import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { allOrganisations, getMockUser } from "@/config/mock-users";
import { resetProvisionedTenants } from "@/config/provisioned-tenants";
import { completeActivation, resetAccounts, startActivation } from "@/features/accounts/services/accounts";
import { WorkspaceSelectionView } from "@/features/authentication/components/workspace-selection-view";

import { ProvisionTenantView } from "../components/provision-tenant-view";
import {
  getProvisioningDraft,
  listAuditEvents,
  PLAN_ENTITLEMENTS,
  planDefaults,
  provisionTenant,
  PROVISIONING_SECONDS,
  renewalFor,
  resetPlatform,
  tenantForOrganisation,
} from "../services/mock-platform";

// Platform Super Admin: New Tenant Provisioning (review fixes 1–7 and 11).

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/platform/tenants/new",
  useSearchParams: () => new URLSearchParams(),
}));

const session = vi.hoisted(() => ({ userId: "user-alex", setUserId: vi.fn() }));
vi.mock("@/stores/session-store", async () => {
  const { getMockUser: user } = await import("@/config/mock-users");
  const state = () => ({ user: user(session.userId), userId: session.userId, setUserId: session.setUserId });
  const useSessionStore = Object.assign(<T,>(selector: (s: ReturnType<typeof state>) => T) => selector(state()), {
    persist: { onFinishHydration: () => () => {}, hasHydrated: () => true },
    getState: state,
  });
  return { useSessionStore };
});

async function activateAdmin(code: string | null) {
  const email = draft.adminEmail;
  const started = await startActivation(email, code!);
  if (started.ok) await completeActivation({ email, code: code!, emailCode: started.demoCode, password: "Str0ng-enough-one!" });
}

const draft = {
  legalName: "Acme Logistics",
  slug: "acme",
  plan: "Standard" as const,
  entitlements: [...PLAN_ENTITLEMENTS.Standard],
  adminName: "Ngozi Eze",
  adminEmail: "ngozi.eze@acme.example",
};

beforeEach(() => {
  resetPlatform();
  resetProvisionedTenants();
  resetAccounts();
  push.mockReset();
  session.setUserId.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** What this app's /api/bcms/organisations/subscription-tiers route answers in a test. */
function bcmsTiers(reply: { status: number; body: unknown }) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const SIGNED_OUT = { status: 401, body: { error: { code: "SIGNED_OUT", message: "Sign in with BCMS to continue." } } };
const tierSelect = async () => {
  const select = screen.getByLabelText("Subscription Tier") as HTMLSelectElement;
  await waitFor(() => expect(select.disabled).toBe(false));
  return select;
};
const checkedFeatures = () =>
  screen
    .getAllByRole("checkbox")
    .filter((box) => (box as HTMLInputElement).checked)
    .map((box) => box.closest("label")!.querySelector("span span")!.textContent);

describe("Provisioning form", () => {
  it("saves a partly filled draft without validating it", async () => {
    const user = userEvent.setup();
    render(<ProvisionTenantView />);
    await user.type(screen.getByLabelText("Legal Entity Name"), "Acme");
    await user.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(getProvisioningDraft()?.legalName).toBe("Acme"));
    expect(screen.queryByText("Enter the admin name")).toBeNull();
  });

  it("offers every platform feature and, without BCMS, the sample plans' defaults", async () => {
    bcmsTiers(SIGNED_OUT);
    const user = userEvent.setup();
    render(<ProvisionTenantView />);
    expect(screen.getByRole("checkbox", { name: /Talent Assessment/ })).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(6);

    await user.selectOptions(await tierSelect(), "Standard");
    expect(screen.getByText("Sample plans: Sign in with BCMS to continue.")).toBeTruthy();
    expect(checkedFeatures()).toEqual(["L&D Library", "Assessments", "Reports"]);
    expect(screen.getByText(/Standard defaults/)).toBeTruthy();

    await user.click(screen.getByRole("checkbox", { name: /AI Coaching/ }));
    expect(screen.getByText(/Customised from the Standard defaults/)).toBeTruthy();
  });
});

describe("Subscription tiers from BCMS", () => {
  const TIERS = {
    status: 200,
    body: {
      tiers: [
        { id: "t1", name: "Growth", billingPeriod: "month", features: ["ai_coaching", "reports"] },
        { id: "t2", name: "Scale", features: [] },
      ],
    },
  };

  it("lists the BCMS tiers and applies the features each one lists", async () => {
    const fetchMock = bcmsTiers(TIERS);
    const user = userEvent.setup();
    render(<ProvisionTenantView />);
    const select = await tierSelect();
    expect(fetchMock).toHaveBeenCalledWith("/api/bcms/organisations/subscription-tiers", expect.anything());
    expect([...select.options].map((o) => o.value)).toEqual(["Growth", "Scale"]);
    // The sample default gives way to the first BCMS tier.
    expect(select.value).toBe("Growth");
    await waitFor(() => expect(checkedFeatures()).toEqual(["AI Coaching", "Reports"]));
    expect(screen.getByText(/Growth defaults/)).toBeTruthy();

    // A tier with no features this app knows keeps the current choice and says so.
    await user.selectOptions(select, "Scale");
    expect(checkedFeatures()).toEqual(["AI Coaching", "Reports"]);
    expect(screen.getByText(/Scale lists no features this app recognises/)).toBeTruthy();
  });

  it("creates the organisation in BCMS with tier and feature codes", async () => {
    const tiers = { tiers: [{ id: "t1", name: "Standard", code: "STANDARD", features: ["ld_library", "assessments", "reports"] }] };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/bcms/organisations" && init?.method === "POST") {
        const sent = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({ organisation: { id: "org_1", name: sent.name, slug: sent.slug, subscriptionTier: sent.subscriptionTier, status: "active", features: sent.features, admin: sent.admin, activationCode: null, inviteUrl: null } }),
          { status: 201, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify(tiers), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<ProvisionTenantView />);
    await tierSelect();
    // BCMS decides how the first admin is invited.
    expect(screen.queryByLabelText("Account setup")).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /AI Coaching/ }));
    await user.type(screen.getByLabelText("Legal Entity Name"), "Acme Corp");
    await user.type(screen.getByLabelText("Tenant URL Slug"), "acme");
    await user.type(screen.getByLabelText("Admin Name"), "Ada Admin");
    await user.type(screen.getByLabelText("Admin Email"), "ada@acme.com");
    await user.click(screen.getByRole("button", { name: "Provision Resources" }));

    await waitFor(() => expect(screen.getByLabelText("Created organisation")).toBeTruthy());
    const post = fetchMock.mock.calls.find(([url, init]) => url === "/api/bcms/organisations" && init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({
      name: "Acme Corp",
      slug: "acme",
      subscriptionTier: "STANDARD",
      features: ["ai_coaching", "ld_library", "assessments", "reports"],
      admin: { name: "Ada Admin", email: "ada@acme.com" },
    });
    // Nothing is added to the sample tenants.
    expect(tenantForOrganisation("org-acme")).toBeNull();
    expect(within(screen.getByLabelText("Created organisation")).getByText(/Ada Admin \(ada@acme.com\)/)).toBeTruthy();
  });

  it("shows BCMS's field problems on the form", async () => {
    const tiers = { tiers: [{ id: "t1", name: "Standard", code: "STANDARD", features: ["reports"] }] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) =>
        url === "/api/bcms/organisations" && init?.method === "POST"
          ? new Response(JSON.stringify({ error: { code: "SLUG_TAKEN", message: "That address is taken.", fields: { slug: "Already in use" } } }), { status: 409 })
          : new Response(JSON.stringify(tiers), { status: 200 }),
      ),
    );
    const user = userEvent.setup();
    render(<ProvisionTenantView />);
    await tierSelect();
    await user.type(screen.getByLabelText("Legal Entity Name"), "Acme Corp");
    await user.type(screen.getByLabelText("Tenant URL Slug"), "acme");
    await user.type(screen.getByLabelText("Admin Name"), "Ada Admin");
    await user.type(screen.getByLabelText("Admin Email"), "ada@acme.com");
    await user.click(screen.getByRole("button", { name: "Provision Resources" }));
    await waitFor(() => expect(screen.getByText("Already in use")).toBeTruthy());
    expect(screen.queryByLabelText("Created organisation")).toBeNull();
  });

  it("saves a draft in BCMS with only the fields filled in", async () => {
    const tiers = {
      tiers: [
        { id: "t1", name: "Standard", code: "STANDARD", features: ["reports"] },
        { id: "t2", name: "Pilot / Trial", code: "PILOT_TRIAL", features: ["ai_coaching"] },
      ],
    };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
      url === "/api/bcms/organisations/drafts" && init?.method === "POST"
        ? new Response(JSON.stringify({ draft: { id: "draft_1", name: "Globex Ltd", slug: "globex", status: "draft" } }), { status: 201 })
        : new Response(JSON.stringify(tiers), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<ProvisionTenantView />);
    await user.selectOptions(await tierSelect(), "Pilot / Trial");
    await user.type(screen.getByLabelText("Legal Entity Name"), "Globex Ltd");
    await user.type(screen.getByLabelText("Tenant URL Slug"), "globex");
    await user.type(screen.getByLabelText("Admin Name"), "Gary Globex");
    await user.click(screen.getByRole("button", { name: "Save Draft" }));

    await waitFor(() => expect(screen.getByText(/Draft saved in BCMS \(ID draft_1\)/)).toBeTruthy());
    const post = fetchMock.mock.calls.find(([url, init]) => url === "/api/bcms/organisations/drafts" && init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ name: "Globex Ltd", slug: "globex", subscriptionTier: "PILOT_TRIAL", admin: { name: "Gary Globex" } });
    // Nothing was kept as a local draft.
    expect(getProvisioningDraft()).toBeNull();
  });

  it("continues a BCMS draft and updates it instead of creating another", async () => {
    const tiers = { tiers: [{ id: "t1", name: "Standard", code: "STANDARD", features: ["reports"] }, { id: "t2", name: "Pilot / Trial", code: "PILOT_TRIAL", features: [] }] };
    const draft = { id: "d1", name: "Globex Ltd", slug: "globex", subscriptionTier: "PILOT_TRIAL", status: "draft", features: [], admin: { name: "Gary Globex", email: null } };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url === "/api/bcms/organisations/subscription-tiers") return ok(tiers);
      if (url === "/api/bcms/organisations?status=draft") return ok({ organisations: [draft] });
      if (url === "/api/bcms/organisations/d1" && init?.method === "PATCH") return ok({ organisation: { ...draft, ...JSON.parse(String(init.body)) } });
      if (url === "/api/bcms/organisations/d1") return ok({ organisation: draft });
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<ProvisionTenantView />);
    await tierSelect();
    await user.click(await screen.findByRole("button", { name: "Continue Globex Ltd" }));

    // The draft fills the form.
    await waitFor(() => expect((screen.getByLabelText("Legal Entity Name") as HTMLInputElement).value).toBe("Globex Ltd"));
    expect((screen.getByLabelText("Tenant URL Slug") as HTMLInputElement).value).toBe("globex");
    expect((screen.getByLabelText("Subscription Tier") as HTMLSelectElement).value).toBe("Pilot / Trial");
    expect((screen.getByLabelText("Admin Name") as HTMLInputElement).value).toBe("Gary Globex");
    expect(screen.getByText(/Continuing draft/)).toBeTruthy();

    // Saving with nothing changed sends nothing.
    await user.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Save Draft" }) as HTMLButtonElement).disabled).toBe(false));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);

    await user.type(screen.getByLabelText("Admin Email"), "gary@globex.com");
    await user.click(screen.getByRole("button", { name: "Save Draft" }));
    await waitFor(() => expect(screen.getByText(/Saving again updates it/)).toBeTruthy());
    const patch = fetchMock.mock.calls.find(([url, init]) => url === "/api/bcms/organisations/d1" && init?.method === "PATCH")!;
    // Only what changed since the draft was loaded.
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ admin: { email: "gary@globex.com" } });
    expect(fetchMock.mock.calls.some(([url, init]) => url === "/api/bcms/organisations/drafts" && init?.method === "POST")).toBe(false);
  });

  it("reads BCMS tier features loosely and trial tiers by name", () => {
    expect(planDefaults("Growth", ["AI-Coaching", "l&d library", "unknown"])).toEqual(["AI Coaching", "L&D Library"]);
    expect(planDefaults("Standard")).toEqual([...PLAN_ENTITLEMENTS.Standard]);
    expect(planDefaults("Scale", [])).toBeNull();
    expect(renewalFor("Free Trial", new Date(2026, 10, 23, 12))).toBe("Trial ends 23 Dec 2026");
    expect(renewalFor("Growth", new Date(), "monthly")).toBe("Monthly");
  });
});

describe("Provisioning a tenant", () => {
  it("sets a future renewal, a real audit time and the actor's avatar", async () => {
    const record = await provisionTenant({ ...draft, plan: "Enterprise Plus" }, "Alex Root");
    expect(record.renewal).toBe(renewalFor("Enterprise Plus"));
    expect(renewalFor("Pilot / Trial", new Date(2026, 10, 23, 12))).toBe("Trial ends 23 Dec 2026");
    expect(renewalFor("Standard")).toBe("Monthly");
    const audit = listAuditEvents()[0]!;
    expect(audit.at).not.toBe("15 Nov 2026, 3:32 PM");
    expect(audit.adminAvatar).toBe(getMockUser("user-alex").avatarUrl);
  });

  it("becomes Active once provisioning time has passed and its admin has activated", async () => {
    const record = await provisionTenant(draft, "Alex Root");
    expect(record.status).toBe("Provisioning");
    await activateAdmin(record.setup.code);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + (PROVISIONING_SECONDS + 1) * 1000);
    expect(tenantForOrganisation("org-acme")!.status).toBe("Active");
    expect(listAuditEvents()[0]!.summary).toBe("Provisioning completed: Acme Logistics is active");
  });

  it("creates the organisation and its first HR Admin", async () => {
    await provisionTenant(draft, "Alex Root");
    expect(allOrganisations().some((o) => o.id === "org-acme" && o.name === "Acme Logistics")).toBe(true);
    expect(getMockUser("user-acme-admin")).toMatchObject({
      name: "Ngozi Eze",
      portal: "organisation_admin",
      organisationId: "org-acme",
    });
    await expect(provisionTenant({ ...draft, slug: "acme" }, "Alex Root")).rejects.toThrow(/already in use/);
    await expect(provisionTenant({ ...draft, slug: "ths" }, "Alex Root")).rejects.toThrow(/already in use/);
    await expect(provisionTenant({ ...draft, slug: "acme-2" }, "Alex Root")).rejects.toThrow(/already has a BICMAS account/);
  });

  it("lets the first admin sign in to the new workspace once it is active", async () => {
    const record = await provisionTenant(draft, "Alex Root");
    await activateAdmin(record.setup.code);
    const user = userEvent.setup();
    const { unmount } = render(<WorkspaceSelectionView />);
    const card = await screen.findByRole("button", { name: /Acme Logistics/ });
    expect(within(card).getByText("Provisioning…")).toBeTruthy();
    await user.click(card);
    expect(session.setUserId).not.toHaveBeenCalled();
    unmount();

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + (PROVISIONING_SECONDS + 1) * 1000);
    render(<WorkspaceSelectionView />);
    await user.click(await screen.findByRole("button", { name: /Acme Logistics/ }));
    expect(session.setUserId).toHaveBeenCalledWith("user-acme-admin");
    expect(push).toHaveBeenCalledWith("/org");
  });
});
