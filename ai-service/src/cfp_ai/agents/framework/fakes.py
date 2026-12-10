"""Offline responder for the role profile route (dev and tests). Not real analysis."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel

from cfp_ai.agents.common import extract_input_json
from cfp_ai.llm.types import LlmRequest

_SKILLS = (
    ("Role expertise", "technical", "essential"),
    ("Planning and organising", "behavioural", "essential"),
    ("Data analysis", "technical", "important"),
    ("Communication", "behavioural", "important"),
    ("Policy and compliance", "knowledge", "useful"),
)


def role_profile(request: LlmRequest, output_model: type[BaseModel] | None) -> dict[str, Any]:
    title = extract_input_json(request)["role"]["title"]
    return {
        "skills": [
            {
                "name": name,
                "category": category,
                "description": f"{name} as applied by the {title} (offline example).",
                "required_level": 3,
                "importance": importance,
                "source": "job_description",
            }
            for name, category, importance in _SKILLS
        ]
    }


RESPONDERS = {"framework.role_profile": role_profile}
