import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMockUser } from "@/config/mock-users";
import { ProfileReviewView } from "@/features/roles/components/profile-review-view";
import {
  canApproveSkillsProfiles,
  createRole,
  getRole,
  profileReviewBlocker,
  reviewSkillsProfile,
  saveProfileDraft,
} from "@/features/roles/services/mock-roles";
import type { MockUser } from "@/types/user";

// HRBPs and line managers build and submit skills profiles; only the HR Admin approves them.

const push = vi.fn();
let currentUser: MockUser | null = getMockUser("user-sarah");

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/roles" }));
vi.mock("@/features/talent/use-hydrated-user", () => ({ useHydratedUser: () => currentUser }));
vi.mock("@/lib/mock/delay", () => ({ mockLatency: () => Promise.resolve() }));
/** Extra people added to the organisation for a test, such as a second HR Admin. */
let extraUsers: MockUser[] = [];
vi.mock("@/config/mock-users", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/config/mock-users")>();
  return { ...actual, allUsers: () => [...actual.allUsers(), ...extraUsers] };
});

const HR_ADMIN = getMockUser("user-sarah");
const HRBP = getMockUser("user-priya");
const MANAGER = getMockUser("user-michael");
const as = (user: MockUser) => ({ id: user.id, portal: user.portal, organisationId: user.organisationId });
const SECOND_HR_ADMIN: MockUser = { ...HR_ADMIN, id: "user-second-admin", name: "Kwame Asante", email: "kwame@gec.example" };

async function submittedRole(by: MockUser) {
  const role = await createRole({ title: "Data Analyst", departmentId: "it", departmentName: "IT", overview: "Analyses data." });
  return (await saveProfileDraft(role.id, { title: role.title, overview: role.overview }, by.id))!;
}

beforeEach(() => {
  push.mockReset();
  currentUser = HR_ADMIN;
  extraUsers = [];
});

describe("who approves skills profiles", () => {
  it("is the HR Admin portal only", () => {
    expect(canApproveSkillsProfiles("organisation_admin")).toBe(true);
    for (const portal of ["hr_ld_admin", "line_manager", "employee", "platform_super_admin"] as const) {
      expect(canApproveSkillsProfiles(portal)).toBe(false);
    }
  });

  it("lets the HR Admin approve a profile an HRBP submitted, which publishes it", async () => {
    const role = await submittedRole(HRBP);
    expect(role.submittedBy).toBe(HRBP.id);
    expect((await reviewSkillsProfile(role.id, "approve", as(HR_ADMIN))).status).toBe("published");
  });

  it("lets the HR Admin request changes", async () => {
    const role = await submittedRole(MANAGER);
    expect((await reviewSkillsProfile(role.id, "request_changes", as(HR_ADMIN))).status).toBe("changes_requested");
  });

  it("refuses HRBPs and line managers, and leaves the profile awaiting review", async () => {
    const role = await submittedRole(HRBP);
    await expect(reviewSkillsProfile(role.id, "approve", as(HRBP))).rejects.toThrow(/Only the HR Admin/);
    await expect(reviewSkillsProfile(role.id, "approve", as(MANAGER))).rejects.toThrow(/Only the HR Admin/);
    expect((await getRole(role.id))!.status).toBe("awaiting_review");
  });

  it("refuses an HR Admin approving a profile they submitted when another HR Admin can review it", async () => {
    extraUsers = [SECOND_HR_ADMIN];
    const role = await submittedRole(HR_ADMIN);
    await expect(reviewSkillsProfile(role.id, "approve", as(HR_ADMIN))).rejects.toThrow(/Another HR Admin/);
    const approved = await reviewSkillsProfile(role.id, "approve", as(SECOND_HR_ADMIN));
    expect(approved.selfApproved).toBe(false);
    expect(approved.profileVersions[0]).toMatchObject({ status: "published", changedBy: "Kwame Asante", summary: "Approved and published." });
  });

  it("lets the only HR Admin approve their own submission, recorded as self-approved", async () => {
    const role = await submittedRole(HR_ADMIN);
    const approved = await reviewSkillsProfile(role.id, "approve", as(HR_ADMIN));
    expect(approved.status).toBe("published");
    expect(approved.selfApproved).toBe(true);
    expect(approved.profileVersions[0]!.summary).toMatch(/Self-approved/);
  });

  it("refuses a profile that is not awaiting review", async () => {
    const role = await submittedRole(HRBP);
    await reviewSkillsProfile(role.id, "approve", as(HR_ADMIN));
    await expect(reviewSkillsProfile(role.id, "request_changes", as(HR_ADMIN))).rejects.toThrow(/not awaiting review/);
    expect(profileReviewBlocker({ status: "draft" }, as(HR_ADMIN))).toMatch(/not awaiting review/);
  });
});

describe("Review Skills Profile page", () => {
  it("gives the HR Admin the decision form and publishes on approve", async () => {
    const role = await submittedRole(HRBP);
    render(<ProfileReviewView role={role} />);
    await userEvent.click(screen.getByRole("button", { name: "Submit decision" }));
    expect((await getRole(role.id))!.status).toBe("published");
    expect(push).toHaveBeenCalledWith(`/roles/${role.id}`);
  });

  it("shows HRBPs that the profile awaits the HR Admin, with no decision form", async () => {
    currentUser = HRBP;
    const role = await submittedRole(HRBP);
    render(<ProfileReviewView role={role} />);
    expect(screen.getByText("Submitted and awaiting approval by the HR Admin.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit decision" })).toBeNull();
  });

  it("shows line managers the same read-only view", async () => {
    currentUser = MANAGER;
    const role = await submittedRole(HRBP);
    render(<ProfileReviewView role={role} />);
    expect(screen.queryByLabelText("Decision")).toBeNull();
  });

  it("tells an HR Admin who submitted the profile that another HR Admin must review it", async () => {
    extraUsers = [SECOND_HR_ADMIN];
    const role = await submittedRole(HR_ADMIN);
    render(<ProfileReviewView role={role} />);
    expect(screen.getByText("Another HR Admin must review a profile you submitted.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit decision" })).toBeNull();
  });

  it("lets the only HR Admin review their own submission, with a self-approval note", async () => {
    const role = await submittedRole(HR_ADMIN);
    render(<ProfileReviewView role={role} />);
    expect(screen.getByRole("note").textContent).toMatch(/recorded as self-approved/);
    await userEvent.click(screen.getByRole("button", { name: "Submit decision" }));
    expect((await getRole(role.id))!.selfApproved).toBe(true);
  });
});
