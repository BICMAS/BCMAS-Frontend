import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import JSZip from "jszip";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMockUser } from "@/config/mock-users";
import { getNavigationConfig } from "@/config/navigation";
import { resetLibrary } from "@/features/assessment-library/services/central-library";
import { resetOrgLibrary } from "@/features/assessment-library/services/org-library";
import { mockClient, renderWithAi } from "@/features/ai/testing";
import { isPublicPath } from "@/lib/bcms-api/public-paths";

import { CvBankView } from "../components/cv-bank-view";
import { PublicApplicationView } from "../components/public-application-view";
import { WithdrawCvView } from "../components/withdraw-cv-view";
import {
  addApplicationToBank,
  addCvToBank,
  cvBankCounts,
  cvBankEmails,
  emptyCvBankInput,
  getCvBankEntry,
  inviteToApply,
  listCvBank,
  purgeExpiredCvs,
  removeFromBank,
  saveFitCheck,
  withdrawalFor,
  withdrawCv,
  type CvBankInput,
} from "../services/cv-bank";
import { RecruitmentError, listApplications, listOutbox, recruitmentStore, resetRecruitment, submitApplication } from "../services/vacancies";

// CV bank: CVs kept, with the person's consent, for HRBPs to use when new roles open.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/talent/cv-bank",
  useSearchParams: () => new URLSearchParams(),
}));

const session = vi.hoisted(() => ({ userId: "user-priya", organisationId: "org-gec" }));
vi.mock("@/stores/session-store", async () => {
  const { getMockUser: user } = await import("@/config/mock-users");
  const state = () => ({ user: user(session.userId), userId: session.userId, organisationId: session.organisationId });
  const useSessionStore = Object.assign(<T,>(selector: (s: ReturnType<typeof state>) => T) => selector(state()), {
    persist: { onFinishHydration: () => () => {}, hasHydrated: () => true },
    getState: state,
  });
  return { useSessionStore };
});

const GEC = "org-gec";
const HRBP = getMockUser("user-priya").name;
const SALES = "vac-sales-exec";

function hrInput(overrides: Partial<CvBankInput> = {}): CvBankInput {
  return {
    ...emptyCvBankInput(),
    fullName: "Kemi Lawal",
    email: "Kemi.Lawal@example.com",
    location: "Lagos",
    headline: "Field sales, beverages",
    cv: { fileName: "Kemi_CV.pdf", sizeBytes: 90_000, mimeType: "application/pdf" },
    cvText: "Kemi Lawal\nSales Representative, Delta Drinks, Lagos.\nI negotiated listing terms with 35 outlets and planned weekly routes.",
    consentConfirmed: true,
    consentNote: "Agreed by email on 3 March.",
    ...overrides,
  };
}

async function docx(lines: string[]) {
  const zip = new JSZip();
  const body = lines.map((l) => `<w:p><w:r><w:t>${l}</w:t></w:r></w:p>`).join("");
  zip.file("word/document.xml", `<w:document><w:body>${body}</w:body></w:document>`);
  const data = await zip.generateAsync({ type: "arraybuffer" });
  return new File([data], "Dami_CV.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

beforeEach(() => {
  resetLibrary();
  resetOrgLibrary();
  resetRecruitment();
  session.userId = "user-priya";
  session.organisationId = GEC;
});

describe("CV bank rules", () => {
  it("starts with the sample CVs, all with recorded consent", () => {
    const bank = listCvBank(GEC);
    expect(bank.map((e) => e.fullName)).toEqual(["Adaeze Okonkwo", "Tunde Bakare", "Ngozi Uche"]);
    expect(bank.every((e) => e.consentText.includes("CV bank") && e.consentAt && e.consentRecordedBy)).toBe(true);
    expect(listCvBank("org-other")).toEqual([]);
  });

  it("searches every word across details and CV text, and filters by location", () => {
    expect(listCvBank(GEC, { query: "dairies" }).map((e) => e.fullName)).toEqual(["Tunde Bakare"]);
    expect(listCvBank(GEC, { query: "negotiated retail" }).map((e) => e.fullName)).toEqual(["Adaeze Okonkwo"]);
    expect(listCvBank(GEC, { query: "negotiated" }).length).toBe(2);
    expect(listCvBank(GEC, { location: "ibadan" }).map((e) => e.fullName)).toEqual(["Ngozi Uche"]);
  });

  it("lets HR add a CV only with the person's recorded agreement, and emails them a removal link", () => {
    expect(() => addCvToBank(GEC, hrInput({ consentConfirmed: false }), HRBP)).toThrow(RecruitmentError);
    expect(() => addCvToBank(GEC, hrInput({ consentNote: "" }), HRBP)).toThrow(/how and when/);
    expect(() => addCvToBank(GEC, hrInput({ cv: null }), HRBP)).toThrow(/CV file/);

    const id = addCvToBank(GEC, hrInput(), HRBP);
    const entry = getCvBankEntry(GEC, id)!;
    expect(entry).toMatchObject({ email: "kemi.lawal@example.com", source: "hr_added", consentRecordedBy: HRBP, consentNote: "Agreed by email on 3 March." });
    const months = (new Date(entry.expiresAt).getTime() - new Date(entry.addedAt).getTime()) / (30.4 * 86_400_000);
    expect(Math.round(months)).toBe(12);
    const [mail] = cvBankEmails(GEC, id);
    expect(mail).toMatchObject({ kind: "cv_bank_added", to: "kemi.lawal@example.com", vacancyId: null });
    expect(mail!.body).toContain(`/withdraw-cv/${entry.withdrawToken}`);
  });

  it("renews the same person's entry instead of adding a second one", () => {
    const first = addCvToBank(GEC, hrInput(), HRBP);
    const again = addCvToBank(GEC, hrInput({ email: "kemi.lawal@example.com", headline: "Key accounts" }), HRBP);
    expect(again).toBe(first);
    expect(listCvBank(GEC, { query: "kemi" })).toHaveLength(1);
    expect(getCvBankEntry(GEC, first)!.history.map((h) => h.action)).toEqual(["Added", "Renewed"]);
  });

  it("deletes CVs past their consent period", () => {
    recruitmentStore.data().cvBank.find((e) => e.id === "cvb-ngozi")!.expiresAt = new Date(Date.now() - 1000).toISOString();
    expect(listCvBank(GEC).map((e) => e.id)).not.toContain("cvb-ngozi");
    expect(purgeExpiredCvs()).toBe(1);
    expect(recruitmentStore.data().cvBank.some((e) => e.id === "cvb-ngozi")).toBe(false);
    expect(withdrawalFor("wd-cvb-ngozi")).toBeNull();
  });

  it("lets the person remove their own CV with their link, and HR remove one", () => {
    expect(withdrawalFor("wd-cvb-tunde")).toEqual({ organisationName: "Global Enterprise Corp", fullName: "Tunde Bakare" });
    withdrawCv("wd-cvb-tunde");
    expect(getCvBankEntry(GEC, "cvb-tunde")).toBeNull();
    expect(() => withdrawCv("wd-cvb-tunde")).toThrow(/already been removed/);
    removeFromBank(GEC, "cvb-ngozi");
    expect(cvBankCounts(GEC).total).toBe(1);
  });

  it("invites a banked person to apply through the public link, once, and not if they already applied", () => {
    expect(() => inviteToApply(GEC, "cvb-adaeze", SALES, HRBP)).toThrow(/already applied/);
    expect(() => inviteToApply(GEC, "cvb-tunde", "vac-kam", HRBP)).toThrow(/not published/);
    inviteToApply(GEC, "cvb-tunde", SALES, HRBP);
    const mail = listOutbox(GEC, SALES).find((m) => m.kind === "cv_bank_invitation")!;
    expect(mail).toMatchObject({ to: "tunde.bakare@example.com", applicationId: null, cvBankEntryId: "cvb-tunde" });
    expect(mail.body).toContain("/apply/gec-sales-executive-7k2p");
    expect(mail.body).toContain("/withdraw-cv/wd-cvb-tunde");
    expect(() => inviteToApply(GEC, "cvb-tunde", SALES, HRBP)).toThrow(/already been invited/);
    // Inviting never makes an application; the person applies themselves.
    expect(listApplications(GEC, SALES).some((a) => a.email === "tunde.bakare@example.com")).toBe(false);
  });

  it("keeps fit checks per vacancy as screening signals", async () => {
    const result = await mockClient("user-priya").analyzeCv({
      role_title: "Sales Executive",
      requirements: [{ skill_name: "Negotiation", category: "technical", target_level: "Proficient" }],
      cv_text: getCvBankEntry(GEC, "cvb-tunde")!.cvText!,
    });
    saveFitCheck(GEC, "cvb-tunde", SALES, result, HRBP);
    saveFitCheck(GEC, "cvb-tunde", SALES, result, HRBP);
    const entry = getCvBankEntry(GEC, "cvb-tunde")!;
    expect(entry.matches).toHaveLength(1);
    expect(entry.matches[0]).toMatchObject({ vacancyId: SALES, vacancyTitle: "Sales Executive", analysis: { analysedBy: HRBP } });
  });

  it("adds a candidate who opted in while applying, without touching the application", () => {
    const { applicationId } = submitApplication("gec-sales-executive-7k2p", {
      fullName: "Dami Bello",
      email: "dami.bello@example.com",
      confirmEmail: "dami.bello@example.com",
      phone: "",
      cv: { fileName: "Dami_CV.pdf", sizeBytes: 1000, mimeType: "application/pdf" },
      consent: true,
      cvText: "Dami Bello. I negotiated contracts with 30 distributors.",
    });
    const id = addApplicationToBank(applicationId);
    expect(getCvBankEntry(GEC, id)).toMatchObject({ source: "application", applicationId, consentRecordedBy: "Candidate", fromVacancy: "Sales Executive" });
    expect(listApplications(GEC, SALES).find((a) => a.id === applicationId)!.stage).toBe("new_application");
  });
});

describe("CV bank page", () => {
  it("is in the HRBP's Talent menu and the removal page needs no login", () => {
    const talent = getNavigationConfig("hr_ld_admin").sections.flatMap((s) => s.items).find((i) => i.href === "/talent");
    expect(talent?.children?.some((i) => i.href === "/talent/cv-bank" && i.label === "CV Bank")).toBe(true);
    expect(isPublicPath("/withdraw-cv/abc")).toBe(true);
    expect(isPublicPath("/talent/cv-bank")).toBe(false);
  });

  it("searches, checks fit against a vacancy and invites a match to apply", async () => {
    const user = userEvent.setup();
    renderWithAi(<CvBankView />, mockClient("user-priya"));
    expect(await screen.findByText("Tunde Bakare")).toBeTruthy();

    await user.type(screen.getByLabelText("Search the CV bank"), "shift");
    expect(screen.getByText("Ngozi Uche")).toBeTruthy();
    expect(screen.queryByText("Tunde Bakare")).toBeNull();
    await user.clear(screen.getByLabelText("Search the CV bank"));

    await user.selectOptions(screen.getByLabelText("Compare with vacancy"), SALES);
    expect(screen.getByText(/never reject anyone/)).toBeTruthy();
    const tundeRow = screen.getByText("Tunde Bakare").closest("tr")!;
    await user.click(within(tundeRow).getByRole("button", { name: "Check fit" }));
    await waitFor(() => expect(getCvBankEntry(GEC, "cvb-tunde")!.matches).toHaveLength(1));

    const adaezeRow = screen.getByText("Adaeze Okonkwo").closest("tr")!;
    expect(within(adaezeRow).getByRole("button", { name: "Invite Adaeze Okonkwo to apply" }).hasAttribute("disabled")).toBe(true);
    await user.click(within(screen.getByText("Tunde Bakare").closest("tr")!).getByRole("button", { name: "Invite Tunde Bakare to apply" }));
    expect(listOutbox(GEC, SALES).some((m) => m.kind === "cv_bank_invitation" && m.to === "tunde.bakare@example.com")).toBe(true);
  });

  it("adds a CV from HR only after the person's agreement is recorded", async () => {
    const user = userEvent.setup();
    renderWithAi(<CvBankView />, mockClient("user-priya"));
    await user.click(await screen.findByRole("button", { name: "Add CV" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/^Full name/), "Dami Bello");
    await user.type(within(dialog).getByLabelText(/^Email/), "dami.bello@example.com");
    await user.upload(within(dialog).getByLabelText("CV file"), await docx(["Dami Bello", "Area sales manager for 30 key distributors."]));
    await waitFor(() => expect(within(dialog).queryByText("Reading the CV…")).toBeNull());
    await user.click(within(dialog).getByRole("button", { name: "Add to CV bank" }));
    expect(within(dialog).getByText("Only add a CV when the person has agreed to the CV bank.")).toBeTruthy();
    expect(listCvBank(GEC, { query: "dami" })).toHaveLength(0);

    await user.click(within(dialog).getByLabelText("The person agreed to this"));
    await user.type(within(dialog).getByLabelText(/How and when/), "Referred by Tunde; agreed by phone today.");
    await user.click(within(dialog).getByRole("button", { name: "Add to CV bank" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [entry] = listCvBank(GEC, { query: "dami" });
    expect(entry).toMatchObject({ consentRecordedBy: HRBP, cvText: expect.stringContaining("Area sales manager") });
  });

  it("is only for HRBPs", () => {
    session.userId = "user-james";
    renderWithAi(<CvBankView />, mockClient("user-james"));
    return screen.findByText(/Vacancy management is for HRBPs/);
  });
});

describe("Candidates choose whether their CV is kept", () => {
  async function apply(keep: boolean) {
    const user = userEvent.setup();
    const { container } = render(<PublicApplicationView token="gec-sales-executive-7k2p" />);
    await user.click(screen.getByRole("button", { name: "Apply Now" }));
    expect(screen.getByText(/Keep my CV in Global Enterprise Corp's CV bank for 12 months/)).toBeTruthy();
    await user.type(screen.getByLabelText(/^Full name/), "Dami Bello");
    await user.type(screen.getByLabelText(/^Email/), "dami.bello@example.com");
    await user.type(screen.getByLabelText(/^Confirm email/), "dami.bello@example.com");
    await user.upload(container.querySelector('input[type="file"]') as HTMLInputElement, await docx(["Dami Bello", "Area sales manager."]));
    await waitFor(() => expect(screen.queryByText("Reading your CV…")).toBeNull());
    await user.click(screen.getByLabelText("I agree to the privacy and consent statement"));
    if (keep) await user.click(screen.getByLabelText("Keep my CV for other roles"));
    await user.click(screen.getByRole("button", { name: "Submit Application" }));
    expect(await screen.findByText("Application submitted")).toBeTruthy();
  }

  it("does not keep the CV unless the candidate opts in", async () => {
    await apply(false);
    expect(listCvBank(GEC, { query: "dami" })).toHaveLength(0);
    expect(screen.queryByText(/also in our CV bank/)).toBeNull();
  });

  it("keeps the CV when the candidate opts in", async () => {
    await apply(true);
    expect(screen.getByText(/also in our CV bank/)).toBeTruthy();
    expect(listCvBank(GEC, { query: "dami" })[0]).toMatchObject({ source: "application", consentRecordedBy: "Candidate" });
  });
});

describe("Removal page", () => {
  it("removes the CV when the person confirms", async () => {
    const user = userEvent.setup();
    render(<WithdrawCvView token="wd-cvb-tunde" />);
    expect(screen.getByText(/Tunde Bakare, your CV is kept/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove my CV" }));
    expect(screen.getByText("Your CV has been removed")).toBeTruthy();
    expect(getCvBankEntry(GEC, "cvb-tunde")).toBeNull();
  });

  it("explains an unknown link", () => {
    render(<WithdrawCvView token="nope" />);
    expect(screen.getByText("This link is not valid")).toBeTruthy();
  });
});

describe("CV bank page", () => {
  it("renders as the app serves it, with no AI connection open", async () => {
    const { default: Page } = await import("@/app/(tenant)/talent/cv-bank/page");
    render(<Page />);
    expect(await screen.findByRole("heading", { name: "CV Bank" })).toBeTruthy();
  });
});
