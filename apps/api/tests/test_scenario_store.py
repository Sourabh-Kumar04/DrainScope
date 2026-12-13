import datetime
import os
import sqlite3
import time
from pathlib import Path

from app.schemas import FieldIncidentCreate, SavedScenarioCreate
from app.services import scenario_store
from app.services.scenario_store import ScenarioStore
from scripts.backup_workspace_db import backup_database


def test_schema_migration_is_versioned_and_idempotent(tmp_path: Path):
    db_path = tmp_path / "workspace.db"
    store = ScenarioStore(db_path)
    store.create_scenario("workspace_a", SavedScenarioCreate(name="Baseline"))

    store_again = ScenarioStore(db_path)
    scenarios = store_again.list_scenarios("workspace_a")
    with sqlite3.connect(db_path) as conn:
        version = conn.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[
            0
        ]
        incident_columns = {
            row[1] for row in conn.execute("PRAGMA table_info(field_incident_reports)")
        }

    assert version == scenario_store._SCHEMA_VERSION
    assert "observed_at_utc" in incident_columns
    assert [scenario.name for scenario in scenarios] == ["Baseline"]


def test_initial_migration_preserves_existing_unversioned_database(tmp_path: Path):
    db_path = tmp_path / "legacy.db"
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "CREATE TABLE workspace_scenarios ("
            "id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, catchment_slug TEXT NOT NULL, "
            "name TEXT NOT NULL, rainfall_mm_hr REAL NOT NULL, projection_years INTEGER NOT NULL, "
            "nbs_impervious_reduction_pct REAL NOT NULL, park_detention_enabled INTEGER NOT NULL, "
            "target_zone_id TEXT, created_at_utc TEXT NOT NULL)"
        )
        conn.execute(
            "INSERT INTO workspace_scenarios VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "SCN-OLD",
                "workspace_a",
                "barapullah",
                "Legacy",
                60,
                0,
                0,
                0,
                None,
                "2026-01-01T00:00:00+00:00",
            ),
        )

    store = ScenarioStore(db_path)

    assert [scenario.id for scenario in store.list_scenarios("workspace_a")] == [
        "SCN-OLD"
    ]


def test_backup_is_verified_and_expired_files_are_pruned(tmp_path: Path):
    db_path = tmp_path / "workspace.db"
    backup_dir = tmp_path / "backups"
    with sqlite3.connect(db_path) as conn:
        conn.execute("CREATE TABLE sample (value TEXT)")
        conn.execute("INSERT INTO sample VALUES ('kept')")

    expired_backup = backup_dir / "drainscope-workspaces-20200101T000000Z.sqlite3"
    backup_dir.mkdir()
    expired_backup.write_bytes(b"expired")
    old_mtime = time.time() - 40 * 24 * 60 * 60
    os.utime(expired_backup, (old_mtime, old_mtime))
    now = datetime.datetime(2026, 12, 12, tzinfo=datetime.UTC)

    backup_path, removed = backup_database(db_path, backup_dir, keep_days=30, now=now)

    assert removed == 1
    assert not expired_backup.exists()
    with sqlite3.connect(backup_path) as conn:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("SELECT value FROM sample").fetchone()[0] == "kept"


def test_field_incident_reports_are_scoped_by_workspace(tmp_path: Path):
    store = ScenarioStore(tmp_path / "workspace.db")
    report = FieldIncidentCreate(
        location="Moolchand underpass",
        lat=28.5642,
        lng=77.2342,
        observed_depth_cm=35,
        driver_tag="Blocked inlet",
    )

    created = store.add_field_incident("barapullah", report, "workspace_a")

    assert created.workspace_id == "workspace_a"
    assert len(store.list_field_incidents("barapullah", "workspace_a")) == 1
    assert store.list_field_incidents("barapullah", "workspace_b") == []


def test_v1_database_migration_adds_workspace_scope_to_existing_reports(tmp_path: Path):
    db_path = tmp_path / "v1.db"
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            "CREATE TABLE schema_migrations ("
            "version INTEGER PRIMARY KEY, applied_at_utc TEXT NOT NULL)"
        )
        conn.execute(
            "INSERT INTO schema_migrations VALUES (1, '2026-01-01T00:00:00+00:00')"
        )
        conn.execute(
            "CREATE TABLE field_incident_reports ("
            "id TEXT PRIMARY KEY, catchment_slug TEXT NOT NULL, location TEXT NOT NULL, "
            "lat REAL NOT NULL, lng REAL NOT NULL, observed_depth_cm INTEGER NOT NULL, "
            "driver_tag TEXT NOT NULL, reporter_note TEXT NOT NULL, reported_at_utc TEXT NOT NULL)"
        )
        conn.execute(
            "INSERT INTO field_incident_reports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                "FLD-OLD",
                "barapullah",
                "Old report",
                28.56,
                77.23,
                25,
                "Blocked inlet",
                "legacy report",
                "2026-01-01T00:00:00+00:00",
            ),
        )

    store = ScenarioStore(db_path)

    migrated = store.list_field_incidents("barapullah", "default")
    assert [item.id for item in migrated] == ["FLD-OLD"]


def test_non_development_requires_explicit_workspace_db_path(monkeypatch):
    monkeypatch.delenv("DRAINSCOPE_WORKSPACES_DB", raising=False)
    monkeypatch.setattr(
        scenario_store,
        "get_settings",
        lambda: type("Settings", (), {"app_env": "production"})(),
    )

    try:
        ScenarioStore()
    except RuntimeError as error:
        assert "DRAINSCOPE_WORKSPACES_DB" in str(error)
    else:
        raise AssertionError("Production storage must not default to temporary SQLite")
