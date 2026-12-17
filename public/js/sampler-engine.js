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
     warp, fit, speed    how its length is fitted to a tempo: see "what a hit plays"
   A hit comes from a finger, now, or from a TRACKER lane, up to 0.1 s ahead and with the moment its note
   ends. Both play the same pads, and the latest hit on a pad wins, whoever it came from.

   A voice that is fitted to something is not one source but a row of them, each started at its own
   moment by the clock further down, on the master's beat (TRACKER's BPM) when the pad is warped:
     piece source -> its own gain (5 ms fades) -> vg -> ...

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
  var unread = [];                            /* pads whose audio is stored but could not be read: see read() */
  var nodes = null, api;
  var heardCbs = [], changeCbs = [];
  for (var i0 = 0; i0 < N; i0++) { buffers.push(null); revs.push(null); onsets.push(null); slices.push(null); voices.push([]); litN.push(0); waking.push(0); }

  function fire(list, a, b) { for (var i = 0; i < list.length; i++) { try { list[i](a, b); } catch (e) {} } }
  /* rest: ms until SMOOTH's copies are made anew (see tend); at once after anything that is not a knob */
  function changed(rest) { tend(rest == null ? REST : rest); fire(changeCbs); }
  /* The bus volume's one home is the inline global smpBusVol (the mixer reads it before this file
     exists); the saved settings carry a copy. */
  function busVol() { return typeof smpBusVol === 'number' ? smpBusVol : state.bus.vol; }
  function save() { state.bus.vol = busVol(); SMPS.saveState(state); }
  function noop() {}
  function led() { return typeof LINK !== 'undefined' && LINK.info().role === 'slave'; }
  function now() { return typeof AC !== 'undefined' && AC ? AC.currentTime : 0; }
  function ahead() { return document.hidden ? 2 : 0.1; }      /* how far ahead the clock below works, as TRACKER's does */

  /* ── boot: saved pads back into memory ── */
  function bufferFrom(rec) {
    var b = new AudioBuffer({ length: rec.pcm[0].length, numberOfChannels: rec.ch, sampleRate: rec.sr });
    for (var c = 0; c < rec.ch; c++) b.copyToChannel(SMPC.fromPcm16(rec.pcm[c]), c);
    return b;
  }
  function taken(pad) { return !!state.pads[pad].id; }       /* it has a sound, though that may not be in memory (yet) */
  /* A pad's sound, from storage into memory. No record: the pad is empty now. A storage that does not answer,
     or no memory for it: the sound is still there, so the pad keeps its settings and is `unread`, until a touch
     on it (reread) or the next visit. Resolves whether the pad has its sound. */
  function read(i) {
    var id = state.pads[i].id;
    function here() { return state.pads[i].id === id; }      /* the pad was not given another sound meanwhile */
    return SMPS.getAudio(id).then(function (rec) {
      if (!here()) return false;
      if (!rec || !rec.pcm || !rec.pcm.length || !rec.pcm[0].length) { state.pads[i] = SMPC.pad(); known(i); missing.push(i); save(); return false; }
      buffers[i] = bufferFrom(rec); known(i);
      return true;
    }).catch(function () { if (here() && unread.indexOf(i) < 0) unread.push(i); return false; });
  }
  function known(pad) { var k = unread.indexOf(pad); if (k >= 0) unread.splice(k, 1); }
  /* Once more. Where that works, the others that could not be read are read too. */
  function reread(pad) {
    return read(pad).then(function (ok) { return Promise.all(ok ? unread.slice().map(read) : []).then(function () { moveIn(); return ok; }); });
  }
  var ready = Promise.all(state.pads.map(function (p, i) { return p.id ? read(i) : null; })).then(function () {
    missing.sort(function (a, b) { return a - b; });
    moveIn();
  });
  /* Another tab with the app open has changed these pads, the bus or the ratio filter, and here they are as they
     are there now. A pad that was sounding is silent. */
  SMPS.onMerge(function (came) {
    came.pads.forEach(function (i) {
      silence(i); known(i);
      revs[i] = slices[i] = null;
      if (came.sounds.indexOf(i) >= 0) buffers[i] = onsets[i] = null; else if (onsets[i]) carve(i);
      applyStrip(i, true);
    });
    if (came.bus) setBus('vol', state.bus.vol);              /* with the mixer's fader, and the EQ */
    if (came.ratio) ratioBuild(rfFund);
    changed(0);
    Promise.all(came.pads.map(function (i) { return taken(i) && !buffers[i] ? read(i) : null; })).then(moveIn);
  });
  /* Pads have got their sounds, at boot, out of a kit file or from another tab. Those that share one (COPY)
     share one buffer, REV pads get their reversed copy back (plain buffers, so still no audio context), and
     every sound that is new here is listened to: where its hits are, and how fast it goes if nobody has asked
     yet. */
  function moveIn() {
    for (var i = 0; i < N; i++) for (var j = 0; j < i; j++) if (buffers[i] && state.pads[i].id === state.pads[j].id && buffers[j]) { buffers[i] = buffers[j]; break; }
    for (var k = 0; k < N; k++) {
      if (!buffers[k] || revs[k] || !state.pads[k].rev) continue;
      for (var m = 0; m < N && !revs[k]; m++) if (revs[m] && buffers[m] === buffers[k] && state.pads[m].s === state.pads[k].s && state.pads[m].e === state.pads[k].e) revs[k] = revs[m];
      if (!revs[k]) makeRev(k);
    }
    for (var h = 0; h < N; h++) if (buffers[h] && !onsets[h]) hear(buffers[h]);
    changed(0);
  }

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
        carve(i); refit(i);
      }
      if (judged) save();
      changed(0);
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
    slices[pad] = b && onsets[pad] ? SMPC.zeroCuts(SMPC.slices(onsets[pad], sp.s, sp.e, p.bpm), b.getChannelData(0), b.sampleRate, sp.s) : null;
  }
  /* Another tempo or other hits: a loop that is running takes them up (one that plays as one source anyway goes on). */
  function refit(pad) { running(pad).forEach(function (v) { if (v.plan || planOf(pad, v.r, v.r0)) again(v); }); }
  /* The owner's own number (typed, halved or doubled): 20 to 999. */
  function setBpm(pad, bpm) {
    var p = state.pads[pad];
    if (!buffers[pad] || !isFinite(+bpm) || !(+bpm > 0)) return;
    p.bpm = Math.max(20, Math.min(999, +bpm)); p.bpmBy = 'hand';
    judge(pad); carve(pad); refit(pad);
    save(); changed(0);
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

  /* ── SMOOTH: a stretched copy ──
     A pad with FIT SMOOTH plays a copy of S..E that already has the wanted length and pitch (SMPC.stretchOf).
     Copies are made in a Worker (sampler-stretch.js), one after the other. A pad gets a new one when what it
     depends on has been left alone for 400 ms. Until that is there it plays what it has, its last copy or the
     sound itself, at the speed that gives it the wanted length: on the beat, and for that moment off in pitch.
     Where there can be no copy, for want of memory or because the Worker would not start, the pad plays as
     with BEATS. */
  var REST = 400, TAIL = 0.02;                /* TAIL: the seconds a copy runs on past E, for the fade into the next round */
  var HAIR = 0.001;                           /* a length nearer than this to its own is left to the speed: 2 cents */
  var able = typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined', proven = false;        /* can it be done here; has it been */
  var copies = [], asks = [];                 /* per pad: the copy { buf, key, of, s, e, rev, f }, or null; and which it should have { key, of, t }, with why it has none: full = 'room' or 'phone' */
  var loom = null, woven = null, row = Promise.resolve();
  for (var i1 = 0; i1 < N; i1++) { copies.push(null); asks.push({ key: '', of: null, full: '', t: 0 }); }
  function smooth(pad, p) { return p.fit === 'smooth' && able && !asks[pad].full; }
  /* The copy a pad with the settings p should have; null when the sound as it is will do. */
  function copyFor(pad, p) {
    var b = buffers[pad], w, sp;
    if (!b || !able || p.fit !== 'smooth') return null;
    w = SMPC.stretchOf(p, master());
    if (Math.abs(w.f - 1) < HAIR && !w.semis) return null;
    sp = span(b, p);
    w.of = b; w.s = sp.s; w.e = sp.e; w.rev = p.rev; w.loop = p.loop;
    w.len = Math.max(1, Math.round((sp.e - sp.s) * w.f * b.sampleRate)); w.tail = Math.round(TAIL * b.sampleRate);
    w.key = [w.s, w.e, w.rev, w.loop, w.f, w.semis].join();
    return w;
  }
  function same(a, b) { return !!a && !!b && a.of === b.of && a.key === b.key; }
  function roomFor(pad, w) {                                 /* the copy it has now would make way */
    var c = copies[pad], n;
    copies[pad] = null; n = mem(); copies[pad] = c;
    return n + SMPC.memBytes(w.len + w.tail, w.of.numberOfChannels) <= SMPC.LIM.mem;
  }
  /* After every change: which pads need another copy? None on a phone that follows another in LINK: its pads
     are not played. */
  function tend(rest) {
    if (led()) return;
    for (var i = 0; i < N; i++) {
      var w = copyFor(i, state.pads[i]), a = asks[i];
      if (copies[i] && copies[i].of !== buffers[i]) copies[i] = null;      /* the pad holds another sound now */
      if (a.full !== 'room' && (w ? same(w, a) : !a.key)) continue;        /* nothing new; what the phone could not make is not tried twice */
      a.key = w ? w.key : ''; a.of = w && w.of; a.full = a.full && w && !roomFor(i, w) ? 'room' : '';
      if (a.full) continue;                                  /* there is still no room for it */
      clearTimeout(a.t); a.t = setTimeout(render, rest, i);
    }
  }
  if (typeof LINK !== 'undefined') LINK.on(function () { tend(REST); });               /* the room has ended: what was left is made up for */
  function render(pad) {
    return (row = row.then(function () { return weave(pad); })
      .then(null, function () { return none(pad, 'phone'); })                         /* it had no memory for it after all */
      .then(null, function () { return null; }));
  }
  function weave(pad) {
    var w = copyFor(pad, state.pads[pad]), i;
    if (led()) { asks[pad].key = ''; return null; }          /* asked for before the phone joined: still owed */
    if (!w) return land(pad, null);
    if (asks[pad].full === 'phone' && same(w, asks[pad])) return null;
    if (same(copies[pad], w)) return copies[pad].buf;
    for (i = 0; i < N; i++) if (same(copies[i], w)) return land(pad, copies[i]);             /* another pad has the very same */
    if (!roomFor(pad, w)) return none(pad, 'room');
    return stretch(w, w.rev ? revs[pad] : w.of).then(function (chans) {
      if (!chans && !proven) { able = false; for (i = 0; i < N; i++) if (state.pads[i].fit === 'smooth') land(i, null, true); return null; }
      proven = true;
      if (!same(w, copyFor(pad, state.pads[pad]))) return null;                              /* changed meanwhile: another is on its way */
      if (!chans) return none(pad, 'phone');                 /* it has worked before: no memory for this one, most likely */
      if (!roomFor(pad, w)) return none(pad, 'room');
      w.buf = new AudioBuffer({ length: w.len + w.tail, numberOfChannels: chans.length, sampleRate: w.of.sampleRate });
      chans.forEach(function (x, c) { w.buf.copyToChannel(x, c); });
      return land(pad, w);
    });
  }
  function none(pad, why) { asks[pad].full = why; return land(pad, null, true); }
  /* From now on the pad plays this copy, or none. Its running loops go over to it where they are; one that was
     started the other way round (REV) plays on as it is. */
  function land(pad, c, over) {
    var p = state.pads[pad];
    copies[pad] = c;
    running(pad).forEach(function (v) {
      var q = planOf(pad, v.r, v.r0);
      if (v.rev === p.rev && (over || (q ? q.buf : p.rev ? revs[pad] : buffers[pad]) !== (v.plan ? v.plan.buf : v.src.buffer))) again(v);
    });
    changed();
    return c && c.buf;
  }
  /* S..E of x, or all of it when it is the reversed copy, through the Worker: its channels, or null. */
  function stretch(w, x) {
    var sr = x.sampleRate, i0 = w.rev ? 0 : Math.round(w.s * sr), i1 = w.rev ? x.length : Math.max(i0 + 1, Math.round(w.e * sr)), ch = [];
    for (var c = 0; c < x.numberOfChannels; c++) ch.push(x.getChannelData(c).slice(i0, i1));
    return new Promise(function (done) {
      woven = done;
      try {
        if (!loom) {
          loom = new Worker('js/sampler-stretch.js');
          loom.onmessage = function (e) { woven(e.data && e.data.chans); };
          loom.onerror = function (e) { e.preventDefault(); woven(null); };
        }
        loom.postMessage({ chans: ch, sr: sr, len: w.len, tail: w.tail, semis: w.semis, loop: w.loop }, ch.map(function (a) { return a.buffer; }));
      } catch (e) { done(null); }
    });
  }
  /* What a SMOOTH pad has to play from: the buffer, where S is in it, and how many times longer than the sound it is.
     A copy serves as long as S and E are inside what it was made from. */
  function source(pad) {
    var p = state.pads[pad], b = buffers[pad], sp = span(b, p), c = copyFor(pad, p) && copies[pad];
    if (c && c.of === b && c.rev === p.rev && sp.s > c.s - 1e-6 && sp.e < c.e + 1e-6) return { buf: c.buf, from: (p.rev ? c.e - sp.e : sp.s - c.s) * c.f, f: c.f, copy: true };
    return { buf: p.rev ? revs[pad] : b, from: p.rev ? 0 : sp.s, f: 1 };
  }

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
    v.live.slice().forEach(function (pc) { lose(v, pc); });
    try { v.vg.disconnect(); } catch (e) {}
    unlight(v);
  }
  /* A hit of TRACKER's is made up to ahead() seconds before it is heard. Until then nothing of it has
     sounded, and it can simply be taken back. */
  function unborn(v) { return v.at > now() + 0.003; }
  function undo(v) { try { v.src.stop(); } catch (e) {} drop(v); }
  /* Fade a voice out from `at` and stop its source `f.tail` later. Whatever the envelope was
     doing at `at` (half-way up an attack, say) is where the fade starts from. */
  function end(v, at, f) {
    if (v.dead || v.until <= at || v.shut <= at || v.out <= at) return;   /* over, cut, or already in its own fade into E */
    if (v.at >= at && unborn(v)) { undo(v); return; }
    var g = v.vg.gain;
    try {
      if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(at); else g.cancelScheduledValues(at);
      g.setTargetAtTime(0, at, f.tc);
      if (v.out < at + f.tail) g.setTargetAtTime(0, v.out, CUT.tc);                 /* the sound runs out before it has rung out */
      v.src.stop(at + f.tail);
    } catch (e) {}
    v.until = v.cap = at + f.tail;
    /* Cut, not left to ring: no piece may begin in the fade. A loop held for a whole bar comes round at the
       very moment it is cut, and its first hit would be heard on top of the next note's. */
    if (f === CUT || f === STOP) {
      v.shut = at;
      v.live.slice().forEach(function (pc) { if (pc.from > at - 1e-4 && pc.from > now() + 0.003) lose(v, pc); });
    }
  }
  /* Let go of a voice at `at`. With DECAY below FULL the sound rings out over that time;
     at FULL there is no tail to give it, and it is cut. */
  function rel(v, at) {
    if (v.dead || v.until <= at || (v.relAt != null && v.relAt <= at)) return;
    v.relAt = at;
    var d = SMPC.decMs(state.pads[v.pad].dec) / 1000;
    end(v, at, isFinite(d) ? { tc: d / 3, tail: d * 2 } : CUT);
  }
  /* The end of a TRACKER note is a place in the bar, like its start. It is kept as a beat until it is near, so
     that a change of tempo under a long note moves it along with the steps. */
  function due(v, t) {
    var at = beat.time(v.off);
    if (at < t + ahead() + 0.001) { v.off = null; rel(v, Math.max(at, t)); }
  }
  function running(pad) { return voices[pad].filter(function (v) { return !v.dead && v.loop && v.until === Infinity; }); }   /* loops nobody has stopped yet */
  /* The pitch envelope: the rate at t, and the seconds of sound it plays from t1 to t2 (both before the
     master's tempo has its say). It runs from the hit, whichever source is sounding by then. */
  function left(v, t) { return Math.exp(-Math.max(0, t - v.at) / v.tau); }
  function rateAt(v, t) { return v.r + (v.r0 - v.r) * left(v, t); }
  function played(v, t1, t2) { return v.r * (t2 - t1) + (v.r0 - v.r) * v.tau * (left(v, t1) - left(v, t2)); }

  /* ── what a hit plays ──
     Most pads need one source: S to E at one speed, looped by the browser. planOf returns null for those.
     A pad fitted to something is a row of pieces:
       FIT beats  its slices, each put where it belongs at the new tempo (WARP) or speed (SPEED), at its
                  own pitch. With nothing to fit, or a single hit to cut, it plays as TAPE does.
       FIT tape   with WARP: one piece, as fast as the master is against the pad.
       FIT smooth the same, from a copy that has the right length already; with SPEED too.
       LOOP       with WARP: whatever the pieces, the loop is a whole number of the master's beats and is
                  started again at each boundary. A loop left to itself drifts.
     list  the pieces { pos, from, dur, soft }: pos in beats (warp) or in seconds of the sound, from and
           dur in seconds of `buf`. soft: the sound runs on across the cut before it.
     turn  the length of a loop in the unit of pos; 0 = played once.
     tape  its length goes with its speed. f: how many times longer than the sound `buf` is (SMOOTH). */
  function planOf(pad, r, r0) {
    var p = state.pads[pad], b = buffers[pad], sp = span(b, p), len = sp.e - sp.s, warp = p.warp && p.bpm > 0, tape = p.fit === 'tape';
    /* Coming round to S is a hit when one sits there, else the sound is taken to run on. SMOOTH's copy always
       does: it is made as a loop, so what comes after E in it is S again. */
    var runs = p.rev || !(onsets[pad] || []).some(function (t) { return Math.abs(t - sp.s) < SMPC.HIT.gap; });
    if (smooth(pad, p)) {
      if (!copyFor(pad, p) && !warp) return null;            /* at its own tempo it is the sound itself, but the master may move */
      var x = source(pad);
      return { buf: x.buf, list: [{ pos: 0, from: x.from, dur: len * x.f, soft: x.copy || runs }], warp: warp, tape: true, f: x.f, bpm: warp ? p.bpm : 60, len: len, turn: turnOf(p, len, r, warp, true) };
    }
    var cut = !tape && slices[pad] && slices[pad].length > 1 ? slices[pad] : null;
    if (warp ? !cut && !tape && !p.loop : !cut || (speedOf(p) === 100 && r === 1 && r0 === 1)) return null;
    if (!cut) cut = [{ t: 0, dur: len }];
    if (p.rev) { if (!revs[pad]) makeRev(pad); cut = SMPC.mirror(cut, len); }
    var list = cut.map(function (x) { return { pos: warp ? SMPC.beatOf(x.t, p.bpm) : x.t, from: p.rev ? x.t : sp.s + x.t, dur: x.dur, soft: !!x.soft }; });
    list[0].soft = runs;
    return { buf: p.rev ? revs[pad] : b, list: list, warp: warp, tape: warp && tape, f: 1, bpm: warp ? p.bpm : 60, len: len, turn: turnOf(p, len, r, warp, tape) };
  }
  function speedOf(p) { return p.warp ? 100 : p.speed; }      /* WARP on and no tempo to follow: as it was recorded */
  /* TAPE is shorter when it is pitched up, so it comes round sooner: still on a beat. */
  function turnOf(p, len, r, warp, tape) { if (tape) len /= r; return !p.loop ? 0 : warp ? SMPC.loopBeats(len, p.bpm) : len; }
  /* The speed a pad's pitch asks for, `tune` (a TRACKER lane's) included. PITCH and FINE are in SMOOTH's copy already. */
  function pitchOf(pad, tune) { var p = state.pads[pad]; return smooth(pad, p) ? SMPC.rate(tune, 0) : SMPC.rate(p.pitch + tune, p.fine); }
  function rateOf(pad) {
    var r = pitchOf(pad, 0), q = buffers[pad] && planOf(pad, r, r);
    return q && q.tape ? r * q.f * SMPC.tapeRate(q.warp ? master() : 0.6 * speedOf(state.pads[pad]), q.bpm) : r;
  }

  /* ── pieces ──
     Each has its own gain for its fades. A hit starts as it is, and the piece before it is out by then; where
     the sound runs on across a cut the two cross, so that at the pad's own tempo nothing is heard of it. */
  var FADE = 0.005, LATE = 0.01;
  function lose(v, pc) {
    var k = v.live.indexOf(pc);
    if (k >= 0) v.live.splice(k, 1);
    try { pc.src.stop(); } catch (e) {}
    pc.g.disconnect();
  }
  /* Out from a to z instead of when it would have been (linear, so that two that cross add up to one). */
  function fade(pc, a, z) {
    var g = pc.g.gain;
    a = Math.max(a, pc.clear, now());
    if (pc.out <= a) return;                                 /* on its way out by then */
    z = Math.max(z, a + 0.001);
    g.cancelScheduledValues(Math.max(Math.min(pc.out, a), pc.clear + 1e-6));   /* past its fade-in, which ends at `clear` */
    g.setValueAtTime(1, a); g.linearRampToValueAtTime(0, z);
    pc.src.stop(z + 0.005);
    pc.out = a; pc.end = z;
  }
  function piece(v, i, at, t) {
    var q = v.plan, e = q.list[i], next = i + 1 < q.list.length ? q.list[i + 1].soft : q.turn > 0 && q.list[0].soft;
    var when = Math.max(at, t), k = q.tape ? q.f * SMPC.tapeRate(v.map.bpm(when), q.bpm) : 1, miss = 0;
    /* The page was held up, or a loop takes up a new shape (then to the sample): join the sound where it would
       be by now, whatever the tempo has done on the way. */
    if (t - at > (v.joins && !v.last ? 1e-4 : LATE)) miss = played(v, at, t) * (q.tape ? q.f * SMPC.tapeRate((v.map.beat(t) - v.map.beat(at)) / (t - at) * 60, q.bpm) : 1);
    if (miss && e.dur - miss < 0.01) return;
    var c = AC, src = c.createBufferSource(), g = c.createGain(), r = v.r * k, r1 = rateAt(v, when) * k, glides = Math.abs(r1 / r - 1) > 1e-4;
    var tail = next ? Math.max(0, Math.min(FADE * r, q.buf.duration - e.from - e.dur)) : 0, dur = e.dur - miss + tail;
    src.buffer = q.buf; src.connect(g); g.connect(v.vg);
    src.playbackRate.value = r1;
    if (glides) src.playbackRate.setTargetAtTime(r, when, v.tau);
    var soft = miss > 0 || (e.soft && v.last != null), long = SMPC.lasts(dur, r, r1, v.tau), f = Math.min(FADE, long / 3);
    var pc = { src: src, g: g, k: k, from: when, left: dur, clear: soft ? when + f : when, out: Infinity, end: Infinity };
    if (soft) { g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(1, when + f); }
    if (v.last) fade(v.last, e.soft ? at : at - FADE, e.soft ? at + FADE : at);
    src.start(when, e.from + miss, dur);
    /* A hit for "now": the phone went on playing while all this was made, so it begins a few milliseconds
       later than it was asked to. The rest of the row is counted from when it did. */
    var d = v.hot ? Math.max(0, c.currentTime - when) : 0;
    if (d) { v.b0 += v.map.beat(when + d) - v.map.beat(when); v.at += d; pc.from += d; pc.clear += d; }
    v.hot = false;
    v.live.push(pc); v.last = pc;
    over(v, pc);
    /* a new tempo takes hold a moment after it is told: one that is on its way, this source has not heard of */
    if (q.tape) for (var n = v.map.next(pc.from); n < Infinity; n = v.map.next(n)) follow(v, n, v.r);
    src.onended = function () { lose(v, pc); };
    if (api._onSlice) api._onSlice(v.pad, i, at + d);
  }
  /* The fade into a piece's own end; a glide is applied block by block, so its end is only an estimate. */
  function over(v, pc) {
    var r = v.r * pc.k, r1 = rateAt(v, pc.from) * pc.k, z = pc.from + SMPC.lasts(Math.max(0.001, pc.left), r, r1, v.tau) - (Math.abs(r1 / r - 1) > 1e-4 ? 0.008 : 0);
    fade(pc, z - FADE, z);
  }
  /* A new pitch, or (TAPE) a new tempo, from t on, for what is sounding: its speed glides there in a few
     milliseconds, and its end moves with it. */
  function follow(v, t, r) {
    v.live.forEach(function (pc) { var a = Math.max(t, pc.from); pc.left -= played(v, pc.from, a) * pc.k; pc.from = a; });
    v.r0 *= r / v.r; v.r = r;
    v.live.forEach(function (pc) {
      if (v.plan.tape) pc.k = v.plan.f * SMPC.tapeRate(v.map.bpm(pc.from), v.plan.bpm);
      pc.src.playbackRate.setTargetAtTime(r * pc.k, pc.from, Math.abs(rateAt(v, pc.from) / r - 1) > 0.002 ? v.tau : 0.002);
      if (pc === v.last) over(v, pc);                        /* one that has been cut short by the next keeps its end */
    });
    if (v.done) finish(v);
  }
  /* A TAPE loop that has been pitched is through sooner, or later, than it was going to be: the round it is in
     ends on the beat nearest to that, and the ones after it have the new length. */
  function round(v, t, p) {
    var q = v.plan, top = v.b0 + Math.max(0, v.turns - 1) * q.turn;
    if (!v.last) return;                                     /* not begun */
    top += Math.max(1, Math.round(v.map.beat(v.last.end) - top));
    while (v.map.time(top) < t + 0.02) top++;
    v.b0 = top; v.turns = 0; q.turn = turnOf(p, q.len, v.r, true, true);
  }
  /* Its last piece is on its way: the voice ends with it, unless something ends it sooner. */
  function finish(v) {
    v.done = true;
    v.until = Math.min(v.cap, v.last ? v.last.end : now());
    try { v.src.stop(v.until + 0.005); } catch (e) {}
  }

  /* ── the clock ──
     TRACKER's own pattern: every 25 ms, from a Worker (a page's timers are slowed down or stopped in the
     background), whatever falls in the next 0.1 s is started, or 2 s while the page is hidden. It runs only
     while a voice needs it. Where a piece falls is read from one map of the master's beat, which turns at
     the very moment TRACKER's steps do (TF.onTempo); a pad on SPEED has a map of its own, in seconds. */
  var beat = SMPC.tempoMap(master()), timer = null, ticking = false;
  function tick() {
    var t = now(), busy = false;
    for (var i = 0; i < N; i++) voices[i].slice().forEach(function (v) {
      if (v.off != null) { busy = true; due(v, t); }           /* first: advance() must know where the note ends */
      if (v.plan) { busy = true; advance(v, t); }
    });
    if (!busy && ticking) { ticking = false; timer.postMessage('stop'); }
  }
  function advance(v, t) {
    var q = v.plan, to = t + ahead(), at;
    while (!v.done && !v.dead) {
      at = v.map.time(v.b0 + v.turns * q.turn + q.list[v.i].pos);
      if (at >= to || at >= v.until || at > v.shut - 1e-4) return;
      piece(v, v.i, at, t);
      if (++v.i < q.list.length) continue;
      if (q.turn) { v.i = 0; v.turns++; } else finish(v);
    }
  }
  function wind() {                                          /* the clock on, if it is not */
    if (!timer) {
      timer = new Worker(URL.createObjectURL(new Blob(["var iv=null;onmessage=function(e){clearInterval(iv);iv=null;if(e.data==='start')iv=setInterval(function(){postMessage(0);},25);};"], { type: 'text/javascript' })));
      timer.onmessage = tick;
      document.addEventListener('visibilitychange', tick);   /* hidden: two seconds are queued at once */
    }
    if (!ticking) { ticking = true; timer.postMessage('start'); }
  }
  if (typeof TF !== 'undefined') TF.onTempo(function (t, bpm) {
    beat.from(ticking || TF.playing ? t : now(), bpm);       /* nothing is on its way: the new tempo counts from now */
    voices.forEach(function (a) { a.forEach(function (v) { if (!v.dead && v.plan && v.plan.tape) follow(v, t, v.r); }); });
    changed();                                               /* the strip and the TIME page show it */
  });
  if (typeof TF !== 'undefined' && TF.paintPads) changeCbs.push(TF.paintPads);       /* its SAMPLER lanes show which pads are filled */
  /* Where a loop is in its round at t: beats when it goes with the master, and seconds of the sound. */
  function place(v, t) {
    var q = v.plan, u;
    if (!q) return { beats: null, sec: (v.run + played(v, v.tq, t)) % v.len };
    u = ((v.map.beat(t) - v.b0) % q.turn + q.turn) % q.turn;       /* b0 may be still to come: see round() */
    return { beats: q.warp ? u : null, sec: u * 60 / q.bpm * (q.tape ? v.r : 1) };
  }
  /* A running loop takes up a new shape (WARP, FIT, SPEED, another S, E or tempo) without starting over:
     it keeps its place in the bar if it had one, else its place in the sound. The new one is made a moment
     ahead: begun late, it would be off the beat until the loop comes round. */
  var JOIN = 0.02;
  function again(v) {
    var o = { vol: v.vol, tune: v.tune, by: v.by }, off = v.off != null ? beat.time(v.off) : v.relAt, at = now() + JOIN;
    if (unborn(v)) { at = v.at; undo(v); }                   /* not begun: it is made anew, for the same moment */
    if (at !== v.at || v.joins) o.was = v;
    start(v.pad, at, off, o);
  }

  function start(pad, t, tOff, o) {
    var buf = buffers[pad], p = state.pads[pad];
    if (!buf) return;                                        /* cleared while the context was waking */
    var c = AC, t0 = c.currentTime, at = t == null || t < t0 ? t0 : t, was = o.was ? place(o.was, at) : null;
    var latch = p.loop && !p.hold && tOff == null;
    if (latch && !was) {                                     /* a latched loop: the next tap stops it and starts nothing */
      var on = voices[pad].filter(function (x) { return x.latch && x.until > at && x.shut > at; });   /* also one that a queued hit is about to cut */
      if (on.length) { on.forEach(function (x) { end(x, at, CUT); }); return; }
    }
    var st = strip(pad);
    if (!sounding()) settle();                               /* the bus was silent: no glide may be left over on it */
    if (!voices[pad].length) applyStrip(pad, true);          /* nothing of this pad is sounding: no glide may be left over */
    var next = Infinity;                                     /* a pad is one voice: this hit ends the last one, and a later one that is queued will end this */
    voices[pad].slice().forEach(function (x) { if (x.at > at) next = Math.min(next, x.at); else end(x, at, CUT); });
    var vg = c.createGain(), g = vg.gain, sp = span(buf, p), dur = sp.e - sp.s;
    vg.connect(st.lp);

    /* pitch: the rate, and the glide into it from BEND semitones away */
    var tune = o.tune || 0, r = pitchOf(pad, tune), r0 = was ? r : r * Math.pow(2, p.bend / 12), tau = SMPC.bendMs(p.bendT) / 3000;
    var plan = planOf(pad, r, r0), src = plan ? c.createConstantSource() : c.createBufferSource();
    var v = { pad: pad, src: src, vg: vg, at: at, until: Infinity, cap: Infinity, shut: Infinity, out: Infinity, by: o.by || null, lit: false, dead: false, loop: p.loop,
              hold: p.hold, latch: latch, rev: p.rev, tune: tune, vol: o.vol, joins: !!was, off: null, relAt: null, r: r, r0: r0, tau: tau,
              plan: plan, live: [], last: null, done: false, i: 0, turns: 0, hot: at === t0 && !was,   /* a row of pieces: what has been started */
              run: was ? Math.max(0, was.sec % dur) : 0, tq: at, len: dur };                     /* one source: how far it had got at tq */

    /* how long it sounds: a loop until it is stopped, anything else until E */
    var fin = at + SMPC.lasts(dur, r, r0, tau), per = plan && plan.tape ? r : 1;
    if (plan) {
      v.map = plan.warp ? beat : SMPC.tempoMap(0.6 * speedOf(p));                   /* SPEED: seconds of the sound as beats, 60 bpm at 100 % */
      v.b0 = v.map.beat(at);
      if (was) v.b0 -= !plan.warp ? was.sec % dur / per : was.beats != null ? was.beats : SMPC.beatOf(was.sec, p.bpm) / per;
      fin = v.map.time(v.b0 + (plan.warp ? SMPC.beatOf(dur, p.bpm) : dur) / per);
    }
    if (p.loop) fin = Infinity;
    /* the fade into E: 5 ms, or earlier when the length is only an estimate (the browser applies a
       gliding rate block by block). Never more than the last quarter of a very short sound. */
    var guard = Math.min(r0 !== r ? 0.013 : 0.005, (fin - at) / 4);
    var level = v2g(o.vol == null ? 100 : o.vol), att = was ? FADE : SMPC.attMs(p.att) / 1000, dec = SMPC.decMs(p.dec) / 1000;

    /* amp: fade in, then (a one-shot only) fade out; whatever happens, never end on a click */
    var top = at + att, peak = level, stopAt = null;
    if (top > fin - guard) { top = fin - guard; peak = level * (top - at) / att; }   /* shorter than its own attack */
    if (att > 0) { g.value = 0; g.setValueAtTime(0, at); g.linearRampToValueAtTime(peak, top); } else g.value = level;
    if (!p.hold && !p.loop && isFinite(dec)) {
      g.setTargetAtTime(0, top, dec / 3);
      if (top + dec * 2 < fin) { fin = top + dec * 2; stopAt = fin; }               /* silent long before E: stop there */
    }

    if (plan) {
      /* Nothing passes through the voice between two pieces, and Chrome leaves the timeline of such a node
         standing: the envelope would wait out every gap. A constant far below hearing keeps it running,
         and is what ends the voice. */
      src.offset.value = 1e-6; src.connect(vg); src.start(at);
      if (stopAt != null) v.until = v.cap = stopAt;
    } else {
      if (p.rev) { if (!revs[pad]) makeRev(pad); buf = revs[pad]; }
      var from = p.rev ? 0 : sp.s;
      src.buffer = buf; src.connect(vg);
      src.playbackRate.value = r0;
      if (r0 !== r) src.playbackRate.setTargetAtTime(r, at, tau);
      if (fin < Infinity && stopAt == null) { v.out = fin - guard; g.setTargetAtTime(0, v.out, CUT.tc); }
      if (p.loop) {
        src.loop = true;
        if (!p.rev) { src.loopStart = sp.s; src.loopEnd = sp.e; }                  /* the reversed copy IS S..E: it loops whole */
        src.start(at, from + v.run);
      } else src.start(at, from, dur);
      v.until = fin;
      if (api._onSlice) api._onSlice(pad, 0, at);
    }
    if (stopAt != null) src.stop(stopAt);
    src.onended = function () { drop(v); };
    voices[pad].push(v);
    queueLight(v);
    if ((p.hold || p.loop) && tOff != null) { v.off = beat.beat(Math.max(tOff, at)); due(v, t0); }
    if (next < Infinity) end(v, next, CUT);
    if (plan) advance(v, was ? at : t0);
    if (plan || v.off != null) wind();
    if (api._onPlay && !was) api._onPlay(pad, at);
  }
  /* t: a context time, or null for now.
     tOff: when to let go, for a HOLD or LOOP pad (TRACKER's note length); a one-shot ignores it.
     o: { vol: 0..100, tune: semitones, by: who it is from, for stopBy; a finger gives none }, all optional. */
  function play(pad, t, tOff, o) {
    if (!(pad >= 0 && pad < N) || !buffers[pad]) return;
    if (led()) return;                                       /* its TRACKER runs on the master's patterns; the sampler is not mirrored */
    o = o || {};
    var c = getAC();
    /* A hit for a given time keeps it: the clock it is given in stands still until the audio is back. */
    if (c.state === 'running' || t != null) { start(pad, t, tOff, o); return; }
    /* The phone took the context away (a call, the lock button, another app). getAC only asks for
       it back; wait until it IS back, then sound the hit. One waiting hit per pad is enough. */
    if (waking[pad]) return;
    waking[pad] = 1;
    c.resume().then(function () {
      var letGo = waking[pad] === 2;
      waking[pad] = 0;
      if (letGo && state.pads[pad].hold) return;             /* held and let go before the audio came back: nothing to play */
      if (running(pad).some(function (v) { return v.latch; })) return;       /* the loop the phone had silenced goes on: that is what this tap was for */
      start(pad, null, tOff, o);
    }, function () { waking[pad] = 0; });
  }
  /* The finger lifted. Only HOLD voices listen: a one-shot plays out, and a latched loop waits
     for its next tap. One that TRACKER has started since is TRACKER's to end. */
  function release(pad, t) {
    if (!(pad >= 0 && pad < N)) return;
    if (waking[pad]) waking[pad] = 2;
    var at = Math.max(t == null ? 0 : t, now());
    voices[pad].forEach(function (v) { if (v.hold && !v.by) rel(v, at); });
  }
  /* Whatever was started with this tag stops: what was only queued is never heard, a one-shot is cut, as a
     drum is, and a HOLD or LOOP pad is let go, unless `cut`. */
  function stopBy(tag, cut) {
    var t = now();
    voices.forEach(function (a) { a.slice().forEach(function (v) {
      if (v.by !== tag) return;
      v.off = null;
      if (cut || unborn(v) || !(v.hold || v.loop)) end(v, t, CUT); else rel(v, t);
    }); });
  }
  function stopAll() {
    stopAudition();
    if (!nodes) return;
    var t = now();
    for (var i = 0; i < N; i++) voices[i].slice().forEach(function (v) { end(v, t, STOP); });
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
    for (var i = 0; i < N; i++) if (i !== without) { count(buffers[i]); count(revs[i]); count(copies[i] && copies[i].buf); }    /* a REV pad holds its reversed copy too, a SMOOTH one its stretched copy */
    return n;
  }
  function used(id, except) { for (var i = 0; i < N; i++) if (i !== except && state.pads[i].id === id) return true; return false; }
  function forget(id, except) { return id && !used(id, except) ? SMPS.delAudio(id).catch(noop) : Promise.resolve(); }
  /* A recording is deleted only once the settings that no longer name it are written: a page that is closed
     in between must not come back to a pad whose sound is gone. */
  function giveUp(old, pad) { save(); return SMPS.flush() ? forget(old, pad) : Promise.resolve(); }
  function newId() { return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  /* ── pads ── */
  /* The whole buffer becomes the pad (the caller cuts S..E first), so s = 0 and e = its length.
     Nothing about the pad changes until the audio is safely stored, and the settings that name it. */
  function savePad(pad, buffer, meta) {
    meta = meta || {};
    if (buffer.duration > SMPC.LIM.pad + 1e-6) return Promise.resolve({ ok: false, why: 'long' });
    if (mem(pad) + bytesOf(buffer) > SMPC.LIM.mem) return Promise.resolve({ ok: false, why: 'mem' });
    var id = newId(), pcm = [];
    for (var c = 0; c < buffer.numberOfChannels; c++) pcm.push(SMPC.toPcm16(buffer.getChannelData(c)));
    return SMPS.putAudio(id, { sr: buffer.sampleRate, ch: buffer.numberOfChannels, pcm: pcm }).then(function () {
      var was = state.pads[pad], p = SMPC.pad(), m = {};
      for (var k in meta) if (k !== 'name') m[k] = meta[k];
      p.id = id; p.name = String(meta.name || '').slice(0, 24); p.s = 0; p.e = buffer.duration; p.meta = m;
      state.pads[pad] = SMPC.normPad(p); save();
      if (!SMPS.flush()) { state.pads[pad] = was; save(); return forget(id).then(function () { return { ok: false, why: 'store' }; }); }
      silence(pad);
      buffers[pad] = buffer; revs[pad] = null; onsets[pad] = null; slices[pad] = null;
      applyStrip(pad, true);                                  /* the new sound starts flat, not with the old pad's TONE and VOL */
      known(pad);
      forget(was.id, pad);
      SMPS.persist();
      changed();
      hear(buffer);
      return { ok: true };
    }, function () { return { ok: false, why: 'store' }; });
  }
  function clearPad(pad) {
    var old = state.pads[pad].id;
    silence(pad);
    state.pads[pad] = SMPC.pad(); buffers[pad] = null; revs[pad] = null; onsets[pad] = null; slices[pad] = null; known(pad);
    applyStrip(pad, true);
    changed();
    return giveUp(old, pad);
  }
  function copyPad(from, to) {
    if (from === to || !buffers[from]) return Promise.resolve();
    var old = state.pads[to].id;
    silence(to);
    state.pads[to] = SMPC.normPad(JSON.parse(JSON.stringify(state.pads[from])));
    buffers[to] = buffers[from]; revs[to] = revs[from]; onsets[to] = onsets[from]; slices[to] = slices[from]; copies[to] = copies[from];
    applyStrip(to, true);
    changed(0);
    return giveUp(old, to);
  }
  /* Write one field of a pad: normalised, applied to what is sounding, saved.
     Returns { ok: true }, or { ok: false, why: 'mem' } when REV's or SMOOTH's copy would not fit (nothing changes). */
  function set(pad, key, value) {
    var p = state.pads[pad], b = buffers[pad], next = {}, k;
    for (k in p) next[k] = p[k];
    next[key] = value;
    next = SMPC.normPad(next);
    /* WARP brings BEATS with it, once: after that, or once FIT has been picked by hand, FIT is the owner's */
    if (next.warp && !p.warp) { if (next.fit === 'tape' && !next.warpedOnce) next.fit = 'beats'; next.warpedOnce = true; }
    if (key === 'fit') next.warpedOnce = true;
    if (b) {                                                 /* S and E stay inside the sound, 10 ms apart at least */
      next.e = Math.max(0.01, Math.min(next.e > 0 ? next.e : b.duration, b.duration));
      next.s = Math.max(0, Math.min(next.s, next.e - 0.01));
    }
    var moved = next.s !== p.s || next.e !== p.e, mode = next.hold !== p.hold || next.loop !== p.loop, shape = moved || next.warp !== p.warp || next.fit !== p.fit;
    if (b && next.rev && !p.rev) {
      var sp = span(b, next);
      if (mem() + SMPC.memBytes(Math.round((sp.e - sp.s) * b.sampleRate), b.numberOfChannels) > SMPC.LIM.mem) return { ok: false, why: 'mem' };
    }
    var copy = next.fit !== p.fit && copyFor(pad, next);
    if (copy && !roomFor(pad, copy)) return { ok: false, why: 'mem' };
    for (k in next) p[k] = next[k];
    if (b && moved && onsets[pad]) { judge(pad); carve(pad); }
    if (!p.rev) revs[pad] = null;
    else if (b && (!revs[pad] || moved)) makeRev(pad);
    if (key === 'vol' || key === 'tone') applyStrip(pad);
    var t = now(), tuned = key === 'pitch' || key === 'fine';
    if (mode || shape || tuned || key === 'speed') running(pad).forEach(function (v) {   /* only a loop, which would otherwise go on as it was */
      var r = pitchOf(pad, v.tune), q = v.plan;
      if (unborn(v)) { again(v); return; }
      if (mode) { end(v, t, CUT); return; }                  /* HOLD or LOOP changed under it: nothing is left that would stop it */
      if (q ? shape : planOf(pad, r, r)) { again(v); return; }
      if (q) {
        if (tuned) { if (r !== v.r) { follow(v, t, r); if (q.tape) round(v, t, p); } }
        else if (!q.warp) { v.map.from(t + 0.1, 0.6 * speedOf(p)); if (q.tape) follow(v, t + 0.1, r); }
        return;
      }
      if (moved && !v.rev) { v.src.loopStart = p.s; v.src.loopEnd = p.e; v.len = p.e - p.s; }
      if (tuned) { v.run += played(v, v.tq, t); v.tq = t; v.r0 *= r / v.r; v.r = r; v.src.playbackRate.setTargetAtTime(r, t, 0.01); }
    });
    save(); changed(typeof value === 'boolean' || key === 'fit' ? 0 : REST);
    return { ok: true };
  }

  /* ── the kit as one file ──
     Every pad with its sound, the bus and the ratio filter (SMPC.packKit). One sound at a time, with a
     breath before each: a full kit is 120 MB of floats, and TRACKER's clock must not wait for all of it. */
  function backup() {
    var shot = SMPC.normalize(SMPC.serialize(state)), ids = [], sounds = [], done = [];
    shot.bus.vol = busVol();
    shot.pads.forEach(function (p, i) { if (buffers[i] && ids.indexOf(p.id) < 0) { ids.push(p.id); sounds.push(buffers[i]); } });
    return ids.reduce(function (line, id, k) {
      return line.then(function () { return new Promise(function (f) { setTimeout(f, 0); }); }).then(function () {
        for (var b = sounds[k], pcm = [], c = 0; c < b.numberOfChannels; c++) pcm.push(SMPC.toPcm16(b.getChannelData(c)));
        done.push({ id: id, sr: b.sampleRate, ch: b.numberOfChannels, pcm: pcm });
      });
    }, Promise.resolve()).then(function () { return new Blob([SMPC.packKit(shot, done)], { type: 'application/octet-stream' }); });
  }
  /* What these pads would hold in memory, counted as mem() counts the ones that are here. */
  function weigh(pads, sounds) {
    var n = 0, turned = [];
    sounds.forEach(function (s) {
      var frames = s.pcm[0].length;
      n += SMPC.memBytes(frames, s.ch);
      pads.forEach(function (p) {
        var sp = p.id === s.id && p.rev ? span({ duration: frames / s.sr }, p) : null, key = sp && [s.id, sp.s, sp.e].join();
        if (sp && turned.indexOf(key) < 0) { turned.push(key); n += SMPC.memBytes(Math.round((sp.e - sp.s) * s.sr), s.ch); }
      });
    });
    return n;
  }
  /* The kit in such a file takes the place of the one that is here. That one is not touched until the new
     one has been read, weighed and stored whole, sounds (under ids of their own) and settings; its audio
     goes last, so there is no moment at which a closed page would lose both. */
  function restore(bytes) {
    var kit, sounds, k = 0;
    function discard(ids) { return Promise.all(ids.map(function (id) { return id ? SMPS.delAudio(id).catch(noop) : null; })); }
    function no(why) { return discard(sounds ? sounds.map(function (s) { return s.as; }) : []).then(function () { return { ok: false, why: why }; }); }
    function next() {
      var s = sounds[k++];
      if (!s) return swap();
      try { s.buffer = bufferFrom(s); } catch (e) { return no('file'); }
      s.as = newId();
      return SMPS.putAudio(s.as, s).then(function () { s.pcm = null; return next(); }, function () { return no('store'); });
    }
    function swap() {
      var was = state, old = state.pads.map(function (p) { return p.id; });
      var own = kit.state.pads.map(function (p) { var s = sounds.filter(function (x) { return x.id === p.id; })[0]; p.id = s ? s.as : null; return s; });
      state = kit.state; SMPS.saveState(state);
      if (!SMPS.flush()) { state = was; save(); return no('store'); }
      for (var i = 0; i < N; i++) {
        silence(i);
        buffers[i] = own[i] ? own[i].buffer : null; revs[i] = onsets[i] = slices[i] = null;
        applyStrip(i, true);
      }
      missing.length = unread.length = 0;
      setBus('vol', state.bus.vol);                            /* the mixer's fader goes with it, and the EQ is put on the bus */
      ratioBuild(rfFund);
      moveIn();
      SMPS.persist();
      return discard(old.filter(function (id) { return !used(id); })).then(function () { return { ok: true }; });
    }
    try { kit = SMPC.unpackKit(bytes); } catch (e) { return no('file'); }
    sounds = kit.samples.filter(function (s) { return kit.state.pads.some(function (p) { return p.id === s.id; }); });
    return weigh(kit.state.pads, sounds) > SMPC.LIM.mem ? no('mem') : next();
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
  var rec = null, recMod = null, recCode = '', recTries = 0, recCbs = [], recWatch = false;
  /* The worklet's code comes along with the page: the first REC may be an hour later, with the server asleep or
     the phone offline. Where it did not come, or would not load, it is asked for then, under a new address
     every time, because Chrome does not ask again for one that has failed. */
  if (typeof fetch === 'function') fetch('worklets/rec.js').then(function (r) { return r.ok ? r.text() : ''; }).then(function (s) { recCode = s; }, noop);
  function recLoad(c) {
    return c.audioWorklet.addModule(recCode ? URL.createObjectURL(new Blob([recCode], { type: 'text/javascript' })) : 'worklets/rec.js?' + ++recTries);
  }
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
    try { mod = recMod || (recMod = recLoad(c)); wake = c.state === 'running' ? null : c.resume(); }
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
      recMod = null; recCode = '';                             /* a failed load is tried again next time, from the server */
      if (rec === r) recEnd(true);
      return false;
    })]);
  }
  function recStop() { var r = rec; if (!r) return Promise.resolve(null); recEnd(); return r.result; }

  api = {
    get state() { return state; },
    get _nodes() { return nodes; },
    buffers: buffers, ready: ready, missing: missing, unread: unread, taken: taken, reread: reread,
    onsets: onsets, slices: slices, study: study, analyse: analyse, listening: listening, setBpm: setBpm,
    play: play, release: release, stopAll: stopAll, stopBy: stopBy, audition: audition,
    savePad: savePad, clearPad: clearPad, copyPad: copyPad, set: set, setBus: setBus, setRatio: setRatio, ratioBuild: ratioBuild,
    save: save, backup: backup, restore: restore,
    /* can this phone do it; is the copy a pad should have still to come; is there no room for it; have it made (its buffer, or null) */
    smooth: {
      get ready() { return able; },
      busy: function (pad) { var w = copyFor(pad, state.pads[pad]); return !!w && !asks[pad].full && !same(w, copies[pad]); },
      full: function (pad) { return !!asks[pad].full; },
      render: render
    },
    onHeard: function (cb) { heardCbs.push(cb); },
    lit: function (pad) { return litN[pad] > 0; },           /* is it heard right now */
    onChange: function (cb) { changeCbs.push(cb); },
    mem: function () { return mem(); },
    _rev: function (pad) { return revs[pad] || null; },
    _smoothBuf: function (pad) { return copies[pad] ? copies[pad].buf : null; },
    _voices: function (pad) { var t = now(); return voices[pad].filter(function (v) { return !v.dead && v.until > t; }).length; },
    _onPlay: null,
    /* tests: cb(pad, which piece, its time) for every piece started; the rate the pad's next source would get; is the clock running */
    _onSlice: null, _rateOf: rateOf, get _ticking() { return ticking; },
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
