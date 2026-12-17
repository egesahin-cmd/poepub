/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, the stretching half: a sound at another length, or another pitch, the
   one without the other (FIT: SMOOTH). It runs as a Worker: half a minute of stereo
   keeps a phone busy for a second or more (the engine starts it and feeds it: render()
   in sampler-engine.js).

   The work is Signalsmith Stretch's. Its file is made for an audio worklet. Here it finds
   the few globals it looks for in one, and what it compiles is then called directly, as
   fast as it goes: no second audio engine, and the length comes out exact.

   In:  { chans: [Float32Array], the sound, sr, len: the frames it is to have, tail: how many
          more after those (it runs on, for a crossfade), semis, loop: what is before and after
          it is itself, going round, and not silence }
   Out: { chans: [Float32Array of len + tail] }, or null: it cannot be done here
   ═══════════════════════════════════════════════════════════════════════════ */
var Processor = null, begun = null;
self.sampleRate = 48000; self.currentTime = 0;               /* the library reads these once, to set itself up; each sound brings its own rate */
self.registerProcessor = function (name, P) { Processor = P; };
self.AudioWorkletProcessor = function () { this.port = { postMessage: function (m) { if (m[0] === 'ready') begun(); } }; };
self.onunhandledrejection = function (e) { e.preventDefault(); postMessage(null); };   /* its WebAssembly would not start */
importScripts('../vendor/signalsmith-stretch-1.3.2.js');
var unit, ready = new Promise(function (f) { begun = f; });
unit = new Processor({ numberOfOutputs: 1, outputChannelCount: [2] });
onmessage = function (e) {
  ready.then(function () {
    var out = stretch(unit.wasmModule, e.data);
    postMessage({ chans: out }, out.map(function (c) { return c.buffer; }));
  });
};

function stretch(M, d) {
  var n = d.chans.length, frames = d.chans[0].length, rate = frames / d.len, B = 4096;      /* rate: frames read for each one written */
  M._presetDefault(n, d.sr); M._reset();
  M._setTransposeSemitones(d.semis, 8000 / d.sr);                                           /* its own default: above 8 kHz it moves less */
  var lead = M._blockSamples() + M._intervalSamples(), ahead = M._inputLatency();           /* it listens this long before S, and reads this far ahead */
  var skip = M._outputLatency() + Math.round(lead / rate), want = d.len + d.tail, total = skip + want;
  var ins = d.chans.map(function (x) { return around(x, lead, ahead + Math.round(total * rate), d.loop); });
  var outs = d.chans.map(function () { return new Float32Array(want); });
  var room = Math.max(ahead, B, Math.ceil(B * rate) + 1), at = M._setBuffers(n, room), read = 0, done = 0;
  function view(k, size) { return new Float32Array(M.HEAP8.buffer, at + k * room * 4, size); }     /* asked for each time: its memory may have moved */
  function feed(size) { ins.forEach(function (x, c) { view(c, size).set(x.subarray(read, read + size)); }); read += size; }
  feed(ahead); M._seek(ahead, rate);
  while (done < total) {
    var m = Math.min(B, total - done), k = ahead + Math.round((done + m) * rate) - read, a = Math.max(0, skip - done);
    feed(k); M._process(k, m);
    if (a < m) outs.forEach(function (o, c) { o.set(view(n + c, m).subarray(a), done + a - skip); });
    done += m;
  }
  /* An attack is spread a little to both sides, and what lies before S is not in here: from nothing in 1 ms,
     or a soft one would begin on a click. Any longer and a hard one would lose its edge. */
  for (var r = Math.round(0.001 * d.sr), i = 0; i < Math.min(r, want); i++) outs.forEach(function (o) { o[i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / r); });
  return outs;
}
/* `size` frames of the sound and what is round it, from `lead` before its start. */
function around(x, lead, size, loop) {
  var out = new Float32Array(size), n = x.length;
  if (!loop) { out.set(size < lead + n ? x.subarray(0, size - lead) : x, lead); return out; }
  for (var i = 0, j = ((-lead % n) + n) % n; i < size; i++) { out[i] = x[j]; if (++j === n) j = 0; }
  return out;
}
