import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DepartmentsWorkspace } from "@/features/organisation/components/departments-workspace";
import { ancestorsOf, childrenOf, indentedDepartments, subtreeIds, treeOrder } from "@/features/organisation/services/department-tree";
import type { Department } from "@/features/organisation/types";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }), usePathname: () => "/org/departments" }));
afterEach(() => {
  vi.unstubAllGlobals();
  refresh.mockReset();
});

const department = (id: string, name: string, parentId: string | null, path: string[], o: Partial<Department> = {}): Department => ({
  id,
  name,
  shortName: null,
  tag: null,
  roleCount: 1,
  teamSize: 3,
  healthPercent: 80,
  roles: [],
  parentId,
  level: path.length,
  path,
  childCount: 0,
  withSubDepartments: { departments: 1, roleCount: 1, teamSize: 3 },
  ...o,
});

// As BCMS lists them, not in tree order.
const departments = [
  department("net", "Networks", "infra", ["Technology", "IT Infrastructure", "Networks"]),
  department("fin", "Finance", null, ["Finance"]),
  department("infra", "IT Infrastructure", "tech", ["Technology", "IT Infrastructure"], { childCount: 1 }),
  department("tech", "Technology", null, ["Technology"], {
    childCount: 2,
    withSubDepartments: { departments: 4, roleCount: 6, teamSize: 20 },
  }),
  department("apps", "Applications", "tech", ["Technology", "Applications"]),
];

/** The department cards' names, top to bottom, without the details panel's headings. */
const listed = () =>
  screen
    .getAllByRole("heading", { level: 3 })
    .map((h) => h.textContent ?? "")
    .filter((t) => !t.startsWith("Roles in") && t !== "No roles yet");

describe("department tree", () => {
  it("orders parents before their sub-departments", () => {
    expect(treeOrder(departments).map((d) => d.id)).toEqual(["fin", "tech", "apps", "infra", "net"]);
    expect(ancestorsOf(departments, "net").map((d) => d.id)).toEqual(["tech", "infra"]);
    expect(childrenOf(departments, "tech").map((d) => d.id)).toEqual(["apps", "infra"]);
    expect([...subtreeIds(departments, "tech")].sort()).toEqual(["apps", "infra", "net", "tech"]);
  });

  it("indents dropdown labels, from BCMS's parent or the app's parentId", () => {
    const fromBcms = indentedDepartments([
      { id: "net", name: "Networks", parent: { id: "infra" } },
      { id: "tech", name: "Technology", parent: null },
      { id: "infra", name: "IT Infrastructure", parent: { id: "tech" } },
    ]);
    expect(fromBcms.map((d) => d.label)).toEqual(["Technology", "\u00a0\u00a0\u00a0IT Infrastructure", "\u00a0".repeat(6) + "Networks"]);
    expect(indentedDepartments(departments).map((d) => d.label.trim())).toEqual(["Finance", "Technology", "Applications", "IT Infrastructure", "Networks"]);
  });
});

describe("Departments with sub-departments", () => {
  it("lists each department under its parent", () => {
    render(<DepartmentsWorkspace initialDepartments={departments} live />);
    expect(listed()).toEqual(["Finance", "Technology", "Applications", "IT Infrastructure", "Networks"]);
    expect(screen.getByText("2 sub-departments")).toBeTruthy();
  });

  it("shows where a department sits and its sub-departments", async () => {
    const user = userEvent.setup();
    render(<DepartmentsWorkspace initialDepartments={departments} live />);

    await user.click(screen.getByRole("heading", { name: "Technology" }));
    const subs = screen.getByRole("region", { name: "Sub-departments" });
    expect(within(subs).getByText("Including sub-departments: 6 roles, 20 people")).toBeTruthy();
    await user.click(within(subs).getByRole("button", { name: /IT Infrastructure/ }));

    const trail = screen.getByRole("navigation", { name: "Where this department sits" });
    expect(trail.textContent).toContain("Technology");
    expect(screen.getByRole("heading", { name: "Roles in IT Infrastructure" })).toBeTruthy();
    await user.click(within(trail).getByRole("button", { name: "Technology" }));
    expect(screen.getByRole("heading", { name: "Roles in Technology" })).toBeTruthy();
  });

  it("shows the path when searching", async () => {
    const user = userEvent.setup();
    render(<DepartmentsWorkspace initialDepartments={departments} live />);
    await user.type(screen.getByPlaceholderText("Search departments..."), "netw");
    expect(screen.getByText("Technology › IT Infrastructure")).toBeTruthy();
  });

  it("adds a sub-department under the chosen department", async () => {
    const user = userEvent.setup();
    const upstream = vi.fn(async () => Response.json({ department: null }, { status: 201 }));
    vi.stubGlobal("fetch", upstream);
    render(<DepartmentsWorkspace initialDepartments={departments} live />);

    await user.click(screen.getByRole("heading", { name: "Technology" }));
    await user.click(screen.getByRole("button", { name: "Add Sub-department" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Create a department under Technology. Roles can be assigned after creation.")).toBeTruthy();
    expect((within(dialog).getByLabelText("Parent Department (optional)") as HTMLSelectElement).value).toBe("tech");
    await user.type(within(dialog).getByLabelText("Department Name"), "Security");
    await user.click(within(dialog).getByRole("button", { name: "Create Department" }));

    await waitFor(() => expect(upstream).toHaveBeenCalled());
    const [url, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/bcms/departments");
    expect(JSON.parse(String(init.body))).toEqual({ name: "Security", isCore: false, parentId: "tech" });
  });

  it("moves a department, and does not offer itself or its own sub-departments as its parent", async () => {
    const user = userEvent.setup();
    const upstream = vi.fn(async () => Response.json({ department: null }));
    vi.stubGlobal("fetch", upstream);
    render(<DepartmentsWorkspace initialDepartments={departments} live />);

    await user.click(screen.getByRole("heading", { name: "IT Infrastructure" }));
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const parent = within(screen.getByRole("dialog")).getByLabelText("Parent Department (optional)") as HTMLSelectElement;
    expect([...parent.options].map((o) => o.textContent?.trim())).toEqual(["None (top level)", "Finance", "Technology", "Applications"]);
    expect(parent.value).toBe("tech");

    await user.selectOptions(parent, "");
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(upstream).toHaveBeenCalled());
    const [url, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/bcms/departments/infra");
    expect(JSON.parse(String(init.body))).toMatchObject({ name: "IT Infrastructure", parentId: null });
  });

  it("leaves the parent out of an edit that does not move the department", async () => {
    const user = userEvent.setup();
    const upstream = vi.fn(async () => Response.json({ department: null }));
    vi.stubGlobal("fetch", upstream);
    render(<DepartmentsWorkspace initialDepartments={departments} live />);

    await user.click(screen.getByRole("heading", { name: "Finance" }));
    await user.click(screen.getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(upstream).toHaveBeenCalled());
    const [, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).not.toHaveProperty("parentId");
  });

  it("stops at five levels", async () => {
    const user = userEvent.setup();
    const deep = department("l5", "Level Five", "net", ["A", "B", "C", "D", "Level Five"]);
    render(<DepartmentsWorkspace initialDepartments={[...departments, deep]} live />);
    await user.click(screen.getByRole("heading", { name: "Level Five" }));
    expect((screen.getByRole("button", { name: "Add Sub-department" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("keeps the sample departments as they were", () => {
    render(<DepartmentsWorkspace initialDepartments={[department("s1", "Sample", null, ["Sample"], { parentId: undefined, level: undefined, path: undefined })]} />);
    expect(screen.queryByRole("button", { name: "Add Sub-department" })).toBeNull();
  });
});
