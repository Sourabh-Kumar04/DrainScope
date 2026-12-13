"""Create and prune verified backups of the SQLite workspace database."""

import argparse
import datetime
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path


def default_database_path() -> Path:
    configured = os.getenv("DRAINSCOPE_WORKSPACES_DB", "").strip()
    return Path(configured) if configured else Path(tempfile.gettempdir()) / "drainscope_workspaces.db"


def backup_database(
    database_path: Path,
    backup_dir: Path,
    keep_days: int = 30,
    now: datetime.datetime | None = None,
) -> tuple[Path, int]:
    if keep_days < 1:
        raise ValueError("keep_days must be at least 1")
    if not database_path.is_file():
        raise FileNotFoundError(f"Workspace database does not exist: {database_path}")

    current_time = now or datetime.datetime.now(datetime.UTC)
    stamp = current_time.astimezone(datetime.UTC).strftime("%Y%m%dT%H%M%SZ")
    backup_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    backup_path = backup_dir / f"drainscope-workspaces-{stamp}.sqlite3"
    temporary_fd, temporary_name = tempfile.mkstemp(
        prefix=f".{backup_path.name}.", suffix=".tmp", dir=backup_dir
    )
    os.close(temporary_fd)
    temporary_path = Path(temporary_name)

    try:
        with (
            closing(sqlite3.connect(str(database_path), timeout=30)) as source,
            closing(sqlite3.connect(str(temporary_path), timeout=30)) as destination,
        ):
            source.backup(destination)
            result = destination.execute("PRAGMA integrity_check").fetchone()
            if not result or result[0] != "ok":
                raise RuntimeError(f"SQLite backup integrity check failed: {result}")
            destination.commit()
        os.chmod(temporary_path, 0o600)
        with temporary_path.open("rb+") as backup_file:
            os.fsync(backup_file.fileno())
        # A same-directory hard link publishes atomically without replacing a
        # snapshot written by a concurrent run with the same timestamp.
        os.link(temporary_path, backup_path)
        temporary_path.unlink()
        directory_fd = os.open(backup_dir, os.O_RDONLY)
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        temporary_path.unlink(missing_ok=True)

    cutoff = current_time.timestamp() - keep_days * 24 * 60 * 60
    removed = 0
    for candidate in backup_dir.glob("drainscope-workspaces-*.sqlite3"):
        if candidate == backup_path or not candidate.is_file() or candidate.is_symlink():
            continue
        if candidate.stat().st_mtime < cutoff:
            candidate.unlink()
            removed += 1
    return backup_path, removed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=default_database_path())
    parser.add_argument(
        "--backup-dir",
        type=Path,
        default=Path(os.getenv("DRAINSCOPE_BACKUP_DIR", "")).expanduser()
        if os.getenv("DRAINSCOPE_BACKUP_DIR", "").strip()
        else None,
    )
    parser.add_argument("--keep-days", type=int, default=int(os.getenv("DRAINSCOPE_BACKUP_KEEP_DAYS", "30")))
    args = parser.parse_args()
    backup_dir = args.backup_dir or args.database.parent / "backups"
    backup_path, removed = backup_database(args.database, backup_dir, keep_days=args.keep_days)
    print(f"Verified workspace database backup: {backup_path}; pruned {removed} expired backup(s).")


if __name__ == "__main__":
    main()
