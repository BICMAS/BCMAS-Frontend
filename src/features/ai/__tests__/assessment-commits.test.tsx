import type {
  AssessmentReportEnvelope,
  CommitInstruction,
  ScoringView,
} from "@ai/contracts";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeBcms, refuse } from "@/lib/bcms-client/__tests__/fake-bcms";
import { useSessionStore } from "@/stores/session-store";

import { AiApiError } from "../api/errors";
import { AssessmentsHubView } from "../components/assessments/assessments-hub-view";
import { MockAssessmentDelivery } from "../mocks/mock-assessment-delivery";
import { mockClient, renderWithAi } from "../testing";

const ASSESSMENT = "a1a1a1a1-1111-4222-8333-444455556666";
const REPORT = "c3c3c3c3-1111-4222-8333-444455556666";
/** BCMS's rubric row ids for the sample's three competencies. */
const ROWS: Record<string, string> = {
  "row-api": "b0000000-0000-4000-8000-000000000001",
  "row-inf": "b0000000-0000-4000-8000-000000000002",
  "row-ms": "b0000000-0000-4000-8000-000000000003",
};
const rubric = (row: string) =>
  `/talent/assessments/${ASSESSMENT}/rubric/${row}`;
const reports = `/talent/assessments/${ASSESSMENT}/reports`;

beforeEach(() => {
  sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_AUTH_MODE", "live");
  useSessionStore.setState({
    liveUser: { id: "live-1" } as never,
    devPersona: false,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  useSessionStore.setState({ liveUser: null, devPersona: false });
});

const SAMPLE = Object.fromEntries(
  Object.entries(ROWS).map(([sample, row]) => [row, sample]),
);
const toBcms = (view: ScoringView): ScoringView => {
  let json = JSON.stringify(view);
  for (const [sample, row] of Object.entries(ROWS))
    json = json.replaceAll(sample, row);
  return JSON.parse(json) as ScoringView;
};

/** The HR assessor's AI client, scoring a BCMS assessment whose rubric rows have BCMS ids. */
function assessor() {
  const client = mockClient("user-priya");
  const score = client.scoreAssessment;
  const review = client.reviewScoringSet;
  client.scoreAssessment = async (...args) => toBcms(await score(...args));
  client.reviewScoringSet = async (id, decision) =>
    toBcms(
      await review(id, {
        ...decision,
        items: decision.items?.map((i) => ({
          ...i,
          item_id: SAMPLE[i.item_id] ?? i.item_id,
        })),
      }),
    );
  return client;
}

const report = (
  status: string,
  commit: CommitInstruction[] = [],
  committed: string | null = null,
) =>
  ({
    draft: {
      draft_id: "draft-report-1",
      kind: "assessment_report",
      status,
      subject_employee_id: "emp-8721",
      payload: {
        report_type: "assessment_report",
        assessment_id: ASSESSMENT,
        assessment_type: "development",
        title: "Senior Solutions Architect capability assessment",
        subject: { type: "employee", id: "emp-8721" },
        objectives: [],
        methods: [],
        summary:
          "James meets the level for API Governance and has gaps in influence.",
        competencies: [
          {
            rubric_row_id: ROWS["row-inf"],
            skill_id: "skl-influence",
            skill_name: "Strategic Influence",
            required_level: 5,
            confirmed_level: 3,
            score_source: "ai_accepted",
            gap: 2,
            criteria_met: [],
            criteria_missing: [],
            evidence: [],
            feedback: "Explains trade-offs clearly to finance.",
          },
        ],
        strengths: ["Clear trade-off explanations"],
        development_needs: [],
        development_recommendations: [
          {
            skill_id: "skl-influence",
            recommendation: "Lead a cross-team design review.",
            catalogue_item_ids: [],
            scenario_ids: [],
          },
        ],
        participant_feedback: "Keep building stakeholder influence.",
        evidence_basis: "Assessor-confirmed scores.",
        validation: { passed: true, repaired: false, issues: [] },
      },
      provenance: {},
      approval_policy: {
        mode: "role_approval",
        approver_roles: ["hr_ld_admin"],
        commit_target: "backend",
        commit_endpoint_id: "BE-067",
      },
      disclaimer: "AI-drafted report for assessor review.",
      created_by: "user-ai",
      created_at: "2026-12-28T09:00:00Z",
      expires_at: "2027-01-28T09:00:00Z",
      resolution: committed
        ? {
            committed_ref: {
              system: "backend",
              resource_type: "assessment_report",
              resource_id: committed,
            },
          }
        : null,
    },
    version: 1,
    review_history: [],
    commit_plan: commit,
    can_resolve: status === "open",
    can_propose_edits: false,
  }) as unknown as AssessmentReportEnvelope;

const REPORT_BODY = {
  report: { summary: "…" },
  source: { type: "ai", draft_id: "draft-report-1" },
};

async function confirmScores(
  user: ReturnType<typeof userEvent.setup>,
  client: ReturnType<typeof assessor>,
) {
  renderWithAi(
    <AssessmentsHubView delivery={new MockAssessmentDelivery(0)} />,
    client,
  );
  await user.type(await screen.findByLabelText("Assessment ID"), ASSESSMENT);
  await user.click(screen.getByRole("button", { name: "Evaluate" }));
  await user.click(
    await screen.findByRole("button", { name: "Confirm scores" }),
  );
  await screen.findByText("Review outcome");
}

const scored = { assessment: { id: ASSESSMENT } };
const allScores = Object.fromEntries(
  Object.values(ROWS).map((row) => [`PATCH ${rubric(row)}`, scored]),
);

describe("Saving confirmed AI scores to BCMS (BE-063)", () => {
  it("saves every confirmed score, then lets the assessor draft the report", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms(allScores);
    const client = assessor();
    await confirmScores(user, client);

    const draft = screen.getByRole("button", {
      name: "Draft assessment report",
    }) as HTMLButtonElement;
    expect(draft.disabled).toBe(true);
    await user.click(
      screen.getByRole("button", { name: "Save scores to HR system" }),
    );

    expect(
      await screen.findByText("Confirmed scores saved to the HR system."),
    ).toBeTruthy();
    expect(bcms.calls.filter((c) => c.method !== "GET")).toHaveLength(3);
    expect(bcms.sent("PATCH", rubric(ROWS["row-inf"]!))[0]?.body).toMatchObject(
      { score: 3, score_source: "ai_accepted" },
    );
    expect(draft.disabled).toBe(false);
  });

  it("shows BCMS's refusal and only sends the unsaved scores again", async () => {
    const user = userEvent.setup();
    let refused = true;
    const bcms = fakeBcms({
      ...allScores,
      [`PATCH ${rubric(ROWS["row-inf"]!)}`]: () => {
        if (!refused) return scored;
        refused = false;
        return refuse(
          409,
          "NOT_SUBMITTED",
          "The employee has not submitted this assessment yet",
        );
      },
    });
    await confirmScores(user, assessor());
    await user.click(
      screen.getByRole("button", { name: "Save scores to HR system" }),
    );

    expect(
      await screen.findByText(
        "The employee has not submitted this assessment yet",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "1 of 3 scores saved to the HR system. Try again to save the rest.",
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(
      await screen.findByText("Confirmed scores saved to the HR system."),
    ).toBeTruthy();
    expect(bcms.sent("PATCH", rubric(ROWS["row-api"]!))).toHaveLength(1);
    expect(bcms.sent("PATCH", rubric(ROWS["row-inf"]!))).toHaveLength(2);
    expect(bcms.sent("PATCH", rubric(ROWS["row-ms"]!))).toHaveLength(1);
  });

  it("does not send a score to any other assessment", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({});
    const client = assessor();
    const review = client.reviewScoringSet;
    client.reviewScoringSet = async (...args) => {
      const view = await review(...args);
      const [first, ...rest] = view.review!.commit_plan;
      const elsewhere = {
        ...first!,
        path: `/talent/assessments/b0000000-0000-4000-8000-000000000009/rubric/${ROWS["row-api"]}`,
      };
      return {
        ...view,
        review: { ...view.review!, commit_plan: [elsewhere, ...rest] },
      };
    };
    await confirmScores(user, client);

    expect(
      await screen.findByText(/This screen cannot save them to the HR system/),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Save scores to HR system" }),
    ).toBeNull();
    expect(bcms.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("asks for a whole-number override", async () => {
    const user = userEvent.setup();
    fakeBcms({});
    renderWithAi(
      <AssessmentsHubView delivery={new MockAssessmentDelivery(0)} />,
      assessor(),
    );
    await user.type(await screen.findByLabelText("Assessment ID"), ASSESSMENT);
    await user.click(screen.getByRole("button", { name: "Evaluate" }));
    await user.click(
      (await screen.findAllByRole("radio", { name: "Override" }))[0]!,
    );
    await user.type(screen.getAllByLabelText("Score (1–5)")[0]!, "2.5");
    await user.type(screen.getAllByLabelText("Reason")[0]!, "Partly observed");

    expect(
      (
        screen.getByRole("button", {
          name: "Confirm scores",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.getByText(
        "Give a whole-number score from 1 to 5 and a reason for every override.",
      ),
    ).toBeTruthy();
  });
});

describe("Saving an approved AI report to BCMS (BE-067)", () => {
  function withReport(client: ReturnType<typeof assessor>) {
    let envelope = report("open");
    client.draftAssessmentReport = async () => envelope;
    client.resolveDraft = async () => {
      envelope = report("accepted", [
        {
          endpoint_id: "BE-067",
          method: "POST",
          path: reports,
          body: REPORT_BODY,
          endpoint_status: "available",
        },
      ]);
      return envelope;
    };
    const commit = vi.fn(
      async () => (envelope = report("committed", [], REPORT)),
    );
    client.reportCommit = commit;
    return commit;
  }

  async function draftReport(
    user: ReturnType<typeof userEvent.setup>,
    client: ReturnType<typeof assessor>,
  ) {
    await confirmScores(user, client);
    await user.click(
      screen.getByRole("button", { name: "Save scores to HR system" }),
    );
    await screen.findByText("Confirmed scores saved to the HR system.");
    await user.click(
      screen.getByRole("button", { name: "Draft assessment report" }),
    );
  }

  it("shows the report, and saves it once approved and tells the AI service its ID", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({
      ...allScores,
      [`POST ${reports}`]: {
        report: { id: REPORT, created_at: "2026-12-28T10:00:00Z" },
      },
    });
    const client = assessor();
    const commit = withReport(client);
    await draftReport(user, client);

    expect(
      await screen.findByText(
        "James meets the level for API Governance and has gaps in influence.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Explains trade-offs clearly to finance."),
    ).toBeTruthy();
    expect(screen.getByText("Lead a cross-team design review.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve report" }));
    await user.click(
      await screen.findByRole("button", { name: "Save report to HR system" }),
    );

    expect(
      await screen.findByText(`Saved to the HR system as report ${REPORT}.`),
    ).toBeTruthy();
    expect(bcms.sent("POST", reports)[0]?.body).toEqual(REPORT_BODY);
    expect(commit).toHaveBeenCalledWith("draft-report-1", {
      system: "backend",
      resource_type: "assessment_report",
      resource_id: REPORT,
    });
  });

  it("never saves the report twice when only telling the AI service failed", async () => {
    const user = userEvent.setup();
    const bcms = fakeBcms({
      ...allScores,
      [`POST ${reports}`]: {
        report: { id: REPORT, created_at: "2026-12-28T10:00:00Z" },
      },
    });
    const client = assessor();
    const commit = withReport(client);
    commit.mockRejectedValueOnce(
      new AiApiError("network_error", "The AI service is unavailable.", {
        status: 503,
      }),
    );
    await draftReport(user, client);
    await user.click(
      await screen.findByRole("button", { name: "Approve report" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Save report to HR system" }),
    );

    expect(
      await screen.findByText(
        /Saved to the HR system as report .*, but the AI service has not recorded it yet/,
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText(`Saved to the HR system as report ${REPORT}.`),
    ).toBeTruthy();
    expect(bcms.sent("POST", reports)).toHaveLength(1);
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it("shows BCMS's refusal and does not record a commit", async () => {
    const user = userEvent.setup();
    fakeBcms({
      ...allScores,
      [`POST ${reports}`]: refuse(
        403,
        "FORBIDDEN",
        "You do not have permission to do this",
      ),
    });
    const client = assessor();
    const commit = withReport(client);
    await draftReport(user, client);
    await user.click(
      await screen.findByRole("button", { name: "Approve report" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Save report to HR system" }),
    );

    expect(
      await screen.findByText("You do not have permission to do this"),
    ).toBeTruthy();
    expect(commit).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Save report to HR system" }),
    ).toBeTruthy();
  });
});
