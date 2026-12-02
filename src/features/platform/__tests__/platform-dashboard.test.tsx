import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformDashboardView } from "../components/platform-dashboard-view";

vi.mock("@/stores/session-store", async () => {
  const { getMockUser } = await import("@/config/mock-users");
  const state = () => ({ user: getMockUser("user-alex"), userId: "user-alex" });
  const useSessionStore = Object.assign(<T,>(selector: (s: ReturnType<typeof state>) => T) => selector(state()), {
    persist: { onFinishHydration: () => () => {}, hasHydrated: () => true },
    getState: state,
  });
  return { useSessionStore };
});

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("Platform dashboard", () => {
  it("5. shows BCMS's overview when it is available", async () => {
    const fetchMock = vi.fn(async () =>
      reply({
        overview: {
          stats: [{ key: "activeOrganisations", label: "Active organisations", value: 1234 }],
          trend: [{ label: "Nov", values: { organisations: 12 } }],
          organisations: [{ id: "o1", name: "Acme Corp", subscriptionTier: "STANDARD", status: "active", users: 320 }],
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<PlatformDashboardView />);
    expect(await screen.findByText("Active organisations")).toBeTruthy();
    expect(screen.getByText("1,234")).toBeTruthy();
    expect(screen.getByText("Acme Corp")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith("/api/bcms/platform/overview?months=5&limit=5", expect.anything());
    // The sample figures are not shown next to live ones.
    expect(screen.queryByText("Global Service Health")).toBeNull();
  });

  it("falls back to the sample figures and says why", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: { code: "SIGNED_OUT", message: "Sign in with BCMS to continue." } }, 401)));
    render(<PlatformDashboardView />);
    expect(await screen.findByText("Sample figures: Sign in with BCMS to continue.")).toBeTruthy();
    expect(screen.getByText("Global Service Health")).toBeTruthy();
  });
});
