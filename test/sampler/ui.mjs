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

  ok('no page errors', off.errors.length + p.errors.length + s.errors.length === 0, [off.errors, p.errors, s.errors]);
  await p.load('/?sampler=off'); yes('?sampler=off removes it', await p.ev(`!document.querySelector('.tab[data-tab="sampler"]')`));
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
