import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveSecuritySettings } from "@/features/authentication/components/live-security-settings";
import { findEndpoint } from "@/lib/bcms-api/passthrough";

import { fakeBcms, refuse } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/settings/security", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

const CODES = ["AB2C-DE3F-GH4J", "KL5M-NP6Q-RS7T", "UV8W-XY9Z-A2B3", "C4D5-E6F7-G8H9", "J2K3-L4M5-N6P7", "Q8R9-S2T3-U4V5", "W6X7-Y8Z9-A3B4", "C5D6-E7F8-G9H2", "J3K4-L5M6-N7P8", "Q9R2-S3T4-U5V6"];

describe("Backup codes in Security Settings", () => {
  it("lets the backup code endpoints through for the signed-in person", () => {
    expect(findEndpoint("GET", "auth/mfa/backup-codes")).not.toBeNull();
    expect(findEndpoint("POST", "auth/mfa/backup-codes")).not.toBeNull();
    expect(findEndpoint("POST", "auth/mfa/verify")).toBeNull();
  });

  it("says when there are none yet, and makes ten with the password, shown once", async () => {
    const bcms = fakeBcms({
      "GET /auth/mfa/backup-codes": { total: 0, remaining: 0, createdAt: null },
      "POST /auth/mfa/backup-codes": { codes: CODES, createdAt: "2026-12-26T09:00:00.000Z" },
    });
    render(<LiveSecuritySettings />);
    expect(await screen.findByText("You have no backup codes yet.")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Your password"), "s3cret");
    await userEvent.click(screen.getByRole("button", { name: "Make Backup Codes" }));
    await waitFor(() => expect(bcms.sent("POST", "/auth/mfa/backup-codes")[0]?.body).toEqual({ password: "s3cret" }));
    const shown = await screen.findByRole("list", { name: "Your new backup codes" });
    expect(within(shown).getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByText(/10 of 10 codes left/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "I've saved them" }));
    expect(screen.queryByRole("list", { name: "Your new backup codes" })).toBeNull();
    expect(screen.getByRole("button", { name: "Make New Codes" })).toBeTruthy();
  });

  it("shows how many are left, and BCMS's refusal of a wrong password", async () => {
    fakeBcms({
      "GET /auth/mfa/backup-codes": { total: 10, remaining: 2, createdAt: "2026-11-01T09:00:00.000Z" },
      "POST /auth/mfa/backup-codes": refuse(400, "INVALID_PASSWORD", "That password is not right"),
    });
    render(<LiveSecuritySettings />);
    expect(await screen.findByText(/2 of 10 codes left, made 1 Nov 2026\. Make new ones soon\./)).toBeTruthy();
    expect(screen.getByText("Making new codes stops the old ones working.")).toBeTruthy();
    await userEvent.type(screen.getByLabelText("Your password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Make New Codes" }));
    await waitFor(() => expect((screen.getByLabelText("Your password") as HTMLInputElement).value).toBe(""));
    expect(screen.queryByRole("list", { name: "Your new backup codes" })).toBeNull();
  });
});
