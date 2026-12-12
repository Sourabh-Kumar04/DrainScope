"""Bounded Gemini synthesis for Zone Intervention Briefs.

Strictly enforces structured JSON output (temperature=0.2) grounded solely in
precomputed deterministic telemetry. Falls back cleanly to None when
GEMINI_API_KEY / GOOGLE_API_KEY is not configured or unreachable.
"""

import json
import logging
import os
import urllib.error
import urllib.request
from typing import Any

logger = logging.getLogger(__name__)


def _thinking_config(model: str) -> dict[str, Any] | None:
    m = model.lower()
    if "3.5-flash-lite" in m or "3.1-flash-lite" in m:
        return {"thinkingLevel": "MINIMAL"}
    if "gemini-3" in m or "gemini-4" in m:
        return {"thinkingLevel": "LOW"}
    if "gemini-2.5" in m:
        return {"thinkingBudget": 0}
    return None


def _call_gemini_model(api_key: str, model: str, system_instruction: str, prompt: str) -> tuple[str, list[str]] | None:
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"

    gen_cfg: dict[str, Any] = {
        "temperature": 0.2,
        "maxOutputTokens": 1024,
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
    }
    tcfg = _thinking_config(model)
    if tcfg is not None:
        gen_cfg["thinkingConfig"] = tcfg

    payload = {
        "systemInstruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": gen_cfg,
    }

    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=12.0) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        parts = body.get("candidates", [{}])[0].get("content", {}).get("parts", [])
        text = "".join(p.get("text", "") for p in parts if isinstance(p, dict) and not p.get("thought")).strip()
        if text.startswith("```"):
            text = text.strip("`").removeprefix("json").strip()
        parsed = json.loads(text)
        summary = str(parsed.get("executive_summary") or "").strip()
        checklist = [str(item).strip() for item in (parsed.get("field_checklist") or []) if str(item).strip()]
        if len(summary) >= 30 and len(checklist) >= 2:
            return summary, checklist[:5]
        logger.warning("Gemini brief (%s) returned incomplete JSON payload", model)
    except urllib.error.HTTPError as exc:
        err_body = ""
        try:
            err_body = exc.read().decode("utf-8", errors="ignore")[:220]
        except Exception:
            pass
        logger.warning("Gemini brief (%s) HTTP %s: %s", model, exc.code, err_body)
    except Exception as exc:
        logger.warning("Gemini brief (%s) failed: %s", model, type(exc).__name__)
    return None


def synthesize_gemini_brief(telemetry: dict[str, Any]) -> tuple[str, list[str]] | None:
    api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    if not api_key:
        return None

    primary = os.getenv("GEMINI_BRIEF_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
    candidates = list(dict.fromkeys([primary, "gemini-3.5-flash-lite", "gemini-3.8-flash"]))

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

    for model in candidates:
        out = _call_gemini_model(api_key, model, system_instruction, prompt)
        if out is not None:
            return out
    return None
