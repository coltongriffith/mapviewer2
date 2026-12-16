# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Small Qt5 / Qt6 and QGIS 3.34 / 4.x compatibility helpers."""

from qgis.core import QgsField
from qgis.PyQt.QtCore import QMetaType, QVariant

_KINDS = {
    "string": ("QString", "String"),
    "int": ("Int", "Int"),
    "double": ("Double", "Double"),
    "bool": ("Bool", "Bool"),
    "date": ("QDate", "Date"),
}

_USE_QMETATYPE = None  # decided on first use


def _qmeta(kind):
    return getattr(QMetaType.Type, _KINDS[kind][0])


def _qvariant(kind):
    return getattr(QVariant, _KINDS[kind][1])


def make_field(name, kind):
    """Create a QgsField. kind: string|int|double|bool|date.

    QGIS >= 3.38 / Qt6 accepts QMetaType.Type; QGIS 3.34 on PyQt5 only
    accepts QVariant.Type. Probe once and remember.
    """
    global _USE_QMETATYPE
    if _USE_QMETATYPE is None:
        try:
            QgsField("probe", _qmeta("string"))
            _USE_QMETATYPE = True
        except (TypeError, AttributeError):
            _USE_QMETATYPE = False
    if _USE_QMETATYPE:
        return QgsField(name, _qmeta(kind))
    return QgsField(name, _qvariant(kind))


def is_null(value):
    """True for None and for QGIS/Qt NULL variants."""
    if value is None:
        return True
    checker = getattr(value, "isNull", None)
    if callable(checker):
        try:
            return bool(checker())
        except TypeError:
            return False
    return False


def py_value(value):
    """Convert an attribute value to a plain JSON-friendly python value."""
    if is_null(value):
        return None
    if hasattr(value, "toString") and not isinstance(value, str):
        # QDate / QDateTime
        try:
            return value.toString("yyyy-MM-dd")
        except Exception:  # pragma: no cover
            return str(value)
    return value


def geometry_kind(layer):
    """Return 'point', 'line', 'polygon' or None for a vector layer."""
    gt = layer.geometryType()
    name = getattr(gt, "name", None)
    if isinstance(name, str):
        mapped = {
            "PointGeometry": "point", "Point": "point",
            "LineGeometry": "line", "Line": "line",
            "PolygonGeometry": "polygon", "Polygon": "polygon",
        }.get(name)
        if mapped:
            return mapped
    try:
        return {0: "point", 1: "line", 2: "polygon"}.get(int(gt))
    except (TypeError, ValueError):
        return None
