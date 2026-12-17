// SAMPLER storage and sound in a real browser: IndexedDB and settings, the engine's voices and bus.
//   node test/sampler/audio.mjs
// The switch lives in localStorage, which every page of this test browser shares: `off` is opened
// first, before any page sets the switch, and is never reloaded.
import { rig } from '../link/rig.mjs';
import { run, sleep, HELPERS } from './helpers.mjs';

const { startServer, openBrowser, page, ok, until, finish } = rig({ port: 3083, debugPort: 9397 });
/* For a check whose result is a plain yes/no: only a real `true` passes (a page error comes back as an object). */
const yes = (label, v) => ok(label, v === true, v);

try {
  await startServer(); await openBrowser();
  const off = await page('/');
  const p = await page('/?sampler=on');
  /* the sampler's scripts arrive after the page's own; wait for the last one, then add the fixtures */
  const ready = async (label) => { await until(label, p, `typeof SMPUI === 'object' && typeof SMPS === 'object' && typeof SMP === 'object'`); await p.ev(HELPERS); };
  await ready('the sampler code arrives');

  /* ── storage ── */
  const st = await run(p, `
    var pcm = [Int16Array.of(1, -2, 32767), Int16Array.of(4, 5, -32768)];
    await SMPS.putAudio('t1', { sr: 44100, ch: 2, pcm: pcm });
    var r = await SMPS.getAudio('t1'), ids = await SMPS.ids();
    var s = SMPS.loadState(); s.sel = 7; s.pads[2].name = 'kick'; SMPS.saveState(s);
    var early = localStorage.getItem('psm_'); await new Promise(function(f){ setTimeout(f, 400); });
    return { sr: r.sr, ch: r.ch, a: Array.from(r.pcm[0]), b: Array.from(r.pcm[1]), ids: ids, early: early, late: JSON.parse(localStorage.getItem('psm_')).sel, none: await SMPS.getAudio('nope') };`);
  ok('audio record round-trips', st.sr === 44100 && st.ch === 2 && st.a.join() === '1,-2,32767' && st.b.join() === '4,5,-32768' && st.ids.includes('t1') && st.none === null, st);
  ok('settings are written 300 ms after the last edit, not before', st.early === null && st.late === 7, st);
  await p.load('/'); await ready('and again after a reload');
  yes('both survive a reload', await run(p, `var s = SMPS.loadState(); return s.sel === 7 && s.pads[2].name === 'kick' && (await SMPS.getAudio('t1')).pcm[1][2] === -32768;`));
  yes('delete removes it', await run(p, `await SMPS.delAudio('t1'); return (await SMPS.getAudio('t1')) === null;`));
  yes('storage answers whether it is kept, or that it cannot say', await run(p, `var v = await SMPS.persisted(); return v === true || v === false || v === null;`));

  /* ── the engine: one-shot voices, save and load ── */
  yes('boot loads pads without touching the audio context', await run(p, `await SMP.ready; return !AC;`));
  /* hits are found in a Worker. The first listen of all is made to fail, as it would on a phone that has gone offline. */
  const hk = await run(p, `var W = window.Worker, o = {}; window.Worker = function () { return new W('js/nothing-here.js'); };
    await SMP.savePad(10, __clicks(120, 8, 44100), { name: 'clk' }); o.early = SMP.onsets[10]; o.deaf = await __till(function () { return !!SMP.onsets[10]; }); o.n = SMP.onsets[10] && SMP.onsets[10].length; window.Worker = W;
    var st = __clicks(120, 4, 44100), two = new AudioBuffer({ length: st.length, numberOfChannels: 2, sampleRate: 44100 }); two.getChannelData(1).set(st.getChannelData(0));
    await SMP.savePad(11, two, { name: 'right' }); SMP.copyPad(11, 12); o.worker = await __till(function () { return !!SMP.onsets[11]; }); o.right = SMP.onsets[11] && SMP.onsets[11].map(function (t) { return Math.round(t * 10) / 10; }).join();
    o.copy = SMP.onsets[12] === SMP.onsets[11]; o.whole = two.getChannelData(1).length === two.length && Math.abs(two.getChannelData(1)[0] - 0.9) < 1e-6; await SMP.clearPad(11); o.clear = SMP.onsets[11] === null && !!SMP.onsets[12]; return o;`);
  ok('a saved pad is playable before its hits are known; without the Worker they are found all the same', hk.early === null && hk.deaf === true && hk.n === 8, hk);
  ok('the Worker hears both channels, a copy shares what was heard, and the sound itself is left alone', hk.worker === true && hk.right === '0,0.5,1,1.5' && hk.copy === true && hk.whole === true && hk.clear === true, hk);
  const sv = await run(p, `var r = await SMP.savePad(0, __sine(1, 440, 48000), { name: 'sine', src: 'file' }); return { ok: r.ok, cold: !AC };`);
  ok('saving a pad needs no audio context either', sv.ok === true && sv.cold === true, sv);
  /* A browser starts audio only after a real touch. Opening the tab is that touch, as it is on a phone. */
  /* Then wait until the clock really moves: how long an output device takes to start is the machine's
     business (a Bluetooth one takes over half a second), and a hit before that is not heard. */
  const unlock = async () => {
    await p.tap('.tab[data-tab="sampler"]');
    for (let i = 0; i < 80; i++) {
      if ((await p.ev(`(function(){ var c = getAC(); if (c.state !== 'running') c.resume(); return c.state === 'running' && c.currentTime > 0.05; })()`)) === true) return;
      await sleep(100);
    }
  };
  await unlock();
  const pl = await run(p, `
    SMP.play(0); await __w(250);
    var pk = await __peak(FX.ports('sampler').tap, 200), one = SMP._voices(0);
    SMP.play(0); SMP.play(0); await __w(80);
    var after = SMP._voices(0);
    SMP.stopAll(); await __w(120);
    return { pk: pk, one: one, after: after, quiet: await __peak(FX.ports('sampler').tap, 100), none: SMP._voices(0),
             pad: [SMP.state.pads[0].name, SMP.state.pads[0].s, SMP.state.pads[0].e, !!SMP.state.pads[0].id] };`);
  ok('a hit reaches the sampler FX channel', pl.pk > 0.05, pl);
  ok('the saved pad is named and spans the whole sound', pl.pad && pl.pad[0] === 'sine' && pl.pad[1] === 0 && Math.abs(pl.pad[2] - 1) < 1e-6 && pl.pad[3] === true, pl);
  ok('a pad is one voice: three hits leave one', pl.one === 1 && pl.after === 1, pl);
  ok('stop-all is silent within 120 ms', pl.quiet < 0.001 && pl.none === 0, pl);
  ok('30 s at most', (await run(p, `return (await SMP.savePad(1, __sine(31, 200, 8000), { name: 'long' })).why;`)) === 'long');
  ok('the memory cap refuses', (await run(p, `var m = SMPC.LIM.mem; SMPC.LIM.mem = 1000; var r = await SMP.savePad(1, __sine(1, 200, 48000), {}); SMPC.LIM.mem = m; return r.why;`)) === 'mem');
  yes('a save that cannot be stored leaves the pad empty', await run(p, `var real = SMPS.putAudio; SMPS.putAudio = function(){ return Promise.reject(new Error('quota')); };
    var r = await SMP.savePad(2, __sine(1, 200, 48000), {}); SMPS.putAudio = real; return r.ok === false && r.why === 'store' && SMP.state.pads[2].id === null && SMP.buffers[2] === null;`));
  yes('a hit lights the pad when it is heard, and the light goes out at its end', await run(p, `var log = []; SMP.onHeard(function(i, on){ if (i === 0) log.push(on); });
    await SMP.savePad(0, __sine(0.1, 440, 48000), { name: 'blip' }); SMP.play(0); var first = log.join(); await __w(250); return first === 'true' && log.join() === 'true,false';`));
  yes('clearing a sounding pad stops it cleanly', await run(p, `var lit = null; SMP.onHeard(function(i, on){ if (i === 0) lit = on; });
    await SMP.savePad(0, __sine(1, 440, 48000), { name: 'sine' });
    SMP.play(0); await __w(60); var was = lit; await SMP.clearPad(0); await __w(80);
    return was === true && SMP._voices(0) === 0 && lit === false && SMP.buffers[0] === null && SMP.state.pads[0].id === null;`));
  yes('a suspended context wakes on the first hit', await run(p, `await SMP.savePad(0, __sine(1, 440, 48000), { name: 'sine' }); await AC.suspend(); SMP.play(0);
    await __w(300); return AC.state === 'running' && SMP._voices(0) === 1;`));
  yes('S can never pass E, and neither leaves the sound', await run(p, `SMP.set(0, 's', 5); var a = [SMP.state.pads[0].s, SMP.state.pads[0].e]; SMP.set(0, 'e', 0.2); SMP.set(0, 's', 0.6);
    var b = [SMP.state.pads[0].s, SMP.state.pads[0].e]; SMP.set(0, 's', 0); SMP.set(0, 'e', 99);
    return a[0] <= a[1] - 0.01 + 1e-9 && b[1] === 0.2 && b[0] <= 0.19 + 1e-9 && SMP.state.pads[0].s === 0 && Math.abs(SMP.state.pads[0].e - 1) < 1e-6;`));
  const au = await run(p, `SMP.stopAll(); await __w(150); var ends = 0, tap = FX.ports('sampler').tap;
    var stop = SMP.audition(__sine(2, 300, 48000), 0.5, 1.5, function(){ ends++; }); await __w(200);
    var heard = await __peak(tap, 150); stop(); stop(); await __w(150); var quiet = await __peak(tap, 100), e1 = ends;
    SMP.audition(__sine(0.2, 300, 48000), 0, 0.2, function(){ ends++; }); await __w(500); var e2 = ends;       // runs out by itself
    SMP.audition(__sine(2, 300, 48000), 0, 2, function(){ ends++; }); await __w(150);
    SMP.audition(__sine(2, 300, 48000), 0, 2, function(){ ends++; }); await __w(150); var e3 = ends;           // a second one replaces the first
    SMP.stopAll(); await __w(200);
    return { heard: heard, quiet: quiet, e1: e1, e2: e2, e3: e3, e4: ends, after: await __peak(tap, 100) };`);
  ok('a sound not yet on a pad can be auditioned on the sampler channel, and stopped', au.heard > 0.05 && au.quiet < 0.001 && au.e1 === 1, au);
  ok('an audition tells its owner once when it ends, runs out or is replaced', au.e2 === 2 && au.e3 === 3, au);
  ok('stop-all stops an audition too', au.e4 === 4 && au.after < 0.001, au);

  /* ── modes, pitch and envelopes (pad 01 holds a 1 s sine at 440) ── */
  const md = await run(p, `var w = __w, o = {}, tap = FX.ports('sampler').tap, lit = null; SMP.onHeard(function (i, on) { if (i === 0) lit = on; });
    SMP.set(0, 'pitch', 12); SMP.play(0); await w(150); o.f12 = __freq(tap); await w(500); o.octave = SMP._voices(0); SMP.set(0, 'pitch', 0);     // 1 s an octave up lasts 0.5 s
    SMP.set(0, 'dec', 0); SMP.play(0); await w(120); o.decayed = await __peak(tap, 100); o.decVoices = SMP._voices(0); SMP.set(0, 'dec', 100);
    SMP.set(0, 'hold', true); SMP.play(0); await w(100); o.held = SMP._voices(0); SMP.release(0); await w(200); o.let = SMP._voices(0); SMP.set(0, 'hold', false);
    SMP.set(0, 'loop', true); SMP.play(0); SMP.release(0); await w(1300); o.looping = SMP._voices(0); o.loopLit = lit;                             // a lifted finger does not stop a latched loop
    SMP.play(0); await w(120); o.tapStops = SMP._voices(0); o.stopLit = lit;
    SMP.play(0); await w(80); SMP.set(0, 'loop', false); await w(120); o.offStops = SMP._voices(0); return o;`);
  ok('+12 semitones is an octave up and halves the length', Math.abs(md.f12 - 880) < 16 && md.octave === 0, md);
  ok('DECAY at its shortest is silent after 120 ms, and its voice is over', md.decayed < 0.005 && md.decVoices === 0, md);
  ok('HOLD plays while held and lets go on release', md.held === 1 && md.let === 0, md);
  ok('LOOP latches and stays lit; the next tap stops it', md.looping === 1 && md.loopLit === true && md.tapStops === 0 && md.stopLit === false, md);
  ok('switching LOOP off stops a latched loop', md.offStops === 0, md);
  const ev = await run(p, `var w = __w, o = {}, tap = FX.ports('sampler').tap;
    SMP.set(0, 'att', 50); SMP.play(0); o.early = await __peak(tap, 60); await w(260); o.full = await __peak(tap, 100); SMP.stopAll(); SMP.set(0, 'att', 0); await w(100);
    SMP.set(0, 'hold', true); SMP.set(0, 'dec', 50); SMP.play(0); await w(100); SMP.release(0); await w(120); o.tail = SMP._voices(0); o.tailPk = await __peak(tap, 40); await w(500); o.tailEnd = SMP._voices(0);
    SMP.set(0, 'dec', 100); SMP.play(0, null, AC.currentTime + 0.1); await w(300); o.offHold = SMP._voices(0); SMP.set(0, 'hold', false);
    SMP.play(0, null, AC.currentTime + 0.1); await w(300); o.offShot = SMP._voices(0); SMP.stopAll(); await w(100); return o;`);
  ok('ATTACK fades the sound in', ev.full > 0.05 && ev.early < ev.full * 0.5, ev);
  ok('with HOLD on, DECAY is the release: the sound rings on after the finger lifts, then ends', ev.tail === 1 && ev.tailPk > 0.002 && ev.tailEnd === 0, ev);
  ok('a release time given with the hit lets go of a HOLD pad by itself; a one-shot ignores it', ev.offHold === 0 && ev.offShot === 1, ev);
  yes('a HOLD loop hit while the phone had taken the audio away, and let go before it came back, is not left sounding', await run(p, `SMP.set(0, 'hold', true); SMP.set(0, 'loop', true);
    await AC.suspend(); SMP.play(0); SMP.release(0); await __w(300); var n = SMP._voices(0), st = AC.state; SMP.stopAll(); SMP.set(0, 'hold', false); SMP.set(0, 'loop', false); await __w(100);
    return st === 'running' && n === 0;`));
  const pt = await run(p, `var w = __w, o = {}, tap = FX.ports('sampler').tap;
    SMP.set(0, 'loop', true); SMP.play(0); await w(150); o.f0 = __freq(tap); SMP.set(0, 'pitch', 12); await w(150); o.f1 = __freq(tap);
    SMP.set(0, 'pitch', 0); SMP.set(0, 'fine', 50); await w(150); o.f2 = __freq(tap); SMP.set(0, 'fine', 0); SMP.play(0); await w(120); o.stopped = SMP._voices(0);
    SMP.set(0, 'bend', 12); SMP.set(0, 'bendT', 60); SMP.play(0); await w(40); o.b0 = __freq(tap); await w(700); o.b1 = __freq(tap);
    SMP.play(0); SMP.set(0, 'bend', 0); SMP.set(0, 'bendT', 30); SMP.set(0, 'loop', false); await w(100); return o;`);
  ok('PITCH and FINE move a loop that is already sounding', Math.abs(pt.f0 - 440) < 8 && Math.abs(pt.f1 - 880) < 16 && Math.abs(pt.f2 - 440 * Math.pow(2, 50 / 1200)) < 6 && pt.stopped === 0, pt);
  ok('BEND starts the sound away from its pitch and glides in', pt.b0 > 520 && Math.abs(pt.b1 - 440) < 8, pt);
  const tn = await run(p, `var w = __w, o = {}, tap = FX.ports('sampler').tap, st = SMP._nodes.strips[0];
    SMP.play(0); await w(150); o.flat = await __peak(tap, 80); SMP.set(0, 'tone', -100); await w(200); o.dark = await __peak(tap, 80); o.lp = st.lp.frequency.value;
    SMP.stopAll(); await w(150); SMP.set(0, 'tone', 100); o.hp = st.hp.frequency.value; o.lpBack = st.lp.frequency.value; SMP.set(0, 'vol', 20); o.pv = [st.pv.gain.value, v2g(20)];
    await SMP.savePad(0, __sine(1, 440, 48000), { name: 'sine' }); o.fresh = [st.lp.frequency.value, st.hp.frequency.value, st.pv.gain.value, v2g(80)]; return o;`);
  ok('TONE left closes a low-pass on the pad, right opens a high-pass', tn.dark < tn.flat * 0.6 && Math.abs(tn.lp - 200) < 20 && Math.abs(tn.hp - 4000) < 1 && Math.abs(tn.lpBack - 20000) < 1 && Math.abs(tn.pv[0] - tn.pv[1]) < 1e-6, tn);
  ok('a replaced pad starts flat and at its own volume, not at the old pad\'s', Math.abs(tn.fresh[0] - 20000) < 1 && Math.abs(tn.fresh[1] - 20) < 1e-3 && Math.abs(tn.fresh[2] - tn.fresh[3]) < 1e-6, tn);
  const rv = await run(p, `var w = __w, o = {}, tap = FX.ports('sampler').tap, sr = 48000;
    var b = new AudioBuffer({ length: sr, numberOfChannels: 2, sampleRate: sr });                                   // silent first half, a sine in the second
    for (var c = 0; c < 2; c++) { var d = b.getChannelData(c); for (var i = sr / 2; i < sr; i++) d[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / sr); }
    await SMP.savePad(1, b, { name: 'late' });
    SMP.play(1); o.fwd = await __peak(tap, 200); SMP.stopAll(); await w(150);
    var m0 = SMP.mem(); o.set = SMP.set(1, 'rev', true); var r = SMP._rev(1), src = SMP.buffers[1].getChannelData(1), q = SMP.state.pads[1], s = Math.round(q.s * sr), e = Math.round(q.e * sr);
    o.copy = !!r && r.numberOfChannels === 2 && r.length === e - s && Math.abs(r.getChannelData(1)[0] - src[e - 1]) < 1e-6 && Math.abs(r.getChannelData(1)[e - s - 1] - src[s]) < 1e-6; o.revMem = SMP.mem() - m0;
    SMP.play(1); o.back = await __peak(tap, 200); SMP.stopAll(); await w(150);
    SMP.set(1, 'e', 0.8); o.follows = SMP._rev(1) !== r && SMP._rev(1).length === Math.round(SMP.state.pads[1].e * sr) - Math.round(SMP.state.pads[1].s * sr);
    await SMP.copyPad(1, 2); var m1 = SMP.mem(); o.shared = SMP._rev(2) === SMP._rev(1) && SMP.state.pads[2].rev === true && m1 === m0 + SMP._rev(1).length * 8;
    await SMP.clearPad(2); o.cleared = SMP._rev(2) === null && !!SMP._rev(1) && SMP.mem() === m1;
    SMP.set(1, 'rev', false); o.dropped = SMP._rev(1) === null && SMP.mem() === m0;
    var cap = SMPC.LIM.mem; SMPC.LIM.mem = SMP.mem() + 10; o.full = SMP.set(1, 'rev', true); o.fullState = [SMP.state.pads[1].rev, SMP._rev(1)]; SMPC.LIM.mem = cap;
    SMP.set(1, 'rev', true); return o;`);
  ok('REV is a reversed copy of S to E, counted in memory, dropped when off', rv.copy === true && rv.revMem === 48000 * 2 * 4 && rv.dropped === true, rv);
  ok('a REV pad plays backwards', rv.fwd < 0.01 && rv.back > 0.05, rv);
  ok('the reversed copy follows S and E, is shared by a copied pad, and goes when a pad is cleared', rv.follows === true && rv.shared === true && rv.cleared === true, rv);
  ok('REV is refused, and says why, when the copy would not fit in memory', !!rv.full && rv.full.ok === false && rv.full.why === 'mem' && rv.fullState[0] === false && rv.fullState[1] === null, rv);

  /* ── the bus: volume, EQ, sends, and the mixer's fifth column (pad 01 is a plain 1 s sine again) ── */
  ok('off: four channels and a master', await off.ev(`MIX_CH.length === 5 && !MIX_CH.some(function(c){ return c.key === 'sampler'; }) && document.querySelectorAll('#mixerSliders .mix-col').length === 5`));
  const rowsOff = await off.ev(`LINK._.rows.length`);
  const bus = await run(p, `SMP.play(0); var o = {}, w = __w, N = SMP._nodes;
    o.cols = document.querySelectorAll('#mixerSliders .mix-col').length; o.order = MIX_CH.map(function(c){ return c.key; }).join();
    o.bb = MIX_CH[BB_VOL_CH].key; o.knobs = document.querySelectorAll('#mixerSliders .mix-fx[data-key="sampler"] .fxk').length;
    SMP.setBus('vol', 50); await w(150); o.vol = Math.abs(N.vol.gain.value - v2g(50)) < 1e-3 && smpBusVol === 50 && MIX_CH[4].get() === 50; o.thumb = document.getElementById('mxT4').style.top;
    MIX_CH[4].set(70); await w(150); o.mix = Math.abs(N.vol.gain.value - v2g(70)) < 1e-3 && SMP.state.bus.vol === 70;
    SMP.setBus('lo', -12); SMP.setBus('hi', 6); o.eq = [N.eq.lo.type, N.eq.lo.frequency.value, N.eq.mid.type, N.eq.mid.frequency.value, N.eq.mid.Q.value.toFixed(2), N.eq.hi.type, N.eq.hi.frequency.value].join();
    await w(150); o.gain = Math.abs(N.eq.lo.gain.value + 12) < 0.05 && Math.abs(N.eq.hi.gain.value - 6) < 0.05;
    SMP.setBus('lo', -40); SMP.setBus('mid', 99); o.clamp = [SMP.state.bus.lo, SMP.state.bus.mid].join(); SMP.setBus('lo', 0); SMP.setBus('mid', 0); SMP.setBus('hi', 0);
    FX.setAmt('verb', 'sampler', 40); o.send = FX.amt('verb', 'sampler'); o.rows = LINK._.rows.filter(function(r){ return /sampler/.test(r.id); }).length; o.nrows = LINK._.rows.length;
    SMP.stopAll(); await w(150); return o;`);
  ok('on: a fifth column in tab order with its three send knobs, BIRDBOX still found by key', bus.cols === 6 && bus.order === 'voice,multi,birdbox,noise,sampler,master' && bus.bb === 'birdbox' && bus.knobs === 3, bus);
  ok('bus fader and mixer fader are one number', bus.vol === true && bus.mix === true && bus.thumb === '50%', bus);
  ok('EQ: low shelf 200, peak 1 k (Q 0.7), high shelf 4 k, within 12 dB', bus.eq === 'lowshelf,200,peaking,1000,0.70,highshelf,4000' && bus.gain === true && bus.clamp === '-12,12', bus);
  ok('sends live on FX channel sampler; LINK gains no row', bus.send === 40 && bus.rows === 0 && bus.nrows === rowsOff, [bus, rowsOff]);
  const heard = await run(p, `var o = {}, w = __w, tap = FX.ports('sampler').tap; await SMP.savePad(2, __sine(2, 100, 48000), { name: 'low' });
    SMP.play(2); await w(200); o.flat = await __peak(tap, 100); SMP.setBus('lo', -12); await w(200); o.cut = await __peak(tap, 100); SMP.setBus('lo', 0); await w(200);
    SMP.setBus('vol', 35); await w(200); o.quiet = await __peak(tap, 100); SMP.setBus('vol', 70); o.want = v2g(35) / v2g(70);
    SMP.stopAll(); await w(200); SMP.setBus('hi', 6); o.cold = SMP._nodes.eq.hi.gain.value; o.places = !SMP._nodes.nzIn && !!SMP._nodes.rfIn && typeof SMP.setNoisify === 'undefined' && !('noisify' in SMP.state); await SMP.clearPad(2); SMPS.flush(); return o;`);
  ok('the pads really pass through the EQ and the fader', heard.flat > 0.05 && heard.cut / heard.flat > 0.2 && heard.cut / heard.flat < 0.45 && Math.abs(heard.quiet / heard.flat - heard.want) < 0.03, heard);
  ok('a setting made while nothing sounds is there at once; RATIO has its place and the sampler has no NOISIFY', heard.cold === 6 && heard.places === true, heard);

  /* ── RATIO: the sampler's own bank, on the same list and fundamental as NOISE's.
     Both banks are read while they sound: Chrome only runs a param's timeline on a node something passes through. ── */
  const same = await run(p, `var w = __w, o = {}, r0 = HARMONIC_LISTS[multiHarmonicIdx].ratios[0], was = multiFundamental;
    await SMP.savePad(2, __sine(4, 300, 48000), { name: 'long' }); toggleNoise(); SMP.play(2); await w(200);
    nsRfQ = 40; nsRfLo = 3; nsRfHi = 20; nsRfMix = 0.6; nsRfTilt = -0.3; nsRfOct = 1; nsRfSpread = 0.05; nsRfEnabled = true; nsRfBuild(); nsRfApply();
    SMP.setRatio('q', 40); SMP.setRatio('lo', 3); SMP.setRatio('hi', 20); SMP.setRatio('mix', 60); SMP.setRatio('tilt', -30); SMP.setRatio('oct', 1); SMP.setRatio('spread', 25); SMP.setRatio('on', true);
    await w(600); var rf = SMP._nodes.rf, d = 0, fd = 0;
    for (var i = 0; i < 32; i++) { d = Math.max(d, Math.abs(rf.gains[i].gain.value - nsRfGains[i].gain.value));
      fd = Math.max(fd, Math.abs(rf.filters[i].frequency.value - nsRfFilters[i].frequency.value), Math.abs(rf.filters[i].Q.value - nsRfFilters[i].Q.value)); }
    o = { maxDiff: d, freqDiff: fd, wet: rf.wet.gain.value, nwet: nsRfWet.gain.value, dry: rf.dry.gain.value, ndry: nsRfDry.gain.value, n: rf.filters.length + rf.gains.length, type: rf.filters[5].type, live: rf.gains[5].gain.value, dead: rf.gains[0].gain.value };
    recomputeHarmonicPools(98); await w(600); o.got = rf.filters[0].frequency.value; o.ns = nsRfFilters[0].frequency.value; o.want = 98 * r0 * 2;
    recomputeHarmonicPools(); await w(600); o.back = rf.filters[0].frequency.value; o.wantBack = was * r0 * 2;
    toggleNoise(); SMP.stopAll(); await w(200); await SMP.clearPad(2); return o;`);
  ok('same settings give the same 32 band gains, wet and dry as NOISE', same.n === 64 && same.type === 'bandpass' && same.maxDiff < 1e-4 && same.freqDiff < 0.01 && same.live > 0 && same.dead < 1e-4 &&
    same.wet > 0.1 && Math.abs(same.wet - same.nwet) < 1e-3 && Math.abs(same.dry - same.ndry) < 1e-4, same);
  ok('a fundamental change reaches the sampler bank, as it reaches NOISE\'s', Math.abs(same.got - same.want) < 0.5 && Math.abs(same.ns - same.want) < 0.5 && Math.abs(same.back - same.wantBack) < 0.5, same);
  const band = await run(p, `var w = __w, o = {}, tap = FX.ports('sampler').tap, rf = SMP._nodes.rf; SMP.setRatio('mix', 100);
    var f = rf.filters[6].frequency.value, g = rf.filters[7].frequency.value, mid = Math.sqrt(f * g); o.f = [f, mid];
    await SMP.savePad(2, __sine(1.5, f, 48000), { name: 'on' }); await SMP.savePad(3, __sine(1.5, mid, 48000), { name: 'between' });
    SMP.play(2); await w(700); o.on = await __peak(tap, 150); SMP.stopAll(); await w(250);
    SMP.play(3); await w(700); o.between = await __peak(tap, 150); SMP.stopAll(); await w(250);
    SMP.setRatio('on', false); SMP.play(3); await w(300); o.dry = rf.dry.gain.value; o.wet = rf.wet.gain.value; o.through = await __peak(tap, 100); SMP.stopAll(); await w(150);
    await SMP.clearPad(2); await SMP.clearPad(3); return o;`);
  ok('the bank passes a band\'s own frequency and holds back what lies between two bands', band.on > 0.02 && band.on > band.between * 2, band);
  ok('off is dry 1, wet 0, and nothing is disconnected', band.dry > 0.999 && band.wet < 0.001 && band.through > 0.05, band);
  const lim = await run(p, `SMP.setRatio('lo', 25); var a = [SMP.state.ratio.lo, SMP.state.ratio.hi].join(); SMP.setRatio('hi', 2); var b = [SMP.state.ratio.lo, SMP.state.ratio.hi].join();
    SMP.setRatio('lo', 3); SMP.setRatio('hi', 20); SMP.setRatio('q', 900); SMP.setRatio('oct', 9); SMP.setRatio('mix', -5); var c = [SMP.state.ratio.q, SMP.state.ratio.oct, SMP.state.ratio.mix].join();
    SMP.setRatio('q', 40); SMP.setRatio('oct', 1); SMP.setRatio('mix', 60); SMPS.flush(); return [a, b, c];`);
  ok('FROM never passes TO, and every setting stays inside its range', lim[0] === '20,20' && lim[1] === '20,20' && lim[2] === '200,4,0', lim);
  await p.load('/'); await ready('reloaded with a saved pad');
  yes('a saved pad is back after a reload, loaded without an audio context', await run(p, `await SMP.ready; return !!SMP.buffers[0] && !AC;`));
  yes('a REV pad has its reversed copy again after a reload, still without an audio context', await run(p, `return !!SMP._rev(1) && SMP._rev(1).length === Math.round(0.8 * 48000) && !AC;`));
  await unlock();
  const boot = await p.ev(`[smpBusVol, MIX_CH[4].get(), document.getElementById('mxT4').style.top, SMP.state.bus.vol, SMP.state.bus.hi].join()`);
  ok('the bus volume is read at boot, before the engine exists: the mixer fader is already in place', boot === '70,70,30%,70,6', boot);
  yes('and it plays', await run(p, `SMP.play(0); await __w(250); return (await __peak(FX.ports('sampler').tap, 150)) > 0.05;`));
  yes('the saved EQ is on the bus when it is built', await p.ev(`SMP._nodes.eq.hi.gain.value === 6 && Math.abs(SMP._nodes.vol.gain.value - v2g(70)) < 1e-6`));
  const rfBoot = await p.ev(`(function(){ var r = SMP.state.ratio, rf = SMP._nodes.rf; return { saved: [r.on, r.q, r.lo, r.hi, r.mix, r.tilt, r.spread, r.oct].join(), q: rf.filters[4].Q.value, dry: rf.dry.gain.value, wet: rf.wet.gain.value,
    f: Math.abs(rf.filters[0].frequency.value - multiFundamental * HARMONIC_LISTS[multiHarmonicIdx].ratios[0] * 2) }; })()`);
  ok('the ratio filter comes back as it was left, and its bank is built with those settings, not glided to them', rfBoot.saved === 'false,40,3,20,60,-30,25,1' && rfBoot.q === 40 && rfBoot.dry === 1 && rfBoot.wet === 0 && rfBoot.f < 0.01, rfBoot);
  /* ── the recorder, and INSIDE ── */
  const pkOf = `function pkOf(b){ var m = 0; for (var c = 0; c < b.numberOfChannels; c++) { var d = b.getChannelData(c); for (var i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i])); } return m; }`;
  yes('before anything is recorded the recorder is idle', await p.ev(`SMP.rec.active === false && SMP.rec.secs === 0 && SMP.rec.key === null`));
  const rc = await run(p, `${pkOf} var seen = []; SMP.rec.onState(function (st) { seen.push(st.active); });
    SMP.play(0); await SMP.rec.start('sampler'); await __w(500);
    var mid = SMP.rec.active, key = SMP.rec.key, secs = SMP.rec.secs, r = await SMP.rec.stop();
    return { mid: mid, key: key, secs: secs, dur: r.buffer.duration, ch: r.buffer.numberOfChannels, sr: r.buffer.sampleRate === AC.sampleRate, pk: pkOf(r.buffer), after: SMP.rec.active, src: r.meta.src, name: r.meta.name, bpm: r.meta.bpm,
      first: seen[0], last: seen[seen.length - 1], idle: SMP.rec.secs === 0 && SMP.rec.key === null };`);
  ok('INSIDE records the sampler bus in stereo', rc.mid === true && rc.after === false && rc.ch === 2 && Math.abs(rc.dur - 0.5) < 0.15 && rc.pk > 0.02 && rc.src === 'inside', rc);
  ok('while it runs it says what it records and for how long; listeners hear it start and end', rc.key === 'sampler' && rc.secs > 0.3 && rc.secs < 0.65 && rc.first === true && rc.last === false && rc.idle === true, rc);
  ok('the take is at the context rate, named after what was recorded, with no tempo when TRACKER is stopped', rc.sr === true && rc.name === 'sampler' && rc.bpm === null, rc);
  ok('taps: modules after their inserts, TONE GEN at its gate, ALL at the limiter', await p.ev(`SMP.rec._tapOf('voice') === FX.ports('voice').tap && SMP.rec._tapOf('multi') === FX.ports('multi').tap && SMP.rec._tapOf('birdbox') === FX.ports('birdbox').tap && SMP.rec._tapOf('noise') === FX.ports('noise').tap &&
    SMP.rec._tapOf('tenface') === FX.ports('tenface').tap && SMP.rec._tapOf('sampler') === FX.ports('sampler').tap && SMP.rec._tapOf('riser') === rsGateNode() && SMP.rec._tapOf('all') === appLimiter && SMP.rec._tapOf('nothing') === null`));
  const lm = await run(p, `SMPGET.close(); await SMP.rec.start('sampler', { max: 0.3 }); await __w(700); return { active: SMP.rec.active, take: SMPGET.takeBuffer ? SMPGET.takeBuffer.duration : null, src: SMPGET.takeMeta && SMPGET.takeMeta.src, sheet: !!document.querySelector('.smp-take') };`);
  ok('it stops by itself at the limit, exactly there, and what it caught is waiting as a take', lm.active === false && Math.abs(lm.take - 0.3) < 0.005 && lm.src === 'inside' && lm.sheet === true, lm);
  const sl = await run(p, `${pkOf} await SMP.rec.start('riser'); await __w(400); var r = await SMP.rec.stop(); return { dur: r.buffer.duration, pk: pkOf(r.buffer) };`);
  ok('silence is recorded as silence, at its real length', Math.abs(sl.dur - 0.4) < 0.15 && sl.pk === 0, sl);
  const mo = await run(p, `SMP.play(0); await SMP.rec.start('sampler', { mono: true }); await __w(200); var r = await SMP.rec.stop(); return r.buffer.numberOfChannels;`);
  ok('mono when asked', mo === 1, mo);
  const tw = await run(p, `var a = SMP.rec.start('sampler'), b = await SMP.rec.start('voice'); await a; var key = SMP.rec.key; await __w(100); var r = await SMP.rec.stop(), none = await SMP.rec.stop();
    var c = SMP.rec.start('sampler'), early = await SMP.rec.stop(), started = await c; return { second: b, key: key, got: r.buffer.duration > 0.05, none: none, early: early === null || early.buffer.duration < 0.2, started: started, active: SMP.rec.active };`);
  ok('one recording at a time; stopping twice, or before it has begun, is harmless', tw.second === false && tw.key === 'sampler' && tw.got === true && tw.none === null && tw.early === true && tw.active === false, tw);
  const sp = await run(p, `await SMP.rec.start('sampler'); await __w(150); await AC.suspend(); await __w(150); var a = SMP.rec.active, t = SMPGET.takeBuffer ? SMPGET.takeBuffer.duration : null; await AC.resume(); await __w(300); return { active: a, take: t };`);
  ok('when the phone takes the audio away the recording ends as a take with what it caught', sp.active === false && sp.take > 0.05 && sp.take < 0.4, sp);
  /* Audio that will not start (no touch has reached the page yet, or the phone refuses): no red dot left waiting for ever. */
  const stuck = await run(p, `SMPGET.close(); await AC.suspend(); var real = AC.resume; AC.resume = function () { return new Promise(function () {}); };
    var began = SMP.rec.start('sampler'), armed = SMP.rec.active; await __w(3600); var o = { armed: armed, active: SMP.rec.active, began: await began, msg: SMPGET.msg, sheet: !!document.querySelector('.smp-get'), take: SMPGET.takeBuffer };
    AC.resume = real; await AC.resume(); await __w(300); return o;`);
  ok('a recording that cannot begin gives up after three seconds and says so', stuck.armed === true && stuck.active === false && stuck.began === false && stuck.msg === 'Recording did not start. Tap the screen and try again' && stuck.sheet === true && stuck.take === null, stuck);
  /* On a plain http address (a phone on the home network) the browser has no AudioWorklet at all. */
  const hs = await run(p, `SMPGET.close(); Object.defineProperty(AC, 'audioWorklet', { value: undefined, configurable: true });
    var a = await SMP.rec.start('sampler'), o = [a, SMP.rec.active, SMPGET.msg, SMPGET.target >= 0].join('|'); delete AC.audioWorklet; SMPGET.close(); return o + '|' + (typeof AC.audioWorklet);`);
  ok('where the browser offers no recorder (plain http) the sheet says what is needed', hs === 'false|false|Recording needs the https address of this site|true|object', hs);
  ok('a take recorded while TRACKER runs remembers its tempo', await run(p, `TF.setBpm(97); TF.play(); await SMP.rec.start('all'); await new Promise(function(f){ setTimeout(f, 200); }); var r = await SMP.rec.stop(); TF.stop(); return r.meta.bpm;`) === 97);
  await p.ev(`SMPGET.close(); 1`);

  /* ── which tempo: pad 10 a loop of eight beats at 120, pad 11 a tone, pad 12 the same loop cut loosely ── */
  yes('a 120 bpm click loop is read as 120, 8 beats; the pad is playable meanwhile', await run(p, `TF.setBpm(120); await SMP.savePad(10, __clicks(120, 8, 44100), { name: 'clk' });
    var early = !!SMP.buffers[10] && SMP.listening(10); await SMP.analyse(10); var q = SMP.state.pads[10]; return early && !SMP.listening(10) && Math.abs(q.bpm - 120) < 0.01 && q.beats === 8 && q.bpmBy === 'auto' && q.warp === false;`));
  ok('its slices are cut at the hits and on its own sixteenths', await run(p, `return SMP.slices[10].length;`) === 32);
  const mv = await run(p, `TF.setBpm(170); SMP.set(10, 'e', 2); var a = [SMP.state.pads[10].bpm, SMP.state.pads[10].beats, SMP.slices[10].length]; SMP.set(10, 'e', 3.2); var c = [SMP.state.pads[10].bpm, SMP.state.pads[10].beats];
    TF.setBpm(120); SMP.set(10, 'e', 1); var b = SMP.state.pads[10].bpm; SMP.set(10, 'e', 4); return { a: a, b: b, c: c, back: [SMP.state.pads[10].bpm, SMP.state.pads[10].beats], analysed: SMP.listening(10) };`);
  ok('moving E re-does the length vote and the beat count at once, and never the octave: the master has moved since', Math.abs(mv.a[0] - 120) < 0.01 && mv.a[1] === 4 && mv.a[2] === 16 && Math.abs(mv.c[0] - 120) < 0.1 && mv.c[1] === null && mv.analysed === false, mv);
  ok('a piece too short to have a tempo has none, and has it back when it is long enough again', mv.b === null && Math.abs(mv.back[0] - 120) < 0.01 && mv.back[1] === 8, mv);
  yes('a typed tempo is never overwritten; only its beat count follows the length', await run(p, `SMP.setBpm(10, 77); await SMP.analyse(10); var q = SMP.state.pads[10], a = q.bpm === 77 && q.bpmBy === 'hand' && q.beats === null; SMP.set(10, 'e', 4 * 60 / 77); a = a && q.bpm === 77 && q.beats === 4;
    SMP.set(10, 'e', 4); SMP.setBpm(10, 240); a = a && q.bpm === 240 && q.beats === 16 && q.bpmBy === 'hand'; SMP.setBpm(10, NaN); return a && q.bpm === 240;`));
  yes('a steady tone has no tempo', await run(p, `await SMP.savePad(11, __sine(3, 220, 44100), {}); await SMP.analyse(11); return SMP.state.pads[11].bpm === null && SMP.state.pads[11].bpmBy === 'auto' && SMP.slices[11].length === 1;`));
  ok('the tempo in a file name counts when the length agrees', await run(p, `var f = __wavFile(__clicks(97, 4, 44100), 'a very long file name 97bpm.wav'); SMPGET.open(12); await SMPGET.fromFile(f); var m = SMPGET.takeMeta; SMPGET.close(); return [m.bpm, m.name.length <= 12].join();`) === '97,true');
  /* ── warp: pad 13 four beats of clicks at 120 (a 2 s loop, four pieces to a beat), pad 12 one click ── */
  yes('(pad 13 gets its loop)', await run(p, `TF.setBpm(120); await SMP.savePad(13, __clicks(120, 4, 44100), { name: 'four' }); await SMP.analyse(13); SMP.setBpm(13, 120); SMP.set(13, 'loop', true); return SMP.slices[13].length === 16;`));
  const wp = await run(p, `var w = function(ms){ return new Promise(function(f){ setTimeout(f, ms); }); }, got = []; SMP._onSlice = function(pad, i, t){ if (pad === 13 && i % 4 === 0) got.push(t); };
    TF.setBpm(90); SMP.set(13, 'warp', true); var fit = SMP.state.pads[13].fit; SMP.play(13); await w(3300);
    var slow = got[2] - got[1], loop = got[4] - got[0]; TF.setBpm(180); await w(1400); SMP.stopAll(); SMP._onSlice = null;
    return { fit: fit, slow: slow, loop: loop, fast: got[got.length - 1] - got[got.length - 2], n: got.length };`);
  ok('switching WARP on moves TAPE to BEATS, once', wp.fit === 'beats', wp);
  ok('at master 90 the beats of a 120 bpm loop land every 60/90 s', Math.abs(wp.slow - 60 / 90) < 0.006, wp);
  ok('the loop comes round after exactly four master beats', Math.abs(wp.loop - 4 * 60 / 90) < 0.006, wp);
  ok('after the master moves to 180 the beats land every 60/180 s', Math.abs(wp.fast - 60 / 180) < 0.006, wp);
  yes('TAPE with WARP is one speed: master / pad', await run(p, `TF.setBpm(90); SMP.set(13, 'fit', 'tape'); return Math.abs(SMP._rateOf(13) - 0.75) < 1e-9;`));
  yes('a FIT picked by hand stays when WARP is switched on again', await run(p, `SMP.set(13, 'warp', false); SMP.set(13, 'warp', true); var f = SMP.state.pads[13].fit; SMP.set(13, 'fit', 'beats'); return f === 'tape';`));
  yes('a single hit warps to exactly what TAPE plays', await run(p, `await SMP.savePad(12, __clicks(120, 1, 44100), {}); await SMP.analyse(12); SMP.setBpm(12, 120); SMP.set(12, 'fit', 'beats'); SMP.set(12, 'warp', true);
    var n = 0; SMP._onSlice = function(pad){ if (pad === 12) n++; }; SMP.play(12); await new Promise(function(f){ setTimeout(f, 300); }); SMP._onSlice = null; return n === 1 && SMP._rateOf(12) === 1;`));
  const once = await run(p, `var got = []; SMP._onSlice = function(pad, i, t){ if (pad === 12) got.push(t); }; SMP.set(12, 'loop', true); SMP.play(12); await __w(1500); SMP.stopAll(); SMP._onSlice = null; return { a: got[1] - got[0], b: got[2] - got[1], rate: SMP._rateOf(12) };`);
  ok('and with LOOP on it comes round on the master\'s beat, at its own speed', Math.abs(once.a - 60 / 90) < 1e-6 && Math.abs(once.b - 60 / 90) < 1e-6 && once.rate === 1, once);
  yes('WARP on a pad with no tempo plays at natural speed', await run(p, `SMP.set(11, 'warp', true); return SMP._rateOf(11) === 1;`));

  /* (A piece begins up to 4 ms before the hit it is cut at, so its time is that much before the beat.)
     Against TRACKER: the loop is started on one of its beats, then the tempo is swept down by 30 % a bpm at a time */
  const sw = await run(p, `var beats = [], got = [], begun = false; TF.setBpm(120); TF.play();
    SMP._onSlice = function(pad, i, t){ if (pad === 13 && i % 4 === 0) got.push(t); };
    TF.clock.onStep(function (j, s, t) { if (j || s % 4) return; beats.push(t); if (!begun && beats.length > 1) { begun = true; SMP.play(13, t); } });
    await __till(function () { return got.length > 2; }); for (var b = 119; b >= 84; b--) { TF.setBpm(b); await __w(40); } await __w(1600);
    TF.stop(); SMP.stopAll(); SMP._onSlice = null;
    var off = got.slice(0, -1).map(function (t) { return Math.min.apply(null, beats.map(function (x) { return Math.abs(x - t); })); });
    return { n: got.length, first: off[0], worst: Math.max.apply(null, off), last: off[off.length - 1] };`);
  ok('a warped loop started on a TRACKER beat is still on its beats after the tempo was swept by 30 %', sw.n > 6 && sw.first < 1e-6 && sw.worst < 0.005, sw);

  /* what it sounds like, from the bus: pad 14 rings on between two clicks */
  const ring = await run(p, `TF.setBpm(120); await SMP.savePad(14, __ring(2, 200, AC.sampleRate, [0, 1]), { name: 'ring' }); await SMP.analyse(14); SMP.setBpm(14, 120); SMP.set(14, 'warp', true); await __w(200);
    var n = SMP.slices[14].length, k, at = 0, late, go = 0;
    do {                                                     /* a take in which the Mac held the page up past a piece's time is taken again */
      late = 0; SMP._onSlice = function (pad, i, t) { if (i && AC.currentTime > t) late++; };
      k = await __take(function () { SMP.play(14); }, 1300); SMP.stopAll(); await __w(100);
    } while (late && ++go < 4);
    SMP._onSlice = null; while (Math.abs(k.d[at]) < 0.1) at++;
    var win = Math.round(k.sr / 200), r = []; for (var i = at + Math.round(0.135 * k.sr); i < at + 0.9 * k.sr; i += win) { var s = 0; for (var q = 0; q < win; q++) s += k.d[i + q] * k.d[i + q]; r.push(Math.sqrt(s / win)); }   /* after the first cut: when a finger's hit really began is known to one audio block, so that one may dip by 2 dB */
    r.sort(function (a, b) { return a - b; }); return { n: n, low: r[0] / r[r.length >> 1], high: r[r.length - 1] / r[r.length >> 1] };`);
  ok('at its own tempo a sound cut on the grid plays on without a seam', ring.n === 16 && ring.low > 0.95 && ring.high < 1.05, ring);
  const pi = await run(p, `var got = []; SMP._onSlice = function(pad, i, t){ if (pad === 14) got.push(t); }; SMP.set(14, 'pitch', 12); var k = await __take(function () { SMP.play(14); }, 700), at = 0; SMP.stopAll(); SMP._onSlice = null; while (Math.abs(k.d[at]) < 0.1) at++;
    var n = 0, a = at + Math.round(0.006 * k.sr), b = at + Math.round(0.056 * k.sr); for (var i = a; i < b; i++) if (k.d[i - 1] < 0 && k.d[i] >= 0) n++;
    SMP.set(14, 'pitch', 0); return { hz: n / 0.05, gap: got[4] - got[0] };`);
  ok('BEATS: PITCH an octave up is twice the pitch at the same length', Math.abs(pi.hz - 400) <= 20 && Math.abs(pi.gap - 0.5) < 0.005, pi);
  const sd = await run(p, `SMP.set(13, 'warp', false); SMP.set(13, 'loop', false); SMP.set(13, 'speed', 50); var k = await __take(function () { SMP.play(13); }, 2300); SMP.stopAll(); var h = __hitsIn(k, 0.1); SMP.set(13, 'speed', 100);
    var k2 = await __take(function () { SMP.play(13); }, 900); SMP.stopAll(); var h2 = __hitsIn(k2, 0.1); return { slow: h.map(function (x) { return x.t; }), own: h2.map(function (x) { return x.t; }) };`);
  ok('WARP off: SPEED 50 % puts the hits twice as far apart, 100 % leaves them where they were', Math.abs(sd.slow[1] - 1) < 0.006 && Math.abs(sd.slow[2] - 2) < 0.006 && Math.abs(sd.own[1] - 0.5) < 0.006, sd);
  const dk = await run(p, `TF.setBpm(60); SMP.set(13, 'warp', true); SMP.set(13, 'dec', 84); await __w(200); var ms = SMPC.decMs(84), k = await __take(function () { SMP.play(13); }, 1300); SMP.stopAll(); var h = __hitsIn(k, 0.02); SMP.set(13, 'dec', 100);
    await __w(200); k = await __take(function () { SMP.play(13); }, 1300); SMP.stopAll(); var f = __hitsIn(k, 0.02); TF.setBpm(120);      /* the same two hits with no decay */
    return { t: h[1] && h[1].t, fell: h[1] && f[1] && (h[1].pk / h[0].pk) / (f[1].pk / f[0].pk), want: Math.exp(-1 / (ms / 3000)) };`);
  ok('DECAY runs on through the silence between two pieces', Math.abs(dk.t - 1) < 0.006 && Math.abs(dk.fell - dk.want) < 0.03, dk);
  const wzRv = await run(p, `SMP.set(13, 'rev', true); var k = await __take(function () { SMP.play(13); }, 2200), h = __hitsIn(k, 0.1), top = Math.max.apply(null, h.map(function (x) { return x.pk; })); SMP.set(13, 'rev', false);
    var f = await __take(function () { SMP.play(13); }, 700), hf = __hitsIn(f, 0.1); SMP.stopAll(); return { t: h.map(function (x) { return +x.t.toFixed(3); }).join(), low: Math.min.apply(null, h.map(function (x) { return x.pk; })) / hf[1].pk };`);
  ok('REV with BEATS: the same hits backwards, whole (the last one lies in the fade into E, as with TAPE)', wzRv.t === '0,0.5,1' && wzRv.low > 0.9, wzRv);

  /* TAPE with WARP follows the master while it sounds */
  const tw2 = await run(p, `var tap = FX.ports('sampler').tap; SMP.setBpm(11, 120); SMP.set(11, 'loop', true); SMP.set(11, 'fit', 'tape'); SMP.play(11); await __w(400); var a = __freq(tap); TF.setBpm(180); await __w(400); var b = __freq(tap), v = SMP._voices(11);
    SMP.set(11, 'pitch', 12); await __w(300); var c = __freq(tap); SMP.set(11, 'pitch', 0); SMP.play(11); await __w(250); var o = { a: a, b: b, c: c, v: v, after: SMP._voices(11) }; TF.setBpm(120); return o;`);
  ok('TAPE with WARP: one voice, and its speed and pitch go with the master and with PITCH at once; the next tap stops it', Math.abs(tw2.a - 220) < 3 && Math.abs(tw2.b - 330) < 4 && Math.abs(tw2.c - 660) < 8 && tw2.v === 1 && tw2.after === 0, tw2);

  /* changed under the finger: a running loop keeps its place in the bar */
  const keep = await run(p, `SMP.set(13, 'loop', true); var tops = []; SMP._onSlice = function(pad, i, t){ if (pad === 13 && i === 0) tops.push(t); }; SMP.play(13); var t0 = tops[0]; await __w(700);
    SMP.set(13, 'fit', 'tape'); await __w(700); SMP.set(13, 'fit', 'beats'); await __w(1000); var v = SMP._voices(13), lit = v === 1; SMP._onSlice = null;
    SMP.set(13, 'warp', false); await __w(200); var off = SMP._voices(13); SMP.play(13); await __w(200);
    return { lit: lit, v: v, off: off, after: SMP._voices(13), next: tops[tops.length - 1] - t0 };`);
  ok('FIT or WARP switched under a running loop: it goes on as one voice, in the same place in the bar; the next tap stops it', keep.v === 1 && keep.off === 1 && keep.after === 0 && Math.abs(keep.next - 2) < 1e-6, keep);
  const held = await run(p, `SMP.set(13, 'warp', true); SMP.set(13, 'hold', true); SMP.play(13); await __w(300); var on = SMP._voices(13), tk = SMP._ticking; SMP.release(13); await __w(300); var o = { on: on, tk: tk, off: SMP._voices(13), idle: SMP._ticking, quiet: await __peak(FX.ports('sampler').tap, 100) }; SMP.set(13, 'hold', false); return o;`);
  ok('HOLD: letting go ends a warped loop, and the clock rests when nothing needs it', held.on === 1 && held.tk === true && held.off === 0 && held.idle === false && held.quiet < 0.001, held);
  const stall = await run(p, `var got = []; SMP._onSlice = function(pad, i, t){ if (pad === 13) got.push([i, t]); }; SMP.play(13); await __w(400); var e = performance.now() + 420; while (performance.now() < e); await __w(700); SMP.stopAll(); SMP._onSlice = null;
    var bad = 0; got.forEach(function (g) { if (Math.abs(g[1] - got[0][1] - g[0] * 0.125 - Math.round((g[1] - got[0][1]) / 2 - g[0] / 16) * 2) > 0.005) bad++; }); return { n: got.length, bad: bad };`);
  ok('a page held up for 0.4 s drops what it missed and goes on in time', stall.bad === 0 && stall.n >= 8 && stall.n <= 14, stall);
  /* the same, heard: where in the SOUND it goes on. Its times alone would not show a sound that starts over. */
  const ts = (h) => h.map((x) => +x.t.toFixed(3)), on = (got, want) => got.length >= want.length && want.every((t, i) => Math.abs(got[i] - t) < 0.008);
  const seam = await run(p, `SMP.set(13, 'fit', 'tape'); await __w(200); var k = await __take(async function () { SMP.play(13); await __w(1750); var e = performance.now() + 420; while (performance.now() < e); }, 1100); SMP.stopAll(); return __hitsIn(k, 0.1);`);
  ok('a round that comes late is joined where it would be by then: the hit it missed is gone, the next ones are on the beat', on(ts(seam), [0, 0.5, 1, 1.5, 2.5, 3]), ts(seam));
  const plain = await run(p, `SMP.set(13, 'warp', false); await __w(200); var k = await __take(async function () { SMP.play(13); await __w(700); SMP.set(13, 'warp', true); }, 1500); SMP.stopAll(); return __hitsIn(k, 0.1);`);
  ok('WARP switched on under a plain loop: it goes on from the same place in the sound', on(ts(plain), [0, 0.5, 1, 1.5, 2]), ts(plain));
  const up = await run(p, `SMP.set(13, 'warp', false); await __w(200); var k = await __take(async function () { SMP.play(13); await __w(350); SMP.set(13, 'pitch', 12); await __w(480); SMP.set(13, 'warp', true); }, 900); SMP.stopAll(); SMP.set(13, 'pitch', 0); SMP.set(13, 'fit', 'beats'); return __hitsIn(k, 0.1);`);
  const gaps = ts(up).slice(1).map((t, i, a) => i ? +(t - a[i - 1]).toFixed(3) : null).slice(1);
  /* 12 ms: the 10 ms in which PITCH glides are not counted in its place (5.7 ms here), and the audio clock moves in blocks of 2.7 */
  ok('and from there too when it had been pitched on the way', gaps.length >= 4 && gaps.every((g) => Math.abs(g - 0.25) < 0.012), [ts(up), gaps]);
  const die = await run(p, `TF.setBpm(120); await SMP.savePad(14, __sine(1, 2000, AC.sampleRate), { name: 'tone' }); await SMP.analyse(14); SMP.setBpm(14, 120); SMP.set(14, 'fit', 'tape'); SMP.set(14, 'warp', true); await __w(200);
    var k = await __take(async function () { SMP.play(14); await __w(300); TF.setBpm(180); }, 900), d = k.d, a = 0, z = d.length - 1; TF.setBpm(120); while (Math.abs(d[a]) < 0.02) a++; while (Math.abs(d[z]) < 0.001) z--;
    function pk(i, j) { for (var m = 0; i < j; i++) m = Math.max(m, Math.abs(d[i])); return m; }
    return { len: (z - a) / k.sr, end: pk(z - Math.round(0.0015 * k.sr), z + 1) / pk(a + 4800, a + 9600) };`);
  ok('TAPE with WARP, the tempo moved half-way: it is over sooner, and still fades into its end', die.len > 0.7 && die.len < 0.95 && die.end < 0.5, die);
  const soon = await run(p, `TF.setBpm(90); await SMP.savePad(13, __clicks(120, 4, 44100), { name: 'four' }); SMP.set(13, 'loop', true); SMP.set(13, 'warp', true); var got = []; SMP._onSlice = function(pad, i, t){ if (pad === 13) got.push([i, t]); };
    var unknown = SMP.listening(13) && SMP.state.pads[13].bpm === null; SMP.play(13); await SMP.analyse(13); await __w(1700); var v = SMP._voices(13); SMP.stopAll(); SMP._onSlice = null; var b = got.filter(function (g) { return g[0] % 4 === 0; }).slice(-2);
    return { unknown: unknown, v: v, n: got.length, beat: b.length > 1 && b[1][1] - b[0][1] };`);
  ok('a warped loop that was started before its tempo was known takes it up by itself', soon.unknown === true && soon.v === 1 && Math.abs(soon.beat - 60 / 90) < 0.006, soon);
  yes('(pads 11, 13 and 14 are put back)', await run(p, `SMP.set(11, 'warp', false); SMP.set(11, 'loop', false); await SMP.clearPad(13); await SMP.clearPad(14); TF.setBpm(120); return SMP._voices(11) === 0;`));

  /* ── TRACKER plays pads: a lane whose module is SAMPLER ──
     3 = a long tone, 4 = one click, 5 = a bar of four clicks at 120, warped and looped */
  await p.ev(`try{dismissLanding()}catch(e){}; switchTab('burst'); 1`);
  const LANES = `TF.stop(); TF.setBpm(120); await __w(60); var L = TF.state.slots[TF.state.slot].lanes, got = [], ev = [];
    L.forEach(function (l) { l.steps.fill(0); l.notes.fill(0); l.mod = null; l.mute = false; l.len = 16; l.rate = 1; l.vol = 100; l.tune = 0; });
    function lane(j, pad, notes) { L[j].mod = 'sampler'; L[j].pad = pad; for (var s in notes) L[j].notes[s] = notes[s]; }
    function every() { var o = {}; for (var s = 0; s < 16; s++) o[s] = 1; return o; }
    async function gap() { for (;;) { var n = AC.currentTime, next = Math.min.apply(null, got.map(function (g) { return g[1]; }).filter(function (t) { return t > n; })); if (next - n > 0.025 && next - n < 0.05) return; await __w(1); } }   /* just before a hit that is queued */
    SMP._onPlay = function (pad, t) { got.push([pad, t]); }; TF._onEvent = function (e) { ev.push([e.lane, e.t]); };
    SMP.set(3, 'hold', false); SMP.set(3, 'loop', false); SMP.set(3, 'dec', 100);`;
  await run(p, `await SMP.savePad(3, __sine(3, 600, 48000), { name: 'tone' }); await SMP.savePad(4, __clicks(120, 1, 48000), { name: 'click' }); await SMP.savePad(5, __clicks(120, 4, 48000), { name: 'bar' });
    await SMP.analyse(5); SMP.setBpm(5, 120); SMP.set(5, 'loop', true); SMP.set(5, 'warp', true); window.__lit = []; SMP.onHeard(function (i, on) { __lit.push([i, on, AC.currentTime]); }); return true;`);
  const tf = await run(p, LANES + `lane(0, 3, { 0: 1, 4: 1, 8: 1, 12: 1 }); __lit.length = 0; TF.play(); await __w(1700); TF.stop();
    var on = __lit.filter(function (x) { return x[0] === 3 && x[1]; });
    return { n: got.length, pads: got.every(function (g) { return g[0] === 3; }), exact: got.every(function (g, i) { return Math.abs(g[1] - ev[i][1]) < 1e-9; }), owned: TF.owns('sampler'), light: on.length && +(on[0][2] - got[0][1]).toFixed(3) };`);
  ok('a SAMPLER lane triggers its pad at the step times exactly, and owns nothing', tf.n >= 3 && tf.pads === true && tf.exact === true && tf.owned === false, tf);
  ok('the pad lights when that is heard, not when it is queued', tf.light > -0.008 && tf.light < 0.06, tf);
  const asleep = await run(p, LANES + `lane(0, 4, { 0: 1 }); await AC.suspend(); var st = AC.state; TF.play(); await __till(function () { return AC.state === 'running' && got.length; }); await __w(150); TF.stop(); return { st: st, exact: got.length === 1 && Math.abs(got[0][1] - ev[0][1]) < 1e-9 };`);
  ok('started while the phone had the audio asleep, its first note is still on its step', asleep.st === 'suspended' && asleep.exact === true, asleep);
  const lev = await run(p, LANES + `lane(0, 3, { 0: 8 }); L[0].tune = 12; TF.play(); await __w(250); var tap = FX.ports('sampler').tap, hz = __freq(tap), a = await __peak(tap, 100); TF.stop(); await __w(120); L[0].tune = 0; L[0].vol = 50; TF.play(); await __w(250); var b = await __peak(tap, 100); TF.stop();
    return { hz: hz, vol: b / a, want: v2g(50) };`);
  ok('VOL and TUNE of the lane scale and transpose the hit', Math.abs(lev.hz - 1200) < 12 && Math.abs(lev.vol / lev.want - 1) < 0.05, lev);

  const hold = await run(p, LANES + `SMP.set(3, 'hold', true); lane(0, 3, { 0: 16 }); TF.play(); await __w(300); var on = SMP._voices(3); TF.stop(); await __w(250); return { on: on, off: SMP._voices(3), quiet: await __peak(FX.ports('sampler').tap, 60) };`);
  ok('TRACKER stop releases a HOLD pad it was holding', hold.on === 1 && hold.off === 0 && hold.quiet < 0.001, hold);
  const lapse = await run(p, LANES + `await SMP.savePad(6, __sine(0.4, 437, 48000), { name: 'short' }); SMP.set(6, 'hold', true); SMP.set(6, 'dec', 60); var k = await __take(async function () { var t = AC.currentTime + 0.05; SMP.play(6, t, t + 0.35, { by: 'x' }); }, 700), d = k.d, a = 0; await SMP.clearPad(6); while (Math.abs(d[a]) < 1e-4) a++;
    function pk(x, y) { for (var m = 0, i = a + Math.round(x * k.sr), z = a + Math.round(y * k.sr); i < z; i++) m = Math.max(m, Math.abs(d[i])); return m; } return { before: pk(0.3885, 0.391), end: pk(0.3977, 0.4) };`);
  ok('a HOLD pad let go just before its sound runs out, with a DECAY, fades into that end instead of clicking', lapse.before > 0.02 && lapse.end < lapse.before * 0.3, lapse);
  const shot = await run(p, LANES + `lane(0, 3, { 0: 1 }); TF.play(); await __w(300); var on = SMP._voices(3); TF.stop(); await __w(80); return { on: on, off: SMP._voices(3), quiet: await __peak(FX.ports('sampler').tap, 60) };`);
  ok('and a long one-shot it started goes quiet with the drums', shot.on === 1 && shot.off === 0 && shot.quiet < 0.001, shot);
  const queued = await run(p, LANES + `TF.setBpm(240); lane(0, 4, every()); var T; var k = await __take(async function () { TF.play(); await __w(430); await gap(); T = AC.currentTime; TF.stop(); }, 250); var h = __hitsIn(k, 0.1, 0.01);
    return { waiting: got[got.length - 1][1] > T, heard: h.length, due: got.filter(function (g) { return g[1] <= T; }).length, last: h.length && +(got[0][1] + h[h.length - 1].t - T).toFixed(4) };`);
  ok('hits that were only queued when TRACKER stopped are never heard', queued.waiting === true && queued.heard === queued.due && queued.last <= 0.003, queued);
  const lets = await run(p, LANES + `SMP.set(3, 'loop', true); lane(0, 3, { 0: 4, 4: 4 }); var k = await __take(async function () { TF.play(); await __w(1600); TF.stop(); }, 50), d = k.d, a = 0; while (Math.abs(d[a]) < 0.02) a++;
    function pk(x, y) { for (var i = a + Math.round(x * k.sr), z = a + Math.round(y * k.sr), m = 0; i < z; i++) m = Math.max(m, Math.abs(d[i])); return +m.toFixed(4); } return { n: got.length, one: pk(0.05, 0.48), two: pk(0.52, 0.98), rest: pk(1.02, 1.45) };`);
  ok('a LOOP pad plays for the length of its note; two in a row start it twice, they do not switch it off', lets.n === 2 && lets.one > 0.05 && lets.two > 0.05 && lets.rest < 0.001, lets);

  /* hand and TRACKER on the same pad: its latest hit wins, whoever it came from */
  const both = await run(p, LANES + `TF.setBpm(240); lane(0, 4, every()); var mine; var k = await __take(async function () { TF.play(); await __w(400); await gap(); mine = AC.currentTime; SMP.play(4); await __w(400); TF.stop(); }, 60), h = __hitsIn(k, 0.1, 0.008), t0 = ev[0][1], end = mine + 0.38;
    function heard(t) { return h.some(function (x) { return Math.abs(x.t - (t - t0)) < 0.005; }); }
    return { tracker: ev.filter(function (e) { return e[1] < end; }).length, missed: ev.filter(function (e) { return e[1] < end && !heard(e[1]); }).map(function (e) { return +(e[1] - mine).toFixed(3); }), hand: h.some(function (x) { return x.t - (mine - t0) > -0.001 && x.t - (mine - t0) < 0.02; }) };`);
  ok('a pad played by hand does not swallow the note TRACKER has queued for it', both.hand === true && both.missed.length === 0 && both.tracker > 8, both);
  const lift = await run(p, LANES + `SMP.set(3, 'hold', true); lane(0, 3, { 0: 16 }); SMP.play(3); TF.play(); await __w(250); SMP.release(3); await __w(150); var on = SMP._voices(3); TF.stop(); await __w(100); SMP.play(3); await __w(100); SMP.release(3); await __w(100); return { on: on, own: SMP._voices(3) };`);
  ok('lifting the finger from a HOLD pad lets go of its own note, not of the one TRACKER started since', lift.on === 1 && lift.own === 0, lift);

  const tap2 = await run(p, LANES + `SMP.set(3, 'loop', true); var k = await __take(async function () { SMP.play(3); await __w(300); var n = AC.currentTime; SMP.play(3, n + 0.09, n + 0.4, { by: 'tf1' }); await __w(10); SMP.play(3); await __w(500); }, 50), d = k.d, a = 0, z = d.length - 1, run = 0, most = 0;
    while (Math.abs(d[a]) < 0.02) a++; while (Math.abs(d[z]) < 0.02) z--; for (var i = a; i < z; i++) { if (Math.abs(d[i]) < 0.002) run++; else { most = Math.max(most, run); run = 0; } } return { heard: +((z - a) / k.sr).toFixed(3), gap: +(most / k.sr).toFixed(3) };`);
  ok('a tap stops a latched loop also in the last moment before a queued hit, and that hit still comes', tap2.gap > 0.03 && tap2.gap < 0.09 && Math.abs(tap2.heard - 0.7) < 0.03, tap2);
  const late = await run(p, LANES + `await __w(100); var n = AC.currentTime + 0.09; SMP.play(5, n, n + 1, { by: 'tf1' }); await __w(10); SMP.set(5, 'fit', 'tape'); var v = SMP._voices(5); SMP.set(5, 'hold', true); var w = SMP._voices(5), only = got.every(function (g) { return g[0] === 5 && Math.abs(g[1] - n) < 1e-9; }); await __w(700); var mid = SMP._voices(5); await __w(550);
    var o = { times: only, v: v, w: w, mid: mid, after: SMP._voices(5) }; SMP.set(5, 'hold', false); SMP.set(5, 'fit', 'beats'); return o;`);
  ok('a pad changed in the last moment before a queued note: the note comes when it was due, as changed, and ends when it should', late.times === true && late.v === 1 && late.w === 1 && late.mid === 1 && late.after === 0, late);
  const first = await run(p, LANES + `SMP.copyPad(5, 7); SMP.set(7, 'vol', 0); SMP.play(7); await __w(200); var s5 = []; SMP._onSlice = function (pad, i, t) { if (pad === 5) s5.push([i, t]); }; lane(0, 5, { 0: 16 }); TF.setBpm(240); TF.play(); await __w(500); TF.stop(); SMP._onSlice = null; SMP.stopAll(); await __w(100); await SMP.clearPad(7);
    var b = s5.filter(function (x) { return x[0] === 4; })[0]; return { begins: s5[0][1] - ev[0][1], beat: b && b[1] - s5[0][1], want: SMP.slices[5][4].t / 2 };`);      /* its second beat, cut at a zero crossing just before the hit */
  ok('the tempo changed just before TRACKER starts, with a loop already running: it counts from TRACKER\'s first step', Math.abs(first.begins) < 1e-9 && first.want > 0.245 && Math.abs(first.beat - first.want) < 1e-6, first);

  /* a warped loop held by TRACKER */
  const bars = await run(p, LANES + `TF.setBpm(240); lane(0, 5, { 0: 16 }); var k = await __take(async function () { TF.play(); await __w(3300); TF.stop(); }, 50), h = __hitsIn(k, 0.1, 0.02); return h.map(function (x) { return [+x.t.toFixed(3), +x.pk.toFixed(3)]; });`);
  const pks = bars.map ? bars.map((x) => x[1]) : [], mid = pks.slice().sort((a, b) => a - b)[pks.length >> 1];
  ok('a warped LOOP pad with a note every bar: every beat is there, on time', pks.length >= 12 && bars.every((x, i) => Math.abs(x[0] - i * 0.25) < 0.006), bars);
  ok('and the first beat of a bar is not doubled by the round before it', pks.length >= 12 && pks.every((v) => v < mid * 1.08 && v > mid * 0.92), pks);
  const slow = await run(p, LANES + `SMP.set(3, 'loop', true); lane(0, 3, { 0: 8 }); var t8; var k = await __take(async function () { TF.play(); TF.clock.onStep(function (j, s, t) { if (j === 0 && s === 8) t8 = t; }); await __w(330); TF.setBpm(60); await __w(1900); TF.stop(); }, 50), d = k.d, a = 0, z;
    while (Math.abs(d[a]) < 0.02) a++; z = Math.min(d.length - 1, a + Math.round(1.98 * k.sr)); while (Math.abs(d[z]) < 0.02) z--; return { end: (z - a) / k.sr, step: t8 - ev[0][1] };`);
  ok('the tempo is turned down under a note: it still ends on its step', slow.step > 1.2 && Math.abs(slow.end - slow.step) < 0.012, slow);
  const live = await run(p, LANES + `SMP.set(3, 'loop', true); lane(0, 3, { 0: 8 }); lane(1, 5, { 0: 8 }); var tap = FX.ports('sampler').tap; TF.play(); await __w(330); SMP.set(5, 'warp', false); L[1].vol = 0; SMP.set(3, 'pitch', 12); await __w(250); var on = [SMP._voices(3), SMP._voices(5)].join();
    SMP.set(5, 'vol', 0); await __w(120); var hz = __freq(tap); await __w(650); var off = [SMP._voices(3), SMP._voices(5)].join(), idle = SMP._ticking; TF.stop(); SMP.set(5, 'vol', 80); SMP.set(5, 'warp', true); SMP.set(3, 'pitch', 0); return { on: on, hz: hz, off: off, idle: idle };`);
  ok('a pad changed while a note of TRACKER\'s plays it: PITCH and WARP take hold at once, and the note still ends on its step', live.on === '1,1' && Math.abs(live.hz - 1200) < 15 && live.off === '0,0' && live.idle === false, live);

  const mute = await run(p, LANES + `SMP.set(3, 'hold', true); lane(0, 3, { 0: 16 }); lane(1, 5, { 0: 16 }); TF.render(); TF.play(); await __w(300); var a = [SMP._voices(3), SMP._voices(5)].join(); document.querySelector('.tf-mute[data-l="1"]').click(); await __w(80); var b = [SMP._voices(3), SMP._voices(5)].join();
    document.querySelector('.tf-mute[data-l="0"]').click(); await __w(80); var c = [SMP._voices(3), SMP._voices(5)].join(); TF.stop(); return [a, b, c].join(' ');`);
  ok('M cuts what its own lane is playing, a loop or a held pad, and leaves the others', mute === '1,1 1,0 0,0', mute);
  const gone = await run(p, LANES + `SMP.set(3, 'hold', true); SMP.set(3, 'loop', true); lane(0, 3, { 0: 8, 8: 8 }); __lit.length = 0; TF.play(); await __w(300); var on = SMP._voices(3); await SMP.clearPad(3); await __w(80); var off = SMP._voices(3), lit = __lit.filter(function (x) { return x[0] === 3; }).pop()[1]; await __w(900);
    var n = got.length; await SMP.savePad(3, __sine(1, 600, 48000), { name: 'new' }); await __w(1000); var back = got.length > n; TF.stop(); return { on: on, off: off, lit: lit, n: n, back: back, clock: SMP._ticking };`);
  ok('a pad cleared while TRACKER holds it stops, goes dark and stays silent; filled again, the lane plays it again', gone.on === 1 && gone.off === 0 && gone.lit === false && gone.n === 1 && gone.back === true, gone);
  ok('a note on a pad that was cleared does nothing and throws nothing', (await run(p, LANES + `await SMP.clearPad(3); lane(0, 3, { 0: 4, 4: 4 }); TF.play(); await __w(700); TF.stop(); return got.length;`)) === 0 && p.errors.length === 0, p.errors);
  const slave = await run(p, `SMP._onPlay = null; var real = LINK.info; LINK.info = function () { return Object.assign({}, real(), { role: 'slave' }); }; SMP.play(4); SMP.play(4, AC.currentTime + 0.05, AC.currentTime + 0.2, { by: 'tf1' }); var v = SMP._voices(4); LINK.info = real; SMP.play(4); var w = SMP._voices(4); SMP.stopAll(); TF._onEvent = null; return [v, w].join();`);
  ok('on a LINK slave the pads are silent, whoever asks: the pattern is the master\'s, the sounds are not', slave === '0,1', slave);

  /* ── the kit as one file ── */
  const KIT = `async function ids() { return (await SMPS.ids()).sort().join(); } function full() { return SMP.buffers.map(function (b, i) { return b ? i : ''; }).filter(String).join(); }
    /* the settings, with each sound's id put as the first pad that has it: a restored kit has ids of its own */
    function shape() { var s = JSON.parse(SMPC.serialize(SMP.state)), a = s.pads.map(function (p) { return p.id; }); s.pads.forEach(function (p) { p.id = p.id && a.indexOf(p.id); }); return JSON.stringify(s); } `;
  const back = await run(p, KIT + `var two = new AudioBuffer({ length: 22051, numberOfChannels: 2, sampleRate: 44100 }); two.getChannelData(0).fill(0.1); two.getChannelData(1).set(__sine(0.5, 700, 44100).getChannelData(0));
    await SMP.savePad(0, __sine(1, 500, 48000), { name: 'çan', src: 'mic' }); SMP.set(0, 's', 0.2); SMP.set(0, 'e', 0.7); SMP.set(0, 'rev', true);
    await SMP.savePad(5, two, { name: 'two' }); SMP.set(5, 'loop', true); SMP.copyPad(5, 6); SMP.set(6, 'pitch', -5); SMP.setBus('vol', 61); SMP.setBus('lo', 4); SMP.setRatio('q', 33); SMP.setRatio('oct', 1); SMP.play(5); await __w(120); var band = SMP._nodes.rf.filters[2].frequency.value; SMP.stopAll();
    await __till(function () { return SMP.buffers.every(function (b, i) { return !b || (SMP.onsets[i] && !SMP.listening(i)); }); });
    var was = shape(), pads = full(), old = SMP.state.pads.map(function (p) { return p.id; }), x = SMPC.toPcm16(SMP.buffers[5].getChannelData(1)).join(), o = {};
    var blob = await SMP.backup(); window.__kit = await blob.arrayBuffer();
    for (var i = 0; i < 16; i++) await SMP.clearPad(i);
    SMP.setBus('vol', 80); SMP.setBus('lo', 0); SMP.setRatio('q', 12); SMP.setRatio('oct', 0); await __w(60); o.empty = full() + await ids();
    o.r = await SMP.restore(__kit); var kept = JSON.parse(localStorage.getItem('psm_'));
    o.same = shape() === was; o.pads = full() === pads; o.x = SMPC.toPcm16(SMP.buffers[5].getChannelData(1)).join() === x; o.shared = SMP.buffers[5] === SMP.buffers[6]; o.rev = !!SMP._rev(0) && Math.abs(SMP._rev(0).duration - 0.5) < 0.001;
    o.kept = kept.pads.map(function (p) { return p.id; }).join() === SMP.state.pads.map(function (p) { return p.id; }).join() && kept.bus.vol === 61;
    o.fresh = SMP.state.pads.every(function (p) { return !p.id || old.indexOf(p.id) < 0; }); o.db = await ids() === SMP.state.pads.map(function (p) { return p.id; }).filter(function (d, i, a) { return d && a.indexOf(d) === i; }).sort().join();
    o.bus = [smpBusVol, Math.abs(SMP._nodes.vol.gain.value - v2g(61)) < 1e-6, SMP._nodes.eq.lo.gain.value].join(); o.name = SMP.state.pads[0].name;
    var tap = FX.ports('sampler').tap; SMP.play(0); await __w(150); o.hz0 = Math.round(__freq(tap)); await __w(500); SMP.play(5); await __w(150); o.hz5 = Math.round(__freq(tap)); o.rf = [SMP._nodes.rf.filters[2].frequency.value === band, SMP._nodes.rf.filters[2].Q.value].join(); o.hits = !!(await __till(function () { return SMP.onsets[0] && SMP.slices[5]; })); return o;`, 40000);
  ok('a kit is backed up, every pad cleared, and restored: settings, sounds, copies, REV, bus and ratio filter are back', back.empty === '' && back.r && back.r.ok === true && back.same === true && back.pads === true && back.x === true && back.shared === true && back.rev === true && back.bus === '61,true,4' && back.rf === 'true,33' && back.name === 'çan', back);
  ok('its pads play', Math.abs(back.hz0 - 500) < 8 && Math.abs(back.hz5 - 700) < 8 && back.hits === true, back);
  ok('it is stored under ids of its own, and saved by the time it says so', back.fresh === true && back.db === true && back.kept === true, back);
  const not = await run(p, KIT + `var st = SMP.state, b0 = SMP.buffers[0], a = await ids(), w = shape(), o = { on: SMP._voices(5) }, cap = SMPC.LIM.mem, put = SMPS.putAudio, n = 0;
    o.file = await SMP.restore(__kit.slice(0, __kit.byteLength - 10)); SMPC.LIM.mem = SMP.mem() - 1; o.mem = await SMP.restore(__kit);
    SMPC.LIM.mem = cap; SMPS.putAudio = function (id, rec) { return ++n === 2 ? Promise.reject(new Error('full')) : put(id, rec); }; o.store = await SMP.restore(__kit); SMPS.putAudio = put;
    var set = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error('full'); }; o.write = await SMP.restore(__kit); Storage.prototype.setItem = set; o.old = JSON.parse(localStorage.getItem('psm_')).pads[0].id === st.pads[0].id;
    o.left = SMP.state === st && SMP.buffers[0] === b0 && shape() === w && (await ids()) === a && SMP._voices(5) === 1;
    SMPC.LIM.mem = SMP.mem(); o.fits = await SMP.restore(__kit); SMPC.LIM.mem = cap; await __w(80); o.quiet = [SMP._voices(5), SMP.lit(5), SMP.state !== st, (await ids()) !== a, shape() === w].join(); return o;`, 40000);
  ok('a file that is no whole kit, a kit too big, a phone that will not store it: each says which, and the kit that is there plays on untouched', not.on === 1 && JSON.stringify([not.file, not.mem, not.store]) === '[{"ok":false,"why":"file"},{"ok":false,"why":"mem"},{"ok":false,"why":"store"}]' && not.left === true, not);
  ok('the same when only the settings cannot be written: the old sounds must not be deleted then', not.write && not.write.ok === false && not.write.why === 'store' && not.old === true && not.left === true, not);
  ok('a kit that just fits is let in, and takes the place of one that is playing', not.fits && not.fits.ok === true && not.quiet === '0,false,true,true,true', not);

  yes('(pad 12 is left as a pad from before there were tempos)', await run(p, `await SMP.savePad(12, __clicks(100, 8, 44100), { name: 'old' }); await SMP.analyse(12); var q = SMP.state.pads[12]; q.bpm = q.beats = q.bpmBy = q.heard = null; SMP.save(); return true;`));
  yes('(its audio is deleted behind its back)', await run(p, `await SMPS.delAudio(SMP.state.pads[0].id); SMPS.flush(); return true;`));
  await p.load('/'); await ready('reloaded with the audio gone');
  const rl = await run(p, `await SMP.ready; await __till(function () { return !!SMP.onsets[10] && !!SMP.onsets[12] && !SMP.listening(12); }); var q = SMP.state.pads;
    return { n: [10, 11, 12].map(function (i) { return SMP.onsets[i] && SMP.onsets[i].length; }), s: [10, 11, 12].map(function (i) { return SMP.slices[i] && SMP.slices[i].length; }), none: SMP.onsets[13], hand: [q[10].bpm, q[10].bpmBy].join(), old: q[12].bpm, by: q[12].bpmBy }; `);
  ok('after a reload the hits and slices of every saved pad are there again, and a typed tempo with them', rl.n[0] === 8 && rl.n[2] === 8 && rl.s[0] > 8 && rl.s[1] === 1 && rl.none === null && rl.hand === '240,hand', rl);
  ok('a pad saved before there were tempos is listened to on the next visit', Math.abs(rl.old - 100) < 0.01 && rl.by === 'auto', rl);
  yes('a pad whose audio is gone is emptied and named', await run(p, `await SMP.ready; return SMP.missing.length === 1 && SMP.missing[0] === 0 && SMP.state.pads[0].id === null;`));

  ok('no page errors', off.errors.length + p.errors.length === 0, [off.errors, p.errors]);

  /* These two switch the sampler off for the whole test browser: they stay the last lines. */
  await run(p, `switchTab('burst'); TF.stop(); var l = TF.state.slots[0].lanes[0]; l.mod = 'sampler'; l.pad = 3; l.notes.fill(0); l.notes[0] = l.notes[2] = 2; TF.state.slot = 0; TF.render(); await __w(400); return true;`);
  await p.load('/?sampler=off');
  const without = await p.ev(`(function(){ try{dismissLanding()}catch(e){}; switchTab('burst'); var l = TF.state.slots[0].lanes[0]; window.__n = 0; TF._onEvent = function (e) { if (e.kind === 'note') __n++; }; return [typeof SMP, l.mod, l.pad, l.notes[2]].join(); })()`);
  await p.tap('#tfPlay'); await sleep(1200);
  const ran = await p.ev(`(function(){ var n = __n; TF.stop(); return n; })()`);
  ok('with the sampler off, a saved SAMPLER lane plays without an error', p.errors.length === 0 && without === 'undefined,sampler,3,2' && ran >= 2, [without, ran, p.errors]);
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
