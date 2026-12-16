# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Settings dialog: API key management."""

import contextlib

from qgis.PyQt.QtCore import Qt, QUrl
from qgis.PyQt.QtGui import QDesktopServices
from qgis.PyQt.QtWidgets import (
    QCheckBox,
    QDialog,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QPushButton,
    QVBoxLayout,
)

from . import api, connect

PRIVACY_TEXT = (
    "<b>What is sent</b><br>"
    "To <i>explorationmaps.com</i>: your search terms, the map extent, the layers you choose "
    "to export (their features inside the extent), the plugin and QGIS version, and a random "
    "install ID. Loading claims needs no account; exporting needs a free API key. "
    "Nothing else from your project is uploaded."
)


class SettingsDialog(QDialog):
    def __init__(self, runner, parent=None):
        """runner(task, status_text) starts an ApiTask (the plugin keeps it alive)."""
        super().__init__(parent)
        self._runner = runner
        self.setWindowTitle("ExplorationMaps settings")
        self.setMinimumWidth(460)
        layout = QVBoxLayout(self)

        self._listener = None
        self._verifier = None

        self.signin_btn = QPushButton("Sign in with browser")
        self.signin_btn.setDefault(True)
        self.signin_btn.setMinimumHeight(34)
        self.signin_btn.clicked.connect(self._signin_clicked)
        layout.addWidget(self.signin_btn)
        hint = QLabel("Opens explorationmaps.com to connect this QGIS install. A free account works.")
        hint.setWordWrap(True)
        hint.setStyleSheet("color: gray;")
        layout.addWidget(hint)
        self.finished.connect(self.cancel_signin)

        layout.addWidget(QLabel("Or paste an API key (needed to export figures; claim loading needs no key):"))
        row = QHBoxLayout()
        self.key_edit = QLineEdit(api.get_api_key())
        self.key_edit.setEchoMode(QLineEdit.EchoMode.Password)
        self.key_edit.setPlaceholderText("em_live_...")
        row.addWidget(self.key_edit, 1)
        self.show_check = QCheckBox("Show")
        self.show_check.toggled.connect(self._toggle_show)
        row.addWidget(self.show_check)
        layout.addLayout(row)

        link = QLabel('<a href="%s">Get a free API key</a>' % api.SIGNUP_URL)
        link.setTextInteractionFlags(Qt.TextInteractionFlag.TextBrowserInteraction)
        link.setOpenExternalLinks(True)
        layout.addWidget(link)

        buttons = QHBoxLayout()
        self.validate_btn = QPushButton("Validate && Save")
        self.validate_btn.clicked.connect(self.validate_and_save)
        self.remove_btn = QPushButton("Remove key")
        self.remove_btn.clicked.connect(self.remove_key)
        self.close_btn = QPushButton("Close")
        self.close_btn.clicked.connect(self.accept)
        buttons.addWidget(self.validate_btn)
        buttons.addWidget(self.remove_btn)
        buttons.addStretch(1)
        buttons.addWidget(self.close_btn)
        layout.addLayout(buttons)

        self.status = QLabel("")
        self.status.setWordWrap(True)
        layout.addWidget(self.status)

        note = QLabel(PRIVACY_TEXT)
        note.setWordWrap(True)
        note.setStyleSheet("color: gray;")
        layout.addWidget(note)

        if api.get_api_key():
            self._set_status("A key is saved. Use Validate && Save to re-check it.")
        else:
            self._set_status("No key saved.")

    def _set_status(self, text, error=False):
        self.status.setText(text.replace("&&", "&"))
        self.status.setStyleSheet("color: #b00020;" if error else "")

    def _toggle_show(self, on):
        self.key_edit.setEchoMode(QLineEdit.EchoMode.Normal if on else QLineEdit.EchoMode.Password)

    def validate_and_save(self):
        key = self.key_edit.text().strip()
        if not key:
            self._set_status("Paste your API key first.", error=True)
            return
        self.validate_btn.setEnabled(False)
        self._set_status("Checking key...")
        task = api.KeyTask(key, lambda t, k=key: self._on_validated(t, k))
        self._runner(task, "Validating API key...")

    def _on_validated(self, task, key):
        try:
            self.validate_btn.setEnabled(True)
        except RuntimeError:  # dialog already closed
            return
        if task.error is not None or not task.result_data:
            message = task.error.message if task.error else "Could not validate the key."
            if task.error is not None and task.error.is_auth:
                message = "That API key was not accepted. %s" % message
            self._set_status(message, error=True)
            return
        api.set_api_key(key)
        self._set_status("Saved. " + api.key_summary(task.result_data))

    # ---- sign in with browser --------------------------------------------
    def _signin_clicked(self):
        if self._listener is not None:
            self.cancel_signin()
            self._set_status("Sign-in cancelled.")
        else:
            self.start_signin()

    def start_signin(self):
        state = connect.make_state()
        self._verifier = connect.make_verifier()
        listener = connect.ConnectListener(state, parent=self)
        port = listener.start()
        if not port:
            listener.deleteLater()
            self._set_status("Could not start the local sign-in listener. Paste an API key instead.", error=True)
            return
        self._listener = listener
        listener.succeeded.connect(self._on_code)
        listener.failed.connect(self._on_signin_failed)
        url = connect.build_connect_url(
            api.api_base(), port, state, connect.make_challenge(self._verifier), api.install_id(), api.plugin_version())
        self.signin_btn.setText("Cancel")
        self._set_status("Waiting for you to approve in the browser...")
        if not QDesktopServices.openUrl(QUrl(url)):
            self._set_status("Could not open your browser. Open this link to continue: %s" % url, error=True)

    def cancel_signin(self, *_args):
        """Stop the listener and timer (also called when the dialog closes)."""
        listener, self._listener = self._listener, None
        if listener is not None:
            listener.stop()
            listener.deleteLater()
        self._verifier = None
        with contextlib.suppress(RuntimeError):  # dialog already deleted
            self.signin_btn.setText("Sign in with browser")
            self.signin_btn.setEnabled(True)

    def _on_signin_failed(self, message):
        self.cancel_signin()
        self._set_status(message, error=True)

    def _on_code(self, code):
        verifier = self._verifier
        self.cancel_signin()
        self.signin_btn.setEnabled(False)
        self._set_status("Finishing sign-in...")
        task = api.ConnectTask(code, verifier, self._on_connected)
        self._runner(task, "Signing in...")

    def _on_connected(self, task):
        info = task.result_data if task.error is None else None
        if info:
            api.set_api_key(info["api_key"])  # save even if the dialog was closed meanwhile
        try:
            self.signin_btn.setEnabled(True)
            if not info:
                self._set_status(task.error.message if task.error else "Sign-in failed.", error=True)
                return
            self.key_edit.setText(api.get_api_key())
            self._set_status("Signed in. " + api.key_summary(info))
        except RuntimeError:  # dialog already closed
            return

    def remove_key(self):
        api.clear_api_key()
        self.key_edit.clear()
        self._set_status("Key removed.")

    def open_signup(self):
        QDesktopServices.openUrl(QUrl(api.SIGNUP_URL))
