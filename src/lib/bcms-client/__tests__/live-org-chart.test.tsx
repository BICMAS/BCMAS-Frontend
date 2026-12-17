import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveOrgChart } from "@/features/organisation/components/live-org-chart";
import { loadAllEmployees, orgTreeFrom } from "@/features/organisation/services/org-tree";
import type { Employee } from "@/lib/bcms-client/types";

import { fakeBcms, refuse, type Call } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/org/chart", useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

const IT = { id: "d-it", name: "IT" };
const HR = { id: "d-hr", name: "HR" };
const person = (id: string, fullName: string, managerId: string | null, department = IT, directReportCount = 0): Employee => ({
  id, fullName, employeeCode: id.toUpperCase(), email: `${id}@acme.example`, mappingStatus: "aligned", location: null, startDate: null, removalReason: null, lastWorkingDay: null,
  department, jobRole: null, manager: managerId ? { id: managerId, fullName: managerId, employeeCode: managerId } : null, user: null, status: "current", directReportCount,
});
const TEAM = [person("cy", "Cy Lee", "bo", HR), person("bo", "Bo Ray", "ada", IT, 1), person("ada", "Ada Obi", null, IT, 1), person("di", "Di Fox", null, HR)];
const list = (employees: Employee[], total = employees.length) => ({ employees, total, page: 1, pageSize: 200, summary: {} });

const role = (n: number, department: typeof IT) => ({ id: `r${n}`, title: `Role ${n}`, status: "published", isActive: true, department });
const STRUCTURE = {
  "GET /org/departments": { departments: [{ ...IT, roleCount: 8, teamSize: 45, healthPercent: 92 }, { ...HR, roleCount: 0, teamSize: 3, healthPercent: 0 }] },
  "GET /job-roles": { jobRoles: Array.from({ length: 8 }, (_, i) => role(i + 1, IT)) },
};

describe("Org chart from BCMS", () => {
  it("shows the departments with their figures and job roles", async () => {
    fakeBcms(STRUCTURE);
    render(<LiveOrgChart />);
    const it = await screen.findByRole("button", { name: /^IT/ });
    expect(it.textContent).toContain("45 Employees");
    expect(it.textContent).toContain("92%");
    expect(screen.getByText("2 departments")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Role 1" }).getAttribute("href")).toBe("/roles/r1");
    expect(screen.queryByText("Role 8")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show all in IT" }));
    expect(screen.getByText("Role 8")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Add Department" }).getAttribute("href")).toBe("/org/departments?action=new");
  });

  it("says why when the departments cannot be read", async () => {
    fakeBcms({ ...STRUCTURE, "GET /org/departments": refuse(403, "FORBIDDEN", "You need structure.view") });
    render(<LiveOrgChart />);
    expect((await screen.findByRole("alert")).textContent).toContain("You need structure.view");
  });

  it("builds reporting lines and lists people without a place apart", () => {
    const tree = orgTreeFrom(TEAM);
    expect(tree.top.map((p) => [p.employee.id, p.teamSize])).toEqual([["ada", 2]]);
    expect(tree.top[0]!.reports[0]!.reports[0]!.employee.id).toBe("cy");
    expect(tree.unplaced.map((e) => e.id)).toEqual(["di"]);
  });

  it("keeps everyone once when the data loops or a manager is missing", () => {
    const tree = orgTreeFrom([person("a", "A", "b"), person("b", "B", "a"), person("c", "C", "gone")]);
    const ids = (people: typeof tree.top): string[] => people.flatMap((p) => [p.employee.id, ...ids(p.reports)]);
    expect([...ids(tree.top), ...tree.unplaced.map((e) => e.id)].sort()).toEqual(["a", "b", "c"]);
  });

  it("reads every page, and fails as a whole when one page fails", async () => {
    const pageOf = (call: Call) => Number(new URLSearchParams(call.path.split("?")[1]).get("page"));
    const bcms = fakeBcms({ "GET /employees": (call: Call) => list([person(`p${pageOf(call)}`, "P", null)], 1100) });
    const reply = await loadAllEmployees();
    expect(reply.ok && reply.data.map((e) => e.id)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
    expect(bcms.calls).toHaveLength(6);
    fakeBcms({ "GET /employees": (call: Call) => (pageOf(call) === 3 ? refuse(500, "ERROR", "Down") : list([TEAM[0]!], 1100)) });
    expect((await loadAllEmployees()).ok).toBe(false);
  });

  it("opens a branch, and searches with the managers above each match", async () => {
    fakeBcms({ ...STRUCTURE, "GET /employees": list(TEAM) });
    render(<LiveOrgChart />);
    await screen.findByText("2 departments");
    await userEvent.click(screen.getByRole("button", { name: "Reporting lines" }));
    expect(await screen.findByRole("link", { name: "Bo Ray" })).toBeTruthy();
    expect(screen.queryByText("Cy Lee")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Bo Ray's direct reports" }));
    expect(screen.getByRole("link", { name: "Cy Lee" }).getAttribute("href")).toBe("/employees/cy");
    expect(within(screen.getByRole("region", { name: "No manager set (1)" })).getByText("Di Fox")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryByText("Bo Ray")).toBeNull();
    await userEvent.type(screen.getByLabelText("Search the org chart"), "cy");
    expect(screen.getByText("Ada Obi")).toBeTruthy();
    expect(screen.getByText("Cy Lee")).toBeTruthy();
    expect(screen.queryByText("Di Fox")).toBeNull();
  });

  it("says why when the person may not see employees", async () => {
    fakeBcms({ ...STRUCTURE, "GET /employees": refuse(403, "FORBIDDEN", "You need employees.view") });
    render(<LiveOrgChart />);
    await screen.findByText("2 departments");
    await userEvent.click(screen.getByRole("button", { name: "Reporting lines" }));
    expect((await screen.findByRole("alert")).textContent).toContain("You need employees.view");
  });
});
