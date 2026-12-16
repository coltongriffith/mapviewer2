# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""GeoJSON claims -> styled memory layers. No GUI dependencies."""

from qgis.core import (
    Qgis,
    QgsFeature,
    QgsFillSymbol,
    QgsGeometry,
    QgsLinePatternFillSymbolLayer,
    QgsMessageLog,
    QgsPalLayerSettings,
    QgsProject,
    QgsRuleBasedRenderer,
    QgsTextBufferSettings,
    QgsTextFormat,
    QgsVectorLayer,
    QgsVectorLayerSimpleLabeling,
)
from qgis.PyQt.QtCore import QDate, Qt
from qgis.PyQt.QtGui import QColor, QFont

from .compat import make_field

DASH = "–"

FIELD_SPECS = [
    ("holder", "string"),
    ("claim_id", "string"),
    ("claim_name", "string"),
    ("hectares", "double"),
    ("good_to_date", "date"),
    ("expiry_flag", "bool"),
    ("days_to_expiry", "int"),
    ("province", "string"),
    ("title_type", "string"),
    ("protected", "bool"),
    ("role", "string"),
    ("source", "string"),
    ("retrieved", "date"),
    ("label", "string"),
]

# Colours / widths (widths in mm)
SUBJECT_FILL = "#C65322"
SUBJECT_FILL_ALPHA = 0.45
SUBJECT_STROKE = "#7A2E0E"
SUBJECT_STROKE_MM = 0.5
EXPIRY_STROKE = "#D22B2B"
EXPIRY_STROKE_MM = 0.8
NEIGHBOUR_FILL = "#8C979C"
NEIGHBOUR_FILL_ALPHA = 0.22
NEIGHBOUR_STROKE = "#6B777D"
NEIGHBOUR_STROKE_MM = 0.26
SUBJECT_LABEL_COLOR = "#142126"
NEIGHBOUR_LABEL_COLOR = "#4A555A"

EXPIRY_RULE_LABEL = "Good-to date passed or within 12 months"

ROLE_PROP = "explorationmaps/role"
SOURCE_PROP = "explorationmaps/source"
ATTRIBUTION_PROP = "explorationmaps/attribution"
RETRIEVED_PROP = "explorationmaps/retrieved"


# --------------------------------------------------------------------------
# Geometry
# --------------------------------------------------------------------------

def _ring_wkt(ring):
    return "(" + ", ".join("%r %r" % (float(p[0]), float(p[1])) for p in ring) + ")"


def geojson_to_multipolygon(geometry):
    """GeoJSON Polygon / MultiPolygon dict -> QgsGeometry MultiPolygon (or None)."""
    if not isinstance(geometry, dict):
        return None
    gtype = geometry.get("type")
    coords = geometry.get("coordinates")
    if not coords:
        return None
    if gtype == "Polygon":
        polygons = [coords]
    elif gtype == "MultiPolygon":
        polygons = coords
    else:
        return None
    try:
        parts = ["(" + ", ".join(_ring_wkt(r) for r in poly) + ")" for poly in polygons if poly]
        if not parts:
            return None
        geom = QgsGeometry.fromWkt("MultiPolygon (" + ", ".join(parts) + ")")
    except (TypeError, ValueError, IndexError):
        return None
    if geom is None or geom.isNull() or geom.isEmpty():
        return None
    return geom


def _date(value):
    if not value:
        return None
    d = QDate.fromString(str(value)[:10], Qt.DateFormat.ISODate)
    return d if d.isValid() else None


def _num(value, cast):
    if value is None or value == "":
        return None
    try:
        return cast(value)
    except (TypeError, ValueError):
        return None


def _str(value):
    return None if value is None else str(value)


# --------------------------------------------------------------------------
# Building layers
# --------------------------------------------------------------------------

class LoadResult:
    """What build_layers() produced."""

    def __init__(self):
        self.group_name = ""
        self.subject_layer = None
        self.neighbour_layer = None
        self.extent_layer = None
        self.layers = []  # top to bottom
        self.n_subject = 0
        self.n_neighbour = 0
        self.n_extent = 0
        self.n_expiring = 0
        self.n_skipped = 0
        self.warnings = []
        self.holder = ""
        self.title = ""
        self.attribution = ""
        self.source = ""
        self.retrieved = ""
        self.truncated = False

    @property
    def primary_layer(self):
        return self.subject_layer or self.extent_layer or self.neighbour_layer


def _new_layer(name):
    layer = QgsVectorLayer("MultiPolygon?crs=EPSG:4326", name, "memory")
    layer.dataProvider().addAttributes([make_field(n, k) for n, k in FIELD_SPECS])
    layer.updateFields()
    return layer


def _feature_size(props, geom):
    ha = _num(props.get("hectares"), float)
    return ha if ha is not None else geom.area()


def _fill_layer(layer, items, meta, role):
    """items: list of (props, QgsGeometry). Adds features, labelling the
    largest feature of each holder once."""
    best = {}
    for idx, (props, geom) in enumerate(items):
        holder = props.get("holder") or ""
        size = _feature_size(props, geom)
        if holder not in best or size > best[holder][0]:
            best[holder] = (size, idx)
    label_idx = {v[1]: k for k, v in best.items()}
    retrieved = _date(meta.get("retrieved_at"))
    fields = layer.fields()
    feats = []
    for idx, (props, geom) in enumerate(items):
        f = QgsFeature(fields)
        f.setGeometry(geom)
        vals = {
            "holder": _str(props.get("holder")),
            "claim_id": _str(props.get("claim_id")),
            "claim_name": _str(props.get("claim_name")),
            "hectares": _num(props.get("hectares"), float),
            "good_to_date": _date(props.get("good_to_date")),
            "expiry_flag": bool(props.get("expiry_flag")) if props.get("expiry_flag") is not None else None,
            "days_to_expiry": _num(props.get("days_to_expiry"), int),
            "province": _str(props.get("province")),
            "title_type": _str(props.get("title_type")),
            "protected": bool(props.get("protected")) if props.get("protected") is not None else None,
            "role": role,
            "source": _str(props.get("source") or meta.get("source")),
            "retrieved": retrieved,
            "label": label_idx.get(idx),
        }
        for name, value in vals.items():
            f.setAttribute(name, value)
        feats.append(f)
    layer.dataProvider().addFeatures(feats)
    layer.updateExtents()


def _expiry_symbol():
    sym = QgsFillSymbol.createSimple({
        "color": "198,83,34,115",
        "outline_color": EXPIRY_STROKE,
        "outline_width": str(EXPIRY_STROKE_MM),
        "outline_width_unit": "MM",
    })
    pattern = QgsLinePatternFillSymbolLayer()
    pattern.setLineAngle(45.0)
    pattern.setDistance(1.8)
    pattern.setColor(QColor(EXPIRY_STROKE))
    pattern.setLineWidth(0.3)
    sym.appendSymbolLayer(pattern)
    return sym


def _subject_symbol():
    c = QColor(SUBJECT_FILL)
    c.setAlphaF(SUBJECT_FILL_ALPHA)
    return QgsFillSymbol.createSimple({
        "color": "%d,%d,%d,%d" % (c.red(), c.green(), c.blue(), c.alpha()),
        "outline_color": SUBJECT_STROKE,
        "outline_width": str(SUBJECT_STROKE_MM),
        "outline_width_unit": "MM",
    })


def _neighbour_symbol():
    c = QColor(NEIGHBOUR_FILL)
    c.setAlphaF(NEIGHBOUR_FILL_ALPHA)
    return QgsFillSymbol.createSimple({
        "color": "%d,%d,%d,%d" % (c.red(), c.green(), c.blue(), c.alpha()),
        "outline_color": NEIGHBOUR_STROKE,
        "outline_width": str(NEIGHBOUR_STROKE_MM),
        "outline_width_unit": "MM",
    })


def style_subject(layer):
    root = QgsRuleBasedRenderer.Rule(None)
    root.appendChild(QgsRuleBasedRenderer.Rule(_expiry_symbol(), 0, 0, '"expiry_flag"', EXPIRY_RULE_LABEL))
    root.appendChild(QgsRuleBasedRenderer.Rule(_subject_symbol(), 0, 0, "ELSE", "Subject claims"))
    layer.setRenderer(QgsRuleBasedRenderer(root))
    _apply_labels(layer, bold=True, size=9.0, color=SUBJECT_LABEL_COLOR)


EXTENT_FILL = "#4F86B5"


def style_extent(layer):
    """Claims from an extent search: no subject, so a neutral fill, with the
    same expiry rule as subject claims."""
    c = QColor(EXTENT_FILL)
    c.setAlphaF(0.3)
    plain = QgsFillSymbol.createSimple({
        "color": "%d,%d,%d,%d" % (c.red(), c.green(), c.blue(), c.alpha()),
        "outline_color": "#2C4A63",
        "outline_width": "0.3",
        "outline_width_unit": "MM",
    })
    root = QgsRuleBasedRenderer.Rule(None)
    root.appendChild(QgsRuleBasedRenderer.Rule(_expiry_symbol(), 0, 0, '"expiry_flag"', EXPIRY_RULE_LABEL))
    root.appendChild(QgsRuleBasedRenderer.Rule(plain, 0, 0, "ELSE", "Claims in extent"))
    layer.setRenderer(QgsRuleBasedRenderer(root))
    _apply_labels(layer, bold=False, size=8.0, color=SUBJECT_LABEL_COLOR)


def style_neighbour(layer):
    from qgis.core import QgsSingleSymbolRenderer

    layer.setRenderer(QgsSingleSymbolRenderer(_neighbour_symbol()))
    _apply_labels(layer, bold=False, size=7.5, color=NEIGHBOUR_LABEL_COLOR)


def _apply_labels(layer, bold, size, color):
    fmt = QgsTextFormat()
    font = QFont()
    font.setBold(bold)
    fmt.setFont(font)
    fmt.setSize(size)
    fmt.setColor(QColor(color))
    buf = QgsTextBufferSettings()
    buf.setEnabled(True)
    buf.setSize(1.0)
    buf.setColor(QColor("white"))
    fmt.setBuffer(buf)
    settings = QgsPalLayerSettings()
    settings.fieldName = "label"
    settings.isExpression = False
    settings.setFormat(fmt)
    layer.setLabeling(QgsVectorLayerSimpleLabeling(settings))
    layer.setLabelsEnabled(True)


def _decorate(layer, role, meta):
    layer.setCustomProperty(ROLE_PROP, role)
    layer.setCustomProperty(SOURCE_PROP, str(meta.get("source") or ""))
    layer.setCustomProperty(ATTRIBUTION_PROP, str(meta.get("attribution") or ""))
    layer.setCustomProperty(RETRIEVED_PROP, str(meta.get("retrieved_at") or ""))
    try:
        md = layer.metadata()
        if meta.get("attribution"):
            md.setRights([str(meta["attribution"])])
        abstract = "Mineral claims loaded by the ExplorationMaps plugin. %s" % (meta.get("disclaimer") or "")
        md.setAbstract(abstract.strip())
        layer.setMetadata(md)
    except (AttributeError, RuntimeError) as error:
        # Metadata is best effort; the layer is usable without it.
        QgsMessageLog.logMessage("Could not set layer metadata: %s" % error, "ExplorationMaps", Qgis.MessageLevel.Info)


def build_layers(collection, title=None, holder=None):
    """Convert a merged GeoJSON FeatureCollection into styled memory layers.

    title  - company/holder name used for the group name
    holder - registry holder used in the subject layer name (defaults to the
             first subject feature's holder)
    """
    meta = collection.get("meta") or {}
    buckets = {"subject": [], "neighbour": [], "extent": []}
    result = LoadResult()
    for feat in collection.get("features") or []:
        props = feat.get("properties") or {}
        geom = geojson_to_multipolygon(feat.get("geometry"))
        if geom is None:
            result.n_skipped += 1
            continue
        role = props.get("role") if props.get("role") in buckets else "subject"
        buckets[role].append((props, geom))

    first_holder = ""
    if buckets["subject"]:
        first_holder = str(buckets["subject"][0][0].get("holder") or "")
    result.holder = holder or first_holder
    result.title = title or result.holder or "Claims in extent"
    result.attribution = str(meta.get("attribution") or "")
    result.source = str(meta.get("source") or "")
    result.retrieved = str(meta.get("retrieved_at") or "")
    result.truncated = bool(meta.get("truncated"))
    result.warnings = [str(w) for w in (meta.get("warnings") or [])]
    is_extent = bool(buckets["extent"]) and not buckets["subject"]
    result.group_name = "ExplorationMaps %s %s" % (DASH, "Claims in extent" if is_extent and not title else result.title)

    if buckets["subject"]:
        name = "Subject claims %s %s" % (DASH, result.holder) if result.holder else "Subject claims"
        layer = _new_layer(name)
        _fill_layer(layer, buckets["subject"], meta, "subject")
        style_subject(layer)
        _decorate(layer, "subject", meta)
        result.subject_layer = layer
        result.n_subject = len(buckets["subject"])
        result.n_expiring = sum(1 for p, _ in buckets["subject"] if p.get("expiry_flag"))
        result.layers.append(layer)
    if buckets["extent"]:
        layer = _new_layer("Claims in extent")
        _fill_layer(layer, buckets["extent"], meta, "extent")
        style_extent(layer)
        _decorate(layer, "extent", meta)
        result.extent_layer = layer
        result.n_extent = len(buckets["extent"])
        result.n_expiring += sum(1 for p, _ in buckets["extent"] if p.get("expiry_flag"))
        result.layers.append(layer)
    if buckets["neighbour"]:
        layer = _new_layer("Neighbouring claims")
        _fill_layer(layer, buckets["neighbour"], meta, "neighbour")
        style_neighbour(layer)
        _decorate(layer, "neighbour", meta)
        result.neighbour_layer = layer
        result.n_neighbour = len(buckets["neighbour"])
        result.layers.append(layer)
    return result


def add_to_project(result, project=None):
    """Add the layers to the project inside a new top-level group."""
    project = project or QgsProject.instance()
    root = project.layerTreeRoot()
    group = root.insertGroup(0, result.group_name)
    for layer in result.layers:  # subject first -> drawn on top
        project.addMapLayer(layer, False)
        group.addLayer(layer)
    return group


def summary_text(result):
    parts = []
    if result.n_subject:
        parts.append("%d subject claims" % result.n_subject)
    if result.n_extent:
        parts.append("%d claims in extent" % result.n_extent)
    if result.n_neighbour:
        parts.append("%d neighbouring claims" % result.n_neighbour)
    text = ", ".join(parts) or "No claims"
    if result.n_expiring:
        text += "; %d flagged with a good-to date passed or within 12 months" % result.n_expiring
    return text
