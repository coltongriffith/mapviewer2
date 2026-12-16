import React from 'react';
import { StatTile, Card, ColumnChart, EmptyHint, HBarsV2 } from './primitives';
import { fmtNum, fmtDate, relTime } from './metrics';

// The QGIS plugin's funnel. Data: admin_get_qgis_funnel
// (supabase/migrations/20261216090000_admin_qgis_funnel.sql), read from the
// usage rows the plugin API writes (qgis_plugin_events).

const TIER = { free: 'Free', pro: 'Pro', company: 'Company' };
const STATUS = { ok: 'Rendered', rate_limited: 'Over the daily limit', failed: 'Render failed' };
const PROVINCE = { bc: 'British Columbia', on: 'Ontario', qc: 'Quebec', unknown: 'Not recorded' };

const rows = (list, labels = {}) => (list || []).map((r) => ({ label: labels[r.kind] || r.kind, value: r.n, sub: r.accounts != null ? `${fmtNum(r.accounts)} ${Number(r.accounts) === 1 ? 'account' : 'accounts'}` : null }));
const pct = (part, whole) => (Number(whole) > 0 ? `${Math.round((Number(part) / Number(whole)) * 100)}% of the step before` : 'No one at the step before yet');

export function funnelSteps(t) {
  return [
    { label: 'Installs seen', value: t.installs, detail: 'Distinct installs that called the plugin API' },
    { label: 'Loaded claims', value: t.searched, detail: pct(t.searched, t.installs) },
    { label: 'Connected an account', value: t.connected, detail: pct(t.connected, t.searched) },
    { label: 'Exported a figure', value: t.exported, detail: pct(t.exported, t.connected), unit: 'accounts' },
    { label: 'On a paid plan', value: t.paid, detail: pct(t.paid, t.exported), unit: 'accounts' },
  ];
}

export default function QgisTab({ data }) {
  const t = data.totals;
  const since = data.tracking_since ? fmtDate(data.tracking_since) : null;
  const steps = funnelSteps(t);
  return <>
    <div className="growth-tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
      {steps.map((s, i) => (
        <StatTile key={s.label} label={s.label} value={fmtNum(s.value)} detail={s.detail}
          accent={['#142126', '#176b87', '#287454', '#c65322', '#435459'][i]} />
      ))}
    </div>
    <p className="admx-since-note sum-excluded">
      {since ? `Counted from ${since}, when the plugin API began logging.` : 'No plugin activity recorded yet.'} Installs are counted by the random ID each QGIS profile sends; the last two steps count accounts. Admin accounts are left out.
    </p>

    <Card title="Plugin activity per day" full>
      <ColumnChart series={data.daily} barKey="searches" barLabel="claim searches" lineKey="exports" lineLabel="figures exported"
        ariaLabel="QGIS plugin claim searches and exports per day" empty="No plugin activity in this period." />
    </Card>

    <div className="growth-grid">
      <Card title="Exports by plan" count={Number(t.exports) || null}>
        <HBarsV2 rows={rows(data.exports_by_tier, TIER)} color="#c65322" empty={<EmptyHint since={since}>No figures exported in this period.</EmptyHint>} />
      </Card>
      <Card title="Export outcomes" eyebrow={`${fmtNum(t.exports_failed)} did not render`}>
        <HBarsV2 rows={rows(data.export_statuses, STATUS)} color="#435459" empty={<EmptyHint>No export requests in this period.</EmptyHint>} />
      </Card>
      <Card title="Exports by format">
        <HBarsV2 rows={rows(data.exports_by_format, { png: 'PNG', pdf: 'PDF' })} color="#287454" empty={<EmptyHint>No figures exported in this period.</EmptyHint>} />
      </Card>
      <Card title="Claim searches by province" count={Number(t.searches) || null}>
        <HBarsV2 rows={rows(data.searches_by_province, PROVINCE)} color="#176b87" empty={<EmptyHint>No claim searches in this period.</EmptyHint>} />
      </Card>
      <Card title="Into the product" eyebrow="What plugin accounts did next">
        <div className="admx-health">
          <div className="admx-health-stat"><strong>{fmtNum(t.browser_signins)}</strong><span>signed in from the plugin</span></div>
          <div className="admx-health-stat"><strong>{fmtNum(t.accounts)}</strong><span>accounts used a key</span></div>
          <div className="admx-health-stat"><strong>{fmtNum(t.opened_accounts)}</strong><span>opened a map in the editor ({fmtNum(t.maps_opened)} maps)</span></div>
          <div className="admx-health-stat"><strong>{fmtNum(t.watching_accounts)}</strong><span>started watching claims</span></div>
        </div>
        {(Number(t.open_blocked) > 0 || Number(t.watch_capped) > 0) && (
          <p className="admx-since-note sum-excluded">Hit a Free limit: {fmtNum(t.open_blocked)} map sends stopped at the saved-map limit, {fmtNum(t.watch_capped)} watch requests capped at the plan's claim count.</p>
        )}
      </Card>
      <Card title="Plugin and QGIS versions" eyebrow="Installs">
        <HBarsV2 rows={(data.versions || []).map((v) => ({ label: `${v.plugin} on QGIS ${String(v.qgis).split('.').slice(0, 2).join('.')}`, value: v.installs }))} color="#142126"
          empty={<EmptyHint>No installs seen in this period.</EmptyHint>} />
      </Card>
    </div>

    <Card title="Who is exporting" eyebrow="By email domain, never the address" full>
      {(data.domains || []).length ? (
        <div className="adm-table-scroll"><table className="adm-table">
          <thead><tr><th>Email domain</th><th>Accounts</th><th>Figures exported</th><th>Plan</th><th>Last seen</th></tr></thead>
          <tbody>
            {data.domains.map((d) => (
              <tr key={d.domain}><td>{d.domain}</td><td>{fmtNum(d.accounts)}</td><td>{fmtNum(d.exports)}</td><td>{TIER[d.tier] || 'Free'}</td><td>{relTime(d.last_seen)}</td></tr>
            ))}
          </tbody>
        </table></div>
      ) : <EmptyHint since={since}>No one has connected an account in this period.</EmptyHint>}
    </Card>
  </>;
}
