# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

import json
import re
import unittest
from unittest import mock

import helpers
from helpers import FREE_KEY, PRO_KEY, SUBJECT_HOLDER, ApiTestCase, StubIface, collection, get_app, run_task, wait_for

from qgis.core import (
    Qgis,
    QgsCoordinateReferenceSystem,
    QgsCoordinateTransform,
    QgsFeature,
    QgsGeometry,
    QgsPointXY,
    QgsProject,
    QgsVectorLayer,
)
from qgis.PyQt.QtCore import QDate

from explorationmaps import api, layers, open_map
from explorationmaps.compat import make_field

CRS_WGS = QgsCoordinateReferenceSystem("EPSG:4326")
CRS_MERC = QgsCoordinateReferenceSystem("EPSG:3857")


def merc(x, y):
    p = QgsCoordinateTransform(CRS_WGS, CRS_MERC, QgsProject.instance()).transform(QgsPointXY(x, y))
    return QgsPointXY(p.x(), p.y())


def claims_project(neighbours=True, features=None):
    project = QgsProject()
    feats = features if features is not None else helpers.FEATURES
    if not neighbours:
        feats = [f for f in feats if f["properties"]["role"] == "subject"]
    result = layers.build_layers(collection(feats), title="Goliath Resources Limited", holder=SUBJECT_HOLDER)
    layers.add_to_project(result, project)
    return project, result


def add_layer(project, uri, name, geoms, attrs=None, fields=()):
    layer = QgsVectorLayer(uri, name, "memory")
    for fname, kind in fields:
        layer.dataProvider().addAttributes([make_field(fname, kind)])
    layer.updateFields()
    feats = []
    for i, geom in enumerate(geoms):
        f = QgsFeature(layer.fields())
        f.setGeometry(geom)
        if attrs:
            f.setAttributes(attrs[i])
        feats.append(f)
    layer.dataProvider().addFeatures(feats)
    project.addMapLayer(layer)
    return layer


def decimals(obj):
    if isinstance(obj, float):
        text = repr(obj)
        return len(text.split(".")[1]) if "." in text else 0
    if isinstance(obj, list):
        return max([decimals(o) for o in obj] or [0])
    return 0


def feats_of(payload, name_prefix):
    entry = next(la for la in payload["layers"] if la["name"].startswith(name_prefix))
    return entry["features"]["features"]


class PayloadTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_app()

    def prepare(self, project, **kw):
        options = open_map.OpenOptions(title=kw.pop("title", "T"), **kw)
        return open_map.prepare_open(options, project)

    def test_claim_roles_and_property_whitelist(self):
        project, _ = claims_project()
        payload, body = self.prepare(project)
        self.assertEqual([(la["role"], la["name"][:8]) for la in payload["layers"]],
                         [("subject", "Subject "), ("neighbour", "Neighbou")])
        self.assertEqual(payload["province"], "bc")
        self.assertEqual(payload["holder"], SUBJECT_HOLDER)
        self.assertEqual(json.loads(body), payload)
        allowed = set(open_map.CLAIM_PROPS)
        for la in payload["layers"]:
            for feat in la["features"]["features"]:
                self.assertEqual(feat["type"], "Feature")
                self.assertTrue(set(feat["properties"]) <= allowed, feat["properties"])
                self.assertTrue(feat["geometry"]["type"].endswith("Polygon"))
        first = feats_of(payload, "Subject")[0]["properties"]
        self.assertEqual(first, {"claim_id": "1001", "holder": SUBJECT_HOLDER, "claim_name": "Claim 1001",
                                 "hectares": 100.0, "good_to_date": "2026-12-31", "title_type": "Mineral"})
        for la in payload["layers"]:
            for feat in la["features"]["features"]:
                self.assertRegex(feat["properties"]["good_to_date"], r"^\d{4}-\d{2}-\d{2}$")

    def test_all_features_sent_and_missing_properties_left_out(self):
        feats = [json.loads(json.dumps(f)) for f in helpers.FEATURES]
        del feats[1]["properties"]["title_type"]
        feats[1]["properties"]["good_to_date"] = None
        project, _ = claims_project(features=feats)
        payload, _ = self.prepare(project)
        self.assertEqual([len(la["features"]["features"]) for la in payload["layers"]], [3, 3])
        second = feats_of(payload, "Subject")[1]["properties"]
        self.assertNotIn("title_type", second)
        self.assertNotIn("good_to_date", second)
        self.assertEqual(second["claim_id"], "1002")

    def test_neighbours_can_be_left_out(self):
        project, _ = claims_project()
        payload, _ = self.prepare(project, include_neighbours=False)
        self.assertEqual([la["role"] for la in payload["layers"]], ["subject"])

    def test_extent_layer_is_a_neighbour_role_and_province_is_read_from_claims(self):
        feats = [json.loads(json.dumps(f)) for f in helpers.FEATURES]
        for f in feats:
            f["properties"]["role"] = "extent"
            f["properties"]["province"] = "ON"
        project, _ = claims_project(features=feats)
        payload, _ = self.prepare(project, include_neighbours=False)  # no subject: nothing is left out
        self.assertEqual([la["role"] for la in payload["layers"]], ["neighbour"])
        self.assertEqual(payload["province"], "on")
        self.assertNotIn("holder", payload)

    def test_hidden_layers_are_not_sent(self):
        project, result = claims_project()
        project.layerTreeRoot().findLayer(result.neighbour_layer.id()).setItemVisibilityChecked(False)
        payload, _ = self.prepare(project)
        self.assertEqual([la["role"] for la in payload["layers"]], ["subject"])

    def test_other_layers_point_line_polygon_and_six_decimals(self):
        project, _ = claims_project()
        lon, lat = -127.987654321, 56.012345678
        fields = [("name", "string"), ("n", "int"), ("ratio", "double"), ("ok", "bool"), ("when", "date"), ("gap", "string")]
        pt = add_layer(project, "Point?crs=EPSG:3857", "Samples", [QgsGeometry.fromPointXY(merc(lon, lat))],
                       [["S-1", 7, 1.5, True, QDate(2026, 3, 4), None]], fields)
        line = add_layer(project, "LineString?crs=EPSG:4326", "Roads",
                         [QgsGeometry.fromPolylineXY([QgsPointXY(lon, lat), QgsPointXY(lon + 0.0123456789, lat + 0.01)])])
        poly = add_layer(project, "Polygon?crs=EPSG:4326", "Areas", [QgsGeometry.fromWkt(
            "Polygon((-127.9 56.0, -127.89 56.0, -127.89 56.0123456789, -127.9 56.0))")])
        payload, _ = self.prepare(project, layer_ids=[pt.id(), line.id(), poly.id()])
        others = [la for la in payload["layers"] if la["role"] == "other"]
        self.assertEqual(len(others), 3)
        by_name = {la["name"]: la["features"]["features"][0] for la in others}
        self.assertEqual(by_name["Samples"]["geometry"]["type"], "Point")
        self.assertEqual(by_name["Roads"]["geometry"]["type"], "LineString")
        self.assertEqual(by_name["Areas"]["geometry"]["type"], "Polygon")
        sample = by_name["Samples"]
        self.assertAlmostEqual(sample["geometry"]["coordinates"][0], lon, places=5)
        self.assertAlmostEqual(sample["geometry"]["coordinates"][1], lat, places=5)
        self.assertEqual(sample["properties"], {"name": "S-1", "n": 7, "ratio": 1.5, "ok": True, "when": "2026-03-04"})
        self.assertIs(sample["properties"]["ok"], True)
        for la in others:
            for feat in la["features"]["features"]:
                self.assertLessEqual(decimals(feat["geometry"]["coordinates"]), 6)
        self.assertEqual(by_name["Roads"]["properties"], {})
        # features are in WGS84 whatever the layer CRS
        self.assertTrue(-180 <= sample["geometry"]["coordinates"][0] <= 180)

    def test_other_layer_attributes_capped_at_16_and_plain(self):
        project, _ = claims_project()
        fields = [("f%02d" % i, "string") for i in range(20)]
        layer = add_layer(project, "Point?crs=EPSG:4326", "Wide", [QgsGeometry.fromPointXY(QgsPointXY(-128, 56))],
                          [["v%d" % i for i in range(20)]], fields)
        payload, _ = self.prepare(project, layer_ids=[layer.id()])
        props = feats_of(payload, "Wide")[0]["properties"]
        self.assertEqual(len(props), 16)
        self.assertEqual(list(props)[:2], ["f00", "f01"])
        self.assertTrue(all(isinstance(v, (str, int, float, bool)) for v in props.values()))

    def test_only_ticked_other_layers_are_sent(self):
        project, _ = claims_project()
        a = add_layer(project, "Point?crs=EPSG:4326", "A", [QgsGeometry.fromPointXY(QgsPointXY(-128, 56))])
        add_layer(project, "Point?crs=EPSG:4326", "B", [QgsGeometry.fromPointXY(QgsPointXY(-128, 56))])
        payload, _ = self.prepare(project, layer_ids=[a.id()])
        self.assertEqual([la["name"] for la in payload["layers"] if la["role"] == "other"], ["A"])

    def test_title_trimmed_to_160_and_defaulted(self):
        project, _ = claims_project()
        self.assertEqual(len(self.prepare(project, title="x" * 300)[0]["title"]), 160)
        self.assertEqual(self.prepare(project, title="  ")[0]["title"], "Mineral Claims")

    def test_limit_features_per_layer(self):
        project, _ = claims_project(neighbours=False)
        geoms = [QgsGeometry.fromPointXY(QgsPointXY(-128 + i * 1e-5, 56)) for i in range(open_map.MAX_FEATURES_PER_LAYER + 1)]
        big = add_layer(project, "Point?crs=EPSG:4326", "Big", geoms)
        with self.assertRaises(open_map.OpenMapError) as ctx:
            self.prepare(project, layer_ids=[big.id()])
        self.assertIn("Big", str(ctx.exception))
        self.assertIn("5000", str(ctx.exception))

    def test_limit_other_layers(self):
        project, _ = claims_project()
        ids = [add_layer(project, "Point?crs=EPSG:4326", "L%d" % i, [QgsGeometry.fromPointXY(QgsPointXY(-128, 56))]).id()
               for i in range(open_map.MAX_OTHER_LAYERS + 1)]
        with self.assertRaises(open_map.OpenMapError) as ctx:
            self.prepare(project, layer_ids=ids)
        self.assertIn("6", str(ctx.exception))
        self.prepare(project, layer_ids=ids[:6])  # exactly six is fine

    def test_limit_total_layers_and_body_size(self):
        entry = {"name": "x", "role": "neighbour", "features": {"type": "FeatureCollection", "features": []}}
        with self.assertRaises(open_map.OpenMapError) as ctx:
            open_map.build_open_payload("T", [entry] * 25, [], "bc")
        self.assertIn("24", str(ctx.exception))
        with self.assertRaises(open_map.OpenMapError):
            open_map.build_open_payload("T", [], [], "bc")
        project, _ = claims_project()
        with mock.patch.object(open_map, "MAX_BODY_BYTES", 500):
            with self.assertRaises(open_map.OpenMapError) as ctx:
                self.prepare(project)
        self.assertIn("too large", str(ctx.exception))
        self.assertEqual(open_map.MAX_BODY_BYTES, 3_500_000)

    def test_non_polygon_claim_layer_is_skipped(self):
        project, result = claims_project(neighbours=False)
        pts = add_layer(project, "Point?crs=EPSG:4326&field=x:string", "Pts", [QgsGeometry.fromPointXY(QgsPointXY(-128, 56))])
        pts.setCustomProperty(layers.ROLE_PROP, "neighbour")
        payload, _ = self.prepare(project)
        self.assertEqual([la["role"] for la in payload["layers"]], ["subject"])


class WatchSelectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_app()

    def test_subject_layers_first(self):
        project, _ = claims_project()
        sel = open_map.watch_selection(project)
        self.assertEqual(sel.ids, ["1001", "1002", "1003"])
        self.assertEqual(sel.provinces, ["bc"])
        self.assertEqual(sel.holder, SUBJECT_HOLDER)

    def test_all_layers_when_no_subject(self):
        feats = [json.loads(json.dumps(f)) for f in helpers.FEATURES]
        for f in feats:
            f["properties"]["role"] = "extent"
        project, _ = claims_project(features=feats)
        sel = open_map.watch_selection(project)
        self.assertEqual(sel.ids, ["1001", "1002", "1003", "2001", "2002", "3001"])
        self.assertEqual(sel.holder, "")  # several holders

    def test_dedupes_and_skips_empty_and_hidden_layers_still_count(self):
        feats = [json.loads(json.dumps(f)) for f in helpers.FEATURES if f["properties"]["role"] == "subject"]
        feats[1]["properties"]["claim_id"] = "1001"
        feats[2]["properties"]["claim_id"] = ""
        project, result = claims_project(features=feats)
        project.layerTreeRoot().findLayer(result.subject_layer.id()).setItemVisibilityChecked(False)
        self.assertEqual(open_map.watch_selection(project).ids, ["1001"])

    def test_no_claims_loaded(self):
        project = QgsProject()
        add_layer(project, "Point?crs=EPSG:4326&field=claim_id:string", "Mine", [QgsGeometry.fromPointXY(QgsPointXY(1, 1))],
                  [["99"]])
        self.assertEqual(open_map.watch_selection(project).ids, [])

    def test_province_collected(self):
        feats = [json.loads(json.dumps(f)) for f in helpers.FEATURES]
        for f in feats:
            f["properties"]["province"] = "ON"
        project, _ = claims_project(features=feats)
        self.assertEqual(open_map.watch_selection(project).provinces, ["on"])


class TaskTests(ApiTestCase, unittest.TestCase):
    def body(self, title="Map"):
        project, _ = claims_project()
        return open_map.prepare_open(open_map.OpenOptions(title=title), project)[1]

    def test_open_success(self):
        api.set_api_key(FREE_KEY)
        task = run_task(api.OpenTask(self.body()))
        self.assertIsNone(task.error)
        data = task.result_data
        self.assertEqual((data["claims"], data["neighbours"], data["layers"]), (3, 3, 0))
        self.assertTrue(data["editor_url"].startswith("https://example.com/?project="))
        self.assertEqual(data["warnings"], [])
        post = [r for r in self.server.requests if r["method"] == "POST"][0]
        self.assertEqual(post["path"], "/api/qgis/v1/open")
        self.assertEqual(post["headers"]["authorization"], "Bearer " + FREE_KEY)
        self.assertEqual(post["headers"]["content-type"], "application/json")
        self.assertIn("x-em-install", post["headers"])
        self.assertEqual(json.loads(post["body"])["province"], "bc")

    def test_open_warnings_returned(self):
        api.set_api_key(FREE_KEY)
        task = run_task(api.OpenTask(self.body("WARN")))
        self.assertEqual(task.result_data["warnings"], ["Neighbouring claims were left out."])

    def test_open_errors_show_server_message(self):
        cases = [
            ("LIMIT", 402, "PROJECT_LIMIT", "Your plan's saved maps are all in use."),
            ("COMPLEX", 413, "MAP_TOO_COMPLEX", "These layers are too large for one map."),
            ("SLOW", 429, "RATE_LIMITED", "Too many maps sent this hour."),
        ]
        api.set_api_key(FREE_KEY)
        for title, status, code, message in cases:
            task = run_task(api.OpenTask(self.body(title)))
            self.assertEqual((task.error.status, task.error.code, task.error.message), (status, code, message))
            self.assertIsNone(task.result_data)

    def test_open_bad_key_and_empty_layers(self):
        api.set_api_key("em_live_wrong")
        task = run_task(api.OpenTask(self.body()))
        self.assertTrue(task.error.is_auth)
        api.set_api_key(FREE_KEY)
        task = run_task(api.OpenTask(b'{"province":"bc","title":"x","layers":[]}'))
        self.assertEqual((task.error.status, task.error.code), (400, "INVALID_REQUEST"))

    def test_open_response_without_a_web_link_is_rejected(self):
        for bad in ({}, {"editor_url": "file:///etc/passwd"}, {"editor_url": "javascript:alert(1)"}):
            with self.assertRaises(api.ApiError):
                api.parse_open_response(bad)
        self.assertTrue(api.is_web_url("https://www.explorationmaps.com/?project=1"))
        self.assertFalse(api.is_web_url(""))

    def test_watch_success_free_over_limit(self):
        api.set_api_key(FREE_KEY)
        task = run_task(api.WatchTask("bc", ["1", "2", "3", "4", "5"]))
        self.assertIsNone(task.error)
        data = task.result_data
        self.assertEqual((data["added"], data["over_limit"], data["plan_limit"]), (3, 2, 3))
        self.assertIn("2 not added", data["message"])
        post = [r for r in self.server.requests if r["method"] == "POST"][0]
        self.assertEqual(post["path"], "/api/qgis/v1/watch")
        self.assertEqual(post["headers"]["authorization"], "Bearer " + FREE_KEY)
        self.assertEqual(json.loads(post["body"]), {"province": "bc", "claim_ids": ["1", "2", "3", "4", "5"]})

    def test_watch_pro_has_room(self):
        api.set_api_key(PRO_KEY)
        task = run_task(api.WatchTask("bc", ["1", "2", "3", "4", "5"]))
        self.assertEqual((task.result_data["added"], task.result_data["over_limit"]), (5, 0))

    def test_watch_errors(self):
        api.set_api_key(FREE_KEY)
        task = run_task(api.WatchTask("on", ["1"]))
        self.assertEqual((task.error.status, task.error.code), (400, "PROVINCE_UNSUPPORTED"))
        self.assertEqual(task.error.message, "Claim alerts cover British Columbia only for now.")
        task = run_task(api.WatchTask("bc", ["DOWN"]))
        self.assertEqual((task.error.status, task.error.code), (503, "UNAVAILABLE"))
        api.set_api_key("em_live_wrong")
        self.assertTrue(run_task(api.WatchTask("bc", ["1"])).error.is_auth)

    def test_watch_message_is_filled_in_when_missing(self):
        data = api.parse_watch_response({"added": 2, "already_watching": 1})
        self.assertIn("2", data["message"])
        with self.assertRaises(api.ApiError):
            api.parse_watch_response({"nope": 1})


class FakeServices:
    """Stands in for QDesktopServices: records the links opened."""

    def __init__(self, result=True):
        self.opened = []
        self.result = result

    def openUrl(self, url):  # noqa: N802
        self.opened.append(url.toString())
        return self.result


class PluginFlowTests(ApiTestCase, unittest.TestCase):
    def setUp(self):
        super().setUp()
        import explorationmaps
        from explorationmaps import plugin as plugin_module

        QgsProject.instance().clear()
        self.iface = StubIface()
        self.plugin = explorationmaps.classFactory(self.iface)
        self.plugin.initGui()
        self.services = FakeServices()
        patcher = mock.patch.object(plugin_module, "QDesktopServices", self.services)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.boxes = []
        self.click = None  # button text to "click" in the next box

        def exec_box(box):
            buttons = {b.text().replace("&", ""): b for b in box.buttons()}
            self.boxes.append({"title": box.windowTitle(), "text": box.text(), "buttons": list(buttons)})
            return buttons.get(self.click) if self.click else None

        self.plugin._exec_box = exec_box

    def tearDown(self):
        wait_for(lambda: not self.plugin._tasks, 5)
        self.plugin.unload()
        QgsProject.instance().clear()

    def load_claims(self, **kw):
        result = layers.build_layers(collection(), title="Goliath Resources Limited", holder=SUBJECT_HOLDER)
        layers.add_to_project(result)
        self.plugin.last_context = {"title": "Goliath Resources Limited", "province": "bc", "province_label": "British Columbia"}
        return result

    def messages(self):
        return [m for m in self.iface.messageBar().messages if m[0] == "message"]

    def posts(self):
        return [r for r in self.server.requests if r["method"] == "POST"]

    # ---- shared sign-in prompt -------------------------------------------
    def test_sign_in_prompt_is_shared_and_blocks_calls(self):
        opened_settings = []
        self.plugin.open_settings = lambda: opened_settings.append(1)
        self.click = "Open Settings"
        for call, action in ((self.plugin.open_in_explorationmaps, "Opening a map in ExplorationMaps"),
                             (self.plugin.watch_claims, "Watching claims"),
                             (self.plugin.export_figure, "Exporting a figure")):
            self.boxes.clear()
            call()
            box = self.boxes[0]
            self.assertEqual(box["title"], "Sign in needed")
            self.assertEqual(box["text"], "%s needs a free ExplorationMaps account.\nLoading claims does not need one." % action)
            self.assertEqual(sorted(box["buttons"]), ["Cancel", "Open Settings"])
        self.assertEqual(len(opened_settings), 3)
        self.assertEqual(self.posts(), [])

    def test_sign_in_prompt_cancel_does_not_open_settings(self):
        self.plugin.open_settings = lambda: self.fail("settings opened")
        self.click = "Cancel"
        self.plugin.watch_claims()

    # ---- open --------------------------------------------------------------
    def test_open_without_visible_vector_layers_warns(self):
        api.set_api_key(FREE_KEY)
        self.plugin.open_in_explorationmaps()
        self.assertIn("no visible vector layers", self.messages()[-1][2])
        self.assertEqual(self.posts(), [])

    def test_open_flow_success_opens_browser_and_reports(self):
        api.set_api_key(FREE_KEY)
        self.load_claims()
        task = self.plugin.send_open(open_map.OpenOptions(title="WARN"))
        self.assertTrue(wait_for(lambda: not self.plugin._tasks))
        self.assertEqual(self.services.opened, ["https://example.com/?project=proj-1&utm_source=qgis"])
        success = [m for m in self.messages() if m[3] == Qgis.MessageLevel.Success][-1]
        self.assertIn("Map saved to your ExplorationMaps account. Opening it in your browser.", success[2])
        self.assertIn("Neighbouring claims were left out.", success[2])
        self.assertIn("Map saved", self.plugin.dock.status.text())
        self.assertIsNotNone(task)

    def test_open_flow_browser_failure_shows_link_in_status(self):
        api.set_api_key(FREE_KEY)
        self.load_claims()
        self.services.result = False
        self.plugin.send_open(open_map.OpenOptions(title="T"))
        self.assertTrue(wait_for(lambda: "https://example.com/?project=proj-1" in self.plugin.dock.status.text()))

    def test_open_flow_server_error_shows_server_message(self):
        api.set_api_key(FREE_KEY)
        self.load_claims()
        self.plugin.send_open(open_map.OpenOptions(title="LIMIT"))
        self.assertTrue(wait_for(lambda: any("saved maps are all in use" in str(m[2]) for m in self.messages())))
        self.assertEqual(self.services.opened, [])
        self.assertIn("saved maps are all in use", self.plugin.dock.status.text())

    def test_open_flow_precheck_error_makes_no_request(self):
        api.set_api_key(FREE_KEY)
        self.load_claims()
        with mock.patch.object(open_map, "MAX_BODY_BYTES", 100):
            self.plugin.send_open(open_map.OpenOptions(title="T"))
        self.assertEqual(self.posts(), [])
        self.assertIn("too large", self.messages()[-1][2])

    # ---- watch -------------------------------------------------------------
    def test_watch_flow_confirm_then_result_box_with_buttons(self):
        api.set_api_key(FREE_KEY)
        self.load_claims()
        self.click = "OK"
        self.plugin.watch_claims()
        confirm = self.boxes[0]
        self.assertEqual(confirm["text"], "Watch 3 claims for %s?\nExplorationMaps emails you before their good-to dates. "
                                          "Free accounts watch 3 claims; Pro watches 50." % SUBJECT_HOLDER)
        self.assertTrue(wait_for(lambda: len(self.boxes) == 2))
        result = self.boxes[1]
        self.assertEqual(result["text"], "Watching 3 more claims.")
        self.assertIn("Manage alerts", result["buttons"])
        self.assertNotIn("Upgrade", result["buttons"])
        body = json.loads(self.posts()[0]["body"])
        self.assertEqual(body, {"province": "bc", "claim_ids": ["1001", "1002", "1003"]})

    def test_watch_flow_over_limit_has_upgrade_and_buttons_open_links(self):
        api.set_api_key(FREE_KEY)
        feats = [_f for _f in helpers.FEATURES if _f["properties"]["role"] == "subject"]
        extra = json.loads(json.dumps(feats[0]))
        extra["properties"]["claim_id"] = "1004"
        result = layers.build_layers(collection(feats + [extra]), title="G", holder=SUBJECT_HOLDER)
        layers.add_to_project(result)
        self.click = "OK"
        self.plugin.watch_claims()
        self.assertTrue(wait_for(lambda: len(self.boxes) == 2))
        self.assertIn("Upgrade", self.boxes[1]["buttons"])
        self.assertIn("1 not added", self.boxes[1]["text"])
        # a later result box: click Upgrade, then Manage alerts
        data = {"message": "m", "over_limit": 2, "manage_url": "https://example.com/m", "upgrade_url": "https://example.com/u"}
        task = mock.Mock(error=None, result_data=data)
        self.click = "Upgrade"
        self.plugin._on_watched(task)
        self.click = "Manage alerts"
        self.plugin._on_watched(task)
        self.click = None
        self.plugin._on_watched(task)
        self.assertEqual(self.services.opened, ["https://example.com/u", "https://example.com/m"])

    def test_watch_without_claims_warns(self):
        api.set_api_key(FREE_KEY)
        self.plugin.watch_claims()
        self.assertEqual(self.messages()[-1][2], "Load claims first.")
        self.assertEqual((self.boxes, self.posts()), ([], []))

    def test_watch_non_bc_does_not_call_server(self):
        api.set_api_key(FREE_KEY)
        feats = [json.loads(json.dumps(f)) for f in helpers.FEATURES]
        for f in feats:
            f["properties"]["province"] = "ON"
        layers.add_to_project(layers.build_layers(collection(feats), title="G", holder=SUBJECT_HOLDER))
        self.plugin.watch_claims()
        self.assertEqual(self.messages()[-1][2], "Claim alerts cover British Columbia only for now.")
        self.assertEqual((self.boxes, self.posts()), ([], []))

    def test_watch_more_than_1000_asks_for_smaller_set(self):
        api.set_api_key(FREE_KEY)
        self.load_claims()
        with mock.patch.object(open_map, "MAX_WATCH_CLAIMS", 2):
            self.plugin.watch_claims()
        self.assertIn("smaller set", self.messages()[-1][2])
        self.assertEqual((self.boxes, self.posts()), ([], []))

    def test_watch_cancel_in_confirm_sends_nothing(self):
        api.set_api_key(FREE_KEY)
        self.load_claims()
        self.click = "Cancel"
        self.plugin.watch_claims()
        self.assertEqual(self.posts(), [])

    def test_watch_error_shows_server_message(self):
        api.set_api_key("em_live_wrong")
        self.load_claims()
        self.click = "OK"
        self.plugin.watch_claims()
        self.assertTrue(wait_for(lambda: any("needs your account" in str(m[2]) for m in self.messages())))

    def test_dock_buttons_always_enabled_and_wired(self):
        self.assertTrue(self.plugin.dock.open_btn.isEnabled())
        self.assertTrue(self.plugin.dock.watch_btn.isEnabled())
        self.assertEqual(self.plugin.dock.open_btn.text(), "Open in ExplorationMaps")
        self.assertEqual(self.plugin.dock.watch_btn.text(), "Watch claims")


class OpenDialogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_app()

    def make(self, n_other, claims=True, neighbours=True):
        from explorationmaps.open_dialog import OpenDialog

        project = QgsProject()
        if claims:
            project, _ = claims_project(neighbours=neighbours)
        for i in range(n_other):
            add_layer(project, "Point?crs=EPSG:4326", "L%d" % i, [QgsGeometry.fromPointXY(QgsPointXY(-128, 56))])
        return OpenDialog(project, "My title")

    def test_defaults_first_six_checked(self):
        dlg = self.make(8)
        states = [dlg.layer_list.item(i).checkState() for i in range(8)]
        from qgis.PyQt.QtCore import Qt

        self.assertEqual(states, [Qt.CheckState.Checked] * 6 + [Qt.CheckState.Unchecked] * 2)
        self.assertEqual(len(dlg.options().layer_ids), 6)
        self.assertTrue(dlg.ok_button.isEnabled())
        self.assertEqual(dlg.title_edit.text(), "My title")
        self.assertTrue(dlg.options().include_neighbours)

    def test_seven_checked_disables_ok_with_message(self):
        from qgis.PyQt.QtCore import Qt

        dlg = self.make(8)
        dlg.layer_list.item(6).setCheckState(Qt.CheckState.Checked)
        self.assertFalse(dlg.ok_button.isEnabled())
        self.assertIn("6 or fewer", dlg.hint.text())
        dlg.layer_list.item(0).setCheckState(Qt.CheckState.Unchecked)
        self.assertTrue(dlg.ok_button.isEnabled())
        self.assertEqual(dlg.hint.text(), "")

    def test_neighbour_checkbox_only_with_subject_and_neighbour(self):
        with_both = self.make(0, neighbours=True)
        subject_only = self.make(0, neighbours=False)
        self.assertFalse(subject_only.neighbours_check.isVisibleTo(subject_only))
        self.assertTrue(with_both.neighbours_check.isVisibleTo(with_both))
        with_both.neighbours_check.setChecked(False)
        self.assertFalse(with_both.options().include_neighbours)

    def test_nothing_to_send_disables_ok(self):
        dlg = self.make(2, claims=False)
        self.assertTrue(dlg.ok_button.isEnabled())
        from qgis.PyQt.QtCore import Qt

        for i in range(2):
            dlg.layer_list.item(i).setCheckState(Qt.CheckState.Unchecked)
        self.assertFalse(dlg.ok_button.isEnabled())
        self.assertIn("at least one", dlg.hint.text())

    def test_note_text(self):
        from explorationmaps.open_dialog import NOTE

        self.assertEqual(NOTE, "Saves a map in your ExplorationMaps account and opens it in your browser for styling.")


if __name__ == "__main__":
    unittest.main()
