"""Skills library suggestions, called by the app's Skills Library with the signed-in user's token."""

from __future__ import annotations

from fastapi import APIRouter, Request

from cfp_ai.agents.framework.library_skills import (
    SuggestLibrarySkillsCapability,
    SuggestLibrarySkillsRequest,
    SuggestLibrarySkillsResponse,
)
from cfp_ai.auth.dependencies import CurrentPrincipal

router = APIRouter(prefix="/v1/skill-library", tags=["skills library"])


@router.post("/suggestions", response_model=SuggestLibrarySkillsResponse)
async def suggest_library_skills(
    request: Request, body: SuggestLibrarySkillsRequest, principal: CurrentPrincipal
) -> SuggestLibrarySkillsResponse:
    container = request.app.state.container
    capability = container.capabilities.resolve("skill_library.suggest", principal, container.deps)
    assert isinstance(capability, SuggestLibrarySkillsCapability)
    return await capability.suggest(principal, body, request.state.request_id)
