"""Bounded Gemini 2.5 Flash synthesis for Zone Intervention Briefs.

Strictly enforces structured JSON output (temperature=0.2) grounded solely in
precomputed deterministic telemetry. Falls back cleanly to None when
GEMINI_API_KEY / GOOGLE_API_KEY is not configured or unreachable.
"""

import json
import os
import urllib.request
from typing import Any


def synthesize_gemini_brief(telemetry: dict[str, Any]) -> tuple[str, list[str]] | None:
    api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    if not api_key:
        return None

    model = os.getenv("GEMINI_BRIEF_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
    endpoint = (
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    )

    system_instruction = (
        "You are a senior urban hydrologist reviewing deterministic pluvial flood screening telemetry "
        "for South Delhi's Barapullah sub-catchment. Write a concise, authoritative engineering brief "
        "using ONLY the exact numbers and asset names provided in the telemetry JSON. Never invent "
        "coordinates, costs, pipe diameters, or measurements not present in the input."
    )

    prompt = (
        "Synthesize an executive_summary (2-3 crisp sentences) and a field_checklist (4 actionable "
        "pre-monsoon municipal inspection/NbS retrofit steps) from this deterministic zone telemetry:\n"
        + json.dumps(telemetry, indent=2)
    )

    payload = {
        "systemInstruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 450,
            "responseMimeType": "application/json",
            "responseSchema": {
                "type": "OBJECT",
                "properties": {
                    "executive_summary": {"type": "STRING"},
                    "field_checklist": {
                        "type": "ARRAY",
                        "items": {"type": "STRING"},
                    },
                },
                "required": ["executive_summary", "field_checklist"],
            },
        },
    }

    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=8.0) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        text = body["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(text)
        summary = str(parsed.get("executive_summary") or "").strip()
        checklist = [str(item).strip() for item in (parsed.get("field_checklist") or []) if str(item).strip()]
        if len(summary) >= 30 and len(checklist) >= 2:
            return summary, checklist[:5]
    except Exception:
        return None
    return None
