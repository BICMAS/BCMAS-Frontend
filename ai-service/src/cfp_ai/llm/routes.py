"""LLM route table loader (``cfp_ai/config/llm_routes.yaml``).

Each route may say ``provider: default`` / ``model: default``; these resolve to
``CFP_AI_LLM_DEFAULT_PROVIDER`` and that provider's default model. ``model`` may
also map providers to models (``{openai: fast}``); a provider not in the map
uses its default model, so switching provider never sends another vendor's model
name. For OpenAI, ``fast`` and ``strong`` are tiers, resolved from
``CFP_AI_OPENAI_FAST_MODEL`` and ``CFP_AI_OPENAI_STRONG_MODEL`` (each falling back
to the default model), so model names live in settings, not in this table. Routes
on a provider without a configured model (OpenAI has no default by design) are
reported as unusable rather than guessed.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

import yaml

from cfp_ai.llm.types import Effort, LlmRoute, ProviderName
from cfp_ai.settings import LlmProviderName, Settings

_EFFORTS: frozenset[str] = frozenset({"low", "medium", "high", "xhigh", "max"})


@dataclass(frozen=True)
class RouteTable:
    routes: dict[str, LlmRoute]
    unusable: dict[str, str]  # route_id → reason
    prices_per_mtok: dict[str, tuple[float, float]]  # model → (input, output) USD

    def get(self, route_id: str) -> LlmRoute | None:
        return self.routes.get(route_id)


def _default_model(provider: str, settings: Settings) -> str | None:
    if provider == LlmProviderName.ANTHROPIC:
        return settings.anthropic_default_model
    if provider == LlmProviderName.OPENAI:
        return settings.openai_default_model
    return "fake-model"


# Model tiers a route may name instead of a model; each falls back to the provider's default model.
_TIERS = frozenset({"fast", "strong"})


def _tier_model(provider: str, tier: str, settings: Settings) -> str | None:
    if provider == LlmProviderName.OPENAI:
        chosen = settings.openai_fast_model if tier == "fast" else settings.openai_strong_model
        if chosen:
            return chosen
    return _default_model(provider, settings)


def load_routes(path: Path, settings: Settings) -> RouteTable:
    raw: dict[str, Any] = yaml.safe_load(path.read_text(encoding="utf-8"))
    defaults: dict[str, Any] = raw.get("defaults", {})
    routes: dict[str, LlmRoute] = {}
    unusable: dict[str, str] = {}
    for route_id, spec in raw["routes"].items():
        merged = {**defaults, **(spec or {})}
        provider = str(merged.get("provider", "default"))
        if provider == "default":
            provider = settings.llm_default_provider.value
        model_spec = merged.get("model", "default")
        if isinstance(model_spec, dict):
            # Per-provider model, e.g. {openai: fast}; other providers use their default.
            model_spec = model_spec.get(provider, "default")
        model = str(model_spec)
        if model == "default" or model in _TIERS:
            resolved = (
                _default_model(provider, settings)
                if model == "default"
                else _tier_model(provider, model, settings)
            )
            if resolved is None:
                unusable[route_id] = f"no default model configured for provider {provider}"
                continue
            model = resolved
        effort = str(merged.get("effort", "medium"))
        if effort not in _EFFORTS:
            raise ValueError(f"route {route_id}: invalid effort {effort}")
        routes[route_id] = LlmRoute(
            route_id=route_id,
            provider=cast(ProviderName, provider),
            model=model,
            effort=cast(Effort, effort),
            max_tokens=int(merged.get("max_tokens", 4000)),
            timeout_s=float(merged.get("timeout_s", 60)),
            stream=bool(merged.get("stream", False)),
            refusal_fallback=bool(merged.get("refusal_fallback", settings.anthropic_refusal_fallback)),
            cache_system_prompt=bool(merged.get("cache_system_prompt", True)),
            inference_geo=merged.get("inference_geo"),
            openai_reasoning_effort=merged.get("openai_reasoning_effort"),
        )
    prices = {
        model: (float(p["input"]), float(p["output"]))
        for model, p in (raw.get("prices_per_mtok") or {}).items()
    }
    return RouteTable(routes=routes, unusable=unusable, prices_per_mtok=prices)
