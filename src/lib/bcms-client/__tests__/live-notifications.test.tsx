import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NotificationsView, useLiveNotifications, useNotificationsStore } from "@/features/notifications";
import { mockNotifications } from "@/features/notifications/data/mock-notifications";
import {
  notificationAction,
  relativeTime,
  type BcmsNotification,
} from "@/features/notifications/services/live-notifications";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/notifications", useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  useNotificationsStore.setState({ items: mockNotifications, live: null });
  useSessionStore.setState({ liveUser: null, devPersona: false });
});

const A = "1a2b3c4d-5e6f-4a70-8b81-92a3b4c5d6e7";
const B = "2b3c4d5e-6f70-4b81-9c92-a3b4c5d6e7f8";
const C = "3c4d5e6f-7081-4c92-8da3-b4c5d6e7f809";
const ASSESSMENT = "4d5e6f70-8192-4da3-9eb4-c5d6e7f8091a";
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const note = (o: Partial<BcmsNotification>): BcmsNotification => ({
  id: A,
  kind: "results_released",
  title: "Your assessment results are ready: 2026 Review",
  body: null,
  link: `/assessments/${ASSESSMENT}`,
  readAt: null,
  createdAt: hoursAgo(2),
  isRead: false,
  ...o,
});

const PAGE = {
  notifications: [
    note({}),
    note({ id: B, kind: "training_assigned", title: "New training: AI Ethics", body: "Due by 30 January", link: `/training-plan/${C}`, createdAt: hoursAgo(30) }),
    note({ id: C, kind: "support_access", title: "BICMAS support has read-only access to your organisation", link: null, readAt: hoursAgo(70), isRead: true, createdAt: hoursAgo(72) }),
  ],
  unreadCount: 2,
  nextBefore: null,
};

async function showLive(portal: "employee" | "line_manager" = "employee") {
  await useNotificationsStore.getState().loadLive(portal);
  return render(<NotificationsView />);
}

describe("Where a BCMS notification leads", () => {
  it("sends the employee to their assessment and their results", () => {
    expect(notificationAction({ kind: "assessment_opened", link: `/assessments/${ASSESSMENT}` }, "employee")).toEqual({
      label: "Open Assessment",
      href: `/me/assessments/${ASSESSMENT}/start`,
    });
    expect(notificationAction({ kind: "results_released", link: `/assessments/${ASSESSMENT}` }, "employee")?.href).toBe(
      `/me/assessments/${ASSESSMENT}/results`,
    );
  });

  it("sends a reviewer to Verification, or an HR Business Partner to the review page", () => {
    const n = { kind: "assessment_submitted", link: `/assessments/${ASSESSMENT}` };
    expect(notificationAction(n, "line_manager")?.href).toBe(`/verification/evidence/${ASSESSMENT}`);
    expect(notificationAction(n, "hr_ld_admin")?.href).toBe(`/me/assessments/${ASSESSMENT}/review`);
  });

  it("sends recruitment notifications to the matching Talent or Manager screen", () => {
    expect(notificationAction({ kind: "vacancy_submitted", link: `/recruitment/vacancies/${A}` }, "line_manager")?.href).toBe(`/manager/vacancies/${A}`);
    expect(notificationAction({ kind: "vacancy_returned", link: `/recruitment/vacancies/${A}` }, "hr_ld_admin")?.href).toBe(`/talent/vacancies/${A}`);
    expect(notificationAction({ kind: "recruitment_assessment_submitted", link: `/recruitment/assessments/${A}` }, "hr_ld_admin")?.href).toBe(
      `/talent/library/${A}/review`,
    );
    expect(notificationAction({ kind: "application_received", link: `/recruitment/applications/${A}` }, "hr_ld_admin")?.href).toBe(`/talent/candidates/${A}`);
    expect(notificationAction({ kind: "application_received", link: `/recruitment/applications/${A}` }, "line_manager")?.href).toBe("/manager/recruitment");
  });

  it("has no button when there is nothing to open", () => {
    expect(notificationAction({ kind: "support_access", link: null }, "organisation_admin")).toBeNull();
    expect(notificationAction({ kind: "something_new", link: "/somewhere" }, "employee")).toBeNull();
  });

  it("says how long ago it arrived", () => {
    const now = new Date("2026-12-21T12:00:00Z");
    expect(relativeTime("2026-12-21T11:59:40Z", now)).toBe("Just now");
    expect(relativeTime("2026-12-21T11:55:00Z", now)).toBe("5 minutes ago");
    expect(relativeTime("2026-12-21T09:00:00Z", now)).toBe("3 hours ago");
    expect(relativeTime("2026-12-20T09:00:00Z", now)).toBe("Yesterday");
    expect(relativeTime("2026-12-18T09:00:00Z", now)).toBe("3 days ago");
    expect(relativeTime("2026-11-02T09:00:00Z", now)).toBe("2 Nov 2026");
  });
});

describe("Notifications page from BCMS", () => {
  it("lists the person's notifications, unread ones as new, each with Dismiss", async () => {
    const bcms = fakeBcms({ "GET /notifications": PAGE });
    await showLive();
    expect(bcms.calls[0]!.path).toBe("/notifications?limit=100");

    const newer = screen.getByText("New Notifications").closest("section")!;
    expect(within(newer).getByText("Your assessment results are ready: 2026 Review")).toBeTruthy();
    expect(within(newer).getByText("2 hours ago")).toBeTruthy();
    expect(within(newer).getByRole("link", { name: "View Results" }).getAttribute("href")).toBe(`/me/assessments/${ASSESSMENT}/results`);
    expect(within(newer).getByText("Due by 30 January")).toBeTruthy();
    expect(within(newer).getByText("Yesterday")).toBeTruthy();
    expect(within(newer).getByRole("link", { name: "Open Training Plan" }).getAttribute("href")).toBe("/training-plan");

    const earlier = screen.getByText("Earlier Notifications").closest("section")!;
    expect(within(earlier).getByText("BICMAS support has read-only access to your organisation")).toBeTruthy();
    expect(within(earlier).queryByRole("link")).toBeNull();

    expect(screen.getAllByRole("button", { name: /^Dismiss/ })).toHaveLength(3);
    expect(useNotificationsStore.getState().unreadCount()).toBe(2);
  });

  it("dismisses one in BCMS", async () => {
    const bcms = fakeBcms({ "GET /notifications": PAGE, [`DELETE /notifications/${B}`]: null });
    await showLive();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss: New training: AI Ethics" }));
    expect(screen.queryByText("New training: AI Ethics")).toBeNull();
    await waitFor(() => expect(bcms.sent("DELETE", `/notifications/${B}`)).toHaveLength(1));
    // It was unread, so the count goes down.
    expect(useNotificationsStore.getState().unreadCount()).toBe(1);
  });

  it("puts a notification back when BCMS refuses to dismiss it", async () => {
    fakeBcms({ "GET /notifications": PAGE, [`DELETE /notifications/${B}`]: refuse(500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred") });
    await showLive();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss: New training: AI Ethics" }));
    expect(await screen.findByText("New training: AI Ethics")).toBeTruthy();
    const newer = screen.getByText("New Notifications").closest("section")!;
    // Back in its place, after the first one.
    expect(within(newer).getAllByRole("heading", { level: 4 }).map((h) => h.textContent)).toEqual([
      "Your assessment results are ready: 2026 Review",
      "New training: AI Ethics",
    ]);
    expect(useNotificationsStore.getState().unreadCount()).toBe(2);
  });

  it("treats one already gone in BCMS as dismissed", async () => {
    fakeBcms({ "GET /notifications": PAGE, [`DELETE /notifications/${C}`]: refuse(404, "NOT_FOUND", "Notification not found") });
    await showLive();
    await userEvent.click(screen.getByRole("button", { name: /^Dismiss: BICMAS support/ }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("BICMAS support has read-only access to your organisation")).toBeNull();
    // It was already read, so the count stays.
    expect(useNotificationsStore.getState().unreadCount()).toBe(2);
  });

  it("marks one read in BCMS", async () => {
    const bcms = fakeBcms({ "GET /notifications": PAGE, [`POST /notifications/${B}/read`]: { notification: { ...PAGE.notifications[1], isRead: true } } });
    await showLive();
    const card = screen.getByText("New training: AI Ethics").closest("div.group")! as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Mark read" }));
    expect(bcms.sent("POST", `/notifications/${B}/read`)).toHaveLength(1);
    expect(within(card).queryByRole("button", { name: "Mark read" })).toBeNull();
    expect(useNotificationsStore.getState().unreadCount()).toBe(1);
  });

  it("puts a notification back to unread when BCMS refuses", async () => {
    fakeBcms({ "GET /notifications": PAGE, [`POST /notifications/${B}/read`]: refuse(404, "NOT_FOUND", "Notification not found") });
    await showLive();
    const card = screen.getByText("New training: AI Ethics").closest("div.group")! as HTMLElement;
    await userEvent.click(within(card).getByRole("button", { name: "Mark read" }));
    await waitFor(() => expect(within(card).getByRole("button", { name: "Mark read" })).toBeTruthy());
    expect(useNotificationsStore.getState().unreadCount()).toBe(2);
  });

  it("marks all read in BCMS", async () => {
    const bcms = fakeBcms({ "GET /notifications": PAGE, "POST /notifications/read-all": { updated: 2 } });
    await showLive();
    await userEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(bcms.sent("POST", "/notifications/read-all")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Mark read" })).toBeNull();
    expect((screen.getByRole("button", { name: "Mark all read" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says why when BCMS can't answer, and tries again", async () => {
    let fail = true;
    fakeBcms({ "GET /notifications": () => (fail ? refuse(503, "UNAVAILABLE", "BCMS is down for maintenance") : PAGE) });
    await showLive();
    expect(screen.getByText("BCMS is down for maintenance")).toBeTruthy();
    expect(screen.queryByText("Self-Assessment Period Now Open")).toBeNull();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Your assessment results are ready: 2026 Review")).toBeTruthy();
  });
});

function Watcher() {
  useLiveNotifications();
  return null;
}

describe("Keeping notifications up to date", () => {
  const signIn = (o: { devPersona?: boolean; portal?: string } = {}) => {
    vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
    useSessionStore.setState((s) => ({
      liveUser: { id: "live-1" } as never,
      devPersona: o.devPersona ?? false,
      user: { ...s.user, portal: (o.portal ?? "employee") as never },
    }));
  };

  it("loads a signed-in person's notifications", async () => {
    signIn();
    const bcms = fakeBcms({ "GET /notifications": PAGE });
    render(<Watcher />);
    await waitFor(() => expect(useNotificationsStore.getState().live?.status).toBe("ready"));
    expect(bcms.sent("GET", "/notifications")).toHaveLength(1);
    expect(useNotificationsStore.getState().unreadCount()).toBe(2);
  });

  it("keeps the sample notifications for a sample persona and for Platform admins", () => {
    for (const o of [{ devPersona: true }, { portal: "platform_super_admin" }]) {
      signIn(o);
      const bcms = fakeBcms({ "GET /notifications": PAGE });
      const { unmount } = render(<Watcher />);
      expect(bcms.calls).toHaveLength(0);
      expect(useNotificationsStore.getState().items).toBe(mockNotifications);
      unmount();
    }
  });
});
