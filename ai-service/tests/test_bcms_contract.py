"""BCMS's /api/ai/v1 answers against the DTOs the HTTP backend client validates.

``fixtures/bcms_ai_answers.jsonl`` holds answers recorded from BCMS's own tests (see
``fixtures/capture_bcms_ai.mjs``). Every endpoint the AI service calls and the registry marks
``available`` in prod must have at least one recorded answer here, and every answer must validate,
so an endpoint is only switched on once BCMS's real output is known to fit.

``fixtures/bcms_openapi.json`` is BCMS's published OpenAPI document (BE-090), saved from
``GET /api/ai/v1/openapi.json``. openapi_check compares it with the DTOs for every endpoint;
refresh it when BCMS changes an answer.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest
from pydantic import BaseModel

from cfp_ai.integrations.backend import dto
from cfp_ai.integrations.backend.auth import TokenResponse
from cfp_ai.integrations.backend.openapi_check import check
from cfp_ai.integrations.backend.registry import BackendEndpointRegistry
from cfp_ai.settings import DEFAULT_CONFIG_DIR, Environment

ANSWERS = Path(__file__).parent / "fixtures" / "bcms_ai_answers.jsonl"
OPENAPI = Path(__file__).parent / "fixtures" / "bcms_openapi.json"
REGISTRY_PATH = DEFAULT_CONFIG_DIR / "backend-endpoints.registry.yaml"

# Path pattern (after /api/ai/v1), endpoint, DTO, and whether BCMS answers a { items } page.
ROUTES: list[tuple[str, str, type[BaseModel], bool]] = [
    (r"/oauth/token", "BE-003", TokenResponse, False),
    (r"/me", "BE-004", dto.MeDTO, False),
    (r"/tenants/[^/]+/entitlements", "BE-005", dto.TenantEntitlementsDTO, False),
    (r"/employees/[^/]+", "BE-010", dto.EmployeeDTO, False),
    (r"/managers/[^/]+/direct-reports", "BE-011", dto.DirectReportDTO, True),
    (r"/org/units", "BE-012", dto.OrgUnitDTO, True),
    (r"/framework/levels", "BE-020", dto.FrameworkLevelDTO, True),
    (r"/skills", "BE-026", dto.SkillDTO, True),
    (r"/skills/[^/]+", "BE-022", dto.SkillDTO, False),
    (r"/roles/[^/]+/profile", "BE-023", dto.RoleProfileDTO, False),
    (r"/roles/[^/]+", "BE-024", dto.RoleDTO, False),
    (r"/roles", "BE-025", dto.RoleDTO, True),
    (r"/employees/[^/]+/capabilities", "BE-030", dto.CapabilityLevelDTO, True),
    (r"/employees/[^/]+/assessment-history", "BE-031", dto.AssessmentHistoryDTO, True),
    (r"/employees/[^/]+/performance-summary", "BE-032", dto.PerformanceSummaryDTO, False),
    (r"/learning/catalogue", "BE-040", dto.CatalogueItemDTO, True),
    (r"/learning/catalogue/[^/]+", "BE-041", dto.CatalogueItemDTO, False),
    (r"/employees/[^/]+/learning-records", "BE-042", dto.LearningRecordDTO, True),
    (r"/development-plans", "BE-050", dto.DevelopmentPlanDTO, True),
    (r"/development-plans/[^/]+", "BE-051", dto.DevelopmentPlanDTO, False),
    (r"/talent/library", "BE-064", dto.LibraryItemDTO, True),
    (r"/talent/insights", "BE-066", dto.TalentInsightsDTO, False),
    (r"/talent/assessments/[^/]+", "BE-060", dto.TalentAssessmentDTO, False),
    (r"/talent/assessments/[^/]+/responses", "BE-061", dto.AssessmentResponseDTO, True),
    (r"/talent/assessments/[^/]+/items", "BE-068", dto.AssessmentItemDTO, True),
    (r"/evidence/[^/]+", "BE-070", dto.EvidenceDTO, False),
]

# Endpoints recorded under another's path: BE-021 (the service-token index feed) reads the same
# /skills list as BE-026; token exchange (BE-002) and service tokens (BE-003) share /oauth/token.
SAME_ANSWER = {"BE-021": "BE-026", "BE-002": "BE-003"}
# Answers with no DTO to check: BE-071 is the file itself, BE-090 the OpenAPI document (checked below
# with openapi_check), BE-001 the JWKS (read by PyJWT); the AI service does not read BE-062's or
# BE-081's acknowledgements; BE-082 is the scenario_id field of BE-040 and BE-064 items.
NOT_JSON = {"BE-001", "BE-062", "BE-071", "BE-081", "BE-082", "BE-090"}


def _answers() -> list[dict[str, Any]]:
    return [json.loads(line) for line in ANSWERS.read_text().splitlines() if line.strip()]


def _route(path: str) -> tuple[str, type[BaseModel], bool]:
    bare = path.split("?")[0]
    for pattern, endpoint_id, model, is_list in ROUTES:
        if re.fullmatch(pattern, bare):
            return endpoint_id, model, is_list
    raise AssertionError(f"no DTO for recorded path {bare}")


@pytest.mark.parametrize("answer", _answers(), ids=lambda a: a["path"].split("?")[0])
def test_recorded_bcms_answer_fits_the_dto(answer: dict[str, Any]) -> None:
    endpoint_id, model, is_list = _route(answer["path"])
    body = answer["body"]
    if is_list:
        assert isinstance(body, dict) and isinstance(body.get("items"), list), f"{endpoint_id}: not a page"
        assert "next_cursor" in body, f"{endpoint_id}: page without next_cursor"
        for item in body["items"]:
            model.model_validate(item)
    else:
        model.model_validate(body)


def test_every_available_read_has_a_recorded_answer() -> None:
    prod = BackendEndpointRegistry.load(REGISTRY_PATH, Environment.PROD)
    recorded = {_route(a["path"])[0] for a in _answers()}
    available = set()
    for endpoint_id in prod.ids():
        entry = prod.entry(endpoint_id)
        if entry is not None and entry.caller == "ai_service" and prod.status(endpoint_id) == "available":
            if endpoint_id not in NOT_JSON:
                available.add(SAME_ANSWER.get(endpoint_id, endpoint_id))
    assert available, "nothing is available in prod"
    assert available <= recorded, f"available without a recorded BCMS answer: {sorted(available - recorded)}"


def test_bcms_openapi_document_fits_the_dtos() -> None:
    spec = json.loads(OPENAPI.read_text(encoding="utf-8"))
    assert spec["openapi"].startswith("3.1")
    prod = BackendEndpointRegistry.load(REGISTRY_PATH, Environment.PROD)
    report = {c.endpoint_id: c for c in check(spec, prod).checks}
    for endpoint_id in prod.ids():
        entry = prod.entry(endpoint_id)
        if entry is None or entry.caller != "ai_service" or prod.status(endpoint_id) != "available":
            continue
        if not entry.path.startswith("/"):  # BE-082 is a data contract, not an operation
            continue
        result = report[endpoint_id]
        assert result.status == "ok", f"{endpoint_id}: {result.status} {result.issues}"
