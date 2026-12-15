# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Build dist/explorationmaps-<version>.zip for plugins.qgis.org.

Stdlib only. Usage:  python3 build_zip.py [--out DIR]
"""

import argparse
import configparser
import os
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
PACKAGE = "explorationmaps"
PACKAGE_DIR = os.path.join(HERE, PACKAGE)
DEFAULT_OUT = os.path.join(HERE, "dist")
MAX_SIZE = 25 * 1024 * 1024
EXCLUDED_DIRS = {"__pycache__", "tests", ".git", ".pytest_cache", ".mypy_cache"}
BINARY_EXTS = {".pyc", ".pyo", ".so", ".dll", ".dylib", ".exe", ".pyd", ".o", ".a", ".bin"}


def read_version():
    parser = configparser.ConfigParser(interpolation=None)
    parser.read(os.path.join(PACKAGE_DIR, "metadata.txt"), encoding="utf-8")
    return parser.get("general", "version").strip()


def collect_files():
    """Relative paths (posix) of files to ship."""
    out = []
    for root, dirs, files in os.walk(PACKAGE_DIR):
        dirs[:] = sorted(d for d in dirs if d not in EXCLUDED_DIRS and not d.startswith("."))
        for name in sorted(files):
            if name.startswith(".") or os.path.splitext(name)[1] in {".pyc", ".pyo"}:
                continue
            full = os.path.join(root, name)
            out.append(os.path.relpath(full, PACKAGE_DIR).replace(os.sep, "/"))
    return out


def build(out_dir=DEFAULT_OUT):
    version = read_version()
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, "%s-%s.zip" % (PACKAGE, version))
    if os.path.exists(path):
        os.remove(path)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        for rel in collect_files():
            info = zipfile.ZipInfo("%s/%s" % (PACKAGE, rel), date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            with open(os.path.join(PACKAGE_DIR, rel), "rb") as fh:
                zf.writestr(info, fh.read())
    return path


def verify(path):
    """Return a list of problems (empty list = OK)."""
    problems = []
    if not os.path.isfile(path):
        return ["zip not found: %s" % path]
    size = os.path.getsize(path)
    if size >= MAX_SIZE:
        problems.append("zip too large: %d bytes" % size)
    with zipfile.ZipFile(path) as zf:
        bad = zf.testzip()
        if bad:
            problems.append("corrupt member: %s" % bad)
        names = [n for n in zf.namelist() if not n.endswith("/")]
        tops = {n.split("/", 1)[0] for n in zf.namelist()}
        if len(tops) != 1:
            problems.append("expected a single top-level folder, found: %s" % sorted(tops))
        top = next(iter(tops)) if tops else ""
        if top != top.lower() or not top.isascii():
            problems.append("top-level folder must be lowercase ASCII: %r" % top)
        for required in ("metadata.txt", "LICENSE", "__init__.py"):
            if "%s/%s" % (top, required) not in names:
                problems.append("missing %s" % required)
        for n in names:
            base = os.path.basename(n)
            ext = os.path.splitext(base)[1].lower()
            if "__pycache__" in n.split("/"):
                problems.append("cache dir in zip: %s" % n)
            if base.startswith("."):
                problems.append("hidden file in zip: %s" % n)
            if ext in BINARY_EXTS:
                problems.append("binary/compiled file in zip: %s" % n)
            if base.startswith("ui_") and ext == ".py":
                problems.append("generated ui file in zip: %s" % n)
            if base == "resources_rc.py":
                problems.append("resources_rc.py in zip")
            if n.split("/")[1:2] == ["tests"]:
                problems.append("tests in zip: %s" % n)
    return problems


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=DEFAULT_OUT, help="output directory (default: dist/)")
    args = ap.parse_args(argv)
    path = build(args.out)
    problems = verify(path)
    if problems:
        print("FAILED verification:")
        for p in problems:
            print("  - %s" % p)
        return 1
    print("OK %s (%d bytes)" % (path, os.path.getsize(path)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
