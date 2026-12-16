import React from 'react';
import { MAP_TYPES } from '../projectState';
import { MAP_STYLE_TEXT } from './MapStyleGallery';
import { EXPORT_SIZES_LINE } from '../utils/exportSizes';

// Shown once above the map after the first layer is added. Each button is the
// same choice as a card in the Style step (the parent passes its pick handler),
// so this adds a shortcut, not a second way of applying a map type.
export default function MapTypeNudge({ onPick, onDismiss }) {
  return (
    <div className="ed-banner map-type-nudge" role="region" aria-label="Pick a map type">
      <div className="map-type-nudge-body">
        <p className="map-type-nudge-text">Your data is on the map. Pick a map type to finish it in one click.</p>
        <div className="map-type-nudge-types">
          {Object.keys(MAP_TYPES).map((id) => (
            <button key={id} type="button" className="ui-btn ui-btn--sm" title={MAP_TYPES[id].note} onClick={() => onPick(id)}>
              {MAP_STYLE_TEXT[id]?.name || MAP_TYPES[id].label}
            </button>
          ))}
        </div>
      </div>
      <button type="button" className="ui-btn ui-btn--ghost ui-btn--sm map-type-nudge-dismiss" onClick={onDismiss}>Not now</button>
    </div>
  );
}

// One line in the inspector's footer, before the Export step is reached.
export function ExportSizesLine({ onOpen }) {
  return (
    <p className="ins-export-sizes">
      {EXPORT_SIZES_LINE}{' '}
      <button type="button" className="sidebar-account-link" onClick={onOpen}>See export options</button>
    </p>
  );
}
