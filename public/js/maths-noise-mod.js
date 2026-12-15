/* ═══════════════════════════════════════════════════════════════════════════
   MATHS, noise modulation: NOISE's own signal frequency-modulates MATHS.

   MATHS is the oscillator and NOISE is the modulator. NOISE is taken after its ten bands and its
   ratio filter and before its volume, levelled to unit RMS, and fed into the frequency of every
   MATHS oscillator:

     nsRfDry + nsRfWet -> tap -> lvl (1 / RMS) -> clip at 4 x RMS -> out -> o.nm (Hz) -> o.osc.frequency

   The fader ("NOISE modulation", on the MATHS panel between pulse and fm depth, 0..100) says how far each oscillator
   is thrown from its pitch: dev(). It is frequency modulation, so an oscillator's amplitude does
   not move; what moves is how much of each tone is still a tone. (The autogain does give way from
   about 45 up, by 3.4 dB at 100: an oscillator thrown through zero rings the 20 Hz high-pass to
   nearly twice its amplitude. See multiHeadroom in index.html.) NOISE's band faders and its ratio filter are
   the colour of it.

   At 0, or while MATHS is stopped, nothing is taken from NOISE and NOISE is not touched. Above 0
   while MATHS plays, NOISE has to be running: if it is not playing, its ten sources run silently
   behind nsRunMute (index.html: nsEnsureGraph, nsMkSources), with the play button unlit. toggleNoise
   and multiToggle call sync() at their exits, so the hand-over is immediate; the ten-a-second tick
   catches what never goes through them (an archive load, an operator added, a pitch that moved).

   Two things about Chrome that shape this file:
   - a param's timeline only runs on a node that signal is passing through, so anything set while
     NOISE is silent is written outright, not glided;
   - the leveller sits at its +40 dB cap while NOISE is silent, so the modulator is clipped at four
     times its usual RMS and the leveller comes down fast and goes up slowly: NOISE coming back
     from silence is not a burst.
   ═══════════════════════════════════════════════════════════════════════════ */
var MNM = (function () {
  'use strict';
  var K = {
    dev: 150,      /* Hz (RMS) at fader 100 for a 1 Hz oscillator; times pitch ^ law */
    law: 0.5,      /* 0: the same Hz for every oscillator, 1: the same ratio, 0.5: between (see dev) */
    curve: 60,     /* the fader's own law: (curve ^ x - 1) / (curve - 1), so each step up is about the same
                      step in how wide a tone is smeared (that width goes with deviation squared) */
    top: 0.25,     /* never further than this share of the sample rate */
    cap: 100,      /* the leveller's ceiling (+40 dB) */
    clip: 4,       /* the modulator is clipped at this many times its usual RMS */
    rise: 0.3, fall: 0.03,                     /* the leveller: up slowly, down fast (seconds) */
    glide: 0.03,   /* a fader move reaches the oscillators in about this long */
    grace: 200,    /* ms NOISE is kept after the fader reaches 0, so the way back is not cut short */
    tick: 100, quiet: 1e-5
  };

  /* How far (Hz, RMS) fader value v throws an oscillator at freq.
     With wide-band noise a tone's line widens as deviation squared, so deviation that goes with
     the square root of the pitch smears every oscillator by about the same musical interval:
     the low ones are not mud long before the high ones have moved. */
  function dev(v, freq, sr) {
    v = Math.max(0, Math.min(100, +v || 0));
    if (!(v > 0) || !(freq > 0)) return 0;
    var c = (Math.pow(K.curve, v / 100) - 1) / (K.curve - 1);
    return Math.min((sr || 48000) * K.top, K.dev * c * Math.pow(freq, K.law));
  }

  var g = null, timer = 0, offT = 0, fresh = false, level = 8, buf = null, sl = [];

  function val() { return typeof multiNoiseMod === 'number' ? multiNoiseMod : 0; }
  function ops() { return typeof multiOscs !== 'undefined' ? multiOscs : []; }
  function put(param, v, glide, tc) {
    if (glide) param.setTargetAtTime(v, AC.currentTime, tc || K.glide);
    else { param.cancelScheduledValues(0); param.value = v; }
  }
  function build(c) {
    if (g) return g;
    var tap = c.createGain(), an = c.createAnalyser(), lvl = c.createGain(), down = c.createGain(), shape = c.createWaveShaper(), up = c.createGain();
    an.fftSize = 2048;
    lvl.gain.value = level; down.gain.value = 1 / K.clip; up.gain.value = K.clip;
    shape.curve = new Float32Array([-1, 1]);                 /* straight through up to 1, flat beyond */
    tap.connect(an); tap.connect(lvl); lvl.connect(down); down.connect(shape); shape.connect(up);
    g = { tap: tap, an: an, lvl: lvl, out: up, on: false, shadow: [] };
    return g;
  }
  function mute(shut) {
    if (typeof nsRunMute === 'undefined' || !nsRunMute) return;
    put(nsRunMute.gain, shut ? 0 : 1, false);
  }
  function shadowStop() {
    g.shadow.forEach(function (n) { try { n.src.stop(); } catch (e) {} try { n.gain.disconnect(); } catch (e) {} });
    g.shadow = []; sl = [];
  }
  /* every operator that has an oscillator gets its own depth, connected while that depth is 0 */
  function wire() {
    ops().forEach(function (o) {
      if (!o.osc || o.nm) return;
      o.nm = AC.createGain(); o.nm.gain.value = 0; o._nmLast = 0;
      g.out.connect(o.nm); o.nm.connect(o.osc.frequency);
    });
  }
  /* called by multiDisposeOp: out -> o.nm would otherwise keep the dead oscillator alive */
  function drop(o) {
    if (!o || !o.nm) return;
    try { if (g) g.out.disconnect(o.nm); } catch (e) {}
    try { o.nm.disconnect(); } catch (e) {}
    o.nm = null; o._nmLast = null;
  }
  /* 16 operators and a fader that fires on every pixel: skip a write within 1 % of the last one */
  function depths(live, hard) {
    if (!g || !AC) return;
    ops().forEach(function (o) {
      if (!o.nm) return;
      var v = live ? dev(val(), o.freq, AC.sampleRate) : 0;
      if (!hard && o._nmLast != null && Math.abs(v - o._nmLast) <= Math.max(1e-3, o._nmLast * 0.01)) return;
      o._nmLast = v;
      put(o.nm.gain, v, !hard);
    });
  }
  function release() {
    offT = 0;
    if (!g || !g.on) return;
    try { nsRfDry.disconnect(g.tap); } catch (e) {}
    try { nsRfWet.disconnect(g.tap); } catch (e) {}
    g.on = false;
    shadowStop(); mute(false);
    clearInterval(timer); timer = 0;
    ops().forEach(function (o) { if (o.nm) { put(o.nm.gain, 0, false); o._nmLast = 0; } });
  }
  /* The one place that decides: is NOISE taken, and does it need running silently? */
  function sync() {
    var want = val() > 0 && typeof multiPlaying !== 'undefined' && multiPlaying && typeof AC !== 'undefined' && !!AC;
    if (!want) {
      if (g && g.on && !offT) { depths(false, false); offT = setTimeout(release, K.grace); }
      return;
    }
    if (typeof nsEnsureGraph !== 'function') return;
    if (offT) { clearTimeout(offT); offT = 0; }
    nsEnsureGraph(AC); build(AC);
    var first = !g.on;
    if (first) {
      nsRfDry.connect(g.tap); nsRfWet.connect(g.tap);
      g.on = true; fresh = true;
      timer = setInterval(tick, K.tick);
      setTimeout(tick, 60);                    /* a first reading as soon as the analyser has a full window */
    }
    if (nOn) { if (g.shadow.length) shadowStop(); mute(false); }
    else if (!g.shadow.length) { mute(true); g.shadow = nsMkSources(AC); sl = nSl.slice(); }
    wire(); depths(true, first);
  }
  function tick() {
    if (!g || !g.on) return;
    sync();                                    /* NOISE or MATHS can be stopped by code that tells nobody (an archive load) */
    if (!g.on || offT) return;
    var i, t = AC.currentTime, s = 0;
    for (i = 0; i < g.shadow.length; i++) {    /* band faders moved while NOISE is stopped */
      if (sl[i] !== nSl[i]) { sl[i] = nSl[i]; g.shadow[i].gain.gain.setTargetAtTime(v2g(nSl[i]), t, 0.05); }
    }
    if (!buf) buf = new Float32Array(g.an.fftSize);
    g.an.getFloatTimeDomainData(buf);
    for (i = 0; i < buf.length; i++) s += buf[i] * buf[i];
    var rms = Math.sqrt(s / buf.length);
    if (!(rms > K.quiet)) return;              /* NOISE is silent, or the context sleeps: nothing to level, keep what we had */
    var want = Math.min(K.cap, 1 / rms);
    if (fresh) { put(g.lvl.gain, want, false); fresh = false; }
    else g.lvl.gain.setTargetAtTime(want, t, want < level ? K.fall : K.rise);
    level = want;
  }

  function syncUI() {
    if (typeof document === 'undefined') return;
    var r = document.getElementById('multiNoiseModR'), v = Math.round(val());
    if (!r) return;
    if (+r.value !== v) r.value = v;
    if (typeof updateSliderVal === 'function') updateSliderVal('msNoiseModVal', r, v);
  }
  function set(v) {
    v = +v;
    if (!isFinite(v)) return;
    multiNoiseMod = Math.max(0, Math.min(100, Math.round(v)));
    if (typeof multiAutoRecalc === 'function') { multiAutoLast = null; multiAutoRecalc(); }   /* the clipping headroom follows it (multiHeadroom) */
    syncUI(); sync();
  }

  return { K: K, dev: dev, set: set, sync: sync, syncUI: syncUI, drop: drop,
           _: { g: function () { return g; }, on: function () { return !!(g && g.on); } } };
})();
/* the fader's oninput, the LINK row and an archive load all come through here */
function mathsSetNoiseMod(v) { MNM.set(v); }
if (typeof document !== 'undefined') MNM.syncUI();
if (typeof module !== 'undefined' && module.exports) module.exports = MNM;
