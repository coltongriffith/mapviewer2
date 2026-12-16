# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Payloads for "Open in ExplorationMaps" and "Watch claims". GUI-free (only
qgis.core), so it is unit testable offscreen."""

import json
import math
import re

from qgis.core import QgsCoordinateTransform, QgsGeometry, QgsProject

from .compat import geometry_kind, py_value
from .export import plugin_role, round_coords, visible_vector_layers, wgs84

# Server limits, checked here first so the user gets a clear message.
MAX_BODY_BYTES = 3_500_000
MAX_FEATURES_PER_LAYER = 5000
MAX_OTHER_LAYERS = 6
MAX_LAYERS = 24
MAX_ATTRIBUTES = 16
MAX_WATCH_CLAIMS = 1000
MAX_TITLE_CHARS = 160
DEFAULT_OTHER_CHECKED = 6

CLAIM_PROPS = ["claim_id", "holder", "claim_name", "hectares", "good_to_date", "title_type"]
GEOMETRY_TYPES = {"Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon"}
CLAIM_ID_PATTERN = re.compile(r"^[A-Za-z0-9.-]{1,40}$")
MAX_TEXT = 200


class OpenMapError(Exception):
    """A user-presentable error while preparing the data to send."""


class OpenOptions:
    def __init__(self, title="", layer_ids=None, include_neighbours=True):
        self.title = title
        self.layer_ids = list(layer_ids or [])  # the user's own layers to send
        self.include_neighbours = include_neighbours


# --------------------------------------------------------------------------
# Layer selection
# --------------------------------------------------------------------------

def claim_layers(layers):
    """Plugin claim layers among `layers`, subject first."""
    found = [layer for layer in layers if plugin_role(layer)]
    return sorted(found, key=lambda layer: plugin_role(layer) != "subject")


def own_layers(layers):
    return [layer for layer in layers if not plugin_role(layer)]


def has_subject_and_neighbour(layers):
    claims = claim_layers(layers)
    return any(plugin_role(c) == "subject" for c in claims) and any(plugin_role(c) != "subject" for c in claims)


def _all_layers(project):
    """Every vector layer in the project (layer-tree order), visible or not."""
    out = []
    for node in project.layerTreeRoot().findLayers():
        layer = node.layer()
        if layer is not None and hasattr(layer, "getFeatures") and layer.isValid():
            out.append(layer)
    return out


# --------------------------------------------------------------------------
# Attribute / geometry conversion
# --------------------------------------------------------------------------

def plain_value(value):
    """A JSON scalar (str, int, float, bool) for an attribute value, or None."""
    value = py_value(value)
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, int):
        return value
    text = str(value).strip()
    return text[:MAX_TEXT] if text else None


def _geometry_json(geom, to_wgs):
    if geom is None or geom.isNull() or geom.isEmpty():
        return None
    geom = QgsGeometry(geom)
    if geom.transform(to_wgs) != 0:
        return None
    geom.get().dropZValue()
    geom.get().dropMValue()
    try:
        gj = json.loads(geom.asJson(6))
    except ValueError:
        return None
    if gj.get("type") not in GEOMETRY_TYPES:
        return None
    gj["coordinates"] = round_coords(gj.get("coordinates"), 6)
    return gj


def _feature_properties(layer, feat, claim):
    names = [f.name() for f in layer.fields()]
    props = {}
    if claim:
        for name in CLAIM_PROPS:
            if name not in names:
                continue
            value = plain_value(feat[name])
            if value is None:
                continue
            if name == "good_to_date":
                value = str(value)[:10]
            props[name] = value
        return props
    for name in names:
        value = plain_value(feat[name])
        if value is None:
            continue
        props[name] = value
        if len(props) >= MAX_ATTRIBUTES:
            break
    return props


def layer_entry(layer, role, project=None):
    """One `layers[]` entry with every feature of the layer, or None when the
    layer has no usable feature. role: subject | neighbour | other."""
    claim = role != "other"
    kind = geometry_kind(layer)
    if kind is None or (claim and kind != "polygon"):
        return None
    if layer.featureCount() > MAX_FEATURES_PER_LAYER:
        raise OpenMapError(
            "The layer \"%s\" has %d features. The limit is %d per layer. "
            "Untick it, or narrow it down first." % (layer.name(), layer.featureCount(), MAX_FEATURES_PER_LAYER)
        )
    project = project or QgsProject.instance()
    to_wgs = QgsCoordinateTransform(layer.crs(), wgs84(), project.transformContext())
    features = []
    for feat in layer.getFeatures():
        gj = _geometry_json(feat.geometry(), to_wgs)
        if gj is None:
            continue
        if claim and not gj["type"].endswith("Polygon"):
            continue
        features.append({"type": "Feature", "properties": _feature_properties(layer, feat, claim), "geometry": gj})
    if not features:
        return None
    if len(features) > MAX_FEATURES_PER_LAYER:
        raise OpenMapError(
            "The layer \"%s\" has %d features. The limit is %d per layer." % (layer.name(), len(features), MAX_FEATURES_PER_LAYER)
        )
    return {"name": layer.name()[:80], "role": role, "features": {"type": "FeatureCollection", "features": features}}


# --------------------------------------------------------------------------
# Claim facts shared by the open and watch flows
# --------------------------------------------------------------------------

def _claim_values(layers, field):
    out = []
    for layer in layers:
        if layer.fields().indexOf(field) < 0:
            continue
        for feat in layer.getFeatures():
            value = py_value(feat[field])
            text = "" if value is None else str(value).strip()
            if text:
                out.append(text)
    return out


def layer_province(layers):
    """Lower-case province codes found on the claim layers' `province` field."""
    seen = []
    for value in _claim_values(layers, "province"):
        code = value.lower()
        if code not in seen:
            seen.append(code)
    return seen


def single_holder(layers):
    """The holder when every claim has the same one, else ''."""
    holders = set(_claim_values(layers, "holder"))
    return holders.pop() if len(holders) == 1 else ""


# --------------------------------------------------------------------------
# Open in ExplorationMaps
# --------------------------------------------------------------------------

def build_open_payload(title, claim_entries, other_entries, province, holder=""):
    """Assemble and size-check the /open body. Returns (payload, body_bytes)."""
    entries = list(claim_entries) + list(other_entries)
    if not entries:
        raise OpenMapError("There is nothing to send. Load claims or tick a layer with features.")
    if len(other_entries) > MAX_OTHER_LAYERS:
        raise OpenMapError("Too many of your own layers (%d). Send %d or fewer." % (len(other_entries), MAX_OTHER_LAYERS))
    if len(entries) > MAX_LAYERS:
        raise OpenMapError("Too many layers (%d). Send %d or fewer." % (len(entries), MAX_LAYERS))
    payload = {
        "province": province,
        "title": (title or "").strip()[:160] or "Mineral Claims",
        "layers": entries,
    }
    if holder:
        payload["holder"] = holder[:200]
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    if len(body) > MAX_BODY_BYTES:
        raise OpenMapError(
            "The data is too large to send (%.1f MB, limit %.1f MB). Untick the largest layers, "
            "or leave out the neighbouring claims." % (len(body) / 1e6, MAX_BODY_BYTES / 1e6)
        )
    return payload, body


def prepare_open(options, project=None, province_hint=None):
    """Turn OpenOptions into (payload, body_bytes). Runs on the GUI thread
    (reads the layers). Sends every feature, not clipped to the view."""
    project = project or QgsProject.instance()
    visible = visible_vector_layers(project)
    claims = claim_layers(visible)
    if not options.include_neighbours and any(plugin_role(c) == "subject" for c in claims):
        claims = [c for c in claims if plugin_role(c) == "subject"]
    chosen = set(options.layer_ids)
    others = [layer for layer in own_layers(visible) if layer.id() in chosen]
    if len(others) > MAX_OTHER_LAYERS:
        raise OpenMapError("Too many of your own layers (%d). Send %d or fewer." % (len(others), MAX_OTHER_LAYERS))
    claim_entries = []
    for layer in claims:
        role = "subject" if plugin_role(layer) == "subject" else "neighbour"
        entry = layer_entry(layer, role, project)
        if entry is not None:
            claim_entries.append(entry)
    other_entries = []
    for layer in others:
        entry = layer_entry(layer, "other", project)
        if entry is not None:
            other_entries.append(entry)
    subjects = [c for c in claims if plugin_role(c) == "subject"]
    provinces = layer_province(subjects or claims)
    province = provinces[0] if provinces else (province_hint or "bc")
    return build_open_payload(options.title, claim_entries, other_entries, province, single_holder(subjects))


# --------------------------------------------------------------------------
# Watch claims
# --------------------------------------------------------------------------

class WatchSelection:
    def __init__(self, ids=None, provinces=None, holder=""):
        self.ids = list(ids or [])
        self.provinces = list(provinces or [])
        self.holder = holder


def watch_selection(project=None):
    """Claim ids to watch: the subject claim layers if any, else all loaded
    plugin claim layers. De-duplicated, non-empty, in layer order."""
    project = project or QgsProject.instance()
    claims = claim_layers(_all_layers(project))
    subjects = [c for c in claims if plugin_role(c) == "subject"]
    source = subjects or claims
    ids = []
    seen = set()
    for value in _claim_values(source, "claim_id"):
        if value in seen or not CLAIM_ID_PATTERN.match(value):
            continue
        seen.add(value)
        ids.append(value)
    return WatchSelection(ids, layer_province(source), single_holder(source))
