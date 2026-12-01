"""Generate the account protocol integrity manifest from the pinned source.

The upstream archive that originally shipped protocol-integrity.json is no
longer available, so the pinned vendored source is hashed locally. Run this
after any change to the vendored account package; the build scripts do it
automatically.
"""
import argparse
import hashlib
import json
from pathlib import Path

MANIFEST = "protocol-integrity.json"
EXCLUDED = {MANIFEST}


def entries(root: Path):
    files = []
    for path in root.rglob("*"):
        if not path.is_file() or "__pycache__" in path.parts:
            continue
        relative = path.relative_to(root).as_posix()
        if relative in EXCLUDED:
            continue
        if relative.endswith(".py") or relative == "medusa_wire_tables.json":
            files.append(relative)
    return sorted(files)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(root: Path) -> dict:
    return {name: digest(root / name) for name in entries(root)}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("root", nargs="?", type=Path,
                        default=Path(__file__).resolve().parent / "vendor" / "phone_account")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()
    if not root.is_dir():
        raise SystemExit(f"missing account package: {root}")
    manifest = build(root)
    path = root / MANIFEST
    if args.check:
        try:
            current = json.loads(path.read_text(encoding="utf8"))
        except (OSError, ValueError):
            current = None
        if current != manifest:
            print(f"{MANIFEST} is stale; regenerate it", flush=True)
            return 1
        print(f"{MANIFEST}: {len(manifest)} entries verified", flush=True)
        return 0
    path.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf8")
    print(f"{path}: {len(manifest)} entries", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
