/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, the engine: the pads' audio, their voices and the bus.

   Every hit is a native AudioBufferSourceNode on the app's one AudioContext:
     source -> vg (the voice's own gain) -> the pad's strip (lp -> hp -> pv)
            -> sum -> vol -> fxTap('sampler')
   A pad is one voice: a new hit fades the one before it in 5 ms.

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
  var buffers = [], voices = [], litN = [], waking = [];
  var missing = [];                           /* pads emptied at load: their audio was gone */
  var unread = [];                            /* pads whose audio could not be read this visit (storage refused) */
  var nodes = null, api;
  var heardCbs = [], changeCbs = [];
  for (var i0 = 0; i0 < N; i0++) { buffers.push(null); voices.push([]); litN.push(0); waking.push(false); }

  function fire(list, a, b) { for (var i = 0; i < list.length; i++) { try { list[i](a, b); } catch (e) {} } }
  function changed() { fire(changeCbs); }
  function save() { SMPS.saveState(state); }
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
    if (missing.length) { missing.sort(function (a, b) { return a - b; }); save(); }
    changed();
  });

  /* ── graph ── */
  function graph() {
    if (nodes) return nodes;
    var c = getAC(), sum = c.createGain(), vol = c.createGain();
    vol.gain.value = v2g(state.bus.vol);
    sum.connect(vol);
    fxTap('sampler', vol);
    nodes = { sum: sum, vol: vol, strips: [] };
    return nodes;
  }
  /* A pad's strip is made on its first hit and kept. */
  function strip(pad) {
    var g = graph(), s = g.strips[pad];
    if (s) return s;
    var c = AC;
    s = { lp: c.createBiquadFilter(), hp: c.createBiquadFilter(), pv: c.createGain() };
    s.lp.type = 'lowpass'; s.lp.frequency.value = 20000; s.lp.Q.value = 0;
    s.hp.type = 'highpass'; s.hp.frequency.value = 20; s.hp.Q.value = 0;
    s.pv.gain.value = v2g(state.pads[pad].vol);
    s.lp.connect(s.hp); s.hp.connect(s.pv); s.pv.connect(g.sum);
    g.strips[pad] = s;
    return s;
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
  /* Fade a voice out from `at` and stop its source `f.tail` later. */
  function end(v, at, f) {
    if (v.dead || v.until <= at) return;
    try {
      v.vg.gain.cancelScheduledValues(at);
      v.vg.gain.setTargetAtTime(0, at, f.tc);
      v.src.stop(at + f.tail);
    } catch (e) {}
    v.until = at + f.tail;
  }
  function start(pad, t, tOff, o) {
    var buf = buffers[pad], p = state.pads[pad];
    if (!buf) return;                                        /* cleared while the context was waking */
    var c = AC, t0 = c.currentTime, at = t == null || t < t0 ? t0 : t;
    voices[pad].forEach(function (v) { end(v, at, CUT); });  /* a pad is one voice */
    var st = strip(pad), src = c.createBufferSource(), vg = c.createGain();
    var e = Math.min(p.e > 0 ? p.e : buf.duration, buf.duration), s = Math.max(0, Math.min(p.s, e - 0.005)), dur = e - s;
    src.buffer = buf;
    vg.gain.value = v2g(o.vol == null ? 100 : o.vol);
    src.connect(vg); vg.connect(st.lp);
    src.start(at, s, dur);
    vg.gain.setTargetAtTime(0, at + dur - 0.005, CUT.tc);    /* never ends on a click */
    var v = { pad: pad, src: src, vg: vg, at: at, until: at + dur, by: o.by || null, lit: false, dead: false };
    src.onended = function () { drop(v); };
    voices[pad].push(v);
    queueLight(v);
    if (api._onPlay) api._onPlay(pad, at);
  }
  /* t: a context time, or null for now. tOff: a release time (used from Task 7 on).
     o: { vol: 0..100, tune: semitones, by: tag }, all optional. */
  function play(pad, t, tOff, o) {
    if (!(pad >= 0 && pad < N) || !buffers[pad]) return;
    o = o || {};
    var c = getAC();
    if (c.state === 'running') { start(pad, t, tOff, o); return; }
    /* The phone took the context away (a call, the lock button, another app). getAC only asks for
       it back; wait until it IS back, then sound the hit. One waiting hit per pad is enough. */
    if (waking[pad]) return;
    waking[pad] = true;
    c.resume().then(function () { waking[pad] = false; start(pad, null, tOff, o); }, function () { waking[pad] = false; });
  }
  function release(pad, t) {}                                /* one-shots play to their end */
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
    for (var i = 0; i < N; i++) { var b = buffers[i]; if (b && i !== without && seen.indexOf(b) < 0) { seen.push(b); n += bytesOf(b); } }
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
      buffers[pad] = buffer;
      var k2 = unread.indexOf(pad); if (k2 >= 0) unread.splice(k2, 1);
      forget(old, pad);
      SMPS.persist();
      save(); changed();
      return { ok: true };
    }, function () { return { ok: false, why: 'store' }; });
  }
  function clearPad(pad) {
    var old = state.pads[pad].id;
    silence(pad);
    state.pads[pad] = SMPC.pad(); buffers[pad] = null;
    save(); changed();
    return forget(old, pad);
  }
  function copyPad(from, to) {
    if (from === to || !buffers[from]) return Promise.resolve();
    var old = state.pads[to].id;
    silence(to);
    state.pads[to] = SMPC.normPad(JSON.parse(JSON.stringify(state.pads[from])));
    buffers[to] = buffers[from];
    save(); changed();
    return forget(old, to);
  }
  /* Write one field of a pad: normalised, applied to what is sounding, saved. */
  function set(pad, key, value) {
    var p = state.pads[pad], next = {}, k;
    for (k in p) next[k] = p[k];
    next[key] = value;
    next = SMPC.normPad(next);
    var b = buffers[pad];
    if (b) {                                                 /* S and E stay inside the sound, 10 ms apart at least */
      next.e = Math.max(0.01, Math.min(next.e > 0 ? next.e : b.duration, b.duration));
      next.s = Math.max(0, Math.min(next.s, next.e - 0.01));
    }
    for (k in next) p[k] = next[k];
    if (nodes && nodes.strips[pad] && key === 'vol') nodes.strips[pad].pv.gain.setTargetAtTime(v2g(p.vol), now(), 0.02);
    save(); changed();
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

  api = {
    get state() { return state; },
    get _nodes() { return nodes; },
    buffers: buffers, ready: ready, missing: missing, unread: unread,
    play: play, release: release, stopAll: stopAll, audition: audition,
    savePad: savePad, clearPad: clearPad, copyPad: copyPad, set: set,
    save: save,
    onHeard: function (cb) { heardCbs.push(cb); },
    onChange: function (cb) { changeCbs.push(cb); },
    mem: function () { return mem(); },
    _voices: function (pad) { var t = now(); return voices[pad].filter(function (v) { return !v.dead && v.until > t; }).length; },
    _onPlay: null
  };
  return api;
})();
