// SAMPLER in a real browser: the per-phone switch, the tab's layout arithmetic, touch.
//   node test/sampler/ui.mjs
// The switch lives in localStorage, which every page of this test browser shares. So `off` is
// opened before any page sets the switch and is never reloaded, and the two closing checks
// (the error count, then ?sampler=off) stay the LAST lines: new checks go above them.
import { rig } from '../link/rig.mjs';
import { run, sleep, HELPERS } from './helpers.mjs';

/* MIC is tested against Chrome's pretend microphone, with its permission question answered yes. */
const { startServer, openBrowser, page, ok, until, finish } = rig({ port: 3084, debugPort: 9398, chromeArgs: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
/* For a check whose result is a plain yes/no: only a real `true` passes (a page error comes back as an object). */
const yes = (label, v) => ok(label, v === true, v);
/* For a check on one value: it must be exactly `want`. */
const same = (label, got, want) => ok(label, got === want, got);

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
      zones: ['.smp-strip','.smp-screen','.smp-pages','.smp-modes','.smp-pads'].every(function(s){ return !!document.querySelector(s); }) && !document.querySelector('.smp-nz'),
      foot: innerHeight - document.querySelector('.smp-pad[data-i="0"]').getBoundingClientRect().bottom }; })()`);
  ok('16 pads, square, hit-testable, on screen', g.n === 16 && g.bad.length === 0, g);
  ok('pad 01 is bottom-left, 16 top-right', g.mpc === true);
  ok('screen is 150 px at 390x844, nothing scrolls, all zones exist and there is no NOISIFY row', g.screen === 150 && g.scroll === false && g.zones === true && g.foot >= 10, g);
  ok('five tab names fit', g.tabs.length === 5 && g.tabs.every(Boolean), g.tabs);
  await p.load('/'); yes('the switch is remembered', await p.ev(`!!document.querySelector('.tab[data-tab="sampler"]')`));
  const s = await page('/?sampler=on', { width: 375, height: 553 });
  await until('small phone: code arrives', s, `typeof SMPUI === 'object'`);
  await s.ev(`try{dismissLanding()}catch(e){}; switchTab('sampler'); 1`);
  const sm = await s.ev(`[document.querySelector('.smp-screen').offsetHeight, document.querySelector('.smp-pad').offsetWidth, innerHeight - document.querySelector('.smp-pad[data-i="0"]').getBoundingClientRect().bottom]`);
  ok('375x553: 110 px screen, pads of 60 px or more, the bottom row clear of the edge', sm[0] === 110 && sm[1] >= 60 && sm[1] <= 64 && sm[2] >= 10, sm);
  /* On a small phone the sheet rises right under the finger that asked for it. That same tap must not press a key in it.
     (Here, while every pad is empty: the two pages are two tabs of one browser, and have one kit.) */
  await until('small phone: the sheet code is there', s, `typeof SMPGET === 'object' && typeof SMP === 'object'`);
  await s.ev(`window.__in = []; document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('.smp-get')) __in.push(e.target.className || e.target.tagName); }, true); 1`);
  const ghost = [];
  for (const i of [0, 1, 2, 3, 4, 7]) {
    await s.tap('.smp-pad[data-i="' + i + '"]');
    ghost.push(await s.ev(`(function(){ var r = [SMPGET.target, !!document.querySelector('.smp-get'), __in.join()]; SMPGET.close(); __in.length = 0; return r; })()`));
  }
  ok('the tap that opens GET never presses anything inside it', ghost.every((g, k) => g[0] === [0, 1, 2, 3, 4, 7][k] && g[1] === true && g[2] === ''), ghost);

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
  same('a filled target reads REPLACE', await run(p, `SMPGET.open(0); await SMPGET.fromFile(__wavFile(__sine(1, 330, 44100), 'a.wav')); return document.querySelector('.smp-take-save').textContent;`), 'REPLACE PAD 01');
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

  /* where the hits are: ticks on the take and on the WAVE page, and S on the first hit past a noisy room */
  const ticks = `function ticks(box) { var cv = box.querySelector('canvas'), k = cv.width / box.clientWidth, d = cv.getContext('2d').getImageData(0, Math.round(1.5 * k), cv.width, 1).data, n = 0, on = false;
    for (var i = Math.round(4 * k); i < cv.width - 4 * k; i++) { var ink = d[i * 4 + 3] > 60; if (ink && !on) n++; on = ink; } return n; }`;
  const ht = await run(p, `${ticks} SMPGET.open(4); await SMPGET.fromFile(__wavFile(__room(1, 120, 4, 44100), 'room.wav')); var o = { heard: await __till(function () { return !!SMPGET.takeOnsets; }) };
    o.n = SMPGET.takeOnsets && SMPGET.takeOnsets.filter(function (t) { return t > 0.5; }).length; o.onTake = ticks(document.querySelector('.smp-take .smp-wave'));
    document.querySelector('.smp-take-save').click(); await __till(function () { return !!SMP.buffers[4]; }); o.lead = SMP.buffers[4] ? __loud(SMP.buffers[4]) : null; SMPGET.close();
    SMPUI.select(4); SMPUI.page('wave'); o.pad = await __till(function () { return !!SMP.onsets[4]; }); await __w(60); o.np = SMP.onsets[4] && SMP.onsets[4].length; o.onWave = ticks(document.querySelector('.smp-screen .smp-wave')); return o;`);
  /* on the take S stands in the middle of the picture, so its own line is counted with the three ticks after it */
  ok('a take shows where its hits are, and S goes past the noisy room to just before the first', ht.heard === true && ht.n === 4 && ht.onTake === 4 && ht.lead > 0.004 && ht.lead < 0.012, ht);
  ok('the saved pad has them too, drawn on the WAVE page', ht.pad === true && ht.np === 4 && ht.onWave === 3, ht);
  const hm = await run(p, `SMPGET.open(5); await SMPGET.fromFile(__wavFile(__room(1, 120, 4, 44100), 'room.wav')); var box = document.querySelector('.smp-take .smp-wave'), r = box.getBoundingClientRect(), y = r.top + 30;
    function pe(t, x) { box.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y })); }
    var early = !SMPGET.takeOnsets; pe('pointerdown', r.left + 4); pe('pointermove', r.left + 4 + r.width * 0.1); pe('pointerup', r.left + 4 + r.width * 0.1);
    var foot = document.querySelector('.smp-take .smp-sfoot').textContent; await __till(function () { return !!SMPGET.takeOnsets; }); await __w(50);
    var o = { early: early, foot: foot, after: document.querySelector('.smp-take .smp-sfoot').textContent, heard: !!SMPGET.takeOnsets }; SMPGET.close(); await SMP.clearPad(4); SMPUI.select(0); return o;`);
  ok('a handle moved before the hits are known stays where the hand put it', hm.early === true && hm.heard === true && /^2\.7\d s selected0:00\.3/.test(hm.foot) && hm.after === hm.foot, hm);

  /* ── PAD and ENV pages, the mode keys, the ··· menu (pad 01 holds 'hum', 2 s; pad 04 holds 'dbl') ── */
  const names = await p.ev(`(function(){ SMPUI.select(0); var o = {}; ['pad', 'env'].forEach(function (pg) { SMPUI.page(pg);
    o[pg] = [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-top')).map(function(e){ return e.textContent; }).join(); o[pg + 'On'] = document.querySelector('.smp-pg.on').dataset.p; });
    o.vals = [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-lbl')).map(function(e){ return e.textContent; }).join();
    o.live = ['pad', 'env'].every(function (pg) { return !document.querySelector('.smp-pg[data-p="' + pg + '"]').classList.contains('smp-soon'); }); return o; })()`);
  ok('PAD has VOL PITCH FINE TONE; ENV has ATTACK DECAY BEND BEND TIME', names.pad === 'VOL,PITCH,FINE,TONE' && names.env === 'ATTACK,DECAY,BEND,BEND TIME' && names.padOn === 'pad' && names.envOn === 'env' && names.live === true, names);
  ok('ENV reads a new pad as: no attack, full decay, no bend', names.vals === '0 ms,full,0,30 ms', names);
  await p.ev(`SMPUI.page('pad'); window.__kn = document.querySelector('.smk[data-k="pitch"]'); 1`);
  await p.drag('.smk[data-k="pitch"]', 0, -40);
  await p.drag('.smk[data-k="tone"]', 0, 40);
  const kn = await p.ev(`(function(){ var q = SMP.state.pads[0], o = { pitch: q.pitch, tone: q.tone, same: __kn.isConnected && __kn === document.querySelector('.smk[data-k="pitch"]'),
      txt: [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-lbl')).map(function(e){ return e.textContent; }).join(), api: SMPUI.knobs.pad.pitch.get() };
    SMPUI.select(3); o.other = SMPUI.knobs.pad.pitch.get(); SMPUI.select(0); o.back = SMPUI.knobs.pad.pitch.get(); return o; })()`);
  ok('a knob is dragged up and down, writes the pad and reads out in its own units', kn.pitch === 12 && kn.tone === -50 && kn.txt === '80,+12,0,lp 2.0k' && kn.api === 12, kn);
  ok('turning a knob never rebuilds the page under the finger; another pad shows its own values', kn.same === true && kn.other === 0 && kn.back === 12, kn);
  await p.ev(`SMP.set(0, 'tone', 0); 1`);
  await p.tap('.smp-mode[data-k="hold"]');
  ok('HOLD key writes the pad, and DECAY then reads RELEASE', await p.ev(`SMP.state.pads[SMP.state.sel].hold === true && (SMPUI.page('env'), document.querySelectorAll('.smp-screen .fxk-top')[1].textContent === 'RELEASE')`));
  yes('the HOLD key stays down, and RELEASE at the top of its travel reads off, not full', await p.ev(`document.querySelector('.smp-mode[data-k="hold"]').classList.contains('on') && document.querySelectorAll('.smp-screen .smk .fxk-lbl')[1].textContent === 'off'`));
  await p.tap('.smp-mode[data-k="loop"]'); await p.tap('.smp-mode[data-k="rev"]');
  const mk = await p.ev(`(function(){ var q = SMP.state.pads[0], o = { loop: q.loop, rev: q.rev, copy: !!SMP._rev(0), mark: document.querySelector('.smp-pad[data-i="0"] .smp-pt').textContent,
      on: ['hold', 'loop', 'rev'].map(function (k) { return document.querySelector('.smp-mode[data-k="' + k + '"]').classList.contains('on'); }).join(), warp: document.querySelector('.smp-mode[data-k="warp"]').classList.contains('smp-soon') };
    SMPUI.select(3); o.other = ['hold', 'loop', 'rev'].map(function (k) { return document.querySelector('.smp-mode[data-k="' + k + '"]').classList.contains('on'); }).join();
    SMPUI.select(5); o.idle = ['hold', 'loop', 'rev'].every(function (k) { return document.querySelector('.smp-mode[data-k="' + k + '"]').classList.contains('smp-idle'); });
    SMPUI.select(0); o.live = ['hold', 'loop', 'rev'].every(function (k) { return !document.querySelector('.smp-mode[data-k="' + k + '"]').classList.contains('smp-idle'); }); return o; })()`);
  ok('LOOP and REV keys write the pad; the keys show the selected pad and rest on an empty one', mk.loop === true && mk.rev === true && mk.copy === true && /∞/.test(mk.mark) &&
    mk.on === 'true,true,true' && mk.other === 'false,false,false' && mk.idle === true && mk.live === true && mk.warp === false, mk);
  yes('with LOOP on and HOLD off the DECAY knob has nothing to act on, and shows it', await p.ev(`(function(){ SMPUI.page('env'); SMP.set(0, 'hold', false); var k = document.querySelector('.smk[data-k="dec"]'), dead = k.classList.contains('fxk-inert');
    SMP.set(0, 'hold', true); return dead && !k.classList.contains('fxk-inert'); })()`));
  await p.tap('.smp-mode[data-k="loop"]'); await p.tap('.smp-mode[data-k="rev"]');
  const full = await run(p, `var o = { off: [SMP.state.pads[0].loop, SMP.state.pads[0].rev, SMP._rev(0)] }, cap = SMPC.LIM.mem; SMPC.LIM.mem = SMP.mem() + 10;
    document.querySelector('.smp-mode[data-k="rev"]').click(); SMPC.LIM.mem = cap; await __w(50);
    o.rev = SMP.state.pads[0].rev; o.on = document.querySelector('.smp-mode[data-k="rev"]').classList.contains('on'); o.says = (document.querySelector('.smp-screen .smp-note') || {}).textContent; return o;`);
  ok('a second tap switches a mode off; REV that would not fit in memory says so and stays off', full.off[0] === false && full.off[1] === false && full.off[2] === null && full.rev === false && full.on === false && full.says === 'Memory is full. Clear a pad first', full);

  await p.ev(`SMPUI.page('wave'); 1`);
  await p.tap('.smp-dots');
  const mn = await run(p, `await __w(100); var m = document.querySelector('.smp-menu'); if (!m) return 'no menu';
    return { items: [].slice.call(m.querySelectorAll('[data-a]')).map(function(b){ return b.dataset.a; }).join(), head: m.querySelector('.smp-menu-head').textContent, store: m.querySelector('.smp-menu-store').textContent };`);
  ok('the ··· key opens the menu for the selected pad, with the storage line', mn.items === 'info,copy,clear,wav,backup,restore' && /PAD 01/.test(mn.head) && /hum/.test(mn.head) &&
    (mn.store === 'storage: kept' || mn.store === 'storage: may be cleared, add to Home Screen'), mn);
  await p.tap('.smp-menu [data-a="info"]');
  yes('INFO gives the name, the length and where the sound came from', await p.ev(`(function(){ var t = document.querySelector('.smp-menu-info').textContent; return /hum/.test(t) && /2\\.00 s/.test(t) && /file/.test(t); })()`));
  await p.tap('.smp-menu-x');
  await p.ev(`SMP.state.pads[3].meta = { src: 'freesound', name: 'dbl', author: 'someone', licence: 'CC BY 4.0', url: 'https://freesound.org/s/1/' }; SMPUI.select(3); 1`);
  await p.tap('.smp-dots'); await p.tap('.smp-menu [data-a="info"]');
  yes('for a Freesound sound INFO also gives the author, the licence and the page address', await p.ev(`(function(){ var b = document.querySelector('.smp-menu-info'), t = b.textContent, a = b.querySelector('a');
    return /someone/.test(t) && /CC BY 4\\.0/.test(t) && !!a && a.getAttribute('href') === 'https://freesound.org/s/1/' && a.target === '_blank'; })()`));
  await p.tap('.smp-shade');
  yes('a tap beside the menu shuts it', await p.ev(`!document.querySelector('.smp-menu') && !document.querySelector('.smp-shade')`));

  await p.ev(`SMPUI.select(0); __hits.length = 0; SMP._onPlay = function (i) { __hits.push(i); }; 1`);
  await p.tap('.smp-dots'); await p.tap('.smp-menu [data-a="copy"]');
  const cp0 = await p.ev(`[!document.querySelector('.smp-menu'), (document.querySelector('.smp-screen .smp-say') || {}).textContent]`);
  await p.tap('.smp-pad[data-i="3"]');
  const cp1 = await p.ev(`[SMP.state.sel, __hits.length, (document.querySelector('.smp-screen .smp-note') || {}).textContent, !!document.querySelector('.smp-copy-x')]`);
  await p.tap('.smp-pad[data-i="6"]');
  const cp2 = await run(p, `await __w(50); return { same: SMP.state.pads[6].id === SMP.state.pads[0].id && SMP.buffers[6] === SMP.buffers[0], sel: SMP.state.sel, hits: __hits.length, get: SMPGET.target,
    over: !document.querySelector('.smp-copy-x'), says: (document.querySelector('.smp-screen .smp-note') || {}).textContent, hold: SMP.state.pads[6].hold };`);
  ok('COPY TO shuts the menu and asks for an empty pad', cp0[0] === true && cp0[1] === 'tap an empty pad to copy 01 there', cp0);
  ok('a full pad is refused while copying: nothing plays, nothing is replaced', cp1[0] === 0 && cp1[1] === 0 && cp1[2] === 'Pad 04 is full. Clear it first' && cp1[3] === true, cp1);
  ok('an empty pad takes the copy with its settings, becomes the selected pad, and GET stays shut', cp2.same === true && cp2.sel === 6 && cp2.hits === 0 && cp2.get === -1 && cp2.over === true && cp2.says === 'Copied to pad 07' && cp2.hold === true, cp2);
  await p.tap('.smp-dots'); await p.tap('.smp-menu [data-a="copy"]'); await p.tap('.smp-copy-x');
  await p.tap('.smp-pad[data-i="3"]', 60, 80);
  const cx = await p.ev(`(function(){ var r = [!document.querySelector('.smp-copy-x'), __hits.join(), SMP.state.sel]; SMP._onPlay = null; return r; })()`);
  ok('CANCEL leaves copying, and pads play again', cx[0] === true && cx[1] === '3' && cx[2] === 3, cx);
  await p.tap('.smp-stop', 60, 150);

  await p.ev(`SMPUI.select(6); 1`);
  await p.tap('.smp-dots'); await p.tap('.smp-menu [data-a="clear"]');
  const c1 = await p.ev(`[!!SMP.buffers[6], document.querySelector('.smp-menu [data-a="clear"]').textContent]`);
  await p.tap('.smp-menu [data-a="clear"]');
  const c2 = await run(p, `await __w(100); return [SMP.buffers[6] === null, !document.querySelector('.smp-menu'), !!SMP.buffers[0], (document.querySelector('.smp-screen .smp-note') || {}).textContent];`);
  ok('CLEAR asks once, then empties the pad and shuts the menu', c1[0] === true && c1[1] === 'CLEAR PAD 07? TAP AGAIN' && c2[0] === true && c2[1] === true && c2[2] === true && c2[3] === 'Cleared pad 07', [c1, c2]);
  await p.tap('.smp-dots');
  yes('for an empty pad the menu offers nothing to do with it', await p.ev(`['info', 'copy', 'clear', 'wav'].every(function (a) { return document.querySelector('.smp-menu [data-a="' + a + '"]').classList.contains('smp-idle'); }) && /empty/.test(document.querySelector('.smp-menu-head').textContent)`));
  await p.tap('.smp-menu-x');

  await p.ev(`SMPUI.select(0); SMP.set(0, 's', 0.5); window.__dl = []; HTMLAnchorElement.prototype.click = function () { __dl.push([this.download, this.href]); }; 1`);
  await p.tap('.smp-dots'); await p.tap('.smp-menu [data-a="wav"]');
  const wv = await run(p, `await __w(100); if (!__dl.length) return 'no download'; var ab = await (await fetch(__dl[0][1])).arrayBuffer(), dv = new DataView(ab), q = SMP.state.pads[0], b = SMP.buffers[0];
    var frames = Math.round(q.e * b.sampleRate) - Math.round(q.s * b.sampleRate);
    return { name: __dl[0][0], riff: String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)), sr: dv.getUint32(24, true), srWant: b.sampleRate, ch: dv.getUint16(22, true), bytes: ab.byteLength, want: 44 + frames * b.numberOfChannels * 2, chWant: b.numberOfChannels,
      shut: !document.querySelector('.smp-menu'), says: (document.querySelector('.smp-screen .smp-note') || {}).textContent, s: q.s };`);
  ok('EXPORT WAV hands over S to E as a WAV file named after the pad', wv.name === 'hum.wav' && wv.riff === 'RIFF' && wv.sr === wv.srWant && wv.ch === wv.chWant && wv.bytes === wv.want && wv.s > 0.4 && wv.shut === true && wv.says === 'Exported hum.wav', wv);

  /* ── BACKUP KIT and RESTORE KIT ── */
  await p.ev(`window.__says = function () { return (document.querySelector('.smp-screen .smp-note') || {}).textContent; }; window.__key = function (a) { var b = document.querySelector('.smp-menu [data-a="' + a + '"]'); return b ? b.textContent + (b.classList.contains('smp-idle') ? ' (idle)' : '') : 'no such key'; };
    window.__names = function () { return SMP.state.pads.map(function (q, i) { return SMP.buffers[i] ? i + q.name + ':' + q.vol : ''; }).filter(String).join(); };
    window.__pick = async function (file) { var i = document.querySelector('.smp-menu [data-a="restore"] input'), dt = new DataTransfer(); dt.items.add(file); i.files = dt.files; i.dispatchEvent(new Event('change')); await __w(400); }; 1`);
  await p.tap('.smp-dots'); await p.tap('.smp-menu [data-a="backup"]');
  const kOut = await run(p, `await __till(function () { return __dl.length > 1; }); var d = new Date(), n2 = function (n) { return (n < 10 ? '0' : '') + n; }, f = __dl[1], b = await (await fetch(f[1])).arrayBuffer(); window.__kit = new File([b], f[0]);
    return { name: f[0], want: 'phonelab-kit-' + d.getFullYear() + n2(d.getMonth() + 1) + n2(d.getDate()) + '.psk', pads: SMPC.unpackKit(b).state.pads.map(function (q, i) { return q.id ? i + q.name + ':' + q.vol : ''; }).filter(String).join(), here: __names(), shut: !document.querySelector('.smp-menu'), says: __says() };`);
  ok('BACKUP KIT hands over the whole kit as one file, named after the day', kOut.name === kOut.want && kOut.pads === kOut.here && kOut.here !== '' && kOut.shut === true && kOut.says === 'Backed up 2 pads', kOut);
  await p.ev(`window.__b3 = SMP.buffers[3]; SMP.buffers[3] = null; 1`); await p.tap('.smp-dots'); await p.tap('.smp-menu [data-a="backup"]');
  same('a pad whose sound could not be read on this visit is not in the file, and the screen says so', await run(p, `await __till(function () { return __dl.length > 2; }); await __w(50); SMP.buffers[3] = __b3; return __says();`), 'Backed up 1 pad, without 04: no sound could be read there');
  await p.ev(`SMP.set(0, 'vol', 11); SMP.clearPad(3); 1`); await p.tap('.smp-dots');
  const kAsk = await run(p, `var o = { before: __names() }; await __pick(__kit); o.asks = __key('restore'); o.still = __names(); return o;`);
  await p.tap('.smp-menu [data-a="restore"]');
  const kIn = await run(p, `await __till(function () { return /^Restored/.test(__says()); }); return { names: __names(), shut: !document.querySelector('.smp-menu'), says: __says(), thumbs: document.querySelectorAll('.smp-pad svg').length };`);
  ok('RESTORE KIT reads the file, says what is in it and asks once', kAsk.asks === 'REPLACE WITH 2 PADS? TAP AGAIN' && kAsk.still === kAsk.before && kAsk.before !== kOut.here, kAsk);
  ok('then the kit is the one in the file', kIn.names === kOut.here && kIn.shut === true && kIn.says === 'Restored 2 pads' && kIn.thumbs === 2, kIn);
  await p.tap('.smp-dots');
  const kBad = await run(p, `await __pick(__wavFile(__sine(0.1, 300, 8000), 'a.wav')); return { names: __names(), shut: !document.querySelector('.smp-menu'), says: __says() };`);
  ok('any other file is refused, and nothing changes', kBad.names === kOut.here && kBad.shut === true && kBad.says === 'That file cannot be read as a kit', kBad);
  await run(p, `for (var i = 0; i < 16; i++) await SMP.clearPad(i); return true;`); await p.tap('.smp-dots');
  const kNone = await run(p, `var o = { backup: __key('backup'), restore: __key('restore') }; await __pick(__kit); await __till(function () { return /^Restored/.test(__says()); }); o.names = __names(); o.shut = !document.querySelector('.smp-menu'); return o;`);
  ok('an empty kit cannot be backed up, and is filled from a file without a question', kNone.backup === 'BACKUP KIT (idle)' && kNone.restore === 'RESTORE KIT' && kNone.names === kOut.here && kNone.shut === true, kNone);

  /* ── BUS page: the fader, the EQ and the three sends ── */
  const bp = await p.ev(`(function(){ SMPUI.select(0); SMPUI.page('bus'); var o = {};
    o.names = [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-top')).map(function(e){ return e.textContent; }).join();
    o.vals = [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-lbl')).map(function(e){ return e.textContent; }).join();
    o.live = !document.querySelector('.smp-pg[data-p="bus"]').classList.contains('smp-soon') && document.querySelector('.smp-pg.on').dataset.p === 'bus';
    o.units = ['drive', 'comp', 'verb'].every(function (u) { return !!document.querySelector('.smp-screen .smk.u-' + u); }); return o; })()`);
  ok('BUS has VOL LO MID HI and the three sends, in their units', bp.names === 'VOL,LO,MID,HI,DRIVE,COMP,REV' && bp.vals === '80,0 dB,0 dB,0 dB,0,0,0' && bp.live === true && bp.units === true, bp);
  await p.drag('.smk[data-k="vol"]', 0, 32);
  await p.drag('.smk[data-k="mid"]', 0, -40);
  await p.drag('.smk[data-k="verb"]', 0, -48);
  const bk = await p.ev(`(function(){ var i = MIX_CH.findIndex(function (c) { return c.key === 'sampler'; });
    var o = { vol: [smpBusVol, SMP.state.bus.vol, document.getElementById('mxT' + i).style.top].join(), mid: SMP.state.bus.mid, verb: FX.amt('verb', 'sampler'), mixKnob: FX.knobOf('verb', 'sampler').get(),
      txt: [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-lbl')).map(function(e){ return e.textContent; }).join() };
    FX.setAmt('drive', 'sampler', 25); updMix(i, 90); SMPUI.render(); o.back = [SMPUI.knobs.bus.drive.get(), SMPUI.knobs.bus.vol.get()].join();
    FX.setAmt('drive', 'sampler', 0); FX.setAmt('verb', 'sampler', 0); SMP.setBus('mid', 0); SMP.setBus('vol', 80); return o; })()`);
  ok('BUS knobs write the bus, the mixer fader and the mixer send knobs', bk.vol === '60,60,40%' && bk.mid === 6 && bk.verb === 30 && bk.mixKnob === 30 && bk.txt === '60,0 dB,+6 dB,0 dB,0,0,30', bk);
  ok('and what the mixer changes is on the BUS page when it is next drawn', bk.back === '25,90', bk);

  /* ── RATIO page: ON, and seven knobs ── */
  const rp = await p.ev(`(function(){ SMPUI.select(5); SMPUI.page('ratio'); var o = {};
    o.names = [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-top')).map(function(e){ return e.textContent; }).join();
    o.vals = [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-lbl')).map(function(e){ return e.textContent; }).join();
    o.head = document.querySelector('.smp-screen .smp-big').textContent; o.key = !!document.querySelector('.smp-screen .smp-rf-on') && !document.querySelector('.smp-screen .smp-rf-on').classList.contains('on');
    o.live = !document.querySelector('.smp-pg[data-p="ratio"]').classList.contains('smp-soon'); return o; })()`);
  ok('RATIO has ON and Q FROM TO MIX TILT SPREAD OCT at NOISE\'s defaults, whatever pad is selected', rp.names === 'Q,FROM,TO,MIX,TILT,SPREAD,OCT' && rp.vals === '12,1,32,100,0.40,0.00,0' && rp.head === 'ratio filter' && rp.key === true && rp.live === true, rp);
  await p.tap('.smp-rf-on');
  await p.drag('.smk[data-k="q"]', 0, -48);
  await p.drag('.smk[data-k="lo"]', 0, -160);
  await p.drag('.smk[data-k="spread"]', 0, -40);
  const rk = await p.ev(`(function(){ var r = SMP.state.ratio, o = { on: r.on, lit: document.querySelector('.smp-rf-on').classList.contains('on'), q: r.q, lo: r.lo, hi: r.hi, spread: r.spread,
      txt: [].slice.call(document.querySelectorAll('.smp-screen .smk .fxk-lbl')).map(function(e){ return e.textContent; }).join() };
    SMP.setRatio('on', false); SMP.setRatio('q', 12); SMP.setRatio('lo', 1); SMP.setRatio('spread', 0); SMPUI.select(0); return o; })()`);
  ok('ON switches the bank in; Q runs on a curve like NOISE\'s, FROM stops at TO, SPREAD reads in NOISE\'s unit', rk.on === true && rk.lit === true && rk.q === 59.13 && rk.lo === 32 && rk.hi === 32 && rk.spread === 50 &&
    rk.txt === '59,32,32,100,0.40,0.10,0', rk);

  ok('edits survive a reload', await run(p, `SMP.set(0, 'pitch', -7); await SMP.savePad(10, __sine(0.2, 200, 8000), { name: 'a' }); await SMP.savePad(11, __sine(0.2, 300, 8000), { name: 'b' });
    await SMPS.delAudio(SMP.state.pads[10].id); await SMPS.delAudio(SMP.state.pads[11].id); SMPUI.select(0); SMPS.flush(); return true;`) &&
    (await p.load('/'), await until('reloaded', p, `typeof SMP === 'object' && typeof SMPUI === 'object'`), await p.ev(HELPERS), await run(p, `await SMP.ready; return SMP.state.pads[0].pitch === -7 && SMP.state.pads[0].hold === true;`)));
  await p.ev(`try{dismissLanding()}catch(e){}; 1`);
  await p.tap('.tab[data-tab="sampler"]');
  yes('pads whose sound has gone from the phone are named once, on the screen', await run(p, `await __w(200); return (document.querySelector('.smp-screen .smp-note') || {}).textContent === 'pads 11, 12 lost their sound' && SMP.buffers[10] === null;`));

  /* ── the strip's tempo: TRACKER's own number ── */
  const again = async (label) => { await until(label, p, `typeof SMP === 'object' && typeof SMPUI === 'object' && typeof SMPGET === 'object'`); await p.ev(HELPERS); await p.ev(`try{dismissLanding()}catch(e){}; 1`); await p.tap('.tab[data-tab="sampler"]'); await run(p, `await SMP.ready; return true;`); };
  await run(p, `switchTab('burst'); TF.state.slots[0].lanes[1].steps[4] = 2; TF.setBpm(118); await __w(450); SMPS.flush(); return true;`);
  await p.load('/'); await again('reloaded, TRACKER not opened');
  const bpmBefore = await p.ev(`TF.state.bpm`), stepSetBefore = 2;
  await p.tap('.smp-bpm-up'); await p.tap('.smp-bpm-up'); await p.tap('.smp-bpm-up'); await p.tap('.smp-bpm-dn');
  const strip = await p.ev(`[buInitialized, TF.state.bpm, document.getElementById('smpMaster').textContent].join()`);
  ok('+ and − in the strip set the master tempo and the strip shows it', bpmBefore === 118 && strip === 'false,120,120', strip);
  await sleep(450); await p.load('/');
  ok('the strip sets the master tempo and it survives a reload with TRACKER never opened', (await p.ev(`typeof buInitialized !== 'undefined' && buInitialized === false && TF.state.bpm`)) === bpmBefore + 2);
  ok('TRACKER patterns saved earlier are still there when its tab is opened', (await p.ev(`switchTab('burst'); TF.state.slots[0].lanes[1].steps[4]`)) === stepSetBefore);
  await again('and once more');
  yes('the strip follows when TRACKER changes the tempo', await p.ev(`TF.setBpm(97); document.getElementById('smpMaster').textContent === '97'`));
  await p.tap('#smpMaster');
  const typed = await p.ev(`(function(){ var i = document.querySelector('.smp-strip input'); if (!i) return 'no input'; i.value = '133'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); return [TF.state.bpm, document.getElementById('smpMaster').textContent].join(); })()`);
  ok('a tap on the number types it', typed === '133,133', typed);

  /* ── TIME page (pad 01 holds 'hum', 2 s; pad 06 gets eight beats of clicks at 120) ── */
  yes('TIME page: WARP, bpm with halve and double, the three FIT keys, SPEED', await p.ev(`SMPUI.select(0); SMPUI.page('time'); !!document.querySelector('.smp-time-warp') && !!document.querySelector('.smp-time-half') && !!document.querySelector('.smp-time-dbl') && [].slice.call(document.querySelectorAll('.smp-fit')).map(function(b){ return b.textContent; }).join() === 'TAPE,BEATS,SMOOTH' && !document.querySelector('.smp-pg[data-p="time"]').classList.contains('smp-soon')`));
  yes('SPEED is dim with its reason when tempo or tape sets the length', await p.ev(`(function(){ var k = document.querySelector('.smp-time-speed'); return k.classList.contains('dim') && /tempo sets it|tape: pitch sets it/.test(document.querySelector('.smp-time-why').textContent); })()`));
  const tv = await run(p, `TF.setBpm(120); var o = {}, num = function () { return document.getElementById('smpPadBpm').textContent; }, beats = function () { return document.querySelector('.smp-time-beats').textContent; };
    var done = SMP.savePad(5, __clicks(120, 8, 44100), { name: 'eight' }); await done; SMPUI.select(5); o.wait = num(); await SMP.analyse(5); o.known = num() + '|' + beats();
    SMPUI.page('wave'); o.foot = document.querySelector('.smp-sfoot').textContent; SMP.set(5, 'e', 3.4); o.loose = document.querySelector('.smp-sfoot').textContent; SMP.set(5, 'e', 4); SMPUI.page('time');
    await SMP.savePad(6, __sine(3, 220, 8000), { name: 'tone' }); await SMP.analyse(6); SMPUI.select(6); o.none = num() + '|' + beats() + '|' + document.querySelector('.smp-time-half').classList.contains('smp-idle');
    SMPUI.page('wave'); o.noneFoot = document.querySelector('.smp-sfoot').textContent; SMPUI.page('time'); SMPUI.select(5); return o;`);
  ok('the read-out: … while it listens, then the tempo and its beats, or that there is none', tv.wait === '…' && tv.known === '120.0|8 BEATS' && tv.none === 'no tempo||true', tv);
  ok('and the same under the waveform, with the length', /^120\.0 bpm, 8 beats4\.00 s0:00\.00 to 0:04\.00$/.test(tv.foot) && /^120\.0 bpm3\.40 s/.test(tv.loose) && /^no tempo3\.00 s/.test(tv.noneFoot), tv);
  const hint = () => p.ev(`['half', 'dbl'].filter(function (k) { return document.querySelector('.smp-time-' + k).classList.contains('hint'); }).join() + '|' + document.getElementById('smpPadBpm').textContent + '|' + SMP.state.pads[5].bpmBy`);
  const h0 = await hint(); await p.tap('.smp-time-half'); const h1 = await hint(); await p.tap('.smp-time-dbl'); await p.tap('.smp-time-dbl'); const h2 = await hint(); await p.tap('.smp-time-half');
  ok('halve and double write the tempo as the hand\'s own; the key that brings it back near the master is pointed out', h0 === '|120.0|auto' && h1 === 'dbl|60.0|hand' && h2 === 'half|240.0|hand' && (await hint()) === '|120.0|hand', [h0, h1, h2]);
  await p.tap('#smpPadBpm');
  const ty = await p.ev(`(function(){ var i = document.querySelector('.smp-time input'), o = []; if (!i) return 'no input'; i.value = '92.5'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); o.push(SMP.state.pads[5].bpm, document.getElementById('smpPadBpm').textContent);
    SMPUI.select(6); document.getElementById('smpPadBpm').click(); i = document.querySelector('.smp-time input'); i.value = ''; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); o.push(SMP.state.pads[6].bpm === null, document.getElementById('smpPadBpm').textContent); SMPUI.select(5); SMP.setBpm(5, 120); return o.join(); })()`);
  ok('a tap on the pad\'s tempo types it; nothing typed changes nothing', ty === '92.5,92.5,true,no tempo', ty);
  /* iOS takes a field off the page without telling it (no blur), Chrome does tell it: made to behave as iOS does here */
  await p.ev(`(function(){ var b = HTMLElement.prototype.blur, own = false; HTMLElement.prototype.blur = function () { own = true; try { b.call(this); } finally { own = false; } };
    window.addEventListener('blur', window.__ios = function (e) { if (e.target.tagName === 'INPUT' && !own) e.stopImmediatePropagation(); }, true); window.__iosOff = function () { window.removeEventListener('blur', __ios, true); HTMLElement.prototype.blur = b; }; })(); 1`);
  await p.tap('#smpPadBpm'); await p.ev(`document.querySelector('.smp-time input').value = '77'; 1`); await p.tap('.smp-pad[data-i="6"]');
  const left = await p.ev(`(function(){ var o = [SMP.state.sel, SMP.state.pads[5].bpm, SMP.state.pads[5].bpmBy, SMP.state.pads[6].bpm === null, document.querySelectorAll('.smp-time').length, document.querySelectorAll('#smpPadBpm').length, document.getElementById('smpPadBpm').textContent, !!document.querySelector('.smp-time input')].join();
    __iosOff(); SMP.stopAll(); SMPUI.select(5); SMP.setBpm(5, 120); return o; })()`);
  ok('a tempo being typed is kept when another pad is tapped, and that pad shows its own', left === '6,77,hand,true,1,1,no tempo,false', left);
  await p.tap('.smp-mode[data-k="warp"]');
  const wk = () => p.ev(`(function(){ var q = SMP.state.pads[5]; return [q.warp, q.fit, document.querySelector('.smp-mode[data-k="warp"]').classList.contains('on'), document.querySelector('.smp-time-warp').classList.contains('on'), (document.querySelector('.smp-fit.on') || {}).textContent, document.querySelector('.smp-pad[data-i="5"] .smp-pt').textContent,
    document.querySelector('.smp-time-speed').classList.contains('dim'), document.querySelector('.smp-time-why').textContent].join('|'); })()`);
  const w1 = await wk(); await p.tap('.smp-time-warp'); const w2 = await wk();
  ok('WARP, on the page and in the row of keys, is one switch; it brings BEATS with it', w1 === 'true|beats|true|true|BEATS|w|true|tempo sets it', w1);
  ok('with WARP off and BEATS on SPEED is the hand\'s', w2 === 'false|beats|false|false|BEATS||false|100 %', w2);
  await p.drag('.smp-time-speed .fxk', 0, -32);
  const sv = await p.ev(`[SMP.state.pads[5].speed, document.querySelector('.smp-time-why').textContent].join()`);
  ok('and turns with a drag', sv === '130,130 %', sv);
  await p.tap('.smp-fit[data-k="tape"]');
  const w3 = await wk(); ok('FIT TAPE: the pitch sets the length', w3 === 'false|tape|false|false|TAPE||true|tape: pitch sets it', w3);
  await run(p, `SMP.set(5, 'speed', 100); return true;`); await p.tap('.smp-fit[data-k="smooth"]');
  const sm1 = await run(p, `var b = document.querySelector('.smp-fit[data-k="smooth"]'), w = b.getBoundingClientRect().width, say = function () { return b.textContent + (b.classList.contains('on') ? '*' : '') + Math.round(b.getBoundingClientRect().width - w) + '|' + document.querySelector('.smp-time-speed').classList.contains('dim') + '|' + document.querySelector('.smp-time-why').textContent; }, o = [say()];
    SMP.set(5, 'speed', 80); o.push(say()); await SMP.smooth.render(5); o.push(say()); return o;`);
  ok('FIT SMOOTH: SPEED is the hand\'s; the key says … until the copy is there, and keeps its width', JSON.stringify(sm1) === JSON.stringify(['SMOOTH*0|false|100 %', '…*0|false|80 %', 'SMOOTH*0|false|80 %']), sm1);
  const sm2 = await run(p, `var cap = SMPC.LIM.mem, o = []; SMP.set(5, 'speed', 100); await SMP.smooth.render(5); SMPC.LIM.mem = SMP.mem() + 1000; SMP.set(5, 'speed', 50); await SMP.smooth.render(5); o.push(document.querySelector('.smp-time-lab').textContent + '|' + document.querySelector('.smp-time-why').textContent, document.querySelector('.smp-fit.on').textContent);
    SMP.set(5, 'fit', 'beats'); document.querySelector('.smp-fit[data-k="smooth"]').click(); o.push(SMP.state.pads[5].fit, document.querySelector('.smp-fit.on').textContent, document.querySelector('.smp-note').hidden ? '' : document.querySelector('.smp-note').textContent); SMPC.LIM.mem = cap; return o;`);
  ok('no room for the copy: the page says how the pad plays; picked then, SMOOTH is refused with a word', JSON.stringify(sm2) === JSON.stringify(['MEMORY FULL|50 %', 'SMOOTH', 'beats', 'BEATS', 'Memory is full. Clear a pad first']), sm2);
  const sm3 = await run(p, `SMP.set(5, 'speed', 100); SMP.set(5, 'fit', 'smooth'); var real = Object.getOwnPropertyDescriptor(SMP.smooth, 'ready'); Object.defineProperty(SMP.smooth, 'ready', { get: function () { return false; }, configurable: true }); SMPUI.render();
    var o = [].slice.call(document.querySelectorAll('.smp-fit')).map(function (b) { return b.textContent + (b.classList.contains('on') ? ' on' : ''); }); o.push(document.querySelector('.smp-note').textContent); Object.defineProperty(SMP.smooth, 'ready', real); SMPUI.render(); o.push(document.querySelector('.smp-fit.on').textContent); return o;`);
  ok('a phone that cannot do SMOOTH has no such key; a pad that is on it shows BEATS, which is how it plays', JSON.stringify(sm3) === JSON.stringify(['TAPE', 'BEATS on', 'SMOOTH does not run here. The pad plays as BEATS', 'SMOOTH']), sm3);
  await run(p, `SMP.set(5, 'speed', 100); await SMP.clearPad(5); await SMP.clearPad(6); TF.setBpm(120); SMPUI.page('wave'); SMPUI.select(0); return true;`);

  /* ── INSIDE: recording the instrument while it is played ── */
  await p.ev(`SMPGET.open(4, 'inside'); 1`);
  const ins = await p.ev(`(function(){ var ks = [].slice.call(document.querySelectorAll('.smp-src-inside [data-k]')); return { keys: ks.map(function (b) { return b.dataset.k + '=' + b.textContent; }).join(), on: ks.filter(function (b) { return b.classList.contains('on'); }).map(function (b) { return b.dataset.k; }).join(),
    rec: !!document.querySelector('.smp-rec'), src: [].slice.call(document.querySelectorAll('.smp-get-srcs button')).map(function (b) { return b.textContent + (b.classList.contains('on') ? '*' : ''); }).join() }; })()`);
  ok('INSIDE offers eight things to record, what you hear first', ins.keys === 'all=ALL,voice=VOICE,multi=MATHS,birdbox=BIRDBOX,noise=NOISE,riser=TONE GEN,tenface=TRACKER,sampler=SAMPLER' && ins.on === 'all' && ins.rec === true && /INSIDE\*/.test(ins.src), ins);
  await p.tap('.smp-src-inside [data-k="sampler"]'); await p.tap('.smp-rec');
  yes('REC closes the sheet; the pads stay playable', await p.ev(`SMPGET.target === -1 && SMP.rec.active === true`));
  yes('on the SAMPLER tab GET reads STOP while it records', await p.ev(`document.querySelector('.smp-getkey').textContent === 'STOP' && SMP.rec.key === 'sampler'`));
  await p.ev(`switchTab('voice'); 1`);
  /* how soon audio starts is the machine's business (a loaded Mac takes a second): wait for the first whole second to show */
  await until('the SAMPLER tab shows a dot and the running time from another tab', p, `/^\u25CF 0:0[1-9]$/.test(document.querySelector('.tab[data-tab="sampler"]').textContent)`, 8000);
  yes('and is marked as recording', await p.ev(`document.querySelector('.tab[data-tab="sampler"]').classList.contains('rec')`));
  await p.tap('.tab[data-tab="sampler"]');
  yes('tapping it stops, opens SAMPLER and shows the take for the pad that was asked', await p.ev(`SMP.rec.active === false && document.getElementById('modSampler').classList.contains('active') && !!document.querySelector('.smp-take') && SMPGET.target === 4`));
  same('the tab and the GET key read as before', await p.ev(`(function(){ var t = document.querySelector('.tab[data-tab="sampler"]'); return t.textContent + ',' + t.classList.contains('rec') + ',' + document.querySelector('.smp-getkey').textContent; })()`), 'SAMPLER,false,GET');
  same('the take is the sampler bus, about as long as it ran, and saves like any other', await run(p, `var d = SMPGET.takeBuffer.duration, ch = SMPGET.takeBuffer.numberOfChannels; document.querySelector('.smp-take-save').click(); await __w(300);
    return [d >= 1 && d < 5, ch, !!SMP.buffers[4], SMP.state.pads[4].meta.src, SMP.state.pads[4].name].join();`), 'true,2,true,inside,sampler');
  await p.ev(`SMPGET.close(); 1`);
  await p.ev(`SMPGET.open(5, 'inside'); 1`); await p.tap('.smp-rec'); await sleep(300); await p.tap('.smp-getkey');
  yes('STOP on the strip ends it too, with the take for the pad that was asked', await p.ev(`SMP.rec.active === false && !!document.querySelector('.smp-take') && SMPGET.target === 5 && SMPGET.takeBuffer.duration > 0.05`));
  await p.ev(`SMPGET.close(); SMP.rec.start('sampler'); 1`); await sleep(300); const wasHidden = await p.away(800); await sleep(400);
  await p.ev(HELPERS);                                   /* the rig's away() keeps its window in `__w`, the name of our wait helper */
  yes('leaving the page ends the recording as a take', wasHidden === true && await p.ev(`SMP.rec.active === false && !!document.querySelector('.smp-take') && SMPGET.takeBuffer.duration > 0.1`));
  yes('and no red dot is left on the tab', await p.ev(`document.querySelector('.tab[data-tab="sampler"]').textContent === 'SAMPLER'`));
  await run(p, `SMPGET.close(); await SMP.clearPad(4); return true;`);

  /* ── MIC ── */
  const mc = await run(p, `SMPGET.open(6, 'mic'); await SMPGET.mic.start(); var tr = SMPGET.mic.stream.getAudioTracks()[0], set = tr.getSettings();
    var mid = { sheet: SMPGET.target, key: SMP.rec.key, bar: !!document.querySelector('.smp-mic-level i'), rec: document.querySelector('.smp-mic-rec').textContent };
    await new Promise(function(f){ setTimeout(f, 500); }); await SMPGET.mic.stop();
    return { ch: SMPGET.takeBuffer.numberOfChannels, dur: SMPGET.takeBuffer.duration, ended: tr.readyState, ec: set.echoCancellation, ns: set.noiseSuppression, agc: set.autoGainControl, ac: AC.state, take: !!document.querySelector('.smp-take'),
      mid: mid, src: SMPGET.takeMeta.src, name: SMPGET.takeMeta.name, gone: SMPGET.mic.stream, target: SMPGET.target, rec: document.querySelector('.smp-mic-rec').textContent, tab: document.querySelector('.tab[data-tab="sampler"]').textContent };`);
  ok('MIC records mono into a take with processing off', mc.ch === 1 && Math.abs(mc.dur - 0.5) < 0.2 && mc.take && mc.ec === false && mc.ns === false && mc.agc === false, mc);
  ok('the microphone is released the moment it stops and the context runs', mc.ended === 'ended' && mc.ac === 'running' && mc.gone === null, mc);
  ok('the sheet stays open while it records, with a level bar, and REC reads STOP', mc.mid.sheet === 6 && mc.mid.key === 'mic' && mc.mid.bar === true && /STOP/.test(mc.mid.rec) && /REC/.test(mc.rec) && mc.target === 6 && mc.tab === 'SAMPLER', mc);
  ok('the take is marked as a microphone take', mc.src === 'mic' && mc.name === 'mic', mc);
  await p.ev(`SMPGET.close(); SMPGET.open(6, 'mic'); 1`);
  await p.tap('.smp-mic-rec'); await sleep(700);
  const m2 = await p.ev(`(function(){ var s = SMPGET.mic.stream; window.__tr = s && s.getAudioTracks()[0]; return { active: SMP.rec.active, key: SMP.rec.key, live: !!s, secs: SMP.rec.secs }; })()`);
  await p.tap('.smp-get-srcs button[data-k="file"]');
  const m3 = await p.ev(`({ still: SMP.rec.key, src: (document.querySelector('.smp-get-srcs button.on') || {}).textContent })`);
  await p.tap('.smp-mic-rec'); await sleep(150);
  ok('the REC key starts it and stops it; other sources wait while it records', m2.active === true && m2.key === 'mic' && m2.live === true && m2.secs > 0.2 && m3.still === 'mic' && m3.src === 'MIC' &&
    await p.ev(`SMP.rec.active === false && !!document.querySelector('.smp-take') && SMPGET.takeBuffer.duration > 0.3 && __tr.readyState === 'ended'`), [m2, m3]);
  await p.ev(`SMPGET.close(); SMPGET.open(6, 'mic'); 1`);
  await p.tap('.smp-mic-rec'); await sleep(400);
  await p.ev(`window.__tr = SMPGET.mic.stream.getAudioTracks()[0]; 1`); await p.tap('.smp-get-x'); await sleep(150);
  yes('closing the sheet while it records lets the microphone go and keeps nothing', await p.ev(`SMP.rec.active === false && __tr.readyState === 'ended' && SMPGET.mic.stream === null && !document.querySelector('.smp-get') && SMPGET.takeBuffer === null`));
  const no = await run(p, `SMPGET.open(6, 'mic'); var real = navigator.mediaDevices.getUserMedia; navigator.mediaDevices.getUserMedia = function () { return Promise.reject(new DOMException('no', 'NotAllowedError')); };
    var a = await SMPGET.mic.start(), msg = SMPGET.msg, act = SMP.rec.active; navigator.mediaDevices.getUserMedia = function () { return Promise.reject(new DOMException('none', 'NotFoundError')); };
    var b = await SMPGET.mic.start(), msg2 = SMPGET.msg; navigator.mediaDevices.getUserMedia = real; SMPGET.close(); return [a, msg, act, b, msg2].join('|');`);
  same('a refused microphone says so in one plain line; a missing one too', no, 'false|The microphone is blocked for this site|false|false|No microphone was found');
  const busy = await run(p, `SMPGET.open(6, 'inside'); document.querySelector('.smp-rec').click(); await __w(200); SMPGET.open(6, 'mic'); var a = await SMPGET.mic.start(), k = SMP.rec.key, s = SMPGET.mic.stream; await SMP.rec.stop(); SMPGET.close(); return [a, k, s].join('|');`);
  same('MIC does not start while something else is being recorded', busy, 'false|sampler|');

  /* ── LINK and FREESOUND: the two sources that ask the server ──
     The rig's server has a key (LINK_KEY=test) but no Freesound key, and may or may not have a fetcher,
     so the page's fetch is stubbed: /smp/info always, /smp/yt and /smp/fs when a case sets them. */
  const NET = `window.__real = window.__real || window.fetch;
    window.__net = { info: { ytdlp: '2026.01.01', ffmpeg: true, key: true, freesound: true }, yt: null, fs: null, log: [] };
    window.__json = function (body, status) { return Promise.resolve(new Response(JSON.stringify(body), { status: status || 200, headers: { 'content-type': 'application/json' } })); };
    window.fetch = function (u, o) {
      var s = String(u), n = window.__net;
      if (s.indexOf('/smp/info') >= 0) { n.log.push('info'); return __json(n.info); }
      if (s.indexOf('/smp/yt') >= 0 && n.yt) { n.log.push({ yt: JSON.parse(o.body), key: o.headers['x-key'] }); return n.yt(o); }
      if (s.indexOf('/smp/fs') >= 0 && n.fs) { n.log.push({ fs: s, key: o.headers['x-key'] }); return n.fs(s); }
      return window.__real.apply(this, arguments);
    }; 1`;
  await p.ev(NET);
  const dim = await run(p, `localStorage.removeItem('psm_key'); __net.info = { ytdlp: null, ffmpeg: true, key: true, freesound: false };
    SMPGET.close(); SMPGET.open(7, 'link'); await __w(200);
    var k = function (key) { return document.querySelector('.smp-get-srcs [data-k="' + key + '"]'); }, o = {};
    o.keys = ['mic', 'inside', 'link', 'freesound', 'file'].map(function (x) { return k(x) ? (k(x).classList.contains('off') ? 'off' : 'on') : 'none'; }).join();
    o.link = (document.querySelector('.smp-get-off') || {}).textContent; o.noUrl = !document.querySelector('.smp-link-url');
    SMPGET.open(7, 'freesound'); o.fs = (document.querySelector('.smp-get-off') || {}).textContent; o.noBox = !document.querySelector('.smp-fs-q');
    o.asked = __net.log.filter(function (x) { return x === 'info'; }).length; SMPGET.close(); return o;`);
  ok('what the server lacks is shown dim with the reason, asked once per opening', dim.keys === 'on,on,off,off,on' && /^Not set up on the server/.test(dim.link) && /fetcher/.test(dim.link) && dim.noUrl === true &&
    /Freesound key/.test(dim.fs) && dim.noBox === true && dim.asked === 1, dim);

  await p.ev(`__net.info = { ytdlp: '2026.01.01', ffmpeg: true, key: true, freesound: true }; __net.log.length = 0; 1`);
  ok('once the server has its parts, the next opening shows both sources again', await run(p, `SMPGET.open(7, 'link'); await __w(200);
    var on = !!document.querySelector('.smp-link-url') && !document.querySelector('.smp-get-srcs .off') && !document.querySelector('.smp-get-off'); SMPGET.close(); return on;`));
  await p.ev(`SMPGET.open(7, 'link'); 1`);
  await p.tap('.smp-link-url');
  ok('a tap on the link box puts the cursor in it, and text typed there can be selected', await p.ev(`(function(){ var i = document.querySelector('.smp-link-url'); return document.activeElement === i && getComputedStyle(i).userSelect === 'text'; })()`));
  await p.ev(`SMPGET.close(); 1`);
  ok('a pasted link fills FROM from its t=', await run(p, `SMPGET.open(7, 'link'); var i = document.querySelector('.smp-link-url'); i.value = 'https://youtu.be/aqz-KE-bpKQ?t=1m5s'; i.dispatchEvent(new Event('input')); return document.querySelector('.smp-link-from').value;`) === '1:05');
  const kq = await run(p, `await __w(200); var o = { url: document.querySelector('.smp-link-url').value, row: !!document.querySelector('.smp-key-in') };
    o.done = await SMPGET.link.fetch(); o.msg = SMPGET.msg; o.sent = __net.log.filter(function (x) { return x.yt; }).length; return o;`);
  ok('the answer about the server does not wipe what was typed; with no key on the phone the sheet asks for it and asks the server nothing',
    kq.url === 'https://youtu.be/aqz-KE-bpKQ?t=1m5s' && kq.row === true && kq.done === false && kq.msg === 'Type the server key first' && kq.sent === 0, kq);
  ok('a link that is not YouTube is refused before any request', await run(p, `var n = 0, real = window.fetch; window.fetch = function(){ n++; return real.apply(this, arguments); };
    var i = document.querySelector('.smp-link-url'); i.value = 'https://vimeo.com/1'; i.dispatchEvent(new Event('input')); await SMPGET.link.fetch(); window.fetch = real; return n === 0 && SMPGET.msg === 'That link is not a YouTube video';`));
  ok('wrong key: one plain line and the key is asked again', await run(p, `localStorage.setItem('psm_key', 'nope'); var i = document.querySelector('.smp-link-url'); i.value = 'https://youtu.be/aqz-KE-bpKQ'; i.dispatchEvent(new Event('input'));
    await SMPGET.link.fetch(); return SMPGET.msg === 'Wrong key' && localStorage.getItem('psm_key') === null && !!document.querySelector('.smp-key-in');`));
  const lk = await run(p, `var o = {}, wav = SMPC.wav([__sine(0.5, 220, 8000).getChannelData(0)], 8000), let_go;
    __net.log.length = 0;
    __net.yt = function () { return new Promise(function (f) { let_go = function () { f(new Response(wav, { status: 200, headers: { 'content-type': 'audio/mp4' } })); }; }); };
    var k = document.querySelector('.smp-key-in'); k.value = ' test '; k.dispatchEvent(new Event('input'));
    var i = document.querySelector('.smp-link-url'); i.value = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=65'; i.dispatchEvent(new Event('input'));
    [].forEach.call(document.querySelectorAll('.smp-link-for button'), function (b) { if (b.textContent === '60') b.click(); });
    var pr = SMPGET.link.fetch(); await __w(60);
    o.mid = SMPGET.msg; o.dis = document.querySelector('.smp-link-go').disabled; o.dimmed = document.querySelector('.smp-get-srcs').classList.contains('busy');
    document.querySelector('.smp-get-srcs [data-k="file"]').click(); o.stayed = SMP.state.src === 'link' && !!document.querySelector('.smp-link-url');
    let_go(); o.done = await pr;
    o.sent = __net.log.filter(function (x) { return x.yt; }); o.kept = localStorage.getItem('psm_key'); o.keyRow = !!document.querySelector('.smp-key-in');
    o.take = SMPGET.takeBuffer ? +SMPGET.takeBuffer.duration.toFixed(2) : null; o.meta = SMPGET.takeMeta; o.msg = SMPGET.msg;
    o.live = document.querySelector('.smp-link-go').disabled === false && !document.querySelector('.smp-get-srcs').classList.contains('busy'); return o;`);
  ok('FETCH sends the link, the start and the length with the key; meanwhile a counter runs, FETCH waits and the other sources wait',
    lk.sent.length === 1 && JSON.stringify(lk.sent[0]) === JSON.stringify({ yt: { url: 'https://youtu.be/aqz-KE-bpKQ', start: 65, dur: 60 }, key: 'test' }) && /^Fetching/.test(lk.mid) && lk.dis === true && lk.dimmed === true && lk.stayed === true, lk);
  ok('the answer becomes a take that remembers where it came from; the key typed once is kept and not asked again',
    lk.done === true && lk.take === 0.5 && JSON.stringify(lk.meta) === JSON.stringify({ src: 'link', name: 'yt aqz-K', url: 'https://youtu.be/aqz-KE-bpKQ?t=65' }) && lk.kept === 'test' && lk.keyRow === false && lk.msg === '' && lk.live === true, lk);
  const le = await run(p, `__net.yt = function () { return __json({ error: 'YouTube refused this server', raw: 'ERROR: [youtube] x: Sign in to confirm' }, 502); };
    var o = { done: await SMPGET.link.fetch(), msg: SMPGET.msg, raw: document.querySelector('.smp-get-raw').textContent, take: !!SMPGET.takeBuffer, live: document.querySelector('.smp-link-go').disabled === false };
    __net.yt = function () { return Promise.resolve(new Response('not audio at all', { status: 200, headers: { 'content-type': 'audio/mp4' } })); };
    o.bad = [await SMPGET.link.fetch(), SMPGET.msg, document.querySelector('.smp-get-raw').textContent].join('|');
    document.querySelector('.smp-link-from').value = 'soon'; o.from = [await SMPGET.link.fetch(), SMPGET.msg].join('|'); document.querySelector('.smp-link-from').value = '';
    __net.yt = null; return o;`);
  ok('a refusal is the server\'s line with its raw reason in small type under it, and FETCH is live again', le.done === false && le.msg === 'YouTube refused this server' && le.raw === 'ERROR: [youtube] x: Sign in to confirm' && le.take === false && le.live === true, le);
  ok('an answer that is not audio, and a FROM that is not a time, each get one plain line', le.bad === 'false|Could not read what the server sent|' && le.from === 'false|FROM is a time, like 1:05', le);
  /* Found with a real fetch: a cut asked for as 30 s comes back a few hundredths longer (the encoder pads it). */
  const hair = await run(p, `var n = Math.round(30.02 * 8000), a = new Float32Array(n); for (var i = 0; i < n; i++) a[i] = 0.5 * Math.sin(i * 0.3);
    __net.yt = function () { return Promise.resolve(new Response(SMPC.wav([a], 8000), { status: 200, headers: { 'content-type': 'audio/mp4' } })); };
    var i2 = document.querySelector('.smp-link-url'); i2.value = 'https://youtu.be/aqz-KE-bpKQ'; i2.dispatchEvent(new Event('input'));
    var o = { got: await SMPGET.link.fetch(), sec: SMPGET.takeBuffer ? +SMPGET.takeBuffer.duration.toFixed(2) : null, foot: document.querySelector('.smp-take .smp-sfoot').textContent };
    document.querySelector('.smp-take-save').click(); for (var k = 0; k < 60 && !SMP.buffers[7] && !/most/.test(SMPGET.msg); k++) await __w(50);
    o.msg = SMPGET.msg; o.pad = SMP.buffers[7] ? +SMP.buffers[7].duration.toFixed(2) : null; o.meta = SMP.state.pads[7].meta;
    __net.yt = null; await SMP.clearPad(7); SMPGET.open(7, 'link'); return o;`);
  ok('a 30 s cut that arrives a hair long opens with 30 s selected and saves in one tap, with where it came from', hair.got === true && hair.sec === 30.02 && /^30\.0 s selected/.test(hair.foot) &&
    hair.msg === 'Saved to pad 08' && hair.pad === 30 && hair.meta && hair.meta.src === 'link' && hair.meta.url === 'https://youtu.be/aqz-KE-bpKQ', hair);
  ok('two taps are one request; no answer gives a line and a live FETCH key', await run(p, `localStorage.setItem('psm_key', 'test'); var n = 0, real = window.fetch; SMPGET.T.fetchMs = 300;
    window.fetch = function(u){ if (String(u).indexOf('/smp/yt') < 0) return real.apply(this, arguments); n++; return new Promise(function(){}); };
    var a = SMPGET.link.fetch(), b = SMPGET.link.fetch(); await a; await b; window.fetch = real; SMPGET.T.fetchMs = 130000;
    return n === 1 && SMPGET.msg === 'No answer from the server' && document.querySelector('.smp-link-go').disabled === false;`));

  const FSNET = `window.__fsblob = window.__fsblob || URL.createObjectURL(new Blob([SMPC.wav([__sine(0.4, 330, 8000).getChannelData(0)], 8000)], { type: 'audio/wav' }));
    window.__fsres = function (n) { return { id: n, name: n === 1 ? 'rain on tin.wav' : 'drip ' + n, author: n === 1 ? 'someone' : 'other', licence: n === 1 ? 'CC0' : 'CC BY 4.0', dur: n === 1 ? 4.2 : 59, preview: __fsblob, url: 'https://freesound.org/s/' + n + '/', bpm: n === 1 ? 92 : null }; }; 1`;
  await p.ev(FSNET);
  const fr = await run(p, `var o = {};
    __net.log.length = 0;
    __net.fs = function (u) { var page = +new URL(u, location.href).searchParams.get('page'); return __json({ count: 4, next: page === 1, results: page === 1 ? [__fsres(1), __fsres(2)] : [__fsres(3), __fsres(4)] }); };
    SMPGET.open(7, 'freesound');
    var a = SMPGET.fs.search('rain', 1), b = SMPGET.fs.search('rain', 1); await a; await b;
    var rows = document.querySelectorAll('.smp-fs-row'); o.rows = rows.length; o.row0 = rows[0].textContent; o.asked = __net.log.filter(function (x) { return x.fs; });
    o.more = !!document.querySelector('.smp-fs-more');
    rows[0].click(); await __w(200); o.playing = rows[0].classList.contains('on') && SMPGET.fs.audio.paused === false; rows[0].click(); o.stopped = !rows[0].classList.contains('on') && SMPGET.fs.audio.paused === true;
    rows[0].querySelector('.smp-fs-use').click(); for (var i = 0; i < 60 && !SMPGET.takeBuffer; i++) await __w(50);
    o.took = !!SMPGET.takeBuffer && Math.abs(SMPGET.takeBuffer.duration - 0.4) < 0.05; o.meta = SMPGET.takeMeta; o.msg = SMPGET.msg;
    document.querySelector('.smp-fs-more').click(); for (i = 0; i < 60 && document.querySelectorAll('.smp-fs-row').length < 4; i++) await __w(50);
    o.rows2 = document.querySelectorAll('.smp-fs-row').length; o.more2 = !!document.querySelector('.smp-fs-more'); o.kept = !!SMPGET.takeBuffer; return o;`);
  const took = fr.took, row0 = fr.row0 || '';
  ok('Freesound rows show name, length, licence and author; USE makes a take that keeps the credit',
    fr.rows === 2 && /rain/.test(row0) && /0:04/.test(row0) && /CC0/.test(row0) && /someone/.test(row0) && took && fr.meta.author === 'someone' && fr.meta.url === 'https://freesound.org/s/1/' && fr.meta.bpm === 92 &&
    fr.meta.src === 'freesound' && fr.meta.licence === 'CC0' && fr.meta.name === 'rain on tin' && fr.msg === '', fr);
  ok('two searches at once are one request, sent with the key; a row plays its preview and stops on the next tap', fr.asked.length === 1 && /[?&]q=rain(&|$)/.test(fr.asked[0].fs) && /[?&]page=1(&|$)/.test(fr.asked[0].fs) && fr.asked[0].key === 'test' &&
    fr.playing === true && fr.stopped === true, fr);
  ok('MORE adds the next page under the first and goes when there is no further page; the take stays', fr.more === true && fr.rows2 === 4 && fr.more2 === false && fr.kept === true, fr);
  const fe = await run(p, `var o = {};
    __net.fs = function () { return __json({ count: 0, next: false, results: [] }); }; o.none = [await SMPGET.fs.search('zzzz', 1), SMPGET.msg, document.querySelectorAll('.smp-fs-row').length].join('|');
    __net.fs = function () { return __json({ error: 'Freesound is busy, try again in a minute' }, 502); }; o.busy = [await SMPGET.fs.search('rain', 1), SMPGET.msg].join('|');
    __net.log.length = 0; o.blank = [await SMPGET.fs.search('   ', 1), SMPGET.msg, __net.log.length].join('|');
    __net.fs = function () { return __json({ error: 'Wrong key' }, 403); }; o.key = [await SMPGET.fs.search('rain', 1), SMPGET.msg, String(localStorage.getItem('psm_key')), !!document.querySelector('.smp-key-in')].join('|');
    localStorage.setItem('psm_key', 'test'); __net.fs = null; SMPGET.close(); return o;`);
  ok('nothing found, a Freesound failure, an empty search and a wrong key each get one plain line', fe.none === 'true|Nothing found|0' && fe.busy === 'false|Freesound is busy, try again in a minute' &&
    fe.blank === 'false|Type something to search for|0' && fe.key === 'false|Wrong key|null|true', fe);


  /* ── TRACKER: a lane that plays a pad ── */
  await off.ev(`try{dismissLanding()}catch(e){}; switchTab('burst'); 1`);
  const mods = (q) => q.ev(`(function(){ TF.openPanel('lane', 0); document.querySelector('#tfPanel .tf-mod').click(); return [].slice.call(document.querySelectorAll('#tfPanel .tf-mod-opt')).map(function (o) { return o.dataset.m; }).join(); })()`);
  same('the sampler is off: TRACKER\'s module list does not name it', await mods(off), ',voice,multi,birdbox,noise,riser');
  await off.ev(`TF.openPanel(null); 1`); await sleep(400);          /* its save is written before the next page reads it */
  await run(p, `SMPGET.close(); await SMP.clearPad(6); await SMP.savePad(4, __sine(0.3, 300, 48000), { name: 'crow' }); switchTab('burst'); TF.openPanel(null); TF.state.slot = 0; TF.state.slots[0].lanes.forEach(function (l) { l.mod = null; l.pad = 0; l.notes.fill(0); }); TF.render(); return true;`);
  await p.tap('.tf-lbl[data-l="0"]'); await p.tap('#tfPanel .tf-mod'); await p.tap('#tfPanel .tf-mod-opt[data-m="sampler"]');
  const lp = await p.ev(`(function(){ var q = function (s) { return document.querySelectorAll('#tfPanel ' + s).length; }, k = [].slice.call(document.querySelectorAll('#tfPanel .tf-pad')), r = function (i) { return k.filter(function (b) { return +b.dataset.i === i; })[0].getBoundingClientRect(); };
    return { mod: TF.state.slots[0].lanes[0].mod, keys: k.length, mpc: r(0).left < r(15).left && r(0).top > r(15).top && Math.abs(r(3).top - r(0).top) < 1, knobs: [q('.tf-k-vol'), q('.tf-k-tune'), q('.tf-rate'), q('.tf-len-up')].join(), none: q('.tf-env') + q('.tf-k-dec') + q('.tf-k-a') + q('.tf-k-verb'),
      full: k.every(function (b) { return b.classList.contains('none') === !SMP.buffers[+b.dataset.i]; }) }; })()`);
  ok('picking SAMPLER shows the sixteen pads, VOL, TUNE, RATE and LENGTH, and no envelope', lp.mod === 'sampler' && lp.keys === 16 && lp.mpc === true && lp.knobs === '1,1,6,1' && lp.none === 0 && lp.full === true, lp);
  const lane0 = () => p.ev(`(function(){ var l = document.querySelector('.tf-lbl[data-l="0"]'), n = document.querySelector('#tfPanel .tf-padname'); return [TF.state.slots[0].lanes[0].pad, l.textContent, l.classList.contains('none'), n.textContent, [].map.call(document.querySelectorAll('#tfPanel .tf-pad.on'), function (b) { return b.dataset.i; }).join('+')].join('|'); })()`);
  await p.tap('#tfPanel .tf-pad[data-i="4"]'); same('a tap picks the pad: the lane is called by its number, the sheet by its name', await lane0(), '4|S05|false|crow|4');
  await p.tap('#tfPanel .tf-pad[data-i="6"]'); same('an empty pad can be picked too, and shows that it is empty', await lane0(), '6|S07|true|empty|6');
  await run(p, `await SMP.savePad(6, __sine(0.3, 300, 48000), { name: 'rain' }); return true;`); same('filled a moment later, the label and the sheet follow', await lane0(), '6|S07|false|rain|6');
  await p.tap('.tf-lbl[data-l="1"]'); await p.tap('#tfPanel .tf-mod');
  same('a second lane may be SAMPLER as well', await p.ev(`document.querySelector('#tfPanel .tf-mod-opt[data-m="sampler"]').classList.contains('dis')`), false);
  await p.tap('#tfPanel .tf-mod-opt[data-m="sampler"]'); same('and is', await p.ev(`TF.state.slots[0].lanes.map(function (l) { return l.mod; }).join()`), 'sampler,sampler,,,');
  same('a LINK master that reloads takes its patterns back from the room, which knows nothing of pads: its lanes keep theirs', await p.ev(`(function(){ var L = TF.state.slots[0].lanes; L[1].pad = 4; L[1].notes[0] = 3; TF.setSlotData(0, TF.packSlot(0)); L = TF.state.slots[0].lanes; return [L[0].mod, L[0].pad, L[1].mod, L[1].pad, L[1].notes[0]].join(); })()`), 'sampler,6,sampler,4,3');
  await sleep(400); await p.ev(`TF.openPanel(null); switchTab('sampler'); 1`);

  /* the small phone again, now with p's saved pads: every new page has to fit the 110 px screen */
  await run(p, `SMPS.flush(); return true;`);
  await s.load('/'); await until('small phone: reloaded', s, `typeof SMP === 'object' && typeof SMPUI === 'object'`);
  await s.ev(`try{dismissLanding()}catch(e){}; switchTab('sampler'); 1`);
  await run(s, `await SMP.ready; SMPUI.select(0); return true;`);
  for (const pg of ['pad', 'env', 'bus', 'ratio']) {
    ok(pg + ' page fits the 110 px screen', await s.ev(`SMPUI.select(0); SMPUI.page('${pg}'); (function(){ var sc = document.querySelector('.smp-screen').getBoundingClientRect(), ks = [].slice.call(document.querySelectorAll('.smp-screen .smk'));
      return sc.height === 110 && ks.length === ${pg === 'bus' || pg === 'ratio' ? 7 : 4} && ks.every(function(k, i){ var r = k.getBoundingClientRect(); return r.top >= sc.top && r.bottom <= sc.bottom && r.left >= sc.left && r.right <= sc.right && (i === 0 || r.left >= ks[i - 1].getBoundingClientRect().right); }); })()`));
  }
  const tfit = await s.ev(`(function(){ SMP.state.pads[0].bpm = 92.3; SMP.state.pads[0].beats = 16; SMPUI.page('time'); var sc = document.querySelector('.smp-screen').getBoundingClientRect(), last = null; return ['.smp-time-warp', '#smpPadBpm', '.smp-time-half', '.smp-time-dbl', '.smp-fit[data-k="tape"]', '.smp-fit[data-k="beats"]', '.smp-fit[data-k="smooth"]', '.smp-time-why', '.smp-time-speed .fxk-dial'].map(function (q) {
    var e = document.querySelector(q); if (!e) return q + ' missing'; var r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2), over = last && r.top < last.bottom && r.left < last.right - 1.5 && r.top > last.top - 20 && r.left > last.left; last = r;
    return r.top >= sc.top + 2 && r.bottom <= sc.bottom - 2 && r.left >= sc.left + 4 && r.right <= sc.right - 4 && r.width > 0 && (q === '.smp-time-why' || q.indexOf('speed') > 0 || hit === e || e.contains(hit)) && !over ? 1 : q + ' ' + [r.left, r.top, r.right, r.bottom].map(Math.round); }).join(); })()`);
  ok('time page fits the 110 px screen', tfit === '1,1,1,1,1,1,1,1,1', tfit);
  const wide = await s.ev(`(function(){ var q = SMP.state.pads[0], was = [q.warp, q.bpm, q.fit], left = function (e) { return document.querySelector(e).getBoundingClientRect().left; }, room = function () { return Math.round(left('.smp-time-speed .smp-cap') - document.querySelector('.smp-fit[data-k="smooth"]').getBoundingClientRect().right); }, o = [];
    q.warp = true; SMPUI.render(); o.push(room()); q.bpm = null; SMPUI.render(); o.push(room()); q.warp = false; q.fit = 'smooth'; var full = SMP.smooth.full; SMP.smooth.full = function () { return true; }; SMPUI.render(); o.push(room()); SMP.smooth.full = full; q.warp = was[0]; q.bpm = was[1]; q.fit = was[2]; SMPUI.render(); return o; })()`);
  ok('and whatever stands under SPEED, it stays clear of the FIT keys', wide.length === 3 && wide.every((d) => d >= 6), wide);
  yes('the strip fits too, with − and + around the number', await s.ev(`(function(){ var last = 0; return ['.smp-stop', '.smp-bpm-dn', '#smpMaster', '.smp-bpm-up', '.smp-getkey', '.smp-dots'].every(function (q) { var r = document.querySelector(q).getBoundingClientRect(), ok = r.left >= last - 0.5 && r.right <= innerWidth - 8; last = r.right; return ok; }); })()`));
  /* TRACKER's sheet for a SAMPLER lane on the small phone. p has saved its lanes by now; this page reads them when the tab opens. */
  await s.ev(`switchTab('burst'); TF.openPanel('lane', 0); 1`); await sleep(200);
  const lfit = await s.ev(`(function(){ var P = document.getElementById('tfPanel'), b = P.getBoundingClientRect(), bad = [].slice.call(P.querySelectorAll('.tf-pad, .tf-rate, .tf-len-up, .tf-len-dn, .tf-k-vol .fxk-dial, .tf-k-tune .fxk-dial')).filter(function (e) { var r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.top < b.top || r.bottom > b.bottom || r.left < b.left || r.right > b.right || r.height < 26 || !(hit === e || e.contains(hit)); }).map(function (e) { return e.className + (e.dataset.i || ''); });
    return { lane: TF.state.slots[0].lanes[0].mod, n: P.querySelectorAll('.tf-pad').length, bad: bad, scrolls: P.scrollHeight > P.clientHeight + 1 }; })()`);
  ok('375 x 553: the lane sheet with its sixteen pads fits without scrolling, every key under the finger', lfit.lane === 'sampler' && lfit.n === 16 && lfit.bad.length === 0 && lfit.scrolls === false, lfit);
  await s.tap('#tfPanel .tf-mod');
  yes('and SAMPLER, last in the module list, can be reached there', await s.ev(`(function(){ var o = document.querySelector('#tfPanel .tf-mod-opt[data-m="sampler"]'), r = o.getBoundingClientRect(), hit = document.elementFromPoint(r.left + 40, r.top + r.height / 2); return hit === o; })()`));
  await s.ev(`TF.openPanel(null); switchTab('sampler'); 1`);
  await s.tap('.smp-dots');
  yes('the menu fits the small phone', await s.ev(`(function(){ var m = document.querySelector('.smp-menu'); if (!m) return 'no menu'; var r = m.getBoundingClientRect();
    return r.top >= 0 && r.bottom <= innerHeight && [].slice.call(m.querySelectorAll('[data-a], .smp-menu-store')).every(function (b) { var q = b.getBoundingClientRect(); return q.top >= r.top && q.bottom <= r.bottom && q.left >= 0 && q.right <= innerWidth; }); })()`));
  await s.tap('.smp-menu [data-a="info"]');
  yes('and still does with INFO open', await s.ev(`(function(){ var r = document.querySelector('.smp-menu').getBoundingClientRect(), q = document.querySelector('.smp-menu-store').getBoundingClientRect(); return r.top >= 0 && q.bottom <= innerHeight && document.querySelector('.smp-menu-info').textContent.length > 10; })()`));
  await s.tap('.smp-menu-x');
  await run(s, `SMPS.flush(); return true;`);
  /* the two server sources on the small phone. Kept down here: opening them saves this page's state, which must not land before the reload above. */
  await s.ev(HELPERS); await s.ev(NET); await s.ev(FSNET);
  const sfit = await run(s, `var o = {}, m = document.getElementById('modSampler').getBoundingClientRect();
    function inside(sel) { var e = document.querySelector(sel); if (!e) return sel + ' missing'; var r = e.getBoundingClientRect(); return r.top >= m.top - 0.5 && r.bottom <= innerHeight + 0.5 && r.left >= 0 && r.right <= innerWidth + 0.5 && r.width > 0; }
    __net.fs = function () { var rs = []; for (var n = 1; n <= 15; n++) rs.push(__fsres(n)); return __json({ count: 40, next: true, results: rs }); };
    localStorage.removeItem('psm_key'); SMPGET.open(3, 'link'); await __w(200);
    o.link = ['.smp-get-x', '.smp-link-url', '.smp-key-in', '.smp-link-from', '.smp-link-for', '.smp-link-go'].map(inside).join();
    localStorage.setItem('psm_key', 'test'); SMPGET.open(3, 'freesound'); await SMPGET.fs.search('rain', 1);
    document.querySelector('.smp-fs-use').click(); for (var i = 0; i < 60 && !SMPGET.takeBuffer; i++) await __w(50);
    var list = document.querySelector('.smp-fs-list');
    o.fs = ['.smp-get-x', '.smp-fs-q', '.smp-fs-go', '.smp-fs-list', '.smp-take-play', '.smp-take-save', '.smp-take-done'].map(inside).join();
    o.rows = document.querySelectorAll('.smp-fs-row').length; o.scrolls = list.scrollHeight > list.clientHeight + 1; o.take = !!SMPGET.takeBuffer;
    var row = document.querySelector('.smp-fs-row').getBoundingClientRect(), use = document.querySelector('.smp-fs-use').getBoundingClientRect(); o.tall = row.height >= 26 && use.right <= innerWidth && use.width >= 36;
    __net.fs = null; SMPGET.close(); return o;`);
  ok('375 x 553: LINK with its key row, and FREESOUND with fifteen rows and a take open, both stay inside the tab; the list scrolls', sfit.link === 'true,true,true,true,true,true' && sfit.fs === 'true,true,true,true,true,true,true' &&
    sfit.rows === 15 && sfit.scrolls === true && sfit.take === true && sfit.tall === true, sfit);
  ok('COPY duplicates, CLEAR empties and frees the audio', await run(p, `await SMP.copyPad(0, 9); var id = SMP.state.pads[9].id, same = id === SMP.state.pads[0].id;
    await SMP.clearPad(9); var kept = !!(await SMPS.getAudio(id)); await SMP.clearPad(0); return same && kept && (await SMPS.getAudio(id)) === null;`));

  /* TRACKER plays the pads whether or not the SAMPLER tab has ever been opened; opened later, it shows what is sounding */
  await run(p, `await SMP.savePad(2, __sine(2, 300, 48000), { name: 'long' }); SMP.set(2, 'loop', true); SMPS.flush(); switchTab('burst'); TF.state.slots[0].lanes.forEach(function (l, j) { l.mod = j ? null : 'sampler'; l.pad = 2; l.mute = false; l.notes.fill(0); l.notes[0] = j ? 0 : 16; }); TF.render(); await __w(400); return true;`);
  await p.load('/'); await until('reloaded, the tab not opened yet', p, `typeof SMPUI === 'object' && !!SMP.buffers[2]`);
  await p.ev(`try{dismissLanding()}catch(e){}; switchTab('burst'); 1`); await p.tap('#tfPlay'); await until('TRACKER plays a pad all the same', p, `SMP._voices(2) === 1 && SMP.lit(2)`);
  await p.tap('.tab[data-tab="sampler"]');
  same('and the tab, opened for the first time while it sounds, shows that pad lit', await p.ev(`[].map.call(document.querySelectorAll('.smp-pad.on'), function (b) { return b.dataset.i; }).join()`), '2');
  await p.ev(`TF.stop(); 1`);

  ok('no page errors', off.errors.length + p.errors.length + s.errors.length === 0, [off.errors, p.errors, s.errors]);
  await p.load('/?sampler=off'); yes('?sampler=off removes it', await p.ev(`!document.querySelector('.tab[data-tab="sampler"]')`));
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
