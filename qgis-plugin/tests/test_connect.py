# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

import json
import socket
import threading
import unittest
from urllib.parse import parse_qs, urlparse

from helpers import CONNECT_CODE, CONNECT_KEY, ApiTestCase, get_app, run_task, wait_for

from explorationmaps import api, connect


class PkceAndUrlTests(unittest.TestCase):
    def test_challenge_matches_rfc7636_vector(self):
        verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        self.assertEqual(connect.make_challenge(verifier), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")

    def test_generated_values(self):
        v = connect.make_verifier()
        self.assertGreaterEqual(len(v), 43)
        self.assertNotIn("=", connect.make_challenge(v))
        self.assertNotEqual(connect.make_state(), connect.make_state())

    def test_connect_url_has_all_params(self):
        url = connect.build_connect_url("https://x.test/", 5123, "st", "ch", "inst-id", "0.2.0")
        parsed = urlparse(url)
        self.assertEqual((parsed.scheme, parsed.netloc, parsed.path), ("https", "x.test", "/connect/qgis"))
        q = {k: v[0] for k, v in parse_qs(parsed.query).items()}
        self.assertEqual(q, {"port": "5123", "state": "st", "challenge": "ch", "install": "inst-id", "v": "0.2.0"})


class RequestParsingTests(unittest.TestCase):
    STATE = "abc123state"

    def ev(self, line):
        return connect.evaluate_request(line, self.STATE)

    def test_success(self):
        outcome, resp, value = self.ev(b"GET /callback?code=abc&state=abc123state HTTP/1.1")
        self.assertEqual((outcome, value), (connect.OUTCOME_CODE, "abc"))
        self.assertTrue(resp.startswith(b"HTTP/1.1 200 OK\r\n"))
        self.assertIn(b"signed in. You can close this tab and return to QGIS.", resp)

    def test_denied(self):
        outcome, resp, value = self.ev(b"GET /callback?error=denied&state=abc123state HTTP/1.1")
        self.assertEqual(outcome, connect.OUTCOME_ERROR)
        self.assertIn("cancelled", value)
        self.assertTrue(resp.startswith(b"HTTP/1.1 200"))

    def test_wrong_state_is_rejected_and_ignored(self):
        outcome, resp, value = self.ev(b"GET /callback?code=abc&state=nope HTTP/1.1")
        self.assertEqual((outcome, value), (connect.OUTCOME_IGNORE, None))
        self.assertTrue(resp.startswith(b"HTTP/1.1 400"))
        outcome, resp, _ = self.ev(b"GET /callback?code=abc HTTP/1.1")
        self.assertEqual(outcome, connect.OUTCOME_IGNORE)

    def test_favicon_is_404_and_ignored(self):
        outcome, resp, _ = self.ev(b"GET /favicon.ico HTTP/1.1")
        self.assertEqual(outcome, connect.OUTCOME_IGNORE)
        self.assertTrue(resp.startswith(b"HTTP/1.1 404"))

    def test_garbage_and_missing_code(self):
        self.assertEqual(self.ev(b"hello")[0], connect.OUTCOME_IGNORE)
        self.assertEqual(self.ev(b"GET /callback?state=abc123state HTTP/1.1")[0], connect.OUTCOME_IGNORE)

    def test_response_is_well_formed(self):
        resp = connect.build_response(200, "<b>hi</b>")
        head, _, body = resp.partition(b"\r\n\r\n")
        lines = head.decode().split("\r\n")
        headers = dict(line.split(": ", 1) for line in lines[1:])
        self.assertEqual(headers["Content-Type"], "text/html; charset=utf-8")
        self.assertEqual(headers["Connection"], "close")
        self.assertEqual(int(headers["Content-Length"]), len(body))
        self.assertNotIn(b"<b>hi</b>", body)  # escaped


def _http_get(port, target, out):
    with socket.create_connection(("127.0.0.1", port), timeout=10) as s:
        s.sendall(("GET %s HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n" % target).encode())
        chunks = []
        while True:
            data = s.recv(4096)
            if not data:
                break
            chunks.append(data)
    out.append(b"".join(chunks))


def fetch(port, target):
    """GET from a thread while the Qt event loop is pumped; returns raw response."""
    out = []
    t = threading.Thread(target=_http_get, args=(port, target, out), daemon=True)
    t.start()
    assert wait_for(lambda: bool(out), 10), "no response"
    t.join(5)
    return out[0]


class ListenerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        get_app()

    def test_end_to_end_success(self):
        listener = connect.ConnectListener("st1")
        got, failed = [], []
        listener.succeeded.connect(got.append)
        listener.failed.connect(failed.append)
        port = listener.start()
        self.assertGreater(port, 0)
        # junk requests do not end the flow
        self.assertTrue(fetch(port, "/favicon.ico").startswith(b"HTTP/1.1 404"))
        self.assertTrue(fetch(port, "/callback?code=zzz&state=wrong").startswith(b"HTTP/1.1 400"))
        self.assertEqual(got, [])
        self.assertTrue(listener.is_listening())
        raw = fetch(port, "/callback?code=abc&state=st1")
        self.assertTrue(wait_for(lambda: bool(got)))
        self.assertEqual(got, ["abc"])
        self.assertEqual(failed, [])
        head, _, body = raw.partition(b"\r\n\r\n")
        self.assertTrue(head.startswith(b"HTTP/1.1 200 OK"))
        self.assertIn(b"Content-Length: %d" % len(body), head)
        self.assertIn(b"signed in", body)
        self.assertFalse(listener.is_listening())

    def test_denied_emits_failed(self):
        listener = connect.ConnectListener("st2")
        got, failed = [], []
        listener.succeeded.connect(got.append)
        listener.failed.connect(failed.append)
        port = listener.start()
        fetch(port, "/callback?error=denied&state=st2")
        self.assertTrue(wait_for(lambda: bool(failed)))
        self.assertEqual(got, [])
        self.assertFalse(listener.is_listening())

    def test_binds_loopback_only(self):
        listener = connect.ConnectListener("st3")
        port = listener.start()
        try:
            self.assertEqual(listener._server.serverAddress().toString(), "127.0.0.1")
            self.assertGreater(port, 0)
        finally:
            listener.stop()

    def test_timeout_and_cancel(self):
        listener = connect.ConnectListener("st4", timeout_ms=50)
        failed = []
        listener.failed.connect(failed.append)
        listener.start()
        self.assertTrue(wait_for(lambda: bool(failed)))
        self.assertIn("Timed out", failed[0])
        self.assertFalse(listener.is_listening())
        other = connect.ConnectListener("st5")
        other.start()
        other.cancel()
        self.assertFalse(other.is_listening())
        other.stop()  # idempotent


class ExchangeTests(ApiTestCase, unittest.TestCase):
    def test_exchange_success(self):
        t = run_task(api.ConnectTask(CONNECT_CODE, "verifier-value"))
        self.assertIsNone(t.error)
        self.assertEqual(t.result_data["api_key"], CONNECT_KEY)
        req = self.server.requests[-1]
        self.assertEqual(req["method"], "POST")
        self.assertEqual(req["path"], "/api/qgis/v1/connect")
        self.assertEqual(json.loads(req["body"]), {"code": CONNECT_CODE, "verifier": "verifier-value"})
        self.assertNotIn("authorization", req["headers"])
        self.assertEqual(req["headers"]["x-em-install"], api.install_id())
        self.assertEqual(req["headers"]["x-em-plugin"], api.plugin_version())
        self.assertIn("free plan", api.key_summary(t.result_data))

    def test_exchange_errors_show_server_message(self):
        t = run_task(api.ConnectTask("expired", "v"))
        self.assertEqual(t.error.code, "CODE_EXPIRED")
        self.assertIn("expired", t.error.message)

    def test_dialog_sign_in_flow(self):
        from qgis.core import QgsApplication
        from explorationmaps import settings_dialog

        opened = []

        class FakeDesktop:
            @staticmethod
            def openUrl(url):  # noqa: N802
                opened.append(url.toString())
                return True

        keep = []

        def runner(task, status):
            keep.append(task)  # the plugin keeps running tasks referenced
            QgsApplication.taskManager().addTask(task)

        real = settings_dialog.QDesktopServices
        settings_dialog.QDesktopServices = FakeDesktop
        try:
            dlg = settings_dialog.SettingsDialog(runner)
            dlg.signin_btn.click()
            self.assertEqual(dlg.signin_btn.text(), "Cancel")
            self.assertIn("Waiting for you to approve", dlg.status.text())
            q = {k: v[0] for k, v in parse_qs(urlparse(opened[0]).query).items()}
            self.assertTrue(opened[0].startswith(api.api_base() + "/connect/qgis?"))
            self.assertEqual(connect.make_challenge(dlg._verifier), q["challenge"])
            fetch(int(q["port"]), "/callback?code=%s&state=%s" % (CONNECT_CODE, q["state"]))
            wait_for(lambda: dlg.status.text().startswith("Signed in"))
            self.assertTrue(dlg.status.text().startswith("Signed in"), dlg.status.text())
            self.assertIn("free plan", dlg.status.text())
            self.assertEqual(api.get_api_key(), CONNECT_KEY)
            self.assertEqual(dlg.signin_btn.text(), "Sign in with browser")
            # cancel path
            dlg.signin_btn.click()
            port = int(parse_qs(urlparse(opened[1]).query)["port"][0])
            dlg.signin_btn.click()
            self.assertIsNone(dlg._listener)
            self.assertEqual(dlg.status.text(), "Sign-in cancelled.")
            with self.assertRaises(OSError):
                socket.create_connection(("127.0.0.1", port), timeout=2).close()
        finally:
            settings_dialog.QDesktopServices = real


if __name__ == "__main__":
    unittest.main()
