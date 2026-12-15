/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, the listening half: where a sound's hits are. It runs as a Worker,
   because on a phone this takes long enough to hold up the page, and with it
   TRACKER's clock (the engine starts it and feeds it: study() in
   sampler-engine.js).

   In:  { x: Float32Array (one channel), sr }
   Out: { onsets: [seconds] }
   ═══════════════════════════════════════════════════════════════════════════ */
importScripts('sampler-core.js');
onmessage = function (e) {
  postMessage({ onsets: SMPC.onsets(e.data.x, e.data.sr) });
};
