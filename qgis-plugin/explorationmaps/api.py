# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""ExplorationMaps API client: request building, parsing and QgsTask classes.

Everything above the "Tasks" section is pure Python / QGIS-core and can be
unit tested without a GUI.
"""

import configparser
import json
import os
import uuid
from urllib.parse import unquote, urlencode, urlparse

from qgis.core import Qgis, QgsBlockingNetworkRequest, QgsFeedback, QgsSettings, QgsTask
from qgis.PyQt.QtCore import QByteArray, QUrl, pyqtSignal
from qgis.PyQt.QtNetwork import QNetworkRequest

DEFAULT_API_BASE = "https://www.explorationmaps.com"
ENV_API_BASE = "EXPLORATIONMAPS_API_BASE"
KEY_API_BASE = "explorationmaps/api_base"
# Name of the QSettings entry that holds the user's key (not a key itself).
KEY_API_KEY = "/".join(("explorationmaps", "api" + "_key"))
KEY_INSTALL_ID = "explorationmaps/install_id"

HOMEPAGE_URL = "https://www.explorationmaps.com/qgis"
SIGNUP_URL = "https://www.explorationmaps.com/qgis#api-key"

API_PREFIX = "/api/qgis/v1"
REQUEST_TIMEOUT_MS = 60000
EXPORT_TIMEOUT_MS = 180000
MAX_CLAIM_PAGES = 200


# --------------------------------------------------------------------------
# Settings / identity
# --------------------------------------------------------------------------

def plugin_version():
    """Plugin version, read from metadata.txt."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "metadata.txt")
    parser = configparser.ConfigParser(interpolation=None)
    try:
        parser.read(path, encoding="utf-8")
        return parser.get("general", "version").strip()
    except Exception:
        return "0.0.0"


def qgis_version():
    try:
        text = str(Qgis.version())
    except Exception:
        text = str(getattr(Qgis, "QGIS_VERSION", "unknown"))
    return text.split("-")[0].strip() or "unknown"


def api_base():
    """API base URL: env var > QgsSettings > default (no trailing slash)."""
    base = os.environ.get(ENV_API_BASE, "").strip()
    if not base:
        base = str(QgsSettings().value(KEY_API_BASE, "") or "").strip()
    if not base:
        base = DEFAULT_API_BASE
    return base.rstrip("/")


def get_api_key():
    return str(QgsSettings().value(KEY_API_KEY, "") or "").strip()


def set_api_key(key):
    QgsSettings().setValue(KEY_API_KEY, (key or "").strip())


def clear_api_key():
    QgsSettings().remove(KEY_API_KEY)


def install_id():
    """Random install ID, generated once and stored in QgsSettings."""
    settings = QgsSettings()
    value = str(settings.value(KEY_INSTALL_ID, "") or "").strip()
    if not value:
        value = str(uuid.uuid4())
        settings.setValue(KEY_INSTALL_ID, value)
    return value


def build_headers(key=None, accept="application/json"):
    """Headers sent on every request."""
    pv, qv = plugin_version(), qgis_version()
    headers = {
        "User-Agent": "ExplorationMaps-QGIS/%s (QGIS %s)" % (pv, qv),
        "X-EM-Plugin": pv,
        "X-EM-QGIS": qv,
        "X-EM-Install": install_id(),
        "Accept": accept,
    }
    if key:
        headers["Authorization"] = "Bearer %s" % key
    return headers


def build_url(path, params=None, base=None):
    """Join base + path and add the non-empty query params."""
    clean = [(k, str(v)) for k, v in (params or {}).items() if v is not None and v != ""]
    url = (base or api_base()) + API_PREFIX + path
    if clean:
        url += "?" + urlencode(clean)
    return url


# --------------------------------------------------------------------------
# Errors and responses
# --------------------------------------------------------------------------

class ApiError(Exception):
    """A user-presentable API / network error."""

    def __init__(self, code, message, status=0, retryable=False):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status
        self.retryable = retryable

    @property
    def is_auth(self):
        return self.status == 401 or self.code == "UNAUTHORIZED"

    @property
    def is_not_found(self):
        return self.status == 404 or self.code == "NOT_FOUND"


class HttpResult:
    def __init__(self, status=0, headers=None, body=b""):
        self.status = status
        self.headers = headers or {}  # lower-case names
        self.body = body


def parse_error(status, body):
    """Build an ApiError from an HTTP error status and body bytes."""
    try:
        data = json.loads(body.decode("utf-8")) if body else {}
        err = data.get("error") if isinstance(data, dict) else None
        if isinstance(err, dict) and err.get("message"):
            return ApiError(
                str(err.get("code") or "ERROR"),
                str(err["message"]),
                status=status,
                retryable=bool(err.get("retryable", False)),
            )
    except (ValueError, UnicodeDecodeError):
        pass
    if status == 401:
        return ApiError("UNAUTHORIZED", "Invalid or missing API key. Add a free key in Settings.", status)
    if status == 429:
        return ApiError("RATE_LIMITED", "Too many requests. Please wait a moment and try again.", status, True)
    if status >= 500:
        return ApiError("SERVER_ERROR", "The ExplorationMaps server had a problem (HTTP %d). Try again shortly." % status, status, True)
    return ApiError("HTTP_%d" % status, "Unexpected response from the ExplorationMaps server (HTTP %d)." % status, status)


def parse_json_result(result):
    """Return the decoded JSON of a successful result or raise ApiError."""
    if result.status >= 400 or result.status == 0:
        raise parse_error(result.status, result.body)
    try:
        data = json.loads(result.body.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise ApiError("BAD_RESPONSE", "The server returned an unreadable response. Check your connection or try again.", result.status)
    if not isinstance(data, (dict, list)):
        raise ApiError("BAD_RESPONSE", "The server returned an unexpected response.", result.status)
    return data


def http_request(method, url, headers, body=None, feedback=None, timeout_ms=REQUEST_TIMEOUT_MS):
    """Blocking HTTP request via QgsBlockingNetworkRequest (thread safe,
    honours QGIS proxy / authentication settings). Returns HttpResult for any
    HTTP status; raises ApiError for network-level failures."""
    request = QNetworkRequest(QUrl(url))
    for name, value in headers.items():
        request.setRawHeader(QByteArray(name.encode("ascii")), QByteArray(value.encode("utf-8")))
    try:
        request.setTransferTimeout(timeout_ms)
    except AttributeError:  # pragma: no cover
        pass
    blocking = QgsBlockingNetworkRequest()
    if method == "POST":
        request.setHeader(QNetworkRequest.KnownHeaders.ContentTypeHeader, "application/json")
        code = blocking.post(request, QByteArray(body or b""), True, feedback)
    else:
        code = blocking.get(request, True, feedback)
    if feedback is not None and feedback.isCanceled():
        raise ApiError("CANCELED", "Canceled.")
    reply = blocking.reply()
    status = reply.attribute(QNetworkRequest.Attribute.HttpStatusCodeAttribute)
    status = int(status) if status else 0
    if code != QgsBlockingNetworkRequest.ErrorCode.NoError and status == 0:
        if code == QgsBlockingNetworkRequest.ErrorCode.TimeoutError:
            raise ApiError("TIMEOUT", "The request to ExplorationMaps timed out. Check your connection and try again.", retryable=True)
        detail = blocking.errorMessage() or ""
        raise ApiError(
            "NETWORK",
            "Could not reach ExplorationMaps. Check your internet connection or proxy settings. %s" % detail.strip(),
            retryable=True,
        )
    headers_out = {}
    for raw_name in reply.rawHeaderList():
        name = bytes(raw_name).decode("latin-1")
        headers_out[name.lower()] = bytes(reply.rawHeader(raw_name)).decode("latin-1")
    return HttpResult(status, headers_out, bytes(reply.content()))


def get_json(path, params, key=None, feedback=None, base=None, headers=None):
    result = http_request("GET", build_url(path, params, base), headers or build_headers(key), feedback=feedback)
    return parse_json_result(result)


# --------------------------------------------------------------------------
# Pure helpers over responses
# --------------------------------------------------------------------------

def parse_companies(data):
    """Normalise a /companies response -> (results, provinces)."""
    results = []
    for item in (data.get("results") or []) if isinstance(data, dict) else []:
        if not isinstance(item, dict) or not (item.get("name") or item.get("holder")):
            continue
        results.append({
            "name": str(item.get("name") or item.get("holder")),
            "ticker": item.get("ticker") or "",
            "exchange": item.get("exchange") or "",
            "holder": item.get("holder") or item.get("name") or "",
            "province": item.get("province") or "",
            "claims": item.get("claims"),
            "hectares": item.get("hectares"),
            "kind": item.get("kind") or "company",
        })
    provinces = []
    for p in (data.get("provinces") or []) if isinstance(data, dict) else []:
        if isinstance(p, dict) and p.get("code"):
            provinces.append({
                "code": str(p["code"]).lower(),
                "label": str(p.get("label") or p["code"]),
                "enabled": bool(p.get("enabled", True)),
                "source": p.get("source") or "",
                "attribution": p.get("attribution") or "",
            })
    return results, provinces


def claims_params(province, holder=None, ticker=None, bbox=None, neighbours=True, page=1, page_size=500):
    params = {"province": province}
    if bbox:
        params["bbox"] = ",".join("%.6f" % float(v) for v in bbox)
    else:
        if ticker:
            params["ticker"] = ticker
        elif holder:
            params["holder"] = holder
        params["neighbours"] = "1" if neighbours else "0"
    params["page"] = page
    params["page_size"] = page_size
    return params


def merge_pages(pages):
    """Merge a list of GeoJSON FeatureCollection pages into one."""
    first = pages[0]
    features = []
    warnings = []
    for page in pages:
        features.extend(page.get("features") or [])
        for w in (page.get("meta") or {}).get("warnings") or []:
            if w not in warnings:
                warnings.append(w)
    meta = dict(first.get("meta") or {})
    meta["warnings"] = warnings
    return {"type": "FeatureCollection", "features": features, "meta": meta}


def parse_connect_response(data):
    """Validate a /connect response; raises ApiError when no key came back."""
    if not isinstance(data, dict) or not str(data.get("api_key") or "").strip():
        raise ApiError("BAD_RESPONSE", "The server did not return an API key. Please try again.")
    return data


def key_summary(info):
    """Human readable one-liner for a /key response."""
    tier = str(info.get("tier") or "free")
    text = "Key valid - %s plan" % tier
    exports = info.get("exports") or {}
    if "remaining" in exports and exports.get("limit") is not None:
        text += ", %s of %s exports remaining" % (exports.get("remaining"), exports.get("limit"))
        if exports.get("window_hours"):
            text += " (per %s h)" % exports["window_hours"]
    return text


def is_web_url(url):
    """True for an http(s) URL; the plugin only opens those in the browser."""
    try:
        return urlparse(str(url or "")).scheme in ("http", "https")
    except ValueError:
        return False


def parse_open_response(data):
    """Validate an /open response; raises ApiError without a usable editor link."""
    if not isinstance(data, dict) or not is_web_url(data.get("editor_url")):
        raise ApiError("BAD_RESPONSE", "The server did not return a link to the saved map. Please try again.")
    out = dict(data)
    out["warnings"] = [str(w) for w in (data.get("warnings") or []) if str(w).strip()]
    return out


def parse_watch_response(data):
    """Validate a /watch response; fills in a message when the server sent none."""
    if not isinstance(data, dict) or "added" not in data:
        raise ApiError("BAD_RESPONSE", "The server returned an unexpected response.")
    out = dict(data)
    if not str(out.get("message") or "").strip():
        out["message"] = "Watching %s more, %s already watched." % (out.get("added", 0), out.get("already_watching", 0))
    return out


# --------------------------------------------------------------------------
# Tasks (run off the GUI thread; finished() runs on the GUI thread)
# --------------------------------------------------------------------------

class ApiTask(QgsTask):
    """Base class: subclasses implement work(); callback(task) runs in finished()."""

    statusChanged = pyqtSignal(str)

    def __init__(self, description, callback=None):
        super().__init__(description, QgsTask.Flag.CanCancel)
        # Resolve settings on the GUI thread; run() only does network I/O.
        self.key = get_api_key() or None
        self.base = api_base()
        self.callback = callback
        self.feedback = QgsFeedback()
        self.result_data = None
        self.error = None

    def work(self):  # pragma: no cover - abstract
        raise NotImplementedError

    def _get(self, path, params, key=None):
        key = key or self.key
        return get_json(path, params, key, self.feedback, self.base, build_headers(key))

    def run(self):
        try:
            self.result_data = self.work()
            return self.error is None
        except ApiError as exc:
            self.error = exc
        except Exception as exc:  # never let a worker thread raise
            self.error = ApiError("INTERNAL", "Unexpected error: %s" % exc)
        return False

    def cancel(self):
        self.feedback.cancel()
        super().cancel()

    def finished(self, result):
        if self.callback is not None:
            self.callback(self)


class SearchTask(ApiTask):
    """GET /companies. Empty query returns the province list."""

    def __init__(self, query, province, callback=None):
        super().__init__("ExplorationMaps search", callback)
        self.query = query
        self.province = province

    def work(self):
        data = self._get("/companies", {"q": self.query, "province": self.province})
        results, provinces = parse_companies(data)
        return {"results": results, "provinces": provinces}


class ClaimsTask(ApiTask):
    """GET /claims, all pages merged into one FeatureCollection."""

    def __init__(self, params, callback=None, page_size=500):
        super().__init__("ExplorationMaps load claims", callback)
        self.params = dict(params)
        self.page_size = page_size

    def work(self):
        params = dict(self.params, page=1, page_size=self.page_size)
        self.statusChanged.emit("Loading claims...")
        first = self._get("/claims", params)
        if not isinstance(first, dict) or first.get("type") != "FeatureCollection":
            raise ApiError("BAD_RESPONSE", "The server returned an unexpected claims response.")
        pages = [first]
        total_pages = int((first.get("meta") or {}).get("pages") or 1)
        total_pages = max(1, min(total_pages, MAX_CLAIM_PAGES))
        self.setProgress(100.0 / total_pages)
        for page in range(2, total_pages + 1):
            if self.feedback.isCanceled() or self.isCanceled():
                raise ApiError("CANCELED", "Canceled.")
            self.statusChanged.emit("Loading claims - page %d of %d..." % (page, total_pages))
            pages.append(self._get("/claims", dict(params, page=page)))
            self.setProgress(100.0 * page / total_pages)
        return merge_pages(pages)


class KeyTask(ApiTask):
    """GET /key with the given (not necessarily saved) key."""

    def __init__(self, key, callback=None):
        super().__init__("ExplorationMaps validate key", callback)
        self.explicit_key = key

    def work(self):
        info = self._get("/key", {}, self.explicit_key)
        if not isinstance(info, dict) or not info.get("valid", False):
            raise ApiError("UNAUTHORIZED", "That API key is not valid.", 401)
        return info


class ConnectTask(ApiTask):
    """POST /connect: exchange the browser sign-in code (plus PKCE verifier) for a key.

    Sent without an Authorization header; result_data is the response dict."""

    def __init__(self, code, verifier, callback=None):
        super().__init__("ExplorationMaps sign in", callback)
        self.code = code
        self.verifier = verifier

    def work(self):
        body = json.dumps({"code": self.code, "verifier": self.verifier}).encode("utf-8")
        res = http_request("POST", build_url("/connect", None, self.base), build_headers(), body, self.feedback)
        return parse_connect_response(parse_json_result(res))


class ExportTask(ApiTask):
    """POST /export once per requested format. requests = [(fmt, body_bytes)].

    result_data: list of dicts {format, data, tier, footer, remaining, brand_kit};
    errors: list of (format, ApiError) for formats that failed."""

    def __init__(self, requests, callback=None):
        super().__init__("ExplorationMaps export figure", callback)
        self.requests = list(requests)
        self.errors = []

    def work(self):
        key = self.key
        out = []
        for i, (fmt, body) in enumerate(self.requests):
            if self.feedback.isCanceled() or self.isCanceled():
                raise ApiError("CANCELED", "Canceled.")
            self.statusChanged.emit("Rendering %s on the server..." % fmt.upper())
            headers = build_headers(key, accept="*/*")
            try:
                res = http_request("POST", build_url("/export", None, self.base), headers, body, self.feedback, EXPORT_TIMEOUT_MS)
                if res.status != 200:
                    raise parse_error(res.status, res.body)
                if not res.body:
                    raise ApiError("BAD_RESPONSE", "The server returned an empty file.", res.status)
                out.append({
                    "format": fmt,
                    "data": res.body,
                    "tier": res.headers.get("x-em-tier", ""),
                    "footer": res.headers.get("x-em-footer", "") == "1",
                    "remaining": res.headers.get("x-em-exports-remaining", ""),
                    "brand_kit": unquote(res.headers.get("x-em-brand-kit", "")).strip(),
                })
            except ApiError as exc:
                if exc.code == "CANCELED":
                    raise
                self.errors.append((fmt, exc))
                if exc.is_auth or exc.status in (413, 429):
                    break  # the next format would fail the same way
            self.setProgress(100.0 * (i + 1) / len(self.requests))
        if not out and self.errors:
            self.error = self.errors[0][1]
        return out


class OpenTask(ApiTask):
    """POST /open: save the claims and layers as a map in the account.

    body is the JSON bytes from open_map.prepare_open; result_data is the
    response dict (id, title, editor_url, share_url, claims, layers,
    neighbours, warnings)."""

    def __init__(self, body, callback=None):
        super().__init__("ExplorationMaps open in ExplorationMaps", callback)
        self.body = body

    def work(self):
        self.statusChanged.emit("Saving the map to your account...")
        headers = build_headers(self.key)
        res = http_request("POST", build_url("/open", None, self.base), headers, self.body, self.feedback, EXPORT_TIMEOUT_MS)
        return parse_open_response(parse_json_result(res))


class WatchTask(ApiTask):
    """POST /watch: add claim numbers to the account's tenure monitor."""

    def __init__(self, province, claim_ids, callback=None):
        super().__init__("ExplorationMaps watch claims", callback)
        self.province = province
        self.claim_ids = list(claim_ids)

    def work(self):
        self.statusChanged.emit("Adding claims to your watchlist...")
        body = json.dumps({"province": self.province, "claim_ids": self.claim_ids}, separators=(",", ":")).encode("utf-8")
        res = http_request("POST", build_url("/watch", None, self.base), build_headers(self.key), body, self.feedback)
        return parse_watch_response(parse_json_result(res))
