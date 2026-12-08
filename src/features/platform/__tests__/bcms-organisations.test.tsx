import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BcmsOrganisation } from "@/lib/bcms-api";

import { BcmsOrganisations } from "../components/bcms-organisations";
import { draftBaseline, draftChanges, organisationPatch } from "../services/bcms-organisations";

const GLOBEX: BcmsOrganisation = {
  id: "org_9",
  name: "Globex",
  slug: "globex",
  subscriptionTier: "STANDARD",
  status: "active",
  isActive: true,
  features: ["reports", "sso_beta"],
  admin: { name: "Gary", email: "old@globex.com" },
};
const TIERS = [
  { id: "t1", name: "Standard", code: "STANDARD", features: [] },
  { id: "t2", name: "Enterprise Plus", code: "ENTERPRISE_PLUS", features: [] },
];

afterEach(() => vi.unstubAllGlobals());

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function bcms(onPatch: (body: unknown) => Response) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") return onPatch(JSON.parse(String(init.body)));
    if (url === "/api/bcms/organisations/subscription-tiers") return reply({ tiers: TIERS });
    if (url === "/api/bcms/organisations/org_9") return reply({ organisation: GLOBEX });
    return reply({ organisations: [GLOBEX] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("The changed fields", () => {
  const unchanged = { name: "Globex", subscriptionTier: "STANDARD", features: ["sso_beta", "reports"], adminName: "Gary", adminEmail: "old@globex.com" };

  it("are nothing when nothing changed", () => {
    expect(organisationPatch(GLOBEX, unchanged)).toBeNull();
    expect(organisationPatch(GLOBEX, { ...unchanged, adminEmail: " OLD@globex.com " })).toBeNull();
  });

  it("are only what differs, admin fields one by one", () => {
    expect(organisationPatch(GLOBEX, { ...unchanged, subscriptionTier: "ENTERPRISE_PLUS", adminEmail: "gary@globex.com" })).toEqual({
      subscriptionTier: "ENTERPRISE_PLUS",
      admin: { email: "gary@globex.com" },
    });
    expect(organisationPatch(GLOBEX, { ...unchanged, name: "Globex Corp", features: ["reports", "ai_coaching", "sso_beta"] })).toEqual({
      name: "Globex Corp",
      features: ["reports", "ai_coaching", "sso_beta"],
    });
  });
});

describe("The backend team's PATCH examples", () => {
  it("1. a draft: only the tier and the admin's email", () => {
    const draft: BcmsOrganisation = { ...GLOBEX, id: "d1", name: "Globex Ltd", subscriptionTier: "PILOT_TRIAL", status: "draft", isActive: null, admin: { name: "Gary Globex", email: null } };
    const form = { name: "Globex Ltd", slug: "globex", subscriptionTier: "ENTERPRISE_PLUS", admin: { name: "Gary Globex", email: "gary@globex.com" } };
    expect(draftChanges(draftBaseline(draft), form)).toEqual({ subscriptionTier: "ENTERPRISE_PLUS", admin: { email: "gary@globex.com" } });
    expect(draftChanges(draftBaseline(draft), { name: "Globex Ltd", slug: "globex", subscriptionTier: "PILOT_TRIAL", admin: { name: "Gary Globex" } })).toBeNull();
  });

  it("2. an active organisation: the name and features", () => {
    const acme: BcmsOrganisation = { ...GLOBEX, id: "o1", name: "Acme Corp", features: ["ld_library", "assessments", "reports"] };
    expect(
      organisationPatch(acme, {
        name: "Acme Corporation",
        subscriptionTier: acme.subscriptionTier!,
        features: ["ld_library", "assessments", "reports", "multi_bu"],
        adminName: "Gary",
        adminEmail: "old@globex.com",
      }),
    ).toEqual({ name: "Acme Corporation", features: ["ld_library", "assessments", "reports", "multi_bu"] });
  });
});

describe("Editing an organisation", () => {
  it("sends only the tier and admin email when those are changed", async () => {
    const fetchMock = bcms(() => reply({ organisation: { ...GLOBEX, subscriptionTier: "ENTERPRISE_PLUS", admin: { name: "Gary", email: "gary@globex.com" } } }));
    const user = userEvent.setup();
    render(<BcmsOrganisations />);
    await user.click(await screen.findByRole("button", { name: "Edit Globex" }));
    const dialog = await screen.findByRole("dialog");
    const save = within(dialog).getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    await waitFor(() => expect(within(dialog).getByRole("option", { name: "Enterprise Plus" })).toBeTruthy());
    await user.selectOptions(within(dialog).getByLabelText("Subscription tier"), "ENTERPRISE_PLUS");
    const email = within(dialog).getByLabelText("First admin email");
    await user.clear(email);
    await user.type(email, "gary@globex.com");
    // The feature this app does not know is kept.
    expect(within(dialog).getByText("Also kept: sso_beta")).toBeTruthy();
    await user.click(save);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(sent[0]).toBe("/api/bcms/organisations/org_9");
    expect(JSON.parse(String(sent[1]!.body))).toEqual({ subscriptionTier: "ENTERPRISE_PLUS", admin: { email: "gary@globex.com" } });
  });

  it("shows BCMS's field problems and keeps the dialog open", async () => {
    bcms(() => reply({ error: { code: "EMAIL_TAKEN", message: "That email has an account", fields: { "admin.email": "Already used" } } }, 409));
    const user = userEvent.setup();
    render(<BcmsOrganisations />);
    await user.click(await screen.findByRole("button", { name: "Edit Globex" }));
    const dialog = await screen.findByRole("dialog");
    const email = within(dialog).getByLabelText("First admin email");
    await user.clear(email);
    await user.type(email, "taken@globex.com");
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(within(dialog).getByText("Already used")).toBeTruthy());
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("loads the organisation from BCMS before editing", async () => {
    const fetchMock = bcms(() => reply({}));
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/api/bcms/organisations/subscription-tiers") return reply({ tiers: TIERS });
      // BCMS has a newer name than the list row.
      if (url === "/api/bcms/organisations/org_9") return reply({ organisation: { ...GLOBEX, name: "Globex International" } });
      return reply({ organisations: [GLOBEX] });
    });
    const user = userEvent.setup();
    render(<BcmsOrganisations />);
    await user.click(await screen.findByRole("button", { name: "Edit Globex" }));
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByLabelText("Organisation name") as HTMLInputElement).value).toBe("Globex International");
    expect(fetchMock).toHaveBeenCalledWith("/api/bcms/organisations/org_9", expect.anything());
  });

  it("sends the name and features in the app's feature order", async () => {
    const acme = { ...GLOBEX, id: "o1", name: "Acme Corp", slug: "acme", features: ["ld_library", "assessments", "reports"] };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") return reply({ organisation: { ...acme, ...JSON.parse(String(init.body)) } });
      if (url === "/api/bcms/organisations/subscription-tiers") return reply({ tiers: TIERS });
      if (url === "/api/bcms/organisations/o1") return reply({ organisation: acme });
      return reply({ organisations: [acme] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<BcmsOrganisations />);
    await user.click(await screen.findByRole("button", { name: "Edit Acme Corp" }));
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByLabelText("Organisation name");
    await user.clear(name);
    await user.type(name, "Acme Corporation");
    await user.click(within(dialog).getByRole("checkbox", { name: /Multi-BU/ }));
    await user.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const sent = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(String(sent[1]!.body))).toEqual({ name: "Acme Corporation", features: ["ld_library", "assessments", "reports", "multi_bu"] });
  });

  it("3–4. suspends after confirming, and reactivates a suspended organisation", async () => {
    const suspended = { ...GLOBEX, id: "o2", name: "Initech", slug: "initech", status: "suspended", isActive: false };
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") return reply({ organisation: {} }); // a reply without the organisation still counts as saved
      if (url === "/api/bcms/organisations/subscription-tiers") return reply({ tiers: TIERS });
      return reply({ organisations: [GLOBEX, suspended] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    render(<BcmsOrganisations />);
    const patches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([url, init]) => [url, JSON.parse(String(init!.body))]);

    await user.click(await screen.findByRole("button", { name: "Suspend" }));
    const confirm = await screen.findByRole("dialog");
    expect(within(confirm).getByText("Suspend Globex?")).toBeTruthy();
    await user.click(within(confirm).getByRole("button", { name: "Suspend organisation" }));
    await waitFor(() => expect(patches()).toEqual([["/api/bcms/organisations/org_9", { isActive: false }]]));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getAllByRole("button", { name: "Reactivate" }).at(-1)!);
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reactivate" }));
    await waitFor(() => expect(patches()).toContainEqual(["/api/bcms/organisations/o2", { isActive: true }]));
  });

  it("6. searches BCMS as you type", async () => {
    const fetchMock = bcms(() => reply({}));
    const user = userEvent.setup();
    render(<BcmsOrganisations />);
    await screen.findByRole("button", { name: "Edit Globex" });
    await user.type(screen.getByLabelText("Search organisations"), "acme");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/bcms/organisations?search=acme", expect.anything()));
  });

  it("says why the list is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: { code: "SIGNED_OUT", message: "Sign in with BCMS to continue." } }, 401)));
    render(<BcmsOrganisations />);
    expect(await screen.findByText("Sign in with BCMS to continue.")).toBeTruthy();
  });
});

describe("Resending the first admin's invitation", () => {
  afterEach(() => vi.restoreAllMocks());

  const LINK = "https://bcmas-frontend.vercel.app/set-password?token=abc";

  function bcmsWithAdmins(admins: unknown[], resend: Response) {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return resend.clone();
      if (url === "/api/bcms/organisations/subscription-tiers") return reply({ tiers: TIERS });
      if (url === "/api/bcms/organisations/org_9") return reply({ organisation: { ...GLOBEX, admins } });
      return reply({ organisations: [GLOBEX] });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("resends to the admin still invited, and shows the link to copy when the email failed", async () => {
    const fetchMock = bcmsWithAdmins(
      [
        { id: "u0", name: "Old Admin", email: "old@globex.com", status: "active" },
        { id: "u1", name: "Gary", email: "gary@globex.com", status: "invited" },
      ],
      reply({ inviteSent: false, inviteUrl: LINK }),
    );
    const user = userEvent.setup();
    // userEvent.setup() puts in its own clipboard; watch that one.
    const writeText = vi.spyOn(navigator.clipboard, "writeText");
    render(<BcmsOrganisations />);

    await user.click(await screen.findByRole("button", { name: "Resend the admin invite for Globex" }));
    const dialog = await screen.findByRole("dialog");
    expect(fetchMock).toHaveBeenCalledWith("/api/bcms/organisations/org_9/admins/u1/resend-invite", expect.objectContaining({ method: "POST" }));
    expect(within(dialog).getByText(/BCMS could not email gary@globex.com/)).toBeTruthy();
    expect((within(dialog).getByLabelText("Set-password link") as HTMLInputElement).value).toBe(LINK);

    await user.click(within(dialog).getByRole("button", { name: "Copy invite link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
  });

  it("says so when every admin has already set a password", async () => {
    vi.spyOn(toast, "error");
    const fetchMock = bcmsWithAdmins([{ id: "u0", email: "old@globex.com", status: "active" }], reply({}));
    const user = userEvent.setup();
    render(<BcmsOrganisations />);
    await user.click(await screen.findByRole("button", { name: "Resend the admin invite for Globex" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Every admin of this organisation has already set a password."));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });
});
