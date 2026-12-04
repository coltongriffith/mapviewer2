// Example maps shown in the homepage "Example maps" drawer: 1600x900 WebP in
// public/gallery/examples/, built in ExplorationMaps with fictional demo companies.
export const EXAMPLE_GROUPS = [
  { id: 'claims', label: 'Claims maps' },
  { id: 'target', label: 'Target maps' },
  { id: '3d', label: '3D maps' },
];

const W = 1600;
const H = 900;
const ex = (group, n, title, alt) => ({
  group, id: `${group}-${n}`, title, src: `/gallery/examples/${group}-${n}.webp`, width: W, height: H, alt,
});

export const EXAMPLE_MAPS = [
  ex('claims', 1, 'Project locator', 'Demo uranium project located on a national basemap with an inset'),
  ex('claims', 2, 'Claims and neighbours', 'Demo Nevada claim block over hillshade with neighbouring holders and access'),
  ex('claims', 3, 'Dark district map', 'Demo Yukon district map on a dark basemap with a regional fault and nearby claims'),
  ex('target', 1, 'Surface samples', 'Demo uranium property with classed surface samples and labelled highlights'),
  ex('target', 2, 'Soil geochem targets', 'Demo copper soil grid with anomaly halo and outlined targets'),
  ex('target', 3, 'Drill results plan', 'Demo gold drill plan with traces and a callout of reported intervals'),
  ex('3d', 1, 'Claims in relief', 'Demo 3D terrain with the claim package, neighbours and drill collars'),
  ex('3d', 2, 'Drill targets in 3D', 'Demo 3D view of drill traces, reported intervals and priority targets'),
  ex('3d', 3, 'Grade shells', 'Demo 3D block of nested copper grade shells from drill assays'),
];
