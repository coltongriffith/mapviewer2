// Exploration Maps Web 3D export: Draco-encodes terrain meshes off the main thread. A classic worker, so the asm.js
// encoder loads with importScripts from this same origin (the CSP's script-src 'self').
/* global importScripts, DracoEncoderModule, EMDraco */
importScripts('draco_encoder_1.3.6.js', 'encode-core.js');
var ready = EMDraco.loadEncoder(DracoEncoderModule);
self.onmessage = function (e) {
  var job = e.data;
  ready.then(function (w) {
    var r = EMDraco.encodeMesh(w.M, job.mesh);
    self.postMessage({ id: job.id, bytes: r.bytes, attributes: r.attributes }, [r.bytes.buffer]);
  }).catch(function (err) { self.postMessage({ id: job.id, error: String(err && err.message || err) }); });
};
