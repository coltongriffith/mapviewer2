# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Sign in with browser: loopback redirect with PKCE.

The protocol logic (PKCE helpers, URL building, request parsing, response
building) is plain Python and needs no network or Qt. ConnectListener is a
small QObject that owns the loopback QTcpServer and the timeout timer.
"""

import base64
import contextlib
import hashlib
import secrets
from urllib.parse import parse_qs, urlencode, urlparse

from qgis.PyQt.QtCore import QObject, QTimer, pyqtSignal
from qgis.PyQt.QtNetwork import QHostAddress, QTcpServer

CONNECT_PATH = "/connect/qgis"
CALLBACK_PATH = "/callback"
LISTEN_TIMEOUT_MS = 5 * 60 * 1000
MAX_REQUEST_BYTES = 8192

SUCCESS_MESSAGE = "You're signed in. You can close this tab and return to QGIS."

# Outcomes of evaluate_request()
OUTCOME_CODE = "code"      # valid callback with a code: flow succeeded
OUTCOME_ERROR = "error"    # valid callback carrying an error: flow ended
OUTCOME_IGNORE = "ignore"  # unrelated / invalid request: keep listening


# --------------------------------------------------------------------------
# PKCE helpers
# --------------------------------------------------------------------------

def make_verifier():
    return secrets.token_urlsafe(48)


def make_state():
    return secrets.token_urlsafe(16)


def make_challenge(verifier):
    """base64url (no padding) of the SHA-256 of the verifier (RFC 7636, S256)."""
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def build_connect_url(base, port, state, challenge, install, version):
    query = urlencode([
        ("port", port),
        ("state", state),
        ("challenge", challenge),
        ("install", install),
        ("v", version),
    ])
    return "%s%s?%s" % (base.rstrip("/"), CONNECT_PATH, query)


# --------------------------------------------------------------------------
# Request parsing / response building
# --------------------------------------------------------------------------

def parse_request_line(line):
    """Parse 'GET /callback?x=y HTTP/1.1' -> (method, path, {name: value}).

    Returns None for anything that is not a well-formed request line."""
    if isinstance(line, (bytes, bytearray)):
        line = bytes(line).decode("latin-1")
    parts = line.strip().split(" ")
    if len(parts) != 3 or not parts[2].startswith("HTTP/"):
        return None
    method, target = parts[0], parts[1]
    parsed = urlparse(target)
    params = {k: v[0] for k, v in parse_qs(parsed.query).items()}
    return method, parsed.path, params


def html_page(message):
    safe = message.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return (
        "<!doctype html><html><head><meta charset=\"utf-8\"><title>ExplorationMaps</title></head>"
        "<body style=\"font-family:sans-serif;max-width:32em;margin:4em auto;text-align:center\">"
        "<h2>ExplorationMaps</h2><p>%s</p></body></html>" % safe
    )


def build_response(status, message):
    """A complete HTTP/1.1 response (bytes) carrying a small HTML page."""
    reasons = {200: "OK", 400: "Bad Request", 404: "Not Found", 405: "Method Not Allowed"}
    body = html_page(message).encode("utf-8")
    head = (
        "HTTP/1.1 %d %s\r\n"
        "Content-Type: text/html; charset=utf-8\r\n"
        "Content-Length: %d\r\n"
        "Cache-Control: no-store\r\n"
        "Connection: close\r\n"
        "\r\n" % (status, reasons.get(status, "OK"), len(body))
    )
    return head.encode("ascii") + body


def evaluate_request(line, expected_state):
    """Decide what to do with the first request line.

    Returns (outcome, response_bytes, value): value is the code for
    OUTCOME_CODE, the user-facing message for OUTCOME_ERROR, else None."""
    parsed = parse_request_line(line)
    if parsed is None:
        return OUTCOME_IGNORE, build_response(400, "Bad request."), None
    method, path, params = parsed
    if path != CALLBACK_PATH:
        return OUTCOME_IGNORE, build_response(404, "Not found."), None
    if method != "GET":
        return OUTCOME_IGNORE, build_response(405, "Method not allowed."), None
    given = params.get("state", "")
    if not given or not secrets.compare_digest(given.encode("utf-8"), expected_state.encode("utf-8")):
        return OUTCOME_IGNORE, build_response(400, "This sign-in link does not match the request from QGIS. Start again from QGIS."), None
    if params.get("error"):
        if params["error"] == "denied":
            message = "Sign-in was cancelled in the browser."
        else:
            message = "Sign-in failed (%s)." % params["error"][:60]
        return OUTCOME_ERROR, build_response(200, message + " You can close this tab and return to QGIS."), message
    code = params.get("code", "")
    if not code:
        return OUTCOME_IGNORE, build_response(400, "Missing sign-in code. Start again from QGIS."), None
    return OUTCOME_CODE, build_response(200, SUCCESS_MESSAGE), code


# --------------------------------------------------------------------------
# Loopback listener
# --------------------------------------------------------------------------

class ConnectListener(QObject):
    """Listens on 127.0.0.1 (random port) for the browser redirect.

    Emits succeeded(code) or failed(message) exactly once, then stops."""

    succeeded = pyqtSignal(str)
    failed = pyqtSignal(str)

    def __init__(self, state, timeout_ms=LISTEN_TIMEOUT_MS, parent=None):
        super().__init__(parent)
        self.state = state
        self._server = QTcpServer(self)
        self._server.newConnection.connect(self._on_connection)
        self._timer = QTimer(self)
        self._timer.setSingleShot(True)
        self._timer.setInterval(int(timeout_ms))
        self._timer.timeout.connect(self._on_timeout)
        self._pending = {}  # socket -> bytes received so far
        self._done = False

    def start(self):
        """Start listening; returns the port, or 0 if it could not listen."""
        if not self._server.listen(QHostAddress.SpecialAddress.LocalHost, 0):
            return 0
        self._timer.start()
        return self._server.serverPort()

    def is_listening(self):
        return self._server.isListening()

    def stop(self):
        """Stop listening and drop unanswered connections (idempotent)."""
        self._done = True
        self._timer.stop()
        if self._server.isListening():
            self._server.close()
        for sock in list(self._pending):
            self._drop(sock)

    def cancel(self):
        self.stop()

    # ---- internals ------------------------------------------------------
    def _drop(self, sock):
        self._pending.pop(sock, None)
        with contextlib.suppress(RuntimeError):  # already deleted by Qt
            sock.abort()
            sock.deleteLater()

    def _on_timeout(self):
        if self._done:
            return
        self.stop()
        self.failed.emit("Timed out waiting for the browser. Click Sign in with browser to try again.")

    def _on_connection(self):
        while self._server.hasPendingConnections():
            sock = self._server.nextPendingConnection()
            if sock is None:
                break
            self._pending[sock] = b""
            sock.readyRead.connect(lambda s=sock: self._on_ready(s))
            sock.disconnected.connect(lambda s=sock: self._on_disconnected(s))

    def _on_disconnected(self, sock):
        self._pending.pop(sock, None)
        sock.deleteLater()

    def _on_ready(self, sock):
        if sock not in self._pending:
            return
        data = self._pending[sock] + bytes(sock.readAll())
        end = data.find(b"\n")
        if end < 0:
            if len(data) > MAX_REQUEST_BYTES:
                self._respond(sock, build_response(400, "Bad request."))
            else:
                self._pending[sock] = data
            return
        outcome, response, value = evaluate_request(data[:end], self.state)
        self._respond(sock, response)
        if self._done:
            return
        if outcome == OUTCOME_CODE:
            self.stop()
            self.succeeded.emit(value)
        elif outcome == OUTCOME_ERROR:
            self.stop()
            self.failed.emit(value)

    def _respond(self, sock, response):
        self._pending.pop(sock, None)  # answered: let it flush and close itself
        sock.write(response)
        sock.flush()
        sock.disconnectFromHost()
