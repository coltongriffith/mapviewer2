# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

import base64
import json
import math
import os
import random
import re
import tempfile
import unittest

import helpers
from helpers import FREE_KEY, PRO_KEY, SUBJECT_HOLDER, ApiTestCase, StubIface, collection, get_app, run_task

from qgis.core import (
    QgsCoordinateReferenceSystem,
    QgsFeature,
    QgsGeometry,
    QgsLineSymbol,
    QgsPalLayerSettings,
    QgsPointXY,
    QgsProject,
    QgsRasterLayer,
    QgsRectangle,
    QgsSingleSymbolRenderer,
    QgsVectorLayer,
    QgsVectorLayerSimpleLabeling,
)
from qgis.PyQt.QtGui import QColor, QImage

from explorationmaps import api, export, layers

EXTENT = QgsRectangle(-128.05, 55.95, -127.90, 56.06)
CRS = QgsCoordinateReferenceSystem("EPSG:4326")


def make_project(with_other=True):
    project = QgsProject()
    result = layers.build_layers(collection(), title="Goliath Resources Limited", holder=SUBJECT_HOLDER)
    layers.add_to_project(result, project)
    other = None
    if with_other:
        other = QgsVectorLayer("LineString?crs=EPSG:3857&field=name:string&field=junk:string", "Roads", "memory")
        t = helpers_transform((-127.99, 56.0), (-127.93, 56.03))
        f = QgsFeature(other.fields())
        f.setGeometry(QgsGeometry.fromPolylineXY([QgsPointXY(*t[0]), QgsPointXY(*t[1])]))
        f.setAttributes(["Hwy 37", "secret"])
        far = QgsFeature(other.fields())  # outside the extent
        tf = helpers_transform((10.0, 10.0), (10.1, 10.1))
        far.setGeometry(QgsGeometry.fromPolylineXY([QgsPointXY(*tf[0]), QgsPointXY(*tf[1])]))
        far.setAttributes(["Far", "x"])
        other.dataProvider().addFeatures([f, far])
        sym = QgsLineSymbol.createSimple({"line_color": "#0000ff", "line_width": "0.4"})
        other.setRenderer(QgsSingleSymbolRenderer(sym))
        s = QgsPalLayerSettings()
        s.fieldName = "name"
        other.setLabeling(QgsVectorLayerSimpleLabeling(s))
        other.setLabelsEnabled(True)
        project.addMapLayer(other)
    return project, result, other


def helpers_transform(*pts):
    from qgis.core import QgsCoordinateTransform

    tr = QgsCoordinateTransform(CRS, QgsCoordinateReferenceSystem("EPSG:3857"), QgsProject.instance())
    return [(lambda p: (p.x(), p.y()))(tr.transform(QgsPointXY(*pt))) for pt in pts]


def all_ids(project):
    return [n.layerId() for n in project.layerTreeRoot().findLayers()]


def max_decimals(obj):
    text = json.dumps(obj)
    return max((len(m.split(".")[1]) for m in re.findall(r"-?\d+\.\d+", text)), default=0)


class PayloadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_app()

    def prepare(self, project, ids=None, **kw):
        opts = export.ExportOptions(title="T", subtitle="S", layer_ids=ids or all_ids(project),
                                    layout=kw.pop("layout", "letter_landscape"), fmt=kw.pop("fmt", "png"),
                                    backdrop=kw.pop("backdrop", False))
        return export.prepare_export(opts, EXTENT, CRS, project)

    def test_subject_frame_fits_subject_claims(self):
        project, result, other = make_project()
        opts = export.ExportOptions(title="T", layer_ids=all_ids(project), frame="subject")
        payload = json.loads(export.prepare_export(opts, EXTENT, CRS, project)[0][1])
        w, s_, e, n = payload["extent"]
        box = export.subject_extent([result.subject_layer], project)
        self.assertLessEqual(w, box[0] + 1e-6); self.assertGreaterEqual(e, box[2] - 1e-6)
        self.assertLessEqual(s_, box[1] + 1e-6); self.assertGreaterEqual(n, box[3] - 1e-6)
        ext = result.subject_layer.extent()
        self.assertLess(box[0], ext.xMinimum()); self.assertGreater(box[3], ext.yMaximum())

    def test_geographic_view_keeps_height_and_narrows_width(self):
        from qgis.core import QgsRectangle
        project, result, other = make_project()
        wide = QgsRectangle(-132.0, 55.5, -127.0, 56.5)
        w, s_, e, n = export.view_extent(wide, CRS, 1.525, project)
        self.assertAlmostEqual(s_, 55.5, places=5); self.assertAlmostEqual(n, 56.5, places=5)
        self.assertLess(e - w, 3.0)
        self.assertAlmostEqual((w + e) / 2, -129.5, places=4)

    def test_payload_structure(self):
        project, result, other = make_project()
        reqs = self.prepare(project)
        self.assertEqual([r[0] for r in reqs], ["png"])
        payload = json.loads(reqs[0][1])
        self.assertEqual(payload["format"], "png")
        self.assertEqual(payload["layout"], "letter_landscape")
        self.assertEqual((payload["title"], payload["subtitle"]), ("T", "S"))
        w, s_, e, n = payload["extent"]
        # Latitude span of the view is kept; longitude widens to the layout frame.
        self.assertEqual((s_, n), (55.95, 56.06))
        self.assertAlmostEqual((w + e) / 2, -127.975, places=4)
        self.assertLess(w, -128.05)
        self.assertIsNone(payload["backdrop"])
        self.assertEqual(payload["sources"], ["BC Mineral Titles Online. Contains BC mineral titles data (Province of BC)."])
        names = [l["name"] for l in payload["layers"]]
        # Roads was added last (=top of the tree); payload order is bottom-first
        self.assertEqual(names, ["Neighbouring claims", result.subject_layer.name(), "Roads"])
        by = {l["name"]: l for l in payload["layers"]}
        subj = by[result.subject_layer.name()]
        self.assertEqual((subj["role"], subj["geometry_type"], subj["label_field"]), ("subject", "polygon", "label"))
        self.assertEqual(subj["style"]["fill"], "#C65322")
        self.assertEqual(subj["style"]["stroke"], "#7A2E0E")
        self.assertAlmostEqual(subj["style"]["fill_opacity"], 0.45)
        self.assertEqual(by["Neighbouring claims"]["role"], "neighbour")
        self.assertEqual(by["Neighbouring claims"]["style"]["fill"], "#8C979C")
        self.assertEqual(len(subj["features"]["features"]), 3)
        props = subj["features"]["features"][0]["properties"]
        self.assertTrue(set(props) <= {"role", "holder", "claim_id", "expiry_flag", "days_to_expiry", "hectares", "label"})
        self.assertEqual(props["role"], "subject")
        self.assertIn("claim_id", props)
        self.assertNotIn("province", props)
        self.assertNotIn("good_to_date", props)
        self.assertTrue(any(f["properties"].get("label") for f in subj["features"]["features"]))
        self.assertEqual({f["properties"]["expiry_flag"] for f in subj["features"]["features"]}, {True, False})

    def test_other_layer(self):
        project, result, other = make_project()
        payload = json.loads(self.prepare(project)[0][1])
        roads = payload["layers"][-1]
        self.assertEqual((roads["role"], roads["geometry_type"], roads["label_field"]), ("other", "line", "name"))
        self.assertEqual(roads["style"]["stroke"], "#0000ff")
        feats = roads["features"]["features"]
        self.assertEqual(len(feats), 1)  # "Far" feature is outside the extent
        self.assertEqual(feats[0]["properties"], {"name": "Hwy 37"})  # junk field not sent
        x, y = feats[0]["geometry"]["coordinates"][0]
        self.assertAlmostEqual(x, -127.99, places=4)  # transformed 3857 -> 4326
        self.assertAlmostEqual(y, 56.0, places=4)

    def test_six_decimal_rounding(self):
        project, _, _ = make_project()
        layer = QgsVectorLayer("Polygon?crs=EPSG:4326&field=name:string", "Odd", "memory")
        f = QgsFeature(layer.fields())
        f.setGeometry(QgsGeometry.fromWkt(
            "Polygon((-128.012345678901 56.012345678901, -127.912345678901 56.012345678901, "
            "-127.912345678901 56.0123456789123, -128.012345678901 56.012345678901))"))
        layer.dataProvider().addFeatures([f])
        project.addMapLayer(layer)
        payload = json.loads(self.prepare(project, ids=[layer.id()])[0][1])
        coords = payload["layers"][0]["features"]["features"][0]["geometry"]["coordinates"]
        self.assertGreater(len(json.dumps(coords)), 10)
        self.assertLessEqual(max_decimals(payload["layers"]), 6)
        self.assertLessEqual(max_decimals(payload["extent"]), 6)

    def test_png_and_pdf_two_requests(self):
        project, _, _ = make_project(False)
        reqs = self.prepare(project, fmt="both")
        self.assertEqual([r[0] for r in reqs], ["png", "pdf"])
        self.assertEqual(json.loads(reqs[1][1])["format"], "pdf")
        self.assertEqual(json.loads(reqs[0][1])["layers"], json.loads(reqs[1][1])["layers"])

    def test_title_truncated_and_empty_error(self):
        project, _, _ = make_project(False)
        opts = export.ExportOptions(title="x" * 300, subtitle="y" * 300, layer_ids=all_ids(project))
        payload = json.loads(export.prepare_export(opts, EXTENT, CRS, project)[0][1])
        self.assertEqual((len(payload["title"]), len(payload["subtitle"])), (120, 160))
        with self.assertRaises(export.ExportError):
            export.prepare_export(export.ExportOptions(layer_ids=all_ids(project)),
                                  QgsRectangle(10, 10, 11, 11), CRS, project)  # nothing in extent
        with self.assertRaises(export.ExportError):
            export.prepare_export(export.ExportOptions(layer_ids=[]), EXTENT, CRS, project)

    def test_max_layers(self):
        project, result, _ = make_project(False)
        layer = result.subject_layer
        with self.assertRaises(export.ExportError) as cm:
            export.build_payload([layer] * 13, (-128.05, 55.95, -127.9, 56.06), "letter_landscape", "png", "t",
                                 project=project)
        self.assertIn("12", str(cm.exception))

    def _big_polygon_layer(self, vertices):
        layer = QgsVectorLayer("Polygon?crs=EPSG:4326&field=name:string", "Big", "memory")
        pts = []
        rnd = random.Random(7)
        for i in range(vertices):
            a = 2 * math.pi * i / vertices
            r = 0.04 + rnd.uniform(-0.0003, 0.0003)  # jagged: survives simplification
            pts.append(QgsPointXY(-127.98 + r * math.cos(a), 56.0 + r * math.sin(a) * 0.6))
        pts.append(pts[0])
        f = QgsFeature(layer.fields())
        f.setGeometry(QgsGeometry.fromPolygonXY([pts]))
        layer.dataProvider().addFeatures([f])
        return layer

    def test_size_cap_resimplifies(self):
        project = QgsProject()
        layer = self._big_polygon_layer(60000)
        project.addMapLayer(layer)
        extent = (-128.05, 55.95, -127.9, 56.06)
        base_tol = (extent[2] - extent[0]) / 4000.0
        _, body0, tol0 = export.build_payload([layer], extent, "letter_landscape", "png", "t", project=project)
        self.assertEqual(tol0, base_tol)
        cap = int(len(body0) * 0.7)  # force the retry path with a smaller cap
        payload, body, tol = export.build_payload([layer], extent, "letter_landscape", "png", "t", project=project,
                                                  max_bytes=cap)
        self.assertLessEqual(len(body), cap)
        self.assertGreaterEqual(tol, base_tol * 2)  # tolerance was doubled at least once
        self.assertLessEqual(tol, base_tol * 16)    # and at most four times
        with self.assertRaises(export.ExportError):  # impossible cap -> clear failure after 4 retries
            export.build_payload([layer], extent, "letter_landscape", "png", "t", project=project, max_bytes=200)

    def test_size_cap_fails_clearly(self):
        project = QgsProject()
        layer = QgsVectorLayer("Point?crs=EPSG:4326&field=name:string", "Pts", "memory")
        feats = []
        for i in range(90000):
            f = QgsFeature(layer.fields())
            f.setGeometry(QgsGeometry.fromPointXY(QgsPointXY(-128.0 + i * 1e-6, 56.0 + (i % 300) * 1e-4)))
            f.setAttributes(["p%d" % i])
            feats.append(f)
        layer.dataProvider().addFeatures(feats)
        project.addMapLayer(layer)
        with self.assertRaises(export.ExportError) as cm:
            export.build_payload([layer], (-128.1, 55.95, -127.9, 56.1), "letter_landscape", "png", "t", project=project)
        self.assertIn("too large", str(cm.exception))


class BackdropTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_app()

    def make_raster(self, project):
        d = tempfile.mkdtemp()
        path = os.path.join(d, "base.png")
        img = QImage(64, 64, QImage.Format.Format_RGB32)
        img.fill(QColor("#336699"))
        img.save(path, "PNG")
        with open(os.path.join(d, "base.wld"), "w") as fh:
            fh.write("0.003\n0\n0\n-0.002\n-128.3\n56.3\n")
        rl = QgsRasterLayer(path, "Satellite")
        rl.setCrs(CRS)
        assert rl.isValid()
        project.addMapLayer(rl)
        return rl

    def test_expand_extent_to_aspect(self):
        for key, (_, aspect) in export.LAYOUTS.items():
            bbox, ll = export.expand_extent_to_aspect((-128.05, 55.95, -127.9, 56.06), aspect, QgsProject())
            self.assertAlmostEqual((bbox[2] - bbox[0]) / (bbox[3] - bbox[1]), aspect, places=3)
            self.assertLessEqual(ll[0], -128.05 + 1e-9)
            self.assertGreaterEqual(ll[2], -127.9 - 1e-9)
            self.assertLessEqual(ll[1], 55.95 + 1e-9)
            self.assertGreaterEqual(ll[3], 56.06 - 1e-9)

    def test_backdrop_in_payload(self):
        project, result, _ = make_project(False)
        raster = self.make_raster(project)
        self.assertEqual([l.name() for l in export.visible_raster_layers(project)], ["Satellite"])
        opts = export.ExportOptions(title="T", layer_ids=[result.subject_layer.id()], layout="slide_16_9", backdrop=True)
        payload = json.loads(export.prepare_export(opts, EXTENT, CRS, project)[0][1])
        bd = payload["backdrop"]
        self.assertEqual(bd["mime"], "image/jpeg")
        self.assertEqual(bd["attribution"], "Satellite")
        x0, y0, x1, y1 = bd["bbox_3857"]
        self.assertAlmostEqual((x1 - x0) / (y1 - y0), 2.22, places=2)
        raw = base64.b64decode(bd["image"])
        self.assertEqual(raw[:2], b"\xff\xd8")
        img = QImage.fromData(raw)
        self.assertEqual(img.width(), 1800)
        self.assertEqual(img.height(), round(1800 / 2.22))
        # extent in payload matches the aspect-expanded frame
        w, s, e, n = payload["extent"]
        self.assertLess(w, EXTENT.xMinimum())
        # raster actually rendered (blue-ish pixel somewhere)
        c = img.pixelColor(img.width() // 2, img.height() // 2)
        self.assertTrue(c.blue() > c.red() or c.name() == "#ffffff")

    def test_hidden_raster_not_used(self):
        project, result, _ = make_project(False)
        raster = self.make_raster(project)
        project.layerTreeRoot().findLayer(raster.id()).setItemVisibilityChecked(False)
        self.assertEqual(export.visible_raster_layers(project), [])
        opts = export.ExportOptions(title="T", layer_ids=[result.subject_layer.id()], backdrop=True)
        self.assertIsNone(json.loads(export.prepare_export(opts, EXTENT, CRS, project)[0][1])["backdrop"])


class ServerExportTests(ApiTestCase, unittest.TestCase):
    def requests_for(self, fmt="both", title="T"):
        project, _, _ = make_project(False)
        opts = export.ExportOptions(title=title, layer_ids=all_ids(project), fmt=fmt)
        return export.prepare_export(opts, EXTENT, CRS, project)

    def test_export_png_and_pdf_roundtrip(self):
        api.set_api_key(PRO_KEY)
        task = run_task(api.ExportTask(self.requests_for()))
        self.assertIsNone(task.error)
        self.assertEqual([o["format"] for o in task.result_data], ["png", "pdf"])
        png, pdf = task.result_data
        self.assertEqual(png["data"][:4], b"\x89PNG")
        self.assertEqual(pdf["data"][:4], b"%PDF")
        self.assertEqual((png["tier"], png["footer"], png["remaining"]), ("pro", False, "16"))
        posts = [r for r in self.server.requests if r["method"] == "POST"]
        self.assertEqual(len(posts), 2)
        self.assertEqual(posts[0]["headers"]["content-type"], "application/json")
        self.assertEqual(posts[0]["headers"]["authorization"], "Bearer " + PRO_KEY)
        self.assertEqual(json.loads(posts[1]["body"])["format"], "pdf")
        folder = tempfile.mkdtemp()
        paths = export.save_outputs(folder, "my fig/../x", task.result_data)
        self.assertEqual(sorted(os.path.basename(p) for p in paths), ["my fig_.._x.pdf", "my fig_.._x.png"])
        self.assertTrue(all(os.path.getsize(p) > 0 for p in paths))

    def test_free_tier_footer_flag(self):
        api.set_api_key(FREE_KEY)
        task = run_task(api.ExportTask(self.requests_for("png")))
        self.assertTrue(task.result_data[0]["footer"])

    def test_bad_key_is_handled_without_exception(self):
        import explorationmaps

        api.set_api_key("em_live_wrong")
        iface = StubIface()
        plugin = explorationmaps.classFactory(iface)
        plugin.initGui()
        try:
            opts = export.ExportOptions(folder=tempfile.mkdtemp(), basename="x")
            task = api.ExportTask(self.requests_for("both"), lambda t: plugin._on_exported(t, opts))
            run_task(task)
            self.assertTrue(task.error.is_auth)
            self.assertEqual(len(task.errors), 1)  # stopped after the first 401
            self.assertEqual(len([r for r in self.server.requests if r["method"] == "POST"]), 1)
            msgs = [m for m in iface.messageBar().messages if m[0] == "message"]
            self.assertTrue(msgs)
            self.assertIn("Settings", msgs[-1][2])
            self.assertEqual(os.listdir(opts.folder), [])
        finally:
            plugin.unload()

    def test_rate_limited_message(self):
        api.set_api_key(FREE_KEY)
        task = run_task(api.ExportTask(self.requests_for("png", title="RATELIMIT")))
        self.assertEqual(task.error.code, "RATE_LIMITED")
        self.assertEqual(task.error.message, "Export limit reached.")

    def test_success_pushes_open_folder_widget(self):
        import explorationmaps

        api.set_api_key(FREE_KEY)
        iface = StubIface()
        plugin = explorationmaps.classFactory(iface)
        plugin.initGui()
        try:
            opts = export.ExportOptions(folder=tempfile.mkdtemp(), basename="fig")
            run_task(api.ExportTask(self.requests_for("png"), lambda t: plugin._on_exported(t, opts)))
            self.assertEqual(os.listdir(opts.folder), ["fig.png"])
            widgets = [m for m in iface.messageBar().messages if m[0] == "widget"]
            self.assertEqual(len(widgets), 1)
            from qgis.PyQt.QtWidgets import QPushButton

            texts = [b.text() for b in widgets[0][1].findChildren(QPushButton)]
            self.assertIn("Open folder", texts)
            label = widgets[0][1].text()
            self.assertIn("Pro removes the ExplorationMaps footer", label)
        finally:
            plugin.unload()

    def test_brand_flag_only_sent_when_unchecked(self):
        project, _, _ = make_project(False)
        ids = all_ids(project)
        default = json.loads(export.prepare_export(export.ExportOptions(layer_ids=ids), EXTENT, CRS, project)[0][1])
        self.assertNotIn("brand", default)
        off = export.prepare_export(export.ExportOptions(layer_ids=ids, brand=False, fmt="both"), EXTENT, CRS, project)
        self.assertEqual([json.loads(body)["brand"] for _fmt, body in off], [False, False])

    def test_export_dialog_brand_checkbox_default_and_remembered(self):
        from explorationmaps.export_dialog import ExportDialog

        project, _, _ = make_project(False)
        dlg = ExportDialog(project, "T", "")
        self.assertTrue(dlg.brand_check.isChecked())
        self.assertEqual(dlg.brand_check.text(), "Use my brand kit (Pro and Company)")
        self.assertTrue(dlg.options().brand)
        dlg.brand_check.setChecked(False)
        self.assertFalse(dlg.options().brand)
        again = ExportDialog(project, "T", "")
        self.assertFalse(again.brand_check.isChecked())
        self.assertFalse(again.options().brand)

    def test_brand_header_surfaced_and_in_message(self):
        import explorationmaps

        api.set_api_key(PRO_KEY)
        task = run_task(api.ExportTask(self.requests_for("png")))
        self.assertEqual(task.result_data[0]["brand_kit"], "My Brand Kit")
        iface = StubIface()
        plugin = explorationmaps.classFactory(iface)
        plugin.initGui()
        try:
            opts = export.ExportOptions(folder=tempfile.mkdtemp(), basename="fig")
            plugin._on_exported(task, opts)
            widgets = [m for m in iface.messageBar().messages if m[0] == "widget"]
            self.assertIn("Saved fig.png (16 exports remaining). Brand kit: My Brand Kit.", widgets[0][1].text())
        finally:
            plugin.unload()

    def test_brand_kit_not_applied_when_unchecked_or_free(self):
        api.set_api_key(PRO_KEY)
        project, _, _ = make_project(False)
        opts = export.ExportOptions(layer_ids=all_ids(project), brand=False)
        task = run_task(api.ExportTask(export.prepare_export(opts, EXTENT, CRS, project)))
        self.assertEqual(task.result_data[0]["brand_kit"], "")
        api.set_api_key(FREE_KEY)
        task = run_task(api.ExportTask(self.requests_for("png")))
        self.assertEqual(task.result_data[0]["brand_kit"], "")


if __name__ == "__main__":
    unittest.main()
