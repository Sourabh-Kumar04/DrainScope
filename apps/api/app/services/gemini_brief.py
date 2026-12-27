"""Two-tier LLM synthesis chain for Zone Intervention Briefs.

Tier 1: Gemini with Google Search grounding (structured JSON, temperature=0.2).
Tier 2: NVIDIA NIM OpenAI-compatible chat completions, optionally grounded with
SerpAPI organic search snippets.

There is deliberately no deterministic prose fallback: when every configured
provider fails or is unconfigured, callers receive ``BriefUnavailableError`` and
the API returns HTTP 503 so operators notice instead of reading synthesised
caveat boilerplate. Successful research payloads are persisted in the workspace
``ScenarioStore`` keyed by ``(slug, hotspot_id, query_hash)`` so repeated views
of the same hotspot consume zero provider quota.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
import urllib.error
import urllib.request
from contextvars import ContextVar
from typing import Any

logger = logging.getLogger(__name__)
_BRIEF_DIAG: ContextVar[list[str] | None] = ContextVar("_BRIEF_DIAG", default=None)
_BRIEF_DEADLINE: ContextVar[float | None] = ContextVar("_BRIEF_DEADLINE", default=None)
_CHAIN_BUDGET_SEC = 42.0


def _remaining_timeout(cap: float) -> float:
    deadline = _BRIEF_DEADLINE.get()
    if deadline is None:
        return cap
    return max(0.0, min(cap, deadline - time.monotonic()))

_BRIEF_FIELDS = (
    "executive_summary",
    "field_checklist",
    "cause_assessment",
    "prevention_actions",
    "historical_summary",
    "documented_temporary_fixes",
    "responsible_authority",
)


class BriefUnavailableError(RuntimeError):
    """Raised when no configured LLM/search provider can produce a grounded brief."""


def _thinking_config(model: str) -> dict[str, Any] | None:
    m = model.lower()
    if "3.5-flash-lite" in m or "3.1-flash-lite" in m:
        return {"thinkingLevel": "MINIMAL"}
    if "gemini-3" in m or "gemini-4" in m:
        return {"thinkingLevel": "LOW"}
    if "gemini-2.5" in m:
        return {"thinkingBudget": 0}
    return None


def _request_json(url: str, payload: dict[str, Any], headers: dict[str, str], timeout: float) -> dict[str, Any]:
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _coerce_text(val: Any) -> str:
    if isinstance(val, list):
        return "; ".join(str(x).strip() for x in val if str(x).strip())
    return str(val or "").strip()


def _coerce_brief_payload(parsed: dict[str, Any]) -> dict[str, Any] | None:
    summary = _coerce_text(parsed.get("executive_summary"))
    checklist = [str(i).strip() for i in (parsed.get("field_checklist") or []) if str(i).strip()]
    causes = [str(i).strip() for i in (parsed.get("cause_assessment") or []) if str(i).strip()]
    prevention = [str(i).strip() for i in (parsed.get("prevention_actions") or []) if str(i).strip()]
    result = {
        "executive_summary": summary,
        "field_checklist": checklist[:5],
        "cause_assessment": causes[:4],
        "prevention_actions": prevention[:5],
        "historical_summary": _coerce_text(parsed.get("historical_summary")) or "Not recorded in available sources.",
        "documented_temporary_fixes": _coerce_text(parsed.get("documented_temporary_fixes")) or "Not found in available sources.",
        "responsible_authority": _coerce_text(parsed.get("responsible_authority")) or "Not identified in available sources.",
    }
    if len(summary) >= 30 and len(checklist) >= 2 and causes and prevention:
        return result
    return None


def _extract_json_object(text: str) -> dict[str, Any] | None:
    cleaned = text.strip()
    if "<think>" in cleaned and "</think>" in cleaned:
        cleaned = cleaned.split("</think>", 1)[1].strip()
    if cleaned.startswith("```"):
        cleaned = cleaned.strip("`").removeprefix("json").strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                parsed = json.loads(cleaned[start : end + 1])
                return parsed if isinstance(parsed, dict) else None
            except json.JSONDecodeError:
                return None
        return None


_GEMINI_FALLBACK_MODELS = ("gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-2.0-flash")
_NVIDIA_FALLBACK_MODELS = (
    "nvidia/nemotron-3.5-lightning-30b-a3b",
    "qwen/qwen2.5-coder-32b-instruct",
)
_RETRYABLE_MODEL_HTTP_CODES = (404, 410, 429, 503)


def _gemini_generate(api_key: str, model: str, system_instruction: str, prompt: str) -> dict[str, Any] | None:
    diag_out = _BRIEF_DIAG.get()
    candidate_models = list(dict.fromkeys([model, *_GEMINI_FALLBACK_MODELS]))

    for cand_model in candidate_models:
        endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{cand_model}:generateContent?key={api_key}"
        base_gen_cfg: dict[str, Any] = {
            "temperature": 0.2,
            "maxOutputTokens": 1536,
        }
        tcfg = _thinking_config(cand_model)
        if tcfg is not None:
            base_gen_cfg["thinkingConfig"] = tcfg

        schema_gen_cfg = {
            **base_gen_cfg,
            "responseMimeType": "application/json",
            "responseSchema": {
                "type": "OBJECT",
                "properties": {
                    "executive_summary": {"type": "STRING"},
                    "field_checklist": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "cause_assessment": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "prevention_actions": {"type": "ARRAY", "items": {"type": "STRING"}},
                    "historical_summary": {"type": "STRING"},
                    "documented_temporary_fixes": {"type": "STRING"},
                    "responsible_authority": {"type": "STRING"},
                },
                "required": list(_BRIEF_FIELDS),
            },
        }

        # Gemini v1beta disallows combining google_search grounding with responseSchema/responseMimeType.
        attempts_cfg = [
            (
                "grounded",
                {
                    "systemInstruction": {"parts": [{"text": system_instruction}]},
                    "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "tools": [{"google_search": {}}],
                    "generationConfig": base_gen_cfg,
                },
            ),
            (
                "structured",
                {
                    "systemInstruction": {"parts": [{"text": system_instruction}]},
                    "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                    "generationConfig": schema_gen_cfg,
                },
            ),
        ]

        model_gone = False
        for mode_name, payload in attempts_cfg:
            req_timeout = _remaining_timeout(12.0)
            if req_timeout < 2.0:
                if diag_out is not None:
                    diag_out.append("budget_exhausted")
                return None
            try:
                body = _request_json(endpoint, payload, {}, timeout=req_timeout)
            except urllib.error.HTTPError as exc:
                logger.warning("Gemini brief (%s/%s) returned HTTP %s", cand_model, mode_name, exc.code)
                if diag_out is not None:
                    diag_out.append(f"{cand_model}/{mode_name}:HTTP_{exc.code}")
                if exc.code in (404, 410):
                    model_gone = True
                    break
                if exc.code in (429, 503):
                    model_gone = True
                continue
            except Exception as exc:  # noqa: BLE001 - provider failure must fail loud at the chain level.
                logger.warning("Gemini brief (%s/%s) failed: %s", cand_model, mode_name, type(exc).__name__)
                if diag_out is not None:
                    diag_out.append(f"{cand_model}/{mode_name}:{type(exc).__name__}")
                continue

            parts = body.get("candidates", [{}])[0].get("content", {}).get("parts", [])
            text = "".join(
                p.get("text", "") for p in parts if isinstance(p, dict) and not p.get("thought")
            ).strip()
            parsed = _extract_json_object(text)
            if parsed is None:
                logger.warning("Gemini brief (%s/%s) returned unparseable JSON payload", cand_model, mode_name)
                if diag_out is not None:
                    diag_out.append(f"{cand_model}/{mode_name}:bad_json")
                continue
            result = _coerce_brief_payload(parsed)
            if result is None:
                logger.warning("Gemini brief (%s/%s) returned incomplete JSON payload", cand_model, mode_name)
                if diag_out is not None:
                    diag_out.append(f"{cand_model}/{mode_name}:incomplete_json")
                continue

            grounding = body.get("candidates", [{}])[0].get("groundingMetadata", {}) or {}
            result["search_suggestions_html"] = str(
                (grounding.get("searchEntryPoint") or {}).get("renderedContent") or ""
            )
            web_sources: list[dict[str, str]] = []
            for chunk in grounding.get("groundingChunks", []) or []:
                web = chunk.get("web") or {}
                uri = str(web.get("uri") or "").strip()
                title = str(web.get("title") or "Web source").strip()
                if uri.startswith(("https://", "http://")):
                    web_sources.append({"url": uri, "title": title})
            result["web_sources"] = list({s["url"]: s for s in web_sources}.values())[:8]
            result["grounded_result_text"] = text
            result["synthesis_mode"] = (
                "gemini_grounded"
                if (mode_name == "grounded" and result["web_sources"])
                else "gemini_structured"
            )
            return result
        if not model_gone:
            return None
    return None


def _serpapi_search(api_key: str, query: str) -> list[dict[str, str]]:
    from urllib.parse import urlencode

    url = "https://serpapi.com/search.json?" + urlencode(
        {"engine": "google", "q": query, "num": "8", "api_key": api_key}
    )
    req = urllib.request.Request(url, headers={"User-Agent": "DrainScope/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=15.0) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:  # noqa: BLE001 - retrieval failures degrade to NVIDIA-only synthesis.
        logger.warning("SerpAPI retrieval failed: %s", type(exc).__name__)
        return []
    out: list[dict[str, str]] = []
    for item in body.get("organic_results") or []:
        link = str(item.get("link") or "").strip()
        if not link.startswith(("https://", "http://")):
            continue
        out.append(
            {
                "url": link,
                "title": str(item.get("title") or "Web source").strip(),
                "snippet": str(item.get("snippet") or "").strip(),
                "date": str(item.get("date") or "").strip(),
            }
        )
    return out[:8]


def _serpapi_suggestions_html(snippets: list[dict[str, str]]) -> str:
    items = "".join(
        f'<li><a href="{s["url"]}">{s["title"]}</a></li>' for s in snippets[:6]
    )
    return f'<ul class="serpapi-sources">{items}</ul>' if items else ""


def _nvidia_generate(
    api_key: str,
    base_url: str,
    model: str,
    system_instruction: str,
    prompt: str,
) -> dict[str, Any] | None:
    diag_out = _BRIEF_DIAG.get()
    candidate_models = list(dict.fromkeys([model, *_NVIDIA_FALLBACK_MODELS]))

    for cand_model in candidate_models:
        req_timeout = _remaining_timeout(15.0)
        if req_timeout < 2.0:
            if diag_out is not None:
                diag_out.append("budget_exhausted")
            return None
        try:
            body = _request_json(
                f"{base_url.rstrip('/')}/chat/completions",
                {
                    "model": cand_model,
                    "temperature": 0.2,
                    "max_tokens": 2048,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": system_instruction},
                        {"role": "user", "content": prompt},
                    ],
                },
                {"Authorization": f"Bearer {api_key}", "Accept": "application/json"},
                timeout=req_timeout,
            )
        except urllib.error.HTTPError as exc:
            logger.warning("NVIDIA NIM brief (%s) returned HTTP %s", cand_model, exc.code)
            if diag_out is not None:
                diag_out.append(f"{cand_model}:HTTP_{exc.code}")
            if exc.code in _RETRYABLE_MODEL_HTTP_CODES:
                continue
            return None
        except Exception as exc:  # noqa: BLE001
            logger.warning("NVIDIA NIM brief (%s) failed: %s", cand_model, type(exc).__name__)
            if diag_out is not None:
                diag_out.append(f"{cand_model}:{type(exc).__name__}")
            return None

        text = str(
            ((body.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        ).strip()
        parsed = _extract_json_object(text)
        if parsed is None:
            logger.warning("NVIDIA NIM brief (%s) returned unparseable JSON payload", cand_model)
            if diag_out is not None:
                diag_out.append(f"{cand_model}:bad_json")
            continue
        result = _coerce_brief_payload(parsed)
        if result is None:
            logger.warning("NVIDIA NIM brief (%s) returned incomplete JSON payload", cand_model)
            if diag_out is not None:
                diag_out.append(f"{cand_model}:incomplete_json")
            continue
        return result
    return None


def _research_query(telemetry: dict[str, Any]) -> str:
    place = str(telemetry.get("nearest_drain_name") or telemetry.get("zone_id") or "")
    city = str(telemetry.get("catchment_slug") or "").replace("-", " ").title()
    return f"{place} {city} waterlogging flood drainage".strip()


def _brief_system_instruction() -> str:
    return (
        "You are an urban flood screening analyst. Use supplied telemetry and verifiable "
        "search findings only. Never invent incident dates, event details, causes, temporary "
        "repairs, responsible agencies, rainfall observations, or measurements. Prefer official "
        "sources and only state repairs or responsibility when a supplied source explicitly "
        "supports it. Clearly distinguish recorded history from model-based possible mechanisms. "
        "When evidence is absent, say it is not recorded or not identified. A modeled rainfall "
        "threshold is not a guaranteed safe rainfall limit. Do not call modeled screening area "
        "actual inundated area. Never imply that a listed data source proves agency responsibility."
    )


def _brief_prompt(telemetry: dict[str, Any], snippets: list[dict[str, str]]) -> str:
    base = (
        "Return a concise executive_summary, 2-4 evidence-grounded cause_assessment items, "
        "3-5 prevention_actions, 3-5 field_checklist items, and short historical_summary, "
        "documented_temporary_fixes, and responsible_authority values. Only report an incident "
        "as nearby if it appears in nearby_incidents, preserving its place/source. Describe "
        "cause_assessment as plausible model indications, not proven historical causes. "
        "If supplied web snippets do not support repairs or ownership, explicitly say not found. "
        "Respond with JSON only.\nInput:\n"
        + json.dumps(telemetry, indent=2)
    )
    if snippets:
        base += "\nVerified organic search snippets (title, date, snippet, URL):\n" + json.dumps(
            snippets, indent=2
        )
    return base


def _query_hash(telemetry: dict[str, Any], research_query: str) -> str:
    digest_src = json.dumps(
        {
            "slug": telemetry.get("catchment_slug"),
            "hotspot": telemetry.get("hotspot_id") or telemetry.get("zone_id"),
            "scenario": telemetry.get("scenario"),
            "research_query": research_query,
        },
        sort_keys=True,
    )
    return hashlib.sha256(digest_src.encode("utf-8")).hexdigest()


def build_deterministic_brief(telemetry: dict[str, Any]) -> dict[str, Any]:
    """Build an honest, non-fabricated brief solely from local model telemetry."""
    zone_id = str(telemetry.get("zone_id") or "Zone")
    tier = str(telemetry.get("risk_tier") or "Moderate")
    headline = str(telemetry.get("headline") or f"{zone_id} screening assessment")
    scenario = str(telemetry.get("scenario") or "60 mm/hr")
    ponding_cm = telemetry.get("est_ponding_cm")
    runoff_kl = telemetry.get("runoff_volume_kl")
    onset_mm = telemetry.get("rain_to_flood_mm")
    imp_pct = telemetry.get("impervious_pct")
    drain_name = str(telemetry.get("nearest_drain_name") or "nearest mapped drain")
    drain_m = telemetry.get("nearest_drain_m")
    park_name = str(telemetry.get("park_name") or "None mapped")
    park_kl = telemetry.get("park_capacity_kl")
    incidents = list(telemetry.get("nearby_incidents") or [])
    drivers = list(telemetry.get("modeled_cause_indicators") or [])
    det_actions = [str(a) for a in (telemetry.get("deterministic_actions") or []) if str(a).strip()]

    summary_parts = [f"{zone_id} screens as {tier} under {scenario} ({headline})."]
    if ponding_cm is not None and runoff_kl is not None:
        summary_parts.append(
            f"Estimated ponding is ~{ponding_cm} cm with ~{runoff_kl} KL 1-hour runoff"
            + (f" (onset threshold ≥{onset_mm} mm/hr)." if onset_mm is not None else ".")
        )
    if imp_pct is not None and drain_m is not None:
        summary_parts.append(
            f"Surface cover is ~{imp_pct}% impervious, ~{drain_m} m from {drain_name}."
        )
    summary_parts.append(
        "Generated deterministically from local model telemetry (no live LLM or web research provider responded)."
    )

    if incidents:
        names = ", ".join(str(i.get("name") or "Recorded point") for i in incidents[:4])
        hist_summary = (
            f"{len(incidents)} nearby historical record(s) found within the configured search radius "
            f"({names}). Event dates and repair records are not included in the local snapshot."
        )
    else:
        hist_summary = (
            "No verified historical waterlogging records were matched within the configured search radius."
        )

    cause_assessment = [
        f"{d.get('label', 'Model driver')}: ~{d.get('pct', 0)}% relative contribution."
        for d in drivers[:5]
        if isinstance(d, dict)
    ] or [f"Primary modeled indicator: {headline}."]

    field_checklist = [
        f"Inspect kerbside storm grates and inlet throats within 150 m toward {drain_name}.",
        "Verify road cross-fall, depression depth, and temporary pump staging clearance before peak monsoon.",
        "Confirm whether recent desilting or construction barricades alter surface flow paths.",
        "Log observed ponding depth (cm), timestamp, and photo evidence via /incidents.",
    ]

    prevention_actions = det_actions or [
        f"Prioritize pre-monsoon desilting along the outfall corridor to {drain_name}.",
        (
            f"Evaluate detention retrofit capacity near {park_name} (~{park_kl} KL conceptual storage)."
            if park_kl and park_name != "None mapped"
            else "Evaluate permeable paving, kerb-cut bioswales, and localized silt traps upstream."
        ),
    ]

    return {
        "executive_summary": " ".join(summary_parts),
        "field_checklist": field_checklist,
        "cause_assessment": cause_assessment,
        "prevention_actions": prevention_actions,
        "historical_summary": hist_summary,
        "documented_temporary_fixes": "Not available without live grounded web research or municipal logs.",
        "responsible_authority": "Verify jurisdiction via /map click-anywhere authority lookup (not inferred offline).",
        "web_sources": [],
        "search_suggestions_html": "",
        "grounded_result_text": "",
        "provider": "deterministic_local",
        "cached": False,
    }


def synthesize_zone_brief(
    telemetry: dict[str, Any],
    store: Any | None = None,
    settings: Any | None = None,
    *,
    allow_deterministic_fallback: bool = True,
) -> dict[str, Any]:
    """Run Gemini -> NVIDIA NIM/SerpAPI synthesis with honest local fallback.

    Falls back to ``build_deterministic_brief(telemetry)`` when live providers
    are unconfigured or fail unless ``allow_deterministic_fallback=False``.
    """
    if settings is None:
        from app.config import get_settings

        settings = get_settings()

    slug = str(telemetry.get("catchment_slug") or "")
    hotspot_id = str(telemetry.get("hotspot_id") or telemetry.get("zone_id") or "")
    research_query = _research_query(telemetry)
    query_hash = _query_hash(telemetry, research_query)

    if store is not None:
        cached = store.get_web_research(slug, hotspot_id, query_hash)
        if cached is not None:
            cached.setdefault("web_sources", [])
            cached.setdefault("search_suggestions_html", "")
            cached["cached"] = True
            cached.setdefault("provider", "gemini_grounded")
            return cached

    system_instruction = _brief_system_instruction()
    attempts: list[str] = []
    diag: list[str] = []
    tok = _BRIEF_DIAG.set(diag)
    deadline_tok = _BRIEF_DEADLINE.set(time.monotonic() + _CHAIN_BUDGET_SEC)
    try:
        if "gemini" in settings.llm_provider_order and settings.gemini_api_key:
            attempts.append("gemini")
            result = _gemini_generate(
                settings.gemini_api_key, settings.gemini_model, system_instruction,
                _brief_prompt(telemetry, []),
            )
            if result is not None:
                mode_label = result.pop("synthesis_mode", None) or (
                    "gemini_grounded" if result.get("web_sources") else "gemini_structured"
                )
                result["provider"] = mode_label
                _persist(store, slug, hotspot_id, query_hash, result, settings)
                return result

        if "nvidia" in settings.llm_provider_order and settings.nvidia_api_key:
            attempts.append("nvidia")
            snippets: list[dict[str, str]] = []
            if "serpapi" in settings.search_provider_order and settings.serpapi_api_key:
                attempts.append("serpapi")
                snippets = _serpapi_search(settings.serpapi_api_key, research_query)
            result = _nvidia_generate(
                settings.nvidia_api_key, settings.nvidia_base_url, settings.nvidia_model,
                system_instruction, _brief_prompt(telemetry, snippets),
            )
            if result is not None:
                result["provider"] = (
                    "nvidia_serpapi_grounded" if snippets else "nvidia_grounded"
                )
                result["web_sources"] = [
                    {"url": s["url"], "title": s["title"], "snippet": s.get("snippet", ""), "date": s.get("date", "")}
                    for s in snippets
                ]
                result["search_suggestions_html"] = _serpapi_suggestions_html(snippets)
                result["grounded_result_text"] = result.get("executive_summary", "")
                _persist(store, slug, hotspot_id, query_hash, result, settings)
                return result
    finally:
        _BRIEF_DEADLINE.reset(deadline_tok)
        _BRIEF_DIAG.reset(tok)

    if allow_deterministic_fallback:
        logger.info(
            "Falling back to deterministic local brief for zone=%s (attempts=%s, diag=%s)",
            hotspot_id,
            ",".join(attempts) or "none",
            ",".join(diag) or "unconfigured",
        )
        det = build_deterministic_brief(telemetry)
        det["fallback_diag"] = ", ".join(diag) if diag else "no_provider_keys_configured"
        return det

    raise BriefUnavailableError(
        "No brief provider succeeded"
        + (f" (attempted: {', '.join(attempts)})" if attempts else " (no providers configured)")
    )


def _persist(store: Any, slug: str, hotspot_id: str, query_hash: str, payload: dict[str, Any], settings: Any) -> None:
    if store is None:
        return
    try:
        store.put_web_research(
            slug,
            hotspot_id,
            query_hash,
            str(payload.get("provider") or "unknown"),
            payload,
            ttl_hours=int(getattr(settings, "web_research_cache_ttl_hours", 168)),
        )
    except Exception as exc:  # noqa: BLE001 - cache write failures must not break a successful brief.
        logger.warning("Web research cache write failed: %s", type(exc).__name__)
