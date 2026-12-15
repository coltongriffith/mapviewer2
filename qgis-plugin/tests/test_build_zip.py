# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

import os
import tempfile
import unittest
import zipfile

import helpers  # noqa: F401
from helpers import PLUGIN_ROOT

import sys

if PLUGIN_ROOT not in sys.path:
    sys.path.insert(0, PLUGIN_ROOT)
import build_zip


class BuildZipTests(unittest.TestCase):
    def test_build_and_verify(self):
        out = tempfile.mkdtemp()
        self.assertEqual(build_zip.main(["--out", out]), 0)
        path = os.path.join(out, "explorationmaps-%s.zip" % build_zip.read_version())
        self.assertEqual(build_zip.read_version(), "0.1.0")
        self.assertEqual(build_zip.verify(path), [])
        with zipfile.ZipFile(path) as zf:
            names = zf.namelist()
        self.assertEqual({n.split("/")[0] for n in names}, {"explorationmaps"})
        for must in ("metadata.txt", "LICENSE", "__init__.py", "icon.png", "plugin.py", "api.py", "layers.py"):
            self.assertIn("explorationmaps/" + must, names)
        self.assertFalse([n for n in names if "__pycache__" in n or n.endswith(".pyc") or "/tests/" in n])
        self.assertLess(os.path.getsize(path), 25 * 1024 * 1024)

    def test_excludes_pycache_even_if_present(self):
        cache = os.path.join(build_zip.PACKAGE_DIR, "__pycache__")
        existed = os.path.isdir(cache)
        os.makedirs(cache, exist_ok=True)
        junk = os.path.join(cache, "zz_junk.cpython-312.pyc")
        with open(junk, "wb") as fh:
            fh.write(b"x")
        try:
            path = build_zip.build(tempfile.mkdtemp())
            with zipfile.ZipFile(path) as zf:
                self.assertFalse([n for n in zf.namelist() if "__pycache__" in n or n.endswith(".pyc")])
        finally:
            os.remove(junk)
            if not existed:
                os.rmdir(cache)

    def test_verify_catches_problems(self):
        d = tempfile.mkdtemp()
        bad = os.path.join(d, "bad.zip")
        with zipfile.ZipFile(bad, "w") as zf:
            zf.writestr("explorationmaps/__init__.py", "")
            zf.writestr("explorationmaps/ui_main.py", "")
            zf.writestr("explorationmaps/resources_rc.py", "")
            zf.writestr("explorationmaps/__pycache__/x.cpython-312.pyc", "")
            zf.writestr("other/file.txt", "")
        problems = " | ".join(build_zip.verify(bad))
        for fragment in ("single top-level", "missing metadata.txt", "missing LICENSE", "ui_main.py",
                         "resources_rc.py", "cache dir", ".pyc"):
            self.assertIn(fragment, problems)


if __name__ == "__main__":
    unittest.main()
