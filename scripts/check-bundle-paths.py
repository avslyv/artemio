"""Reject local home paths before signing or submitting the macOS bundle."""

import filecmp
import mmap
import os
import sys
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile


def path_patterns(directory):
    prefix = str(directory) + "/"
    return {prefix.encode(), quote(prefix).encode(), prefix.encode("utf-16-le")}


def unchanged_dependency(file, relative, project):
    resources = Path("Contents/Resources")
    packages = Path("lib/python3.12/site-packages")
    for bundled, installed in (
        (resources / "app/node_modules", project / "node_modules"),
        (resources / "python" / packages, project / ".venv" / packages),
    ):
        if relative.is_relative_to(bundled):
            original = installed / relative.relative_to(bundled)
            return (
                original.is_file()
                and original.resolve().is_relative_to(installed.resolve())
                and filecmp.cmp(original, file, shallow=False)
            )
    return False


def check_bundle(bundle):
    home = Path.home()
    paths = path_patterns(home)
    project = Path(__file__).resolve().parents[1]
    hosted = os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted" and home.name == "runner"
    build_paths = set()
    if hosted:
        build_paths.update(path_patterns(project))
        for key in ("GITHUB_WORKSPACE", "RUNNER_TEMP"):
            if os.environ.get(key):
                build_paths.update(path_patterns(Path(os.environ[key])))

    def check(data, name, file=None):
        if any(data.find(path) >= 0 for path in build_paths):
            raise SystemExit(f"Build workspace or temporary path found in {name}")
        if not any(data.find(path) >= 0 for path in paths):
            return
        # Upstream wheels and npm binaries often embed the same hosted runner home.
        # Only accept a byte-for-byte match before signing, never links or ZIP entries.
        if hosted and file is not None and unchanged_dependency(file, name, project):
            return
        raise SystemExit(f"Build user home path found in {name}")

    for file in bundle.rglob("*"):
        relative = file.relative_to(bundle)
        if file.is_symlink():
            check(os.fsencode(os.readlink(file)), relative)
        elif file.is_file():
            # Some native libraries are hundreds of megabytes.
            if file.stat().st_size > 1024 * 1024:
                with file.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
                    check(data, relative, file)
            else:
                check(file.read_bytes(), relative, file)
            if file.suffix == ".zip":
                with ZipFile(file) as archive:
                    for entry in archive.infolist():
                        check(archive.read(entry), f"{relative}/{entry.filename}")


if __name__ == "__main__":
    check_bundle(Path(sys.argv[1]))
