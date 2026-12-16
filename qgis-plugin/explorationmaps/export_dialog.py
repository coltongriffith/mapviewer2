# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Export figure dialog."""

import os

from qgis.core import QgsSettings
from qgis.PyQt.QtCore import Qt
from qgis.PyQt.QtWidgets import (
    QCheckBox,
    QComboBox,
    QDialog,
    QDialogButtonBox,
    QFileDialog,
    QFormLayout,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    QVBoxLayout,
    QWidget,
)

from . import export

KEY_FOLDER = "explorationmaps/export_folder"
KEY_BRAND = "explorationmaps/export_brand"


class ExportDialog(QDialog):
    def __init__(self, project, default_title, default_subtitle, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Export figure")
        self.setMinimumWidth(480)
        self._project = project
        form = QFormLayout()

        self.title_edit = QLineEdit(default_title)
        self.title_edit.setMaxLength(120)
        self.subtitle_edit = QLineEdit(default_subtitle)
        self.subtitle_edit.setMaxLength(160)
        form.addRow("Title", self.title_edit)
        form.addRow("Subtitle", self.subtitle_edit)

        self.layer_list = QListWidget()
        self.layer_list.setMinimumHeight(120)
        for layer in export.visible_vector_layers(project):
            item = QListWidgetItem(layer.name())
            item.setFlags(item.flags() | Qt.ItemFlag.ItemIsUserCheckable)
            checked = export.plugin_role(layer) is not None
            item.setCheckState(Qt.CheckState.Checked if checked else Qt.CheckState.Unchecked)
            item.setData(Qt.ItemDataRole.UserRole, layer.id())
            self.layer_list.addItem(item)
        form.addRow("Layers (max %d)" % export.MAX_LAYERS, self.layer_list)

        self.layout_combo = QComboBox()
        for key, (label, _aspect) in export.LAYOUTS.items():
            self.layout_combo.addItem(label, key)
        form.addRow("Layout", self.layout_combo)

        self.frame_combo = QComboBox()
        has_subject = any(export.plugin_role(layer) == "subject" for layer in export.visible_vector_layers(project))
        if has_subject:
            self.frame_combo.addItem("Subject claims (recommended)", "subject")
        self.frame_combo.addItem("Current map view", "view")
        form.addRow("Frame", self.frame_combo)

        self.format_combo = QComboBox()
        self.format_combo.addItem("PNG", "png")
        self.format_combo.addItem("PDF", "pdf")
        self.format_combo.addItem("PNG + PDF", "both")
        form.addRow("Format", self.format_combo)

        self.backdrop_check = QCheckBox("Include visible basemap/raster layers as backdrop")
        has_raster = bool(export.visible_raster_layers(project))
        self.backdrop_check.setChecked(has_raster)
        self.backdrop_check.setEnabled(has_raster)
        form.addRow("", self.backdrop_check)

        self.brand_check = QCheckBox("Use my brand kit (Pro and Company)")
        self.brand_check.setChecked(bool(QgsSettings().value(KEY_BRAND, True, type=bool)))
        form.addRow("", self.brand_check)

        folder_row = QWidget()
        hl = QHBoxLayout(folder_row)
        hl.setContentsMargins(0, 0, 0, 0)
        default_folder = str(QgsSettings().value(KEY_FOLDER, "") or "") or os.path.expanduser("~")
        self.folder_edit = QLineEdit(default_folder)
        browse = QPushButton("Browse...")
        browse.clicked.connect(self._browse)
        hl.addWidget(self.folder_edit, 1)
        hl.addWidget(browse)
        form.addRow("Output folder", folder_row)

        self.base_edit = QLineEdit("exploration-map")
        form.addRow("File name", self.base_edit)

        layout = QVBoxLayout(self)
        layout.addLayout(form)
        self.hint = QLabel("")
        self.hint.setStyleSheet("color: #b00020;")
        layout.addWidget(self.hint)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        buttons.button(QDialogButtonBox.StandardButton.Ok).setText("Export")
        buttons.accepted.connect(self._accept)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)

    def _browse(self):
        folder = QFileDialog.getExistingDirectory(self, "Output folder", self.folder_edit.text())
        if folder:
            self.folder_edit.setText(folder)

    def selected_layer_ids(self):
        ids = []
        for i in range(self.layer_list.count()):
            item = self.layer_list.item(i)
            if item.checkState() == Qt.CheckState.Checked:
                ids.append(item.data(Qt.ItemDataRole.UserRole))
        return ids

    def _accept(self):
        ids = self.selected_layer_ids()
        if not ids:
            self.hint.setText("Tick at least one layer.")
            return
        if len(ids) > export.MAX_LAYERS:
            self.hint.setText("Too many layers: the maximum is %d." % export.MAX_LAYERS)
            return
        if not self.folder_edit.text().strip():
            self.hint.setText("Choose an output folder.")
            return
        self.accept()

    def options(self):
        folder = self.folder_edit.text().strip()
        QgsSettings().setValue(KEY_FOLDER, folder)
        QgsSettings().setValue(KEY_BRAND, self.brand_check.isChecked())
        return export.ExportOptions(
            title=self.title_edit.text().strip(),
            subtitle=self.subtitle_edit.text().strip(),
            layer_ids=self.selected_layer_ids(),
            layout=self.layout_combo.currentData(),
            fmt=self.format_combo.currentData(),
            backdrop=self.backdrop_check.isChecked(),
            frame=self.frame_combo.currentData(),
            brand=self.brand_check.isChecked(),
            folder=folder,
            basename=export.safe_basename(self.base_edit.text()),
        )
