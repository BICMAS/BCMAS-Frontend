import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AssessmentsHubView } from "@/features/ai/components/assessments/assessments-hub-view";
import { TakeAssessmentView } from "@/features/ai/components/assessments/take-assessment-view";
import { AiApiError } from "@/features/ai/api/errors";
import { BcmsAssessmentDelivery } from "@/features/ai/delivery";
import { mockClient, renderWithAi } from "@/features/ai/testing";
import { findEndpoint } from "@/lib/bcms-api/passthrough";
import { useSessionStore } from "@/stores/session-store";

import { fakeBcms, refuse } from "./fake-bcms";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ai/assessments",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const ORG = "6f0a1b2c-3d4e-4f50-8a6b-7c8d9e0f1a2b";
const TA = "3c4d5e6f-7081-4a92-8d1e-2f3a4b5c6d7e";
const LIB = "4d5e6f70-8192-4aa3-9e2f-3a4b5c6d7e8f";
const EMP = "5e6f7081-92a3-4ab4-8f3a-4b5c6d7e8f90";
const EMP2 = "6f708192-a3b4-4bc5-9a4b-5c6d7e8f9a01";
const Q1 = "7081a2b3-c4d5-4e6f-8a7b-9c0d1e2f3a4b";
const O1 = "8192a3b4-c5d6-4f70-9b8c-0d1e2f3a4b5c";
const O2 = "92a3b4c5-d6e7-4081-8c9d-1e2f3a4b5c6d";

function signIn(permissions: string[]) {
  useSessionStore.getState().setLiveUser({
    id: "live-me",
    name: "Priya Shah",
    email: "priya@acme.example",
    roleLabel: "HR Admin",
    portal: "organisation_admin",
    jobTitle: "",
    avatarUrl: "",
    organisationId: ORG,
    organisationName: "Acme",
    permissions,
    unreadNotifications: 0,
  });
}

beforeEach(() => {
  sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  useSessionStore.getState().clearLiveUser();
});

const delivery = {
  assessment_id: TA,
  title: "Customer Service Screening",
  type: "development",
  objectives: ["Checks customer service judgement."],
  status: "in_progress",
  due_at: null,
  items: [
    {
      item_id: Q1,
      type: "situational_judgement",
      title: "Prioritising calls",
      stem: "Three customers call at once. Who do you help first?",
      competency: "Customer focus",
      options: [
        { option_key: O1, text: "The angriest" },
        { option_key: O2, text: "The most urgent" },
      ],
      rating_scale: null,
      estimated_minutes: 10,
    },
  ],
};

describe("Taking an assessment from BCMS", () => {
  it("lists the employee's assessments from BCMS, without the HR controls", async () => {
    signIn([]);
    fakeBcms({
      "GET /me/assessments": {
        assessments: [{ assessment_id: TA, title: "Customer Service Screening", type: "development", status: "assigned", due_at: null, item_count: 1 }],
      },
    });
    renderWithAi(<AssessmentsHubView />);
    expect(await screen.findByText("Customer Service Screening")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Start assessment" }).getAttribute("href")).toBe(`/ai/assessments/${TA}/take`);
    expect(screen.queryByText("Not connected yet")).toBeNull();
    expect(screen.queryByRole("button", { name: /Give to Employees/ })).toBeNull();
  });

  it("shows the questions and sends the answers to BCMS", async () => {
    signIn([]);
    const bcms = fakeBcms({
      [`GET /talent/assessments/${TA}/delivery`]: { assessment: delivery },
      [`POST /talent/assessments/${TA}/responses`]: { status: "submitted", submitted_at: "2026-12-22T10:00:00Z" },
    });
    renderWithAi(<TakeAssessmentView assessmentId={TA} delivery={new BcmsAssessmentDelivery()} />);
    await userEvent.click(await screen.findByRole("radio", { name: /The most urgent/ }));
    await userEvent.click(screen.getByRole("button", { name: "Submit responses" }));
    expect(await screen.findByText("Responses submitted")).toBeTruthy();
    expect(bcms.sent("POST", `/talent/assessments/${TA}/responses`)[0]!.body).toEqual({
      responses: [{ item_id: Q1, response_text: null, selected_option_key: O2, rating: null }],
    });
  });

  it("passes on what BCMS says is missing", async () => {
    fakeBcms({
      [`POST /talent/assessments/${TA}/responses`]: refuse(422, "RESPONSES_INCOMPLETE", "Answer every question before submitting", { missing: ["Refunds"] }),
    });
    const error = await new BcmsAssessmentDelivery().submit(TA, []).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiApiError);
    expect((error as AiApiError).message).toBe("Answer every question before submitting: Refunds");
    expect((error as AiApiError).backendEndpointIds).toEqual(["BE-073"]);
  });
});

describe("Giving an assessment to employees", () => {
  const employees = (list: { id: string; fullName: string; employeeCode: string }[]) => ({
    employees: list,
    total: list.length,
    page: 1,
    pageSize: 20,
    summary: { current: 0, aligned: 0, pending: 0, unmapped: 0, exception: 0 },
  });

  it("gives an approved assessment to the chosen employees and says who was skipped", async () => {
    signIn(["assessments.manage", "recruitment.view", "employees.view"]);
    const bcms = fakeBcms({
      "GET /me/assessments": { assessments: [] },
      "GET /talent/assessments": { assessments: [] },
      "GET /org-assessments": { assessments: [{ id: LIB, name: "Customer Service Screening" }] },
      "GET /employees": employees([
        { id: EMP, fullName: "Ola Ola", employeeCode: "E-1" },
        { id: EMP2, fullName: "Olu Ade", employeeCode: "E-2" },
      ]),
      "POST /talent/assessments": {
        assessments: [{ id: TA }],
        skipped: [{ employeeId: EMP2, name: "Olu Ade", reason: "Has no job role" }],
      },
    });
    renderWithAi(<AssessmentsHubView />, mockClient("user-priya"));
    await userEvent.click(await screen.findByRole("button", { name: /Give to Employees/ }));
    const dialog = within(await screen.findByRole("dialog"));
    await waitFor(() => expect(dialog.getByRole("option", { name: "Customer Service Screening" })).toBeTruthy());
    await userEvent.selectOptions(dialog.getByLabelText("Assessment"), LIB);
    await userEvent.type(dialog.getByPlaceholderText(/Type a name/), "Ol");
    await waitFor(() => expect(dialog.getByRole("option", { name: "Ola Ola (E-1)" })).toBeTruthy());
    await userEvent.selectOptions(dialog.getByLabelText("Add employee"), EMP);
    await userEvent.selectOptions(dialog.getByLabelText("Add employee"), EMP2);
    expect(within(dialog.getByRole("list", { name: "Chosen employees" })).getAllByRole("listitem")).toHaveLength(2);
    await userEvent.selectOptions(dialog.getByLabelText("Purpose"), "promotion");
    await userEvent.click(dialog.getByRole("button", { name: "Give Assessment" }));

    await waitFor(() =>
      expect(bcms.sent("POST", "/talent/assessments")[0]?.body).toEqual({ orgAssessmentId: LIB, employeeIds: [EMP, EMP2], type: "promotion", dueAt: null }),
    );
    expect(await dialog.findByText("Olu Ade: Has no job role")).toBeTruthy();
    // Only the person who was skipped is left to try again.
    expect(within(dialog.getByRole("list", { name: "Chosen employees" })).getAllByRole("listitem")).toHaveLength(1);
    expect(bcms.sent("GET", "/org-assessments")[0]!.path).toBe("/org-assessments?status=approved");
  });

  it("asks for an assessment and at least one employee", async () => {
    signIn(["assessments.manage"]);
    const bcms = fakeBcms({ "GET /me/assessments": { assessments: [] }, "GET /talent/assessments": { assessments: [] }, "GET /org-assessments": { assessments: [] } });
    renderWithAi(<AssessmentsHubView />, mockClient("user-priya"));
    await userEvent.click(await screen.findByRole("button", { name: /Give to Employees/ }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Give Assessment" }));
    expect(await screen.findByText("Choose an assessment")).toBeTruthy();
    expect(screen.getByText("Add at least one employee")).toBeTruthy();
    expect(bcms.sent("POST", "/talent/assessments")).toHaveLength(0);
  });

  it("suggests submitted assessments to evaluate", async () => {
    signIn(["assessments.manage"]);
    fakeBcms({
      "GET /me/assessments": { assessments: [] },
      "GET /talent/assessments": {
        assessments: [
          { id: TA, title: "Screening", status: "submitted", employee: { name: "Ola Ola" } },
          { id: LIB, title: "Screening", status: "assigned", employee: { name: "Olu Ade" } },
        ],
      },
    });
    const { container } = renderWithAi(<AssessmentsHubView />, mockClient("user-priya"));
    await waitFor(() => expect(container.querySelectorAll("#submitted-assessments option")).toHaveLength(1));
    const option = container.querySelector("#submitted-assessments option")!;
    expect(option.getAttribute("value")).toBe(TA);
    expect(option.textContent).toBe("Ola Ola: Screening (submitted)");
  });
});

describe("The pass-through for talent assessments", () => {
  it("allows BCMS's talent assessment endpoints", () => {
    for (const [method, path] of [
      ["GET", "me/assessments"],
      ["GET", "talent/assessments"],
      ["POST", "talent/assessments"],
      ["DELETE", `talent/assessments/${TA}`],
      ["GET", `talent/assessments/${TA}/delivery`],
      ["POST", `talent/assessments/${TA}/responses`],
      ["PATCH", `talent/assessments/${TA}/rubric/${LIB}`],
      ["POST", `talent/assessments/${TA}/reports`],
    ]) {
      expect(findEndpoint(method!, path!), `${method} ${path}`).toBeTruthy();
    }
    expect(findEndpoint("GET", `talent/assessments/${TA}/items`)).toBeFalsy(); // the answer key is the AI service's only
  });
});
