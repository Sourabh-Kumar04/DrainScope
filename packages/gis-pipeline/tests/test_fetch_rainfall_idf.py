import hashlib
import json
from pathlib import Path

import pytest

from scripts.fetch_rainfall_idf import (
    IDF_FALLBACK,
    derive_hyetograph,
    resolve_events,
    resolve_idf_reference,
    run_ingestion,
)


def _write_fixture(root: Path) -> tuple[Path, Path, Path, Path]:
    config_path = root / "fixture.json"
    config_path.write_text(
        json.dumps({"slug": "fixture", "bbox_wgs84": [77.10, 28.50, 77.30, 28.65]}),
        encoding="utf-8",
    )
    defaults = {
        "default_sar_events": {
            "yamuna_2023": {"start": "2023-07-08", "end": "2023-07-08"},
            "delhi_2024_june": {"start": "2024-06-28", "end": "2024-06-28"},
        },
        "idf_curves": {
            "station": "IMD Safdarjung",
            "source_url": "https://imdpune.gov.in/",
            "durations_hours": [1],
            "return_periods_mm_hr": {"2yr": 35.0, "5yr": 60.0, "10yr": 100.0},
        },
    }
    defaults_path = root / "hydro_defaults.json"
    defaults_path.write_text(json.dumps(defaults), encoding="utf-8")
    raw_dir = root / "data" / "raw"
    out_dir = root / "data" / "out"
    raw_dir.mkdir(parents=True)
    out_dir.mkdir(parents=True)
    (out_dir / "fixture_config.json").write_text(
        json.dumps({"slug": "fixture", "hydrology": {"storm_to_mm": {"2yr": 10.0}}}),
        encoding="utf-8",
    )
    return config_path, defaults_path, raw_dir, out_dir


def _series(root: Path) -> list[dict]:
    series = [
        {"time_utc": "2023-07-08T00:00:00Z", "precip_mm": 5.0},
        {"time_utc": "2023-07-08T00:30:00Z", "precip_mm": 15.0},
        {"time_utc": "2023-07-08T01:00:00Z", "precip_mm": 0.0},
    ]
    for entry in list(series):
        series.append(
            {
                "time_utc": entry["time_utc"].replace("2023-07-08", "2024-06-28"),
                "precip_mm": entry["precip_mm"] / 2.0,
            }
        )
    return series


def test_idf_reference_defaults_are_cited_and_overridable(tmp_path: Path):
    assert resolve_idf_reference({}) == {
        "station": "IMD Safdarjung",
        "source_url": "https://imdpune.gov.in/",
        "durations_hours": [1.0],
        "return_periods_mm_hr": {"2yr": 35.0, "5yr": 60.0, "10yr": 100.0},
    }
    assert IDF_FALLBACK["source_url"].startswith("https://")

    overrides = resolve_idf_reference(
        {
            "idf_curves": {
                "station": "IMD Agra",
                "source_url": "https://imdpune.gov.in/agra",
                "durations_hours": [1],
                "return_periods_mm_hr": {"2yr": 20.0},
            }
        }
    )
    assert overrides["station"] == "IMD Agra"
    assert overrides["return_periods_mm_hr"] == {"2yr": 20.0}


def test_hyetograph_derivation_and_peak_1h_from_imerg_payload():
    event = {"label": "yamuna_2023", "start": "2023-07-08", "end": "2023-07-08"}
    series = [
        {"time_utc": "2023-07-08T00:00:00Z", "precip_mm": 5.0},
        {"time_utc": "2023-07-08T00:30:00Z", "precip_mm": 15.0},
        {"time_utc": "2023-07-08T01:00:00Z", "precip_mm": 0.0},
        # Outside the event window: must be clipped away.
        {"time_utc": "2023-07-09T00:00:00Z", "precip_mm": 99.0},
    ]
    hyetograph = derive_hyetograph(event, series)

    assert hyetograph["label"] == "yamuna_2023"
    assert hyetograph["steps_mm_hr"] == [10.0, 30.0, 0.0]
    assert hyetograph["step_times_utc"][-1] == "2023-07-08T01:00:00Z"
    # Peak 1-hr intensity averages the two consecutive half-hour intensities: (10+30)/2.
    assert hyetograph["peak_1h_mm_hr"] == pytest.approx(20.0)


def test_events_resolve_from_cli_json_and_defaults(tmp_path: Path):
    _config_path, defaults_path, _raw_dir, _out_dir = _write_fixture(tmp_path)
    defaults = json.loads(defaults_path.read_text(encoding="utf-8"))

    events = resolve_events('[{"label":"storm","start":"2023-07-08","end":"2023-07-09"}]', defaults)
    assert events == [{"label": "storm", "start": "2023-07-08", "end": "2023-07-09"}]

    assert resolve_events(None, defaults)[0]["label"] == "yamuna_2023"

    with pytest.raises(ValueError, match="non-empty JSON list"):
        resolve_events("[]", defaults)
    with pytest.raises(ValueError, match="No storm windows"):
        resolve_events(None, {})


def test_run_ingestion_emits_outputs_and_sha256_manifest(tmp_path: Path, monkeypatch):
    config_path, defaults_path, raw_dir, out_dir = _write_fixture(tmp_path)
    monkeypatch.setattr("scripts.fetch_rainfall_idf.fetch_imerg_series", lambda *a, **k: _series(tmp_path))

    result = run_ingestion(config_path, defaults_path, raw_dir, out_dir)

    hyetographs = json.loads((raw_dir / "fixture_rainfall_hyetographs.json").read_text(encoding="utf-8"))
    assert hyetographs["slug"] == "fixture"
    assert len(hyetographs["events"]) == 2
    first = hyetographs["events"][0]
    assert first["steps_mm_hr"] == [10.0, 30.0, 0.0]
    assert first["peak_1h_mm_hr"] == pytest.approx(20.0)

    idf = json.loads((raw_dir / "fixture_rainfall_idf.json").read_text(encoding="utf-8"))
    assert idf == {
        "slug": "fixture",
        "station": "IMD Safdarjung",
        "return_periods_mm_hr": {"2yr": 35.0, "5yr": 60.0, "10yr": 100.0},
        "source_url": "https://imdpune.gov.in/",
    }

    config = json.loads((out_dir / "fixture_config.json").read_text(encoding="utf-8"))
    assert config["hydrology"]["storm_to_mm"] == {"2yr": 35.0, "5yr": 60.0, "10yr": 100.0}
    assert config["hydrology"]["storm_to_mm_source"]["station"] == "IMD Safdarjung"

    manifest = json.loads((raw_dir / "fixture_rainfall_manifest.json").read_text(encoding="utf-8"))
    manifest_paths = {entry["path"] for entry in manifest["files"]}
    assert manifest_paths == {
        str(raw_dir / "fixture_rainfall_hyetographs.json"),
        str(raw_dir / "fixture_rainfall_idf.json"),
        str(out_dir / "fixture_config.json"),
    }
    for entry in manifest["files"]:
        assert hashlib.sha256(Path(entry["path"]).read_bytes()).hexdigest() == entry["sha256"]
    assert result["events"][0]["fetched_steps"] == 3


def test_run_ingestion_fails_loudly_and_writes_no_rainfall_outputs(tmp_path: Path, monkeypatch, capsys):
    config_path, defaults_path, raw_dir, out_dir = _write_fixture(tmp_path)

    def boom(*args, **kwargs):
        raise RuntimeError("GES DISC unreachable")

    monkeypatch.setattr("scripts.fetch_rainfall_idf.fetch_imerg_series", boom)
    with pytest.raises(SystemExit) as excinfo:
        run_ingestion(config_path, defaults_path, raw_dir, out_dir)
    assert excinfo.value.code == 2
    assert not (raw_dir / "fixture_rainfall_hyetographs.json").exists()
    assert not (raw_dir / "fixture_rainfall_idf.json").exists()
    assert not (raw_dir / "fixture_rainfall_manifest.json").exists()
    assert "Refusing to fabricate rainfall values" in capsys.readouterr().out


def test_idf_only_mode_emits_reference_without_network_fetch(tmp_path: Path, monkeypatch):
    config_path, defaults_path, raw_dir, out_dir = _write_fixture(tmp_path)

    def unreachable(*args, **kwargs):
        raise AssertionError("network fetch must not run in --idf-only mode")

    monkeypatch.setattr("scripts.fetch_rainfall_idf.fetch_imerg_series", unreachable)

    run_ingestion(config_path, defaults_path, raw_dir, out_dir, idf_only=True)

    assert (raw_dir / "fixture_rainfall_idf.json").is_file()
    assert not (raw_dir / "fixture_rainfall_hyetographs.json").exists()
    config = json.loads((out_dir / "fixture_config.json").read_text(encoding="utf-8"))
    assert config["hydrology"]["storm_to_mm"]["5yr"] == 60.0
    manifest = json.loads((raw_dir / "fixture_rainfall_manifest.json").read_text(encoding="utf-8"))
    assert manifest["events"] == []
    for entry in manifest["files"]:
        assert hashlib.sha256(Path(entry["path"]).read_bytes()).hexdigest() == entry["sha256"]
