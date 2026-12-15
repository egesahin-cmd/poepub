/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, the engine: the pads' audio, their voices and the bus.

   Every hit is a native AudioBufferSourceNode on the app's one AudioContext:
     source -> vg (the voice's own gain) -> the pad's strip (lp -> hp -> pv)
            -> sum -> rfIn -> the ratio filter -> rfOut -> EQ (lo, mid, hi) -> vol -> fxTap('sampler')
   A pad is one voice: a new hit fades the one before it in 5 ms.
   rfIn is where the ratio filter stands; after fxTap the sampler is an
   ordinary FX channel (COMP insert, sends to DRIVE and REVERB, the master bus).

   What a voice does comes from the pad's settings at the moment of the hit:
     pitch, fine, bend   the source's playbackRate, gliding in from BEND semitones away
     att, dec            the voice gain: fade in, then (a one-shot) fade out
     hold                plays until release(); DECAY is then the release time
     loop                repeats S..E; without HOLD it latches and the next tap stops it
     rev                 plays a reversed copy of S..E, kept beside the pad's buffer
     tone, vol           the pad's strip, shared by all its voices

   Saved pads are loaded at boot WITHOUT creating the AudioContext (buffers are
   made with `new AudioBuffer`), so nothing here wakes audio until a pad is hit.

   Loaded as a CLASSIC script after sampler-core.js and sampler-store.js, only
   where the sampler is switched on. Reaches the app through getAC, fxTap, v2g.
   Spec: docs/superpowers/specs/2026-12-14-sampler-design.md (sections 6, 10, 12)
   ═══════════════════════════════════════════════════════════════════════════ */
var SMP = (function () {
  'use strict';
  var N = SMPC.PADS;
  var CUT = { tc: 0.0017, tail: 0.02 };      /* a 5 ms fade (three time constants), source stopped 20 ms on */
  var STOP = { tc: 0.01, tail: 0.05 };       /* stop-all: 30 ms */
  var state = SMPS.loadState();
  if (typeof smpBusVol === 'number') state.bus.vol = smpBusVol;   /* the mixer's fader may have moved before this file arrived */
  var buffers = [], revs = [], voices = [], litN = [], waking = [];
  var onsets = [];                            /* per pad: where its hits are, seconds into its buffer; null until that is known */
  var slices = [];                            /* per pad: the pieces BEATS plays (SMPC.slices), from those hits; null until then */
  var missing = [];                           /* pads emptied at load: their audio was gone */
  var unread = [];                            /* pads whose audio could not be read this visit (storage refused) */
  var nodes = null, api;
  var heardCbs = [], changeCbs = [];
  for (var i0 = 0; i0 < N; i0++) { buffers.push(null); revs.push(null); onsets.push(null); slices.push(null); voices.push([]); litN.push(0); waking.push(0); }

  function fire(list, a, b) { for (var i = 0; i < list.length; i++) { try { list[i](a, b); } catch (e) {} } }
  function changed() { fire(changeCbs); }
  /* The bus volume's one home is the inline global smpBusVol (the mixer reads it before this file
     exists); the saved settings carry a copy. */
  function busVol() { return typeof smpBusVol === 'number' ? smpBusVol : state.bus.vol; }
  function save() { state.bus.vol = busVol(); SMPS.saveState(state); }
  function noop() {}
  function now() { return typeof AC !== 'undefined' && AC ? AC.currentTime : 0; }

  /* ── boot: saved pads back into memory ── */
  function bufferFrom(rec) {
    var b = new AudioBuffer({ length: rec.pcm[0].length, numberOfChannels: rec.ch, sampleRate: rec.sr });
    for (var c = 0; c < rec.ch; c++) b.copyToChannel(SMPC.fromPcm16(rec.pcm[c]), c);
    return b;
  }
  var ready = Promise.all(state.pads.map(function (p, i) {
    if (!p.id) return null;
    return SMPS.getAudio(p.id).then(function (rec) {
      if (rec && rec.pcm && rec.pcm.length && rec.pcm[0].length) {
        try { buffers[i] = bufferFrom(rec); return; } catch (e) {}
      }
      state.pads[i] = SMPC.pad(); missing.push(i);          /* the record is gone or unusable: the pad is empty now */
    }, function () { unread.push(i); });                     /* storage would not answer: keep the settings, try next visit */
  })).then(function () {
    /* pads that share one sample (COPY) share one buffer */
    for (var i = 0; i < N; i++) for (var j = 0; j < i; j++) if (buffers[i] && state.pads[i].id === state.pads[j].id && buffers[j]) { buffers[i] = buffers[j]; break; }
    /* REV pads get their reversed copy back: plain buffers, so still no audio context */
    for (var k = 0; k < N; k++) {
      if (!buffers[k] || !state.pads[k].rev) continue;
      for (var m = 0; m < k && !revs[k]; m++) if (revs[m] && buffers[m] === buffers[k] && state.pads[m].s === state.pads[k].s && state.pads[m].e === state.pads[k].e) revs[k] = revs[m];
      if (!revs[k]) makeRev(k);
    }
    if (missing.length) { missing.sort(function (a, b) { return a - b; }); save(); }
    for (var h = 0; h < N; h++) if (buffers[h] && buffers.indexOf(buffers[h]) === h) hear(buffers[h]);   /* and how fast it goes, if nobody has asked yet */
    changed();
  });

  /* ── listening ──
     Where a sound's hits are, and how fast it goes, is worked out in a Worker (sampler-worker.js),
     one sound at a time, so that only one copy is on its way at once. With no Worker to be had (a
     phone that has gone offline since the page came) the hits are found here instead, and the tempo
     is left for the next visit. */
  var ear = null, asked = null, line = Promise.resolve();
  function monoOf(b) { var ch = []; for (var c = 0; c < b.numberOfChannels; c++) ch.push(b.getChannelData(c)); return SMPC.mono(ch); }
  function answer(r) { var a = asked; asked = null; if (a) a.done(r); }
  function deaf() {
    if (ear) { ear.terminate(); ear = null; }
    if (asked) answer({ onsets: SMPC.onsets(monoOf(asked.buffer), asked.buffer.sampleRate) });
  }
  function study(buffer, tempo) {
    return (line = line.then(function () {
      return new Promise(function (done) {
        asked = { buffer: buffer, done: done };
        try {
          if (!ear) {
            ear = new Worker('js/sampler-worker.js');
            ear.onmessage = function (e) { answer(e.data); };
            ear.onerror = function (e) { e.preventDefault(); deaf(); };
          }
          /* a mix of two channels is ours to give away; a single channel is the sound itself, and goes as a copy */
          var x = monoOf(buffer);
          ear.postMessage({ x: x, sr: buffer.sampleRate, tempo: !!tempo }, buffer.numberOfChannels > 1 ? [x.buffer] : []);
        } catch (e) { deaf(); }
      });
    }));
  }
  /* The same for a sound that is on a pad, and for every pad that holds it by the time it is known.
     Its tempo is asked for once, and kept with the pad: not on every visit, unless `again`. */
  var hearing = [];
  function hear(buffer, again) {
    var h = hearing.filter(function (x) { return x.buffer === buffer; })[0];
    if (h && (h.tempo || !again)) return h.done;
    h = { buffer: buffer, tempo: !!again || state.pads.some(function (p, i) { return buffers[i] === buffer && p.bpmBy === null; }) };
    hearing.push(h);
    h.done = study(buffer, h.tempo).then(function (r) {
      var judged = false;
      hearing.splice(hearing.indexOf(h), 1);
      for (var i = 0; i < N; i++) if (buffers[i] === buffer) {
        onsets[i] = r.onsets;
        if (r.analysis !== undefined && state.pads[i].bpmBy !== 'hand') { state.pads[i].heard = r.analysis; state.pads[i].bpmBy = 'auto'; judge(i); judged = true; }
        carve(i);
      }
      if (judged) save();
      changed();
    });
    return h.done;
  }
  function listening(pad) { return hearing.some(function (h) { return h.tempo && h.buffer === buffers[pad]; }); }
  function analyse(pad) { return buffers[pad] ? hear(buffers[pad], true) : Promise.resolve(); }
  /* ── the verdict ──
     What a pad's tempo is, from what was heard and its length from S to E (SMPC.verdict). A tempo the
     owner has set stays; only its beat count follows the length. The octave is chosen once, against
     the master as it stands then: later it stays by the tempo the pad has. */
  function master() { return typeof TF !== 'undefined' ? TF.state.bpm : 120; }
  function judge(pad) {
    var p = state.pads[pad], sp = span(buffers[pad], p), v;
    if (p.bpmBy === 'hand') { p.beats = SMPC.beatsOf(sp.e - sp.s, p.bpm); return; }
    if (p.bpmBy !== 'auto') return;                          /* nobody has listened yet: the answer will judge it */
    v = SMPC.verdict({ dur: sp.e - sp.s, onsets: (onsets[pad] || []).filter(function (t) { return t >= sp.s && t < sp.e; }).length,
                       meta: (p.meta && p.meta.bpm) || SMPC.nameBpm(p.name), analysis: p.heard, master: p.bpm || master() });
    p.bpm = v.bpm; p.beats = v.beats;
  }
  function carve(pad) {
    var b = buffers[pad], p = state.pads[pad], sp = b && span(b, p);
    slices[pad] = b && onsets[pad] ? SMPC.slices(onsets[pad], sp.s, sp.e, p.bpm) : null;
  }
  /* The owner's own number (typed, halved or doubled): 20 to 999. */
  function setBpm(pad, bpm) {
    var p = state.pads[pad];
    if (!buffers[pad] || !isFinite(+bpm) || !(+bpm > 0)) return;
    p.bpm = Math.max(20, Math.min(999, +bpm)); p.bpmBy = 'hand';
    judge(pad); carve(pad);
    save(); changed();
  }

  /* S and E as the engine uses them: inside the sound, E after S. */
  function span(buf, p) {
    var e = Math.min(p.e > 0 ? p.e : buf.duration, buf.duration), s = Math.max(0, Math.min(p.s, e - 0.005));
    return { s: s, e: e };
  }
  function reversed(buf, s, e) {
    var sr = buf.sampleRate, i1 = Math.max(1, Math.min(buf.length, Math.round(e * sr))), i0 = Math.max(0, Math.min(i1 - 1, Math.round(s * sr))), n = i1 - i0;
    var out = new AudioBuffer({ length: n, numberOfChannels: buf.numberOfChannels, sampleRate: sr });
    for (var c = 0; c < buf.numberOfChannels; c++) {
      var a = buf.getChannelData(c), d = out.getChannelData(c);
      for (var k = 0; k < n; k++) d[k] = a[i1 - 1 - k];
    }
    return out;
  }
  function makeRev(pad) { var sp = span(buffers[pad], state.pads[pad]); revs[pad] = reversed(buffers[pad], sp.s, sp.e); }

  /* ── graph ── */
  function graph() {
    if (nodes) return nodes;
    var c = getAC(), sum = c.createGain(), rfIn = c.createGain(), vol = c.createGain(), eq = {};
    ['lo', 'mid', 'hi'].forEach(function (k) {
      var d = SMPC.EQ[k], f = c.createBiquadFilter();
      f.type = d.type; f.frequency.value = d.f; if (d.q) f.Q.value = d.q;
      f.gain.value = state.bus[k];
      eq[k] = f;
    });
    vol.gain.value = v2g(busVol());
    /* the ratio filter: dry beside 32 x (bandpass -> gain) into wet. Never disconnected: off is dry 1, wet 0 */
    var rfOut = c.createGain(), rf = { dry: c.createGain(), wet: c.createGain(), filters: [], gains: [] };
    rfIn.connect(rf.dry); rf.dry.connect(rfOut); rf.wet.connect(rfOut);
    for (var i = 0; i < 32; i++) {
      var bp = c.createBiquadFilter(), bg = c.createGain();
      bp.type = 'bandpass'; bg.gain.value = 0;
      rfIn.connect(bp); bp.connect(bg); bg.connect(rf.wet);
      rf.filters.push(bp); rf.gains.push(bg);
    }
    sum.connect(rfIn); rfOut.connect(eq.lo);
    eq.lo.connect(eq.mid); eq.mid.connect(eq.hi); eq.hi.connect(vol);
    fxTap('sampler', vol);
    nodes = { sum: sum, rfIn: rfIn, rf: rf, rfOut: rfOut, eq: eq, vol: vol, strips: [] };
    ratioBuild(rfFund != null ? rfFund : typeof nsRfFund === 'number' ? nsRfFund : null);
    ratioApply(true);                                        /* built with its settings, not glided to them */
    return nodes;
  }
  /* Is anything of the sampler's passing through the bus right now? */
  function sounding() {
    if (aud) return true;
    for (var i = 0; i < N; i++) if (voices[i].length) return true;
    return false;
  }
  /* The fader and the EQ onto the bus: glided while something sounds, written outright when not
     (see put(): Chrome leaves a silent node's timeline standing). */
  function applyBus(hard) {
    if (!nodes) return;
    var glide = !hard && sounding();
    put(nodes.vol.gain, v2g(busVol()), glide);
    put(nodes.eq.lo.gain, state.bus.lo, glide); put(nodes.eq.mid.gain, state.bus.mid, glide); put(nodes.eq.hi.gain, state.bus.hi, glide);
  }
  /* One bus setting: vol 0..100, or lo / mid / hi in dB. The mixer's fader shows the same number. */
  function setBus(key, v) {
    v = +v;
    if (!isFinite(v)) return;
    if (key === 'vol') {
      v = Math.max(0, Math.min(100, Math.round(v)));
      state.bus.vol = v;
      if (typeof smpBusVol === 'number') smpBusVol = v;
      if (typeof MIX_CH !== 'undefined' && typeof setMixV === 'function') {
        for (var i = 0; i < MIX_CH.length; i++) if (MIX_CH[i].key === 'sampler') { try { setMixV(i, v); } catch (e) {} }
      }
    } else if (key === 'lo' || key === 'mid' || key === 'hi') {
      state.bus[key] = Math.max(-SMPC.EQ.range, Math.min(SMPC.EQ.range, v));
    } else return;
    applyBus();
    save(); changed();
  }
  /* ── the ratio filter ──
     A second bank of 32 band-passes, one per ratio of the list MATHS has selected and on MATHS's
     fundamental, exactly as NOISE's bank is tuned (index.html: nsRfBuild, nsRfAudio); its eight
     settings are the sampler's own. recomputeHarmonicPools calls ratioBuild, so every change of
     list or fundamental arrives here too.
     These params always glide: a band at high Q rings for seconds after the pad has ended, and a
     stepped write would be heard on that tail. Chrome leaves a glide standing on a node nothing
     passes through, so the first hit after silence writes every value outright (rfLoose). */
  var RF_LIM = { q: [1, 200], lo: [1, 32], hi: [1, 32], mix: [0, 100], tilt: [-100, 100], spread: [-100, 100], oct: [-4, 4] };
  var rfFreq = null, rfOk = null, rfFund = null, rfPending = false, rfLoose = false;
  /* fundOverride as nsRfBuild takes it: MATHS's fundamental is not committed until its glide lands. */
  function ratioBuild(fundOverride) {
    var fund = fundOverride != null ? fundOverride : typeof multiFundamental === 'number' ? multiFundamental : 49;
    var list = typeof HARMONIC_LISTS !== 'undefined' && typeof multiHarmonicIdx === 'number' && multiHarmonicIdx >= 0 ? HARMONIC_LISTS[multiHarmonicIdx] : null;
    var o = SMPC.ratioFreqs(list ? list.ratios : null, fund, state.ratio.oct, state.ratio.spread / 500);
    rfFund = fund; rfFreq = o.freq; rfOk = o.ok;
    ratioSchedule();
  }
  /* Two of the fan-out's triggers fire on every move of a BIRDBOX slider: one pass per frame. */
  function ratioSchedule() {
    if (rfPending || !nodes) return;
    rfPending = true;
    requestAnimationFrame(function () { rfPending = false; ratioApply(); });
  }
  /* nsRfAudio on this bank: TILT slopes by band index, one make-up (NOISE's own nsRfBankGain)
     covers Q, TILT and the band window, and dry / wet cross at equal power. */
  function ratioApply(hard) {
    var rf = nodes && nodes.rf;
    if (!rf || !rfFreq) return;
    var r = state.ratio, n = rf.filters.length, g = [], i, glide = !hard, mix = r.mix / 100, tilt = r.tilt / 100;
    for (i = 0; i < n; i++) g.push(rfOk[i] && i + 1 >= r.lo && i + 1 <= r.hi ? Math.pow(i + 1, -tilt) : 0);
    for (i = 0; i < n; i++) {
      put(rf.filters[i].frequency, rfFreq[i], glide, 0.03); put(rf.filters[i].Q, r.q, glide, 0.03); put(rf.gains[i].gain, g[i], glide, 0.03);
    }
    var bg = nsRfBankGain(g, rfFreq, r.q, AC.sampleRate), makeup = bg > 0 ? Math.min(1 / bg, 24) : 0;
    put(rf.wet.gain, r.on ? makeup * Math.sqrt(mix) : 0, glide, 0.03);
    put(rf.dry.gain, r.on ? Math.sqrt(1 - mix) : 1, glide, 0.03);
    rfLoose = glide;
  }
  /* One setting: on, q (1..200), lo and hi (bands 1..32, lo never past hi), mix (0..100),
     tilt and spread (-100..100: NOISE's -1..1 and -0.2..0.2), oct (-4..4). */
  function setRatio(key, v) {
    var r = state.ratio;
    if (key === 'on') r.on = !!v;
    else {
      var lim = RF_LIM[key];
      v = +v;
      if (!lim || !isFinite(v)) return;
      v = Math.max(lim[0], Math.min(lim[1], v));
      v = key === 'q' ? Math.round(v * 100) / 100 : Math.round(v);
      if (key === 'lo') v = Math.min(v, r.hi);
      if (key === 'hi') v = Math.max(v, r.lo);
      r[key] = v;
    }
    if (key === 'spread' || key === 'oct') ratioBuild(rfFund); else ratioSchedule();   /* those two move the frequencies */
    save(); changed();
  }
  /* The bus has been silent: whatever was left gliding on it is written home before the hit. */
  function settle() {
    applyBus(true);
    if (rfLoose || rfPending) ratioApply(true);
  }
  /* A pad's strip is made on its first hit and kept. */
  function strip(pad) {
    var g = graph(), s = g.strips[pad];
    if (s) return s;
    var c = AC;
    s = { lp: c.createBiquadFilter(), hp: c.createBiquadFilter(), pv: c.createGain() };
    s.lp.type = 'lowpass'; s.lp.Q.value = 0;
    s.hp.type = 'highpass'; s.hp.Q.value = 0;
    s.lp.connect(s.hp); s.hp.connect(s.pv); s.pv.connect(g.sum);
    g.strips[pad] = s;
    applyStrip(pad, true);
    return s;
  }
  /* TONE and VOL onto the pad's strip. While the pad is heard they glide (no zipper noise).
     While it is silent, or when `hard`, they are written outright: Chrome does not run the
     timeline of a node nothing is passing through, so a glide left on a silent strip would
     finish under the next hit instead. */
  function put(param, v, glide, tc) {
    if (glide) { param.setTargetAtTime(v, now(), tc || 0.02); return; }
    param.cancelScheduledValues(0); param.value = v;
  }
  function applyStrip(pad, hard) {
    var s = nodes && nodes.strips[pad];
    if (!s) return;
    var p = state.pads[pad], tn = SMPC.tone(p.tone), glide = !hard && voices[pad].length > 0;
    put(s.lp.frequency, tn.lp, glide); put(s.hp.frequency, tn.hp, glide); put(s.pv.gain, v2g(p.vol), glide);
  }

  /* ── lights: a pad is lit while a voice of it is heard ── */
  var lightQ = [], rafOn = false;
  function light(v) {
    if (v.dead || v.lit) return;
    v.lit = true;
    if (++litN[v.pad] === 1) fire(heardCbs, v.pad, true);
  }
  function unlight(v) {
    if (!v.lit) return;
    v.lit = false;
    if (--litN[v.pad] === 0) fire(heardCbs, v.pad, false);
  }
  function lightTick() {
    var t = now();
    lightQ = lightQ.filter(function (v) { if (v.dead) return false; if (v.at <= t + 0.005) { light(v); return false; } return true; });
    if (lightQ.length) requestAnimationFrame(lightTick); else rafOn = false;
  }
  /* A hit from a finger is heard at once; one scheduled ahead (TRACKER) lights at its own time. */
  function queueLight(v) {
    if (v.at - now() <= 0.02) { light(v); return; }
    lightQ.push(v);
    if (!rafOn) { rafOn = true; requestAnimationFrame(lightTick); }
  }

  /* ── voices ── */
  function drop(v) {
    if (v.dead) return;
    v.dead = true;
    var a = voices[v.pad], k = a.indexOf(v);
    if (k >= 0) a.splice(k, 1);
    try { v.vg.disconnect(); } catch (e) {}
    unlight(v);
  }
  /* Fade a voice out from `at` and stop its source `f.tail` later. Whatever the envelope was
     doing at `at` (half-way up an attack, say) is where the fade starts from. */
  function end(v, at, f) {
    if (v.dead || v.until <= at) return;
    var g = v.vg.gain;
    try {
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(at); else g.cancelScheduledValues(at);
      g.setTargetAtTime(0, at, f.tc);
      v.src.stop(at + f.tail);
    } catch (e) {}
    v.until = at + f.tail;
  }
  /* Let go of a voice at `at`. With DECAY below FULL the sound rings out over that time;
     at FULL there is no tail to give it, and it is cut. */
  function rel(v, at) {
    if (v.dead || v.until <= at || (v.relAt != null && v.relAt <= at)) return;
    v.relAt = at;
    var d = SMPC.decMs(state.pads[v.pad].dec) / 1000;
    end(v, at, isFinite(d) ? { tc: d / 3, tail: d * 2 } : CUT);
  }
  function start(pad, t, tOff, o) {
    var buf = buffers[pad], p = state.pads[pad];
    if (!buf) return;                                        /* cleared while the context was waking */
    var c = AC, t0 = c.currentTime, at = t == null || t < t0 ? t0 : t;
    var latch = p.loop && !p.hold && tOff == null;
    if (latch) {                                             /* a latched loop: the next tap stops it and starts nothing */
      var on = voices[pad].filter(function (x) { return x.latch && x.until === Infinity; });
      if (on.length) { on.forEach(function (x) { end(x, at, CUT); }); return; }
    }
    var st = strip(pad);
    if (!sounding()) settle();                               /* the bus was silent: no glide may be left over on it */
    if (!voices[pad].length) applyStrip(pad, true);          /* nothing of this pad is sounding: no glide may be left over */
    voices[pad].forEach(function (x) { end(x, at, CUT); });  /* a pad is one voice */
    var src = c.createBufferSource(), vg = c.createGain(), g = vg.gain;
    var sp = span(buf, p), from = sp.s, dur = sp.e - sp.s;
    if (p.rev) { if (!revs[pad]) makeRev(pad); buf = revs[pad]; from = 0; dur = buf.duration; }
    src.buffer = buf;
    src.connect(vg); vg.connect(st.lp);

    /* pitch: the rate, and the glide into it from BEND semitones away */
    var tune = o.tune || 0, r = SMPC.rate(p.pitch + tune, p.fine), r0 = r * Math.pow(2, p.bend / 12), tau = SMPC.bendMs(p.bendT) / 3000;
    src.playbackRate.value = r0;
    if (r0 !== r) src.playbackRate.setTargetAtTime(r, at, tau);

    /* how long it sounds: a loop until it is stopped, anything else until E */
    var fin = p.loop ? Infinity : at + SMPC.lasts(dur, r, r0, tau);
    /* the fade into E: 5 ms, or earlier when the length is only an estimate (the browser applies a
       gliding rate block by block). Never more than the last quarter of a very short sound. */
    var guard = Math.min(r0 !== r ? 0.013 : 0.005, (fin - at) / 4);
    var level = v2g(o.vol == null ? 100 : o.vol), att = SMPC.attMs(p.att) / 1000, dec = SMPC.decMs(p.dec) / 1000;

    /* amp: fade in, then (a one-shot only) fade out; whatever happens, never end on a click */
    var top = at + att, peak = level, stopAt = null;
    if (top > fin - guard) { top = fin - guard; peak = level * (top - at) / att; }   /* shorter than its own attack */
    if (att > 0) { g.value = 0; g.setValueAtTime(0, at); g.linearRampToValueAtTime(peak, top); } else g.value = level;
    if (!p.hold && !p.loop && isFinite(dec)) {
      g.setTargetAtTime(0, top, dec / 3);
      if (top + dec * 2 < fin) { fin = top + dec * 2; stopAt = fin; }               /* silent long before E: stop there */
    }
    if (fin < Infinity && stopAt == null) g.setTargetAtTime(0, fin - guard, CUT.tc);

    if (p.loop) {
      src.loop = true;
      if (!p.rev) { src.loopStart = sp.s; src.loopEnd = sp.e; }                    /* the reversed copy IS S..E: it loops whole */
      src.start(at, from);
    } else src.start(at, from, dur);
    if (stopAt != null) src.stop(stopAt);

    var v = { pad: pad, src: src, vg: vg, at: at, until: fin, by: o.by || null, lit: false, dead: false,
              hold: p.hold, latch: latch, rev: p.rev, tune: tune, relAt: null };
    src.onended = function () { drop(v); };
    voices[pad].push(v);
    queueLight(v);
    if ((p.hold || p.loop) && tOff != null) rel(v, Math.max(tOff, at));
    if (api._onPlay) api._onPlay(pad, at);
  }
  /* t: a context time, or null for now.
     tOff: when to let go, for a HOLD or LOOP pad (TRACKER's note length); a one-shot ignores it.
     o: { vol: 0..100, tune: semitones, by: tag }, all optional. */
  function play(pad, t, tOff, o) {
    if (!(pad >= 0 && pad < N) || !buffers[pad]) return;
    o = o || {};
    var c = getAC();
    if (c.state === 'running') { start(pad, t, tOff, o); return; }
    /* The phone took the context away (a call, the lock button, another app). getAC only asks for
       it back; wait until it IS back, then sound the hit. One waiting hit per pad is enough. */
    if (waking[pad]) return;
    waking[pad] = 1;
    c.resume().then(function () {
      var letGo = waking[pad] === 2;
      waking[pad] = 0;
      if (letGo && state.pads[pad].hold) return;             /* held and let go before the audio came back: nothing to play */
      start(pad, null, tOff, o);
    }, function () { waking[pad] = 0; });
  }
  /* The finger lifted. Only HOLD voices listen: a one-shot plays out, and a latched loop waits
     for its next tap. */
  function release(pad, t) {
    if (!(pad >= 0 && pad < N)) return;
    if (waking[pad]) waking[pad] = 2;
    var at = Math.max(t == null ? 0 : t, now());
    voices[pad].forEach(function (v) { if (v.hold) rel(v, at); });
  }
  function stopAll() {
    stopAudition();
    if (!nodes) return;
    var t = now();
    for (var i = 0; i < N; i++) voices[i].forEach(function (v) { end(v, t, STOP); });
    lightQ = [];
  }
  function silence(pad) {                                    /* this pad, now, and its light with it */
    var t = now();
    voices[pad].slice().forEach(function (v) { end(v, t, CUT); unlight(v); });
  }

  /* ── memory: float data held, each sample counted once however many pads share it ── */
  function bytesOf(b) { return b ? SMPC.memBytes(b.length, b.numberOfChannels) : 0; }
  function mem(without) {
    var seen = [], n = 0;
    function count(b) { if (b && seen.indexOf(b) < 0) { seen.push(b); n += bytesOf(b); } }
    for (var i = 0; i < N; i++) if (i !== without) { count(buffers[i]); count(revs[i]); }    /* a REV pad holds its reversed copy too */
    return n;
  }
  function used(id, except) { for (var i = 0; i < N; i++) if (i !== except && state.pads[i].id === id) return true; return false; }
  function forget(id, except) { return id && !used(id, except) ? SMPS.delAudio(id).catch(noop) : Promise.resolve(); }

  /* ── pads ── */
  /* The whole buffer becomes the pad (the caller cuts S..E first), so s = 0 and e = its length.
     Nothing about the pad changes until the audio is safely stored. */
  function savePad(pad, buffer, meta) {
    meta = meta || {};
    if (buffer.duration > SMPC.LIM.pad + 1e-6) return Promise.resolve({ ok: false, why: 'long' });
    if (mem(pad) + bytesOf(buffer) > SMPC.LIM.mem) return Promise.resolve({ ok: false, why: 'mem' });
    var id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), pcm = [];
    for (var c = 0; c < buffer.numberOfChannels; c++) pcm.push(SMPC.toPcm16(buffer.getChannelData(c)));
    return SMPS.putAudio(id, { sr: buffer.sampleRate, ch: buffer.numberOfChannels, pcm: pcm }).then(function () {
      var old = state.pads[pad].id, p = SMPC.pad(), m = {};
      for (var k in meta) if (k !== 'name') m[k] = meta[k];
      silence(pad);
      p.id = id; p.name = String(meta.name || '').slice(0, 24); p.s = 0; p.e = buffer.duration; p.meta = m;
      state.pads[pad] = SMPC.normPad(p);
      buffers[pad] = buffer; revs[pad] = null; onsets[pad] = null; slices[pad] = null;
      applyStrip(pad, true);                                  /* the new sound starts flat, not with the old pad's TONE and VOL */
      var k2 = unread.indexOf(pad); if (k2 >= 0) unread.splice(k2, 1);
      forget(old, pad);
      SMPS.persist();
      save(); changed();
      hear(buffer);
      return { ok: true };
    }, function () { return { ok: false, why: 'store' }; });
  }
  function clearPad(pad) {
    var old = state.pads[pad].id;
    silence(pad);
    state.pads[pad] = SMPC.pad(); buffers[pad] = null; revs[pad] = null; onsets[pad] = null; slices[pad] = null;
    applyStrip(pad, true);
    save(); changed();
    return forget(old, pad);
  }
  function copyPad(from, to) {
    if (from === to || !buffers[from]) return Promise.resolve();
    var old = state.pads[to].id;
    silence(to);
    state.pads[to] = SMPC.normPad(JSON.parse(JSON.stringify(state.pads[from])));
    buffers[to] = buffers[from]; revs[to] = revs[from]; onsets[to] = onsets[from]; slices[to] = slices[from];
    applyStrip(to, true);
    save(); changed();
    return forget(old, to);
  }
  /* Write one field of a pad: normalised, applied to what is sounding, saved.
     Returns { ok: true }, or { ok: false, why: 'mem' } when REV's copy would not fit (nothing changes). */
  function set(pad, key, value) {
    var p = state.pads[pad], b = buffers[pad], next = {}, k;
    for (k in p) next[k] = p[k];
    next[key] = value;
    next = SMPC.normPad(next);
    if (b) {                                                 /* S and E stay inside the sound, 10 ms apart at least */
      next.e = Math.max(0.01, Math.min(next.e > 0 ? next.e : b.duration, b.duration));
      next.s = Math.max(0, Math.min(next.s, next.e - 0.01));
    }
    var moved = next.s !== p.s || next.e !== p.e, mode = next.hold !== p.hold || next.loop !== p.loop;
    if (b && next.rev && !p.rev) {
      var sp = span(b, next);
      if (mem() + SMPC.memBytes(Math.round((sp.e - sp.s) * b.sampleRate), b.numberOfChannels) > SMPC.LIM.mem) return { ok: false, why: 'mem' };
    }
    for (k in next) p[k] = next[k];
    if (b && moved && onsets[pad]) { judge(pad); carve(pad); }
    if (!p.rev) revs[pad] = null;
    else if (b && (!revs[pad] || moved)) makeRev(pad);
    if (key === 'vol' || key === 'tone') applyStrip(pad);
    var t = now();
    voices[pad].forEach(function (v) {
      if (v.dead || v.until !== Infinity) return;            /* only a loop, which would otherwise go on as it was */
      if (mode) { end(v, t, CUT); return; }                  /* HOLD or LOOP changed under it: nothing is left that would stop it */
      if (moved && !v.rev) { v.src.loopStart = p.s; v.src.loopEnd = p.e; }
      if (key === 'pitch' || key === 'fine') v.src.playbackRate.setTargetAtTime(SMPC.rate(p.pitch + v.tune, p.fine), t, 0.01);
    });
    save(); changed();
    return { ok: true };
  }

  /* ── audition ──
     A sound that is not on a pad yet (the take in GET), heard on the sampler's own bus so it
     sounds as it will on a pad. One at a time. Returns the function that stops it; `done` is
     called once, when it ends or is stopped. */
  var aud = null;
  function stopAudition() {
    var a = aud;
    if (!a) return;
    aud = null;
    if (a.dead) return;
    a.dead = true;
    if (a.src) { var t = now(); try { a.vg.gain.cancelScheduledValues(t); a.vg.gain.setTargetAtTime(0, t, CUT.tc); a.src.stop(t + CUT.tail); } catch (e) {} }
    if (a.done) a.done();
  }
  function audition(buffer, s, e, done) {
    stopAudition();
    var c = getAC(), a = { dead: false, src: null, vg: null, done: done };
    aud = a;
    function go() {
      if (a.dead) return;
      var g = graph(), src = c.createBufferSource(), vg = c.createGain(), at = c.currentTime;
      if (!a.src) { var quiet = true; for (var i = 0; i < N; i++) if (voices[i].length) quiet = false; if (quiet) settle(); }
      var from = Math.max(0, Math.min(s, buffer.duration)), dur = Math.max(0.005, Math.min(e, buffer.duration) - from);
      src.buffer = buffer; src.connect(vg); vg.connect(g.sum);
      src.start(at, from, dur);
      vg.gain.setTargetAtTime(0, at + dur - 0.005, CUT.tc);
      a.src = src; a.vg = vg;
      src.onended = function () {
        try { vg.disconnect(); } catch (er) {}
        if (aud === a) aud = null;
        if (!a.dead) { a.dead = true; if (done) done(); }
      };
    }
    if (c.state === 'running') go(); else c.resume().then(go, stopAudition);
    return function () { if (aud === a) stopAudition(); };
  }

  /* ── the recorder ──
     Records one thing at a time into memory: a module's output, everything you hear, or (from
     Task 13) the microphone. It belongs to the engine, not to the GET sheet, because the thing
     recorded is usually played by hand on another tab while it runs.

       tap -> smp-rec worklet (posts blocks to the page) -> a silent gain -> destination

     The silent gain is only there so the worklet is pulled. However a recording ends (stop(),
     the limit, the page hidden, the phone taking the audio away) it ends in ONE place, recEnd,
     which builds the take from what has arrived and tells the listeners. Ending is immediate: it
     does not wait for the worklet, so at most its last 11 ms are not in the take. */
  var REC_KEYS = ['all', 'voice', 'multi', 'birdbox', 'noise', 'riser', 'tenface', 'sampler'];
  var REC_WAIT = 3000;
  var rec = null, recMod = null, recCbs = [], recWatch = false;
  function tapOf(key) {
    if (REC_KEYS.indexOf(key) < 0) return null;
    getAC();
    if (key === 'all') return appLimiter;                    /* what you hear */
    if (key === 'riser') return rsGateNode();                /* TONE GEN has no FX channel */
    if (key === 'sampler') graph();
    return FX.ports(key).tap;                                /* after the module's inserts, before its sends */
  }
  function tfBpm() { return typeof TF !== 'undefined' && TF.playing ? TF.state.bpm : null; }
  function recSay(extra) {
    var st = { active: !!rec, key: rec ? rec.key : null, secs: rec ? rec.frames / rec.sr : 0 };
    if (extra) for (var k in extra) st[k] = extra[k];
    fire(recCbs, st);
  }
  function recBlock(r, d) {
    if (rec !== r || !d || !d.ch || !d.ch.length) return;
    var n = d.ch[0].length, room = r.cap - r.frames, ch = d.ch;
    if (n > room) { ch = ch.map(function (a) { return a.subarray(0, room); }); n = room; }
    if (n > 0) {
      r.blocks.push(ch); r.frames += n;
      for (var i = 0, a = ch[0], m = 0; i < n; i += 4) { var v = a[i] < 0 ? -a[i] : a[i]; if (v > m) m = v; }   /* for a level bar: every fourth sample is plenty */
      r.level = m;
    }
    var s = Math.floor(r.frames / r.sr);
    if (s !== r.shown) { r.shown = s; recSay(); }
    if (r.frames >= r.cap) recEnd();
  }
  function recEnd(failed) {
    var r = rec, out = null;
    if (!r) return null;
    rec = null;
    if (r.node) {
      try { r.node.port.postMessage('stop'); } catch (e) {}
      r.node.port.onmessage = null;
      try { if (r.own) r.tap.disconnect(); else r.tap.disconnect(r.node); } catch (e) {}
      try { r.node.disconnect(); r.sink.disconnect(); } catch (e) {}
    }
    if (r.frames > 0) {
      if ('bpm' in r.meta && r.meta.bpm == null) r.meta.bpm = tfBpm();
      var buf = new AudioBuffer({ length: r.frames, numberOfChannels: r.n, sampleRate: r.sr });
      for (var c = 0; c < r.n; c++) {
        var d = buf.getChannelData(c), at = 0;
        for (var i = 0; i < r.blocks.length; i++) { d.set(r.blocks[i][c], at); at += r.blocks[i][c].length; }
      }
      out = { buffer: buf, meta: r.meta };
    }
    r.blocks = null;
    r.done(out);
    recSay({ take: out, was: r.key, pad: r.pad, failed: !!failed });
    return out;
  }
  /* key: one of REC_KEYS, or 'mic' with o.stream. o: { mono, max (seconds), stream, pad }.
     Resolves true once it really records, false if it could not start. `active` is true from the
     call on, so a key that starts it can say so at once. */
  function recStart(key, o) {
    o = o || {};
    if (rec) return Promise.resolve(false);
    var c = getAC(), tap = o.stream ? null : tapOf(key);
    if (!o.stream && !tap) return Promise.resolve(false);
    /* A page that is not on https (or localhost) has no AudioWorklet: say so instead of trying. */
    if (!c.audioWorklet) { recSay({ take: null, was: key, pad: o.pad >= 0 ? o.pad : -1, failed: true, why: 'https' }); return Promise.resolve(false); }
    var r = { key: key, n: o.mono ? 1 : 2, sr: c.sampleRate, frames: 0, blocks: [], shown: 0, level: 0, node: null, sink: null, tap: tap, own: !!o.stream,
              pad: o.pad >= 0 ? o.pad : -1, meta: o.stream ? { src: 'mic', name: 'mic' } : { src: 'inside', name: key, bpm: tfBpm() } };
    r.cap = Math.max(1, Math.round((+o.max > 0 ? +o.max : SMPC.LIM.inside) * r.sr));
    r.result = new Promise(function (f) { r.done = f; });
    rec = r;
    if (!recWatch) {
      recWatch = true;
      document.addEventListener('visibilitychange', function () { if (document.hidden) recEnd(); });
      c.addEventListener('statechange', function () { if (rec && rec.node && c.state !== 'running') recEnd(); });
    }
    recSay();
    var mod, wake;
    try { mod = recMod || (recMod = c.audioWorklet.addModule('worklets/rec.js')); wake = c.state === 'running' ? null : c.resume(); }
    catch (e) { mod = Promise.reject(e); }
    /* Audio that never starts (no touch has reached the page, or the phone refuses) must not leave
       it armed for ever: after three seconds it gives up. */
    var late = new Promise(function (f) { setTimeout(function () { if (rec === r && !r.node) recEnd(true); f(false); }, REC_WAIT); });
    return Promise.race([late, Promise.all([mod, wake]).then(function () {
      if (rec !== r) return false;                             /* stopped before it began */
      if (c.state !== 'running') { recEnd(true); return false; }
      if (o.stream) r.tap = c.createMediaStreamSource(o.stream);
      r.node = new AudioWorkletNode(c, 'smp-rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        channelCount: r.n, channelCountMode: 'explicit', channelInterpretation: 'speakers', processorOptions: { channels: r.n } });
      r.sink = c.createGain(); r.sink.gain.value = 0;
      r.node.port.onmessage = function (e) { recBlock(r, e.data); };
      r.tap.connect(r.node); r.node.connect(r.sink); r.sink.connect(c.destination);
      return true;
    }).catch(function () {
      recMod = null;                                           /* a failed load is tried again next time */
      if (rec === r) recEnd(true);
      return false;
    })]);
  }
  function recStop() { var r = rec; if (!r) return Promise.resolve(null); recEnd(); return r.result; }

  api = {
    get state() { return state; },
    get _nodes() { return nodes; },
    buffers: buffers, ready: ready, missing: missing, unread: unread,
    onsets: onsets, slices: slices, study: study, analyse: analyse, listening: listening, setBpm: setBpm,
    play: play, release: release, stopAll: stopAll, audition: audition,
    savePad: savePad, clearPad: clearPad, copyPad: copyPad, set: set, setBus: setBus, setRatio: setRatio, ratioBuild: ratioBuild,
    save: save,
    onHeard: function (cb) { heardCbs.push(cb); },
    onChange: function (cb) { changeCbs.push(cb); },
    mem: function () { return mem(); },
    _rev: function (pad) { return revs[pad] || null; },
    _voices: function (pad) { var t = now(); return voices[pad].filter(function (v) { return !v.dead && v.until > t; }).length; },
    _onPlay: null,
    rec: {
      start: recStart, stop: recStop, KEYS: REC_KEYS, _tapOf: tapOf,
      get active() { return !!rec; },
      get secs() { return rec ? rec.frames / rec.sr : 0; },
      get key() { return rec ? rec.key : null; },
      get level() { return rec ? rec.level : 0; },               /* peak of the newest block, 0..1 */
      onState: function (cb) { recCbs.push(cb); }
    }
  };
  return api;
})();
