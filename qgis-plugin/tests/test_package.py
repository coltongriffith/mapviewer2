# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

import configparser
import os
import unittest

import helpers  # noqa: F401  (sets up env / sys.path)
from helpers import PLUGIN_ROOT, StubIface, get_app, wait_for

PKG = os.path.join(PLUGIN_ROOT, "explorationmaps")


class PackageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_app()

    def test_metadata_complete(self):
        p = configparser.ConfigParser(interpolation=None)
        p.read(os.path.join(PKG, "metadata.txt"), encoding="utf-8")
        g = p["general"]
        expected = {
            "name": "ExplorationMaps Claims & Investor Figures", "qgisminimumversion": "3.34",
            "qgismaximumversion": "4.99", "supportsqt6": "True", "version": "0.1.0",
            "author": "ExplorationMaps", "email": "support@explorationmaps.com",
            "homepage": "https://www.explorationmaps.com/qgis",
            "category": "Web",
            "icon": "icon.png", "experimental": "True", "deprecated": "False", "hasprocessingprovider": "no",
            "tags": "mining,claims,tenure,exploration,geology,drillhole",
        }
        # The repository owner is not spelled out here: the site repo's
        # personal-information guard scans tracked files for it.
        self.assertRegex(g["repository"], r"^https://github\.com/[^/]+/[^/]+/tree/main/qgis-plugin$")
        self.assertRegex(g["tracker"], r"^https://github\.com/[^/]+/[^/]+/issues$")
        for k, v in expected.items():
            self.assertEqual(g[k], v, k)
        for k in ("description", "about", "changelog"):
            self.assertTrue(g[k].strip(), k)
        self.assertIn("Geoscience", g["about"])
        self.assertIn("OpenLog", g["about"])
        self.assertIn("random install ID", g["about"])

    def test_license_and_headers_and_icon(self):
        with open(os.path.join(PKG, "LICENSE"), encoding="utf-8") as fh:
            text = fh.read()
        self.assertIn("GNU GENERAL PUBLIC LICENSE", text)
        self.assertIn("Version 2, June 1991", text)
        for root in (PKG, PLUGIN_ROOT, os.path.join(PLUGIN_ROOT, "tests")):
            for name in os.listdir(root):
                if name.endswith(".py"):
                    with open(os.path.join(root, name), encoding="utf-8") as fh:
                        head = fh.read(600)
                    self.assertIn("Copyright (C) 2026 ExplorationMaps", head, name)
                    self.assertIn("version 2 of the License, or", head, name)
        from qgis.PyQt.QtGui import QImage

        img = QImage(os.path.join(PKG, "icon.png"))
        self.assertIn(img.width(), (64, 128))
        self.assertEqual(img.width(), img.height())

    def test_no_forbidden_files(self):
        for name in os.listdir(PKG):
            self.assertFalse(name.startswith("ui_"), name)
            self.assertNotEqual(name, "resources_rc.py")
            self.assertFalse(name.endswith(".ui"), name)

    def test_qt_enum_style(self):
        # Compat guard: no exec_() and no bare Qt5-only enum access in the package
        import re

        for name in os.listdir(PKG):
            if name.endswith(".py"):
                with open(os.path.join(PKG, name), encoding="utf-8") as fh:
                    src = fh.read()
                self.assertNotIn(".exec_(", src, name)
                self.assertFalse(re.search(r"from PyQt[56]|import PyQt[56]", src), name)

    def test_class_factory_lifecycle(self):
        import explorationmaps
        from qgis.PyQt.QtCore import Qt

        iface = StubIface()
        plugin = explorationmaps.classFactory(iface)
        plugin.initGui()
        try:
            self.assertEqual(len(iface.toolbar_actions), 1)
            self.assertEqual(iface.web_menu[0][0], "ExplorationMaps")
            area, dock = iface.docks[0]
            self.assertEqual(area, Qt.DockWidgetArea.RightDockWidgetArea)
            action = iface.toolbar_actions[0]
            self.assertFalse(dock.isVisible())
            action.setChecked(True)
            wait_for(lambda: dock.isVisibleTo(iface.mainWindow()))
            self.assertTrue(dock.isVisibleTo(iface.mainWindow()))
            action.setChecked(False)
            self.assertFalse(dock.isVisibleTo(iface.mainWindow()))
        finally:
            plugin.unload()
        self.assertEqual(iface.toolbar_actions, [])
        self.assertEqual(iface.web_menu, [])
        self.assertEqual(iface.docks, [])


if __name__ == "__main__":
    unittest.main()
