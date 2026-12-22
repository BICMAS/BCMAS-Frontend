import { BackendAssessmentDelivery, type AssessmentDelivery } from "./assessment-delivery";
import { BcmsAssessmentDelivery } from "./bcms-assessment-delivery";

export * from "./assessment-delivery";
export { BcmsAssessmentDelivery } from "./bcms-assessment-delivery";

/** `live`: signed in through BCMS, which now delivers assessments (BE-069, BE-072, BE-073). */
export async function createAssessmentDelivery({ live = false }: { live?: boolean } = {}): Promise<AssessmentDelivery> {
  if (live) return new BcmsAssessmentDelivery();
  // Literal env checks (inlined at build time) so production builds drop the mock entirely.
  if (process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_AI_MODE === "mock") {
    const { MockAssessmentDelivery } = await import("../mocks/mock-assessment-delivery");
    return new MockAssessmentDelivery();
  }
  return new BackendAssessmentDelivery();
}
