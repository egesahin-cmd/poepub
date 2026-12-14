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
  const sv = await run(p, `var r = await SMP.savePad(0, __sine(1, 440, 48000), { name: 'sine', src: 'file' }); return { ok: r.ok, cold: !AC };`);
  ok('saving a pad needs no audio context either', sv.ok === true && sv.cold === true, sv);
  /* A browser starts audio only after a real touch. Opening the tab is that touch, as it is on a phone. */
  const unlock = () => p.tap('.tab[data-tab="sampler"]');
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
  await p.load('/'); await ready('reloaded with a saved pad');
  yes('a saved pad is back after a reload, loaded without an audio context', await run(p, `await SMP.ready; return !!SMP.buffers[0] && !AC;`));
  await unlock();
  yes('and it plays', await run(p, `SMP.play(0); await __w(250); return (await __peak(FX.ports('sampler').tap, 150)) > 0.05;`));
  yes('(its audio is deleted behind its back)', await run(p, `await SMPS.delAudio(SMP.state.pads[0].id); SMPS.flush(); return true;`));
  await p.load('/'); await ready('reloaded with the audio gone');
  yes('a pad whose audio is gone is emptied and named', await run(p, `await SMP.ready; return SMP.missing.length === 1 && SMP.missing[0] === 0 && SMP.state.pads[0].id === null;`));

  ok('no page errors', off.errors.length + p.errors.length === 0, [off.errors, p.errors]);
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
