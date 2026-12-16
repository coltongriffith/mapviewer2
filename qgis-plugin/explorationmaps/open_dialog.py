# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Open in ExplorationMaps dialog."""

from qgis.PyQt.QtCore import Qt
from qgis.PyQt.QtWidgets import (
    QCheckBox,
    QDialog,
    QDialogButtonBox,
    QFormLayout,
    QLabel,
    QLineEdit,
    QListWidget,
    QListWidgetItem,
    QVBoxLayout,
)

from . import export, open_map

NOTE = "Saves a map in your ExplorationMaps account and opens it in your browser for styling."


class OpenDialog(QDialog):
    def __init__(self, project, default_title, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Open in ExplorationMaps")
        self.setMinimumWidth(560)
        visible = export.visible_vector_layers(project)
        self._has_claims = bool(open_map.claim_layers(visible))
        form = QFormLayout()

        self.title_edit = QLineEdit(default_title)
        self.title_edit.setMaxLength(open_map.MAX_TITLE_CHARS)
        form.addRow("Title", self.title_edit)

        self.neighbours_check = QCheckBox("Include neighbouring claims")
        self.neighbours_check.setChecked(True)
        self.neighbours_check.setVisible(open_map.has_subject_and_neighbour(visible))
        form.addRow("", self.neighbours_check)

        self.layer_list = QListWidget()
        self.layer_list.setMinimumHeight(110)
        for i, layer in enumerate(open_map.own_layers(visible)):
            item = QListWidgetItem(layer.name())
            item.setFlags(item.flags() | Qt.ItemFlag.ItemIsUserCheckable)
            checked = i < open_map.DEFAULT_OTHER_CHECKED
            item.setCheckState(Qt.CheckState.Checked if checked else Qt.CheckState.Unchecked)
            item.setData(Qt.ItemDataRole.UserRole, layer.id())
            self.layer_list.addItem(item)
        self.layers_label = QLabel("Your layers (up to %d)" % open_map.MAX_OTHER_LAYERS)
        if self.layer_list.count():
            form.addRow(self.layers_label, self.layer_list)
        else:
            self.layers_label.hide()
            self.layer_list.hide()

        layout = QVBoxLayout(self)
        layout.addLayout(form)
        note = QLabel(NOTE)
        note.setWordWrap(True)
        layout.addWidget(note)
        self.hint = QLabel("")
        self.hint.setWordWrap(True)
        self.hint.setStyleSheet("color: #b00020;")
        layout.addWidget(self.hint)
        self.buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        self.ok_button = self.buttons.button(QDialogButtonBox.StandardButton.Ok)
        self.ok_button.setText("Open")
        self.buttons.accepted.connect(self.accept)
        self.buttons.rejected.connect(self.reject)
        layout.addWidget(self.buttons)
        self.layer_list.itemChanged.connect(lambda _item: self._validate())
        self._validate()

    def selected_layer_ids(self):
        ids = []
        for i in range(self.layer_list.count()):
            item = self.layer_list.item(i)
            if item.checkState() == Qt.CheckState.Checked:
                ids.append(item.data(Qt.ItemDataRole.UserRole))
        return ids

    def _validate(self):
        count = len(self.selected_layer_ids())
        message = ""
        if count > open_map.MAX_OTHER_LAYERS:
            message = "You ticked %d layers. Tick %d or fewer." % (count, open_map.MAX_OTHER_LAYERS)
        elif count == 0 and not self._has_claims:
            message = "Tick at least one layer."
        self.hint.setText(message)
        self.ok_button.setEnabled(not message)

    def options(self):
        return open_map.OpenOptions(
            title=self.title_edit.text().strip(),
            layer_ids=self.selected_layer_ids(),
            include_neighbours=self.neighbours_check.isChecked(),
        )
