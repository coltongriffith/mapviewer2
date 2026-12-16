// Web 3D export: one saved map → a web-ready 3D scene package (.zip). Browser only; the numbers are decided in
// build.js. Lazy: loaded when "Export → Web 3D (.zip)" is pressed.
import { zipSync, strToU8 } from 'fflate';
import { collectScene } from './collect.js';
import { buildPackage, LODS, stableJson, BUFFER } from './build.js';
import { surfaceMesh } from './surface.js';
import { writeGlb } from './glb.js';
import { canvasBytes, downscale, drapeTexture, loadHeights, TERRAIN_CREDIT } from './tiles.js';
import previewHtml from './preview.html?raw';

export const BUDGET = { desktop: 15 * 1024 * 1024, mobile: 6 * 1024 * 1024 };

let worker = null, seq = 0;
function encode(mesh) {
  if (!worker) worker = new Worker('/vendor/draco/encode-worker.js');
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const on = (e) => { if (e.data?.id !== id) return; worker.removeEventListener('message', on); e.data.error ? reject(new Error(e.data.error)) : resolve(e.data); };
    worker.addEventListener('message', on);
    worker.addEventListener('error', (e) => reject(new Error(e.message || 'The Draco encoder did not load.')), { once: true });
    worker.postMessage({ id, mesh: { positions: mesh.positions, uvs: mesh.uvs, indices: mesh.indices } });
  });
}

const dataUrlBytes = (u) => {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(u || ''); if (!m) return null;
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg', 'image/webp': 'webp' }[m[1]]; if (!ext) return null;
  const bytes = m[2] ? Uint8Array.from(atob(m[3]), (c) => c.charCodeAt(0)) : strToU8(decodeURIComponent(m[3]));
  return { name: `logo.${ext}`, bytes };
};
const slug = (s) => String(s || 'map').normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'map';

/**
 * payload: the saved map. opts: { mapId, mapName, savedAt (ISO; the export date, so re-exports diff cleanly),
 * ve, disclosure, roles, onStatus }. → { filename, bytes, summary }.
 */
export async function exportWeb3d(payload, opts = {}) {
  const status = opts.onStatus || (() => {});
  status('Reading the map…');
  const scene = collectScene(payload, { roles: opts.roles });
  if (!scene.extent) throw new Error('This map has no saved view or data to frame. Open it, frame the area, save, then export.');
  const x = scene.extent, pad = 2 * BUFFER + 0.05, dw = (x.e - x.w) * pad, dh = (x.n - x.s) * pad;
  status('Loading terrain…');
  const dem = await loadHeights({ w: x.w - dw, e: x.e + dw, s: x.s - dh, n: x.n + dh });
  const exportDate = opts.savedAt ? new Date(opts.savedAt).toISOString() : null;
  const logo = dataUrlBytes(scene.brand.logo);

  status('Building the scene…');
  let pkg = buildPackage(scene, dem.heightAt, { mapId: opts.mapId, mapName: opts.mapName, exportDate, ve: opts.ve, disclosure: opts.disclosure, terrainCredit: TERRAIN_CREDIT, files: { logo: logo?.name || null } });
  status('Draping the basemap…');
  const tex = await drapeTexture(scene.basemap, pkg.box, pkg.frame, LODS.desktop.texture, scene.blankBg);
  const texM = downscale(tex.canvas, LODS.mobile.texture);

  status('Compressing terrain (Draco)…');
  const meshD = surfaceMesh(pkg.surfaces.desktop), meshM = surfaceMesh(pkg.surfaces.mobile);
  const [dD, dM] = [await encode(meshD), await encode(meshM)];
  const glbD = writeGlb({ draco: dD, mesh: meshD, texture: 'terrain_texture.jpg' });
  const glbM = writeGlb({ draco: dM, mesh: meshM, texture: 'terrain_texture_mobile.jpg', name: 'terrain_mobile' });

  status('Writing textures…');
  // Highest quality that keeps each level inside its budget (WebP is what a site loads; JPEG is the fallback).
  const fit = async (canvas, glb, budget, json) => {
    for (const q of [0.86, 0.78, 0.7, 0.6, 0.5]) {
      const webp = await canvasBytes(canvas, 'image/webp', q), jpg = await canvasBytes(canvas, 'image/jpeg', q);
      if (glb.length + webp.length + json <= budget || q === 0.5) return { webp, jpg, q };
    }
    return null;
  };
  const jsonBytes = (j) => Object.entries(j).reduce((s, [k, v]) => s + (k === 'scene.json' ? 0 : stableJson(v).length), 0);
  const jb = jsonBytes(pkg.json);
  const tD = await fit(tex.canvas, glbD, BUDGET.desktop, jb), tM = await fit(texM, glbM, BUDGET.mobile, jb);
  const bytesD = glbD.length + tD.webp.length + jb, bytesM = glbM.length + tM.webp.length + jb;

  // The manifest again, now that file sizes and credits are known (the geometry is unchanged).
  pkg = buildPackage(scene, dem.heightAt, {
    mapId: opts.mapId, mapName: opts.mapName, exportDate, ve: opts.ve, disclosure: opts.disclosure, terrainCredit: TERRAIN_CREDIT, basemapCredit: tex.credit,
    files: { logo: logo?.name || null, desktopTexturePx: [tex.canvas.width, tex.canvas.height], mobileTexturePx: [texM.width, texM.height], desktopBytes: bytesD, mobileBytes: bytesM },
  });
  const mtime = exportDate ? new Date(exportDate) : new Date('2026-01-01T00:00:00Z');
  const stored = (b) => [b, { level: 0, mtime }], packed = (s) => [strToU8(s), { level: 9, mtime }];
  const files = {
    'scene.json': packed(stableJson(pkg.json['scene.json'])),
    ...Object.fromEntries(Object.entries(pkg.json).filter(([k]) => k !== 'scene.json').map(([k, v]) => [k, packed(stableJson(v))])),
    'terrain.glb': stored(glbD), 'terrain_mobile.glb': stored(glbM),
    'terrain_texture.webp': stored(tD.webp), 'terrain_texture.jpg': stored(tD.jpg),
    'terrain_texture_mobile.webp': stored(tM.webp), 'terrain_texture_mobile.jpg': stored(tM.jpg),
    'preview.html': packed(previewHtml),
    ...(logo && { [logo.name]: stored(logo.bytes) }),
  };
  const ordered = Object.fromEntries(Object.keys(files).sort().map((k) => [k, files[k]]));
  const bytes = zipSync(ordered);
  const m = pkg.json['scene.json'];
  return {
    filename: `${slug(m.project_name || opts.mapName)}_web3d.zip`,
    bytes,
    summary: {
      desktopMB: bytesD / 1048576, mobileMB: bytesM / 1048576, zipMB: bytes.length / 1048576,
      layers: m.layers, missing: m.missing, notes: m.notes, demTiles: dem.tiles, textureTiles: tex.tiles,
      overBudget: bytesD > BUDGET.desktop || bytesM > BUDGET.mobile,
    },
  };
}
