import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { importOrgStructure, structureFrom } from "@/features/organisation/services/live-import";
import { LiveCareersView } from "@/features/recruitment/components/live-candidate-pages";
import { canMoveStage } from "@/features/recruitment/services/live-recruitment";
import { LiveProfileHistory, versionFrom, type BcmsProfileVersion } from "@/features/roles/components/live-profile-history";
import { findEndpoint } from "@/lib/bcms-api/passthrough";

import { fakeBcms, refuse } from "./fake-bcms";

vi.mock("next/navigation", () => ({
  usePathname: () => "/roles",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const ROLE = "3c4d5e6f-7081-4a92-8d1e-2f3a4b5c6d7e";
const V1 = "4d5e6f70-8192-4aa3-9e2f-3a4b5c6d7e8f";
const V2 = "5e6f7081-92a3-4ab4-8f3a-4b5c6d7e8f90";
const VAC = "6f708192-a3b4-4bc5-9a4b-5c6d7e8f9a01";

afterEach(() => {
  vi.unstubAllGlobals();
});

const version = (o: Partial<BcmsProfileVersion> = {}): BcmsProfileVersion => ({
  id: V1,
  version: 1,
  note: null,
  createdAt: "2026-12-01T09:00:00Z",
  createdBy: { id: "u1", name: "Priya Shah" },
  skillCount: 1,
  ...o,
});

describe("A role's profile versions from BCMS", () => {
  it("describes each published version", () => {
    expect(versionFrom(version())).toEqual({
      id: V1,
      version: "Version 1",
      status: "published",
      changedBy: "Priya Shah",
      changedAt: "1 Dec 2026",
      summary: "Published with 1 skill.",
    });
    expect(versionFrom(version({ note: "Added SQL", skillCount: 4, createdBy: null })).summary).toBe("Added SQL (4 skills)");
    expect(versionFrom(version({ createdBy: null })).changedBy).toBe("Unknown");
  });

  it("lists the versions and restores one as the draft", async () => {
    const bcms = fakeBcms({
      [`GET /job-roles/${ROLE}`]: { jobRole: { id: ROLE, title: "Data Analyst" } },
      [`GET /job-roles/${ROLE}/profile/versions`]: { versions: [version({ id: V2, version: 2, skillCount: 5 }), version()] },
      [`POST /job-roles/${ROLE}/profile/versions/${V1}/restore`]: { jobRole: { id: ROLE, title: "Data Analyst" } },
    });
    render(<LiveProfileHistory roleId={ROLE} />);
    expect(await screen.findByText("Version history for Data Analyst.")).toBeTruthy();
    expect(screen.getAllByText("Published with 5 skills.").length).toBeGreaterThan(0);
    await userEvent.click(screen.getAllByRole("button", { name: "Restore" })[1]!);
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/Restore Version 1 as the current draft/)).toBeTruthy();
    await userEvent.click(dialog.getByRole("button", { name: /Restore/ }));
    await waitFor(() => expect(bcms.sent("POST", `/job-roles/${ROLE}/profile/versions/${V1}/restore`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the dialog open when BCMS refuses", async () => {
    fakeBcms({
      [`GET /job-roles/${ROLE}`]: { jobRole: { id: ROLE, title: "Data Analyst" } },
      [`GET /job-roles/${ROLE}/profile/versions`]: { versions: [version()] },
      [`POST /job-roles/${ROLE}/profile/versions/${V1}/restore`]: refuse(409, "CONFLICT", "The profile is being reviewed"),
    });
    render(<LiveProfileHistory roleId={ROLE} />);
    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Restore/ }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("Importing the organisation structure into BCMS", () => {
  const csv = (text: string) => new File([text], "structure.csv", { type: "text/csv" });

  it("reads each department once, with its roles", () => {
    expect(
      structureFrom([
        { department_name: "Sales", role_title: "Sales Lead" },
        { department_name: "sales", role_title: "Sales Rep" },
        { department_name: "Finance", role_title: "" },
        { department_name: "", role_title: "Orphan" },
      ]),
    ).toEqual({
      departments: [{ name: "Sales" }, { name: "Finance" }],
      jobRoles: [
        { title: "Sales Lead", department: "Sales" },
        { title: "Sales Rep", department: "sales" },
      ],
    });
    expect(structureFrom([{ role_title: "Orphan" }])).toMatch(/no departments/);
  });

  it("sends the file's departments and roles, and says what was imported", async () => {
    const bcms = fakeBcms({
      "POST /org/import": { valid: true, departments: { created: 1, existing: 1 }, jobRoles: { created: 2, existing: 0 } },
    });
    const result = await importOrgStructure(csv("department_name,role_title\nSales,Sales Lead\nSales,Sales Rep\nFinance,\n"));
    expect(bcms.sent("POST", "/org/import")[0]!.body).toEqual({
      departments: [{ name: "Sales" }, { name: "Finance" }],
      jobRoles: [
        { title: "Sales Lead", department: "Sales" },
        { title: "Sales Rep", department: "Sales" },
      ],
    });
    expect(result.ok).toBe(true);
    expect(result.message).toBe("Imported 1 department and 2 roles (1 already there).");
    expect(result.record).toMatchObject({ fileName: "structure.csv", status: "completed" });
  });

  it("says which row BCMS refused", async () => {
    fakeBcms({
      "POST /org/import": refuse(422, "IMPORT_INVALID", "Nothing was imported", {
        errors: [{ sheet: "jobRoles", row: 2, field: "department", message: 'There is no department called "Ops"' }],
      }),
    });
    const result = await importOrgStructure(csv("department_name,role_title\nSales,Sales Lead\n"));
    expect(result.ok).toBe(false);
    expect(result.message).toBe('Nothing was imported. Row 2 of the roles: There is no department called "Ops"');
    expect(result.record.status).toBe("failed");
  });

  it("asks for .xlsx or .csv instead of the old .xls", async () => {
    const bcms = fakeBcms({});
    const result = await importOrgStructure(new File(["x"], "old.xls"));
    expect(result.message).toMatch(/\.xlsx or \.csv/);
    expect(bcms.calls).toHaveLength(0);
  });
});

describe("Moving candidates between stages", () => {
  it("offers stages only while the candidate is still in the process", () => {
    for (const status of ["new", "screening", "assessment", "interview", "offer"]) expect(canMoveStage({ bcmsStatus: status })).toBe(true);
    for (const status of ["hired", "rejected", "withdrawn", undefined]) expect(canMoveStage({ bcmsStatus: status })).toBe(false);
  });
});

describe("An organisation's careers page", () => {
  const careers = {
    organisation: { name: "Acme Foods", logoUrl: "/api/v1/tenants/acme/logo?v=3", primaryColour: null, accentColour: null },
    vacancies: [
      { id: VAC, title: "Field Sales Lead", location: "Lagos", employmentType: "full_time", workplace: null, salary: null, closingDate: "2999-01-31", department: "Sales", publishedAt: "2026-12-01T09:00:00Z" },
    ],
  };

  it("lists the open vacancies, each linking to its application", async () => {
    fakeBcms({ "GET /public/careers/acme": careers });
    const { container } = render(<LiveCareersView slug="acme" />);
    expect(await screen.findByText("Acme Foods")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Field Sales Lead/ });
    expect(link.getAttribute("href")).toBe(`/careers/acme/vacancies/${VAC}`);
    expect(link.textContent).toContain("Sales · Full-time");
    expect(link.textContent).toContain("Lagos");
    expect(container.querySelector("img")!.getAttribute("src")).toBe("/api/bcms/v1/tenants/acme/logo?v=3");
  });

  it("says when there are no open vacancies", async () => {
    fakeBcms({ "GET /public/careers/acme": { ...careers, organisation: { ...careers.organisation, logoUrl: null }, vacancies: [] } });
    const { container } = render(<LiveCareersView slug="acme" />);
    expect(await screen.findByText(/No open vacancies right now/)).toBeTruthy();
    expect(container.querySelector("img")).toBeNull();
  });

  it("says when BCMS has no careers page for the organisation", async () => {
    fakeBcms({ "GET /public/careers/nobody": refuse(404, "NOT_FOUND", "No careers page here") });
    render(<LiveCareersView slug="nobody" />);
    expect(await screen.findByRole("heading", { name: "Careers page not found" })).toBeTruthy();
    expect(screen.getByText("No careers page here")).toBeTruthy();
  });
});

describe("The pass-through for the extras", () => {
  it("allows the new endpoints, with the careers page open to anyone", () => {
    for (const [method, path] of [
      ["GET", `job-roles/${ROLE}/profile/versions`],
      ["POST", `job-roles/${ROLE}/profile/versions/${V1}/restore`],
      ["POST", "org/import"],
      ["POST", `applications/${VAC}/stage`],
      ["DELETE", `vacancies/${VAC}`],
      ["PATCH", `cv-bank/${VAC}`],
      ["PUT", `org-assessments/${VAC}/questions/order`],
      ["GET", "public/careers/acme"],
    ]) {
      expect(findEndpoint(method!, path!), `${method} ${path}`).toBeTruthy();
    }
    expect(findEndpoint("GET", "public/careers/acme")?.open).toBe(true);
  });

  it("still refuses the candidate decisions that were not connected", () => {
    expect(findEndpoint("POST", `applications/${VAC}/decision`)).toBeFalsy();
  });

  it("lets HR invite a candidate to the written interview", () => {
    expect(findEndpoint("POST", `applications/${VAC}/interview-invite`)).toBeTruthy();
  });
});
