import { AI_BFF_BASE, toError } from "@/features/ai/api/http-client";
import { AiApiError } from "@/features/ai/api/errors";
import { type BcmsSkill, updateSkill } from "@/features/skills/services/live-skills";
import { bcmsSend } from "@/lib/bcms-client";
import type { SkillCategory } from "@/lib/mock/types";

/**
 * "Generate with AI" in the Skills Library: the AI service suggests skills the library lacks
 * (`POST /v1/skill-library/suggestions`, through the app's AI route with the BCMS sign-in), and the
 * ones HR keeps are saved to BCMS as draft skills (created, then made inactive, as BCMS has no
 * draft status of its own).
 */

export type LibraryRole = { title: string; department: string | null };

export type SuggestionRequest = {
  focus: string;
  categories: SkillCategory[];
  count: number;
  existing_skills: string[];
  roles: LibraryRole[];
  departments: string[];
};

export type SuggestedSkill = { name: string; category: SkillCategory; description: string; reason: string };
export type Suggestions = { skills: SuggestedSkill[]; warnings: string[] };

export const SUGGESTIONS_PATH = "/v1/skill-library/suggestions";

export async function suggestLibrarySkills(request: SuggestionRequest, fetchImpl: typeof fetch = fetch): Promise<Suggestions> {
  let response: Response;
  try {
    response = await fetchImpl(`${AI_BFF_BASE}${SUGGESTIONS_PATH}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
  } catch {
    throw new AiApiError("network_error", "The AI service could not be reached. Check your connection and try again.", { retryable: true });
  }
  if (!response.ok) throw await toError(response);
  return (await response.json()) as Suggestions;
}

/** The request from what the Skills Library knows: its skills, and the organisation's job roles. */
export function suggestionRequest(
  options: { focus: string; categories: SkillCategory[]; count: number },
  existing: string[],
  roles: LibraryRole[],
): SuggestionRequest {
  const departments = [...new Set(roles.map((r) => r.department).filter((d): d is string => Boolean(d)))].sort();
  return {
    focus: options.focus.trim(),
    categories: options.categories,
    count: options.count,
    existing_skills: existing,
    roles: roles.slice(0, 500),
    departments: departments.slice(0, 300),
  };
}

export type DraftResult = { added: BcmsSkill[]; existing: string[]; failed: { name: string; message: string }[] };

/** Saves each kept suggestion as a draft skill, one after another; a name BCMS already has is skipped. */
export async function addDraftSkills(skills: SuggestedSkill[]): Promise<DraftResult> {
  const result: DraftResult = { added: [], existing: [], failed: [] };
  for (const skill of skills) {
    const created = await bcmsSend<{ skill: BcmsSkill }>("POST", "/skills", {
      name: skill.name,
      category: skill.category,
      description: skill.description,
    });
    if (!created.ok) {
      if (created.code === "SKILL_EXISTS") result.existing.push(skill.name);
      else result.failed.push({ name: skill.name, message: created.message });
      continue;
    }
    const draft = await updateSkill(created.data.skill.id, { isActive: false });
    // Saved but still active: it is in the library, only not marked as a draft.
    result.added.push(draft.ok ? draft.data.skill : created.data.skill);
  }
  return result;
}
