import React, { useState, useMemo } from 'react';
import { Card, EmptyHint } from './primitives';
import { relTime } from './metrics';
import {
  SESSION_DAY_OPTIONS, filterSessions, hasProblems, sessionPlace, sessionEntry, sessionActions, formatDuration,
} from './sessions';

function localTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export default function SessionsTab({ rows, days, onDays, onOpenSession }) {
  const [onlyProblems, setOnlyProblems] = useState(false);
  const shown = useMemo(() => filterSessions(rows, onlyProblems), [rows, onlyProblems]);
  const flagged = useMemo(() => (rows || []).filter(hasProblems).length, [rows]);

  return (
    <Card title="Sessions" eyebrow={`${(rows || []).length} sessions · ${flagged} with problems`} full
      action={
        <div className="admx-user-controls">
          <div className="admx-range" aria-label="Days">
            {SESSION_DAY_OPTIONS.map((d) => (
              <button key={d} className={`admx-range-btn${days === d ? ' active' : ''}`} aria-pressed={days === d} onClick={() => onDays(d)}>{d}d</button>
            ))}
          </div>
          <button className={`admx-chip${onlyProblems ? ' active' : ''}`} aria-pressed={onlyProblems} onClick={() => setOnlyProblems((v) => !v)}>
            Only sessions with problems
          </button>
        </div>
      }>
      {shown.length === 0 ? <EmptyHint>{onlyProblems ? 'No problems found.' : 'No sessions.'}</EmptyHint> : (
        <div className="adm-table-wrap"><table className="adm-table">
          <thead><tr><th scope="col">When</th><th scope="col">Where</th><th scope="col">Entry</th><th scope="col">Did</th><th scope="col">Problems</th><th scope="col" /></tr></thead>
          <tbody>
            {shown.map((r) => {
              const { place, device } = sessionPlace(r);
              const { path, tag } = sessionEntry(r);
              return (
                <tr key={r.session_id}>
                  <td title={r.session_id}>{relTime(r.last_seen)}<div className="adm-muted">{localTime(r.first_seen)} · {formatDuration(r.duration_s)}</div></td>
                  <td>{place}{device && <div className="adm-muted">{device}</div>}</td>
                  <td><span className="adm-mono">{path}</span>{tag && <div className="adm-muted">{tag}</div>}</td>
                  <td>{sessionActions(r).join(' · ')}{r.signed_in && <div className="adm-muted">signed in</div>}</td>
                  <td>{hasProblems(r)
                    ? <span className="sum-steps">{r.problems.map((p) => <span key={p} className="sum-step sum-step-bad">{p}</span>)}</span>
                    : <span className="adm-muted">—</span>}</td>
                  <td><button className="admx-details-btn" onClick={() => onOpenSession(r.session_id)}>Journey</button></td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
      )}
    </Card>
  );
}
