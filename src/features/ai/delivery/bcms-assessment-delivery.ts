import { bcmsGet, bcmsSend, type BcmsFailure } from "@/lib/bcms-client";

import { AiApiError } from "../api/errors";
import type { AssessmentDelivery, AssignedAssessment, DeliveryAssessment, ItemResponse } from "./assessment-delivery";

/**
 * Assessment delivery from BCMS, for someone signed in through BCMS. BCMS answers in the shapes the
 * player already uses (its BE-072, BE-069 and BE-073):
 *
 *   GET  /me/assessments                          { assessments }
 *   GET  /talent/assessments/:id/delivery         { assessment }  (no answer key)
 *   POST /talent/assessments/:id/responses        { status, submitted_at }
 */

const CODES: Record<number, AiApiError["code"]> = {
  400: "invalid_request",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  422: "invalid_request",
};

/** A refused BCMS call as the AI screens' error, with what to fix when BCMS says. */
function failure(reply: BcmsFailure, endpoint: string): AiApiError {
  const missing = (reply.details as { missing?: string[] } | null)?.missing;
  const message = missing?.length ? `${reply.message}: ${missing.join(", ")}` : reply.message;
  return new AiApiError(CODES[reply.status] ?? "upstream_unavailable", message, {
    status: reply.status,
    retryable: reply.status >= 500 || reply.status === 0,
    backendEndpointIds: [endpoint],
  });
}

export class BcmsAssessmentDelivery implements AssessmentDelivery {
  readonly connected = true;

  async listAssigned(): Promise<AssignedAssessment[]> {
    const reply = await bcmsGet<{ assessments: AssignedAssessment[] }>("/me/assessments");
    if (!reply.ok) throw failure(reply, "BE-072");
    return reply.data.assessments;
  }

  async getAssessment(assessmentId: string): Promise<DeliveryAssessment> {
    const reply = await bcmsGet<{ assessment: DeliveryAssessment }>(`/talent/assessments/${encodeURIComponent(assessmentId)}/delivery`);
    if (!reply.ok) throw failure(reply, "BE-069");
    return reply.data.assessment;
  }

  async submit(assessmentId: string, responses: ItemResponse[]): Promise<{ status: "submitted"; submitted_at: string }> {
    const reply = await bcmsSend<{ status: "submitted"; submitted_at: string }>(
      "POST",
      `/talent/assessments/${encodeURIComponent(assessmentId)}/responses`,
      { responses },
    );
    if (!reply.ok) throw failure(reply, "BE-073");
    return reply.data;
  }
}
