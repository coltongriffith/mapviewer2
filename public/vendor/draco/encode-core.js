// Exploration Maps Web 3D export: one terrain mesh to a Draco buffer, for a glTF KHR_draco_mesh_compression primitive.
// Shared by the browser worker (encode-worker.js) and the tests (node). The encoder is Draco 1.3.6's asm.js build
// (draco_encoder_1.3.6.js, Apache-2.0, see LICENSE): it needs no WebAssembly, so the site's CSP stays as it is.
// Same mesh in, same bytes out.
(function (root) {
  function encodeMesh(M, mesh) {
    var positions = mesh.positions, uvs = mesh.uvs, indices = mesh.indices;
    var points = positions.length / 3, faces = indices.length / 3;
    var enc = new M.Encoder(), builder = new M.MeshBuilder(), dm = new M.Mesh(), out = new M.DracoInt8Array();
    try {
      builder.AddFacesToMesh(dm, faces, indices);
      var pos = builder.AddFloatAttributeToMesh(dm, M.POSITION, points, 3, positions);
      var uv = uvs ? builder.AddFloatAttributeToMesh(dm, M.TEX_COORD, points, 2, uvs) : -1;
      enc.SetAttributeQuantization(M.POSITION, mesh.positionBits || 16);
      if (uvs) enc.SetAttributeQuantization(M.TEX_COORD, mesh.uvBits || 14);
      enc.SetSpeedOptions(5, 5);
      enc.SetEncodingMethod(M.MESH_EDGEBREAKER_ENCODING);
      var len = enc.EncodeMeshToDracoBuffer(dm, out);
      if (!(len > 0)) throw new Error('Draco could not encode the terrain mesh.');
      var bytes = new Uint8Array(len);
      for (var i = 0; i < len; i++) bytes[i] = out.GetValue(i) & 255;
      return { bytes: bytes, attributes: { POSITION: pos, TEXCOORD_0: uv } };
    } finally {
      M.destroy(out); M.destroy(dm); M.destroy(builder); M.destroy(enc);
    }
  }
  // The module, ready, wrapped in { M }: the Emscripten module has its own then(), so a promise resolved with it
  // directly would wait on that instead.
  function loadEncoder(factory) {
    return new Promise(function (resolve) {
      factory({ onModuleLoaded: function (m) { resolve({ M: m }); } });
    });
  }
  var api = { encodeMesh: encodeMesh, loadEncoder: loadEncoder };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.EMDraco = api;
})(typeof self !== 'undefined' ? self : this);
