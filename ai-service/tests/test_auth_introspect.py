from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

import httpx
import jwt
import pytest

from cfp_ai.auth.verifier import IntrospectionTokenVerifier, role_for
from cfp_ai.errors import AppError
from cfp_ai.settings import AuthMode, Environment, Settings

URL = "https://bcms.example.com/api/v1/auth/me"


def _token(exp_in: int | None = 3600) -> str:
    claims: dict[str, Any] = {"sub": "u1"}
    if exp_in is not None:
        claims["exp"] = int(time.time()) + exp_in
    return jwt.encode(claims, "backend-secret-we-never-see-xxxxxxxx", algorithm="HS256")


def _verifier(
    handler: Callable[[httpx.Request], httpx.Response], *, cache_s: int = 60
) -> tuple[IntrospectionTokenVerifier, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    client = httpx.AsyncClient(transport=httpx.MockTransport(record))
    return IntrospectionTokenVerifier(introspect_url=URL, cache_s=cache_s, timeout_s=1, client=client), seen


def _me(user: dict[str, Any], status: int = 200) -> Callable[[httpx.Request], httpx.Response]:
    return lambda _request: httpx.Response(status, json={"data": {"user": user}})


@pytest.mark.parametrize(
    ("name", "role"),
    [
        ("EMPLOYEE", "employee"),
        ("line_manager", "line_manager"),
        ("HRBP", "hr_ld_admin"),
        ("HR Admin", "organisation_admin"),
        ("admin", "organisation_admin"),
        ("PLATFORM_SUPER_ADMIN", "platform_super_admin"),
        (None, "employee"),
    ],
)
def test_role_mapping_matches_frontend(name: str | None, role: str) -> None:
    assert role_for(name) == role


async def test_accepts_token_the_backend_recognises() -> None:
    token = _token()
    verifier, seen = _verifier(
        _me(
            {
                "id": "u1",
                "email": "a@b.c",
                "role": "EMPLOYEE",
                "organisationId": "org-1",
                "employeeId": "emp-9",
            }
        )
    )
    principal = await verifier.verify(token)
    assert seen[0].headers["authorization"] == f"Bearer {token}"
    assert principal.subject == "u1"
    assert principal.tenant_id == "org-1"
    assert principal.roles == frozenset({"employee"})
    assert principal.employee_id == "emp-9"
    assert principal.entitlements is None


async def test_reads_nested_organisation_and_role_objects() -> None:
    verifier, _ = _verifier(
        lambda _r: httpx.Response(
            200,
            json={"user": {"_id": "u2", "role": {"name": "Line Manager"}, "organisation": {"id": "org-2"}}},
        )
    )
    principal = await verifier.verify(_token())
    assert (principal.tenant_id, principal.employee_id) == ("org-2", "u2")
    assert principal.roles == frozenset({"line_manager"})


@pytest.mark.parametrize("status", [401, 403])
async def test_rejected_token_is_unauthenticated(status: int) -> None:
    verifier, _ = _verifier(lambda _r: httpx.Response(status, json={}))
    with pytest.raises(AppError) as err:
        await verifier.verify(_token())
    assert err.value.code == "unauthenticated"


async def test_backend_outage_is_retryable_not_a_sign_out() -> None:
    def boom(_r: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down")

    verifier, _ = _verifier(boom)
    with pytest.raises(AppError) as err:
        await verifier.verify(_token())
    assert err.value.code == "upstream_unavailable"
    verifier2, _ = _verifier(lambda _r: httpx.Response(502, json={}))
    with pytest.raises(AppError) as err2:
        await verifier2.verify(_token())
    assert err2.value.code == "upstream_unavailable"


@pytest.mark.parametrize("flag", ["isSuperAdmin", "is_super_admin"])
async def test_super_admin_flag_without_role_or_organisation(flag: str) -> None:
    verifier, _ = _verifier(_me({"id": "u1", "roleId": None, "organisationId": None, flag: True}))
    principal = await verifier.verify(_token())
    assert principal.roles == frozenset({"platform_super_admin"})
    assert principal.tenant_id == "platform"


async def test_user_without_organisation_is_refused() -> None:
    verifier, _ = _verifier(_me({"id": "u1", "role": "EMPLOYEE"}))
    with pytest.raises(AppError) as err:
        await verifier.verify(_token())
    assert err.value.code == "unauthenticated"


async def test_expired_token_is_refused_without_calling_backend() -> None:
    verifier, seen = _verifier(_me({"id": "u1", "organisationId": "o"}))
    with pytest.raises(AppError):
        await verifier.verify(_token(exp_in=-10))
    assert seen == []


async def test_answers_are_cached_per_token() -> None:
    verifier, seen = _verifier(_me({"id": "u1", "organisationId": "o"}))
    token = _token()
    await verifier.verify(token)
    await verifier.verify(token)
    assert len(seen) == 1
    await verifier.verify(_token(exp_in=7200))
    assert len(seen) == 2


async def test_cache_off_asks_every_time() -> None:
    verifier, seen = _verifier(_me({"id": "u1", "organisationId": "o"}), cache_s=0)
    token = _token()
    await verifier.verify(token)
    await verifier.verify(token)
    assert len(seen) == 2


def test_settings_require_introspect_url() -> None:
    with pytest.raises(ValueError, match="introspect_url is required"):
        Settings(_env_file=None, env=Environment.DEV, auth_mode=AuthMode.INTROSPECT, backend_mode="mock")
    with pytest.raises(ValueError, match="must use https"):
        Settings(
            _env_file=None,
            env=Environment.PROD,
            auth_mode=AuthMode.INTROSPECT,
            introspect_url="http://bcms.example.com/api/v1/auth/me",
        )


async def test_ai_features_follow_the_organisations_plan() -> None:
    verifier, _ = _verifier(
        _me(
            {
                "id": "u1",
                "role": {"name": "HRBP"},
                "organisation": {
                    "id": "org-1",
                    "features": ["ld_library", "assessments", "talent_assessment"],
                },
            }
        )
    )
    principal = await verifier.verify(_token())
    # ld_library unlocks development plans and talent_assessment the talent agents; no coaching here.
    assert principal.entitlements == frozenset({"ai_dev_plans", "ai_talent_assessment"})


async def test_an_organisation_with_no_features_gets_no_ai() -> None:
    verifier, _ = _verifier(_me({"id": "u1", "organisation": {"id": "org-1", "features": []}}))
    assert (await verifier.verify(_token())).entitlements == frozenset()
