"""Restore reviewed remote-only migration history into an ephemeral CI checkout.

Never overwrite a tracked migration, publish recovered SQL, or edit DB history.
Unknown remote-only versions fail closed and require review.
"""
from pathlib import Path
import re
import shutil
import sys

REVIEWED = frozenset("""
20261117144928 20261117152421 20261117175539 20261117180834
20261117232410 20261117233029 20261118000339 20261118044253
20261118051140 20261118184410 20261122205108 20261122205157
20261122205527 20261122220924 20261122223209 20261125012102
20261130175952
""".split())


def indexed(directory):
    files = {}
    for file in sorted(directory.glob("*.sql")):
        match = re.fullmatch(r"(\d{14})_[A-Za-z0-9_-]+\.sql", file.name)
        if not match or file.is_symlink() or not file.is_file():
            raise ValueError("Unexpected migration filename or file type")
        version = match.group(1)
        if version in files:
            raise ValueError("Duplicate migration version: " + version)
        files[version] = file
    return files


def reconcile(local, remote):
    own, applied = indexed(local), indexed(remote)
    if not own or not applied:
        raise ValueError("Migration history unavailable")
    missing = set(applied) - set(own)
    unknown = missing - REVIEWED
    if unknown:
        raise ValueError("Unreviewed remote versions: " + ", ".join(sorted(unknown)))
    # Do not permit an approved version to vanish from both sides.
    if REVIEWED - (set(own) | set(applied)):
        raise ValueError("Reviewed migration version missing from history")
    # No hidden out-of-order local changes may be applied automatically.
    older = [v for v in set(own) - set(applied) if v < max(applied)]
    if older:
        raise ValueError("Out-of-order local migrations require review: " + ", ".join(sorted(older)))
    for version in sorted(missing):
        src = applied[version]
        if not src.stat().st_size:
            raise ValueError("Missing historical SQL: " + version)
    for version in sorted(missing):
        src = applied[version]
        dst = local / src.name
        if dst.exists():
            raise ValueError("Refusing to overwrite a migration")
        shutil.copyfile(src, dst)
        dst.chmod(0o600)
    return len(missing)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: reconcile_supabase_migrations.py LOCAL REMOTE")
    try:
        count = reconcile(Path(sys.argv[1]), Path(sys.argv[2]))
    except (OSError, ValueError) as exc:
        # No SQL contents or credentials in output.
        raise SystemExit("Migration reconciliation refused: " + type(exc).__name__ + (": " + str(exc) if isinstance(exc, ValueError) else ""))
    print(f"Restored {count} reviewed migration history files in CI only.")
