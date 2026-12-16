"""Pack a relocatable CPython and only the distributions declared in requirements.lock."""

import csv
import ctypes
import os
import shutil
import subprocess
import sys
import sysconfig
from importlib import import_module
from importlib.metadata import distribution
from pathlib import Path

root = Path(__file__).resolve().parents[1]
destination = Path(sys.argv[1]).resolve()
clonefile = ctypes.CDLL(None).clonefile


def copy(source, target):
    # APFS clones are independent of their sources and avoid duplicating model libraries.
    if clonefile(os.fsencode(source), os.fsencode(target), 0):
        shutil.copy2(source, target)


def relocate_sysconfig(library):
    # uv records its absolute install prefix, sometimes several times in one variable.
    # Resolve it when the packaged interpreter starts, after the .app has moved.
    config = import_module(sysconfig._get_sysconfigdata_name())
    values = config.build_time_vars
    prefix = values["prefix"]
    target = library / Path(config.__file__).name
    with target.open("w", encoding="utf-8") as output:
        output.write("import sys\n\nbuild_time_vars = {\n")
        for key, value in values.items():
            expression = repr(value)
            if isinstance(value, str) and prefix in value:
                expression = f"sys.base_prefix.join({value.split(prefix)!r})"
            output.write(f"    {key!r}: {expression},\n")
        output.write("}\n")


def remove_install_origins(packages):
    # A wheel installed from a local file can expose the builder's download path.
    for origin in packages.glob("*.dist-info/direct_url.json"):
        record = origin.with_name("RECORD")
        relative = origin.relative_to(packages).as_posix()
        with record.open(encoding="utf-8", newline="") as source:
            rows = [row for row in csv.reader(source) if row[0] != relative]
        with record.open("w", encoding="utf-8", newline="") as target:
            csv.writer(target).writerows(rows)
        origin.unlink()


def bundle():
    if sys.version_info[:2] != (3, 12):
        raise SystemExit("Build the virtual environment with Python 3.12.")
    executable = Path(sys._base_executable).resolve()
    libraries = subprocess.check_output(["/usr/bin/otool", "-L", executable], text=True)
    for line in libraries.splitlines()[1:]:
        if not line.strip().startswith(("/System/", "/usr/lib/")):
            raise SystemExit("Use a standalone CPython 3.12 build (for example, uv python install 3.12).")

    (destination / "bin").mkdir(parents=True)
    copy(executable, destination / "bin/python3.12")
    library = destination / "lib/python3.12"
    shutil.copytree(
        sysconfig.get_path("stdlib"), library, copy_function=copy,
        ignore=shutil.ignore_patterns("site-packages", "__pycache__", "*.pyc", ".DS_Store"),
    )
    relocate_sysconfig(library)

    packages = Path(sysconfig.get_path("purelib")).resolve()
    for spec in (root / "requirements.lock").read_text().splitlines():
        if not spec.strip() or spec.startswith("#"):
            continue
        name, version = spec.strip().split("==")
        package = distribution(name)
        if package.version != version or not package.files:
            raise SystemExit(f"Install the locked dependency {spec} before packaging.")
        for item in package.files:
            if ".." in item.parts or "__pycache__" in item.parts or item.suffix == ".pyc":
                continue
            relative = Path(item.locate()).relative_to(packages)
            source = (packages / relative).resolve(strict=True)
            if not source.is_relative_to(packages):
                raise SystemExit(f"External package file: {item}")
            target = library / "site-packages" / relative
            target.parent.mkdir(exist_ok=True, parents=True)
            copy(source, target)
    remove_install_origins(library / "site-packages")


if __name__ == "__main__":
    bundle()
