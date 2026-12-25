import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AppShell } from "@/components/layout/app-shell";

const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => nav,
  usePathname: () => "/org",
  useSearchParams: () => new URLSearchParams(),
}));

const session = vi.hoisted(() => ({ userId: "user-sarah" }));
vi.mock("@/stores/session-store", async () => {
  const { getMockUser: user, getMockOrganisation: org, allOrganisations } = await import("@/config/mock-users");
  const state = () => ({
    user: user(session.userId),
    userId: session.userId,
    organisationId: "org-gec",
    organisation: org("org-gec"),
    organisations: allOrganisations(),
    setUserId: vi.fn(),
    setOrganisationId: vi.fn(),
  });
  const useSessionStore = Object.assign(<T,>(selector: (s: ReturnType<typeof state>) => T) => selector(state()), {
    persist: { onFinishHydration: () => () => {}, hasHydrated: () => true },
    getState: state,
  });
  return { useSessionStore };
});

afterEach(() => {
  vi.unstubAllEnvs();
  nav.replace.mockReset();
  session.userId = "user-sarah";
});

describe("The organisation shell", () => {
  it("sends the Platform Super Admin to BICMAS COMMAND instead of showing organisation pages without menus", async () => {
    session.userId = "user-alex";
    render(
      <AppShell>
        <p>HR Admin dashboard</p>
      </AppShell>,
    );
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/platform"));
    expect(screen.queryByText("HR Admin dashboard")).toBeNull();
  });

  // Skipped while the Dev role switcher is commented out in app-sidebar.tsx; restore both together.
  it.skip("offers the sample personas, signed in live or not, unless turned off", async () => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    const { unmount } = render(
      <AppShell>
        <p>Page</p>
      </AppShell>,
    );
    expect((await screen.findAllByRole("button", { name: "Switch development persona" })).length).toBeGreaterThan(0);
    unmount();

    vi.stubEnv("NEXT_PUBLIC_DEV_ROLE_SWITCHER", "false");
    render(
      <AppShell>
        <p>Page</p>
      </AppShell>,
    );
    await screen.findByText("Page");
    expect(screen.queryByRole("button", { name: "Switch development persona" })).toBeNull();
    expect(nav.replace).not.toHaveBeenCalled();
  });
});
