# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

import json
import os
import unittest

import helpers
from helpers import FREE_KEY, PRO_KEY, ApiTestCase, run_task

from explorationmaps import api


class HeaderAndUrlTests(ApiTestCase, unittest.TestCase):
    def test_base_precedence(self):
        from qgis.core import QgsSettings

        self.assertTrue(api.api_base().startswith("http://127.0.0.1"))  # env var
        saved = os.environ.pop("EXPLORATIONMAPS_API_BASE")
        try:
            self.assertEqual(api.api_base(), "https://www.explorationmaps.com")
            QgsSettings().setValue("explorationmaps/api_base", "http://example.test/")
            self.assertEqual(api.api_base(), "http://example.test")
        finally:
            os.environ["EXPLORATIONMAPS_API_BASE"] = saved

    def test_install_id_stable(self):
        a = api.install_id()
        self.assertEqual(a, api.install_id())
        self.assertEqual(len(a), 36)

    def test_build_url_skips_empty(self):
        url = api.build_url("/companies", {"q": "Goliath Resources", "province": "bc", "x": None, "y": ""}, base="http://h")
        self.assertEqual(url, "http://h/api/qgis/v1/companies?q=Goliath+Resources&province=bc")

    def test_claims_params(self):
        p = api.claims_params("bc", holder="H", ticker="GOT", neighbours=False)
        self.assertEqual(p["ticker"], "GOT")
        self.assertNotIn("holder", p)
        self.assertEqual(p["neighbours"], "0")
        b = api.claims_params("bc", holder="H", bbox=(-1, 2, 3, 4))
        self.assertEqual(b["bbox"], "-1.000000,2.000000,3.000000,4.000000")
        self.assertNotIn("holder", b)

    def test_headers_sent_on_every_request(self):
        api.set_api_key(FREE_KEY)
        task = run_task(api.SearchTask("goliath", "bc"))
        self.assertIsNone(task.error)
        h = self.server.requests[-1]["headers"]
        v = api.plugin_version()
        self.assertEqual(v, "0.2.0")
        # QgsNetworkAccessManager overwrites User-Agent with its own value, so the
        # identity is carried by the X-EM-* headers; check what we build instead.
        ua = api.build_headers()["User-Agent"]
        self.assertTrue(ua.startswith("ExplorationMaps-QGIS/0.2.0 (QGIS "), ua)
        self.assertIn("QGIS", h["user-agent"])
        self.assertEqual(h["x-em-plugin"], "0.2.0")
        self.assertEqual(h["x-em-qgis"], api.qgis_version())
        self.assertEqual(h["x-em-install"], api.install_id())
        self.assertEqual(h["authorization"], "Bearer " + FREE_KEY)

    def test_no_auth_header_without_key(self):
        run_task(api.SearchTask("goliath", "bc"))
        self.assertNotIn("authorization", self.server.requests[-1]["headers"])


class SearchTests(ApiTestCase, unittest.TestCase):
    def test_provinces_from_empty_query(self):
        task = run_task(api.SearchTask("", ""))
        self.assertIsNone(task.error)
        provs = task.result_data["provinces"]
        self.assertEqual([p["code"] for p in provs], ["bc", "on", "qc"])
        self.assertFalse(provs[2]["enabled"])
        self.assertEqual(task.result_data["results"], [])

    def test_company_results_parsed(self):
        task = run_task(api.SearchTask("Goliath Resources", "bc"))
        r = task.result_data["results"][0]
        self.assertEqual((r["name"], r["ticker"], r["holder"], r["claims"], r["kind"]),
                         ("Goliath Resources Limited", "GOT", "GOLIATH RESOURCES LTD", 3, "company"))
        self.assertIn("province=bc", self.server.requests[-1]["path"])

    def test_parse_companies_tolerates_junk(self):
        res, provs = api.parse_companies({"results": [{"foo": 1}, {"name": "X"}], "provinces": [{"nocode": 1}]})
        self.assertEqual([r["name"] for r in res], ["X"])
        self.assertEqual(provs, [])

    def test_non_json_server_error(self):
        task = run_task(api.SearchTask("boom", "bc"))
        self.assertEqual(task.error.status, 502)
        self.assertTrue(task.error.message)
        self.assertNotIn("Traceback", task.error.message)

    def test_no_network(self):
        saved = os.environ["EXPLORATIONMAPS_API_BASE"]
        os.environ["EXPLORATIONMAPS_API_BASE"] = "http://127.0.0.1:1"  # closed port
        try:
            task = run_task(api.SearchTask("x", "bc"))
        finally:
            os.environ["EXPLORATIONMAPS_API_BASE"] = saved
        self.assertEqual(task.error.code, "NETWORK")
        self.assertIn("internet", task.error.message)


class ClaimsTests(ApiTestCase, unittest.TestCase):
    def test_paged_load_merges_all_pages(self):
        params = api.claims_params("bc", holder="GOLIATH RESOURCES LTD", ticker="GOT")
        task = run_task(api.ClaimsTask(params, page_size=2))
        self.assertIsNone(task.error)
        fc = task.result_data
        self.assertEqual(len(fc["features"]), 6)
        pages = [r["path"] for r in self.server.requests if "/claims" in r["path"]]
        self.assertEqual(len(pages), 3)
        self.assertIn("page=3", pages[2])
        self.assertIn("ticker=GOT", pages[0])
        self.assertEqual(fc["meta"]["warnings"], ["Sample warning"])

    def test_not_found_and_disabled(self):
        t = run_task(api.ClaimsTask(api.claims_params("bc", holder="NOPE")))
        self.assertTrue(t.error.is_not_found)
        self.assertEqual(t.error.code, "NOT_FOUND")
        t = run_task(api.ClaimsTask(api.claims_params("qc", holder="X")))
        self.assertEqual(t.error.code, "PROVINCE_DISABLED")
        self.assertEqual(t.error.message, "Quebec is not available yet.")

    def test_extent_search_sends_bbox_only(self):
        t = run_task(api.ClaimsTask(api.claims_params("bc", bbox=(-128.1, 55.9, -127.9, 56.1))))
        self.assertIsNone(t.error)
        path = self.server.requests[0]["path"]
        self.assertIn("bbox=", path)
        self.assertNotIn("holder", path)
        self.assertNotIn("ticker", path)
        self.assertEqual({f["properties"]["role"] for f in t.result_data["features"]}, {"extent"})


class KeyTests(ApiTestCase, unittest.TestCase):
    def test_valid_free_and_pro(self):
        t = run_task(api.KeyTask(FREE_KEY))
        self.assertEqual(t.result_data["tier"], "free")
        self.assertIn("17 of 20 exports remaining", api.key_summary(t.result_data))
        t = run_task(api.KeyTask(PRO_KEY))
        self.assertEqual(t.result_data["tier"], "pro")

    def test_invalid_key(self):
        t = run_task(api.KeyTask("nope"))
        self.assertIsNotNone(t.error)
        self.assertTrue(t.error.is_auth)
        self.assertEqual(t.error.message, "Invalid API key.")

    def test_settings_dialog_validate_and_save(self):
        from helpers import wait_for
        from explorationmaps.settings_dialog import SettingsDialog

        started = []

        def runner(task, status):
            started.append(task)
            from qgis.core import QgsApplication
            QgsApplication.taskManager().addTask(task)

        dlg = SettingsDialog(runner)
        dlg.key_edit.setText("bad-key")
        dlg.validate_and_save()
        wait_for(lambda: "not accepted" in dlg.status.text())
        self.assertIn("not accepted", dlg.status.text())
        self.assertEqual(api.get_api_key(), "")  # not saved on failure
        dlg.key_edit.setText(FREE_KEY)
        dlg.validate_and_save()
        wait_for(lambda: dlg.status.text().startswith("Saved"))
        self.assertIn("free plan", dlg.status.text())
        self.assertEqual(api.get_api_key(), FREE_KEY)
        dlg.remove_key()
        self.assertEqual(api.get_api_key(), "")
        self.assertEqual(dlg.key_edit.text(), "")


if __name__ == "__main__":
    unittest.main()
