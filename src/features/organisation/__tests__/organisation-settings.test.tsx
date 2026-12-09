import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMockUser } from "@/config/mock-users";
import { listTickets, resetPlatform } from "@/features/platform/services/mock-platform";

import { OrganisationSettingsView } from "../components/organisation-settings-view";
import { getOrganisationSettings, readLogo, resetOrgSettings, saveOrganisationSettings, SettingsError, type SettingsInput } from "../services/org-settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/settings/organisation", useSearchParams: () => new URLSearchParams() }));

const session = vi.hoisted(() => ({ userId: "user-sarah" }));
vi.mock("@/stores/session-store", async () => {
  const { getMockUser: user } = await import("@/config/mock-users");
  const state = () => ({ user: user(session.userId), userId: session.userId });
  return {
    useSessionStore: Object.assign(<T,>(selector: (s: ReturnType<typeof state>) => T) => selector(state()), {
      persist: { onFinishHydration: () => () => {}, hasHydrated: () => true },
      getState: state,
    }),
  };
});

const sarah = getMockUser("user-sarah");
const PNG = "data:image/png;base64,iVBORw0KGgo=";

function input(overrides: Partial<SettingsInput> = {}): SettingsInput {
  const { legalName, adminEmail, logo, primaryColor, accentColor, profileVerification, skillAddition } = getOrganisationSettings("org-gec");
  return { legalName, adminEmail, logo, primaryColor, accentColor, profileVerification, skillAddition, ...overrides };
}

beforeEach(() => {
  session.userId = "user-sarah";
  window.sessionStorage.clear();
  resetOrgSettings();
  resetPlatform();
});

describe("Organisation settings service", () => {
  it("starts from the organisation and its HR Admin", () => {
    expect(getOrganisationSettings("org-gec")).toMatchObject({
      legalName: "Global Enterprise Corp",
      adminEmail: sarah.email,
      logo: null,
      primaryColor: "#102B4E",
      accentColor: "#72C900",
      profileVerification: "manager_only",
      skillAddition: "auto_approve",
      updatedAt: null,
    });
  });

  it("saves for the HR Admin and records who saved", async () => {
    await saveOrganisationSettings(sarah, input({ legalName: " Global Enterprise Corporation ", adminEmail: "IT@GEC.example", primaryColor: "#0a1b2c", logo: PNG, skillAddition: "hr_admin" }));
    expect(getOrganisationSettings("org-gec")).toMatchObject({
      legalName: "Global Enterprise Corporation",
      adminEmail: "it@gec.example",
      primaryColor: "#0A1B2C",
      logo: PNG,
      skillAddition: "hr_admin",
      updatedBy: "Sarah Jenkins",
    });
  });

  it("refuses other portals and bad values", async () => {
    await expect(saveOrganisationSettings(getMockUser("user-michael"), input())).rejects.toThrow("Only the HR Admin");
    const error = await saveOrganisationSettings(sarah, input({ legalName: "A", adminEmail: "nope", accentColor: "green", logo: "data:text/html;base64,PGI+" })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SettingsError);
    expect(Object.keys((error as SettingsError).fields).sort()).toEqual(["accentColor", "adminEmail", "legalName", "logo"]);
    expect(getOrganisationSettings("org-gec").updatedAt).toBeNull();
  });

  it("accepts only small PNG or SVG logos", async () => {
    await expect(readLogo(new File(["x"], "logo.jpg", { type: "image/jpeg" }))).rejects.toThrow("PNG or SVG");
    await expect(readLogo(new File([new Uint8Array(600 * 1024)], "big.png", { type: "image/png" }))).rejects.toThrow("512 KB");
    expect(await readLogo(new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }))).toMatch(/^data:image\/svg\+xml;base64,/);
  });
});

describe("Organisation Settings page", () => {
  it("shows the tenant, subscription and usage", async () => {
    render(<OrganisationSettingsView />);
    expect(await screen.findByRole("heading", { name: "Organisation Settings" })).toBeTruthy();
    expect((screen.getByLabelText("Legal Entity Name") as HTMLInputElement).value).toBe("Global Enterprise Corp");
    expect((screen.getByLabelText("Tenant ID") as HTMLInputElement).value).toBe("GEC-8821-X9");
    expect(screen.getByText("BCMS Enterprise Plus")).toBeTruthy();
    expect(screen.getByText("Annual")).toBeTruthy();
    expect(screen.getByText("2,450 / 5,000")).toBeTruthy();
    expect(screen.getByText("12.4 GB / 100 GB")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save Global Settings" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("saves edits, branding and workflows together", async () => {
    const user = userEvent.setup();
    render(<OrganisationSettingsView />);
    const name = await screen.findByLabelText("Legal Entity Name");
    await user.clear(name);
    await user.type(name, "GEC Holdings");
    const accent = screen.getByLabelText("Accent Color");
    await user.clear(accent);
    await user.type(accent, "#00AA55");
    await user.upload(screen.getByTestId("logo-input"), new File(["<svg/>"], "logo.svg", { type: "image/svg+xml" }));
    expect(await screen.findByAltText("Organisation logo")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Configure Flows" }));
    const dialog = await screen.findByRole("dialog");
    await user.selectOptions(within(dialog).getByLabelText("Profile Verification"), "manager_and_hr");
    await user.click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(screen.getByText("Manager + HR")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Save Global Settings" }));
    await waitFor(() => expect(getOrganisationSettings("org-gec").updatedBy).toBe("Sarah Jenkins"));
    expect(getOrganisationSettings("org-gec")).toMatchObject({ legalName: "GEC Holdings", accentColor: "#00AA55", profileVerification: "manager_and_hr" });
    expect(getOrganisationSettings("org-gec").logo).toMatch(/^data:image\/svg\+xml/);
    expect((await screen.findByRole("button", { name: "Save Global Settings" }) as HTMLButtonElement).disabled).toBe(true);
  }, 20_000);

  it("shows field errors and keeps the saved settings", async () => {
    const user = userEvent.setup();
    render(<OrganisationSettingsView />);
    const email = await screen.findByLabelText("Admin Contact Email");
    await user.clear(email);
    await user.type(email, "not-an-email");
    await user.click(screen.getByRole("button", { name: "Save Global Settings" }));
    expect(await screen.findByText("Enter a valid email address.")).toBeTruthy();
    expect(getOrganisationSettings("org-gec").adminEmail).toBe(sarah.email);
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect((screen.getByLabelText("Admin Contact Email") as HTMLInputElement).value).toBe(sarah.email);
  });

  it("sends a support request to BICMAS", async () => {
    const user = userEvent.setup();
    render(<OrganisationSettingsView />);
    await user.click(await screen.findByRole("button", { name: "Contact BICMAS Success" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("What do you need help with?"), "Configure Workday HCM sync");
    await user.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(listTickets()[0]).toMatchObject({ category: "Configure Workday HCM sync", tenantId: "gec", status: "Open" }));
  });

  it("is only for the HR Admin", async () => {
    session.userId = "user-michael";
    render(<OrganisationSettingsView />);
    expect(await screen.findByText("Organisation Settings are available to the HR Admin.")).toBeTruthy();
  });
});
