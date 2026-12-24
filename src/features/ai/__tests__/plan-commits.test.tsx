import type { DraftEnvelope, PlanAdjustmentPayload } from "@ai/contracts";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeBcms, refuse } from "@/lib/bcms-client/__tests__/fake-bcms";
import { useSessionStore } from "@/stores/session-store";

import { AiApiError } from "../api/errors";
import { PlansHubView } from "../components/plans/plans-hub-view";
import { mockClient, renderWithAi } from "../testing";

const PLAN = "5a4ada50-1111-4222-8333-444455556666";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
  useSessionStore.setState({ liveUser: { id: "live-1" } as never, devPersona: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  useSessionStore.setState({ liveUser: null, devPersona: false });
});

/** The line manager with James's plan waiting for review. */
async function managerWithDraft() {
  const client = mockClient("user-michael");
  await client.draftPlan({ employee_id: "emp-8721", role_id: null, focus_skill_ids: null, horizon_weeks: 12, constraints: null });
  return client;
}

async function openReviews(user: ReturnType<typeof userEvent.setup>) {
  const subject = await screen.findByLabelText("Employee");
  await user.clear(subject);
  await user.type(subject, "emp-8721");
  await user.click(screen.getByRole("button", { name: "Show" }));
  await user.click(await screen.findByRole("tab", { name: "Plan reviews" }));
}

describe("Saving approved AI plans to BCMS", () => {
  it("saves an approved plan (BE-052) and tells the AI service the saved plan's ID", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({ "POST /development-plans": { plan: { id: PLAN } } });
    const client = await managerWithDraft();
    const report = vi.spyOn(client, "reportCommit");
    renderWithAi(<PlansHubView />, client);
    await openReviews(user);
    await user.click(await screen.findByRole("button", { name: "Approve plan" }));
    expect(screen.queryByLabelText("HR system plan ID")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Save to HR system" }));

    expect(await screen.findByText(`Saved to the HR system as plan ${PLAN}. Use this plan ID to track progress.`)).toBeTruthy();
    const [saved] = bcms.sent("POST", "/development-plans");
    expect(saved?.body).toMatchObject({ source: { type: "ai" } });
    expect(report).toHaveBeenCalledWith(expect.any(String), { system: "backend", resource_type: "development_plan", resource_id: PLAN });
    expect(screen.getByText("committed")).toBeTruthy();
  });

  it("shows BCMS's refusal in the app's words and does not record a commit", async () => {
    const user = userEvent.setup();
    fakeBcms({
      "POST /development-plans": refuse(403, "NOT_THEIR_MANAGER", "Only the employee's line manager or a learning manager can accept a development plan"),
    });
    const client = await managerWithDraft();
    const report = vi.spyOn(client, "reportCommit");
    renderWithAi(<PlansHubView />, client);
    await openReviews(user);
    await user.click(await screen.findByRole("button", { name: "Approve plan" }));
    await user.click(await screen.findByRole("button", { name: "Save to HR system" }));

    expect(await screen.findByText("Only HR or the employee's line manager can save this plan.")).toBeTruthy();
    expect(screen.queryByText(/learning manager/)).toBeNull();
    expect(report).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save to HR system" })).toBeTruthy();
  });

  it("never saves twice when only telling the AI service failed", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({ "POST /development-plans": { plan: { id: PLAN } } });
    const client = await managerWithDraft();
    const real = client.reportCommit;
    const report = vi
      .spyOn(client, "reportCommit")
      .mockRejectedValueOnce(new AiApiError("network_error", "The AI service is unavailable.", { status: 503 }))
      .mockImplementation(real);
    renderWithAi(<PlansHubView />, client);
    await openReviews(user);
    await user.click(await screen.findByRole("button", { name: "Approve plan" }));
    await user.click(await screen.findByRole("button", { name: "Save to HR system" }));

    expect(await screen.findByText(/Saved to the HR system as plan .*, but the AI service has not recorded it yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("committed")).toBeTruthy();
    expect(bcms.sent("POST", "/development-plans")).toHaveLength(1);
    expect(report).toHaveBeenCalledTimes(2);
  });

  it("lists proposed plan changes, and saves approved ones (BE-053)", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({ [`PATCH /development-plans/${PLAN}`]: { plan: { id: PLAN } } });
    const client = mockClient("user-michael");
    const payload: PlanAdjustmentPayload = {
      plan_id: PLAN,
      trigger: "capability_verified",
      rationale: "API Governance was verified at the target level.",
      validation: { passed: true, repaired: false, issues: [] },
      changes: [
        { op: "mark_goal_complete", goal_ref: "goal-1", action_ref: null, goal: null, action: null, reason: "Verified at level 4." },
        {
          op: "add_action",
          goal_ref: "goal-2",
          action_ref: null,
          goal: null,
          action: {
            action_key: "a1",
            type: "learning",
            title: "Stakeholder mapping workshop",
            description: "",
            catalogue_item_id: null,
            scenario_id: null,
            success_indicator_ids: [],
            due_in_days: 30,
          },
          reason: "Adds practice for the next level.",
        },
      ],
    };
    let envelope = {
      draft: {
        draft_id: "draft-adj-1",
        kind: "plan_adjustment",
        status: "open",
        subject_employee_id: "emp-8721",
        payload,
        provenance: {},
        approval_policy: { mode: "role_approval", approver_roles: ["line_manager", "hr_ld_admin"], commit_target: "backend", commit_endpoint_id: "BE-053" },
        disclaimer: "AI-proposed changes.",
        created_by: "user-ai",
        created_at: "2026-12-24T09:00:00Z",
        expires_at: "2027-01-24T09:00:00Z",
        resolution: null,
      },
      version: 1,
      review_history: [],
      commit_plan: [],
      can_resolve: true,
      can_propose_edits: false,
    } as unknown as DraftEnvelope;
    const body = { changes: payload.changes, source: { type: "ai", draft_id: "draft-adj-1" } };
    client.listDrafts = async () => [envelope];
    client.resolveDraft = async () => {
      envelope = {
        ...envelope,
        draft: { ...envelope.draft, status: "accepted" },
        can_resolve: false,
        commit_plan: [{ endpoint_id: "BE-053", method: "PATCH", path: `/development-plans/${PLAN}`, body, endpoint_status: "confirmed" }],
      };
      return envelope;
    };
    const report = vi.fn(async () => {
      envelope = {
        ...envelope,
        draft: { ...envelope.draft, status: "committed", resolution: { committed_ref: { system: "backend", resource_type: "development_plan", resource_id: PLAN } } as never },
      };
      return envelope;
    });
    client.reportCommit = report;
    renderWithAi(<PlansHubView />, client);
    await openReviews(user);

    expect(await screen.findByText(`Proposed changes to plan ${PLAN}`)).toBeTruthy();
    expect(screen.getByText("Mark goal complete")).toBeTruthy();
    expect(screen.getByText(": Stakeholder mapping workshop")).toBeTruthy();
    expect(screen.getByText("Adds practice for the next level.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve changes" }));
    await user.click(await screen.findByRole("button", { name: "Save to HR system" }));

    expect(await screen.findByText("Saved to the HR system. Use this plan ID to track progress.")).toBeTruthy();
    expect(bcms.sent("PATCH", `/development-plans/${PLAN}`)[0]?.body).toEqual(body);
    expect(report).toHaveBeenCalledWith("draft-adj-1", { system: "backend", resource_type: "development_plan", resource_id: PLAN });
  });

  it("does not send a write the app does not expect, and falls back to recording the ID by hand", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({});
    const client = await managerWithDraft();
    const resolve = client.resolveDraft;
    client.resolveDraft = async (...args) => {
      const envelope = await resolve(...args);
      return { ...envelope, commit_plan: [{ endpoint_id: "BE-052", method: "POST", path: "/users", body: {}, endpoint_status: "confirmed" }] };
    };
    renderWithAi(<PlansHubView />, client);
    await openReviews(user);
    await user.click(await screen.findByRole("button", { name: "Approve plan" }));

    expect(await screen.findByLabelText("HR system plan ID")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save to HR system" })).toBeNull();
    expect(bcms.calls).toHaveLength(0);
  });

  it("keeps recording the ID by hand for sample personas", async () => {
    useSessionStore.setState({ devPersona: true });
    const user = userEvent.setup();
    const client = await managerWithDraft();
    renderWithAi(<PlansHubView />, client);
    await openReviews(user);
    await user.click(await screen.findByRole("button", { name: "Approve plan" }));

    expect(await screen.findByText(/Sample data: this screen does not save to the HR system/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save to HR system" })).toBeNull();
  });
});
