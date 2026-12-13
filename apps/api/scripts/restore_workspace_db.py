"""Restore a verified SQLite workspace backup to a new database path."""

import argparse
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path


def _integrity_check(connection: sqlite3.Connection, label: str) -> None:
    result = connection.execute("PRAGMA integrity_check").fetchall()
    if result != [("ok",)]:
        raise RuntimeError(f"SQLite {label} integrity check failed: {result}")


def restore_database(backup_path: Path, database_path: Path) -> Path:
    """Copy and verify a backup, then publish it without replacing an existing DB."""
    if not backup_path.is_file() or backup_path.is_symlink():
        raise FileNotFoundError(f"Workspace backup does not exist: {backup_path}")
    if database_path.exists() or database_path.is_symlink():
        raise FileExistsError(
            f"Restore target already exists: {database_path}. Choose a new path; "
            "the restore command never overwrites a workspace database."
        )

    database_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temp_fd, temp_name = tempfile.mkstemp(
        prefix=f".{database_path.name}.",
        suffix=".restore.tmp",
        dir=database_path.parent,
    )
    os.close(temp_fd)
    temporary_path = Path(temp_name)

    try:
        read_only_uri = f"{backup_path.resolve().as_uri()}?mode=ro"
        with (
            closing(sqlite3.connect(read_only_uri, uri=True, timeout=30)) as source,
            closing(sqlite3.connect(str(temporary_path), timeout=30)) as destination,
        ):
            _integrity_check(source, "source backup")
            source.backup(destination)
            _integrity_check(destination, "restored copy")
            destination.commit()

        os.chmod(temporary_path, 0o600)
        with temporary_path.open("rb+") as restored_file:
            os.fsync(restored_file.fileno())
        # A same-directory hard link publishes atomically and fails if another
        # process created the destination after the preflight existence check.
        os.link(temporary_path, database_path)
        temporary_path.unlink()
        directory_fd = os.open(database_path.parent, os.O_RDONLY)
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
        return database_path
    finally:
        temporary_path.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--backup", type=Path, required=True, help="Verified SQLite backup file")
    parser.add_argument(
        "--database",
        type=Path,
        required=True,
        help="New destination path; existing database files are never overwritten",
    )
    args = parser.parse_args()
    restored_path = restore_database(args.backup, args.database)
    print(f"Restored and verified workspace database: {restored_path}")


if __name__ == "__main__":
    main()
