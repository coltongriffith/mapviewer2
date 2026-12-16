import React, { useMemo } from 'react';
import { daysRemaining, urgencyBand, formatDaysRemaining, addDays } from '../../utils/tenureDates';

// The next 12 months of good-to dates on one line, so a portfolio's deadlines
// read at a glance: which claim is next, how they cluster, what has already
// passed. The table and the summary cards say the same thing in words; this is
// never the only place a date appears.

const SPAN_DAYS = 365;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Markers closer than this (as a share of the track) stack into lanes.
const MIN_GAP = 0.085; // about one claim-name label on a desktop-width track
const MAX_LANES = 4;

function claimName(row) {
  return row.tenure.tenure_name || row.tenure.tenure_number;
}

export function timelineModel(rows, now = new Date()) {
  const dated = rows
    .map((row) => {
      const days = daysRemaining(row.tenure.good_to_date, now);
      return { row, days, band: urgencyBand(days, row.tenure.status, row.tenure.is_protected) };
    })
    .filter((d) => d.days != null);
  const overdue = dated.filter((d) => (d.days < 0 && d.band.id !== 'protected') || d.band.id === 'expired').sort((a, b) => a.days - b.days);
  const inSpan = dated
    .filter((d) => d.days >= 0 && d.days <= SPAN_DAYS && d.band.id !== 'expired')
    .sort((a, b) => a.days - b.days);
  const later = dated.filter((d) => d.days > SPAN_DAYS && d.band.id !== 'expired');
  const undated = rows.length - dated.length;

  // Greedy lanes: each marker takes the first lane whose last marker is far enough left.
  const laneEnds = [];
  const markers = inSpan.map((d) => {
    const x = d.days / SPAN_DAYS;
    let lane = laneEnds.findIndex((end) => x - end >= MIN_GAP);
    if (lane === -1) lane = laneEnds.length < MAX_LANES ? laneEnds.length : laneEnds.indexOf(Math.min(...laneEnds));
    laneEnds[lane] = x;
    return { ...d, x, lane };
  });

  const today = addDays(new Date(now).toISOString().slice(0, 10), 0);
  const ticks = [];
  for (let m = 1; m <= 12; m += 1) {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + m);
    const iso = d.toISOString().slice(0, 10);
    const offset = daysRemaining(iso, now);
    if (offset == null || offset > SPAN_DAYS) continue;
    ticks.push({ x: offset / SPAN_DAYS, label: MONTHS[d.getUTCMonth()], year: d.getUTCMonth() === 0 ? d.getUTCFullYear() : null, minor: d.getUTCMonth() % 3 !== 0, nearStart: offset / SPAN_DAYS < 0.1 });
  }

  const next = inSpan[0] || null;
  const lanes = Math.max(1, Math.min(MAX_LANES, laneEnds.length));
  return { markers, overdue, later, undated, ticks, next, lanes };
}

export default function DeadlineTimeline({ rows, now = new Date(), selectedTenureId = null, onSelect }) {
  const model = useMemo(() => timelineModel(rows, now), [rows, now]);
  if (!rows.length) return null;
  const { markers, overdue, later, undated, ticks, next, lanes } = model;

  return (
    <section className="tm-deadlines" aria-labelledby="tm-deadlines-title">
      <div className="tm-deadlines-head">
        <h3 id="tm-deadlines-title">Next 12 months</h3>
        <p className="tm-deadlines-next">
          {next
            ? <>Next good-to date: <strong>{claimName(next.row)}</strong> ({next.row.tenure.tenure_number}) on {next.row.tenure.good_to_date}, {next.days === 0 ? 'today' : next.days === 1 ? 'tomorrow' : `in ${next.days} days`}</>
            : 'No good-to dates in the next 12 months.'}
          {overdue.length > 0 && <span className="tm-deadlines-overdue-note"> · {overdue.length} past good-to date</span>}
        </p>
      </div>

      <div className="tm-deadlines-body" aria-hidden="true">
        {overdue.length > 0 && (
          <div className="tm-deadlines-past">
            {overdue.slice(0, 6).map((d) => (
              <button
                key={d.row.tenure.id}
                type="button"
                tabIndex={-1}
                className={`tm-dl-dot is-past${selectedTenureId === d.row.tenure.id ? ' is-selected' : ''}`}
                style={{ background: d.band.color }}
                title={`${claimName(d.row)} (${d.row.tenure.tenure_number}): ${formatDaysRemaining(d.days)}`}
                onClick={() => onSelect?.(d.row)}
              />
            ))}
            <span>Past</span>
          </div>
        )}
        <div className="tm-deadlines-track" style={{ height: `${28 + lanes * 26}px` }}>
          <div className="tm-deadlines-axis" />
          {ticks.map((t) => (
            <span key={`${t.label}-${t.x}`} className={`tm-dl-tick${t.minor ? ' is-minor' : ''}${t.nearStart ? ' is-near-start' : ''}`} style={{ left: `${t.x * 100}%` }}>
              {t.label}{t.year ? ` ${t.year}` : ''}
            </span>
          ))}
          <span className="tm-dl-today" style={{ left: 0 }}>Today</span>
          {markers.map((m) => (
            <button
              key={m.row.tenure.id}
              type="button"
              tabIndex={-1}
              className={`tm-dl-marker${selectedTenureId === m.row.tenure.id ? ' is-selected' : ''}`}
              style={{ left: `${m.x * 100}%`, bottom: `${26 + m.lane * 26}px`, '--tl-colour': m.band.color }}
              title={`${claimName(m.row)} (${m.row.tenure.tenure_number}): ${m.row.tenure.good_to_date}, ${formatDaysRemaining(m.days)}`}
              onClick={() => onSelect?.(m.row)}
            >
              <span className="tm-dl-icon">{m.band.icon}</span>
              <span className="tm-dl-name">{claimName(m.row)}</span>
            </button>
          ))}
        </div>
        {later.length > 0 && (
          <div className="tm-deadlines-later">
            <strong>{later.length}</strong>
            <span>later</span>
          </div>
        )}
      </div>

      {/* The same information in text, for screen readers. */}
      <ol className="tm-sr-only">
        {overdue.map((d) => <li key={d.row.tenure.id}>{claimName(d.row)} ({d.row.tenure.tenure_number}): {formatDaysRemaining(d.days)}</li>)}
        {markers.map((m) => <li key={m.row.tenure.id}>{claimName(m.row)} ({m.row.tenure.tenure_number}): good-to {m.row.tenure.good_to_date}, {formatDaysRemaining(m.days)}</li>)}
        {later.length > 0 && <li>{later.length} more after the next 12 months</li>}
        {undated > 0 && <li>{undated} without a published good-to date</li>}
      </ol>
    </section>
  );
}
