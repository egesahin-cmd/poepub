/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, the pure half: state and its normalising, layout arithmetic,
   waveform and PCM helpers. No browser objects in here, so all of it is
   unit-tested in Node (test/sampler/core.test.js), as tenface.js's TF._ is.

   Loaded as a CLASSIC script, and only on a phone where the sampler is
   switched on (see the loader at the end of index.html).
   Spec: docs/superpowers/specs/2026-12-14-sampler-design.md
   ═══════════════════════════════════════════════════════════════════════════ */
var SMPC = (function () {
  'use strict';
  var PADS = 16, BLUE = '#2438c9';
  var PAGES = ['wave', 'pad', 'time', 'env', 'bus', 'ratio'];
  var FITS = ['tape', 'beats', 'smooth'];
  var SRCS = ['file', 'mic', 'inside', 'link', 'freesound'];
  /* seconds, and bytes of float data held in memory */
  var LIM = { pad: 30, mem: 120e6, mic: 60, inside: 60, link: 90, fs: 60, file: 300 };

  /* ── state ────────────────────────────────────────────────────────────────
     s, e are seconds into the pad's own buffer. att, dec, bendT are knob
     positions 0..100 (the engine maps them to times). */
  function pad() {
    return { id: null, name: '', s: 0, e: 0, vol: 80, pitch: 0, fine: 0, tone: 0,
             hold: false, loop: false, rev: false, att: 0, dec: 100, bend: 0, bendT: 30,
             warp: false, fit: 'tape', speed: 100, bpm: null, bpmBy: null, beats: null, meta: null };
  }
  function defaults() {
    var s = { v: 1, sel: 0, page: 'wave', src: 'file', pads: [],
              bus: { vol: 80, lo: 0, mid: 0, hi: 0 },
              ratio: { on: false, q: 12, lo: 1, hi: 32, mix: 100, tilt: 40, spread: 0, oct: 0 } };
    for (var i = 0; i < PADS; i++) s.pads.push(pad());
    return s;
  }

  /* Saved data is untrusted: every field falls back to its default on its own,
     so one bad value never costs the user the rest of their kit. */
  function num(v, lo, hi, d) { return typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d; }
  function int(v, lo, hi, d) { return Math.round(num(v, lo, hi, d)); }
  function bool(v, d) { return typeof v === 'boolean' ? v : d; }
  function str(v, max, d) { return typeof v === 'string' ? v.slice(0, max) : d; }
  function pick(v, list, d) { return list.indexOf(v) >= 0 ? v : d; }
  function obj(v) { return v && typeof v === 'object' ? v : {}; }
  function normPad(o) {
    o = obj(o);
    var d = pad(), meta = null;
    if (o.meta && typeof o.meta === 'object') { try { meta = JSON.parse(JSON.stringify(o.meta)); } catch (e) { meta = null; } }
    return {
      id: typeof o.id === 'string' && o.id ? o.id.slice(0, 40) : null,
      name: str(o.name, 24, d.name),
      s: num(o.s, 0, 3600, d.s), e: num(o.e, 0, 3600, d.e),
      vol: num(o.vol, 0, 100, d.vol), pitch: int(o.pitch, -24, 24, d.pitch), fine: int(o.fine, -50, 50, d.fine),
      tone: int(o.tone, -100, 100, d.tone),
      hold: bool(o.hold, d.hold), loop: bool(o.loop, d.loop), rev: bool(o.rev, d.rev),
      att: num(o.att, 0, 100, d.att), dec: num(o.dec, 0, 100, d.dec),
      bend: int(o.bend, -24, 24, d.bend), bendT: num(o.bendT, 0, 100, d.bendT),
      warp: bool(o.warp, d.warp), fit: pick(o.fit, FITS, d.fit), speed: num(o.speed, 50, 200, d.speed),
      bpm: typeof o.bpm === 'number' && isFinite(o.bpm) ? Math.max(20, Math.min(999, o.bpm)) : null,
      bpmBy: pick(o.bpmBy, ['auto', 'hand'], null),
      beats: typeof o.beats === 'number' && isFinite(o.beats) ? int(o.beats, 1, 256, 1) : null,
      meta: meta
    };
  }
  function normalize(str_) {
    var o; try { o = JSON.parse(str_); } catch (e) { o = null; }
    o = obj(o);
    var d = defaults(), b = obj(o.bus), r = obj(o.ratio), pads = Array.isArray(o.pads) ? o.pads : [];
    return {
      v: 1,
      sel: int(o.sel, 0, PADS - 1, d.sel),
      page: pick(o.page, PAGES, d.page),
      src: pick(o.src, SRCS, d.src),
      pads: d.pads.map(function (z, i) { return normPad(pads[i]); }),
      bus: { vol: num(b.vol, 0, 100, d.bus.vol), lo: num(b.lo, -12, 12, 0), mid: num(b.mid, -12, 12, 0), hi: num(b.hi, -12, 12, 0) },
      ratio: { on: bool(r.on, false), q: num(r.q, 1, 200, d.ratio.q), lo: int(r.lo, 1, 32, d.ratio.lo), hi: int(r.hi, 1, 32, d.ratio.hi),
               mix: num(r.mix, 0, 100, d.ratio.mix), tilt: num(r.tilt, -100, 100, d.ratio.tilt),
               spread: num(r.spread, -100, 100, d.ratio.spread), oct: int(r.oct, -4, 4, d.ratio.oct) }
    };
  }
  function serialize(s) { return JSON.stringify(s); }

  /* ── layout ───────────────────────────────────────────────────────────────
     Under the tab bar the fixed zones are: strip 42, screen + 8, page row 29,
     mode keys 38 and 20 of pad margins (6 above, 14 below). The pad grid takes
     what is left: 14 px each side, 6 px between pads. The screen is 150 px when
     that leaves pads of at least 56 px, otherwise 110. */
  var Z = { strip: 42, gap: 8, pages: 29, modes: 38, margins: 20, side: 14, between: 6, maxW: 480, minPad: 56 };
  function padFor(w, h, tabH, screen) {
    var fixed = Z.strip + screen + Z.gap + Z.pages + Z.modes + Z.margins;
    var gaps = Z.between * 3;
    return Math.floor(Math.min((Math.min(w, Z.maxW) - Z.side * 2 - gaps) / 4, (h - tabH - fixed - gaps) / 4));
  }
  function layout(w, h, tabH) {
    var p = padFor(w, h, tabH, 150);
    if (p >= Z.minPad) return { screen: 150, pad: p };
    return { screen: 110, pad: padFor(w, h, tabH, 110) };
  }

  /* ── waveform ─────────────────────────────────────────────────────────────
     peaks: n columns of (min, max), interleaved. */
  function peaks(data, n) {
    var out = new Float32Array(n * 2), len = data.length;
    for (var c = 0; c < n; c++) {
      var a = Math.floor(c * len / n), b = Math.max(a + 1, Math.floor((c + 1) * len / n)), lo = 0, hi = 0;
      if (a < len) { lo = hi = data[a]; }
      for (var i = a + 1; i < b && i < len; i++) { var v = data[i]; if (v < lo) lo = v; else if (v > hi) hi = v; }
      out[c * 2] = lo; out[c * 2 + 1] = hi;
    }
    return out;
  }
  /* The nearest index z (within win samples of i) where the signal changes sign
     between z and z + 1; i itself when there is none. */
  function snapZero(data, i, win) {
    var last = data.length - 2;
    for (var d = 0; d <= win; d++) {
      var b = i + d, a = i - d;
      if (b >= 0 && b <= last && data[b] * data[b + 1] <= 0) return b;
      if (a >= 0 && a <= last && data[a] * data[a + 1] <= 0) return a;
    }
    return i;
  }
  /* Where the sound is: s a little before the first sample over -50 dBFS, e a
     little after the last. Marker positions only: nothing is cut. */
  var TRIM = { level: Math.pow(10, -50 / 20), pad: 0.005 };
  function trimPoints(data, sr) {
    var n = data.length, first = -1, last = -1, i;
    for (i = 0; i < n; i++) if (Math.abs(data[i]) > TRIM.level) { first = i; break; }
    if (first < 0) return { s: 0, e: n / sr };
    for (i = n - 1; i >= first; i--) if (Math.abs(data[i]) > TRIM.level) { last = i; break; }
    return { s: Math.max(0, first / sr - TRIM.pad), e: Math.min(n / sr, (last + 1) / sr + TRIM.pad) };
  }

  /* The bus EQ: three fixed bands, each +-`range` dB. */
  var EQ = { lo: { type: 'lowshelf', f: 200 }, mid: { type: 'peaking', f: 1000, q: 0.7 }, hi: { type: 'highshelf', f: 4000 }, range: 12 };

  /* The ratio filter's 32 centre frequencies: fund x ratio x 2^oct, the arithmetic of NOISE's bank
     (index.html, nsRfBuild) with no globals. `spread` is a log-space stretch about band 1, in
     NOISE's unit (-0.2 .. 0.2). A band outside 20 Hz .. 20 kHz keeps a capped frequency and is
     not `ok`: it is muted, never folded back. `ratios` may be null (no list selected). */
  var RF_N = 32, RF_FMIN = 20, RF_FMAX = 20000;
  function ratioFreqs(ratios, fund, oct, spread) {
    var freq = [], ok = [], mul = Math.pow(2, oct || 0), f1 = ratios ? fund * ratios[0] * mul : 0;
    for (var i = 0; i < RF_N; i++) {
      var f0 = ratios && ratios[i] != null ? fund * ratios[i] * mul : 0;
      var f = spread && f1 > 0 && f0 > 0 ? f1 * Math.pow(f0 / f1, 1 + spread) : f0;
      f = Math.round(f * 100) / 100;
      ok.push(isFinite(f) && f >= RF_FMIN && f <= RF_FMAX);
      freq.push(isFinite(f) ? Math.max(RF_FMIN, Math.min(RF_FMAX, f)) : RF_FMAX);
    }
    return { freq: freq, ok: ok };
  }

  /* ── knobs to units ───────────────────────────────────────────────────────
     Pad settings are stored as knob positions; these are what they mean. */
  function rate(pitch, fine) { return Math.pow(2, (pitch * 100 + fine) / 1200); }
  function attMs(p) { return 2000 * Math.pow(p / 100, 3); }                       /* 0 .. 2 s, fine at the short end */
  function decMs(p) { return p >= 100 ? Infinity : 10 * Math.pow(400, p / 99); }  /* 10 ms .. 4 s, then FULL */
  function bendMs(p) { return 5 * Math.pow(400, p / 100); }                       /* 5 ms .. 2 s */
  /* One knob: left of centre closes a low-pass (20 kHz down to 200 Hz), right opens a high-pass (20 Hz up to 4 kHz). */
  function tone(v) {
    return { lp: 20000 * Math.pow(0.01, Math.max(0, -v) / 100), hp: 20 * Math.pow(200, Math.max(0, v) / 100) };
  }
  /* How long `dur` seconds of sample take to play when the rate starts at r0 and settles to r
     with time constant tau (the pitch envelope). Sample played by time T is
     r*T + (r0 - r)*tau*(1 - e^(-T/tau)); that has no closed inverse, so it is bisected. */
  function lasts(dur, r, r0, tau) {
    if (r0 === r || !(tau > 0)) return dur / r;
    var lo = 0, hi = dur / Math.min(r, r0), mid;
    for (var i = 0; i < 60; i++) {
      mid = (lo + hi) / 2;
      if (r * mid + (r0 - r) * tau * (1 - Math.exp(-mid / tau)) < dur) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /* ── PCM ──────────────────────────────────────────────────────────────────
     Audio is stored as 16-bit PCM (a quarter of the float size on disk). */
  function toPcm16(f) {
    var out = new Int16Array(f.length);
    for (var i = 0; i < f.length; i++) { var v = f[i]; out[i] = Math.round((v > 1 ? 1 : v < -1 ? -1 : v) * 32767); }
    return out;
  }
  function fromPcm16(p) {
    var out = new Float32Array(p.length);
    for (var i = 0; i < p.length; i++) out[i] = Math.max(-1, p[i] / 32767);
    return out;
  }
  function memBytes(frames, ch) { return frames * ch * 4; }
  /* A 16-bit PCM .wav file, channels interleaved. */
  function wav(chans, sr) {
    var ch = chans.length, n = ch ? chans[0].length : 0, bytes = n * ch * 2;
    var out = new ArrayBuffer(44 + bytes), v = new DataView(out), i, c, o = 44;
    function tag(at, t) { for (var k = 0; k < 4; k++) v.setUint8(at + k, t.charCodeAt(k)); }
    tag(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); tag(8, 'WAVE');
    tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
    tag(36, 'data'); v.setUint32(40, bytes, true);
    var pcm = chans.map(toPcm16);
    for (i = 0; i < n; i++) for (c = 0; c < ch; c++) { v.setInt16(o, pcm[c][i], true); o += 2; }
    return out;
  }

  /* ── a pasted YouTube link, and times written m:ss ──
     linkId is the same rule the server applies (sampler-server.js videoId; a test holds the two
     together): https, a YouTube host, and only the 11-character id counts. */
  var YT_HOSTS = ['www.youtube.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'];
  function linkUrl(raw) {
    if (typeof raw !== 'string') return null;
    var u;
    try { u = new URL(raw.trim()); } catch (e) { return null; }
    return u.protocol === 'https:' && YT_HOSTS.indexOf(u.hostname) >= 0 ? u : null;
  }
  function linkId(raw) {
    var u = linkUrl(raw), id = null, m;
    if (!u) return null;
    if (u.hostname === 'youtu.be') id = u.pathname.split('/')[1];
    else if (u.pathname === '/watch') id = u.searchParams.get('v');
    else { m = u.pathname.match(/^\/(shorts|live|embed)\/([^/]+)/); if (m) id = m[2]; }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  }
  /* Where the link says to start: t=65, t=65s, t=1m5s, t=1h2m3s, start=40, or #t=65. 0 when it says nothing. */
  function linkStart(raw) {
    var u = linkUrl(raw);
    if (!u) return 0;
    var t = u.searchParams.get('t') || u.searchParams.get('start') || (u.hash.match(/[#&]t=([^&]+)/) || [])[1] || '';
    var m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t);
    if (!t || !m) return 0;
    return Math.min(86400, (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0));
  }
  function fmtTime(sec) {
    var s = Math.max(0, Math.floor(+sec || 0)), r = s % 60;
    return Math.floor(s / 60) + ':' + (r < 10 ? '0' : '') + r;
  }
  /* '1:05', '90' or '1:02:03' as seconds; null for anything else. */
  function parseTime(text) {
    if (typeof text !== 'string') return null;
    var t = text.trim();
    if (!/^\d{1,5}(?::\d{1,2}){0,2}$/.test(t)) return null;
    return Math.min(86400, t.split(':').reduce(function (a, x) { return a * 60 + (+x); }, 0));
  }

  return {
    PADS: PADS, BLUE: BLUE, PAGES: PAGES, FITS: FITS, SRCS: SRCS, LIM: LIM,
    linkId: linkId, linkStart: linkStart, fmtTime: fmtTime, parseTime: parseTime,
    pad: pad, defaults: defaults, normPad: normPad, normalize: normalize, serialize: serialize,
    layout: layout, peaks: peaks, snapZero: snapZero, trimPoints: trimPoints,
    rate: rate, attMs: attMs, decMs: decMs, bendMs: bendMs, tone: tone, lasts: lasts,
    EQ: EQ, ratioFreqs: ratioFreqs,
    toPcm16: toPcm16, fromPcm16: fromPcm16, memBytes: memBytes, wav: wav
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SMPC;
