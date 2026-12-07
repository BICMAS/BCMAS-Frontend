import { allUsers, getMockUser } from "@/config/mock-users";

import { getAssessment, levelDescription, saveInterviewAnswer, startInterview, submitInterview } from "../services/capability";

/**
 * Takes a submitted self-assessment through the AI Avatar interview (if the employee has not finished
 * it): each main question is answered with the required level's description, so BCMS recommends the
 * required level or higher. The manager can then verify.
 */
export function readyForVerification(id: string) {
  const a = getAssessment(getMockUser("user-sarah"), id)!;
  const talk = a.interview;
  if (!talk || talk.status === "submitted") return;
  const owner = allUsers().find((u) => u.email.toLowerCase() === a.employeeEmail.toLowerCase())!;
  startInterview(owner, id, { mode: "text", consent: true });
  for (const item of a.items) {
    const index = getAssessment(owner, id)!.interview!.turns.findIndex((t) => t.skillId === item.skillId && t.kind === "core");
    saveInterviewAnswer(owner, id, index, `In my last project I did this. ${levelDescription(item.skillId, item.required)}`);
  }
  submitInterview(owner, id);
}

/** The BCMS-recommended level for a skill, as the manager sees it. */
export function recommendedLevel(id: string, skillId: string) {
  return getAssessment(getMockUser("user-michael"), id)!.items.find((i) => i.skillId === skillId)!.recommendation?.level ?? null;
}
