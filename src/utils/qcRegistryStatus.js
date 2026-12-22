// GESTIM supplies status and recorded expiry separately in a weekly archive.
// Never turn date arithmetic against a cached row into a current legal status.
function dateOnly(value) {
  const date = String(value ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : '';
}

export function qcDatePassed(properties, today = new Date().toISOString().slice(0, 10)) {
  const date = dateOnly(properties?.GOOD_TO_DATE);
  return Boolean(date && date < today);
}

export function qcRecordedDate(properties, today) {
  if (properties?.QC_RECORDED_DATES) {
    const dates = properties.QC_RECORDED_DATES.map(value => dateOnly(value) || 'unavailable').join(' / ');
    return `recorded expiry dates: ${dates} (conflicting archive rows; verify current status)`;
  }
  const date = dateOnly(properties?.GOOD_TO_DATE);
  if (!date) return 'recorded date unavailable';
  return `recorded expiry date: ${date}${qcDatePassed(properties, today) ? ' (verify current status)' : ''}`;
}

export function qcArchiveLabel(features) {
  const date = dateOnly(features[0]?.properties?.SOURCE_ARCHIVE_RETRIEVED);
  const label = date && features.every((f) => dateOnly(f.properties?.SOURCE_ARCHIVE_RETRIEVED) === date)
    ? `fetched ${date} (` : '(retrieval date unavailable or mixed; ';
  return `Weekly archive ${label}not a live status check)`;
}

export function qcArchiveStatus(properties) {
  if (properties?.QC_ARCHIVE_STATUSES) {
    const values = properties.QC_ARCHIVE_STATUSES.map(value => value ?? 'unavailable').join(' / ');
    return `archive status: ${values} (conflicting archive rows; verify current status)`;
  }
  return properties?.STATUS ? `archive status: ${properties.STATUS}` : 'archive status unavailable (verify current status)';
}

export const qcConflict = (p) => p?.QC_ARCHIVE_STATUSES || p?.QC_RECORDED_DATES;
export const qcClaimDetails = (p) => ` · ${qcArchiveStatus(p)} · ${qcRecordedDate(p)}`;
