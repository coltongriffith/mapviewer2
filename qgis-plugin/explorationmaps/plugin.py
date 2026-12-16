# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Plugin class: toolbar / menu integration and orchestration."""

import contextlib
import os

from qgis.core import Qgis, QgsCoordinateTransform, QgsMessageLog, QgsProject
from qgis.PyQt.QtCore import Qt, QUrl
from qgis.PyQt.QtGui import QDesktopServices, QIcon
from qgis.PyQt.QtWidgets import QApplication, QDialog, QMessageBox, QPushButton

try:  # Qt6 moved QAction to QtGui
    from qgis.PyQt.QtGui import QAction
except ImportError:  # Qt5
    from qgis.PyQt.QtWidgets import QAction

from . import api, export, open_map

MENU = "ExplorationMaps"
PLUGIN_DIR = os.path.dirname(os.path.abspath(__file__))

_LEVELS = {
    "info": Qgis.MessageLevel.Info,
    "success": Qgis.MessageLevel.Success,
    "warning": Qgis.MessageLevel.Warning,
    "critical": Qgis.MessageLevel.Critical,
}


class ExplorationMapsPlugin:
    def __init__(self, iface):
        self.iface = iface
        self.action = None
        self.dock = None
        self.last_context = None
        self._tasks = set()  # keep Python references to running tasks
        self._busy = 0
        self._settings_dlg = None

    # ---- QGIS plugin lifecycle -----------------------------------------
    def initGui(self):  # noqa: N802
        from .dock import ExplorationMapsDock

        icon = QIcon(os.path.join(PLUGIN_DIR, "icon.png"))
        self.action = QAction(icon, "ExplorationMaps", self.iface.mainWindow())
        self.action.setCheckable(True)
        self.action.setToolTip("Toggle the ExplorationMaps claims & figures panel")
        self.action.toggled.connect(self._toggle_dock)
        self.iface.addToolBarIcon(self.action)
        self.iface.addPluginToWebMenu(MENU, self.action)

        self.dock = ExplorationMapsDock(self, self.iface.mainWindow())
        self.iface.addDockWidget(Qt.DockWidgetArea.RightDockWidgetArea, self.dock)
        self.dock.visibilityChanged.connect(self._dock_visibility)
        self.dock.hide()

    def unload(self):
        dlg, self._settings_dlg = self._settings_dlg, None
        if dlg is not None:
            with contextlib.suppress(RuntimeError):
                dlg.cancel_signin()
                dlg.reject()
        for task in list(self._tasks):
            # A task QGIS has already deleted raises RuntimeError; nothing to cancel.
            with contextlib.suppress(RuntimeError):
                task.cancel()
        self._tasks.clear()
        if self.action is not None:
            self.iface.removePluginWebMenu(MENU, self.action)
            self.iface.removeToolBarIcon(self.action)
            self.action.deleteLater()
            self.action = None
        if self.dock is not None:
            self.iface.removeDockWidget(self.dock)
            self.dock.deleteLater()
            self.dock = None

    def _toggle_dock(self, on):
        if self.dock is None:
            return
        self.dock.setVisible(on)
        if on:
            self.dock.ensure_provinces()

    def _dock_visibility(self, visible):
        if self.action is not None and self.action.isChecked() != visible:
            self.action.blockSignals(True)
            self.action.setChecked(visible)
            self.action.blockSignals(False)
        if visible and self.dock is not None:
            self.dock.ensure_provinces()

    # ---- task running ----------------------------------------------------
    def run_task(self, task, status):
        """Start an ApiTask on the QGIS task manager and keep it referenced."""
        from qgis.core import QgsApplication

        original = task.callback
        self._tasks.add(task)
        self._busy += 1
        if self.dock is not None:
            self.dock.set_busy(True, status)

        def done(t):
            self._tasks.discard(t)
            self._busy = max(0, self._busy - 1)
            if self.dock is not None and self._busy == 0:
                self.dock.set_busy(False)
            if original is not None:
                try:
                    original(t)
                except Exception as exc:  # never leak a traceback to the user
                    QgsMessageLog.logMessage("Callback error: %r" % exc, "ExplorationMaps", Qgis.MessageLevel.Critical)
                    self.notify("critical", "ExplorationMaps", "Something went wrong: %s" % exc)

        task.callback = done
        QgsApplication.taskManager().addTask(task)
        return task

    # ---- messages --------------------------------------------------------
    def notify(self, level, title, text, duration=8):
        try:
            self.iface.messageBar().pushMessage(title, text, _LEVELS.get(level, Qgis.MessageLevel.Info), duration)
        except Exception:
            QgsMessageLog.logMessage("%s: %s" % (title, text), "ExplorationMaps")

    def notify_error(self, title, err):
        self.notify("warning", title, err.message, duration=12)

    def zoom_to(self, layer):
        if layer is None:
            return
        canvas = self.iface.mapCanvas()
        rect = layer.extent()
        if rect.isEmpty() and rect.width() == 0:
            return
        tr = QgsCoordinateTransform(layer.crs(), canvas.mapSettings().destinationCrs(), QgsProject.instance())
        rect = tr.transformBoundingBox(rect)
        rect.scale(1.3)  # ~15% padding each side
        canvas.setExtent(rect)
        canvas.refresh()

    # ---- settings --------------------------------------------------------
    def open_settings(self):
        from .settings_dialog import SettingsDialog

        dlg = SettingsDialog(self.run_task, self.iface.mainWindow())
        self._settings_dlg = dlg
        try:
            dlg.exec()
        finally:
            dlg.cancel_signin()
            self._settings_dlg = None

    # ---- shared helpers --------------------------------------------------
    def _exec_box(self, box):
        """Run a message box and return the button the user clicked."""
        box.exec()
        return box.clickedButton()

    def require_key(self, action):
        """True when an API key is saved. Otherwise explains that `action`
        needs a free account and offers the settings; returns False."""
        if api.get_api_key():
            return True
        box = QMessageBox(self.iface.mainWindow())
        box.setWindowTitle("Sign in needed")
        box.setIcon(QMessageBox.Icon.Information)
        box.setText("%s needs a free ExplorationMaps account.\nLoading claims does not need one." % action)
        settings_btn = box.addButton("Open Settings", QMessageBox.ButtonRole.AcceptRole)
        box.addButton(QMessageBox.StandardButton.Cancel)
        if self._exec_box(box) is settings_btn:
            self.open_settings()
        return False

    def default_title(self, vector_layers):
        title = (self.last_context or {}).get("title")
        return ("%s – Mineral Claims" % title) if title else export.default_title(vector_layers)

    def _open_web_url(self, url):
        """Open an http(s) link in the browser; False when it cannot be opened."""
        if not api.is_web_url(url):
            return False
        return bool(QDesktopServices.openUrl(QUrl(url)))

    # ---- export ----------------------------------------------------------
    def export_figure(self):
        from .export_dialog import ExportDialog

        if not self.require_key("Exporting a figure"):
            return
        project = QgsProject.instance()
        vector_layers = export.visible_vector_layers(project)
        if not vector_layers:
            self.notify("warning", "ExplorationMaps", "There are no visible vector layers to export. Load claims first.")
            return
        ctx = self.last_context or {}
        dlg = ExportDialog(project, self.default_title(vector_layers), ctx.get("province_label", ""), self.iface.mainWindow())
        if dlg.exec() != QDialog.DialogCode.Accepted:
            return
        options = dlg.options()
        canvas = self.iface.mapCanvas()
        QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
        if self.dock is not None:
            self.dock.set_status("Preparing figure data...")
        try:
            requests = export.prepare_export(options, canvas.extent(), canvas.mapSettings().destinationCrs(), project)
        except export.ExportError as exc:
            self._export_failed(str(exc))
            return
        except Exception as exc:
            self._export_failed("Could not prepare the export: %s" % exc)
            return
        finally:
            QApplication.restoreOverrideCursor()
        task = api.ExportTask(requests, lambda t, o=options: self._on_exported(t, o))
        if self.dock is not None:
            task.statusChanged.connect(self.dock.set_status)
        self.run_task(task, "Exporting figure...")

    def _export_failed(self, message):
        if self.dock is not None:
            self.dock.set_status(message, error=True)
        self.notify("warning", "Export failed", message, duration=15)

    def _on_exported(self, task, options):
        outputs = task.result_data or []
        saved = []
        if outputs:
            try:
                saved = export.save_outputs(options.folder, options.basename, outputs)
            except OSError as exc:
                self._export_failed("Could not save the file: %s" % exc)
                return
        for fmt, err in task.errors:
            if err.is_auth:
                msg = "Your API key was not accepted. Check or add a free key in Settings. (%s)" % err.message
            else:
                msg = "%s export failed: %s" % (fmt.upper(), err.message)
            self._export_failed(msg)
        if task.error is not None and not task.errors and task.error.code != "CANCELED":
            self._export_failed(task.error.message)
        if not saved:
            return
        footer = any(o["footer"] for o in outputs)
        remaining = next((o["remaining"] for o in outputs if o["remaining"]), "")
        text = "Saved %s" % ", ".join(os.path.basename(p) for p in saved)
        if remaining != "":
            text += " (%s exports remaining)" % remaining
        if footer:
            text += ". Pro removes the ExplorationMaps footer."
        brand_kit = next((o.get("brand_kit", "") for o in outputs if o.get("brand_kit")), "")
        if brand_kit:
            text += ("" if text.endswith(".") else ".") + " Brand kit: %s." % brand_kit
        if self.dock is not None:
            self.dock.set_status(text)
        bar = self.iface.messageBar()
        widget = bar.createMessage("ExplorationMaps", text)
        button = QPushButton("Open folder")
        folder = os.path.dirname(saved[0])
        button.clicked.connect(lambda: QDesktopServices.openUrl(QUrl.fromLocalFile(folder)))
        widget.layout().addWidget(button)
        bar.pushWidget(widget, Qgis.MessageLevel.Success, 0)

    # ---- open in ExplorationMaps -----------------------------------------
    def open_in_explorationmaps(self):
        from .open_dialog import OpenDialog

        if not self.require_key("Opening a map in ExplorationMaps"):
            return
        project = QgsProject.instance()
        vector_layers = export.visible_vector_layers(project)
        if not vector_layers:
            self.notify("warning", "ExplorationMaps", "There are no visible vector layers to send. Load claims first.")
            return
        dlg = OpenDialog(project, self.default_title(vector_layers), self.iface.mainWindow())
        if dlg.exec() != QDialog.DialogCode.Accepted:
            return
        self.send_open(dlg.options())

    def send_open(self, options):
        """Build the payload (GUI thread) and send it on a background task."""
        province = (self.last_context or {}).get("province")
        QApplication.setOverrideCursor(Qt.CursorShape.WaitCursor)
        if self.dock is not None:
            self.dock.set_status("Preparing the map...")
        try:
            _payload, body = open_map.prepare_open(options, QgsProject.instance(), province)
        except open_map.OpenMapError as exc:
            self._open_failed(str(exc))
            return None
        except Exception as exc:
            self._open_failed("Could not prepare the map: %s" % exc)
            return None
        finally:
            QApplication.restoreOverrideCursor()
        task = api.OpenTask(body, self._on_opened)
        if self.dock is not None:
            task.statusChanged.connect(self.dock.set_status)
        return self.run_task(task, "Saving the map to your account...")

    def _open_failed(self, message):
        if self.dock is not None:
            self.dock.set_status(message, error=True)
        self.notify("warning", "Open in ExplorationMaps", message, duration=15)

    def _on_opened(self, task):
        if task.error is not None:
            if task.error.code == "CANCELED":
                if self.dock is not None:
                    self.dock.set_status("Canceled.")
            else:
                self._open_failed(task.error.message)
            return
        data = task.result_data
        url = data["editor_url"]
        opened = self._open_web_url(url)
        text = "Map saved to your ExplorationMaps account. Opening it in your browser."
        if data["warnings"]:
            text += " " + " ".join(data["warnings"])
        self.notify("success", "ExplorationMaps", text, duration=15)
        if self.dock is not None:
            status = "Map saved: %s." % data.get("title", "")
            if not opened:
                status = "Map saved, but the browser could not be opened. Open this link: %s" % url
            self.dock.set_status(status)

    # ---- watch claims ----------------------------------------------------
    def watch_claims(self):
        if not self.require_key("Watching claims"):
            return
        selection = open_map.watch_selection(QgsProject.instance())
        if not selection.ids:
            self.notify("warning", "ExplorationMaps", "Load claims first.")
            return
        provinces = selection.provinces or [(self.last_context or {}).get("province") or "bc"]
        if any(p != "bc" for p in provinces):
            self.notify("info", "ExplorationMaps", "Claim alerts cover British Columbia only for now.")
            return
        count = len(selection.ids)
        if count > open_map.MAX_WATCH_CLAIMS:
            self.notify(
                "warning", "ExplorationMaps",
                "Too many claims to watch at once (%d). The limit is %d. Load a smaller set of claims and try again."
                % (count, open_map.MAX_WATCH_CLAIMS),
                duration=12,
            )
            return
        box = QMessageBox(self.iface.mainWindow())
        box.setWindowTitle("Watch claims")
        box.setIcon(QMessageBox.Icon.Question)
        box.setText(
            "Watch %d claim%s%s?\nExplorationMaps emails you before their good-to dates. "
            "Free accounts watch 3 claims; Pro watches 50."
            % (count, "" if count == 1 else "s", (" for %s" % selection.holder) if selection.holder else "")
        )
        ok_btn = box.addButton(QMessageBox.StandardButton.Ok)
        box.addButton(QMessageBox.StandardButton.Cancel)
        if self._exec_box(box) is not ok_btn:
            return
        self.send_watch(provinces[0], selection.ids)

    def send_watch(self, province, claim_ids):
        task = api.WatchTask(province, claim_ids, self._on_watched)
        if self.dock is not None:
            task.statusChanged.connect(self.dock.set_status)
        return self.run_task(task, "Adding claims to your watchlist...")

    def _on_watched(self, task):
        if task.error is not None:
            if task.error.code != "CANCELED":
                if self.dock is not None:
                    self.dock.set_status(task.error.message, error=True)
                self.notify_error("Watch claims failed", task.error)
            return
        data = task.result_data
        message = str(data["message"])
        if self.dock is not None:
            self.dock.set_status(message)
        box = QMessageBox(self.iface.mainWindow())
        box.setWindowTitle("Watch claims")
        box.setIcon(QMessageBox.Icon.Information)
        box.setText(message)
        manage_btn = box.addButton("Manage alerts", QMessageBox.ButtonRole.ActionRole)
        upgrade_btn = None
        if (data.get("over_limit") or 0) > 0:
            upgrade_btn = box.addButton("Upgrade", QMessageBox.ButtonRole.ActionRole)
        box.addButton(QMessageBox.StandardButton.Close)
        clicked = self._exec_box(box)
        if clicked is manage_btn:
            self._open_web_url(data.get("manage_url"))
        elif upgrade_btn is not None and clicked is upgrade_btn:
            self._open_web_url(data.get("upgrade_url"))
