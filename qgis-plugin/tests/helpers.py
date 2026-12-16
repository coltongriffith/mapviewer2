# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Shared test helpers: QgsApplication bootstrap, mock API server, stub iface."""

import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
_TMP = tempfile.mkdtemp(prefix="emtest_")
os.environ["XDG_CONFIG_HOME"] = os.path.join(_TMP, "config")  # isolate QgsSettings
os.environ["QGIS_CUSTOM_CONFIG_PATH"] = os.path.join(_TMP, "profile")  # keeps symbology-style.db etc. out of the repo
os.environ.setdefault("NO_PROXY", "127.0.0.1,localhost")
os.environ.setdefault("no_proxy", "127.0.0.1,localhost")

TESTS_DIR = os.path.dirname(os.path.abspath(__file__))
PLUGIN_ROOT = os.path.dirname(TESTS_DIR)  # qgis-plugin/
if PLUGIN_ROOT not in sys.path:
    sys.path.insert(0, PLUGIN_ROOT)

from qgis.core import QgsApplication, QgsSettings  # noqa: E402
from qgis.gui import QgsMapCanvas, QgsMessageBar  # noqa: E402
from qgis.PyQt.QtCore import QCoreApplication  # noqa: E402
from qgis.PyQt.QtWidgets import QMainWindow  # noqa: E402

_app = None
FREE_KEY = "em_live_testfree0123456789"
PRO_KEY = "em_live_testpro0123456789"
CONNECT_KEY = "em_live_testconnect0123456"
CONNECT_CODE = "goodcode"
BRAND_KIT_HEADER = "My%20Brand%20Kit"
# 1x1 transparent PNG
PNG_BYTES = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d49444154789c63f8ffff3f0005fe02fea7c2b3a50000000049454e44ae426082"
)


def get_app():
    global _app
    if _app is None:
        QgsApplication.setOrganizationName("EMTest")
        QgsApplication.setApplicationName("EMTest")
        _app = QgsApplication([], True)
        QgsApplication.setPrefixPath("/usr", True)
        _app.initQgis()
    return _app


def wait_for(predicate, timeout=20.0):
    end = time.time() + timeout
    while time.time() < end:
        QCoreApplication.processEvents()
        if predicate():
            return True
        time.sleep(0.01)
    QCoreApplication.processEvents()
    return predicate()


def run_task(task, timeout=30.0):
    """Run an ApiTask through the QGIS task manager and wait for finished()."""
    done = []
    original = task.callback
    task.callback = lambda t: (original(t) if original else None, done.append(1))
    QgsApplication.taskManager().addTask(task)
    assert wait_for(lambda: bool(done), timeout), "task did not finish"
    return task


# --------------------------------------------------------------------------
# Fixtures
# --------------------------------------------------------------------------

def _poly(x, y, d=0.01):
    return {"type": "Polygon", "coordinates": [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]]}


def _feat(role, holder, cid, ha, x, y, expiry=False, geom=None):
    return {
        "type": "Feature",
        "geometry": geom or _poly(x, y),
        "properties": {
            "role": role, "holder": holder, "claim_id": cid, "claim_name": "Claim %s" % cid,
            "hectares": ha, "good_to_date": "2027-03-01" if not expiry else "2026-12-31",
            "expiry_flag": expiry, "days_to_expiry": 16 if expiry else 400, "province": "BC",
            "title_type": "Mineral", "source": "BC Mineral Titles Online",
        },
    }


SUBJECT_HOLDER = "GOLIATH RESOURCES LTD"
FEATURES = [
    _feat("subject", SUBJECT_HOLDER, "1001", 100.0, -128.00, 56.00, expiry=True),
    _feat("subject", SUBJECT_HOLDER, "1002", 300.0, -127.98, 56.00),
    _feat("subject", SUBJECT_HOLDER, "1003", 50.0, -127.96, 56.00),
    _feat("neighbour", "ALPHA CORP", "2001", 200.0, -128.00, 56.02),
    _feat("neighbour", "ALPHA CORP", "2002", 50.0, -127.98, 56.02),
    _feat("neighbour", "BETA INC", "3001", 80.0, -127.96, 56.02,
          geom={"type": "MultiPolygon", "coordinates": [_poly(-127.96, 56.02)["coordinates"]]}),
]
META = {
    "source": "BC Mineral Titles Online", "attribution": "Contains BC mineral titles data (Province of BC)",
    "licence_url": "https://example.com/licence", "disclaimer": "Informational only.",
    "retrieved_at": "2026-12-15T10:00:00Z", "truncated": False, "warnings": [],
}
PROVINCES = [
    {"code": "bc", "label": "British Columbia", "enabled": True, "source": "BC MTO", "attribution": "x"},
    {"code": "on", "label": "Ontario", "enabled": True, "source": "MLAS", "attribution": "x"},
    {"code": "qc", "label": "Quebec", "enabled": False, "source": "GESTIM", "attribution": "x"},
]


def error_body(code, message, retryable=False):
    return json.dumps({"error": {"code": code, "message": message, "retryable": retryable}}).encode()


class _Handler(BaseHTTPRequestHandler):
    server_version = "EMMock/1"

    def log_message(self, *a):  # silence
        pass

    def _send(self, status, body=b"", ctype="application/json", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _auth_tier(self):
        auth = self.headers.get("Authorization", "")
        if auth == "Bearer " + FREE_KEY:
            return "free"
        if auth == "Bearer " + PRO_KEY:
            return "pro"
        return None

    def _record(self, body=b""):
        self.server.requests.append({
            "method": self.command, "path": self.path, "headers": {k.lower(): v for k, v in self.headers.items()},
            "body": body,
        })

    def do_GET(self):
        self._record()
        url = urlparse(self.path)
        q = {k: v[0] for k, v in parse_qs(url.query).items()}
        if url.path == "/api/qgis/v1/companies":
            if q.get("q") == "boom":
                return self._send(502, b"<html>Bad gateway</html>", "text/html")
            results = []
            text = q.get("q", "").lower()
            if "goliath" in text or text == "got":
                results.append({"name": "Goliath Resources Limited", "ticker": "GOT", "exchange": "TSXV",
                                "holder": SUBJECT_HOLDER, "province": "bc", "claims": 3, "hectares": 450.0,
                                "kind": "company"})
            if "alpha" in text:
                results.append({"name": "ALPHA CORP", "holder": "ALPHA CORP", "province": "bc", "claims": 2,
                                "kind": "holder"})
            return self._send(200, json.dumps({"results": results, "provinces": PROVINCES}).encode())
        if url.path == "/api/qgis/v1/claims":
            if q.get("province") == "qc":
                return self._send(403, error_body("PROVINCE_DISABLED", "Quebec is not available yet."))
            if q.get("holder") == "NOPE":
                return self._send(404, error_body("NOT_FOUND", "No claims found for that holder."))
            size = int(q.get("page_size", 500))
            page = int(q.get("page", 1))
            if "bbox" in q:
                feats = [json.loads(json.dumps(f)) for f in FEATURES]
                for f in feats:
                    f["properties"]["role"] = "extent"
            else:
                if not (q.get("holder") or q.get("ticker")):
                    return self._send(400, error_body("BAD_REQUEST", "holder, ticker or bbox required."))
                feats = FEATURES if q.get("neighbours", "1") == "1" else [f for f in FEATURES if f["properties"]["role"] == "subject"]
            pages = max(1, -(-len(feats) // size))
            chunk = feats[(page - 1) * size: page * size]
            meta = dict(META, page=page, page_size=size, pages=pages, total=len(feats),
                        subject_total=sum(1 for f in feats if f["properties"]["role"] == "subject"),
                        neighbour_total=sum(1 for f in feats if f["properties"]["role"] == "neighbour"))
            if page == 1:
                meta["warnings"] = ["Sample warning"]
            body = {"type": "FeatureCollection", "features": chunk, "meta": meta}
            return self._send(200, json.dumps(body).encode())
        if url.path == "/api/qgis/v1/key":
            tier = self._auth_tier()
            if not tier:
                return self._send(401, error_body("UNAUTHORIZED", "Invalid API key."))
            return self._send(200, json.dumps({
                "valid": True, "tier": tier, "key_name": "QGIS", "footer": tier == "free",
                "exports": {"limit": 20, "window_hours": 24, "remaining": 17},
                "upgrade_url": "https://www.explorationmaps.com/account"}).encode())
        self._send(404, error_body("NOT_FOUND", "Unknown endpoint"))

    def do_POST(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length)
        self._record(raw)
        if urlparse(self.path).path == "/api/qgis/v1/connect":
            try:
                payload = json.loads(raw)
            except ValueError:
                return self._send(400, error_body("INVALID_REQUEST", "Invalid JSON."))
            if payload.get("code") == "expired":
                return self._send(400, error_body("CODE_EXPIRED", "That sign-in code has expired. Start again from QGIS."))
            if payload.get("code") != CONNECT_CODE or not payload.get("verifier"):
                return self._send(400, error_body("INVALID_REQUEST", "Invalid sign-in request."))
            return self._send(200, json.dumps({
                "api_key": CONNECT_KEY, "key_name": "QGIS (test)", "tier": "free", "footer": True,
                "exports": {"limit": 20, "window_hours": 24, "remaining": 20}}).encode())
        path = urlparse(self.path).path
        if path == "/api/qgis/v1/open":
            return self._open(raw)
        if path == "/api/qgis/v1/watch":
            return self._watch(raw)
        if path != "/api/qgis/v1/export":
            return self._send(404, error_body("NOT_FOUND", "Unknown endpoint"))
        tier = self._auth_tier()
        if not tier:
            return self._send(401, error_body("UNAUTHORIZED", "A valid API key is required."))
        if length > 3_500_000:
            return self._send(413, error_body("PAYLOAD_TOO_LARGE", "Payload too large."))
        try:
            payload = json.loads(raw)
        except ValueError:
            return self._send(400, error_body("BAD_REQUEST", "Invalid JSON."))
        if payload.get("title") == "RATELIMIT":
            return self._send(429, error_body("RATE_LIMITED", "Export limit reached.", True))
        fmt = payload.get("format")
        ctype = "image/png" if fmt == "png" else "application/pdf"
        data = PNG_BYTES if fmt == "png" else b"%PDF-1.4 fake"
        headers = {"X-EM-Tier": tier, "X-EM-Footer": "1" if tier == "free" else "0", "X-EM-Exports-Remaining": "16"}
        if tier == "pro" and payload.get("brand") is not False:
            headers["X-EM-Brand-Kit"] = BRAND_KIT_HEADER
        self._send(200, data, ctype, headers)

    def _open(self, raw):
        if not self._auth_tier():
            return self._send(401, error_body("UNAUTHORIZED", "Opening a map needs your account."))
        if len(raw) > 3_500_000:
            return self._send(413, error_body("PAYLOAD_TOO_LARGE", "That is too much data to send."))
        try:
            payload = json.loads(raw)
        except ValueError:
            return self._send(400, error_body("INVALID_REQUEST", "Request body must be JSON."))
        if not payload.get("layers"):
            return self._send(400, error_body("INVALID_REQUEST", "layers must list at least one layer."))
        title = payload.get("title")
        if title == "LIMIT":
            return self._send(402, error_body("PROJECT_LIMIT", "Your plan's saved maps are all in use."))
        if title == "COMPLEX":
            return self._send(413, error_body("MAP_TOO_COMPLEX", "These layers are too large for one map."))
        if title == "SLOW":
            return self._send(429, error_body("RATE_LIMITED", "Too many maps sent this hour.", True))
        layers = payload["layers"]
        claims = sum(len(la["features"]["features"]) for la in layers if la["role"] == "subject")
        neighbours = sum(len(la["features"]["features"]) for la in layers if la["role"] == "neighbour")
        body = {
            "id": "proj-1", "title": title, "editor_url": "https://example.com/?project=proj-1&utm_source=qgis",
            "share_url": "https://example.com/map/abc", "claims": claims,
            "layers": sum(1 for la in layers if la["role"] == "other"), "neighbours": neighbours,
            "warnings": ["Neighbouring claims were left out."] if title == "WARN" else [],
        }
        self._send(201, json.dumps(body).encode())

    def _watch(self, raw):
        tier = self._auth_tier()
        if not tier:
            return self._send(401, error_body("UNAUTHORIZED", "Watching claims needs your account."))
        payload = json.loads(raw)
        if payload.get("province") != "bc":
            return self._send(400, error_body("PROVINCE_UNSUPPORTED", "Claim alerts cover British Columbia only for now."))
        ids = payload.get("claim_ids") or []
        if "DOWN" in ids:
            return self._send(503, error_body("UNAVAILABLE", "Claim alerts are not available right now.", True))
        limit = 50 if tier == "pro" else 3
        added = min(len(ids), limit)
        over = len(ids) - added
        body = {
            "added": added, "already_watching": 0, "over_limit": over, "not_in_registry": 0,
            "watching_total": added, "plan_limit": limit, "alert_days": [90, 30, 1],
            "manage_url": "https://example.com/tenure-monitor?utm_source=qgis",
            "upgrade_url": "https://example.com/account",
            "message": "Watching %d more claims." % added + (" %d not added." % over if over else ""),
        }
        self._send(200, json.dumps(body).encode())


class MockServer:
    def __init__(self):
        self.httpd = HTTPServer(("127.0.0.1", 0), _Handler)
        self.httpd.requests = []
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    @property
    def base(self):
        return "http://127.0.0.1:%d" % self.httpd.server_address[1]

    @property
    def requests(self):
        return self.httpd.requests

    def start(self):
        self.thread.start()
        os.environ["EXPLORATIONMAPS_API_BASE"] = self.base
        return self

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        os.environ.pop("EXPLORATIONMAPS_API_BASE", None)


def collection(features=None, **meta_over):
    meta = dict(META, **meta_over)
    return {"type": "FeatureCollection", "features": [json.loads(json.dumps(f)) for f in (features or FEATURES)],
            "meta": meta}


# --------------------------------------------------------------------------
# Stub iface
# --------------------------------------------------------------------------

class RecordingMessageBar(QgsMessageBar):
    def __init__(self):
        super().__init__()
        self.messages = []

    def pushMessage(self, *args, **kwargs):  # noqa: N802
        self.messages.append(("message",) + args)
        return super().pushMessage(*args, **kwargs)

    def pushWidget(self, widget, *args, **kwargs):  # noqa: N802
        self.messages.append(("widget", widget))
        return super().pushWidget(widget, *args, **kwargs)


class StubIface:
    def __init__(self):
        get_app()
        self._win = QMainWindow()
        self._canvas = QgsMapCanvas()
        self._bar = RecordingMessageBar()
        self.toolbar_actions = []
        self.web_menu = []
        self.docks = []

    def mainWindow(self):  # noqa: N802
        return self._win

    def mapCanvas(self):  # noqa: N802
        return self._canvas

    def messageBar(self):  # noqa: N802
        return self._bar

    def addToolBarIcon(self, action):  # noqa: N802
        self.toolbar_actions.append(action)

    def removeToolBarIcon(self, action):  # noqa: N802
        self.toolbar_actions.remove(action)

    def addPluginToWebMenu(self, name, action):  # noqa: N802
        self.web_menu.append((name, action))

    def removePluginWebMenu(self, name, action):  # noqa: N802
        self.web_menu.remove((name, action))

    def addDockWidget(self, area, dock):  # noqa: N802
        self.docks.append((area, dock))
        self._win.addDockWidget(area, dock)

    def removeDockWidget(self, dock):  # noqa: N802
        self.docks = [d for d in self.docks if d[1] is not dock]
        self._win.removeDockWidget(dock)


class ApiTestCase:
    """Mixin: starts the mock server once per class and isolates settings."""

    @classmethod
    def setUpClass(cls):
        get_app()
        cls.server = MockServer().start()

    @classmethod
    def tearDownClass(cls):
        cls.server.stop()

    def setUp(self):
        self.server.requests.clear()
        QgsSettings().clear()
