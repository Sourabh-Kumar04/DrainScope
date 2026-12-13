"""Bounded Gemini 3.5 Flash-Lite synthesis for Zone Intervention Briefs.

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


def _call_gemini_model(api_key: str, model: str, system_instruction: str, prompt: str) -> dict[str, Any] | None:
    endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"

    gen_cfg: dict[str, Any] = {
        "temperature": 0.2,
        "maxOutputTokens": 1536,
        "responseMimeType": "application/json",
        "responseSchema": {
            "type": "OBJECT",
            "properties": {
                "executive_summary": {"type": "STRING"},
                "field_checklist": {
                    "type": "ARRAY",
                    "items": {"type": "STRING"},
                },
                "cause_assessment": {"type": "ARRAY", "items": {"type": "STRING"}},
                "prevention_actions": {"type": "ARRAY", "items": {"type": "STRING"}},
                "historical_summary": {"type": "STRING"},
                "documented_temporary_fixes": {"type": "STRING"},
                "responsible_authority": {"type": "STRING"},
            },
            "required": [
                "executive_summary", "field_checklist", "cause_assessment",
                "prevention_actions", "historical_summary",
                "documented_temporary_fixes", "responsible_authority",
            ],
        },
    }
    tcfg = _thinking_config(model)
    if tcfg is not None:
        gen_cfg["thinkingConfig"] = tcfg

    payload = {
        "systemInstruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "tools": [{"google_search": {}}],
        "generationConfig": gen_cfg,
    }

    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=20.0) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        parts = body.get("candidates", [{}])[0].get("content", {}).get("parts", [])
        text = "".join(p.get("text", "") for p in parts if isinstance(p, dict) and not p.get("thought")).strip()
        if text.startswith("```"):
            text = text.strip("`").removeprefix("json").strip()
        parsed = json.loads(text)
        grounding = body.get("candidates", [{}])[0].get("groundingMetadata", {}) or {}
        search_suggestions_html = str(
            (grounding.get("searchEntryPoint") or {}).get("renderedContent") or ""
        )
        web_sources: list[dict[str, str]] = []
        for chunk in grounding.get("groundingChunks", []) or []:
            web = chunk.get("web") or {}
            uri, title = str(web.get("uri") or "").strip(), str(web.get("title") or "Web source").strip()
            if uri.startswith(("https://", "http://")):
                web_sources.append({"url": uri, "title": title})
        web_sources = list({source["url"]: source for source in web_sources}.values())[:8]
        summary = str(parsed.get("executive_summary") or "").strip()
        checklist = [str(item).strip() for item in (parsed.get("field_checklist") or []) if str(item).strip()]
        causes = [str(item).strip() for item in (parsed.get("cause_assessment") or []) if str(item).strip()]
        prevention = [str(item).strip() for item in (parsed.get("prevention_actions") or []) if str(item).strip()]
        result = {
            "executive_summary": summary,
            "field_checklist": checklist[:5],
            "cause_assessment": causes[:4],
            "prevention_actions": prevention[:5],
            "historical_summary": str(parsed.get("historical_summary") or "").strip(),
            "documented_temporary_fixes": str(parsed.get("documented_temporary_fixes") or "").strip(),
            "responsible_authority": str(parsed.get("responsible_authority") or "").strip(),
            "web_sources": web_sources,
            "grounded_result_text": text,
            "search_suggestions_html": search_suggestions_html,
        }
        if (len(summary) >= 30 and len(checklist) >= 2 and causes
                and prevention and result["historical_summary"]
                and result["documented_temporary_fixes"] and result["responsible_authority"]):
            return result
        logger.warning("Gemini brief (%s) returned incomplete JSON payload", model)
    except urllib.error.HTTPError as exc:
        logger.warning("Gemini brief (%s) returned HTTP %s", model, exc.code)
    except Exception as exc:  # noqa: BLE001 - AI synthesis is optional and falls back to deterministic output.
        logger.warning("Gemini brief (%s) failed: %s", model, type(exc).__name__)
    return None


def synthesize_gemini_brief(telemetry: dict[str, Any]) -> dict[str, Any] | None:
    api_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or "").strip()
    if not api_key:
        return None

    model = os.getenv("GEMINI_BRIEF_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"

    system_instruction = (
        "You are an urban flood screening analyst. Use supplied telemetry and verifiable findings from Google Search. "
        "Never invent incident dates, event details, causes, temporary repairs, responsible agencies, "
        "rainfall observations, or measurements. Search the web for historical incidents and official "
        "municipal/agency records near the supplied place names and coordinates. Prefer official sources "
        "and only state repairs or responsibility when a source explicitly supports it. Clearly distinguish recorded history from model-based "
        "possible mechanisms. When evidence is absent, say it is not recorded or not identified. "
        "A modeled rainfall threshold is not a guaranteed safe rainfall limit. Do not call modeled "
        "screening area actual inundated area. Never imply that a listed data source proves agency responsibility."
    )

    prompt = (
        "Research this specific hotspot using Google Search and return a concise executive_summary, "
        "2-4 evidence-grounded cause_assessment items, "
        "3-5 prevention_actions, 3-5 field_checklist items, and short historical_summary, "
        "documented_temporary_fixes, and responsible_authority values. Only report an incident as "
        "nearby if it appears in nearby_incidents, preserving its place/source. Since the supplied "
        "records may omit repairs and ownership, search for attributable sources; if none support an answer, "
        "explicitly say not found instead of guessing. Describe "
        "cause_assessment as plausible model indications, not proven historical causes. Input:\n"
        + json.dumps(telemetry, indent=2)
    )

    return _call_gemini_model(api_key, model, system_instruction, prompt)
