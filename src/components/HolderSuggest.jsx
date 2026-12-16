import React, { useEffect, useState } from 'react';
import { findHolders } from '../utils/holderSuggest.js';
import { acquiredFor } from '../utils/acquiredHolders.js';

// Lazy part of the claim search (loaded with the holder matcher on first use,
// so neither weighs on the route's initial JS).
//   variant "typeahead"  — listbox under the Company input while typing; owns
//                          arrow/Enter/Escape by listening on the input itself.
//   variant "didyoumean" — closest holders after an empty company search.

function useHolders(query, { province = null, limit, delay = 0, enabled = true }) {
  const [hits, setHits] = useState([]);
  useEffect(() => {
    if (!enabled) { setHits([]); return undefined; }
    let live = true;
    const t = setTimeout(() => {
      findHolders(query, { province, limit }).then((h) => { if (live) setHits(h); }).catch(() => { if (live) setHits([]); });
    }, delay);
    return () => { live = false; clearTimeout(t); };
  }, [query, province, limit, delay, enabled]);
  return hits;
}

function Typeahead({ query, province, inputRef, onPick, onClose }) {
  const code = province.toUpperCase();
  // Only BC and ON are indexed; elsewhere offer holders from any province.
  const hits = useHolders(query, { province: code === 'BC' || code === 'ON' ? code : null, limit: 8, delay: 150 });
  const [active, setActive] = useState(-1);
  useEffect(() => setActive(-1), [hits]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return undefined;
    if (active >= 0) el.setAttribute('aria-activedescendant', `holder-suggest-${active}`);
    else el.removeAttribute('aria-activedescendant');
    if (hits.length) el.setAttribute('aria-controls', 'holder-suggest-list');
    const onKey = (e) => {
      if (!hits.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % hits.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i <= 0 ? hits.length - 1 : i - 1)); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); onPick(hits[active], 'holder_suggest'); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    };
    el.addEventListener('keydown', onKey);
    return () => {
      el.removeEventListener('keydown', onKey);
      el.removeAttribute('aria-activedescendant');
      el.removeAttribute('aria-controls');
    };
  }, [hits, active, inputRef, onPick, onClose]);

  if (!hits.length) return null;
  return (
    <ul id="holder-suggest-list" className="holder-suggest" role="listbox" aria-label="Registered holder suggestions">
      {hits.map((h, i) => (
        <li key={`${h.province}-${h.name}`} id={`holder-suggest-${i}`} role="option" aria-selected={i === active}
          className={`holder-suggest-item${i === active ? ' active' : ''}`}
          // mousedown, not click: the input's blur would close the list first.
          onMouseDown={(e) => { e.preventDefault(); onPick(h, 'holder_suggest'); }}>
          <span className="holder-suggest-name">{h.name}</span>
          <span className="holder-suggest-meta">{h.province} · {h.claims.toLocaleString()} claim{h.claims === 1 ? '' : 's'}</span>
        </li>
      ))}
    </ul>
  );
}

function DidYouMean({ query, province = '', onPick }) {
  const asked = query.trim().toUpperCase();
  const hits = useHolders(query, { limit: 6 }).filter((h) => h.name.trim().toUpperCase() !== asked).slice(0, 5);
  const acquired = acquiredFor(query);
  return (
    <div className="holder-didyoumean">
      {acquired && (
        <>
          <p className="holder-didyoumean-label">
            {acquired.former} now belongs to {acquired.owner} ({acquired.note}), so its claims are listed under {acquired.owner}.
          </p>
          <div className="claims-recovery-actions">
            <button type="button" className="ui-btn"
              onClick={() => onPick({ name: acquired.search, province: province.toUpperCase() }, 'acquired_owner')}>
              Search {acquired.owner}
            </button>
          </div>
        </>
      )}
      {hits.length > 0 && (
        <>
          <p className="holder-didyoumean-label">Did you mean…</p>
          <div className="claims-recovery-actions">
            {hits.map((h) => (
              <button type="button" className="ui-btn" key={`${h.province}-${h.name}`} onClick={() => onPick(h, 'did_you_mean')}>
                {h.name} <span className="holder-suggest-meta">{h.province} · {h.claims.toLocaleString()}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <a className="holder-didyoumean-link" href="/companies/">Browse listed companies →</a>
    </div>
  );
}

export default function HolderSuggest({ variant, ...rest }) {
  return variant === 'didyoumean' ? <DidYouMean {...rest} /> : <Typeahead {...rest} />;
}
