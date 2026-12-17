import React from 'react';
import {
  QC_SOURCE_LINE, QC_NOT_OFFICIAL_NOTICE, QC_AGREEMENT_URL, QC_AGREEMENT_LABEL,
} from '../../shared/registryNotices.js';

// The notice Quebec's licence terms require wherever GESTIM claims are shown:
// the exact source line, the not-official statement and a link to the data
// agreement (shared/registryNotices.js). One component so every page words it
// the same way.
export default function QuebecRegistryNotice({ as: Tag = 'p', className = 'registry-notice' }) {
  return (
    <Tag className={className} data-em="registry-notice-qc">
      {QC_SOURCE_LINE}. {QC_NOT_OFFICIAL_NOTICE}{' '}
      <a href={QC_AGREEMENT_URL} target="_blank" rel="noopener noreferrer">{QC_AGREEMENT_LABEL}</a>
    </Tag>
  );
}
