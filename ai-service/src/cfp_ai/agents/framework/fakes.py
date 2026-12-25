"""Offline responders for the framework routes (dev and tests). Not real analysis."""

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


_LIBRARY = (
    ("Stakeholder management", "behavioural"),
    ("Data literacy", "knowledge"),
    ("Process improvement", "technical"),
    ("Coaching others", "behavioural"),
    ("Regulatory awareness", "knowledge"),
    ("Project planning", "technical"),
    ("Customer focus", "behavioural"),
    ("Financial acumen", "knowledge"),
    ("Digital collaboration", "technical"),
    ("Problem solving", "behavioural"),
    ("Change management", "behavioural"),
    ("Information security", "knowledge"),
)


def library_skills(request: LlmRequest, output_model: type[BaseModel] | None) -> dict[str, Any]:
    facts = extract_input_json(request)
    existing = {s.strip().lower() for s in facts["existing_skills"]}
    wanted = [
        (name, category)
        for name, category in _LIBRARY
        if category in facts["categories"] and name.lower() not in existing
    ]
    return {
        "skills": [
            {
                "name": name,
                "category": category,
                "description": f"{name} across the organisation (offline example).",
                "reason": "Offline example, not real analysis.",
            }
            for name, category in wanted[: facts["count"]]
        ]
    }


RESPONDERS = {"framework.role_profile": role_profile, "framework.library_skills": library_skills}
