import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.js';
export default defineConfig({
  ...base,
  testMatch: ['three-d-work-safety.spec.js', 'three-d-local-backup-account.spec.js', 'report-text-search.spec.js', 'admin-dashboard.spec.js', 'account-save.spec.js', 'signup-handoff.spec.js', 'shared-map-download.spec.js', 'mobile-handoff.spec.js', 'fullres-offer.spec.js', 'three-d-account.spec.js', 'three-d-brand-kits.spec.js', 'three-d-drill-source.spec.js', 'workspace.spec.js', 'three-d-share.spec.js', 'three-d-versions.spec.js', 'brand-style.spec.js', 'project-naming.spec.js', 'studio-style.spec.js', 'account-3d-workspace.spec.js', 'three-d-crew-life.spec.js', 'geo-labels.spec.js', 'package-export.spec.js', 'emap-api.spec.js', 'svg-branding-fonts.spec.js', 'drill-plan-property.spec.js', 'embed-map.spec.js', 'quebec-registry-notice.spec.js', 'free-vector-offer.spec.js', 'qgis-open-link.spec.js'],
  projects: [
    { ...base.projects[0], name: 'admin-desktop' },
    { ...base.projects[0], name: 'admin-mobile', use: { ...base.projects[0].use, ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
  webServer: { ...base.webServer, command: 'node scripts/serve-like-vercel.mjs', env: { E2E_DIST: 'dist-auth-check' } },
});
