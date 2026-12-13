"""Copy the SQLite workspace store to an empty PostgreSQL database atomically."""

import argparse
import os
import sqlite3
from contextlib import closing
from pathlib import Path

from app.services.scenario_store import ScenarioStore

_SCENARIO_COLUMNS = (
    "id",
    "workspace_id",
    "catchment_slug",
    "name",
    "rainfall_mm_hr",
    "projection_years",
    "nbs_impervious_reduction_pct",
    "park_detention_enabled",
    "target_zone_id",
    "created_at_utc",
)
_INCIDENT_COLUMNS = (
    "id",
    "catchment_slug",
    "location",
    "lat",
    "lng",
    "observed_depth_cm",
    "driver_tag",
    "reporter_note",
    "reported_at_utc",
    "workspace_id",
    "review_status",
    "reviewed_at_utc",
    "reviewed_by",
    "source_type",
    "source_reference",
    "consent_to_calibration",
    "observed_at_utc",
)


def migrate_workspace_data(
    source_path: Path | None, target_url: str
) -> tuple[int, int]:
    if source_path is None:
        raise ValueError("Set DRAINSCOPE_WORKSPACES_DB or pass --source-sqlite.")
    if not source_path.is_file():
        raise FileNotFoundError(f"SQLite workspace database does not exist: {source_path}")
    if not target_url:
        raise ValueError("Set DRAINSCOPE_WORKSPACES_DATABASE_URL for the target database.")

    # Apply SQLite migrations so legacy reports have the current review columns.
    ScenarioStore(db_path=source_path)
    target_store = ScenarioStore(database_url=target_url)
    source_uri = f"{source_path.resolve().as_uri()}?mode=ro"
    with closing(sqlite3.connect(source_uri, uri=True)) as source:
        source.row_factory = sqlite3.Row
        source.execute("BEGIN")
        scenarios = source.execute(
            f"SELECT {', '.join(_SCENARIO_COLUMNS)} FROM workspace_scenarios"
        ).fetchall()
        incidents = source.execute(
            f"SELECT {', '.join(_INCIDENT_COLUMNS)} FROM field_incident_reports"
        ).fetchall()

    with target_store._lock, target_store._connect() as target:
        scenario_count = target.execute(
            "SELECT COUNT(*) AS count FROM workspace_scenarios"
        ).fetchone()["count"]
        incident_count = target.execute(
            "SELECT COUNT(*) AS count FROM field_incident_reports"
        ).fetchone()["count"]
        if scenario_count or incident_count:
            raise RuntimeError(
                "PostgreSQL target must have no workspace scenarios or field reports."
            )

        scenario_placeholders = ", ".join("?" for _ in _SCENARIO_COLUMNS)
        incident_placeholders = ", ".join("?" for _ in _INCIDENT_COLUMNS)
        for row in scenarios:
            target.execute(
                f"INSERT INTO workspace_scenarios ({', '.join(_SCENARIO_COLUMNS)}) "
                f"VALUES ({scenario_placeholders})",
                tuple(row[column] for column in _SCENARIO_COLUMNS),
            )
        for row in incidents:
            target.execute(
                f"INSERT INTO field_incident_reports ({', '.join(_INCIDENT_COLUMNS)}) "
                f"VALUES ({incident_placeholders})",
                tuple(row[column] for column in _INCIDENT_COLUMNS),
            )

        migrated_scenarios = target.execute(
            "SELECT COUNT(*) AS count FROM workspace_scenarios"
        ).fetchone()["count"]
        migrated_incidents = target.execute(
            "SELECT COUNT(*) AS count FROM field_incident_reports"
        ).fetchone()["count"]
        if migrated_scenarios != len(scenarios) or migrated_incidents != len(incidents):
            raise RuntimeError("PostgreSQL row counts do not match the SQLite source.")

    return len(scenarios), len(incidents)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source-sqlite",
        type=Path,
        default=(
            Path(os.environ["DRAINSCOPE_WORKSPACES_DB"])
            if os.getenv("DRAINSCOPE_WORKSPACES_DB", "").strip()
            else None
        ),
    )
    parser.add_argument(
        "--target-url",
        default=os.getenv("DRAINSCOPE_WORKSPACES_DATABASE_URL", ""),
    )
    args = parser.parse_args()
    scenarios, incidents = migrate_workspace_data(args.source_sqlite, args.target_url)
    print(
        "Migrated workspace data to PostgreSQL: "
        f"{scenarios} scenario(s), {incidents} field report(s)."
    )


if __name__ == "__main__":
    main()
