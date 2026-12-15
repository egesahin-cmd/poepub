/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, the listening half: where a sound's hits are, and how fast it goes.
   It runs as a Worker, because on a phone this takes long enough to hold up the
   page, and with it TRACKER's clock (the engine starts it and feeds it: study()
   in sampler-engine.js).

   In:  { x: Float32Array (one channel), sr, tempo: is the tempo wanted too }
   Out: { onsets: [seconds], analysis: { bpm, confidence }, or null when no pulse
          was found; left out when it was not wanted or the analyser would not load }
   ═══════════════════════════════════════════════════════════════════════════ */
importScripts('sampler-core.js');
onmessage = function (e) {
  var d = e.data, out = { onsets: SMPC.onsets(d.x, d.sr) };
  function send() { postMessage(out); }
  if (!d.tempo) { send(); return; }
  out.analysis = null;
  /* too short, or too few hits: the verdict is no tempo whatever the analyser would say */
  if (d.x.length / d.sr < SMPC.T.minDur || out.onsets.length < SMPC.T.minOnsets) { send(); return; }
  import('../vendor/realtime-bpm-analyzer-6.3.1.esm.js').then(function (lib) {
    /* the engine is named, and its range left alone: its confidence only means something on the default one */
    return lib.analyzeChannelData(d.x, d.sr, { engine: 'tempogram' }).then(function (r) {
      if (r) out.analysis = { bpm: r.bpmExact, confidence: r.confidence };
    }, function () {});
  }, function () { delete out.analysis; }).then(send);
};
