# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Export payload building and backdrop rendering. GUI-free (needs only
qgis.core / QtGui images), so it is unit testable offscreen."""

import base64
import json
import os
import re

from qgis.core import (
    QgsCoordinateReferenceSystem,
    QgsCoordinateTransform,
    QgsFeatureRequest,
    QgsGeometry,
    QgsMapRendererParallelJob,
    QgsMapSettings,
    QgsProject,
    QgsRasterLayer,
    QgsRectangle,
    QgsVectorLayer,
)
from qgis.PyQt.QtCore import QBuffer, QIODevice, QSize
from qgis.PyQt.QtGui import QColor, QImage

from .compat import geometry_kind, py_value
from .layers import ATTRIBUTION_PROP, ROLE_PROP, SOURCE_PROP

# key -> (label, map-frame aspect ratio width/height)
LAYOUTS = {
    "letter_landscape": ("Letter landscape", 1.525),
    "a4_landscape": ("A4 landscape", 1.685),
    "slide_16_9": ("Slide 16:9", 2.22),
}
FORMATS = {"png": ["png"], "pdf": ["pdf"], "both": ["png", "pdf"]}

MAX_BODY_BYTES = 3_400_000  # hard server limit is 3.5 MB
MAX_LAYERS = 12
MAX_SIMPLIFY_RETRIES = 4
BACKDROP_WIDTH_PX = 1800
BACKDROP_JPEG_QUALITY = 85
MM_TO_PT = 2.835

PLUGIN_STYLES = {
    "subject": {"fill": "#C65322", "stroke": "#7A2E0E", "fill_opacity": 0.45, "stroke_width": 1.4},
    "neighbour": {"fill": "#8C979C", "stroke": "#6B777D", "fill_opacity": 0.22, "stroke_width": 0.75},
}
DEFAULT_OTHER_STYLE = {"fill": "#8C979C", "stroke": "#4A555A", "fill_opacity": 0.2, "stroke_width": 1.0}
PLUGIN_PROPS = ["role", "holder", "claim_id", "expiry_flag", "days_to_expiry", "hectares", "label"]


class ExportError(Exception):
    """A user-presentable export preparation error."""


class ExportOptions:
    def __init__(self, title="", subtitle="", layer_ids=None, layout="letter_landscape",
                 fmt="png", backdrop=False, folder="", basename="exploration-map", frame="view",
                 brand=True):
        self.title = title
        self.subtitle = subtitle
        self.layer_ids = list(layer_ids or [])
        self.layout = layout
        self.fmt = fmt  # png | pdf | both
        self.backdrop = backdrop
        self.folder = folder
        self.basename = basename
        self.frame = frame  # view | subject
        self.brand = brand  # False: ask the server to skip the account's brand kit


# --------------------------------------------------------------------------
# Project helpers
# --------------------------------------------------------------------------

def is_layer_visible(project, layer):
    """True when the layer and all its parent groups are ticked."""
    node = project.layerTreeRoot().findLayer(layer.id())
    if node is None:
        return False
    while node is not None and node.parent() is not None:
        if not node.itemVisibilityChecked():
            return False
        node = node.parent()
    return True


def visible_layers(project, kind):
    """Visible layers (top to bottom) of class QgsVectorLayer or QgsRasterLayer."""
    out = []
    for node in project.layerTreeRoot().findLayers():
        layer = node.layer()
        if layer is not None and isinstance(layer, kind) and layer.isValid() and is_layer_visible(project, layer):
            out.append(layer)
    return out


def visible_vector_layers(project):
    return visible_layers(project, QgsVectorLayer)


def visible_raster_layers(project):
    return visible_layers(project, QgsRasterLayer)


def plugin_role(layer):
    role = layer.customProperty(ROLE_PROP, "")
    return str(role) if role else None


def default_title(layers):
    """Company / holder name + ' - Mineral Claims' from plugin layers."""
    for layer in layers:
        if plugin_role(layer) == "subject":
            name = layer.name()
            for sep in ("–", " - "):
                if sep in name:
                    name = name.split(sep, 1)[1].strip()
                    break
            if name and name != "Subject claims":
                return "%s – Mineral Claims" % name
    return "Mineral Claims"


# --------------------------------------------------------------------------
# Geometry / extent
# --------------------------------------------------------------------------

def wgs84():
    return QgsCoordinateReferenceSystem("EPSG:4326")


def web_mercator():
    return QgsCoordinateReferenceSystem("EPSG:3857")


def canvas_extent_to_wgs84(rect, crs, project=None):
    """Transform a QgsRectangle in `crs` to a (w, s, e, n) WGS84 tuple."""
    ctx = (project or QgsProject.instance()).transformContext()
    r = QgsCoordinateTransform(crs, wgs84(), ctx).transformBoundingBox(rect)
    return (r.xMinimum(), r.yMinimum(), r.xMaximum(), r.yMaximum())


def expand_extent_to_aspect(extent, aspect, project=None):
    """Expand a WGS84 extent (w,s,e,n) about its centre, in EPSG:3857, to the
    given width/height aspect. Returns (bbox_3857 tuple, extent_wgs84 tuple)."""
    ctx = (project or QgsProject.instance()).transformContext()
    w, s, e, n = extent
    s, n = max(s, -85.0), min(n, 85.0)
    fwd = QgsCoordinateTransform(wgs84(), web_mercator(), ctx)
    back = QgsCoordinateTransform(web_mercator(), wgs84(), ctx)
    r = fwd.transformBoundingBox(QgsRectangle(w, s, e, n))
    cx, cy = (r.xMinimum() + r.xMaximum()) / 2.0, (r.yMinimum() + r.yMaximum()) / 2.0
    width, height = max(r.width(), 1.0), max(r.height(), 1.0)
    if width / height < aspect:
        width = height * aspect
    else:
        height = width / aspect
    box = QgsRectangle(cx - width / 2, cy - height / 2, cx + width / 2, cy + height / 2)
    ll = back.transformBoundingBox(box)
    return (
        (box.xMinimum(), box.yMinimum(), box.xMaximum(), box.yMaximum()),
        (ll.xMinimum(), ll.yMinimum(), ll.xMaximum(), ll.yMaximum()),
    )


SUBJECT_FRAME_PADDING = 0.14


def subject_extent(layers, project=None):
    """WGS84 (w, s, e, n) around the subject-claim layers, padded; None when
    there is no subject layer with features."""
    ctx = (project or QgsProject.instance()).transformContext()
    box = None
    for layer in layers:
        if plugin_role(layer) != "subject" or layer.featureCount() == 0:
            continue
        r = QgsCoordinateTransform(layer.crs(), wgs84(), ctx).transformBoundingBox(layer.extent())
        if box is None:
            box = QgsRectangle(r)
        else:
            box.combineExtentWith(r)
    if box is None or box.isEmpty():
        return None
    pad_x, pad_y = box.width() * SUBJECT_FRAME_PADDING, box.height() * SUBJECT_FRAME_PADDING
    return (box.xMinimum() - pad_x, box.yMinimum() - pad_y, box.xMaximum() + pad_x, box.yMaximum() + pad_y)


def view_extent(canvas_rect, canvas_crs, aspect, project=None):
    """WGS84 extent for "current map view".

    A projected canvas is used as it is. A geographic canvas (degrees drawn
    as squares) shows far more east-west ground than a north-up figure of the
    same height can hold, so there the height of the view is kept and the
    width follows from the layout: the figure shows what sits in the middle
    of the canvas at the size it appears, not a shrunken strip."""
    extent = canvas_extent_to_wgs84(canvas_rect, canvas_crs, project)
    if not canvas_crs.isGeographic():
        return extent
    ctx = (project or QgsProject.instance()).transformContext()
    w, s, e, n = extent
    s, n = max(s, -85.0), min(n, 85.0)
    fwd = QgsCoordinateTransform(wgs84(), web_mercator(), ctx)
    back = QgsCoordinateTransform(web_mercator(), wgs84(), ctx)
    r = fwd.transformBoundingBox(QgsRectangle(w, s, e, n))
    width = r.height() * aspect
    if width >= r.width():
        return extent
    cx = (r.xMinimum() + r.xMaximum()) / 2.0
    ll = back.transformBoundingBox(QgsRectangle(cx - width / 2, r.yMinimum(), cx + width / 2, r.yMaximum()))
    return (ll.xMinimum(), ll.yMinimum(), ll.xMaximum(), ll.yMaximum())


def round_coords(obj, digits=6):
    """Recursively round all numbers in a GeoJSON coordinates structure."""
    if isinstance(obj, float):
        return round(obj, digits)
    if isinstance(obj, list):
        return [round_coords(o, digits) for o in obj]
    return obj


# --------------------------------------------------------------------------
# Layer -> payload
# --------------------------------------------------------------------------

def _qcolor_hex(color):
    return QColor(color).name()


def other_layer_style(layer):
    """Style for a non-plugin layer from its single symbol; neutral fallback."""
    style = dict(DEFAULT_OTHER_STYLE)
    try:
        renderer = layer.renderer()
        if renderer is None or renderer.type() != "singleSymbol":
            return style
        sym = renderer.symbol()
        sl = sym.symbolLayer(0)
        kind = geometry_kind(layer)
        opacity = float(sym.opacity())
        if kind == "line":
            style["stroke"] = _qcolor_hex(sym.color())
            style["fill"] = style["stroke"]
            style["stroke_width"] = round(max(float(sym.width()) * MM_TO_PT, 0.25), 2)
            style["fill_opacity"] = round(opacity, 2)
            return style
        fill = sl.fillColor() if hasattr(sl, "fillColor") else sym.color()
        stroke = sl.strokeColor() if hasattr(sl, "strokeColor") else sym.color()
        style["fill"] = _qcolor_hex(fill)
        style["stroke"] = _qcolor_hex(stroke)
        style["fill_opacity"] = round(max(0.0, min(1.0, opacity * fill.alphaF())), 2)
        if hasattr(sl, "strokeWidth"):
            style["stroke_width"] = round(max(float(sl.strokeWidth()) * MM_TO_PT, 0.25), 2)
    except Exception:
        return dict(DEFAULT_OTHER_STYLE)
    return style


def other_label_field(layer):
    try:
        labeling = layer.labeling()
        if labeling is not None and layer.labelsEnabled():
            settings = labeling.settings()
            if settings is not None and not settings.isExpression and settings.fieldName:
                if layer.fields().indexOf(settings.fieldName) >= 0:
                    return settings.fieldName
    except (AttributeError, RuntimeError):
        # A labelling type without simple field settings: no label field.
        return None
    return None


def layer_to_payload(layer, extent, tolerance, project=None):
    """Build one `layers[]` entry, or None when no feature intersects.

    extent: WGS84 (w, s, e, n). tolerance: degrees (WGS84)."""
    project = project or QgsProject.instance()
    role = plugin_role(layer)
    kind = geometry_kind(layer)
    if kind is None:
        return None
    ctx = project.transformContext()
    to_wgs = QgsCoordinateTransform(layer.crs(), wgs84(), ctx)
    to_layer = QgsCoordinateTransform(wgs84(), layer.crs(), ctx)
    ext_rect = QgsRectangle(*extent)
    ext_geom = QgsGeometry.fromRect(ext_rect)
    request = QgsFeatureRequest().setFilterRect(to_layer.transformBoundingBox(ext_rect))
    label_field = None
    if role:
        prop_names = [p for p in PLUGIN_PROPS if layer.fields().indexOf(p) >= 0]
        label_field = "label" if "label" in prop_names else None
        # Extent-search claims have no subject: the figure colours them by holder.
        payload_role = "subject" if role == "subject" else "neighbour"
        style = dict(PLUGIN_STYLES[payload_role])
    else:
        label_field = other_label_field(layer)
        prop_names = [label_field] if label_field else []
        payload_role = "other"
        style = other_layer_style(layer)
    features = []
    for feat in layer.getFeatures(request):
        geom = feat.geometry()
        if geom is None or geom.isNull() or geom.isEmpty():
            continue
        geom = QgsGeometry(geom)
        if geom.transform(to_wgs) != 0:
            continue
        if not geom.intersects(ext_geom):
            continue
        if kind != "point" and tolerance > 0:
            geom = geom.simplify(tolerance)
            if geom is None or geom.isNull() or geom.isEmpty():
                continue
        try:
            gj = json.loads(geom.asJson(6))
        except ValueError:
            continue
        gj["coordinates"] = round_coords(gj.get("coordinates"), 6)
        props = {}
        for name in prop_names:
            value = py_value(feat[name])
            if value is None:
                continue
            if payload_role == "other":
                value = str(value)
            elif name == "role":
                value = payload_role
            props[name] = value
        if payload_role != "other":
            props.setdefault("role", payload_role)
        features.append({"type": "Feature", "properties": props, "geometry": gj})
    if not features:
        return None
    return {
        "name": layer.name()[:120],
        "role": payload_role,
        "geometry_type": kind,
        "style": style,
        "label_field": label_field,
        "features": {"type": "FeatureCollection", "features": features},
    }


def serialise(payload):
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def sources_for(layers):
    """Unique "source. attribution" lines of plugin layers."""
    out = []
    for layer in layers:
        source = str(layer.customProperty(SOURCE_PROP, "") or "").strip()
        attribution = str(layer.customProperty(ATTRIBUTION_PROP, "") or "").strip()
        text = ". ".join(part.rstrip(".") for part in (source, attribution) if part)
        if text and text + "." not in out:
            out.append(text + ".")
    return out


def build_payload(layers, extent, layout, fmt, title, subtitle="", backdrop=None,
                  sources=None, project=None, max_bytes=MAX_BODY_BYTES, brand=True):
    """Build the /export JSON payload.

    Returns (payload_dict, body_bytes, tolerance_used). Re-simplifies with a
    doubled tolerance (up to 4 times) when the body exceeds max_bytes."""
    if layout not in LAYOUTS:
        raise ExportError("Unknown layout: %s" % layout)
    if len(layers) > MAX_LAYERS:
        raise ExportError("Too many layers selected (%d). The maximum is %d." % (len(layers), MAX_LAYERS))
    if not layers:
        raise ExportError("Select at least one layer to export.")
    w, s, e, n = extent
    if not (e > w and n > s):
        raise ExportError("The map extent is empty. Zoom to your area of interest and try again.")
    tolerance = (e - w) / 4000.0
    attempt = 0
    while True:
        entries = []
        for layer in layers:
            entry = layer_to_payload(layer, extent, tolerance, project)
            if entry is not None:
                entries.append(entry)
        if not entries:
            raise ExportError("None of the selected layers have features inside the current map extent.")
        payload = {
            "format": fmt,
            "layout": layout,
            "title": (title or "").strip()[:120] or "Mineral Claims",
            "extent": [round(v, 6) for v in extent],
            "layers": entries,
            "backdrop": backdrop,
            "sources": list(sources or []),
        }
        sub = (subtitle or "").strip()[:160]
        if sub:
            payload["subtitle"] = sub
        if not brand:
            payload["brand"] = False  # only sent when unticked; the server default applies the kit
        body = serialise(payload)
        if len(body) <= max_bytes:
            return payload, body, tolerance
        if attempt >= MAX_SIMPLIFY_RETRIES:
            raise ExportError(
                "The figure data is too large to upload (%.1f MB, limit %.1f MB) even after simplifying. "
                "Zoom in, untick large layers, or turn off the basemap backdrop." % (len(body) / 1e6, max_bytes / 1e6)
            )
        tolerance *= 2.0
        attempt += 1


# --------------------------------------------------------------------------
# Backdrop
# --------------------------------------------------------------------------

def render_backdrop_image(raster_layers, bbox_3857, width=BACKDROP_WIDTH_PX, project=None):
    """Render raster layers (top first) into a QImage over bbox_3857."""
    xmin, ymin, xmax, ymax = bbox_3857
    height = max(1, int(round(width * (ymax - ymin) / (xmax - xmin))))
    ms = QgsMapSettings()
    ms.setDestinationCrs(web_mercator())
    ms.setLayers(list(raster_layers))
    ms.setExtent(QgsRectangle(xmin, ymin, xmax, ymax))
    ms.setOutputSize(QSize(width, height))
    ms.setBackgroundColor(QColor("white"))
    ms.setTransformContext((project or QgsProject.instance()).transformContext())
    job = QgsMapRendererParallelJob(ms)
    job.start()
    job.waitForFinished()
    img = job.renderedImage()
    if img is None or img.isNull():
        raise ExportError("Could not render the basemap backdrop.")
    return img.convertToFormat(QImage.Format.Format_RGB32)


def encode_jpeg_base64(image, quality=BACKDROP_JPEG_QUALITY):
    buf = QBuffer()
    buf.open(QIODevice.OpenModeFlag.WriteOnly)
    if not image.save(buf, "JPG", quality):
        raise ExportError("Could not encode the basemap backdrop.")
    data = bytes(buf.data())
    buf.close()
    return base64.b64encode(data).decode("ascii")


def layer_attribution(layer):
    try:
        rights = [r for r in layer.metadata().rights() if r]
        if rights:
            return "; ".join(rights)
    except (AttributeError, RuntimeError):
        # No readable metadata: fall back to the layer name below.
        return layer.name()
    return layer.name()


def make_backdrop(raster_layers, bbox_3857, project=None):
    img = render_backdrop_image(raster_layers, bbox_3857, project=project)
    attribution = []
    for layer in raster_layers:
        text = layer_attribution(layer)
        if text not in attribution:
            attribution.append(text)
    return {
        "image": encode_jpeg_base64(img),
        "mime": "image/jpeg",
        "bbox_3857": [round(v, 3) for v in bbox_3857],
        "attribution": "; ".join(attribution),
    }


# --------------------------------------------------------------------------
# High level preparation + file output
# --------------------------------------------------------------------------

def prepare_export(options, canvas_rect, canvas_crs, project=None):
    """Turn ExportOptions into [(fmt, body_bytes)] ready for ExportTask.

    Runs on the GUI thread (feature access + backdrop render)."""
    project = project or QgsProject.instance()
    layers = []
    for lid in options.layer_ids:
        layer = project.mapLayer(lid)
        if isinstance(layer, QgsVectorLayer) and layer.isValid():
            layers.append(layer)
    # draw bottom first: reverse of layer-tree order
    order = {n.layerId(): i for i, n in enumerate(project.layerTreeRoot().findLayers())}
    layers.sort(key=lambda layer: order.get(layer.id(), 0), reverse=True)

    aspect = LAYOUTS[options.layout][1]
    extent = None
    if getattr(options, "frame", "view") == "subject":
        extent = subject_extent(layers, project)
    if extent is None:
        extent = view_extent(canvas_rect, canvas_crs, aspect, project)
    # The server fits the extent to the layout's frame; do the same here so
    # the features sent (and the backdrop) cover the whole frame.
    bbox, extent = expand_extent_to_aspect(extent, aspect, project)
    backdrop = None
    if options.backdrop:
        rasters = visible_raster_layers(project)
        if rasters:
            backdrop = make_backdrop(rasters, bbox, project)
    sources = sources_for(layers)
    formats = FORMATS[options.fmt]
    payload, body, tol = build_payload(
        layers, extent, options.layout, formats[0], options.title, options.subtitle,
        backdrop, sources, project, brand=getattr(options, "brand", True),
    )
    requests = [(formats[0], body)]
    for fmt in formats[1:]:
        payload["format"] = fmt
        other = serialise(payload)
        if len(other) > MAX_BODY_BYTES:
            raise ExportError("The figure data is too large to upload.")
        requests.append((fmt, other))
    return requests


def safe_basename(name):
    name = re.sub(r"[^A-Za-z0-9._ -]+", "_", (name or "").strip()).strip(" .")
    return name or "exploration-map"


def save_outputs(folder, basename, outputs):
    """Write ExportTask results to <folder>/<basename>.<fmt>; returns paths."""
    os.makedirs(folder, exist_ok=True)
    base = safe_basename(basename)
    paths = []
    for out in outputs:
        path = os.path.join(folder, "%s.%s" % (base, out["format"]))
        with open(path, "wb") as fh:
            fh.write(out["data"])
        paths.append(path)
    return paths
