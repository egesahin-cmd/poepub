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
  yes('touching an empty pad plays nothing, selects nothing, and offers to get a sound for it', await p.ev(`__hits.length === 0 && SMP.state.sel !== 3 && SMPGET.target === 3`));
  await p.ev(`SMPGET.close(); 1`);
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

  /* ── GET, the take view, and FILE ── */
  await until('the GET sheet code is there', p, `typeof SMPGET === 'object'`);
  const tk = await run(p, `await SMP.clearPad(0); SMPGET.open(0);
    var ok1 = await SMPGET.fromFile(__wavFile(__sine(2, 330, 44100), 'hum.wav')), t0 = SMPGET.target;
    var se = [SMPGET.takeBuffer.duration, document.querySelector('.smp-take-save').textContent, !!document.querySelector('.smp-take .smp-wave canvas')];
    document.querySelector('.smp-take-save').click(); await __w(300);
    return { ok1: ok1, t0: t0, se: se, filled: !!SMP.buffers[0], name: SMP.state.pads[0].name, len: SMP.buffers[0] && SMP.buffers[0].duration, src: SMP.state.pads[0].meta && SMP.state.pads[0].meta.src,
      next: SMPGET.target, stillOpen: !!document.querySelector('.smp-take'), label: document.querySelector('.smp-take-save').textContent };`);
  ok('a file becomes a take with its waveform', tk.ok1 === true && tk.t0 === 0 && Math.abs(tk.se[0] - 2) < 0.01 && tk.se[1] === 'SAVE TO PAD 01' && tk.se[2] === true, tk);
  ok('SAVE fills the pad with S to E and names it after the file', tk.filled === true && tk.name === 'hum' && tk.len > 1.9 && tk.len <= 2.001 && tk.src === 'file', tk);
  ok('the take stays open and aims at the next empty pad', tk.stillOpen === true && tk.next === 1 && tk.label === 'SAVE TO PAD 02', tk);
  yes('PLAY lets you hear the take on the sampler channel, and PLAY again stops it', await run(p, `document.querySelector('.smp-take-play').click(); await __w(200);
    var pk = await __peak(FX.ports('sampler').tap, 150); document.querySelector('.smp-take-play').click(); await __w(150); return pk > 0.05 && (await __peak(FX.ports('sampler').tap, 100)) < 0.001;`));
  await p.tap('.smp-get-x');
  yes('the cross closes the sheet and drops the take', await p.ev(`SMPGET.target === -1 && !document.querySelector('.smp-get') && SMPGET.takeBuffer === null`));
  await p.tap('.smp-pad[data-i="5"]');
  yes('a tap on an empty pad opens GET for that pad', await p.ev(`SMPGET.target === 5 && /PAD 06/.test(document.querySelector('.smp-get').textContent)`));
  await p.tap('.smp-get-x');
  await p.tap('.smp-getkey');
  yes('the strip GET key aims at the first empty pad when the selected one is filled', await p.ev(`SMP.state.sel === 0 && SMPGET.target === 1`));
  ok('a filled target reads REPLACE', await run(p, `SMPGET.open(0); await SMPGET.fromFile(__wavFile(__sine(1, 330, 44100), 'a.wav')); return document.querySelector('.smp-take-save').textContent;`), 'REPLACE PAD 01');
  yes('over 30 seconds cannot be saved', await run(p, `SMPGET.open(3); await SMPGET.fromFile(__wavFile(__sine(31, 200, 8000), 'long.wav')); document.querySelector('.smp-take-save').click();
    await __w(200); return SMPGET.msg === '30 seconds at most' && SMP.buffers[3] === null && document.querySelector('.smp-get-note').textContent === '30 seconds at most';`));
  yes('a save that cannot be stored says so and keeps the take', await run(p, `var real = SMPS.putAudio; SMPS.putAudio = function(){ return Promise.reject(new Error('q')); };
    SMPGET.open(3); await SMPGET.fromFile(__wavFile(__sine(1, 200, 8000), 'x.wav')); document.querySelector('.smp-take-save').click();
    await __w(200); SMPS.putAudio = real;
    return SMPGET.msg === 'Not saved: this phone would not store it' && !!document.querySelector('.smp-take') && SMP.buffers[3] === null && !document.querySelector('.smp-pad[data-i="3"]').classList.contains('filled');`));
  yes('two quick taps on SAVE fill one pad, not two', await run(p, `SMPGET.open(3); await SMPGET.fromFile(__wavFile(__sine(1, 200, 8000), 'dbl.wav')); var k = document.querySelector('.smp-take-save'); k.click(); k.click();
    await __w(400); return !!SMP.buffers[3] && SMP.buffers[4] === null; `));
  const odd = await run(p, `var out = {};
    SMPGET.open(4); out.empty = await SMPGET.fromFile(new File([], 'e.wav')); out.emptyMsg = SMPGET.msg;
    out.text = await SMPGET.fromFile(new File(['hello'], 'n.wav')); out.textMsg = SMPGET.msg;
    out.mov = await SMPGET.fromFile(new File([new Uint8Array(64)], 'clip.mov')); out.movMsg = SMPGET.msg;
    out.noTake = SMPGET.takeBuffer === null && !document.querySelector('.smp-take');
    out.k8 = await SMPGET.fromFile(__wavFile(__sine(1, 100, 8000), 'k8.wav')); out.k8dur = SMPGET.takeBuffer.duration;
    out.k96 = await SMPGET.fromFile(__wavFile(__sine(1, 100, 96000), 'k96.wav')); out.k96dur = SMPGET.takeBuffer.duration;
    var st = new AudioBuffer({ length: 22050, numberOfChannels: 2, sampleRate: 44100 }); st.getChannelData(1).fill(0.25);
    out.st = await SMPGET.fromFile(__wavFile(st, 'two.wav')); out.stCh = SMPGET.takeBuffer.numberOfChannels;
    out.sheet = !!document.querySelector('.smp-get'); SMPGET.close(); return out;`);
  ok('empty, not-audio and .mov files each give one plain line and no take', odd.empty === false && odd.emptyMsg === 'This file has no sound in it' && odd.text === false && odd.mov === false &&
    odd.textMsg === 'Could not read this file. Use MP4, M4A, MP3 or WAV' && odd.movMsg === odd.textMsg && odd.noTake === true && odd.sheet === true, odd);
  ok('8 kHz and 96 kHz files keep their length, stereo stays stereo', odd.k8 === true && odd.k96 === true && Math.abs(odd.k8dur - 1) < 0.002 && Math.abs(odd.k96dur - 1) < 0.002 && odd.st === true && odd.stCh === 2, odd);

  /* On a small phone the sheet rises right under the finger that asked for it. That same tap must not press a key in it. */
  await until('small phone: the sheet code is there', s, `typeof SMPGET === 'object' && typeof SMP === 'object'`);
  await s.ev(`window.__in = []; document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('.smp-get')) __in.push(e.target.className || e.target.tagName); }, true); 1`);
  const ghost = [];
  for (const i of [0, 1, 2, 3, 4, 7]) {
    await s.tap('.smp-pad[data-i="' + i + '"]');
    ghost.push(await s.ev(`(function(){ var r = [SMPGET.target, !!document.querySelector('.smp-get'), __in.join()]; SMPGET.close(); __in.length = 0; return r; })()`));
  }
  ok('the tap that opens GET never presses anything inside it', ghost.every((g, k) => g[0] === [0, 1, 2, 3, 4, 7][k] && g[1] === true && g[2] === ''), ghost);

  ok('no page errors', off.errors.length + p.errors.length + s.errors.length === 0, [off.errors, p.errors, s.errors]);
  await p.load('/?sampler=off'); yes('?sampler=off removes it', await p.ev(`!document.querySelector('.tab[data-tab="sampler"]')`));
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
