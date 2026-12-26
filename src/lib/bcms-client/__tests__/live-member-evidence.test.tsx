import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { LiveMemberDetail } from "@/features/manager/components/live-team";
import type { BcmsEvidence } from "@/features/me/services/live-growth";
import type { MemberCapabilities } from "@/lib/bcms-client/types";

import { fakeBcms, type Call } from "./fake-bcms";

vi.mock("next/navigation", () => ({ usePathname: () => "/manager/team", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

const MEMBER = "f0000000-0000-4000-8000-000000000002";
const EVIDENCE = "3c4d5e6f-7081-4c92-8da3-b4c5d6e7f809";
const FILE = "4d5e6f70-8192-4da3-9eb4-c5d6e7f8091a";

const member: MemberCapabilities = {
  id: MEMBER,
  employeeCode: "E-002",
  fullName: "Marcus Bello",
  email: "marcus@acme.example",
  mappingStatus: "aligned",
  jobRole: { id: "r1", title: "Sales Lead" },
  department: null,
  summary: { skillsRequired: 0, skillsVerified: 0, pendingVerification: 0, notAssessed: 0, lastSubmittedAt: null, score: null },
  skills: [],
};

const evidence = (o: Partial<BcmsEvidence> = {}): BcmsEvidence => ({
  id: EVIDENCE,
  title: "Q3 pricing deck",
  kind: "work",
  notes: "Used with three key accounts.",
  workDate: null,
  goal: { id: "g1", title: "Lead pricing talks" },
  skill: null,
  files: [{ id: FILE, fileName: "deck.pdf", mimeType: "application/pdf", size: 2048, url: "" }],
  review: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  ...o,
});

const reviewed = (call: Call) => {
  const body = call.body as { status: "accepted" | "needs_more"; note?: string };
  return { evidence: evidence({ review: { status: body.status, note: body.note ?? null, reviewer: { id: "m1", name: "Hana Malik" }, at: "2026-12-20T09:00:00.000Z" } }) };
};

const bcmsWith = (extra: Record<string, unknown> = {}) =>
  fakeBcms({
    [`GET /manager/team/members/${MEMBER}/capabilities`]: { member },
    [`GET /manager/team/members/${MEMBER}/evidence`]: { evidence: [evidence()] },
    [`POST /manager/team/members/${MEMBER}/evidence/${EVIDENCE}/review`]: reviewed,
    ...extra,
  });

const panel = async () => (await screen.findByRole("region", { name: "Evidence" })) as HTMLElement;

describe("A report's evidence in the Manager Hub", () => {
  it("lists their evidence, awaiting review", async () => {
    bcmsWith();
    render(<LiveMemberDetail memberId={MEMBER} />);
    const list = await panel();
    expect(await within(list).findByText("Q3 pricing deck")).toBeTruthy();
    expect(within(list).getByText("Awaiting Review")).toBeTruthy();
    expect(within(list).getByText(/Goal: Lead pricing talks/)).toBeTruthy();
    expect(within(list).getByRole("button", { name: "deck.pdf" })).toBeTruthy();
  });

  it("accepts a piece of evidence", async () => {
    const bcms = bcmsWith();
    render(<LiveMemberDetail memberId={MEMBER} />);
    const list = await panel();
    await userEvent.click(await within(list).findByRole("button", { name: "Accept" }));
    await waitFor(() => expect(bcms.sent("POST", `/manager/team/members/${MEMBER}/evidence/${EVIDENCE}/review`)[0]?.body).toEqual({ status: "accepted" }));
    expect(await within(list).findByText("Accepted")).toBeTruthy();
    expect((within(list).getByRole("button", { name: "Accept" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("asks for more, with a note", async () => {
    const bcms = bcmsWith();
    render(<LiveMemberDetail memberId={MEMBER} />);
    const list = await panel();
    await userEvent.click(await within(list).findByRole("button", { name: "Ask for More" }));
    const send = within(list).getByRole("button", { name: "Send" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(within(list).getByLabelText("What more do you need?"), "Add the account results.");
    await userEvent.click(send);
    await waitFor(() =>
      expect(bcms.sent("POST", `/manager/team/members/${MEMBER}/evidence/${EVIDENCE}/review`)[0]?.body).toEqual({ status: "needs_more", note: "Add the account results." }),
    );
    expect(await within(list).findByText("More Needed")).toBeTruthy();
    expect(within(list).getByText("You asked: Add the account results.")).toBeTruthy();
  });

  it("says when there is no evidence yet", async () => {
    bcmsWith({ [`GET /manager/team/members/${MEMBER}/evidence`]: { evidence: [] } });
    render(<LiveMemberDetail memberId={MEMBER} />);
    expect(await within(await panel()).findByText("They have not added any evidence yet.")).toBeTruthy();
  });
});
