export function lookupNeedsRecovery(project, projectId, current, lastSaved) {
  if (projectId && current === lastSaved) return false;
  const layout = project?.layout || {};
  return current !== lastSaved || Boolean(project?.layers?.length || project?.areaClaims?.features?.length ||
    project?.callouts?.length || project?.markers?.length || project?.ellipses?.length || layout.autoInsetRegion ||
    (layout.title && layout.title !== 'Project Map') || layout.footerText || layout.insetLabel || layout.projectNumber);
}

export function locatorJurisdiction(region) {
  if (!region?.abbrev || !['CA','US'].includes(region.country)) return null;
  return (region.country === 'US' ? 'us-' : '') + region.abbrev.toLowerCase();
}

export function nearbyIdentityMismatch(project) {
  const area = project?.areaClaims;
  if (!area?.visible || !area.features?.length || !area.province) return false;
  const locator = locatorJurisdiction(project.layout?.autoInsetRegion);
  if (area.standalone) return Boolean(locator && locator !== area.province);
  const primary = project.layers?.find(l => l.visible !== false && l.id === project.layout?.primaryLayerId)
    || project.layers?.find(l => l.visible !== false && ['claims','property'].includes(l.role));
  return Boolean(primary?.provenance?.province && primary.provenance.province !== area.province && locator && locator !== area.province);
}
