# Multi-tenant workspace scenario persistence (SQLite WAL with PostgreSQL-compatible schema).

import datetime
import os
import re
import sqlite3
import tempfile
import threading
import uuid
from pathlib import Path
from app.schemas import FieldIncidentCreate, FieldIncidentRecord, SavedScenario, SavedScenarioCreate

_WS_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


def validate_workspace_id(workspace_id: str) -> str:
    cleaned = (workspace_id or "default").strip()
    if not _WS_RE.match(cleaned):
        raise ValueError("Invalid workspace_id (expected 1-64 alphanumeric, '-' or '_' characters).")
    return cleaned


class ScenarioStore:
    def __init__(self, db_path: Path | None = None):
        if db_path is None:
            env_path = os.getenv("DRAINSCOPE_WORKSPACES_DB", "").strip()
            db_path = Path(env_path) if env_path else Path(tempfile.gettempdir()) / "drainscope_workspaces.db"
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._lock, self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS workspace_scenarios ("
                "id TEXT PRIMARY KEY, "
                "workspace_id TEXT NOT NULL, "
                "catchment_slug TEXT NOT NULL, "
                "name TEXT NOT NULL, "
                "rainfall_mm_hr REAL NOT NULL, "
                "projection_years INTEGER NOT NULL, "
                "nbs_impervious_reduction_pct REAL NOT NULL, "
                "park_detention_enabled INTEGER NOT NULL, "
                "target_zone_id TEXT, "
                "created_at_utc TEXT NOT NULL);"
            )
            conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_ws_scenarios_ws ON workspace_scenarios(workspace_id, created_at_utc DESC);"
            )
            conn.execute(
                "CREATE TABLE IF NOT EXISTS field_incident_reports ("
                "id TEXT PRIMARY KEY, "
                "catchment_slug TEXT NOT NULL, "
                "location TEXT NOT NULL, "
                "lat REAL NOT NULL, "
                "lng REAL NOT NULL, "
                "observed_depth_cm INTEGER NOT NULL, "
                "driver_tag TEXT NOT NULL, "
                "reporter_note TEXT NOT NULL, "
                "reported_at_utc TEXT NOT NULL);"
            )

    def list_scenarios(self, workspace_id: str, catchment_slug: str | None = None) -> list[SavedScenario]:
        ws = validate_workspace_id(workspace_id)
        with self._lock, self._connect() as conn:
            if catchment_slug:
                rows = conn.execute(
                    "SELECT * FROM workspace_scenarios WHERE workspace_id = ? AND catchment_slug = ? ORDER BY created_at_utc DESC LIMIT 50",
                    (ws, catchment_slug),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM workspace_scenarios WHERE workspace_id = ? ORDER BY created_at_utc DESC LIMIT 50",
                    (ws,),
                ).fetchall()
        return [
            SavedScenario(
                id=r["id"],
                workspace_id=r["workspace_id"],
                catchment_slug=r["catchment_slug"],
                name=r["name"],
                rainfall_mm_hr=float(r["rainfall_mm_hr"]),
                projection_years=int(r["projection_years"]),
                nbs_impervious_reduction_pct=float(r["nbs_impervious_reduction_pct"]),
                park_detention_enabled=bool(r["park_detention_enabled"]),
                target_zone_id=r["target_zone_id"],
                created_at_utc=r["created_at_utc"],
            )
            for r in rows
        ]

    def create_scenario(self, workspace_id: str, req: SavedScenarioCreate) -> SavedScenario:
        ws = validate_workspace_id(workspace_id)
        scen_id = f"SCN-{uuid.uuid4().hex[:8].upper()}"
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO workspace_scenarios ("
                "id, workspace_id, catchment_slug, name, rainfall_mm_hr, "
                "projection_years, nbs_impervious_reduction_pct, "
                "park_detention_enabled, target_zone_id, created_at_utc"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    scen_id,
                    ws,
                    req.catchment_slug,
                    req.name.strip(),
                    req.rainfall_mm_hr,
                    req.projection_years,
                    req.nbs_impervious_reduction_pct,
                    1 if req.park_detention_enabled else 0,
                    req.target_zone_id,
                    now_iso,
                ),
            )
        return SavedScenario(
            id=scen_id,
            workspace_id=ws,
            catchment_slug=req.catchment_slug,
            name=req.name.strip(),
            rainfall_mm_hr=req.rainfall_mm_hr,
            projection_years=req.projection_years,
            nbs_impervious_reduction_pct=req.nbs_impervious_reduction_pct,
            park_detention_enabled=req.park_detention_enabled,
            target_zone_id=req.target_zone_id,
            created_at_utc=now_iso,
        )

    def delete_scenario(self, workspace_id: str, scenario_id: str) -> bool:
        ws = validate_workspace_id(workspace_id)
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM workspace_scenarios WHERE workspace_id = ? AND id = ?",
                (ws, scenario_id),
            )
            return cur.rowcount > 0

    def list_field_incidents(self, catchment_slug: str) -> list[FieldIncidentRecord]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                "SELECT * FROM field_incident_reports WHERE catchment_slug = ? ORDER BY reported_at_utc DESC LIMIT 200",
                (catchment_slug,),
            ).fetchall()
        return [
            FieldIncidentRecord(
                id=r["id"],
                catchment_slug=r["catchment_slug"],
                location=r["location"],
                lat=float(r["lat"]),
                lng=float(r["lng"]),
                observed_depth_cm=int(r["observed_depth_cm"]),
                driver_tag=r["driver_tag"],
                reporter_note=r["reporter_note"],
                reported_at_utc=r["reported_at_utc"],
            )
            for r in rows
        ]

    def add_field_incident(self, catchment_slug: str, req: FieldIncidentCreate) -> FieldIncidentRecord:
        rep_id = f"FLD-{uuid.uuid4().hex[:6].upper()}"
        now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self._lock, self._connect() as conn:
            conn.execute(
                "INSERT INTO field_incident_reports ("
                "id, catchment_slug, location, lat, lng, observed_depth_cm, "
                "driver_tag, reporter_note, reported_at_utc"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    rep_id,
                    catchment_slug,
                    req.location.strip(),
                    req.lat,
                    req.lng,
                    req.observed_depth_cm,
                    req.driver_tag.strip(),
                    req.reporter_note.strip(),
                    now_iso,
                ),
            )
        return FieldIncidentRecord(
            id=rep_id,
            catchment_slug=catchment_slug,
            location=req.location.strip(),
            lat=req.lat,
            lng=req.lng,
            observed_depth_cm=req.observed_depth_cm,
            driver_tag=req.driver_tag.strip(),
            reporter_note=req.reporter_note.strip(),
            reported_at_utc=now_iso,
        )
