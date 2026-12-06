import { allUsers, getMockUser } from "@/config/mock-users";

import { getAssessment, levelDescription, reviewAiScore, saveAiAnswer, startAiAssessment, submitAiAssessment } from "../services/capability";

/**
 * Takes a submitted self-assessment through part 2: the employee answers the AI assessment (if they
 * have not yet) and the HRBP confirms every recommended score, so the reviewer can decide.
 */
export function readyForVerification(id: string) {
  const hrbp = getMockUser("user-priya");
  let a = getAssessment(hrbp, id)!;
  if (a.ai && (a.ai.status === "assigned" || a.ai.status === "started")) {
    const owner = allUsers().find((u) => u.email.toLowerCase() === a.employeeEmail.toLowerCase())!;
    startAiAssessment(owner, id, "text");
    const items = new Map(a.items.map((i) => [i.skillId, i]));
    for (const s of a.ai.skills) {
      const item = items.get(s.skillId)!;
      saveAiAnswer(owner, id, s.skillId, 0, `In my last project I did this. ${levelDescription(item.skillId, item.required)}`);
    }
    submitAiAssessment(owner, id);
    a = getAssessment(hrbp, id)!;
  }
  if (a.ai?.status === "scored") {
    for (const s of a.ai.skills) reviewAiScore(hrbp, id, s.skillId, { decision: "confirmed" });
  }
}
