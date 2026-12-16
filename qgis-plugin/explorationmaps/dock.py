# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""The ExplorationMaps dock widget."""

from qgis.core import QgsCoordinateReferenceSystem, QgsProject
from qgis.PyQt.QtCore import Qt, QTimer
from qgis.PyQt.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDockWidget,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QProgressBar,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from . import api, export, layers

DEFAULT_PROVINCES = [
    {"code": "bc", "label": "British Columbia", "enabled": True},
    {"code": "on", "label": "Ontario", "enabled": True},
    {"code": "qc", "label": "Quebec", "enabled": True},
]
ROLE = Qt.ItemDataRole.UserRole


class ExplorationMapsDock(QDockWidget):
    def __init__(self, plugin, parent=None):
        super().__init__("ExplorationMaps", parent)
        self.setObjectName("ExplorationMapsDock")
        self.plugin = plugin
        self.provinces = list(DEFAULT_PROVINCES)
        self._provinces_loaded = False
        self._search_seq = 0
        self._build_ui()
        self.set_provinces(self.provinces)

    # ---- UI -------------------------------------------------------------
    def _build_ui(self):
        body = QWidget()
        lay = QVBoxLayout(body)

        self.province_combo = QComboBox()
        lay.addWidget(self.province_combo)

        row = QHBoxLayout()
        self.search_edit = QLineEdit()
        self.search_edit.setPlaceholderText("Company, holder or ticker — e.g. Goliath Resources or GOT")
        self.search_edit.setClearButtonEnabled(True)
        self.search_edit.returnPressed.connect(self.search)
        self.search_btn = QPushButton("Search")
        self.search_btn.clicked.connect(self.search)
        row.addWidget(self.search_edit, 1)
        row.addWidget(self.search_btn)
        lay.addLayout(row)

        self.extent_btn = QPushButton("Search current map extent")
        self.extent_btn.clicked.connect(self.search_extent)
        lay.addWidget(self.extent_btn)

        self.results = QListWidget()
        self.results.setMinimumHeight(110)
        self.results.itemDoubleClicked.connect(lambda _item: self.load_claims())
        lay.addWidget(self.results, 1)

        self.neighbours_check = QCheckBox("Include neighbouring claims")
        self.neighbours_check.setChecked(True)
        lay.addWidget(self.neighbours_check)

        btn_row = QHBoxLayout()
        self.load_btn = QPushButton("Load Claims")
        self.load_btn.clicked.connect(self.load_claims)
        self.export_btn = QPushButton("Export Figure…")
        self.export_btn.clicked.connect(self.plugin.export_figure)
        btn_row.addWidget(self.load_btn)
        btn_row.addWidget(self.export_btn)
        lay.addLayout(btn_row)

        action_row = QHBoxLayout()
        self.open_btn = QPushButton("Open in ExplorationMaps")
        self.open_btn.setToolTip("Save the loaded claims and the layers you tick as a map in your account, then open it in your browser")
        self.open_btn.clicked.connect(self.plugin.open_in_explorationmaps)
        self.watch_btn = QPushButton("Watch claims")
        self.watch_btn.setToolTip("Get emails before the good-to dates of the loaded claims (British Columbia)")
        self.watch_btn.clicked.connect(self.plugin.watch_claims)
        action_row.addWidget(self.open_btn)
        action_row.addWidget(self.watch_btn)
        lay.addLayout(action_row)

        row2 = QHBoxLayout()
        self.settings_btn = QPushButton("Settings…")
        self.settings_btn.clicked.connect(self.plugin.open_settings)
        self.help_label = QLabel('<a href="%s">Help</a>' % api.HOMEPAGE_URL)
        self.help_label.setOpenExternalLinks(True)
        self.help_label.setTextInteractionFlags(Qt.TextInteractionFlag.TextBrowserInteraction)
        row2.addWidget(self.settings_btn)
        row2.addStretch(1)
        row2.addWidget(self.help_label)
        lay.addLayout(row2)

        self.progress = QProgressBar()
        self.progress.setRange(0, 0)  # indeterminate
        self.progress.setTextVisible(False)
        self.progress.setMaximumHeight(8)
        self.progress.hide()
        lay.addWidget(self.progress)
        self.status = QLabel("")
        self.status.setWordWrap(True)
        lay.addWidget(self.status)
        self.setWidget(body)

    # ---- state helpers --------------------------------------------------
    def set_status(self, text, error=False):
        self.status.setText(text)
        self.status.setStyleSheet("color: #b00020;" if error else "")

    def set_busy(self, busy, text=None):
        self.progress.setVisible(busy)
        if text:
            self.set_status(text)

    def province_code(self):
        return self.province_combo.currentData() or "bc"

    def province_label(self, code=None):
        code = code or self.province_code()
        for p in self.provinces:
            if p["code"] == code:
                return p["label"]
        return code.upper()

    def set_provinces(self, provinces):
        if not provinces:
            return
        self.provinces = list(provinces)
        current = self.province_combo.currentData()
        self.province_combo.blockSignals(True)
        self.province_combo.clear()
        model = self.province_combo.model()
        first_enabled = -1
        for i, p in enumerate(self.provinces):
            enabled = p.get("enabled", True)
            self.province_combo.addItem(p["label"] if enabled else "%s (coming soon)" % p["label"], p["code"])
            item = model.item(i) if hasattr(model, "item") else None
            if item is not None and not enabled:
                item.setEnabled(False)
            if enabled and first_enabled < 0:
                first_enabled = i
        idx = self.province_combo.findData(current) if current else -1
        if idx < 0 or not self.provinces[idx].get("enabled", True):
            idx = max(first_enabled, 0)
        self.province_combo.setCurrentIndex(idx)
        self.province_combo.blockSignals(False)

    def ensure_provinces(self):
        """Fetch the province list once (empty-query search)."""
        if self._provinces_loaded:
            return
        self._provinces_loaded = True
        self.plugin.run_task(api.SearchTask("", "", self._on_provinces), None)

    def _on_provinces(self, task):
        if task.error is not None:
            self._provinces_loaded = False  # retry next time the dock opens
            self.set_status(task.error.message, error=True)
            return
        self.set_provinces(task.result_data.get("provinces"))

    # ---- search ---------------------------------------------------------
    def search(self):
        text = self.search_edit.text().strip()
        if not text:
            self.set_status("Type a company, holder or ticker to search.")
            return
        self._search_seq += 1
        seq = self._search_seq
        task = api.SearchTask(text, self.province_code(), lambda t, s=seq, q=text: self._on_search(t, s, q))
        self.plugin.run_task(task, "Searching...")

    def _on_search(self, task, seq, text):
        if seq != self._search_seq:
            return  # a newer search superseded this one
        if task.error is not None:
            self.set_status(task.error.message, error=True)
            self.plugin.notify_error("Search failed", task.error)
            self.populate_results([], text)
            return
        results = task.result_data["results"]
        self.set_provinces(task.result_data.get("provinces"))
        self.populate_results(results, text)
        self.set_status("%d match%s." % (len(results), "" if len(results) == 1 else "es"))

    def populate_results(self, results, text):
        self.results.clear()
        for r in results:
            label = r["name"]
            if r.get("ticker"):
                label += "  [%s]" % r["ticker"]
            if r.get("kind") == "holder":
                label += "  (holder)"
            if r.get("claims") is not None:
                label += "  –  %s claims" % r["claims"]
            item = QListWidgetItem(label)
            item.setData(ROLE, dict(r))
            self.results.addItem(item)
        if text:
            row = QListWidgetItem('Search registry for holder "%s"' % text)
            row.setData(ROLE, {"name": text, "holder": text, "ticker": "", "kind": "holder",
                               "province": "", "registry_search": True})
            self.results.addItem(row)
        if self.results.count():
            self.results.setCurrentRow(0)

    # ---- load claims ----------------------------------------------------
    def selected_entry(self):
        item = self.results.currentItem()
        if item is not None:
            return item.data(ROLE)
        text = self.search_edit.text().strip()
        if text:
            return {"name": text, "holder": text, "ticker": "", "kind": "holder", "province": "",
                    "registry_search": True}
        return None

    def load_claims(self):
        entry = self.selected_entry()
        if entry is None:
            self.set_status("Search for a company or holder first, then select a result.")
            return
        province = entry.get("province") or self.province_code()
        ticker = entry.get("ticker") if entry.get("kind") == "company" else ""
        params = api.claims_params(
            province, holder=entry.get("holder") or entry["name"], ticker=ticker,
            neighbours=self.neighbours_check.isChecked(),
        )
        name = entry["name"]
        task = api.ClaimsTask(params, lambda t, e=entry, p=province: self._on_claims(t, e, p))
        task.statusChanged.connect(self.set_status)
        self.plugin.run_task(task, 'Loading claims for "%s"...' % name)

    def search_extent(self):
        canvas = self.plugin.iface.mapCanvas()
        rect = canvas.extent()
        if rect.isEmpty() or rect.isNull():
            self.set_status("The map extent is empty.", error=True)
            return
        crs = canvas.mapSettings().destinationCrs()
        bbox = export.canvas_extent_to_wgs84(rect, crs, QgsProject.instance())
        params = api.claims_params(self.province_code(), bbox=bbox)
        entry = {"name": "", "holder": "", "kind": "extent"}
        task = api.ClaimsTask(params, lambda t, e=entry, p=self.province_code(): self._on_claims(t, e, p))
        task.statusChanged.connect(self.set_status)
        self.plugin.run_task(task, "Loading claims in the current map extent...")

    def _on_claims(self, task, entry, province):
        if task.error is not None:
            if task.error.is_not_found:
                msg = "No claims found."
                self.set_status(msg)
                self.plugin.notify("info", "ExplorationMaps", msg)
            elif task.error.code == "CANCELED":
                self.set_status("Canceled.")
            else:
                self.set_status(task.error.message, error=True)
                self.plugin.notify_error("Could not load claims", task.error)
            return
        collection = task.result_data
        is_extent = entry.get("kind") == "extent"
        result = layers.build_layers(
            collection,
            title=None if is_extent else entry.get("name"),
            holder=None if is_extent else (entry.get("holder") or None),
        )
        if not result.layers:
            self.set_status("The server returned no usable claim geometries.", error=True)
            return
        project = QgsProject.instance()
        was_empty = not project.mapLayers()
        layers.add_to_project(result)
        self.plugin.last_context = {
            "title": result.title,
            "province": province,
            "province_label": self.province_label(province),
        }
        self.plugin.zoom_to(result.primary_layer)
        if was_empty:
            # QGIS gives an empty project the first layer's CRS (here geographic,
            # which draws northern claims stretched east-west) once the canvas
            # picks the layers up. Switch to Web Mercator after that has
            # happened; a project that already had layers is left alone.
            primary = result.primary_layer

            def use_web_mercator():
                if project.crs().isGeographic():
                    project.setCrs(QgsCoordinateReferenceSystem("EPSG:3857"))
                    self.plugin.zoom_to(primary)

            QTimer.singleShot(250, use_web_mercator)
        text = layers.summary_text(result)
        self.set_status(text)
        self.plugin.notify("success", "ExplorationMaps", "Loaded %s." % text)
        extra = list(result.warnings)
        if result.truncated:
            extra.append("Results were truncated by the server; zoom in or narrow the search for the full set.")
        if extra:
            self.plugin.notify("warning", "ExplorationMaps", " ".join(extra), duration=15)
