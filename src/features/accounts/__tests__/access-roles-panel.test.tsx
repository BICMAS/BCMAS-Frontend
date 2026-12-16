import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccessRolesPanel } from "../components/access-roles-panel";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const ADMIN = { id: "a", name: "Organisation Admin", description: null, permissions: ["users.view"], isSystem: true, userCount: 1 };
const PERMISSIONS = [
  { key: "users.view", description: "See the people in the organisation and their roles" },
  { key: "users.manage", description: "Invite people, change their roles and deactivate them" },
  { key: "structure.view", description: "See the organisation structure" },
  { key: "structure.manage", description: "Create, rename and delete departments" },
];

afterEach(() => vi.unstubAllGlobals());

function bcms(onCreate: (body: unknown) => Response) {
  const created: unknown[] = [];
  const saved: unknown[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      created.push(body);
      const response = onCreate(body);
      if (response.ok) saved.push((await response.clone().json()).role);
      return response;
    }
    if (url === "/api/bcms/access-roles/permissions") return reply({ permissions: PERMISSIONS });
    // BCMS lists the roles created so far, as the panel reloads after creating one.
    return reply({ roles: [ADMIN, ...saved] });
  });
  vi.stubGlobal("fetch", fetchMock);
  return created;
}

describe("Access roles in User Management", () => {
  it("creates HR Manager with the permissions ticked", async () => {
    const created = bcms((body) => reply({ role: { id: "r1", ...(body as object), isSystem: false, userCount: 0 } }, 201));
    const user = userEvent.setup();
    render(<AccessRolesPanel />);
    expect(await screen.findByText("Organisation Admin")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Create access role" }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("checkbox", { name: /^users\.view/ });
    await user.click(within(dialog).getByLabelText("Name"));
    await user.paste("HR Manager");
    await user.click(within(dialog).getByLabelText("Description"));
    await user.paste("Manages people and structure");
    for (const key of ["users.view", "structure.view", "structure.manage"]) await user.click(within(dialog).getByRole("checkbox", { name: new RegExp(`^${key}`) }));
    await user.click(within(dialog).getByRole("button", { name: "Create role" }));

    await waitFor(() =>
      expect(created).toEqual([{ name: "HR Manager", description: "Manages people and structure", permissions: ["users.view", "structure.view", "structure.manage"] }]),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("HR Manager")).toBeTruthy();
  }, 15_000);

  it("keeps the dialog open and shows BCMS's reason when the name is taken", async () => {
    bcms(() => reply({ error: { code: "CONFLICT", message: 'A role named "HR Manager" already exists in this organisation' } }, 409));
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    render(<AccessRolesPanel />);
    await user.click(await screen.findByRole("button", { name: "Create access role" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByLabelText("Name"));
    await user.paste("HR Manager");
    await within(dialog).findByRole("checkbox", { name: /^users\.view/ });
    await user.click(within(dialog).getByRole("button", { name: "Create role" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('A role named "HR Manager" already exists in this organisation'));
    expect(screen.getByRole("dialog")).toBeTruthy();
  }, 15_000);

  it("edits and deletes a role, but never the built-in one or one in use", async () => {
    const HR = { id: "r1", name: "HR Manager", description: null, permissions: ["users.view"], isSystem: false, userCount: 0 };
    const BUSY = { ...HR, id: "r2", name: "Recruiter", userCount: 3 };
    const changes: [string, string, unknown][] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method) {
          changes.push([init.method, url, init.body ? JSON.parse(String(init.body)) : null]);
          return init.method === "DELETE" ? new Response(null, { status: 204 }) : reply({ role: { ...HR, name: "People Manager" } });
        }
        return url.endsWith("/permissions") ? reply({ permissions: PERMISSIONS }) : reply({ roles: [ADMIN, HR, BUSY] });
      }),
    );
    render(<AccessRolesPanel />);
    await userEvent.click(await screen.findByRole("button", { name: "Edit HR Manager" }));
    expect(screen.queryByRole("button", { name: "Edit Organisation Admin" })).toBeNull();
    const edit = within(await screen.findByRole("dialog"));
    await userEvent.clear(edit.getByLabelText("Name"));
    await userEvent.type(edit.getByLabelText("Name"), "People Manager");
    await userEvent.click(await edit.findByRole("checkbox", { name: /users\.manage/ }));
    await userEvent.click(edit.getByRole("button", { name: "Save role" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(screen.getByRole("button", { name: "Delete Recruiter" }));
    expect(within(await screen.findByRole("dialog")).getByRole<HTMLButtonElement>("button", { name: "Delete role" }).disabled).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete HR Manager" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete role" }));
    await waitFor(() => expect(changes).toHaveLength(2));
    expect(changes).toEqual([
      ["PATCH", "/api/bcms/v1/roles/r1", { name: "People Manager", description: null, permissions: ["users.view", "users.manage"] }],
      ["DELETE", "/api/bcms/v1/roles/r1", null],
    ]);
  });
});
