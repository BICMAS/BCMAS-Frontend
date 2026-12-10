"""role_profile.generate: the endpoint the BCMS backend calls for "Generate & Review"."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from cfp_ai.agents.framework.role_profile import (
    RoleProfileLLM,
    RoleProfileRequest,
    check_access,
    finalise,
    profile_rules,
)
from cfp_ai.auth.verifier import IntrospectionTokenVerifier
from cfp_ai.errors import AppError
from tests.conftest import auth, make_principal

URL = "/v1/role-profiles/generate"
TENANT = make_principal("priya").tenant_id


def body(**overrides: Any) -> dict[str, Any]:
    """Exactly what the backend's src/lib/aiService.js sends."""
    return {
        "tenant_id": TENANT,
        "role": {"id": "r1", "title": "Cyber Security Analyst", "department": "IT", "objective": ""},
        "job_description": "Responsible for SOC monitoring and incident response.",
        "knowledge_sources": {"internal_framework": True, "industry_standards": True},
        **overrides,
    }


def skill(name: str, source: str = "job_description") -> dict[str, Any]:
    return {
        "name": name,
        "category": "technical",
        "description": "d",
        "required_level": 4,
        "importance": "important",
        "source": source,
    }


def test_hr_gets_a_draft_profile(client: TestClient, token: Any) -> None:
    response = client.post(URL, headers=auth(token("priya")), json=body())
    assert response.status_code == 200, response.text
    result = response.json()
    assert 5 <= len(result["skills"]) <= 12
    for s in result["skills"]:
        assert s["category"] in {"technical", "behavioural", "knowledge"}
        assert 1 <= s["required_level"] <= 7
        assert 0 < s["weight"] <= 1
        assert s["source"] != "internal_framework"  # not connected, so never claimed
    assert "not connected" in result["warnings"][0]


def test_others_and_other_tenants_are_refused(client: TestClient, token: Any) -> None:
    assert client.post(URL, headers=auth(token("james")), json=body()).status_code == 403
    assert client.post(URL, headers=auth(token("priya")), json=body(tenant_id="other")).status_code == 403
    assert client.post(URL, json=body()).status_code == 401


def test_needs_text_to_work_from(client: TestClient, token: Any) -> None:
    response = client.post(URL, headers=auth(token("priya")), json=body(job_description=""))
    assert response.status_code == 400


async def test_backend_permission_is_enough_whatever_the_role_is_called() -> None:
    def me(permissions: list[str]) -> IntrospectionTokenVerifier:
        user = {"id": "u", "organisation": {"id": TENANT}, "role": {"name": "HR"}, "permissions": permissions}
        transport = httpx.MockTransport(lambda _r: httpx.Response(200, json={"user": user}))
        return IntrospectionTokenVerifier(
            introspect_url="https://b.example/me",
            cache_s=60,
            timeout_s=1,
            client=httpx.AsyncClient(transport=transport),
        )

    request = RoleProfileRequest.model_validate(body())
    check_access(await me(["structure.manage"]).verify("t"), request)
    with pytest.raises(AppError) as err:
        check_access(await me(["structure.view"]).verify("t"), request)
    assert err.value.code == "forbidden"


def test_rules_and_safety_net() -> None:
    output = RoleProfileLLM.model_validate(
        {"skills": [skill("Risk"), skill("risk "), skill("Audit", "industry_standards")]}
    )
    codes = {i.code for i in profile_rules(output, ["job_description"])}
    assert codes == {"skill_count", "duplicate_skill", "source_not_allowed"}
    request = RoleProfileRequest.model_validate(
        body(knowledge_sources={"internal_framework": False, "industry_standards": True})
    )
    result = finalise(output, request, ["job_description"])
    assert [s.name for s in result.skills] == ["Risk"]
    assert result.warnings == []
