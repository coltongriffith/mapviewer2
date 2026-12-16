import React, { useRef, useState } from 'react';
import { LegendPointSwatch } from './LegendSwatches.jsx';
import NameDialog from './NameDialog.jsx';
import {
  LEGEND_SYMBOLS, DEFAULT_LEGEND_SYMBOL, DEFAULT_LEGEND_COLOR, DEFAULT_LEGEND_GROUP,
  customLegendItem, nextCustomLegendId, applyLegendCustomization, moveLegendItem, orderLegendItems, overrideFor, renameLegendHeading, legendGroupedOf,
} from '../utils/legendCustomization.js';

// Editing the legend without letting it drift from the map.
//
// Derived entries can be renamed and removed but not restyled: their swatch is
// the layer's own styling, and a legend swatch that disagrees with the shape on
// the map is the one failure a legend cannot have. Change the layer's colour
// and the legend follows.
//
// Added entries are for things genuinely on the page but not in the data — a
// mill site marked by hand, a neighbouring operator named for context. They get
// a symbol from the standard set and a colour, and nothing else, because the
// swatch must be drawn identically by the editor, the PNG exporter and the SVG
// exporter.

function SymbolPreview({ symbol, color }) {
  const item = customLegendItem({ symbol, color, label: '' });
  if (item.type === 'line') {
    return <svg width="22" height="14" aria-hidden="true"><line x1="1" y1="7" x2="21" y2="7" stroke={color} strokeWidth="2" /></svg>;
  }
  if (item.type === 'polygon') {
    return <svg width="22" height="14" aria-hidden="true"><rect x="1" y="2" width="20" height="10" fill={color} fillOpacity="0.22" stroke={color} /></svg>;
  }
  // The same swatch the legend itself draws, so the preview cannot promise a
  // shape or fill the legend and exports do not show.
  return <LegendPointSwatch style={item.style} size={14} />;
}

export default function LegendEditor({ derivedItems, layout, updateLayout }) {
  const overrides = layout?.legendOverrides || {};
  const customItems = layout?.legendCustomItems || [];

  const grouped = legendGroupedOf(layout);
  // The entry waiting for a new heading's name (asked in a dialog, not prompt()).
  const [newHeadingFor, setNewHeadingFor] = useState(null);

  // An entry's saved override, whichever of its past ids it was saved under.
  const ov = (item) => overrideFor(overrides, item) || {};
  const setOverride = (id, patch, item = null) => {
    // Written under the current id; an alias record is folded in and dropped,
    // so a legacy override does not linger and win again on the next read.
    const next = { ...overrides, [id]: { ...ov(item || { id }), ...patch } };
    for (const old of (item?.legacyIds || [])) if (old !== id) delete next[old];
    // Drop an override that no longer says anything, so the stored project does
    // not accumulate empty records for every entry the user touched.
    if (!next[id].hidden && !next[id].label && !next[id].group) delete next[id];
    updateLayout({ legendOverrides: next });
  };

  // The ids as the legend currently shows them, so the first up/down click on
  // a legend that has never been reordered moves one row and nothing else.
  const shownIds = applyLegendCustomization(derivedItems, layout).map((item) => item.id);
  const move = (id, direction) => updateLayout({ legendOrder: moveLegendItem(shownIds, id, direction) });
  const orderButtons = (id, label) => {
    const i = shownIds.indexOf(id);
    if (i < 0) return null;
    return (
      <span className="legend-editor-order">
        <button type="button" className="legend-editor-order-btn" aria-label={`Move ${label} up`} title="Move up" disabled={i === 0} onClick={() => move(id, 'up')}>↑</button>
        <button type="button" className="legend-editor-order-btn" aria-label={`Move ${label} down`} title="Move down" disabled={i === shownIds.length - 1} onClick={() => move(id, 'down')}>↓</button>
      </span>
    );
  };
  // Headings as the legend shows them, so one can be renamed in one place and
  // an entry moved under an existing heading by picking it from a list.
  const shownItems = applyLegendCustomization(derivedItems, layout);
  const headingOf = (item) => (item?.group && String(item.group).trim()) || DEFAULT_LEGEND_GROUP;
  const headings = [...new Set(shownItems.map(headingOf))];
  const renameHeading = (from, to) => {
    const next = renameLegendHeading(derivedItems, layout, from, to);
    if (next) updateLayout({ legendOverrides: next });
  };
  // "Move to group": any entry can go under any heading, or a new one.
  const groupInput = (target, current, label) => {
    if (!grouped) return null;
    const item = typeof target === 'string' ? { id: target } : target;
    const shownItem = shownItems.find((it) => it.id === item.id);
    const value = headingOf(shownItem || { group: current });
    return (
      <select
        className="legend-editor-group"
        value={value}
        aria-label={`Move ${label} to heading`}
        title="Move to group"
        onChange={(e) => {
          const v = e.target.value;
          if (v === '__new__') { setNewHeadingFor(item); return; }
          setOverride(item.id, { group: v.trim() }, item);
        }}
      >
        {[...new Set([...headings, value])].map((h) => <option key={h} value={h}>{h}</option>)}
        <option value="__new__">New heading…</option>
      </select>
    );
  };

  // Drag a row by its handle onto another row to put it there; the whole
  // order is written to layout.legendOrder, as the arrow buttons do.
  const dragIdRef = useRef(null);
  const reorder = (fromId, toId) => {
    if (!fromId || fromId === toId) return;
    const ids = rows.map((r) => r.id);
    const from = ids.indexOf(fromId);
    if (from < 0 || !ids.includes(toId)) return;
    ids.splice(from, 1);
    ids.splice(ids.indexOf(toId), 0, fromId);
    updateLayout({ legendOrder: ids });
  };
  const dropProps = (id) => ({
    onDragOver: (e) => { if (dragIdRef.current) e.preventDefault(); },
    onDrop: (e) => { e.preventDefault(); reorder(dragIdRef.current, id); dragIdRef.current = null; },
  });
  const dragHandle = (id, label) => (
    <span
      className="legend-editor-handle"
      draggable
      role="button"
      tabIndex={-1}
      aria-label={`Drag ${label} to reorder`}
      title="Drag to reorder"
      onDragStart={(e) => { dragIdRef.current = id; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', id); } catch { /* some browsers */ } }}
      onDragEnd={() => { dragIdRef.current = null; }}
    >⋮⋮</span>
  );


  const setCustom = (id, patch) => {
    updateLayout({
      legendCustomItems: customItems.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    });
  };

  const addCustom = () => {
    const id = nextCustomLegendId(customItems);
    updateLayout({
      legendCustomItems: [...customItems, {
        id, label: '', symbol: DEFAULT_LEGEND_SYMBOL, color: DEFAULT_LEGEND_COLOR,
      }],
    });
  };

  const removeCustom = (id) => {
    const nextOverrides = { ...overrides };
    delete nextOverrides[id];
    updateLayout({
      legendCustomItems: customItems.filter((entry) => entry.id !== id),
      legendOverrides: nextOverrides,
      // Its slot in the order goes with it, or the next item to reuse the id
      // would inherit a position it was never given.
      ...(Array.isArray(layout?.legendOrder) ? { legendOrder: layout.legendOrder.filter((x) => x !== id) } : {}),
    });
  };

  // Rows in the order the legend shows them — derived and added entries
  // interleaved as the stored order says — so an up/down click moves the row
  // the person is looking at. Hidden entries keep their derived place.
  const rows = orderLegendItems([
    ...derivedItems.map((item) => ({ id: item.id, legacyIds: item.legacyIds, kind: 'derived', item })),
    ...customItems.map((entry) => ({ id: entry.id, kind: 'custom', entry })),
  ], layout?.legendOrder);

  const hiddenCount = derivedItems.filter((item) => ov(item).hidden).length;

  const derivedRow = (item) => {
        const hidden = !!ov(item).hidden;
        return (
          <div className={`legend-editor-row${hidden ? ' is-hidden' : ''}`} key={item.id} {...dropProps(item.id)}>
            {dragHandle(item.id, item.label)}
            <input
              className="legend-editor-label"
              value={ov(item).label ?? ''}
              placeholder={item.label}
              aria-label={`Legend label for ${item.label}`}
              disabled={hidden}
              onChange={(e) => setOverride(item.id, { label: e.target.value }, item)}
            />
            {!hidden && groupInput(item, item.group, item.label)}
            {!hidden && orderButtons(item.id, item.label)}
            <button
              type="button"
              className="legend-editor-btn"
              aria-pressed={!hidden}
              aria-label={hidden ? `Show ${item.label} in the legend` : `Hide ${item.label} from the legend`}
              title={hidden ? 'Show in legend' : 'Hide from legend (the layer stays on the map)'}
              onClick={() => setOverride(item.id, { hidden: !hidden }, item)}
            >
              {hidden ? 'Show' : 'Hide'}
            </button>
          </div>
        );
      };

  const customRow = (entry) => (
        <div className="legend-editor-row is-custom" key={entry.id} {...dropProps(entry.id)}>
          {dragHandle(entry.id, entry.label || 'custom legend item')}
          <SymbolPreview symbol={entry.symbol} color={entry.color} />
          <input
            className="legend-editor-label"
            value={entry.label}
            placeholder="Item name"
            aria-label="Custom legend item name"
            onChange={(e) => setCustom(entry.id, { label: e.target.value })}
          />
          <select
            className="legend-editor-symbol"
            value={entry.symbol}
            aria-label="Symbol"
            onChange={(e) => setCustom(entry.id, { symbol: e.target.value })}
          >
            {LEGEND_SYMBOLS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
          <input
            type="color"
            className="legend-editor-color"
            value={entry.color}
            aria-label="Colour"
            onChange={(e) => setCustom(entry.id, { color: e.target.value })}
          />
          {groupInput(entry.id, entry.group, entry.label || 'custom legend item')}
          {orderButtons(entry.id, entry.label || 'custom legend item')}
          <button
            type="button"
            className="legend-editor-btn"
            aria-label={`Delete ${entry.label || 'custom legend item'}`}
            title="Delete"
            onClick={() => removeCustom(entry.id)}
          >
            Delete
          </button>
        </div>
      );


  return (
    <div className="legend-editor">
      {derivedItems.length === 0 && customItems.length === 0 && (
        <p className="small-note">Legend entries appear here as you add layers to the map.</p>
      )}

      {(derivedItems.length > 0 || customItems.length > 0) && (
        <label className="toggle-row" style={{ marginBottom: 6 }}>
          <input type="checkbox" checked={grouped} onChange={(e) => updateLayout({ legendGrouped: e.target.checked })} />
          <span>Group entries under headings</span>
        </label>
      )}
      {/* Kept in this lazy panel, out of the editor's first load. */}
      <label className="toggle-row" style={{ marginBottom: 6 }}>
        <input type="checkbox" checked={!!layout?.legendFit} onChange={(e) => updateLayout({ legendFit: e.target.checked, legendHeightPx: null })} />
        <span>Fit to entries</span>
      </label>
      <div className="control-row">
        <label htmlFor="f-map-use">Map use</label>
        <select id="f-map-use" value={layout?.mapUse || 'presentation'} onChange={(e) => updateLayout({ mapUse: e.target.value })}>
          <option value="presentation">Presentation figure</option>
          <option value="standalone">Standalone map (footer note in the legend)</option>
        </select>
      </div>

      {grouped && headings.length > 0 && (
        <div className="legend-editor-headings">
          <div className="control-label">Headings</div>
          {headings.map((h) => (
            <input
              key={h}
              className="legend-editor-heading-name"
              defaultValue={h}
              aria-label={`Rename heading ${h}`}
              title="Rename this heading for every entry under it"
              onBlur={(e) => renameHeading(h, e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            />
          ))}
          <p className="small-note">Click a heading on the map legend or here to rename it. Move an entry with the heading menu beside it; drag ⋮⋮ to reorder.</p>
        </div>
      )}

      {rows.map((row) => (row.kind === 'derived' ? derivedRow(row.item) : customRow(row.entry)))}

      {hiddenCount > 0 && (
        // The layer is still drawn — only its legend row is gone. Saying so
        // prevents "I removed it and it's still on the map" being read as a bug.
        <p className="small-note">
          {hiddenCount} {hiddenCount === 1 ? 'entry is' : 'entries are'} hidden from the legend.
          The layer itself is still drawn — hide the layer to remove it from the map.
        </p>
      )}

      <button type="button" className="btn-secondary legend-editor-add" onClick={addCustom}>
        + Add legend item
      </button>
      <p className="small-note">
        Added items are labels only — they describe something already on the map, and do not draw anything.
        {grouped ? ' Entries with the same heading are listed together, in the order shown here.' : ''}
      </p>
      {newHeadingFor && (
        <NameDialog
          title="New legend heading"
          label="Heading"
          confirmLabel="Add heading"
          onSubmit={(name) => { setOverride(newHeadingFor.id, { group: name }, newHeadingFor); setNewHeadingFor(null); }}
          onClose={() => setNewHeadingFor(null)}
        />
      )}
    </div>
  );
}
