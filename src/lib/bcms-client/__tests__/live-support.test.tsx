import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LiveAssumedAccess, LivePlatformAudit, LiveSupportManagement } from "@/features/platform";
import {
  auditCategory,
  auditSummary,
  initials,
  resolutionRate,
  type AuditEntry,
  type SupportSession,
  type Ticket,
} from "@/features/platform/services/live-support";
import { findEndpoint } from "@/lib/bcms-api/passthrough";

import { fakeBcms, refuse } from "./fake-bcms";

const search = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/platform/support", useRouter: () => ({ push: vi.fn() }), useSearchParams: () => search.params }));
vi.mock("@/stores/session-store", async () => {
  const { getMockUser } = await import("@/config/mock-users");
  const state = () => ({ user: getMockUser("user-alex"), userId: "user-alex", liveUser: null });
  return {
    useSessionStore: Object.assign(<T,>(selector: (s: ReturnType<typeof state>) => T) => selector(state()), {
      persist: { onFinishHydration: () => () => {}, hasHydrated: () => true },
      getState: state,
    }),
  };
});

beforeEach(() => {
  search.params = new URLSearchParams();
});
afterEach(() => vi.unstubAllGlobals());

const ACME = "1a2b3c4d-5e6f-4a70-8b81-92a3b4c5d6e7";
const GLOBEX = "2b3c4d5e-6f70-4b81-9c92-a3b4c5d6e7f8";
const TICKET = "3c4d5e6f-7081-4c92-8da3-b4c5d6e7f809";
const SESSION = "4d5e6f70-8192-4da3-9eb4-c5d6e7f8091a";
const org = (id: string, name: string) => ({ id, name, reference: null, slug: name.toLowerCase() });

const ORGANISATIONS = [
  { id: ACME, name: "Acme", slug: "acme", subscriptionTier: "STANDARD", status: "active", isActive: true, features: [], admin: { name: null, email: null } },
  { id: GLOBEX, name: "Globex", slug: "globex", subscriptionTier: "STANDARD", status: "active", isActive: true, features: [], admin: { name: null, email: null } },
  { id: "5e6f7081-92a3-4eb4-8fc5-d6e7f8091a2b", name: "Draft Co", slug: null, subscriptionTier: null, status: "draft", isActive: null, features: [], admin: { name: null, email: null } },
];

const entry = (o: Partial<AuditEntry> = {}): AuditEntry => ({
  id: "a1",
  at: "2026-12-21T09:30:00.000Z",
  actor: { id: "u1", name: "Ada Obi", email: "ada@acme.example" },
  organisation: org(ACME, "Acme"),
  supportSessionId: null,
  action: "PUT /api/v1/org/settings",
  method: "PUT",
  path: "/api/v1/org/settings",
  status: 200,
  outcome: "success",
  ip: null,
  userAgent: null,
  ...o,
});

const ticket = (o: Partial<Ticket> = {}): Ticket => ({
  id: TICKET,
  reference: "SUP-10001",
  organisation: org(ACME, "Acme"),
  subject: "Cannot release results",
  description: "The release button does nothing for the Q4 cycle.",
  priority: "high",
  status: "open",
  contactEmail: "hr@acme.example",
  createdBy: { id: "u9", name: "Sam Root" },
  resolvedAt: null,
  createdAt: "2026-12-20T08:00:00.000Z",
  updatedAt: "2026-12-20T08:00:00.000Z",
  sessions: 0,
  ...o,
});
const TICKETS = {
  tickets: [ticket(), ticket({ id: "6f708192-a3b4-4c5d-8e6f-708192a3b4c5", reference: "SUP-10002", subject: "Logo upload", status: "resolved", priority: "low" })],
  counts: { open: 3, in_progress: 1, resolved: 5, closed: 1 },
  pagination: { page: 1, pageSize: 8, total: 2, totalPages: 1 },
};

const session = (o: Partial<SupportSession> = {}): SupportSession => ({
  id: SESSION,
  organisation: org(ACME, "Acme"),
  superAdmin: { id: "u9", name: "Sam Root" },
  ticketId: TICKET,
  reason: "Checking the release button for SUP-10001",
  access: "read_only",
  state: "active",
  startedAt: "2026-12-21T09:00:00.000Z",
  expiresAt: "2026-12-21T10:00:00.000Z",
  endedAt: null,
  endedBy: null,
  ...o,
});

/** fakeBcms for the pass-through, plus this app's own organisation list and session route. */
function platform(answers: Parameters<typeof fakeBcms>[0], startSession?: (body: unknown) => Response) {
  const bcms = fakeBcms(answers);
  const inner = globalThis.fetch;
  const started: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/bcms/organisations")) return Response.json({ organisations: ORGANISATIONS });
      if (url === "/api/bcms/platform/support/sessions") {
        const body = JSON.parse(String(init?.body));
        started.push(body);
        return startSession ? startSession(body) : Response.json({ session: session() }, { status: 201 });
      }
      return inner(url, init);
    }),
  );
  return { ...bcms, started };
}

describe("platform support helpers", () => {
  it("names audit events from their path", () => {
    expect(auditCategory({ supportSessionId: SESSION, path: "/api/v1/org/settings" })).toBe("Assumed Access");
    expect(auditCategory({ supportSessionId: null, path: "/api/v1/auth/login" })).toBe("Security");
    expect(auditCategory({ supportSessionId: null, path: "/api/v1/organisations/abc" })).toBe("Provisioning");
    expect(auditCategory({ supportSessionId: null, path: "/api/v1/employees" })).toBe("Change");
    expect(auditSummary({ method: "DELETE", path: "/api/v1/org/settings/logo", status: 200 })).toBe("Deleted /org/settings/logo (200)");
  });

  it("works out the resolution rate and initials", () => {
    expect(resolutionRate({ open: 3, in_progress: 1, resolved: 5, closed: 1 })).toBe(60);
    expect(resolutionRate({ open: 0, in_progress: 0, resolved: 0, closed: 0 })).toBeNull();
    expect(initials("Ada Obi")).toBe("AO");
    expect(initials(null)).toBe("?");
  });

  it("never lets the browser start a session through the pass-through", () => {
    expect(findEndpoint("POST", "platform/support/sessions")).toBeNull();
    expect(findEndpoint("POST", `platform/support/sessions/${SESSION}/end`)).not.toBeNull();
    expect(findEndpoint("GET", "platform/audit")).not.toBeNull();
  });
});

describe("LivePlatformAudit", () => {
  it("lists BCMS's audit log and filters it", async () => {
    const bcms = platform({
      "GET /platform/audit": {
        entries: [entry(), entry({ id: "a2", supportSessionId: SESSION, method: "GET", path: "/api/v1/employees", status: 403, outcome: "failure" })],
        pagination: { page: 1, pageSize: 8, total: 2, totalPages: 1 },
      },
    });
    render(<LivePlatformAudit />);

    expect(await screen.findByText("Updated /org/settings (200)")).toBeTruthy();
    expect(screen.getByText("Viewed /employees (403)")).toBeTruthy();
    expect(screen.getByText("Assumed Access")).toBeTruthy();
    expect(screen.getAllByText("Ada Obi").length).toBe(2);
    expect(screen.getAllByText("21 Dec 2026, 09:30 UTC")).toHaveLength(2);
    expect(screen.getByText(SESSION.slice(0, 8))).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText("Outcome"), "failure");
    await waitFor(() => expect(bcms.sent("GET", "/platform/audit").some((c) => c.path.includes("outcome=failure"))).toBe(true));
    await userEvent.type(screen.getByLabelText("Search logs"), "settings");
    await waitFor(() => expect(bcms.sent("GET", "/platform/audit").some((c) => c.path.includes("search=settings"))).toBe(true));
  });

  it("filters by a tenant from the link", async () => {
    search.params = new URLSearchParams({ tenant: ACME });
    const bcms = platform({ "GET /platform/audit": { entries: [entry()], pagination: { page: 1, pageSize: 8, total: 1, totalPages: 1 } } });
    render(<LivePlatformAudit />);
    expect(await screen.findByText("Tenant Acme")).toBeTruthy();
    expect(bcms.sent("GET", "/platform/audit")[0]!.path).toContain(`organisationId=${ACME}`);
  });

  it("shows BCMS's refusal", async () => {
    platform({ "GET /platform/audit": refuse(403, "FORBIDDEN", "Super admins only") });
    render(<LivePlatformAudit />);
    expect(await screen.findByText(/Super admins only/)).toBeTruthy();
  });
});

describe("LiveSupportManagement", () => {
  it("lists tickets with BCMS's counts", async () => {
    platform({ "GET /platform/support/tickets": TICKETS, "GET /platform/support/sessions": { sessions: [session()] } });
    render(<LiveSupportManagement />);

    expect(await screen.findByText("#SUP-10001")).toBeTruthy();
    expect(screen.getByText("Cannot release results")).toBeTruthy();
    expect(screen.getByText("60%")).toBeTruthy();
    const row = screen.getByText("#SUP-10001").closest("tr")!;
    expect(within(row).getByRole("link", { name: "Assume Access" }).getAttribute("href")).toBe(`/platform/support/access?tenant=${ACME}&ticket=${TICKET}`);
    expect(within(screen.getByText("#SUP-10002").closest("tr")!).queryByRole("link", { name: "Assume Access" })).toBeNull();
  });

  it("logs a ticket with a description", async () => {
    const bcms = platform({
      "GET /platform/support/tickets": TICKETS,
      "GET /platform/support/sessions": { sessions: [] },
      "POST /platform/support/tickets": { ticket: ticket({ reference: "SUP-10003" }) },
    });
    render(<LiveSupportManagement />);
    await userEvent.click(await screen.findByRole("button", { name: /Log New Ticket/ }));
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(within(within(dialog).getByLabelText("Tenant")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Acme", "Globex"]));

    await userEvent.type(within(dialog).getByLabelText("Issue category"), "SSO fails");
    await userEvent.type(within(dialog).getByLabelText("Description"), "Too short");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save ticket" }));
    expect(within(dialog).getByText("Describe the problem (at least 10 characters).")).toBeTruthy();

    await userEvent.selectOptions(within(dialog).getByLabelText("Tenant"), GLOBEX);
    await userEvent.type(within(dialog).getByLabelText("Description"), " for everyone");
    await userEvent.selectOptions(within(dialog).getByLabelText("Priority"), "urgent");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save ticket" }));

    await waitFor(() => expect(bcms.sent("POST", "/platform/support/tickets")).toHaveLength(1));
    expect(bcms.sent("POST", "/platform/support/tickets")[0]!.body).toEqual({
      organisationId: GLOBEX,
      subject: "SSO fails",
      description: "Too short for everyone",
      priority: "urgent",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("changes a ticket's status", async () => {
    const bcms = platform({
      "GET /platform/support/tickets": TICKETS,
      "GET /platform/support/sessions": { sessions: [] },
      [`PATCH /platform/support/tickets/${TICKET}`]: { ticket: ticket({ status: "in_progress" }) },
    });
    render(<LiveSupportManagement />);
    await userEvent.click(await screen.findByRole("button", { name: "View detail of SUP-10001" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("The release button does nothing for the Q4 cycle.")).toBeTruthy();
    expect((within(dialog).getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.selectOptions(within(dialog).getByLabelText("Status"), "in_progress");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(bcms.sent("PATCH", `/platform/support/tickets/${TICKET}`)[0]?.body).toEqual({ status: "in_progress" }));
  });
});

describe("LiveAssumedAccess", () => {
  it("starts a session for the linked ticket", async () => {
    search.params = new URLSearchParams({ tenant: ACME, ticket: TICKET });
    const bcms = platform({ "GET /platform/support/tickets": TICKETS, "GET /platform/support/sessions": { sessions: [] } });
    render(<LiveAssumedAccess />);

    await waitFor(() => expect((screen.getByLabelText("Service ticket id") as HTMLInputElement).value).toBe("#SUP-10001"));
    expect(bcms.sent("GET", "/platform/support/tickets")[0]!.path).toContain(`organisationId=${ACME}`);
    await userEvent.type(screen.getByLabelText("Reason for access"), "short");
    await userEvent.click(screen.getByRole("button", { name: "Assume Tenant Access" }));
    expect(screen.getByText("Give the reason for access (at least 10 characters).")).toBeTruthy();
    expect(bcms.started).toHaveLength(0);

    await userEvent.type(screen.getByLabelText("Reason for access"), " look at the release button");
    await userEvent.click(screen.getByRole("button", { name: "Assume Tenant Access" }));
    await waitFor(() => expect(bcms.started).toEqual([{ organisationId: ACME, reason: "short look at the release button", ticketId: TICKET }]));
  });

  it("says when a ticket is not this tenant's", async () => {
    const bcms = platform({ "GET /platform/support/tickets": TICKETS, "GET /platform/support/sessions": { sessions: [] } });
    render(<LiveAssumedAccess />);
    await waitFor(() => expect(bcms.sent("GET", "/platform/support/tickets")).toHaveLength(1));
    await userEvent.type(screen.getByLabelText("Service ticket id"), "SUP-99999");
    await userEvent.type(screen.getByLabelText("Reason for access"), "Checking something important");
    await userEvent.click(screen.getByRole("button", { name: "Assume Tenant Access" }));
    expect(await screen.findByText("No ticket SUP-99999 for this tenant.")).toBeTruthy();
    expect(bcms.started).toHaveLength(0);
  });

  it("shows BCMS's problem when a session cannot start", async () => {
    platform({ "GET /platform/support/tickets": TICKETS, "GET /platform/support/sessions": { sessions: [] } }, () =>
      Response.json({ error: { code: "UNKNOWN_ORGANISATION", message: "Choose an active organisation" } }, { status: 422 }),
    );
    render(<LiveAssumedAccess />);
    await userEvent.type(await screen.findByLabelText("Reason for access"), "Checking something important");
    await waitFor(() => expect((screen.getByRole("button", { name: "Assume Tenant Access" }) as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(screen.getByRole("button", { name: "Assume Tenant Access" }));
    expect(await screen.findByText("Choose an active organisation")).toBeTruthy();
  });

  it("lists active sessions and ends one", async () => {
    const bcms = platform({
      "GET /platform/support/tickets": TICKETS,
      "GET /platform/support/sessions": { sessions: [session()] },
      [`POST /platform/support/sessions/${SESSION}/end`]: { session: session({ state: "ended" }) },
    });
    render(<LiveAssumedAccess />);
    expect(await screen.findByText("Checking the release button for SUP-10001")).toBeTruthy();
    expect(screen.getByText(/Read-only · Expires 10:00 UTC/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Force Termination" }));
    await waitFor(() => expect(bcms.sent("POST", `/platform/support/sessions/${SESSION}/end`)).toHaveLength(1));
  });
});
