# ExplorationMaps - QGIS plugin
# Copyright (C) 2026 ExplorationMaps
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.

"""Rasterise the brand mark to explorationmaps/icon.png (128x128).

Usage: QT_QPA_PLATFORM=offscreen /usr/bin/python3.12 make_icon.py [svg]
"""

import os
import sys

from qgis.PyQt.QtCore import QRectF, Qt
from qgis.PyQt.QtGui import QColor, QGuiApplication, QImage, QPainter
from qgis.PyQt.QtSvg import QSvgRenderer

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_SVG = os.path.join(HERE, "..", "public", "brand", "exploration-maps-mark.svg")


def main():
    svg = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SVG
    app = QGuiApplication([])  # noqa: F841
    size = 128
    renderer = QSvgRenderer(svg)
    if not renderer.isValid():
        raise SystemExit("invalid svg: %s" % svg)
    img = QImage(size, size, QImage.Format.Format_ARGB32)
    img.fill(Qt.GlobalColor.transparent)
    p = QPainter(img)
    p.setRenderHint(QPainter.RenderHint.Antialiasing)
    p.setRenderHint(QPainter.RenderHint.SmoothPixmapTransform)
    # light rounded tile so the dark mark stays visible on dark QGIS themes
    p.setPen(Qt.PenStyle.NoPen)
    p.setBrush(QColor("#FFFFFF"))
    p.drawRoundedRect(QRectF(0, 0, size, size), 20, 20)
    vb = renderer.viewBoxF()
    pad = 12.0
    scale = (size - 2 * pad) / max(vb.width(), vb.height())
    w, h = vb.width() * scale, vb.height() * scale
    renderer.render(p, QRectF((size - w) / 2, (size - h) / 2, w, h))
    p.end()
    out = os.path.join(HERE, "explorationmaps", "icon.png")
    img.save(out, "PNG")
    print("wrote", out)


if __name__ == "__main__":
    main()
