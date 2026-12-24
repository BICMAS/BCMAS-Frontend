"""Token verification (AI_TECHNICAL_SPEC.md §10.1).

* ``JwksTokenVerifier`` — production: backend-issued JWTs verified against the
  backend's JWKS (BE-001, PROPOSED). Issuer/audience/algorithms are allow-listed.
* ``IntrospectionTokenVerifier`` — interim: the backend's own session tokens, checked by
  asking the backend who they belong to (``GET /auth/me``), until BE-001 ships a JWKS.
* ``DevTokenVerifier`` — dev/test only: HS256 tokens minted locally for the mock
  personas. Refuses to construct outside dev/test.
"""

from __future__ import annotations

import asyncio
import hashlib
import time
from collections import OrderedDict
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from typing import Any, Protocol

import httpx
import jwt
from pydantic import ValidationError

from cfp_ai.auth.principal import ALL_ENTITLEMENTS, ALL_ROLES, Principal
from cfp_ai.errors import AppError
from cfp_ai.settings import Environment


class TokenVerifier(Protocol):
    async def verify(self, token: str) -> Principal: ...


def _principal_from_claims(claims: Mapping[str, Any], token: str) -> Principal:
    for required in ("sub", "tenant_id", "roles", "exp"):
        if required not in claims:
            raise AppError("unauthenticated", internal_detail=f"missing claim {required}")
    roles = claims["roles"]
    if not isinstance(roles, list) or not roles:
        raise AppError("unauthenticated", internal_detail="roles claim must be a non-empty list")
    known_roles = frozenset(r for r in roles if r in ALL_ROLES)
    scopes = frozenset(str(claims.get("scope", "")).split()) if claims.get("scope") else frozenset()
    sub = str(claims["sub"])
    principal_type = "candidate" if sub.startswith("candidate:") else "user"
    if principal_type == "candidate" and not any(s.startswith("assessment:") for s in scopes):
        raise AppError("unauthenticated", internal_detail="candidate token without assessment scope")
    raw_entitlements = claims.get("ai_entitlements")
    entitlements = (
        frozenset(e for e in raw_entitlements if e in ALL_ENTITLEMENTS)
        if isinstance(raw_entitlements, list)
        else None
    )
    try:
        return Principal(
            type=principal_type,
            subject=sub,
            tenant_id=str(claims["tenant_id"]),
            roles=known_roles,
            employee_id=claims.get("employee_id"),
            scopes=scopes,
            entitlements=entitlements,
            token=token,
            token_expires_at=datetime.fromtimestamp(int(claims["exp"]), UTC),
        )
    except (ValidationError, TypeError, ValueError) as exc:
        raise AppError("unauthenticated", internal_detail=f"invalid claims: {exc}") from exc


class JwksTokenVerifier:
    """Verifies RS256/ES256 JWTs against a JWKS endpoint.

    ``key_resolver`` is injectable for tests; by default PyJWKClient fetches and
    caches the JWKS (blocking I/O, so it runs in a worker thread).
    """

    def __init__(
        self,
        *,
        jwks_url: str,
        issuers: list[str],
        audiences: list[str],
        algorithms: list[str],
        leeway_s: int,
        cache_s: int,
        key_resolver: Callable[[str], Any] | None = None,
    ) -> None:
        self._issuers = issuers
        self._audiences = audiences
        self._algorithms = algorithms
        self._leeway = leeway_s
        self._client: jwt.PyJWKClient | None = None
        if key_resolver is None:
            client = jwt.PyJWKClient(jwks_url, cache_keys=True, lifespan=cache_s)
            self._client = client

            def resolve(token: str) -> Any:
                return client.get_signing_key_from_jwt(token).key

            key_resolver = resolve
        self._resolve_key = key_resolver

    async def probe(self) -> str | None:
        """Readiness: can the signing keys be fetched? Returns a problem description or None."""
        if self._client is None:
            return None
        try:
            keys = await asyncio.wait_for(asyncio.to_thread(self._client.get_signing_keys), timeout=3)
        except (jwt.PyJWKClientError, TimeoutError, OSError) as exc:
            return f"JWKS unavailable: {type(exc).__name__}"
        return None if keys else "JWKS has no signing keys"

    async def verify(self, token: str) -> Principal:
        try:
            key = await asyncio.to_thread(self._resolve_key, token)
            claims = jwt.decode(
                token,
                key=key,
                algorithms=self._algorithms,
                audience=self._audiences,
                leeway=self._leeway,
                options={"require": ["exp", "iat", "sub", "iss"]},
            )
        except jwt.PyJWKClientError as exc:
            raise AppError("unauthenticated", internal_detail=f"jwks: {exc}") from exc
        except jwt.InvalidTokenError as exc:
            raise AppError("unauthenticated", internal_detail=f"jwt: {exc}") from exc
        if claims.get("iss") not in self._issuers:
            raise AppError("unauthenticated", internal_detail="issuer not allowed")
        return _principal_from_claims(claims, token)


def _text(value: Any) -> str | None:
    if isinstance(value, str) and value.strip():
        return value.strip()
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    return None


def _user_object(body: Any) -> Mapping[str, Any] | None:
    """The person in a ``/auth/me`` reply: ``{user}``, ``{data: {user}}``, ``{data}`` or the body itself."""
    if not isinstance(body, Mapping):
        return None
    data = body.get("data")
    places = [body.get("user"), data.get("user") if isinstance(data, Mapping) else None, data, body]
    for place in places:
        if isinstance(place, Mapping) and (_text(place.get("id")) or _text(place.get("_id"))):
            return place
    return None


def role_for(name: str | None) -> str:
    """Backend role names in any common spelling, mapped to the least powerful role that fits.

    Mirrors ``portalFor`` in the frontend (src/lib/bcms-api), so both sides agree on who someone is.
    """
    r = "".join(ch for ch in (name or "").lower() if "a" <= ch <= "z")
    if "platform" in r or "superadmin" in r:
        return "platform_super_admin"
    if "hrbp" in r or "businesspartner" in r or "hrld" in r or r == "ldadmin":
        return "hr_ld_admin"
    if any(k in r for k in ("hradmin", "organisationadmin", "organizationadmin", "orgadmin")) or r == "admin":
        return "organisation_admin"
    if "manager" in r:
        return "line_manager"
    return "employee"


def _role_names(user: Mapping[str, Any]) -> list[str]:
    raw: list[Any] = []
    for key in ("role", "portal", "roleName"):
        if user.get(key) is not None:
            raw.append(user[key])
    if isinstance(user.get("roles"), list):
        raw.extend(user["roles"])
    names: list[str] = []
    for item in raw:
        name = _text(item) or (
            (_text(item.get("name")) or _text(item.get("code"))) if isinstance(item, Mapping) else None
        )
        if name:
            names.append(name)
    return names


# BCMS organisation feature keys (src/lib/subscriptionTiers.js) and the AI entitlements they unlock.
_FEATURE_ENTITLEMENTS = {
    "ai_coaching": "ai_coaching",
    "ld_library": "ai_dev_plans",
    "talent_assessment": "ai_talent_assessment",
}


def _entitlements(org: Mapping[str, Any] | None) -> list[str] | None:
    """The AI features the organisation's plan includes, or None when the backend does not say."""
    features = org.get("features") if org else None
    if not isinstance(features, list):
        return None
    return sorted(
        {_FEATURE_ENTITLEMENTS[f] for f in features if isinstance(f, str) and f in _FEATURE_ENTITLEMENTS}
    )


def _unverified_exp(token: str) -> int | None:
    """The token's own ``exp``, read without verifying it: used only to stop caching it sooner."""
    try:
        exp = jwt.decode(token, options={"verify_signature": False}).get("exp")
    except jwt.InvalidTokenError:
        return None
    return int(exp) if isinstance(exp, int | float) else None


class IntrospectionTokenVerifier:
    """Accepts the backend's own session tokens by asking the backend who they belong to.

    Interim until the backend publishes a JWKS (BE-001): every new token costs one call to
    ``GET {introspect_url}``. A 401/403 there means the token is not valid. The answer is cached per
    token (keyed by its hash, never the token itself) for ``cache_s`` or until the token's ``exp``,
    whichever comes first, so a revoked session keeps working for at most ``cache_s``.
    """

    MAX_CACHE_ENTRIES = 10_000

    def __init__(
        self,
        *,
        introspect_url: str,
        cache_s: int,
        timeout_s: float,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._url = introspect_url
        self._cache_s = cache_s
        self._client = client or httpx.AsyncClient(timeout=timeout_s, follow_redirects=False)
        self._cache: OrderedDict[str, tuple[Principal, float]] = OrderedDict()

    async def aclose(self) -> None:
        await self._client.aclose()

    async def verify(self, token: str) -> Principal:
        key = hashlib.sha256(token.encode()).hexdigest()
        now = time.time()
        cached = self._cache.get(key)
        if cached and cached[1] > now:
            self._cache.move_to_end(key)
            return cached[0]
        self._cache.pop(key, None)

        exp = _unverified_exp(token)
        if exp is not None and exp <= now:
            raise AppError("unauthenticated", internal_detail="introspect: token expired")
        try:
            response = await self._client.get(
                self._url, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"}
            )
        except httpx.HTTPError as exc:
            raise AppError(
                "upstream_unavailable", internal_detail=f"introspect: {type(exc).__name__}"
            ) from exc
        if response.status_code in (401, 403):
            raise AppError(
                "unauthenticated", internal_detail=f"introspect: backend said {response.status_code}"
            )
        if response.status_code != 200:
            raise AppError(
                "upstream_unavailable", internal_detail=f"introspect: backend said {response.status_code}"
            )
        try:
            body = response.json()
        except ValueError as exc:
            raise AppError("upstream_unavailable", internal_detail="introspect: reply is not JSON") from exc
        user = _user_object(body)
        if user is None:
            raise AppError("upstream_unavailable", internal_detail="introspect: no user in reply")

        user_id = _text(user.get("id")) or _text(user.get("_id"))
        # A platform super admin has no role row (role_id is null), only the is_super_admin flag.
        super_admin = any(user.get(k) is True for k in ("isSuperAdmin", "is_super_admin", "superAdmin"))
        roles = (
            ["platform_super_admin"]
            if super_admin
            else sorted({role_for(name) for name in _role_names(user)} or {"employee"})
        )
        org = next(
            (user[k] for k in ("organisation", "organization", "tenant") if isinstance(user.get(k), Mapping)),
            None,
        )
        tenant_id = (
            _text(user.get("organisationId"))
            or _text(user.get("organizationId"))
            or _text(user.get("tenantId"))
            or _text(user.get("orgId"))
            or (_text(org.get("id")) or _text(org.get("_id")) if org else None)
        )
        if tenant_id is None and roles == ["platform_super_admin"]:
            tenant_id = "platform"
        if tenant_id is None:
            raise AppError("unauthenticated", internal_detail="introspect: user has no organisation")
        employee = user.get("employee") if isinstance(user.get("employee"), Mapping) else None
        employee_id = (
            _text(user.get("employeeId"))
            or (_text(employee.get("id")) or _text(employee.get("_id")) if employee else None)
            or user_id
        )
        # Backend permissions (e.g. "structure.manage") become scopes, so a capability can check the same
        # permission the backend does whatever the customer called the role.
        raw_permissions = user.get("permissions")
        permissions = (
            [p for p in raw_permissions if isinstance(p, str)] if isinstance(raw_permissions, list) else []
        )
        until = now + self._cache_s
        if exp is not None:
            until = min(until, exp)
        # Without features in the answer, CFP_AI_DEFAULT_ENTITLEMENTS applies.
        entitlements = _entitlements(org)
        principal = _principal_from_claims(
            {
                **({"ai_entitlements": entitlements} if entitlements is not None else {}),
                "sub": user_id,
                "tenant_id": tenant_id,
                "roles": roles,
                "employee_id": employee_id,
                "scope": " ".join(permissions),
                # Principal needs an expiry: the token's own, else the end of the cache window.
                "exp": exp if exp is not None else int(now) + self._cache_s,
            },
            token,
        )
        self._cache[key] = (principal, until)
        while len(self._cache) > self.MAX_CACHE_ENTRIES:
            self._cache.popitem(last=False)
        return principal


class DevTokenVerifier:
    """HS256 tokens for local development and tests. Never used in staging/prod."""

    ISSUER = "cfp-ai-dev"
    AUDIENCE = "cfp-ai-dev"

    def __init__(self, *, secret: str, environment: Environment) -> None:
        if not environment.is_local:
            raise RuntimeError("DevTokenVerifier is only allowed in dev/test")
        self._secret = secret

    async def verify(self, token: str) -> Principal:
        try:
            claims = jwt.decode(
                token,
                key=self._secret,
                algorithms=["HS256"],
                audience=self.AUDIENCE,
                issuer=self.ISSUER,
                options={"require": ["exp", "sub"]},
            )
        except jwt.InvalidTokenError as exc:
            raise AppError("unauthenticated", internal_detail=f"dev jwt: {exc}") from exc
        return _principal_from_claims(claims, token)

    def mint(self, claims: Mapping[str, Any], *, ttl_s: int = 900) -> str:
        now = int(time.time())
        payload = {"iss": self.ISSUER, "aud": self.AUDIENCE, "iat": now, "exp": now + ttl_s}
        payload.update(claims)
        return jwt.encode(payload, self._secret, algorithm="HS256")
