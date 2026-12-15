// MATHS noise modulation in a real browser: NOISE's signal frequency-modulates the MATHS oscillators.
//   node test/maths/noise-mod.mjs      (MNM_SHOW=1 prints the measured numbers)
import { rig } from '../link/rig.mjs';
import { run, sleep, HELPERS } from '../sampler/helpers.mjs';

const { startServer, openBrowser, page, ok, until, finish } = rig({ port: 3086, debugPort: 9400 });
const yes = (label, v) => ok(label, v === true, v);
const dB = (a, b) => 20 * Math.log10(a / b);
/* the share of the power at a node that lies within 1.5 % of f: 1 for a clean tone, small for noise */
const TONAL = `window.__tonal = async function (node, f, frames) {
  var an = AC.createAnalyser(); an.fftSize = 32768; an.smoothingTimeConstant = 0; node.connect(an);
  var buf = new Float32Array(an.frequencyBinCount), near = 0, all = 0, bw = AC.sampleRate / an.fftSize;
  await __w(750);
  for (var k = 0; k < (frames || 6); k++) {
    an.getFloatFrequencyData(buf);
    for (var i = 2; i < buf.length; i++) { var p = Math.pow(10, buf[i] / 10); all += p; if (Math.abs(i * bw - f) <= Math.max(6, f * 0.015)) near += p; }
    await __w(200);
  }
  node.disconnect(an); return near / all;
}; 1`;
/* one sine carrier at 490 Hz, level held at 100, everything else off: what is measured is that one tone */
const PATCH = `multiVolMin = 100; multiVolMax = 100; multiHarmonicIdx = 1; multiFundamental = 49;
  multiOscs.forEach(function (o, i) { o.muted = i !== 0; o.ratio = 10; o.wv = 0; o.vol = 100; o.vFrom = 100; o.vTo = 100; });`;

try {
  await startServer(); await openBrowser();
  const p = await page('/');
  await until('the code arrives', p, `typeof MNM === 'object' && typeof mathsSetNoiseMod === 'function' && typeof LINK === 'object'`);
  await p.ev(HELPERS); await p.ev(`try{dismissLanding()}catch(e){}; 1`);

  /* ── cold: a number and a fader, no sound made for it ── */
  const cold = await p.ev(`(function(){ var r = document.getElementById('multiNoiseModR'), w = r && r.parentNode, l = w && w.querySelector('.ms-label');
    var o = { zero: multiNoiseMod, main: !!(r && r.closest('#modMulti .maths-sliders')) && !r.closest('#mathsSettings'), prev: w && w.previousElementSibling.id, next: w && w.nextElementSibling.id,
      label: l && l.textContent, name: l && l.firstElementChild && l.firstElementChild.textContent, range: r && [r.min, r.max, r.value].join() };
    mathsSetNoiseMod(40); o.set = multiNoiseMod; o.thumb = r && r.value; o.read = document.getElementById('msNoiseModVal').textContent;
    mathsSetNoiseMod(250); o.hi = multiNoiseMod; mathsSetNoiseMod(-3); o.lo = multiNoiseMod;
    r.value = 45; r.dispatchEvent(new Event('input')); o.typed = multiNoiseMod; o.typedRead = document.getElementById('msNoiseModVal').textContent;
    o.ac = !AC; o.noise = !nMGain; o.on = MNM._.on(); o.row = LINK._.rows.filter(function (x) { return x.id === 'mu.nm'; }).length;
    mathsSetNoiseMod(0); return o; })()`);
  ok('a fader called NOISE modulation sits on the MATHS panel itself, under pulse and over fm depth, 0 to 100, at 0', cold && cold.zero === 0 && cold.main === true && cold.prev === 'muVsPanel' && cold.next === 'msMasterWrap' &&
    cold.label === 'NOISE modulation' && cold.name === 'NOISE' && cold.range === '0,100,0', cold);
  /* the footer grew by a row: on the smallest phone the grid above it gives way, and nothing has to scroll */
  const sm = await page('/', { width: 375, height: 553 });
  await until('small phone: the code arrives', sm, `typeof MNM === 'object' && typeof switchTab === 'function'`);
  await sm.ev(`try{dismissLanding()}catch(e){}; switchTab('multi'); 1`); await sleep(300);
  const fit = await sm.ev(`(function(){ var rs = ['muVsStrip', 'msNoiseModWrap', 'msMasterWrap', 'msVolumeWrap'].map(function (id) { return document.getElementById(id).getBoundingClientRect(); });
    var hs = [].slice.call(document.querySelectorAll('#modMulti .maths-cell')).map(function (c) { return c.getBoundingClientRect().height; }), col = document.getElementById('muCol');
    return { order: rs.every(function (r, i) { return i === 0 || r.top >= rs[i - 1].bottom - 1; }), bottom: Math.round(rs[3].bottom), view: innerHeight, cells: hs.length, minCell: Math.round(Math.min.apply(null, hs)), scroll: col.scrollHeight - col.clientHeight }; })()`);
  ok('375 x 553: pulse, NOISE modulation, fm depth and volume stack without overlap, all on screen, and the operator cells keep their 36 px', fit.order === true && fit.bottom <= fit.view && fit.cells > 0 && fit.minCell >= 36 && fit.scroll <= 1, fit);
  ok('it moves the number, the thumb and the readout, and stays inside its range', cold.set === 40 && cold.thumb === '40' && cold.read === '40' && cold.hi === 100 && cold.lo === 0 && cold.typed === 45 && cold.typedRead === '45', cold);
  ok('with MATHS stopped it wakes nothing: no audio context, no NOISE graph, not engaged', cold.ac === true && cold.noise === true && cold.on === false, cold);
  ok('LINK carries it as one row', cold.row === 1, cold);

  /* a real touch lets audio start; then wait until the clock moves (an output device can take its time) */
  await p.tap('.tab[data-tab="multi"]');
  for (let i = 0; i < 80; i++) { if ((await p.ev(`(function(){ var c = getAC(); if (c.state !== 'running') c.resume(); return c.state === 'running' && c.currentTime > 0.05; })()`)) === true) break; await sleep(100); }
  await p.ev(TONAL);

  /* ── the walk: one tone, the fader up in steps, NOISE stopped ── */
  const w = await run(p, `var w = __w, o = {}, mt, nt = function () { return FX.ports('noise').tap; }, car = multiOscs[0], G = function () { return MNM._.g(); };
    function mute() { return typeof nsRunMute !== 'undefined' && nsRunMute ? nsRunMute.gain.value : 1; }
    ${PATCH}
    multiToggle(); mt = FX.ports('multi').tap; await w(500);
    /* a loaded machine can take seconds to let the first sound through: wait for the tone itself, not for a pause */
    for (var tries = 0; tries < 40 && (await __peak(mt, 150)) < 0.2; tries++) await w(100);
    await w(300);
    o.f = car.freq; o.at0 = [MNM._.on(), !nMGain, multiOscs.every(function (x) { return !x.nm; })].join();
    o.rms0 = await __rms(mt, 500); o.pk0 = await __peak(mt, 300); o.t0 = await __tonal(mt, 490);
    mathsSetNoiseMod(40); await w(600);
    o.on40 = MNM._.on(); o.shadow40 = G().shadow.length; o.mute40 = mute(); o.nOn40 = nOn; o.lit40 = document.getElementById('nPB').classList.contains('on');
    o.noisePeak = await __peak(nt(), 200); o.wired = multiOscs.filter(function (x) { return x.osc; }).every(function (x) { return !!x.nm; });
    o.dev40 = [car.nm.gain.value, MNM.dev(40, car.freq, AC.sampleRate)]; o.lvl = G().lvl.gain.value; o.modRms = await __rms(G().out, 400);
    o.t40 = await __tonal(mt, 490); o.rms40 = await __rms(mt, 500);
    mathsSetNoiseMod(70); await w(600); o.t70 = await __tonal(mt, 490);
    mathsSetNoiseMod(100); await w(600); o.t100 = await __tonal(mt, 490); o.rms100 = await __rms(mt, 500); o.pk100 = await __peak(mt, 600);
    o.dev100 = [car.nm.gain.value, MNM.dev(100, car.freq, AC.sampleRate)];
    /* NOISE by hand takes over, and hands back */
    toggleNoise(); await w(400); o.shadowOn = G().shadow.length; o.muteOn = mute(); o.noiseHeard = await __peak(nt(), 200); o.nOnOn = nOn; o.tOn = await __tonal(mt, 490, 3);
    toggleNoise(); await w(400); o.shadowBack = G().shadow.length; o.muteBack = mute(); o.nOnBack = nOn;
    /* the silent run follows NOISE's band faders: all down, and the tone is clean again */
    var was = nSl.slice(), i; for (i = 0; i < nSl.length; i++) nSl[i] = 0; await w(900); o.tDead = await __tonal(mt, 490, 3);
    for (i = 0; i < nSl.length; i++) nSl[i] = was[i]; await w(900); o.tAgain = await __tonal(mt, 490, 3);
    /* a new operator is taken in; a removed one is let go */
    var op = __fmTest.add(null); await w(400); o.added = !!op.nm && Math.abs(op.nm.gain.value - MNM.dev(100, op.freq, AC.sampleRate)) < 0.02 * MNM.dev(100, op.freq, AC.sampleRate);
    __fmTest.remove(multiOscs.indexOf(op)); o.removed = op.nm === null;
    /* stopping MATHS lets NOISE go, whatever the fader says; starting it takes NOISE up again */
    multiToggle(); await w(500); o.stopOn = MNM._.on(); o.stopShadow = G().shadow.length; o.stopMute = mute(); o.stopVal = multiNoiseMod;
    multiToggle(); await w(500); o.againOn = MNM._.on(); o.againShadow = G().shadow.length; o.tPlay = await __tonal(mt, 490, 3);
    /* back at 0: let go, and the tone is what it was */
    mathsSetNoiseMod(0); await w(600); o.endOn = MNM._.on(); o.endShadow = G().shadow.length; o.endMute = mute(); o.endDev = car.nm.gain.value;
    o.tEnd = await __tonal(mt, 490); o.rmsEnd = await __rms(mt, 500);
    return o;`, 70000);
  if (process.env.MNM_SHOW) console.log('noise modulation', JSON.stringify(w));
  ok('at 0 nothing is taken from NOISE: not engaged, no NOISE graph, no operator wired, a clean tone', w.at0 === 'false,true,true' && w.t0 > 0.95 && w.rms0 > 0.02, w);
  ok('above 0 with NOISE stopped, NOISE runs silently: ten sources, its channel shut, its button unlit', w.on40 === true && w.shadow40 === 10 && w.mute40 === 0 && w.nOn40 === false && w.lit40 === false && w.noisePeak < 0.001, w);
  ok('every operator is wired, and thrown as far as the fader says', w.wired === true && Math.abs(w.dev40[0] - w.dev40[1]) < 0.02 * w.dev40[1] && Math.abs(w.dev100[0] - w.dev100[1]) < 0.02 * w.dev100[1], [w.dev40, w.dev100]);
  ok('the modulator is levelled to about unit RMS whatever NOISE\'s bands are', w.lvl > 1 && w.lvl <= 100 && w.modRms > 0.6 && w.modRms < 1.3, [w.lvl, w.modRms]);
  ok('more fader, less tone: at 40 most of it is still the tone, at 70 little, at 100 none', w.t0 > w.t40 && w.t40 > w.t70 && w.t70 > w.t100 && w.t40 > 0.4 && w.t40 < 0.9 && w.t70 < 0.2 && w.t100 < 0.05, [w.t0, w.t40, w.t70, w.t100]);
  ok('the level holds at 40, gives way by no more than 4 dB at 100, and the peak never passes full scale', Math.abs(dB(w.rms40, w.rms0)) < 1 && dB(w.rms100, w.rms0) < 0.5 && dB(w.rms100, w.rms0) > -4 && w.pk100 < 1, [dB(w.rms40, w.rms0), dB(w.rms100, w.rms0), w.pk0, w.pk100]);
  ok('starting NOISE by hand takes over: no silent run, channel open, NOISE heard, MATHS still modulated', w.shadowOn === 0 && w.muteOn > 0.99 && w.noiseHeard > 0.01 && w.nOnOn === true && w.tOn < 0.3, w);
  ok('stopping NOISE hands back to the silent run', w.shadowBack === 10 && w.muteBack === 0 && w.nOnBack === false, w);
  ok('the silent run follows NOISE\'s band faders: all down is a clean tone, and back up it is noise again', w.tDead > 0.9 && w.tAgain < 0.3, [w.tDead, w.tAgain]);
  ok('an operator added while it runs is modulated too, and a removed one is let go', w.added === true && w.removed === true, w);
  ok('stopping MATHS lets NOISE go and keeps the fader; starting MATHS takes it up again', w.stopOn === false && w.stopShadow === 0 && w.stopMute === 1 && w.stopVal === 100 && w.againOn === true && w.againShadow === 10 && w.tPlay < 0.3, w);
  ok('back at 0 everything is let go and the tone is as it was', w.endOn === false && w.endShadow === 0 && w.endMute === 1 && Math.abs(w.endDev) < 0.5 && w.tEnd > 0.95 && Math.abs(dB(w.rmsEnd, w.rms0)) < 0.3, w);

  /* ── kept with the rest of MATHS: archives, and a slave's copy ── */
  const keep = await run(p, `var o = {}; mathsSetNoiseMod(35); var a = captureState(); o.cap = a.mnm;
    var b = JSON.parse(JSON.stringify(a)); b.mnm = 20; restoreState(b); o.back = multiNoiseMod; o.thumb = document.getElementById('multiNoiseModR').value; o.read = document.getElementById('msNoiseModVal').textContent;
    await __w(400); o.on = MNM._.on(); o.playing = multiPlaying;
    delete b.mnm; restoreState(b); o.old = multiNoiseMod;
    var row = LINK._.rows.filter(function (x) { return x.id === 'mu.nm'; })[0]; row.set(70); o.row = [row.get(), multiNoiseMod].join(); mathsSetNoiseMod(0); return o;`);
  ok('an archive carries it, and one from before it loads as 0', keep.cap === 35 && keep.back === 20 && keep.thumb === '20' && keep.read === '20' && keep.old === 0, keep);
  ok('a load stops MATHS, so NOISE is let go', keep.playing === false && keep.on === false, keep);
  ok('the LINK row sets and reads the same number', keep.row === '70,70', keep);
  ok('no page errors', p.errors.length === 0, p.errors);
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
