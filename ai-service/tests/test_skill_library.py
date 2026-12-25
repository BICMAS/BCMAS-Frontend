"""skill_library.suggest: the Skills Library's "Generate with AI"."""

from __future__ import annotations

from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from cfp_ai.agents.framework.library_skills import (
    LibrarySkillsLLM,
    SuggestLibrarySkillsRequest,
    check_access,
    finalise,
    library_rules,
)
from cfp_ai.auth.verifier import IntrospectionTokenVerifier
from cfp_ai.errors import AppError
from tests.conftest import auth, make_principal

URL = "/v1/skill-library/suggestions"
TENANT = make_principal("priya").tenant_id


def body(**overrides: Any) -> dict[str, Any]:
    """What the app's Skills Library sends."""
    return {
        "focus": "",
        "categories": ["technical", "behavioural", "knowledge"],
        "count": 5,
        "existing_skills": ["Data literacy"],
        "roles": [{"title": "Finance Analyst", "department": "Finance"}],
        "departments": ["Finance", "IT"],
        **overrides,
    }


def skill(name: str, category: str = "technical") -> dict[str, Any]:
    return {"name": name, "category": category, "description": "d", "reason": "r"}


def test_hr_gets_suggestions_not_in_the_library(client: TestClient, token: Any) -> None:
    response = client.post(URL, headers=auth(token("priya")), json=body())
    assert response.status_code == 200, response.text
    result = response.json()
    names = [s["name"] for s in result["skills"]]
    assert 1 <= len(names) <= 5
    assert "Data literacy" not in names
    for s in result["skills"]:
        assert s["category"] in {"technical", "behavioural", "knowledge"}
        assert s["description"] and s["reason"]


def test_only_the_categories_asked_for(client: TestClient, token: Any) -> None:
    response = client.post(URL, headers=auth(token("priya")), json=body(categories=["behavioural"]))
    assert response.status_code == 200, response.text
    assert {s["category"] for s in response.json()["skills"]} == {"behavioural"}


def test_others_are_refused(client: TestClient, token: Any) -> None:
    assert client.post(URL, headers=auth(token("james")), json=body()).status_code == 403
    assert client.post(URL, json=body()).status_code == 401


def test_needs_something_to_work_from(client: TestClient, token: Any) -> None:
    empty = body(roles=[], departments=[], focus="")
    assert client.post(URL, headers=auth(token("priya")), json=empty).status_code == 400
    assert client.post(URL, headers=auth(token("priya")), json=body(count=50)).status_code == 400
    assert client.post(URL, headers=auth(token("priya")), json=body(categories=[])).status_code == 400
    focus_only = body(roles=[], departments=[], focus="Customer service")
    assert client.post(URL, headers=auth(token("priya")), json=focus_only).status_code == 200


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

    check_access(await me(["structure.manage"]).verify("t"))
    with pytest.raises(AppError) as err:
        check_access(await me(["structure.view"]).verify("t"))
    assert err.value.code == "forbidden"


def test_rules_and_safety_net() -> None:
    output = LibrarySkillsLLM.model_validate(
        {
            "skills": [
                skill("Risk"),
                skill("risk "),
                skill("Data Literacy"),
                skill("Empathy", "behavioural"),
                skill("Audit"),
            ]
        }
    )
    request = SuggestLibrarySkillsRequest.model_validate(body(categories=["technical"], count=3))
    codes = {i.code for i in library_rules(output, request)}
    assert codes == {"skill_count", "duplicate_skill", "already_in_library", "category_not_wanted"}
    result = finalise(output, request)
    assert [s.name for s in result.skills] == ["Risk", "Audit"]
    assert "3 suggestion(s)" in result.warnings[0]


def test_nothing_usable_is_an_error() -> None:
    output = LibrarySkillsLLM.model_validate({"skills": [skill("Data literacy")]})
    with pytest.raises(AppError) as err:
        finalise(output, SuggestLibrarySkillsRequest.model_validate(body()))
    assert err.value.code == "ai_output_invalid"
