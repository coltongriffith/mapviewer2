import React, { useEffect, useMemo, useRef, useState } from 'react';
import { resolveCalloutBoxes, panelObstacles, arrowheadPoints, calloutLogoSize } from '../utils/calloutLayout';
import { leaderGeometry, leaderTangentFrom, leaderSvgD, anchorMark } from '../../shared/leaderGeometry.js';
import { computeSnap } from '../utils/layout';
import { screenScale } from '../utils/stageScale.js';
import { tagCalloutPrims } from '../utils/tagCallout.js';

// A tag callout's primitives (utils/tagCallout.js) as SVG, the shapes the exporters paint.
function TagPrim({ p }) {
  if (p.t === 'rect') return <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={p.r || 0} fill={p.fill || 'none'} fillOpacity={p.opacity ?? 1} stroke={p.stroke || undefined} strokeWidth={p.stroke ? p.sw || 1 : undefined} />;
  if (p.t === 'pline') return <polyline points={p.pts.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" stroke={p.stroke} strokeOpacity={p.opacity ?? 1} strokeWidth={p.sw || 1} strokeLinecap={p.cap || 'round'} strokeLinejoin="round" />;
  if (p.t === 'circle') return <circle cx={p.cx} cy={p.cy} r={p.r} fill={p.fill || 'none'} stroke={p.stroke || undefined} strokeWidth={p.stroke ? p.sw || 1 : undefined} />;
  if (p.t === 'text') return <text x={p.x} y={p.y} fontFamily={`'${p.family || 'Inter'}', Arial, sans-serif`} fontSize={p.size} fontWeight={p.weight} fill={p.fill} letterSpacing={p.ls || undefined}>{p.s}</text>;
  return null;
}

export default function CalloutsOverlay({ map, callouts, selectedCalloutId, onSelect, onMove, onUpdate, onConflicts, fontFamily, zones, layout }) {
  const [tick, setTick] = useState(0);
  // The scored layout (layout.layoutAlgorithm >= 2; 3 adds collar-tight ID
  // labels) is a lazy chunk; until it arrives, or if it cannot load, the
  // legacy placement is drawn.
  const algorithm = layout?.layoutAlgorithm;
  const scored = algorithm >= 2;
  const [scorer, setScorer] = useState(null);
  const [editingField, setEditingField] = useState(null);
  const [snapGuides, setSnapGuides] = useState([]);
  const dragRef = useRef(null);

  useEffect(() => { setEditingField(null); }, [selectedCalloutId]);

  useEffect(() => {
    if (scored && !scorer) import('../utils/calloutScorer.js').then(setScorer, () => {});
  }, [scored, scorer]);

  useEffect(() => {
    if (!map) return undefined;
    const rerender = () => setTick((value) => value + 1);
    map.on('zoomend moveend resize', rerender);
    return () => map.off('zoomend moveend resize', rerender);
  }, [map]);

  useEffect(() => {
    const handleMove = (event) => {
      if (!dragRef.current) return;
      const { startX, startY, startOffset, startWidth, startAbsX, startAbsY, boxW, boxH, snapEls, containerW, containerH, id, kind, pointerId } = dragRef.current;
      if (pointerId != null && event.pointerId !== pointerId) return;
      // Pointer deltas are screen px; the stage may be scaled to fit.
      const sc = screenScale(map?.getContainer?.());
      const dx = (event.clientX - startX) / sc;

      if (kind === 'resize') {
        const newWidth = Math.max(100, Math.min(400, Math.round(startWidth + dx)));
        onUpdate?.(id, { boxWidth: newWidth });
        return;
      }

      const dy = (event.clientY - startY) / sc;
      const newAbsX = startAbsX + dx;
      const newAbsY = startAbsY + dy;
      const snap = computeSnap(newAbsX, newAbsY, boxW, boxH, snapEls, containerW, containerH, id);
      const snapDx = snap.x - newAbsX;
      const snapDy = snap.y - newAbsY;
      setSnapGuides(snap.guides);
      onMove?.(id, { x: startOffset.x + dx + snapDx, y: startOffset.y + dy + snapDy, isManualPosition: true });
    };

    const handleUp = (event) => {
      if (dragRef.current?.pointerId != null && event.pointerId !== dragRef.current.pointerId) return;
      dragRef.current = null;
      setSnapGuides([]);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [map, onMove, onUpdate]);

  // Same obstacles the exporters use (renderScene placeCallouts), so a card
  // the editor moved off the legend is off the legend in the PNG too.
  const obstacles = useMemo(() => panelObstacles(zones, layout || {}), [zones, layout]);
  const placed = useMemo(
    () => (scored && scorer ? scorer.resolveScoredBoxes : resolveCalloutBoxes)(callouts, map, { obstacles, algorithm, font: fontFamily }),
    [callouts, map, tick, obstacles, scored, algorithm, scorer, fontFamily],
  );
  // Cards still in conflict, for the editor's list. Keyed so the parent only
  // hears about a change.
  const conflicts = placed.filter((c) => c.collidesWith).map((c) => ({ id: c.id, text: c.text, with: c.collidesWith }));
  const conflictKey = JSON.stringify(conflicts);
  useEffect(() => { onConflicts?.(conflicts); }, [conflictKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="callouts-overlay">
      {snapGuides.map((g, i) => (
        <div key={i} style={{ position: 'absolute', pointerEvents: 'none', zIndex: 9999, background: 'rgba(80,180,255,0.7)', ...(g.type === 'v' ? { left: g.pos, top: 0, width: 1, height: '100%' } : { top: g.pos, left: 0, height: 1, width: '100%' }) }} />
      ))}
      <svg className="callout-leader-svg">
        {placed.filter((c) => c.type === 'tag').map((callout) => (
          <g key={`${callout.id}-tag-leader`}>{tagCalloutPrims(callout, layout).leader.map((p, i) => <TagPrim key={i} p={p} />)}</g>
        ))}
        {placed.map((callout) => {
          const style = callout.style || {};
          return (
            <React.Fragment key={`${callout.id}-leader`}>
              {(callout.type === 'leader' || callout.type === 'boxed' || callout.pushLeader) ? (() => {
                // shared/leaderGeometry.js: the path every exporter draws.
                const g = leaderGeometry(callout.anchorPx, callout, style.leaderShape);
                const color = style.border || '#102640';
                const head = style.arrowhead ? arrowheadPoints(leaderTangentFrom(g), g.start, 9) : null;
                const mark = anchorMark(style);
                return (
                  <>
                    <path
                      d={leaderSvgD(g)}
                      fill="none"
                      stroke={color}
                      strokeWidth="1.4"
                      strokeDasharray={callout.type === 'leader' ? '5 3' : ''}
                    />
                    {head && <polygon points={head.map((pt) => `${pt.x},${pt.y}`).join(' ')} fill={color} />}
                    {mark && <circle cx={g.start.x} cy={g.start.y} r={mark.r} fill={mark.filled ? color : 'none'} stroke={mark.filled ? 'none' : color} strokeWidth="1.4" />}
                  </>
                );
              })() : null}
            </React.Fragment>
          );
        })}
      </svg>
      {placed.map((callout) => {
        const style = callout.style || {};
        return (
          <div
            key={callout.id}
            className={`map-callout ${callout.type} ${callout.fit ? 'fit' : ''} ${selectedCalloutId === callout.id ? 'selected' : ''} ${callout.collidesWith ? 'collides' : ''}`}
            title={callout.collidesWith ? `Overlaps ${callout.collidesWith.join(', ')} — drag it clear` : undefined}
            style={{
              position: 'absolute',
              left: callout.left,
              top: callout.top,
              width: callout.width,
              minHeight: callout.height,
              fontFamily: `${fontFamily || 'Inter'}, Arial, Helvetica, sans-serif`,
              ...(callout.type === 'tag' ? {
                background: 'transparent',
                padding: 0,
                overflow: 'visible',
                border: 'none',
                boxShadow: 'none',
              } : callout.type === 'badge' ? {
                background: 'transparent',
                padding: 0,
                overflow: 'hidden',
                borderColor: 'transparent',
              } : {
                background: callout.type === 'plain' ? 'transparent' : (style.background || '#ffffff'),
                '--co-bg': style.background || '#ffffff', // Studio's results card fades this to its opacity
                borderColor: style.border || '#102640',
                color: style.textColor || '#0f172a',
                fontSize: style.fontSize || 12,
                textAlign: style.textAlign || 'left',
                padding: `${style.paddingY || 8}px ${style.paddingX ?? Math.max(4, Math.min(10, (callout.width || 160) * 0.06))}px`,
              }),
            }}
            onClick={() => onSelect?.(callout.id)}
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onSelect?.(callout.id);
              const size = map?.getSize() || { x: 1200, y: 800 };
              dragRef.current = {
                id: callout.id,
                startX: event.clientX,
                startY: event.clientY,
                startOffset: { x: callout.left - callout.anchorPx.x, y: callout.top - callout.anchorPx.y },
                startAbsX: callout.left,
                startAbsY: callout.top,
                boxW: callout.width || 160,
                boxH: callout.height || 40,
                snapEls: placed
                  .filter((c) => c.id !== callout.id)
                  .map((c) => ({ id: c.id, x: c.left, y: c.top, w: c.width || 160, h: c.height || 40 })),
                containerW: size.x,
                containerH: size.y,
                pointerId: event.pointerId,
              };
            }}
          >
            {callout.type === 'tag' ? (
              // The card drawn from the shared primitives, offset to the box (the tag rides over its top edge).
              <svg className="tag-callout" width={callout.width} height={callout.height} style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }}>
                <g transform={`translate(${-callout.left} ${-callout.top})`}>
                  {tagCalloutPrims(callout, layout).card.map((p, i) => <TagPrim key={i} p={p} />)}
                </g>
              </svg>
            ) : callout.type === 'badge' ? (
              <div className="badge-callout" style={{ fontFamily: `${fontFamily || 'Inter'}, Arial, Helvetica, sans-serif`, fontSize: style.fontSize || 12 }}>
                <div className="badge-chip" style={{ background: callout.badgeColor || '#d97706' }}>
                  {callout.badgeValue || '—'}
                </div>
                <div className="badge-label" style={{ background: style.background || '#ffffff', color: style.textColor || '#0f172a' }}>
                  {callout.text}
                </div>
              </div>
            ) : (
              <>
                {(() => {
                  const padX = style.paddingX ?? Math.max(4, Math.min(10, (callout.width || 160) * 0.06));
                  // Plain callouts are padded like the others (the card style above), so
                  // the logo gets the same inner width estimateBox and the exporters use.
                  const logo = calloutLogoSize(callout, (callout.width || 160) - padX * 2);
                  return logo ? (
                    <img
                      className="map-callout-logo"
                      src={callout.logo.image}
                      alt=""
                      draggable={false}
                      style={{ width: logo.w, height: logo.h, marginBottom: logo.gap, marginLeft: style.textAlign === 'center' ? 'auto' : 0, marginRight: style.textAlign === 'center' ? 'auto' : 0 }}
                    />
                  ) : null;
                })()}
                {editingField?.id === callout.id && editingField?.field === 'text' ? (
                  <input
                    autoFocus
                    defaultValue={callout.text}
                    className="map-callout-title-input"
                    onBlur={(e) => { onUpdate?.(callout.id, { text: e.target.value }); setEditingField(null); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setEditingField(null); }}
                    onClick={(e) => e.stopPropagation()}
                    onPointerDown={(e) => e.stopPropagation()}
                  />
                ) : (
                  <div
                    className="map-callout-title"
                    style={{ cursor: selectedCalloutId === callout.id ? 'text' : 'default' }}
                    onClick={(e) => { if (selectedCalloutId === callout.id) { e.stopPropagation(); setEditingField({ id: callout.id, field: 'text' }); } }}
                  >
                    {callout.text}
                  </div>
                )}
                {callout.subtext ? (
                  editingField?.id === callout.id && editingField?.field === 'subtext' ? (
                    <textarea
                      autoFocus
                      defaultValue={callout.subtext}
                      className="map-callout-subtext-input"
                      rows={Math.max(1, Math.min(6, (callout.subtext || '').split('\n').length))}
                      style={{ color: style.subtextColor || '#475569' }}
                      onBlur={(e) => { onUpdate?.(callout.id, { subtext: e.target.value }); setEditingField(null); }}
                      // Enter commits; Shift+Enter starts a new line, one result per line.
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.target.blur(); } if (e.key === 'Escape') setEditingField(null); }}
                      onClick={(e) => e.stopPropagation()}
                      onPointerDown={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <div
                      className="map-callout-subtext"
                      style={{ color: style.subtextColor || '#475569', cursor: selectedCalloutId === callout.id ? 'text' : 'default' }}
                      onClick={(e) => { if (selectedCalloutId === callout.id) { e.stopPropagation(); setEditingField({ id: callout.id, field: 'subtext' }); } }}
                    >
                      {callout.subtext}
                    </div>
                  )
                ) : null}
              </>
            )}
            {selectedCalloutId === callout.id && (
              <div
                className="callout-resize-handle"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  dragRef.current = {
                    id: callout.id,
                    kind: 'resize',
                    startX: e.clientX,
                    startWidth: callout.width,
                    pointerId: e.pointerId,
                  };
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
