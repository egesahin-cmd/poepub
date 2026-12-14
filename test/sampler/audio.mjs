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
  const ready = async (label) => { await until(label, p, `typeof SMPUI === 'object' && typeof SMPS === 'object'`); await p.ev(HELPERS); };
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

  ok('no page errors', off.errors.length + p.errors.length === 0, [off.errors, p.errors]);
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
