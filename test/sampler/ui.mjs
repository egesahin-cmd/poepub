// SAMPLER in a real browser: the per-phone switch, the tab's layout arithmetic, touch.
//   node test/sampler/ui.mjs
// The switch lives in localStorage, which every page of this test browser shares. So `off` is
// opened before any page sets the switch and is never reloaded, and the two closing checks
// (the error count, then ?sampler=off) stay the LAST lines: new checks go above them.
import { rig } from '../link/rig.mjs';
import { run, sleep, HELPERS } from './helpers.mjs';

const { startServer, openBrowser, page, ok, until, finish } = rig({ port: 3084, debugPort: 9398 });
/* For a check whose result is a plain yes/no: only a real `true` passes (a page error comes back as an object). */
const yes = (label, v) => ok(label, v === true, v);

try {
  await startServer(); await openBrowser();

  const off = await page('/');
  yes('off: no tab, no sampler code on the page', await off.ev(`!document.querySelector('.tab[data-tab="sampler"]') && typeof SMP === 'undefined' && typeof SMPUI === 'undefined' && !document.querySelector('script[src*="sampler"]')`));
  const p = await page('/?sampler=on');
  await until('on: the tab code arrives', p, `typeof SMPUI === 'object'`);
  await p.ev(`try{dismissLanding()}catch(e){}; switchTab('sampler'); 1`);
  const g = await p.ev(`(function(){ var pads=[].slice.call(document.querySelectorAll('.smp-pad')), bad=[];
    pads.forEach(function(c){ var r=c.getBoundingClientRect(), hit=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
      if ((hit!==c && !c.contains(hit)) || Math.abs(r.width-r.height)>1 || r.bottom>innerHeight || r.right>innerWidth) bad.push(c.dataset.i); });
    var r0=document.querySelector('.smp-pad[data-i="0"]').getBoundingClientRect(), r15=document.querySelector('.smp-pad[data-i="15"]').getBoundingClientRect();
    return { n: pads.length, bad: bad, mpc: r0.left < r15.left && r0.top > r15.top,
      screen: document.querySelector('.smp-screen').offsetHeight, scroll: document.getElementById('modSampler').scrollHeight > document.getElementById('modSampler').clientHeight + 1,
      tabs: [].slice.call(document.querySelectorAll('.tabs>.tab')).map(function(t){ return t.scrollWidth <= t.clientWidth; }),
      zones: ['.smp-strip','.smp-screen','.smp-pages','.smp-modes','.smp-pads','.smp-nz'].every(function(s){ return !!document.querySelector(s); }) }; })()`);
  ok('16 pads, square, hit-testable, on screen', g.n === 16 && g.bad.length === 0, g);
  ok('pad 01 is bottom-left, 16 top-right', g.mpc === true);
  ok('screen is 150 px at 390x844, nothing scrolls, all zones exist', g.screen === 150 && g.scroll === false && g.zones === true, g);
  ok('five tab names fit', g.tabs.length === 5 && g.tabs.every(Boolean), g.tabs);
  await p.load('/'); yes('the switch is remembered', await p.ev(`!!document.querySelector('.tab[data-tab="sampler"]')`));
  const s = await page('/?sampler=on', { width: 375, height: 553 });
  await until('small phone: code arrives', s, `typeof SMPUI === 'object'`);
  await s.ev(`try{dismissLanding()}catch(e){}; switchTab('sampler'); 1`);
  const sm = await s.ev(`[document.querySelector('.smp-screen').offsetHeight, document.querySelector('.smp-pad').offsetWidth, document.querySelector('.smp-nz').getBoundingClientRect().bottom <= innerHeight]`);
  ok('375x553: 110 px screen, pads at least 48 px, fader on screen', sm[0] === 110 && sm[1] >= 48 && sm[2] === true, sm);

  /* ── pads you can touch, and the WAVE screen (p was reloaded above: the tab is shut again) ── */
  await until('the engine is there', p, `typeof SMP === 'object' && typeof SMPUI === 'object'`); await p.ev(HELPERS);
  await p.ev(`try{dismissLanding()}catch(e){}; 1`);
  await p.tap('.tab[data-tab="sampler"]');                       // a real touch: opens the tab and lets audio start
  yes('opening the tab wakes the audio, so the first hit is not late', await run(p, `await __w(300); return !!AC && AC.state === 'running';`));
  yes('(a sound goes on pad 01)', await run(p, `await SMP.ready; var r = await SMP.savePad(0, __sine(1, 440, 48000), { name: 'sine' }); window.__hits = []; SMP._onPlay = function(i){ __hits.push(i); }; return r.ok;`));
  yes('a filled pad shows its name and its own waveform', await p.ev(`(function(){ var b = document.querySelector('.smp-pad[data-i="0"]'); return b.classList.contains('filled') && /sine/.test(b.textContent) && !!b.querySelector('svg path') && b.querySelector('svg path').getAttribute('d').length > 20; })()`));
  await p.tap('.smp-pad[data-i="3"]', 60, 80);
  yes('touching an empty pad plays nothing and selects nothing', await p.ev(`__hits.length === 0 && SMP.state.sel !== 3`));
  await p.ev(`SMPUI.select(2); 1`);
  await p.tap('.smp-pad[data-i="0"]', 60, 80);
  yes('touching a filled pad plays it, lights it and selects it', await p.ev(`(function(){ var b = document.querySelector('.smp-pad[data-i="0"]'); return __hits.join() === '0' && SMP.state.sel === 0 && b.classList.contains('sel') && b.classList.contains('on') && SMP._voices(0) === 1; })()`));
  yes('the screen names the pad and shows the WAVE page with both handles', await p.ev(`/01/.test(document.querySelector('.smp-screen .smp-num').textContent) && document.querySelector('.smp-screen .smp-big').textContent === 'sine' && !!document.querySelector('.smp-screen .smp-wave canvas') && !!document.querySelector('.smp-hs') && !!document.querySelector('.smp-he')`));
  await p.tap('.smp-stop', 60, 150);
  yes('the stop key silences everything and the light goes out', await p.ev(`SMP._voices(0) === 0 && !document.querySelector('.smp-pad[data-i="0"]').classList.contains('on')`));
  const e0 = await p.ev(`SMP.state.pads[0].e`);
  await p.tap('.smp-pad[data-i="0"]', 60, 50);                   // it is sounding while S is dragged right through E
  await p.drag('.smp-hs', 400, 0);
  const se = await p.ev(`[SMP.state.pads[0].s, SMP.state.pads[0].e]`);
  ok('S moves, and can never cross E (10 ms kept between them)', se[0] > 0.1 && se[1] === e0 && se[1] - se[0] >= 0.01 - 1e-9, se);
  /* S and E now sit on top of each other: the direction of the drag picks the handle */
  await p.drag('.smp-hs', -400, 0);
  const se2 = await p.ev(`[SMP.state.pads[0].s, SMP.state.pads[0].e]`);
  ok('a closed region is pulled open to the left by S', se2[0] === 0 && se2[1] === e0, se2);
  await p.drag('.smp-he', -400, 0);
  const se3 = await p.ev(`[SMP.state.pads[0].s, SMP.state.pads[0].e]`);
  ok('E cannot cross S either', se3[0] === 0 && se3[1] >= 0.01 - 1e-9 && se3[1] < 0.02, se3);
  await p.drag('.smp-he', 400, 0);
  const se4 = await p.ev(`[SMP.state.pads[0].s, SMP.state.pads[0].e]`);
  ok('and is pulled open to the right by E, back to the whole sound exactly', se4[0] === 0 && se4[1] === e0, se4);
  await p.drag('.smp-he', -165, 0);
  const sn = await p.ev(`(function(){ var q = SMP.state.pads[0], d = SMP.buffers[0].getChannelData(0), i = Math.round(q.e * 48000); return [q.e, Math.abs(d[i]) < 0.05 || d[i] * d[i + 1] <= 0 || d[i - 1] * d[i] <= 0]; })()`);
  ok('a released handle lands on a zero crossing', sn[0] > 0.2 && sn[0] < 0.8 && sn[1] === true, sn);
  await p.tap('.smp-zoom');
  yes('ZOOM shows S to E with a margin, and back', await p.ev(`(function(){ var a = document.querySelector('.smp-zoom').classList.contains('on'), w = document.querySelector('.smp-wave').getBoundingClientRect(), s = document.querySelector('.smp-hs').getBoundingClientRect(), e = document.querySelector('.smp-he').getBoundingClientRect();
    return a && s.left - w.left < w.width * 0.15 && w.right - e.right < w.width * 0.15; })()`));
  await p.tap('.smp-zoom');
  yes('after all that the pad is not left lit and still plays', await run(p, `await __w(1100); var b = document.querySelector('.smp-pad[data-i="0"]'), dark = !b.classList.contains('on'); __hits.length = 0; SMP.play(0); await __w(60); var ok2 = __hits.length === 1; SMP.stopAll(); SMP._onPlay = null; return dark && ok2;`));

  ok('no page errors', off.errors.length + p.errors.length + s.errors.length === 0, [off.errors, p.errors, s.errors]);
  await p.load('/?sampler=off'); yes('?sampler=off removes it', await p.ev(`!document.querySelector('.tab[data-tab="sampler"]')`));
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
