import React, { useEffect, useRef, useState } from 'react';
import { EXAMPLE_GROUPS, EXAMPLE_MAPS } from '../assets/exampleMaps';

// Collapsed "Example maps" drawer on the homepage. Own lazy chunk (see LandingPage).
// Clicks are logged by the landing page's data-track handler, so the opener and
// each card carry data-track labels instead of calling a tracker here.
function Lightbox({ item, onClose }) {
  const closeRef = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'Tab') { e.preventDefault(); closeRef.current?.focus(); } // single focusable control
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      if (opener && opener.focus) opener.focus();
    };
  }, [onClose]);
  return (
    // Backdrop click is a mouse convenience only; Esc and the Close button are the keyboard routes.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
    <div className="lm2-lb" role="dialog" aria-modal="true" aria-label={item.title} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <button ref={closeRef} type="button" className="lm2-lb-x" onClick={onClose} aria-label="Close" data-track="Example maps: Close">&times;</button>
      <figure>
        <img src={item.src} alt={item.alt} width={item.width} height={item.height} decoding="async" />
        <figcaption>{item.title}</figcaption>
      </figure>
    </div>
  );
}

export default function LandingExamples() {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState(EXAMPLE_GROUPS[0].id);
  const [active, setActive] = useState(null);
  const items = EXAMPLE_MAPS.filter((m) => m.group === group);
  const close = React.useCallback(() => setActive(null), []);

  return (
    <section className="lm2-examples" id="examples" data-section="examples">
      <div className="lm2-inner">
        <details className="lm2-ex" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary data-track="Example maps: toggle">
            <span className="lm2-ex-t">Example maps</span>
            <span className="lm2-ex-s">Claims, target and 3D styles</span>
          </summary>
          {open && (
            <div className="lm2-ex-body">
              <div className="lm2-ex-tabs" role="tablist" aria-label="Example map type">
                {EXAMPLE_GROUPS.map((g) => (
                  <button key={g.id} type="button" role="tab" id={`lm2-ex-tab-${g.id}`} aria-selected={g.id === group}
                    aria-controls="lm2-ex-panel" className={g.id === group ? 'on' : ''} onClick={() => setGroup(g.id)}
                    data-track={`Example maps: tab ${g.label}`}>{g.label}</button>
                ))}
              </div>
              <ul className="lm2-ex-grid" id="lm2-ex-panel" role="tabpanel" aria-labelledby={`lm2-ex-tab-${group}`}>
                {items.map((m) => (
                  <li key={m.id}>
                    <button type="button" onClick={() => setActive(m)} data-track={`Example map: ${m.title}`}>
                      <img src={m.src} alt={m.alt} width={m.width} height={m.height} loading="lazy" decoding="async" />
                      <span>{m.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </details>
      </div>
      {active && <Lightbox item={active} onClose={close} />}
    </section>
  );
}
