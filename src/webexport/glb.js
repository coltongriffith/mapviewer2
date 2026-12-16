// Web 3D export: a terrain mesh as a binary glTF 2.0 file whose one primitive is Draco-compressed
// (KHR_draco_mesh_compression, required). Its material points at the JPEG texture next to it, so the .glb opens on
// its own in any glTF viewer; preview.html and client sites can swap in the WebP.
const pad4 = (n) => (n + 3) & ~3;

/**
 * draco: { bytes: Uint8Array, attributes: { POSITION, TEXCOORD_0 } } from the encoder. mesh: surfaceMesh() output
 * (count, indices, min, max). texture: the image's relative file name, or null.
 */
export function writeGlb({ draco, mesh, texture = null, name = 'terrain', generator = 'Exploration Maps Web 3D export' }) {
  const binLen = pad4(draco.bytes.length);
  const attributes = { POSITION: 0 };
  const accessors = [
    { componentType: 5126, count: mesh.count, type: 'VEC3', min: mesh.min.map((v) => Math.fround(v)), max: mesh.max.map((v) => Math.fround(v)) },
  ];
  const dracoAttrs = { POSITION: draco.attributes.POSITION };
  if (draco.attributes.TEXCOORD_0 >= 0) {
    attributes.TEXCOORD_0 = accessors.length; dracoAttrs.TEXCOORD_0 = draco.attributes.TEXCOORD_0;
    accessors.push({ componentType: 5126, count: mesh.count, type: 'VEC2' });
  }
  const indices = accessors.length;
  accessors.push({ componentType: 5125, count: mesh.indices.length, type: 'SCALAR' });
  const gltf = {
    asset: { version: '2.0', generator },
    extensionsUsed: ['KHR_draco_mesh_compression'],
    extensionsRequired: ['KHR_draco_mesh_compression'],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name }],
    meshes: [{ name, primitives: [{ attributes, indices, mode: 4, material: 0, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: dracoAttrs } } }] }],
    materials: [{ name: `${name}_material`, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1, ...(texture && { baseColorTexture: { index: 0 } }) } }],
    ...(texture && { textures: [{ source: 0, sampler: 0 }], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }], images: [{ uri: texture }] }),
    accessors,
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: draco.bytes.length }],
    buffers: [{ byteLength: binLen }],
  };
  const json = new TextEncoder().encode(JSON.stringify(gltf)), jsonLen = pad4(json.length);
  const total = 12 + 8 + jsonLen + 8 + binLen, out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true); dv.setUint32(16, 0x4e4f534a, true); out.set(json, 20); out.fill(0x20, 20 + json.length, 20 + jsonLen);
  const b = 20 + jsonLen; dv.setUint32(b, binLen, true); dv.setUint32(b + 4, 0x004e4942, true); out.set(draco.bytes, b + 8);
  return out;
}

/** The JSON chunk of a .glb (tests and QA). */
export function readGlbJson(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), len = dv.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)));
}
/** The BIN chunk of a .glb. */
export function readGlbBin(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), len = dv.getUint32(12, true), b = 20 + len;
  return bytes.subarray(b + 8, b + 8 + dv.getUint32(b, true));
}
