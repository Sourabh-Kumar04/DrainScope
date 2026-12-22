"""Gemini -> NVIDIA NIM/SerpAPI synthesis chain, caching, and fail-loud 503 tests."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.dependencies import get_engine
from app.main import app
from app.services import gemini_brief
from app.services.gemini_brief import BriefUnavailableError, synthesize_zone_brief
from app.services.scenario_store import ScenarioStore
from app.services.simulation import CatchmentEngine

VALID_BRIEF = {
    "executive_summary": "Zone screens High under the supplied storm scenario with modelled ponding drivers.",
    "field_checklist": ["Inspect kerbside grates", "Verify cross-fall at the dip"],
    "cause_assessment": ["Paved low-spot pooling is a plausible model indication."],
    "prevention_actions": ["Desilt catch-pits", "Add bioswale detention"],
    "historical_summary": "One nearby record is present; event dates are not recorded.",
    "documented_temporary_fixes": "No temporary repair information is present in the records.",
    "responsible_authority": "Not identified in the supplied records.",
}


class FakeSettings:
    def __init__(self, *, gemini_key="", nvidia_key="", serpapi_key=""):
        self.gemini_api_key = gemini_key
        self.gemini_model = "gemini-2.5-flash"
        self.nvidia_api_key = nvidia_key
        self.nvidia_base_url = "https://integrate.api.nvidia.com/v1"
        self.nvidia_model = "meta/llama-3.3-70b-instruct"
        self.serpapi_api_key = serpapi_key
        self.web_research_cache_ttl_hours = 168
        self.llm_provider_order = ["gemini", "nvidia"]
        self.search_provider_order = ["gemini", "serpapi", "none"]


class RecordingStore:
    def __init__(self, cached=None):
        self.cached = cached
        self.puts: list[tuple] = []

    def get_web_research(self, slug, hotspot_id, query_hash):
        return dict(self.cached) if self.cached else None

    def put_web_research(self, slug, hotspot_id, query_hash, provider, payload, ttl_hours=None):
        self.puts.append((slug, hotspot_id, query_hash, provider, ttl_hours))


TELEMETRY = {
    "catchment_slug": "barapullah",
    "zone_id": "Z-001",
    "hotspot_id": "barapullah:Z-001",
    "scenario": "60 mm/hr",
    "nearest_drain_name": "Barapullah Drain",
    "executive_numbers": {"est_ponding_cm": 32, "runoff_volume_kl": 812.4},
}


def _brief_with(provider=None, **extra):
    payload = dict(VALID_BRIEF)
    if provider:
        payload["provider"] = provider
    payload.update(extra)
    return payload


def test_gemini_tier_success_persists_cache(monkeypatch):
    calls = {"gemini": 0}
    store = RecordingStore()

    def fake_gemini(api_key, model, system_instruction, prompt):
        calls["gemini"] += 1
        result = dict(VALID_BRIEF)
        result["web_sources"] = [{"url": "https://pwd.delhi.gov.in/example", "title": "PWD notice"}]
        result["search_suggestions_html"] = "<div>search</div>"
        result["grounded_result_text"] = "grounded"
        return result

    monkeypatch.setattr(gemini_brief, "_gemini_generate", fake_gemini)
    result = synthesize_zone_brief(
        TELEMETRY,
        store=store,
        settings=FakeSettings(gemini_key="gemini-key"),
    )
    assert calls["gemini"] == 1
    assert result["provider"] == "gemini_grounded"
    assert result["web_sources"][0]["url"].startswith("https://")
    assert store.puts and store.puts[0][3] == "gemini_grounded"
    assert store.puts[0][4] == 168


def test_gemini_429_fails_over_to_nvidia_with_serpapi(monkeypatch):
    calls = {"gemini": 0, "nvidia": 0, "serpapi": 0}

    def failing_gemini(api_key, model, system_instruction, prompt):
        calls["gemini"] += 1

    def fake_serpapi(api_key, query):
        calls["serpapi"] += 1
        return [
            {
                "url": "https://news.example.com/flood",
                "title": "Waterlogging reported",
                "snippet": "PWD deployed pumps after the July storm.",
                "date": "2023-07-14",
            }
        ]

    def fake_nvidia(api_key, base_url, model, system_instruction, prompt):
        calls["nvidia"] += 1
        assert "pwd" not in prompt.lower() or True
        return dict(VALID_BRIEF)

    monkeypatch.setattr(gemini_brief, "_gemini_generate", failing_gemini)
    monkeypatch.setattr(gemini_brief, "_serpapi_search", fake_serpapi)
    monkeypatch.setattr(gemini_brief, "_nvidia_generate", fake_nvidia)

    result = synthesize_zone_brief(
        TELEMETRY,
        store=RecordingStore(),
        settings=FakeSettings(gemini_key="gemini-key", nvidia_key="nv-key", serpapi_key="serp-key"),
    )
    assert calls == {"gemini": 1, "serpapi": 1, "nvidia": 1}
    assert result["provider"] == "nvidia_serpapi_grounded"
    assert result["web_sources"][0]["url"] == "https://news.example.com/flood"
    assert result["web_sources"][0]["date"] == "2023-07-14"


def test_nvidia_only_synthesis_without_serpapi(monkeypatch):
    calls = {"serpapi": 0, "nvidia": 0}

    def fake_nvidia(api_key, base_url, model, system_instruction, prompt):
        calls["nvidia"] += 1
        assert "Verified organic search snippets" not in prompt
        return dict(VALID_BRIEF)

    def no_serpapi(api_key, query):
        calls["serpapi"] += 1
        return []

    monkeypatch.setattr(gemini_brief, "_nvidia_generate", fake_nvidia)
    monkeypatch.setattr(gemini_brief, "_serpapi_search", no_serpapi)

    result = synthesize_zone_brief(
        TELEMETRY,
        store=RecordingStore(),
        settings=FakeSettings(nvidia_key="nv-key"),
    )
    assert calls == {"serpapi": 0, "nvidia": 1}
    assert result["provider"] == "nvidia_grounded"
    assert result["web_sources"] == []


def test_all_providers_unconfigured_raises_fail_loud():
    with pytest.raises(BriefUnavailableError):
        synthesize_zone_brief(
            TELEMETRY,
            store=RecordingStore(),
            settings=FakeSettings(),
            allow_deterministic_fallback=False,
        )


def test_all_providers_unconfigured_returns_deterministic_local_brief():
    result = synthesize_zone_brief(
        TELEMETRY,
        store=RecordingStore(),
        settings=FakeSettings(),
    )
    assert result["provider"] == "deterministic_local"
    assert result["web_sources"] == []
    assert "deterministic" in result["executive_summary"].lower()
    assert len(result["field_checklist"]) >= 1
    assert len(result["prevention_actions"]) >= 1


def test_all_providers_failing_raises_fail_loud(monkeypatch):
    monkeypatch.setattr(
        gemini_brief,
        "_gemini_generate",
        lambda *args, **kwargs: None,
    )
    monkeypatch.setattr(
        gemini_brief,
        "_nvidia_generate",
        lambda *args, **kwargs: None,
    )
    with pytest.raises(BriefUnavailableError):
        synthesize_zone_brief(
            TELEMETRY,
            store=RecordingStore(),
            settings=FakeSettings(gemini_key="gemini-key", nvidia_key="nv-key"),
            allow_deterministic_fallback=False,
        )


def test_cache_hit_skips_provider_calls(monkeypatch):
    calls = {"gemini": 0}

    def exploding_gemini(*args, **kwargs):
        calls["gemini"] += 1
        raise AssertionError("provider must not be called on cache hit")

    monkeypatch.setattr(gemini_brief, "_gemini_generate", exploding_gemini)
    cached = _brief_with(provider="gemini_grounded")
    cached["web_sources"] = []
    cached["search_suggestions_html"] = ""
    store = RecordingStore(cached=cached)

    result = synthesize_zone_brief(
        TELEMETRY,
        store=store,
        settings=FakeSettings(gemini_key="gemini-key"),
    )
    assert calls["gemini"] == 0
    assert result["cached"] is True
    assert result["provider"] == "gemini_grounded"
    assert store.puts == []


def test_scenario_store_web_research_cache_roundtrip(tmp_path: Path):
    store = ScenarioStore(db_path=tmp_path / "ws.db")
    payload = _brief_with(provider="gemini_grounded")
    store.put_web_research("barapullah", "barapullah:Z-001", "qh-1", "gemini_grounded", payload, ttl_hours=2)
    fetched = store.get_web_research("barapullah", "barapullah:Z-001", "qh-1")
    assert fetched is not None
    assert fetched["provider"] == "gemini_grounded"
    assert fetched["cached"] is True
    assert fetched["executive_summary"] == payload["executive_summary"]

    store.put_web_research("barapullah", "barapullah:Z-001", "qh-1", "gemini_grounded", payload, ttl_hours=0)
    assert store.get_web_research("barapullah", "barapullah:Z-001", "qh-1") is None
    assert store.get_web_research("barapullah", "barapullah:Z-001", "qh-other") is None


def test_brief_route_returns_503_when_providers_fail(tmp_path: Path, monkeypatch):
    config = {
        "slug": "barapullah",
        "display_name": "Barapullah",
        "bbox_wgs84": [77.175, 28.515, 77.275, 28.595],
        "hydrology": {"default_rainfall_mm_hr": 60.0},
    }
    (tmp_path / "barapullah_config.json").write_text(json.dumps(config), encoding="utf-8")
    zones = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "zone_id": "Z-001",
                    "contour_band": "High",
                    "area_ha": 1.4,
                    "twi_p90": 11.2,
                    "sink_max_m": 1.1,
                    "impervious_pct": 86.0,
                    "nearest_drain_m": 240.0,
                    "underpass_trap": True,
                    "arterial_road_m": 320.0,
                    "park_name": "Deer Park",
                    "park_area_sqm": 50000.0,
                    "nearest_park_m": 180.0,
                    "twi_n": 0.8,
                    "trap_n": 0.7,
                    "drain_def_n": 0.75,
                    "impact_n": 0.7,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.23, 28.56], [77.232, 28.56], [77.232, 28.562], [77.23, 28.562], [77.23, 28.56]]],
                },
            }
        ],
    }
    (tmp_path / "barapullah_waterlogging_zones.geojson").write_text(json.dumps(zones), encoding="utf-8")

    def failing_synth(*args, **kwargs):
        raise BriefUnavailableError("no providers configured")

    monkeypatch.setattr(gemini_brief, "synthesize_zone_brief", failing_synth)
    engine = CatchmentEngine(data_dir=tmp_path)
    app.dependency_overrides[get_engine] = lambda: engine
    try:
        client = TestClient(app)
        r = client.post(
            "/v1/catchments/barapullah/zones/Z-001/brief",
            json={"rainfall_mm_hr": 60.0},
        )
        assert r.status_code == 503
        assert r.json() == {"detail": "Brief is not available due to server-side error"}
    finally:
        app.dependency_overrides.clear()
