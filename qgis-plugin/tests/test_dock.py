# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

import unittest

import helpers
from helpers import ApiTestCase, StubIface, get_app, wait_for

from qgis.core import QgsProject
from qgis.PyQt.QtCore import Qt

import explorationmaps

DASH = "–"


class DockTests(ApiTestCase, unittest.TestCase):
    def setUp(self):
        super().setUp()
        QgsProject.instance().clear()
        self.iface = StubIface()
        self.plugin = explorationmaps.classFactory(self.iface)
        self.plugin.initGui()
        self.dock = self.plugin.dock

    def tearDown(self):
        wait_for(lambda: not self.plugin._tasks, 5)
        self.plugin.unload()
        QgsProject.instance().clear()

    def messages(self):
        return [m for m in self.iface.messageBar().messages if m[0] == "message"]

    def test_provinces_loaded_and_greyed(self):
        self.dock.ensure_provinces()
        self.assertTrue(wait_for(lambda: self.dock.province_combo.count() == 3 and "(coming soon)" in self.dock.province_combo.itemText(2)))
        combo = self.dock.province_combo
        self.assertEqual([combo.itemData(i) for i in range(3)], ["bc", "on", "qc"])
        self.assertFalse(combo.model().item(2).isEnabled())
        self.assertTrue(combo.model().item(0).isEnabled())
        self.assertEqual(combo.itemText(2), "Quebec (coming soon)")
        self.assertEqual(self.dock.province_code(), "bc")

    def test_search_results_include_registry_row(self):
        self.dock.search_edit.setText("Goliath Resources")
        self.dock.search()
        self.assertTrue(wait_for(lambda: self.dock.results.count() == 2))
        first = self.dock.results.item(0)
        self.assertIn("Goliath Resources Limited", first.text())
        self.assertIn("[GOT]", first.text())
        self.assertIn("3 claims", first.text())
        last = self.dock.results.item(self.dock.results.count() - 1)
        self.assertEqual(last.text(), 'Search registry for holder "Goliath Resources"')
        # the progress bar is hidden again after completion
        self.assertTrue(wait_for(lambda: self.dock.progress.isHidden()))

    def test_search_no_match_still_offers_registry_row(self):
        self.dock.search_edit.setText("Unknown Mining Co")
        self.dock.search()
        self.assertTrue(wait_for(lambda: self.dock.results.count() == 1))
        self.assertIn("Search registry for holder", self.dock.results.item(0).text())

    def test_search_error_shown_in_status_not_traceback(self):
        self.dock.search_edit.setText("boom")
        self.dock.search()
        self.assertTrue(wait_for(lambda: self.dock.status.text() != "Searching..."))
        self.assertNotIn("Traceback", self.dock.status.text())
        self.assertTrue(self.messages())

    def test_load_claims_company(self):
        self.dock.search_edit.setText("Goliath Resources")
        self.dock.search()
        wait_for(lambda: self.dock.results.count() == 2)
        self.dock.results.setCurrentRow(0)
        self.dock.load_claims()
        root = QgsProject.instance().layerTreeRoot()
        self.assertTrue(wait_for(lambda: bool(root.findGroups())))
        group = root.findGroups()[0]
        self.assertEqual(group.name(), "ExplorationMaps %s Goliath Resources Limited" % DASH)
        self.assertEqual([c.name() for c in group.children()],
                         ["Subject claims %s GOLIATH RESOURCES LTD" % DASH, "Neighbouring claims"])
        req = [r["path"] for r in self.server.requests if "/claims" in r["path"]][0]
        self.assertIn("ticker=GOT", req)
        self.assertIn("neighbours=1", req)
        self.assertIn("3 subject claims", self.dock.status.text())
        self.assertIn("1 flagged", self.dock.status.text())
        self.assertEqual(self.plugin.last_context["title"], "Goliath Resources Limited")
        # canvas zoomed to the claims (with padding)
        ext = self.iface.mapCanvas().extent()
        self.assertTrue(ext.contains(QgsProject.instance().mapLayersByName("Subject claims %s GOLIATH RESOURCES LTD" % DASH)[0].extent()))
        texts = " ".join(str(m[2]) for m in self.messages())
        self.assertIn("Sample warning", texts)

    def test_neighbours_checkbox_off(self):
        self.dock.search_edit.setText("Goliath Resources")
        self.dock.search()
        wait_for(lambda: self.dock.results.count() == 2)
        self.dock.neighbours_check.setChecked(False)
        self.dock.load_claims()
        root = QgsProject.instance().layerTreeRoot()
        wait_for(lambda: bool(root.findGroups()))
        group = root.findGroups()[0]
        self.assertEqual(len(group.children()), 1)
        self.assertIn("neighbours=0", [r["path"] for r in self.server.requests if "/claims" in r["path"]][0])

    def test_registry_row_loads_by_holder(self):
        self.dock.search_edit.setText("GOLIATH RESOURCES LTD")
        self.dock.search()
        wait_for(lambda: self.dock.results.count() >= 1)
        self.dock.results.setCurrentRow(self.dock.results.count() - 1)
        self.dock.load_claims()
        root = QgsProject.instance().layerTreeRoot()
        self.assertTrue(wait_for(lambda: bool(root.findGroups())))
        req = [r["path"] for r in self.server.requests if "/claims" in r["path"]][0]
        self.assertIn("holder=GOLIATH+RESOURCES+LTD", req)
        self.assertNotIn("ticker", req)

    def test_not_found_is_friendly(self):
        self.dock.search_edit.setText("NOPE")
        self.dock.search()
        wait_for(lambda: self.dock.results.count() == 1)
        self.dock.load_claims()
        self.assertTrue(wait_for(lambda: self.dock.status.text() == "No claims found."))
        self.assertEqual(QgsProject.instance().layerTreeRoot().findGroups(), [])

    def test_disabled_province_error(self):
        self.dock.set_provinces([{"code": "qc", "label": "Quebec", "enabled": True}])
        self.dock.search_edit.setText("Whatever")
        self.dock.search()
        wait_for(lambda: self.dock.results.count() == 1)
        self.dock.set_provinces([{"code": "qc", "label": "Quebec", "enabled": True}])  # server list reset by search
        self.dock.load_claims()
        self.assertTrue(wait_for(lambda: "not available" in self.dock.status.text()))

    def test_extent_search(self):
        from qgis.core import QgsCoordinateReferenceSystem, QgsRectangle

        canvas = self.iface.mapCanvas()
        canvas.setDestinationCrs(QgsCoordinateReferenceSystem("EPSG:4326"))
        canvas.setExtent(QgsRectangle(-128.1, 55.9, -127.9, 56.1))
        self.dock.search_extent()
        root = QgsProject.instance().layerTreeRoot()
        self.assertTrue(wait_for(lambda: bool(root.findGroups())))
        self.assertEqual(root.findGroups()[0].name(), "ExplorationMaps %s Claims in extent" % DASH)
        path = [r["path"] for r in self.server.requests if "/claims" in r["path"]][0]
        self.assertIn("bbox=", path)
        self.assertNotIn("holder=", path)
        layer = QgsProject.instance().mapLayersByName("Claims in extent")[0]
        self.assertEqual(layer.customProperty("explorationmaps/role"), "extent")

    def test_export_without_key_does_not_crash_and_does_not_call_api(self):
        from qgis.PyQt.QtCore import QTimer
        from qgis.PyQt.QtWidgets import QApplication, QMessageBox

        # auto-dismiss the modal "API key needed" box
        def close_box():
            for w in QApplication.topLevelWidgets():
                if isinstance(w, QMessageBox) and w.isVisible():
                    w.reject()
                    return
            QTimer.singleShot(50, close_box)

        QTimer.singleShot(50, close_box)
        self.plugin.export_figure()
        self.assertEqual([r for r in self.server.requests if r["method"] == "POST"], [])


if __name__ == "__main__":
    unittest.main()
