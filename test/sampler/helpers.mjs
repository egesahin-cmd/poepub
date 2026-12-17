// Shared by the sampler's browser checks (audio.mjs, ui.mjs, smooth.mjs, keep.mjs).
import { sleep } from '../link/rig.mjs';
export { sleep };

/* Run an async function body in the page and wait for its JSON result
   (the rig's ev() does not await promises). */
export async function run(p, body, ms = 20000) {
  await p.ev(`window.__r = undefined; (async function(){ ${body} })().then(function(v){ window.__r = JSON.stringify(v === undefined ? null : v); }, function(e){ window.__r = JSON.stringify({ err: String(e && e.stack || e) }); }); 1`);
  const end = Date.now() + ms;
  for (;;) {
    const r = await p.ev(`window.__r`);
    if (typeof r === 'string') return JSON.parse(r);
    if (Date.now() > end) return { err: 'timeout' };
    await sleep(50);
  }
}

/* Page-side fixtures, injected with p.ev(HELPERS). Later tasks add to this. */
export const HELPERS = `
/* a mono sine at half scale; no audio context needed */
window.__sine = function (sec, hz, sr) {
  var b = new AudioBuffer({ length: Math.round(sec * sr), numberOfChannels: 1, sampleRate: sr }), d = b.getChannelData(0);
  for (var i = 0; i < d.length; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * hz * i / sr);
  return b;
};
/* one 2 ms decaying click on every beat; beats * 60 / bpm seconds long */
window.__clicks = function (bpm, beats, sr) {
  var per = 60 / bpm, b = new AudioBuffer({ length: Math.round(beats * per * sr), numberOfChannels: 1, sampleRate: sr }), d = b.getChannelData(0), n = Math.round(0.002 * sr);
  for (var k = 0; k < beats; k++) { var at = Math.round(k * per * sr); for (var i = 0; i < n && at + i < d.length; i++) d[at + i] = 0.9 * (1 - i / n) * (i % 2 ? -1 : 1); }
  return b;
};
/* the largest absolute sample an analyser on node sees over ms */
window.__an = function (node) { if (!node.__an) { node.__an = AC.createAnalyser(); node.__an.fftSize = 2048; node.connect(node.__an); } return node.__an; };
window.__peak = function (node, ms) {
  var an = __an(node);
  return new Promise(function (res) {
    var buf = new Float32Array(an.fftSize), m = 0, end = performance.now() + ms;
    (function poll() {
      an.getFloatTimeDomainData(buf);
      for (var i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
      if (performance.now() < end) setTimeout(poll, 15); else res(m);
    })();
  });
};
/* an AudioBuffer as a .wav File, as a file picker would hand it over */
window.__wavFile = function (b, name) {
  var ch = []; for (var c = 0; c < b.numberOfChannels; c++) ch.push(b.getChannelData(c));
  return new File([SMPC.wav(ch, b.sampleRate)], name, { type: 'audio/wav' });
};
/* the pitch at a node right now: rising zero crossings over one analyser window */
window.__freq = function (node) {
  var an = __an(node), buf = new Float32Array(an.fftSize), n = 0, first = -1, last = -1;
  an.getFloatTimeDomainData(buf);
  for (var i = 1; i < buf.length; i++) if (buf[i - 1] < 0 && buf[i] >= 0) { n++; if (first < 0) first = i; last = i; }
  return n > 1 ? (n - 1) * AC.sampleRate / (last - first) : 0;
};
/* the RMS at a node over ms: analyser windows read every 20 ms */
window.__rms = function (node, ms) {
  var an = __an(node);
  return new Promise(function (res) {
    var buf = new Float32Array(an.fftSize), s = 0, n = 0, end = performance.now() + ms;
    (function poll() {
      an.getFloatTimeDomainData(buf);
      for (var i = 0; i < buf.length; i++) s += buf[i] * buf[i];
      n += buf.length;
      if (performance.now() < end) setTimeout(poll, 20); else res(Math.sqrt(s / n));
    })();
  });
};
/* wait until f() is true, 4 s at most */
window.__till = async function (f) { for (var i = 0; i < 160 && !f(); i++) await __w(25); return !!f(); };
/* lead seconds of a quiet room (hiss at -44 dB), then those clicks with the hiss under them */
window.__room = function (lead, bpm, beats, sr) {
  var a = __clicks(bpm, beats, sr).getChannelData(0), n0 = Math.round(lead * sr), b = new AudioBuffer({ length: n0 + a.length, numberOfChannels: 1, sampleRate: sr }), d = b.getChannelData(0), x = 1;
  for (var i = 0; i < d.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; d[i] = (x / 2147483648 - 1) * 0.006 + (i < n0 ? 0 : a[i - n0]); }
  return b;
};
/* when a buffer first gets loud, in seconds */
window.__loud = function (b) { var d = b.getChannelData(0); for (var i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.4) return i / b.sampleRate; return -1; };
/* what the sampler's bus gives while go() runs and for ms after it: one channel of samples, from the recorder */
window.__take = async function (go, ms) { await SMP.rec.start('sampler'); await go(); await __w(ms); var r = await SMP.rec.stop(); SMPGET.close(); return { d: r.buffer.getChannelData(0), sr: r.buffer.sampleRate }; };
/* where that gets loud after being quiet, and how loud each of those is: [{t, pk}], t in seconds from the first.
   gap: how long after one the next may come (50 ms unless given) */
window.__hitsIn = function (tk, lvl, gap) {
  var out = [], d = tk.d, sr = tk.sr, hold = Math.round((gap || 0.05) * sr);
  for (var i = 0; i < d.length; i++) if (Math.abs(d[i]) > lvl) { for (var m = 0, k = i; k < Math.min(d.length, i + hold); k++) m = Math.max(m, Math.abs(d[k])); out.push({ t: i / sr, pk: m }); i += hold; }
  return out.map(function (h) { return { t: h.t - out[0].t, pk: h.pk }; });
};
/* a tone of hz with a click on every beat given: something that rings on between its hits */
window.__ring = function (sec, hz, sr, clicks) {
  var b = __sine(sec, hz, sr), d = b.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] *= 0.5;
  clicks.forEach(function (t) { var at = Math.round(t * sr); for (var k = 0; k < 0.002 * sr; k++) d[at + k] += 0.6 * (1 - k / (0.002 * sr)) * (k % 2 ? -1 : 1); });
  return b;
};
window.__w = function (ms) { return new Promise(function (f) { setTimeout(f, ms); }); };
1`;
