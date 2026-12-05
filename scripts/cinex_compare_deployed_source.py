"""Compare runtime source bytes only. Unknown/missing/extra files never match."""
from pathlib import Path
import sys

def files(root: Path, *, local: bool):
    if not root.is_dir() or root.is_symlink():
        return None
    result = {}
    for p in root.rglob("*"):
        if p.is_symlink():
            return None
        if p.is_file():
            if local and p.name.endswith(".test.ts"):
                continue
            result[p.relative_to(root).as_posix()] = p.read_bytes()
    return result if result and "index.ts" in result else None

def matches(local: Path, remote: Path) -> bool:
    a, b = files(local, local=True), files(remote, local=False)
    return a is not None and b is not None and a == b

if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(2)
    try:
        sys.exit(0 if matches(Path(sys.argv[1]), Path(sys.argv[2])) else 1)
    except OSError:
        sys.exit(2)
