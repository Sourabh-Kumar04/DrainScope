# Multi-tenant workspace scenario persistence (SQLite or PostgreSQL).

import datetime
import json
import os
import re
import sqlite3
import tempfile
import threading
import uuid
from contextlib import nullcontext
from pathlib import Path

import psycopg
from psycopg.rows import dict_row

from app.config import get_settings
from app.schemas import (
    FieldIncidentCreate,
    FieldIncidentRecord,
    SavedScenario,
    SavedScenarioCreate,
)

_WS_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
_SCHEMA_VERSION = 7


class _DatabaseConnection:
    """Keep the store's parameterized SQL compatible with SQLite and PostgreSQL."""

    def __init__(self, connection, *, postgres: bool):
        self._connection = connection
        self._postgres = postgres

    def __enter__(self):
        self._connection.__enter__()
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        try:
            return self._connection.__exit__(exc_type, exc_value, traceback)
        finally:
            # sqlite3's context manager commits/rolls back but leaves the
            # connection open; this store creates one connection per operation.
            if not self._postgres:
                self._connection.close()

    def execute(self, query: str, parameters=()):
        if self._postgres:
            query = re.sub(r"\?", "%s", query)
        return self._connection.execute(query, parameters)


def validate_workspace_id(workspace_id: str) -> str:
    cleaned = (workspace_id or "default").strip()
    if not _WS_RE.match(cleaned):
        raise ValueError(
            "Invalid workspace_id (expected 1-64 alphanumeric, '-' or '_' characters)."
        )
    return cleaned


class ScenarioStore:
    def __init__(
        self,
        db_path: Path | None = None,
        *,
        database_url: str | None = None,
    ):
        if db_path is not None and database_url is not None:
            raise ValueError("Set either db_path or database_url, not both.")
        configured_url = database_url or (
            os.getenv("DRAINSCOPE_WORKSPACES_DATABASE_URL", "").strip()
            if db_path is None
            else ""
        )
        self.database_url = (
            "postgresql://" + configured_url.removeprefix("postgres://")
            if configured_url.startswith("postgres://")
            else configured_url
        )
        if self.database_url:
            self.db_path = None
        else:
            self._init_sqlite_path(db_path)
        self._lock = threading.Lock()
        self._init_db()

    def _init_sqlite_path(self, db_path: Path | None) -> None:
        if db_path is None:
            env_path = os.getenv("DRAINSCOPE_WORKSPACES_DB", "").strip()
            if not env_path and get_settings().app_env.lower() not in {
                "development",
                "dev",
                "test",
            }:
                raise RuntimeError(
                    "Set DRAINSCOPE_WORKSPACES_DATABASE_URL to a managed PostgreSQL "
                    "database or DRAINSCOPE_WORKSPACES_DB to an explicitly persistent "
                    "path before enabling workspace storage outside development."
                )
            db_path = (
                Path(env_path)
                if env_path
                else Path(tempfile.gettempdir()) / "drainscope_workspaces.db"
            )
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)

    def _connect(self) -> _DatabaseConnection:
        if self.database_url:
            conn = psycopg.connect(self.database_url, row_factory=dict_row)
            return _DatabaseConnection(conn, postgres=True)
        conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return _DatabaseConnection(conn, postgres=False)

    def check_connection(self) -> None:
        """Raise the underlying database error if the configured store is unavailable."""
        with self._operation_lock(), self._connect() as conn:
            row = conn.execute("SELECT 1 AS ready").fetchone()
            if row["ready"] != 1:
                raise RuntimeError("Workspace database readiness query returned an invalid result.")

    def _operation_lock(self):
        """Serialize SQLite operations while allowing independent PostgreSQL transactions."""
        return nullcontext() if self.database_url else self._lock

    def _table_columns(self, conn: _DatabaseConnection, table_name: str) -> set[str]:
        if self.database_url:
            rows = conn.execute(
                "SELECT column_name AS name FROM information_schema.columns "
                "WHERE table_schema = current_schema() AND table_name = ?",
                (table_name,),
            )
        else:
            rows = conn.execute(f"PRAGMA table_info({table_name})")
        return {row["name"] for row in rows}

    def _init_db(self) -> None:
        with self._operation_lock(), self._connect() as conn:
            if self.database_url:
                # Serialize first-time migrations across replicas/processes.
                conn.execute("SELECT pg_advisory_xact_lock(724114032915)")
            else:
                conn.execute("PRAGMA journal_mode=WAL;")
                conn.execute("BEGIN IMMEDIATE;")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations ("
                "version INTEGER PRIMARY KEY, applied_at_utc TEXT NOT NULL);"
            )
            row = conn.execute(
                "SELECT MAX(version) AS version FROM schema_migrations"
            ).fetchone()
            current_version = int(row["version"] or 0)
            if current_version < 1:
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS workspace_scenarios ("
                    "id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, catchment_slug TEXT NOT NULL, "
                    "name TEXT NOT NULL, rainfall_mm_hr REAL NOT NULL, projection_years INTEGER NOT NULL, "
                    "nbs_impervious_reduction_pct REAL NOT NULL, park_detention_enabled INTEGER NOT NULL, "
                    "target_zone_id TEXT, created_at_utc TEXT NOT NULL);"
                )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_ws_scenarios_ws "
                    "ON workspace_scenarios(workspace_id, created_at_utc DESC);"
                )
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS field_incident_reports ("
                    "id TEXT PRIMARY KEY, catchment_slug TEXT NOT NULL, location TEXT NOT NULL, "
                    "lat REAL NOT NULL, lng REAL NOT NULL, observed_depth_cm INTEGER NOT NULL, "
                    "driver_tag TEXT NOT NULL, reporter_note TEXT NOT NULL, reported_at_utc TEXT NOT NULL);"
                )
                conn.execute(
                    "INSERT INTO schema_migrations(version, applied_at_utc) VALUES (?, ?)",
                    (1, datetime.datetime.now(datetime.UTC).isoformat()),
                )
                current_version = 1
            if current_version < 2:
                columns = self._table_columns(conn, "field_incident_reports")
                if "workspace_id" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN "
                        "workspace_id TEXT NOT NULL DEFAULT 'default'"
                    )
                conn.execute(
                    "INSERT INTO schema_migrations(version, applied_at_utc) VALUES (?, ?)",
                    (2, datetime.datetime.now(datetime.UTC).isoformat()),
                )
            if current_version < 3:
                columns = self._table_columns(conn, "field_incident_reports")
                if "review_status" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN "
                        "review_status TEXT NOT NULL DEFAULT 'pending'"
                    )
                if "reviewed_at_utc" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN reviewed_at_utc TEXT"
                    )
                if "reviewed_by" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN reviewed_by TEXT"
                    )
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_field_incidents_review "
                    "ON field_incident_reports(workspace_id, catchment_slug, review_status, reported_at_utc DESC)"
                )
                conn.execute(
                    "INSERT INTO schema_migrations(version, applied_at_utc) VALUES (?, ?)",
                    (3, datetime.datetime.now(datetime.UTC).isoformat()),
                )
            if current_version < 4:
                columns = self._table_columns(conn, "field_incident_reports")
                if "source_type" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN "
                        "source_type TEXT NOT NULL DEFAULT 'field_observation'"
                    )
                if "source_reference" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN "
                        "source_reference TEXT NOT NULL DEFAULT ''"
                    )
                if "consent_to_calibration" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN "
                        "consent_to_calibration INTEGER NOT NULL DEFAULT 0"
                    )
                conn.execute(
                    "INSERT INTO schema_migrations(version, applied_at_utc) VALUES (?, ?)",
                    (4, datetime.datetime.now(datetime.UTC).isoformat()),
                )
            if current_version < 5:
                columns = self._table_columns(conn, "field_incident_reports")
                if "observed_at_utc" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN observed_at_utc TEXT"
                    )
                conn.execute(
                    "INSERT INTO schema_migrations(version, applied_at_utc) VALUES (?, ?)",
                    (5, datetime.datetime.now(datetime.UTC).isoformat()),
                )
            if current_version < 6:
                columns = self._table_columns(conn, "field_incident_reports")
                if "image_url" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN "
                        "image_url TEXT NOT NULL DEFAULT ''"
                    )
                if "image_credit" not in columns:
                    conn.execute(
                        "ALTER TABLE field_incident_reports ADD COLUMN "
                        "image_credit TEXT NOT NULL DEFAULT ''"
                    )
                conn.execute(
                    "INSERT INTO schema_migrations(version, applied_at_utc) VALUES (?, ?)",
                    (6, datetime.datetime.now(datetime.UTC).isoformat()),
                )
            if current_version < 7:
                conn.execute(
                    "CREATE TABLE IF NOT EXISTS web_research_cache ("
                    "catchment_slug TEXT NOT NULL, hotspot_id TEXT NOT NULL, query_hash TEXT NOT NULL, "
                    "provider TEXT NOT NULL, payload TEXT NOT NULL, created_at_utc TEXT NOT NULL, "
                    "expires_at_utc TEXT NOT NULL, PRIMARY KEY (catchment_slug, hotspot_id, query_hash));"
                )
                conn.execute(
                    "INSERT INTO schema_migrations(version, applied_at_utc) VALUES (?, ?)",
                    (7, datetime.datetime.now(datetime.UTC).isoformat()),
                )
            if current_version > _SCHEMA_VERSION:
                raise RuntimeError(
                    f"Workspace database schema version {current_version} is newer than supported "
                    f"version {_SCHEMA_VERSION}."
                )

    def get_web_research(
        self, catchment_slug: str, hotspot_id: str, query_hash: str
    ) -> dict | None:
        """Return a cached grounded research payload for a hotspot, if still fresh."""
        now = datetime.datetime.now(datetime.UTC).isoformat()
        with self._operation_lock(), self._connect() as conn:
            row = conn.execute(
                "SELECT provider, payload FROM web_research_cache "
                "WHERE catchment_slug = ? AND hotspot_id = ? AND query_hash = ? "
                "AND expires_at_utc > ?",
                (catchment_slug, hotspot_id, query_hash, now),
            ).fetchone()
        if row is None:
            return None
        try:
            payload = json.loads(row["payload"])
        except json.JSONDecodeError:
            return None
        payload["provider"] = str(row["provider"] or payload.get("provider") or "cached")
        payload["cached"] = True
        return payload

    def put_web_research(
        self,
        catchment_slug: str,
        hotspot_id: str,
        query_hash: str,
        provider: str,
        payload: dict,
        ttl_hours: int | None = None,
    ) -> None:
        ttl = int(
            ttl_hours
            if ttl_hours is not None
            else get_settings().web_research_cache_ttl_hours
        )
        now = datetime.datetime.now(datetime.UTC)
        expires = now + datetime.timedelta(hours=max(0, ttl))
        with self._operation_lock(), self._connect() as conn:
            conn.execute(
                "INSERT INTO web_research_cache "
                "(catchment_slug, hotspot_id, query_hash, provider, payload, created_at_utc, expires_at_utc) "
                "VALUES (?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(catchment_slug, hotspot_id, query_hash) DO UPDATE SET "
                "provider = excluded.provider, payload = excluded.payload, "
                "created_at_utc = excluded.created_at_utc, expires_at_utc = excluded.expires_at_utc",
                (
                    catchment_slug,
                    hotspot_id,
                    query_hash,
                    provider,
                    json.dumps(payload),
                    now.isoformat(),
                    expires.isoformat(),
                ),
            )

    def list_scenarios(
        self, workspace_id: str, catchment_slug: str | None = None
    ) -> list[SavedScenario]:
        ws = validate_workspace_id(workspace_id)
        with self._operation_lock(), self._connect() as conn:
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

    def create_scenario(
        self, workspace_id: str, req: SavedScenarioCreate
    ) -> SavedScenario:
        ws = validate_workspace_id(workspace_id)
        # Keep 64 random bits after the readable prefix to make collisions
        # negligible as multiple workspaces accumulate saved scenarios.
        scen_id = f"SCN-{uuid.uuid4().hex[:16].upper()}"
        now_iso = datetime.datetime.now(datetime.UTC).isoformat()
        with self._operation_lock(), self._connect() as conn:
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
        with self._operation_lock(), self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM workspace_scenarios WHERE workspace_id = ? AND id = ?",
                (ws, scenario_id),
            )
            return cur.rowcount > 0

    def list_field_incidents(
        self,
        catchment_slug: str,
        workspace_id: str = "default",
        review_status: str = "all",
    ) -> list[FieldIncidentRecord]:
        ws = validate_workspace_id(workspace_id)
        if review_status not in {"pending", "approved", "rejected", "all"}:
            raise ValueError("Invalid incident review status filter.")
        with self._operation_lock(), self._connect() as conn:
            if review_status == "all":
                rows = conn.execute(
                    "SELECT * FROM field_incident_reports WHERE catchment_slug = ? "
                    "AND workspace_id = ? ORDER BY reported_at_utc DESC LIMIT 200",
                    (catchment_slug, ws),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM field_incident_reports WHERE catchment_slug = ? "
                    "AND workspace_id = ? AND review_status = ? "
                    "ORDER BY reported_at_utc DESC LIMIT 200",
                    (catchment_slug, ws, review_status),
                ).fetchall()
        return [
            FieldIncidentRecord(
                id=r["id"],
                catchment_slug=r["catchment_slug"],
                workspace_id=r["workspace_id"],
                location=r["location"],
                lat=float(r["lat"]),
                lng=float(r["lng"]),
                observed_depth_cm=int(r["observed_depth_cm"]),
                driver_tag=r["driver_tag"],
                reporter_note=r["reporter_note"],
                reported_at_utc=r["reported_at_utc"],
                review_status=r["review_status"],
                reviewed_at_utc=r["reviewed_at_utc"],
                reviewed_by=r["reviewed_by"],
                source_type=r["source_type"],
                source_reference=r["source_reference"],
                image_url=r["image_url"],
                image_credit=r["image_credit"],
                consent_to_calibration=bool(r["consent_to_calibration"]),
                observed_at_utc=r["observed_at_utc"],
            )
            for r in rows
        ]

    def review_field_incident(
        self,
        catchment_slug: str,
        workspace_id: str,
        report_id: str,
        review_status: str,
        reviewer_subject: str,
    ) -> FieldIncidentRecord | None:
        ws = validate_workspace_id(workspace_id)
        if review_status not in {"approved", "rejected"}:
            raise ValueError("Review status must be approved or rejected.")
        now_iso = datetime.datetime.now(datetime.UTC).isoformat()
        with self._operation_lock(), self._connect() as conn:
            cur = conn.execute(
                "UPDATE field_incident_reports SET review_status = ?, reviewed_at_utc = ?, "
                "reviewed_by = ? WHERE id = ? AND catchment_slug = ? AND workspace_id = ?",
                (review_status, now_iso, reviewer_subject, report_id, catchment_slug, ws),
            )
            if cur.rowcount == 0:
                return None
            row = conn.execute(
                "SELECT * FROM field_incident_reports WHERE id = ? AND catchment_slug = ? "
                "AND workspace_id = ?",
                (report_id, catchment_slug, ws),
            ).fetchone()
        return FieldIncidentRecord(
            id=row["id"],
            catchment_slug=row["catchment_slug"],
            workspace_id=row["workspace_id"],
            location=row["location"],
            lat=float(row["lat"]),
            lng=float(row["lng"]),
            observed_depth_cm=int(row["observed_depth_cm"]),
            driver_tag=row["driver_tag"],
            reporter_note=row["reporter_note"],
            reported_at_utc=row["reported_at_utc"],
            review_status=row["review_status"],
            reviewed_at_utc=row["reviewed_at_utc"],
            reviewed_by=row["reviewed_by"],
            source_type=row["source_type"],
            source_reference=row["source_reference"],
            image_url=row["image_url"],
            image_credit=row["image_credit"],
            consent_to_calibration=bool(row["consent_to_calibration"]),
            observed_at_utc=row["observed_at_utc"],
        )

    def add_field_incident(
        self,
        catchment_slug: str,
        req: FieldIncidentCreate,
        workspace_id: str = "default",
    ) -> FieldIncidentRecord:
        ws = validate_workspace_id(workspace_id)
        # Field reports are persisted for longer than local sessions; use the
        # same 64-bit random suffix as scenarios to avoid short-ID collisions.
        rep_id = f"FLD-{uuid.uuid4().hex[:16].upper()}"
        now_iso = datetime.datetime.now(datetime.UTC).isoformat()
        with self._operation_lock(), self._connect() as conn:
            conn.execute(
                "INSERT INTO field_incident_reports ("
                "id, catchment_slug, location, lat, lng, observed_depth_cm, "
                "driver_tag, reporter_note, reported_at_utc, workspace_id, review_status, "
                "source_type, source_reference, consent_to_calibration, observed_at_utc"
                ", image_url, image_credit"
                ") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)",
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
                    ws,
                    req.source_type,
                    req.source_reference.strip(),
                    1 if req.consent_to_calibration else 0,
                    req.observed_at_utc.isoformat() if req.observed_at_utc else None,
                    req.image_url.strip(),
                    req.image_credit.strip(),
                ),
            )
        return FieldIncidentRecord(
            id=rep_id,
            catchment_slug=catchment_slug,
            workspace_id=ws,
            location=req.location.strip(),
            lat=req.lat,
            lng=req.lng,
            observed_depth_cm=req.observed_depth_cm,
            driver_tag=req.driver_tag.strip(),
            reporter_note=req.reporter_note.strip(),
            reported_at_utc=now_iso,
            source_type=req.source_type,
            source_reference=req.source_reference.strip(),
            image_url=req.image_url.strip(),
            image_credit=req.image_credit.strip(),
            consent_to_calibration=req.consent_to_calibration,
            observed_at_utc=req.observed_at_utc,
        )
