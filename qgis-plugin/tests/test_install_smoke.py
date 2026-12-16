# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Real install smoke test: build the zip, unpack it into a fresh QGIS profile's
python/plugins folder and start it through qgis.utils in a clean interpreter."""

import os
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unittest
import zipfile

import helpers  # noqa: F401
from helpers import PLUGIN_ROOT

import build_zip

PROFILE = os.path.expanduser("~/.local/share/QGIS/QGIS3/profiles/emtest")

SCRIPT = textwrap.dedent('''
    import os, sys
    os.environ["QT_QPA_PLATFORM"] = "offscreen"
    from qgis.core import QgsApplication
    from qgis.gui import QgsMapCanvas, QgsMessageBar
    from qgis.PyQt.QtWidgets import QMainWindow
    import qgis.utils

    plugins_dir = sys.argv[1]
    app = QgsApplication([], True)
    QgsApplication.setPrefixPath("/usr", True)
    app.initQgis()

    class Iface:
        def __init__(self):
            self.win = QMainWindow(); self.canvas = QgsMapCanvas(); self.bar = QgsMessageBar()
            self.actions = []; self.docks = []; self.menu = []
        def mainWindow(self): return self.win
        def mapCanvas(self): return self.canvas
        def messageBar(self): return self.bar
        def addToolBarIcon(self, a): self.actions.append(a)
        def removeToolBarIcon(self, a): self.actions.remove(a)
        def addPluginToWebMenu(self, n, a): self.menu.append(a)
        def removePluginWebMenu(self, n, a): self.menu.remove(a)
        def addDockWidget(self, area, d): self.docks.append(d); self.win.addDockWidget(area, d)
        def removeDockWidget(self, d): self.docks.remove(d)

    iface = Iface()
    qgis.utils.iface = iface
    qgis.utils.plugin_paths = [plugins_dir]
    sys.path.insert(0, plugins_dir)
    qgis.utils.updateAvailablePlugins()
    assert "explorationmaps" in qgis.utils.available_plugins, qgis.utils.available_plugins
    assert qgis.utils.loadPlugin("explorationmaps"), "loadPlugin failed"
    assert qgis.utils.startPlugin("explorationmaps"), "startPlugin failed"
    assert "explorationmaps" in qgis.utils.active_plugins
    assert len(iface.actions) == 1 and len(iface.docks) == 1 and len(iface.menu) == 1
    iface.actions[0].setChecked(True)
    import explorationmaps
    assert os.path.dirname(explorationmaps.__file__).startswith(plugins_dir), explorationmaps.__file__
    md = qgis.utils.pluginMetadata("explorationmaps", "version")
    assert md == "0.2.0", md
    assert qgis.utils.unloadPlugin("explorationmaps")
    assert not iface.actions and not iface.docks and not iface.menu
    print("SMOKE_OK")
''')


class InstallSmokeTests(unittest.TestCase):
    def test_install_from_zip_and_start(self):
        out = tempfile.mkdtemp()
        zpath = build_zip.build(out)
        self.assertEqual(build_zip.verify(zpath), [])
        plugins_dir = os.path.join(PROFILE, "python", "plugins")
        shutil.rmtree(PROFILE, ignore_errors=True)
        os.makedirs(plugins_dir)
        try:
            with zipfile.ZipFile(zpath) as zf:
                zf.extractall(plugins_dir)
            script = os.path.join(out, "smoke.py")
            with open(script, "w") as fh:
                fh.write(SCRIPT)
            env = dict(os.environ, QT_QPA_PLATFORM="offscreen", PYTHONDONTWRITEBYTECODE="1",
                       XDG_CONFIG_HOME=os.path.join(out, "cfg"))
            proc = subprocess.run([sys.executable, script, plugins_dir], cwd=out, env=env,
                                  capture_output=True, text=True, timeout=120)
            self.assertIn("SMOKE_OK", proc.stdout, proc.stdout + "\n" + proc.stderr)
            self.assertNotIn("Traceback", proc.stderr)
        finally:
            shutil.rmtree(PROFILE, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
