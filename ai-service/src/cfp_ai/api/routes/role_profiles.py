"""Job role skills profiles, called by the BCMS backend with the signed-in user's token."""

from __future__ import annotations

from fastapi import APIRouter, Request

from cfp_ai.agents.framework.role_profile import (
    GenerateRoleProfileCapability,
    RoleProfileRequest,
    RoleProfileResponse,
)
from cfp_ai.auth.dependencies import CurrentPrincipal

router = APIRouter(prefix="/v1/role-profiles", tags=["role profiles"])


@router.post("/generate", response_model=RoleProfileResponse)
async def generate_role_profile(
    request: Request, body: RoleProfileRequest, principal: CurrentPrincipal
) -> RoleProfileResponse:
    container = request.app.state.container
    capability = container.capabilities.resolve("role_profile.generate", principal, container.deps)
    assert isinstance(capability, GenerateRoleProfileCapability)
    return await capability.generate(principal, body, request.state.request_id)
