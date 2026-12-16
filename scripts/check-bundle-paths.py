"""Reject local home paths before signing or submitting the macOS bundle."""

import mmap
import os
import sys
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile


def check_bundle(bundle):
    home = str(Path.home()) + "/"
    paths = {home.encode(), quote(home).encode(), home.encode("utf-16-le")}

    def check(data, name):
        if any(data.find(path) >= 0 for path in paths):
            raise SystemExit(f"Build user home path found in {name}")

    for file in bundle.rglob("*"):
        relative = file.relative_to(bundle)
        if file.is_symlink():
            check(os.fsencode(os.readlink(file)), relative)
        elif file.is_file():
            # Some native libraries are hundreds of megabytes.
            if file.stat().st_size > 1024 * 1024:
                with file.open("rb") as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as data:
                    check(data, relative)
            else:
                check(file.read_bytes(), relative)
            if file.suffix == ".zip":
                with ZipFile(file) as archive:
                    for entry in archive.infolist():
                        check(archive.read(entry), f"{relative}/{entry.filename}")


if __name__ == "__main__":
    check_bundle(Path(sys.argv[1]))
