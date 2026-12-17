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
  var MERGES = 2;                             /* the settings' v: since this one, a page merges before it writes (see merge) */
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
             warp: false, fit: 'tape', warpedOnce: false, speed: 100, bpm: null, bpmBy: null, beats: null, heard: null, meta: null };
  }
  function defaults() {
    var s = { v: MERGES, sel: 0, page: 'wave', src: 'file', pads: [],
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
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function normPad(o) {
    o = obj(o);
    var d = pad(), meta = null, hd = obj(o.heard);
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
      warp: bool(o.warp, d.warp), fit: pick(o.fit, FITS, d.fit), warpedOnce: bool(o.warpedOnce, d.warpedOnce), speed: num(o.speed, 50, 200, d.speed),
      bpm: typeof o.bpm === 'number' && isFinite(o.bpm) ? Math.max(20, Math.min(999, o.bpm)) : null,
      bpmBy: pick(o.bpmBy, ['auto', 'hand'], null),
      beats: typeof o.beats === 'number' && isFinite(o.beats) ? int(o.beats, 1, 256, 1) : null,
      heard: isNum(hd.bpm) && hd.bpm > 0 ? { bpm: hd.bpm, confidence: isNum(hd.confidence) ? hd.confidence : null } : null,
      meta: meta
    };
  }
  function normalize(str_) {
    var o; try { o = JSON.parse(str_); } catch (e) { o = null; }
    o = obj(o);
    var d = defaults(), b = obj(o.bus), r = obj(o.ratio), pads = Array.isArray(o.pads) ? o.pads : [];
    return {
      v: MERGES,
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

  /* ── the app open in two tabs ──
     Both have the whole kit in memory and write all of it. So before a page writes, what another one has changed
     since this one last read or wrote (`was`) comes into `mine`, pad by pad; what was changed here stands. The pad
     that is looked at, the page on the screen and GET's source stay each page's own. Returns what came in:
     pads, and those of them that hold another sound now. */
  function merge(mine, was, theirs) {
    function eq(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
    var as = normalize(serialize(mine)), out = { pads: [], sounds: [], bus: false, ratio: false };       /* compared as it would be saved */
    function came(own, old, now) { return eq(own, old) && !eq(now, old); }
    for (var i = 0; i < PADS; i++) if (came(as.pads[i], was.pads[i], theirs.pads[i])) {
      if (mine.pads[i].id !== theirs.pads[i].id) out.sounds.push(i);
      mine.pads[i] = theirs.pads[i]; out.pads.push(i);
    }
    ['bus', 'ratio'].forEach(function (k) { if (came(as[k], was[k], theirs[k])) { mine[k] = theirs[k]; out[k] = true; } });
    return out;
  }
  /* Written by a page that does so? One that still runs the code from before (v: 1) writes back whatever it had
     when it was opened, and that is nothing to follow. */
  function merges(str_) { var o; try { o = JSON.parse(str_); } catch (e) {} return isNum(obj(o).v) && o.v >= MERGES; }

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
  /* The same, but only ever looking back, win samples at most: a cut may come a hair before the hit it
     belongs to, never after it. */
  function zeroBack(data, i, win) {
    for (var a = i; a >= 0 && a >= i - win; a--) if (data[a] * data[a + 1] <= 0) return a;
    return i;
  }
  /* Where the sound is: s a little before the first sample over -50 dBFS, e a
     little after the last. With `onsets` (seconds, from onsets() below) s goes past a noisy room, to
     where the sound first reaches a twentieth of its peak, and from there back to the start of the
     hit that took it there; a sound that swells in has no such hit. Marker positions only: nothing
     is cut. */
  var TRIM = { level: Math.pow(10, -50 / 20), part: 0.05, back: 0.05, pad: 0.005 };
  function trimPoints(data, sr, onsets) {
    var n = data.length, first = -1, last = -1, i, v, top = 0, lvl = TRIM.level;
    if (onsets && onsets.length) {
      for (i = 0; i < n; i++) { v = Math.abs(data[i]); if (v > top) top = v; }
      lvl = Math.max(lvl, top * TRIM.part);
    }
    for (i = 0; i < n; i++) if (Math.abs(data[i]) > lvl) { first = i; break; }
    if (first < 0) return { s: 0, e: n / sr };
    for (i = n - 1; i >= first; i--) if (Math.abs(data[i]) > TRIM.level) { last = i; break; }
    var loud = first / sr, s = loud;
    (onsets || []).forEach(function (t) { if (t <= loud && loud - t < TRIM.back) s = t; });
    return { s: Math.max(0, s - TRIM.pad), e: Math.min(n / sr, (last + 1) / sr + TRIM.pad) };
  }

  /* ── hits ─────────────────────────────────────────────────────────────────
     Where the attacks of a sound are. A frame is reduced to log-spaced bands; how much they grew
     since the frame before, averaged over the bands, is how much new sound there is. A hit is a
     frame that stands out from its neighbours (first pass, 10 ms steps). A second pass over that
     spot, short window and 1 ms steps, finds where the hit begins, so that a slice starts with its
     attack and never a little way into it. A frame's time is its middle. */
  var HIT = {
    fps: 100, win: 0.0213,                 /* first pass: frames a second, window in seconds (rounded to a power of two) */
    fineStep: 0.001, fineWin: 0.0053,      /* second pass */
    back: 0.018, ahead: 0.016,             /* where it looks, around the frame */
    lo: 30, hi: 16000, perOct: 8,          /* the bands */
    gain: 1000,                            /* level = log10(1 + gain * share of the peak): about 60 dB count */
    over: 0.0625, mean: 10, near: 3,       /* a hit: this much over the mean of +-mean frames, the largest of +-near */
    keep: 0.2,                             /* the hit begins where its growth was still this share of the steepest */
    gap: 0.02                              /* hits closer than this are one */
  };
  /* Band levels of two frames at once (one complex FFT carries two real frames). */
  function bandReader(x, sr, sec, top) {
    var N = 1 << Math.max(3, Math.round(Math.log(sec * sr) / Math.LN2)), H = N / 2, i, k, b, r;
    var win = new Float64Array(N), re = new Float64Array(N), im = new Float64Array(N), rev = new Uint16Array(N);
    var cos = new Float64Array(H), sin = new Float64Array(H), edge = [], bits = Math.round(Math.log(N) / Math.LN2);
    for (i = 0; i < N; i++) {
      win[i] = (1 - Math.cos(2 * Math.PI * i / N)) * 2 / (N * top);
      for (r = 0, k = 0; k < bits; k++) if (i & (1 << k)) r |= 1 << (bits - 1 - k);
      rev[i] = r;
    }
    for (i = 0; i < H; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = -Math.sin(2 * Math.PI * i / N); }
    for (var f = HIT.lo; f < Math.min(HIT.hi, sr / 2); f *= Math.pow(2, 1 / HIT.perOct)) {
      b = Math.min(H, Math.max(1, Math.round(f * N / sr)));
      if (edge[edge.length - 1] !== b) edge.push(b);
    }
    var B = edge.length - 1;
    return { bands: B, half: H, read: function (c1, c2, L1, L2) {
      var n = x.length, p, q, len, st, a, j, xr, xi;
      for (i = 0; i < N; i++) { p = c1 - H + i; q = c2 - H + i; r = rev[i]; re[r] = p >= 0 && p < n ? x[p] * win[i] : 0; im[r] = q >= 0 && q < n ? x[q] * win[i] : 0; }
      for (len = 1; len < N; len *= 2) for (st = H / len, i = 0; i < N; i += len * 2) for (k = 0, j = 0; k < len; k++, j += st) {
        a = i + k; b = a + len;
        xr = re[b] * cos[j] - im[b] * sin[j]; xi = re[b] * sin[j] + im[b] * cos[j];
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
      for (b = 0; b < B; b++) {
        var s1 = 0, s2 = 0, w = edge[b + 1] - edge[b];
        for (i = edge[b]; i < edge[b + 1]; i++) {
          var r1 = re[i], i1 = im[i], r2 = re[N - i], i2 = im[N - i];
          s1 += Math.sqrt((r1 + r2) * (r1 + r2) + (i1 - i2) * (i1 - i2)); s2 += Math.sqrt((i1 + i2) * (i1 + i2) + (r2 - r1) * (r2 - r1));
        }
        L1[b] = Math.log(1 + HIT.gain * s1 / w) / Math.LN10; L2[b] = Math.log(1 + HIT.gain * s2 / w) / Math.LN10;
      }
    } };
  }
  /* How much each of `count` frames grew over the one before it, from silence. A band is compared with
     its neighbours too, so a tone that only wobbles in pitch is not new sound. */
  function growth(rd, at, step, count) {
    var out = new Float32Array(count), P = new Float64Array(rd.bands), A = new Float64Array(rd.bands), C = new Float64Array(rd.bands), B = rd.bands;
    function grew(now, was) {
      for (var s = 0, b = 0; b < B; b++) {
        var m = was[b]; if (b && was[b - 1] > m) m = was[b - 1]; if (b + 1 < B && was[b + 1] > m) m = was[b + 1];
        if (now[b] > m) s += now[b] - m;
      }
      return B > 0 ? s / B : 0;
    }
    for (var k = 0; k < count; k += 2) {
      rd.read(at + k * step, at + (k + 1) * step, A, C);
      out[k] = grew(A, P); if (k + 1 < count) out[k + 1] = grew(C, A);
      var t = P; P = C; C = t;
    }
    return out;
  }
  /* The hits of a mono sound, in seconds, ascending. Each is at its attack or up to 3 ms before it. */
  function onsets(x, sr) {
    var n = x.length, top = 0, out = [], i, k, v;
    for (i = 0; i < n; i++) { v = Math.abs(x[i]); if (v > top) top = v; }
    if (!(top > 1e-5)) return out;
    var rd = bandReader(x, sr, HIT.win, top), fine = bandReader(x, sr, HIT.fineWin, top);
    /* no frame hangs over the end: a sound cut off there would read as a click */
    var hop = Math.max(1, Math.round(sr / HIT.fps)), F = Math.max(1, Math.floor((n - rd.half) / hop) + 1), g = growth(rd, 0, hop, F);
    var h = Math.max(1, Math.round(sr * HIT.fineStep)), lead = Math.ceil(HIT.back * sr / h), span = lead + Math.ceil(HIT.ahead * sr / h) + 1;
    for (k = 0; k < F; k++) {
      var sum = 0, most = true;                             /* past either end there is silence: the mean is always over the full width */
      for (i = Math.max(0, k - HIT.mean); i <= Math.min(F - 1, k + HIT.mean); i++) {
        sum += g[i];
        if (Math.abs(i - k) <= HIT.near && (g[i] > g[k] || (g[i] === g[k] && i < k))) { most = false; break; }
      }
      if (!most || g[k] < sum / (2 * HIT.mean + 1) + HIT.over) continue;
      /* frame 0 of the fine pass has nothing before it to have grown from, so it is never the answer */
      var from = k * hop - lead * h, f = growth(fine, from, h, span), at = 0, best = 0;
      for (i = 1; i < span; i++) if (from + i * h >= 0 && from + i * h <= Math.max(0, n - fine.half) && f[i] > best) { best = f[i]; at = i; }
      while (at > 1 && f[at - 1] > HIT.keep * best) at--;
      v = Math.max(0, from + at * h) / sr;
      if (!out.length || v - out[out.length - 1] >= HIT.gap) out.push(v);
    }
    return out;
  }
  /* The mix of a sound's channels (a single channel is handed back as it is). */
  function mono(chans) {
    if (chans.length < 2) return chans[0];
    var n = chans[0].length, out = new Float32Array(n), c, i, d;
    for (c = 0; c < chans.length; c++) for (d = chans[c], i = 0; i < n; i++) out[i] += d[i] / chans.length;
    return out;
  }
  /* The pieces BEATS plays: [{t, dur}], t in seconds from s, covering s..e without a hole. They begin at
     the hits; with a tempo, anything longer than an eighth note is also cut every sixteenth (`soft`: the
     sound runs on across such a cut, so it is crossed with a fade). A sound with a single hit stays whole:
     it is a one-shot, and warp must not touch it. */
  function slices(hits, s, e, bpm) {
    var len = e - s, cut = [0], out = [], i, k;
    var inside = hits.map(function (t) { return t - s; }).filter(function (t) { return t > -HIT.gap && t < len - HIT.gap; });
    if (inside.length < 2) return [{ t: 0, dur: len }];
    inside.forEach(function (t) { if (t - cut[cut.length - 1] >= HIT.gap) cut.push(t); });
    for (i = 0; i < cut.length; i++) {
      var a = cut[i], b = i + 1 < cut.length ? cut[i + 1] : len, st = bpm ? 15 / bpm : 0, at = [a];
      if (bpm && b - a > 2 * st + 1e-6) for (k = 1; a + k * st < b - HIT.gap; k++) at.push(a + k * st);
      for (k = 0; k < at.length; k++) {
        out.push({ t: at[k], dur: (k + 1 < at.length ? at[k + 1] : b) - at[k] });
        if (k) out[out.length - 1].soft = true;
      }
    }
    return out;
  }
  /* Those pieces with every cut moved back to where the wave crosses zero, 2 ms at most, so that one can
     begin without a fade and not click. `s` is where in data (seconds) the pieces are counted from. */
  function zeroCuts(list, data, sr, s) {
    var end = list[list.length - 1].t + list[list.length - 1].dur, win = Math.round(0.002 * sr);
    var at = list.map(function (p, k) { return k ? zeroBack(data, Math.round((s + p.t) * sr), win) / sr - s : 0; });
    return list.map(function (p, k) {
      var q = { t: at[k], dur: (k + 1 < at.length ? at[k + 1] : end) - at[k] };
      if (p.soft) q.soft = true;
      return q;
    });
  }
  /* The pieces of the sound played backwards. A hit is now at the END of its piece, so every cut is soft. */
  function mirror(list, len) {
    return list.map(function (p) { return { t: Math.max(0, len - p.t - p.dur), dur: p.dur, soft: true }; }).reverse();
  }

  /* ── which tempo ──────────────────────────────────────────────────────────
     Three votes: what the analyser heard, what the length would be at a whole number of beats, and
     what the file says of itself. Biased toward "no tempo". The numbers are starting values. */
  var T = {
    minDur: 1.7,                      /* two beats at 70 bpm: shorter cannot show a repeat */
    minOnsets: 4,
    agree: 0.03, agreeBeats: 0.125,   /* two tempos agree within 3 %; a length is a whole count within 3 % and an eighth of a beat */
    minConf: 0.5,
    foldLo: 0.707, foldHi: 1.414,     /* master / pad bpm, for the octave */
    hintLo: 0.75, hintHi: 1.5         /* outside this the halve or double key is pointed out */
  };
  function lengthVotes(sec) { return [1, 2, 4, 8, 16, 32, 64].map(function (n) { return { beats: n, bpm: 60 * n / sec }; }); }
  /* The power-of-two multiple of bpm that is nearest the master's tempo. */
  function fold(bpm, master) {
    if (!isNum(bpm) || !(bpm > 0) || !(master > 0)) return null;
    while (master / bpm >= T.foldHi) bpm *= 2;
    while (master / bpm < T.foldLo) bpm /= 2;
    return bpm;
  }
  /* 136 from 'amen 136bpm.wav'; null when the name says nothing believable. */
  function nameBpm(name) {
    var m = /(?:^|[^\d.])(\d{2,3}(?:\.\d+)?)[ _-]*bpm/i.exec(String(name == null ? '' : name)), v = m ? +m[1] : 0;
    return v >= 40 && v <= 300 ? v : null;
  }
  function whole(n, count) { return count >= 1 && Math.abs(n - count) <= Math.min(T.agree * count, T.agreeBeats); }
  /* How many beats long a sound is, when that is a whole number of them. */
  function beatsOf(sec, bpm) {
    var n = sec * bpm / 60, r = Math.round(n);
    return bpm > 0 && whole(n, r) ? r : null;
  }
  /* The length vote a tempo falls in with, whatever octave it was heard in; null when the sound is no clean loop of it. */
  function lengthAt(sec, bpm) {
    var n = sec * bpm / 60, hit = lengthVotes(sec).filter(function (v) { return whole(n, v.beats); });
    return hit.length ? hit[0] : null;
  }
  function sameTempo(a, b) {
    var o = Math.log(a / b) / Math.LN2;
    return Math.abs(Math.pow(2, o - Math.round(o)) - 1) <= T.agree;
  }
  function verdict(o) {
    var a = o.analysis, len = null, bpm = null, by = null;
    if (o.dur >= T.minDur && o.onsets >= T.minOnsets) {
      if (a) len = lengthAt(o.dur, a.bpm);
      if (len) { bpm = len.bpm; by = 'length'; }
      else if (o.meta > 0 && ((a && sameTempo(o.meta, a.bpm)) || lengthAt(o.dur, o.meta))) { bpm = o.meta; by = 'meta'; }
      else if (a && a.confidence >= T.minConf) { bpm = a.bpm; by = 'analysis'; }
    }
    bpm = fold(bpm, o.master);
    return bpm ? { bpm: bpm, beats: beatsOf(o.dur, bpm), by: by } : { bpm: null, beats: null, by: null };
  }

  /* ── the clock ── */
  function tapeRate(master, padBpm) { return master / padBpm; }
  function beatOf(sec, padBpm) { return sec * padBpm / 60; }
  function stepTime(prevT, dBeats, master) { return prevT + dBeats * 60 / master; }
  /* What SMOOTH plays is a copy of the sound: f times as long, and semis away from it, whatever the length. */
  function stretchOf(p, master) { return { f: !p.warp ? 100 / p.speed : p.bpm > 0 ? p.bpm / master : 1, semis: p.pitch + p.fine / 100 }; }
  /* A warped loop comes round after a whole number of the master's beats. */
  function loopBeats(sec, padBpm) { return Math.max(1, Math.round(beatOf(sec, padBpm))); }
  /* The beat as the audio clock goes by: stretches of even tempo, each taking up the count where the one
     before it left off. Everything that keeps to one beat reads the same map, so nothing can drift from
     anything else through a change of tempo, however many there are. */
  function tempoMap(bpm) {
    var seg = [{ t: 0, b: 0, bpm: bpm }];
    function holds(key, v) { var i = seg.length - 1; while (i > 0 && seg[i][key] > v) i--; return seg[i]; }
    function beat(t) { var s = holds('t', t); return s.b + beatOf(t - s.t, s.bpm); }
    return {
      beat: beat,
      bpm: function (t) { return holds('t', t).bpm; },
      time: function (b) { var s = holds('b', b); return stepTime(s.t, b - s.b, s.bpm); },
      /* When it changes next after t, if that is known by now; else Infinity. */
      next: function (t) { for (var i = 0; i < seg.length; i++) if (seg[i].t > t) return seg[i].t; return Infinity; },
      /* From t on the tempo is bpm; a change that was still to come after t is dropped. */
      from: function (t, bpm) {
        var b = beat(t);
        while (seg.length && seg[seg.length - 1].t >= t) seg.pop();
        if (!seg.length || seg[seg.length - 1].bpm !== bpm) seg.push({ t: t, b: b, bpm: bpm });
        if (seg.length > 64) seg.shift();                      /* seconds ago: nobody asks for that any more */
      }
    };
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

  /* ── the kit as one file ──
     'PSK1', then how long the header is (uint32, little-endian, in bytes), the header (UTF-8 JSON: the
     settings, and of each sound its id, rate, channels and frames), then every sound's channels, one
     after the other, as raw little-endian 16-bit PCM. A sound that several pads share is in it once.
     Kits are kept for years: what is written here must stay readable. */
  var KIT = 'PSK1';
  function packKit(state, samples) {
    var head = new TextEncoder().encode(JSON.stringify({ state: state, samples: samples.map(function (s) { return { id: s.id, sr: s.sr, ch: s.ch, frames: s.pcm[0].length }; }) }));
    var at = 8 + head.length, out = new Uint8Array(samples.reduce(function (n, s) { return n + s.pcm[0].length * s.ch * 2; }, at));
    for (var i = 0; i < 4; i++) out[i] = KIT.charCodeAt(i);
    new DataView(out.buffer).setUint32(4, head.length, true);
    out.set(head, 8);
    samples.forEach(function (s) { s.pcm.forEach(function (c) { out.set(new Uint8Array(c.buffer, c.byteOffset, c.byteLength), at); at += c.byteLength; }); });
    return out.buffer;
  }
  /* Throws on anything that is not such a file, or not all of one. The settings are as untrusted as saved
     ones; a pad whose sound is not in the file comes back empty. */
  function unpackKit(buf) {
    function need(ok) { if (!ok) throw new Error('not a kit file'); }
    function count(n) { return isNum(n) && n >= 1 && n === Math.floor(n); }
    var size = buf.byteLength, v = new DataView(buf), head = null, at, samples, state;
    need(size >= 8);
    for (var i = 0; i < 4; i++) need(v.getUint8(i) === KIT.charCodeAt(i));
    at = 8 + v.getUint32(4, true);
    need(at <= size);
    try { head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, at - 8))); } catch (e) {}
    need(head && head.state && Array.isArray(head.state.pads) && Array.isArray(head.samples));
    samples = head.samples.map(function (s) {
      need(s && typeof s.id === 'string' && isNum(s.sr) && count(s.ch) && count(s.frames) && at + s.frames * s.ch * 2 <= size);
      for (var c = 0, pcm = [], n = s.frames * 2; c < s.ch; c++, at += n) pcm.push(new Int16Array(buf.slice(at, at + n)));
      return { id: s.id.slice(0, 40), sr: s.sr, ch: s.ch, pcm: pcm };
    });
    state = normalize(JSON.stringify(head.state));
    state.pads = state.pads.map(function (p) { return samples.some(function (s) { return s.id === p.id; }) ? p : pad(); });
    return { state: state, samples: samples };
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
    pad: pad, defaults: defaults, normPad: normPad, normalize: normalize, merge: merge, merges: merges, serialize: serialize,
    layout: layout, peaks: peaks, snapZero: snapZero, trimPoints: trimPoints,
    HIT: HIT, onsets: onsets, mono: mono, slices: slices, zeroCuts: zeroCuts, mirror: mirror,
    tapeRate: tapeRate, beatOf: beatOf, stepTime: stepTime, loopBeats: loopBeats, stretchOf: stretchOf, tempoMap: tempoMap,
    T: T, lengthVotes: lengthVotes, fold: fold, nameBpm: nameBpm, beatsOf: beatsOf, verdict: verdict,
    rate: rate, attMs: attMs, decMs: decMs, bendMs: bendMs, tone: tone, lasts: lasts,
    EQ: EQ, ratioFreqs: ratioFreqs,
    toPcm16: toPcm16, fromPcm16: fromPcm16, memBytes: memBytes, wav: wav,
    packKit: packKit, unpackKit: unpackKit
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = SMPC;
