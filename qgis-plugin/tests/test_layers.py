# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

import unittest

import helpers
from helpers import SUBJECT_HOLDER, collection, get_app

from qgis.core import QgsProject, QgsRuleBasedRenderer, QgsSingleSymbolRenderer, QgsMapSettings, QgsMapRendererParallelJob
from qgis.PyQt.QtCore import QDate, QSize
from qgis.PyQt.QtGui import QColor

from explorationmaps import layers

DASH = "–"


class LayerBuildTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_app()

    def build(self, **kw):
        return layers.build_layers(collection(), title="Goliath Resources Limited", holder=SUBJECT_HOLDER, **kw)

    def test_two_layers_names_and_counts(self):
        r = self.build()
        self.assertEqual(r.subject_layer.name(), "Subject claims %s %s" % (DASH, SUBJECT_HOLDER))
        self.assertEqual(r.neighbour_layer.name(), "Neighbouring claims")
        self.assertEqual((r.n_subject, r.n_neighbour, r.n_expiring), (3, 3, 1))
        self.assertEqual(r.group_name, "ExplorationMaps %s Goliath Resources Limited" % DASH)
        self.assertIn("1 flagged", layers.summary_text(r))
        self.assertEqual(r.subject_layer.crs().authid(), "EPSG:4326")
        self.assertEqual(r.subject_layer.featureCount(), 3)

    def test_fields_and_values(self):
        r = self.build()
        lyr = r.subject_layer
        self.assertEqual([f.name() for f in lyr.fields()], [n for n, _ in layers.FIELD_SPECS])
        feats = {f["claim_id"]: f for f in lyr.getFeatures()}
        f = feats["1001"]
        self.assertEqual(f["holder"], SUBJECT_HOLDER)
        self.assertEqual(f["hectares"], 100.0)
        self.assertEqual(f["good_to_date"], QDate(2026, 12, 31))
        self.assertIs(f["expiry_flag"], True)
        self.assertEqual(f["days_to_expiry"], 16)
        self.assertEqual(f["role"], "subject")
        self.assertEqual(f["province"], "BC")
        self.assertEqual(f["retrieved"], QDate(2026, 12, 15))
        self.assertEqual(f["source"], "BC Mineral Titles Online")
        self.assertIs(feats["1002"]["expiry_flag"], False)
        self.assertEqual(f.geometry().wkbType(), 6)  # MultiPolygon

    def test_label_once_per_holder_on_largest(self):
        r = self.build()
        subj = {f["claim_id"]: f["label"] for f in r.subject_layer.getFeatures()}
        self.assertEqual(subj["1002"], SUBJECT_HOLDER)  # largest (300 ha)
        self.assertFalse(subj["1001"])
        self.assertFalse(subj["1003"])
        neigh = {f["claim_id"]: f["label"] for f in r.neighbour_layer.getFeatures()}
        self.assertEqual(neigh["2001"], "ALPHA CORP")  # 200 > 50
        self.assertFalse(neigh["2002"])
        self.assertEqual(neigh["3001"], "BETA INC")
        self.assertEqual(sum(1 for v in neigh.values() if v), 2)

    def test_expiry_rule_renderer(self):
        r = self.build()
        renderer = r.subject_layer.renderer()
        self.assertIsInstance(renderer, QgsRuleBasedRenderer)
        rules = renderer.rootRule().children()
        self.assertEqual(len(rules), 2)
        self.assertEqual(rules[0].filterExpression(), '"expiry_flag"')
        self.assertEqual(rules[0].label(), "Good-to date passed or within 12 months")
        self.assertEqual(rules[1].filterExpression(), "ELSE")
        self.assertEqual(rules[1].label(), "Subject claims")
        exp_sym = rules[0].symbol()
        self.assertEqual(exp_sym.symbolLayerCount(), 2)
        self.assertEqual(exp_sym.symbolLayer(0).strokeColor().name().upper(), "#D22B2B")
        self.assertAlmostEqual(exp_sym.symbolLayer(0).strokeWidth(), 0.8)
        self.assertEqual(exp_sym.symbolLayer(1).layerType(), "LinePatternFill")
        base = rules[1].symbol().symbolLayer(0)
        self.assertEqual(base.fillColor().name().upper(), "#C65322")
        self.assertAlmostEqual(base.fillColor().alphaF(), 0.45, places=2)
        self.assertEqual(base.strokeColor().name().upper(), "#7A2E0E")
        self.assertAlmostEqual(base.strokeWidth(), 0.5)

    def test_neighbour_style_and_labels(self):
        r = self.build()
        nr = r.neighbour_layer.renderer()
        self.assertIsInstance(nr, QgsSingleSymbolRenderer)
        sl = nr.symbol().symbolLayer(0)
        self.assertEqual(sl.fillColor().name().upper(), "#8C979C")
        self.assertAlmostEqual(sl.fillColor().alphaF(), 0.22, places=2)
        self.assertAlmostEqual(sl.strokeWidth(), 0.26)
        for lyr, bold, size in ((r.subject_layer, True, 9.0), (r.neighbour_layer, False, 7.5)):
            self.assertTrue(lyr.labelsEnabled())
            labeling = lyr.labeling()  # keep a reference (settings() is a borrowed reference)
            s = labeling.settings()
            fmt = s.format()
            self.assertEqual(s.fieldName, "label")
            self.assertEqual(fmt.size(), size)
            self.assertEqual(fmt.font().bold(), bold)
            self.assertTrue(fmt.buffer().enabled())
            self.assertEqual(fmt.buffer().color().name(), "#ffffff")
            if lyr is r.neighbour_layer:
                self.assertEqual(fmt.color().name().upper(), "#4A555A")

    def test_custom_properties_and_metadata(self):
        r = self.build()
        for lyr, role in ((r.subject_layer, "subject"), (r.neighbour_layer, "neighbour")):
            self.assertEqual(lyr.customProperty("explorationmaps/role"), role)
            self.assertEqual(lyr.customProperty("explorationmaps/source"), "BC Mineral Titles Online")
            self.assertIn("Province of BC", lyr.customProperty("explorationmaps/attribution"))
            self.assertEqual(lyr.customProperty("explorationmaps/retrieved"), "2026-12-15T10:00:00Z")
            self.assertIn("Province of BC", lyr.metadata().rights()[0])

    def test_extent_mode(self):
        feats = collection()["features"]
        for f in feats:
            f["properties"]["role"] = "extent"
        r = layers.build_layers(collection(feats))
        self.assertIsNone(r.subject_layer)
        self.assertEqual(r.extent_layer.name(), "Claims in extent")
        self.assertEqual(r.extent_layer.customProperty("explorationmaps/role"), "extent")
        self.assertEqual(r.group_name, "ExplorationMaps %s Claims in extent" % DASH)
        self.assertEqual(r.extent_layer.featureCount(), 6)

    def test_bad_geometry_skipped(self):
        c = collection()
        c["features"].append({"type": "Feature", "geometry": None, "properties": {"role": "subject"}})
        c["features"].append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [0, 0]},
                              "properties": {"role": "subject"}})
        r = layers.build_layers(c)
        self.assertEqual(r.n_subject, 3)
        self.assertEqual(r.n_skipped, 2)

    def test_add_to_project_group_order_and_render(self):
        project = QgsProject()
        r = self.build()
        group = layers.add_to_project(r, project)
        self.assertEqual(group.name(), r.group_name)
        names = [c.name() for c in group.children()]
        self.assertEqual(names[0], r.subject_layer.name())  # subject drawn on top
        self.assertEqual(names[1], "Neighbouring claims")
        # smoke render incl. rule-based renderer and labels
        ms = QgsMapSettings()
        ms.setLayers([r.subject_layer, r.neighbour_layer])
        ms.setDestinationCrs(r.subject_layer.crs())
        ms.setExtent(r.neighbour_layer.extent().combineExtentWith(r.subject_layer.extent()) or r.subject_layer.extent())
        ms.setOutputSize(QSize(300, 200))
        ms.setBackgroundColor(QColor("white"))
        job = QgsMapRendererParallelJob(ms)
        job.start()
        job.waitForFinished()
        img = job.renderedImage()
        colors = {img.pixelColor(x, y).name() for x in range(0, 300, 5) for y in range(0, 200, 5)}
        self.assertGreater(len(colors), 3)


if __name__ == "__main__":
    unittest.main()
