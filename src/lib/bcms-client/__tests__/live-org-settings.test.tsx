import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveOrganisationSettings } from "@/features/organisation";
import { changesOf, fieldsOf, logoProblem, logoSrc, valuesOf, type BcmsOrgSettings, type BcmsSso } from "@/features/organisation/services/live-org-settings";
import { findEndpoint } from "@/lib/bcms-api/passthrough";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/settings/organisation", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

const settings = (o: Partial<BcmsOrgSettings> = {}): BcmsOrgSettings => ({
  legalName: "Acme Ltd",
  reference: "ORG-0042",
  slug: "acme",
  adminEmail: "admin@acme.example",
  logoUrl: null,
  primaryColour: "#1D3A8A",
  accentColour: null,
  profileVerification: "approval_required",
  skillAddition: "library_or_custom",
  ...o,
});

const sso = (o: Partial<BcmsSso["microsoft"]> = {}, mfaRequired = false): BcmsSso => ({
  microsoft: { enabled: false, tenantId: null, available: true, redirectUri: "https://api.example/api/v1/auth/microsoft/callback", ...o },
  mfaRequired,
});

/** PUT /org/settings answers with the settings changed. */
const saving = (base: BcmsOrgSettings) => (call: Call) => ({ settings: { ...base, ...(call.body as object) } });

const save = () => screen.getByRole("button", { name: "Save Global Settings" });

describe("organisation settings helpers", () => {
  it("reads BCMS settings into the form, with the default colours when none are set", () => {
    expect(valuesOf(settings({ adminEmail: null, logoUrl: "/api/v1/tenants/acme/logo?v=1" }))).toEqual({
      legalName: "Acme Ltd",
      adminEmail: "",
      logo: "/api/bcms/v1/tenants/acme/logo?v=1",
      primaryColor: "#1D3A8A",
      accentColor: "#72C900",
      profileVerification: "approval_required",
      skillAddition: "library_or_custom",
      industry: "",
      country: "",
    });
    expect(valuesOf(settings({ industry: "Manufacturing", country: "NG", countryName: "Nigeria" }))).toMatchObject({ industry: "Manufacturing", country: "NG" });
    expect(logoSrc(null)).toBeNull();
  });

  it("sends the industry and country only when they changed, blank as none", () => {
    const saved = valuesOf(settings({ industry: "Manufacturing", country: "NG" }));
    expect(changesOf(saved, { ...saved, industry: " Retail ", country: "GB" })).toEqual({ industry: "Retail", country: "GB" });
    expect(changesOf(saved, { ...saved, industry: "", country: "" })).toEqual({ industry: null, country: null });
    expect(fieldsOf({ country: "Use a 2-letter country code, like NG or GB" })).toEqual({ country: "Use a 2-letter country code, like NG or GB" });
  });

  it("sends only what changed, by BCMS's names", () => {
    const saved = valuesOf(settings());
    expect(changesOf(saved, saved)).toEqual({});
    expect(changesOf(saved, { ...saved, legalName: " Acme Group ", adminEmail: "", accentColor: "#00AA00", skillAddition: "library_only" })).toEqual({
      legalName: "Acme Group",
      adminEmail: null,
      accentColour: "#00AA00",
      skillAddition: "library_only",
    });
    expect(changesOf(saved, { ...saved, primaryColor: "#1d3a8a" })).toEqual({});
  });

  it("maps BCMS's problems onto the form and checks logos", () => {
    expect(fieldsOf({ primaryColour: "Use a colour like #1d3a8a", legalName: "Required", other: "x" })).toEqual({ primaryColor: "Use a colour like #1d3a8a", legalName: "Required" });
    expect(logoProblem(new File(["x"], "logo.gif", { type: "image/gif" }))).toBe("Use a PNG, JPEG, SVG or WebP image.");
    expect(logoProblem(new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png", { type: "image/png" }))).toBe("The logo must be 2 MB or smaller.");
    expect(logoProblem(new File(["x"], "logo.webp", { type: "image/webp" }))).toBeNull();
  });

  it("lets the logo through without signing in, and only for a slug", () => {
    expect(findEndpoint("GET", "tenants/acme/logo")?.open).toBe(true);
    expect(findEndpoint("GET", "tenants/Acme Ltd/logo")).toBeNull();
    expect(findEndpoint("PUT", "org/settings/logo")?.kind).toBe("upload");
  });
});

describe("LiveOrganisationSettings", () => {
  it("shows BCMS's settings", async () => {
    fakeBcms({ "GET /org/settings": { settings: settings({ logoUrl: "/api/v1/tenants/acme/logo?v=7" }) }, "GET /org/sso": { settings: sso({ enabled: true, tenantId: "72f988bf-86f1-41af-91ab-2d7cd011db47" }) } });
    render(<LiveOrganisationSettings />);

    expect(((await screen.findByLabelText("Legal Entity Name")) as HTMLInputElement).value).toBe("Acme Ltd");
    expect((screen.getByLabelText("Tenant ID") as HTMLInputElement).value).toBe("ORG-0042");
    expect((screen.getByLabelText("Accent Color") as HTMLInputElement).value).toBe("#72C900");
    expect(screen.getByText("Approval Required")).toBeTruthy();
    expect(screen.getByText("Library or Custom")).toBeTruthy();
    expect(screen.getByAltText("Organisation logo").getAttribute("src")).toBe("/api/bcms/v1/tenants/acme/logo?v=7");
    expect(screen.getByText("Microsoft Entra").parentElement!.textContent).toContain("Connected");
    expect(screen.queryByText("Contact BICMAS Success")).toBeNull();
    expect((save() as HTMLButtonElement).disabled).toBe(true);
  });

  it("sets the industry and country shown on the overview", async () => {
    const base = settings({ industry: "Manufacturing", country: null });
    const bcms = fakeBcms({ "GET /org/settings": { settings: base }, "GET /org/sso": { settings: sso() }, "PUT /org/settings": saving(base) });
    render(<LiveOrganisationSettings />);
    expect(((await screen.findByLabelText("Industry")) as HTMLInputElement).value).toBe("Manufacturing");
    const country = screen.getByLabelText("Country") as HTMLSelectElement;
    expect(country.value).toBe("");
    expect(within(country).getByRole("option", { name: "Nigeria" })).toBeTruthy();
    await userEvent.selectOptions(country, "NG");
    await userEvent.click(save());
    await waitFor(() => expect(bcms.sent("PUT", "/org/settings")[0]?.body).toEqual({ country: "NG" }));
  });

  it("saves only the settings that changed", async () => {
    const base = settings();
    const bcms = fakeBcms({ "GET /org/settings": { settings: base }, "GET /org/sso": { settings: sso() }, "PUT /org/settings": saving(base) });
    render(<LiveOrganisationSettings />);
    const name = await screen.findByLabelText("Legal Entity Name");
    await userEvent.clear(name);
    await userEvent.type(name, "Acme Group");
    fireEvent.change(screen.getByLabelText("Primary Color"), { target: { value: "#0A1B2C" } });
    await userEvent.click(save());

    await waitFor(() => expect(bcms.sent("PUT", "/org/settings")).toHaveLength(1));
    expect(bcms.sent("PUT", "/org/settings")[0]!.body).toEqual({ legalName: "Acme Group", primaryColour: "#0A1B2C" });
    expect(bcms.sent("PUT", "/org/settings/logo")).toHaveLength(0);
    await waitFor(() => expect((save() as HTMLButtonElement).disabled).toBe(true));
    expect((screen.getByLabelText("Legal Entity Name") as HTMLInputElement).value).toBe("Acme Group");
  });

  it("shows BCMS's problem on the field", async () => {
    fakeBcms({
      "GET /org/settings": { settings: settings() },
      "GET /org/sso": { settings: sso() },
      "PUT /org/settings": refuse(400, "VALIDATION_ERROR", "Request validation failed", [{ location: "body", path: "adminEmail", message: "Enter a valid email address" }]),
    });
    render(<LiveOrganisationSettings />);
    const email = await screen.findByLabelText("Admin Contact Email");
    await userEvent.clear(email);
    await userEvent.type(email, "not-an-email");
    await userEvent.click(save());
    expect(await screen.findByText("Enter a valid email address")).toBeTruthy();
    expect((screen.getByLabelText("Admin Contact Email") as HTMLInputElement).value).toBe("not-an-email");
  });

  it("changes the approval rules", async () => {
    const base = settings();
    const bcms = fakeBcms({ "GET /org/settings": { settings: base }, "GET /org/sso": { settings: sso() }, "PUT /org/settings": saving(base) });
    render(<LiveOrganisationSettings />);
    await userEvent.click(await screen.findByRole("button", { name: "Configure Flows" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.selectOptions(within(dialog).getByLabelText("Profile Verification"), "auto_publish");
    await userEvent.selectOptions(within(dialog).getByLabelText("New Skill Addition"), "library_only");
    await userEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(screen.getByText("Auto-Publish")).toBeTruthy();
    await userEvent.click(save());
    await waitFor(() => expect(bcms.sent("PUT", "/org/settings")[0]?.body).toEqual({ profileVerification: "auto_publish", skillAddition: "library_only" }));
  });

  it("uploads a new logo on save, and removes one", async () => {
    const base = settings();
    const withLogo = settings({ logoUrl: "/api/v1/tenants/acme/logo?v=2" });
    const bcms = fakeBcms({
      "GET /org/settings": { settings: base },
      "GET /org/sso": { settings: sso() },
      "PUT /org/settings/logo": { settings: withLogo },
      "DELETE /org/settings/logo": { settings: base },
    });
    render(<LiveOrganisationSettings />);
    const file = new File(["png"], "logo.png", { type: "image/png" });
    await userEvent.upload(await screen.findByTestId("logo-input"), file);
    expect((await screen.findByAltText("Organisation logo")).getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    await userEvent.click(save());

    await waitFor(() => expect(bcms.sent("PUT", "/org/settings/logo")).toHaveLength(1));
    expect((bcms.sent("PUT", "/org/settings/logo")[0]!.body as FormData).get("file")).toBe(file);
    expect(bcms.sent("PUT", "/org/settings")).toHaveLength(0);
    await waitFor(() => expect(screen.getByAltText("Organisation logo").getAttribute("src")).toBe("/api/bcms/v1/tenants/acme/logo?v=2"));

    await userEvent.click(screen.getByRole("button", { name: /Remove logo/ }));
    await userEvent.click(save());
    await waitFor(() => expect(bcms.sent("DELETE", "/org/settings/logo")).toHaveLength(1));
  });

  it("refuses a logo BCMS would not take", async () => {
    const bcms = fakeBcms({ "GET /org/settings": { settings: settings() }, "GET /org/sso": { settings: sso() } });
    render(<LiveOrganisationSettings />);
    await userEvent.upload(await screen.findByTestId("logo-input"), new File(["gif"], "logo.gif", { type: "image/gif" }), { applyAccept: false });
    expect(await screen.findByText("Use a PNG, JPEG, SVG or WebP image.")).toBeTruthy();
    expect((save() as HTMLButtonElement).disabled).toBe(true);
    expect(bcms.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("turns on Microsoft sign-in and the sign-in code", async () => {
    const bcms = fakeBcms({
      "GET /org/settings": { settings: settings() },
      "GET /org/sso": { settings: sso() },
      "PUT /org/sso": (call: Call) => {
        const body = call.body as { microsoft: { enabled: boolean; tenantId: string | null }; mfaRequired: boolean };
        return { settings: sso(body.microsoft, body.mfaRequired) };
      },
    });
    render(<LiveOrganisationSettings />);
    expect((await screen.findByText("Microsoft Entra")).parentElement!.textContent).toContain("Not Configured");

    await userEvent.click(screen.getByRole("button", { name: "Configure Sign-in" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("switch", { name: "Allow sign-in with Microsoft" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByText("Enter your Microsoft tenant ID to turn on Microsoft sign-in.")).toBeTruthy();
    expect(bcms.sent("PUT", "/org/sso")).toHaveLength(0);

    await userEvent.type(within(dialog).getByLabelText("Microsoft tenant ID"), "72f988bf-86f1-41af-91ab-2d7cd011db47");
    await userEvent.click(within(dialog).getByRole("switch", { name: "Require a sign-in code" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(bcms.sent("PUT", "/org/sso")).toHaveLength(1));
    expect(bcms.sent("PUT", "/org/sso")[0]!.body).toEqual({ microsoft: { enabled: true, tenantId: "72f988bf-86f1-41af-91ab-2d7cd011db47" }, mfaRequired: true });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("Microsoft Entra").parentElement!.textContent).toContain("Connected");
  });

  it("shows BCMS's tenant ID problem in the sign-in dialog", async () => {
    fakeBcms({
      "GET /org/settings": { settings: settings() },
      "GET /org/sso": { settings: sso() },
      "PUT /org/sso": refuse(400, "VALIDATION_ERROR", "Request validation failed", [{ location: "body", path: "microsoft.tenantId", message: "The Microsoft tenant ID is a GUID" }]),
    });
    render(<LiveOrganisationSettings />);
    await userEvent.click(await screen.findByRole("button", { name: "Configure Sign-in" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Microsoft tenant ID"), "acme");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("The Microsoft tenant ID is a GUID")).toBeTruthy();
  });

  it("says when Microsoft sign-in is not set up on the server", async () => {
    fakeBcms({ "GET /org/settings": { settings: settings() }, "GET /org/sso": { settings: sso({ available: false }) } });
    render(<LiveOrganisationSettings />);
    await userEvent.click(await screen.findByRole("button", { name: "Configure Sign-in" }));
    expect(screen.getByText(/not set up on the BCMS server yet/)).toBeTruthy();
  });

  it("shows BCMS's refusal to anyone but an organisation admin", async () => {
    fakeBcms({ "GET /org/settings": refuse(403, "FORBIDDEN", "You do not have permission to do that"), "GET /org/sso": refuse(403, "FORBIDDEN", "You do not have permission to do that") });
    render(<LiveOrganisationSettings />);
    expect(await screen.findByText(/You do not have permission to do that/)).toBeTruthy();
  });
});
