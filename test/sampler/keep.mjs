// SAMPLER: what must not get lost, and what must still work when the phone or the network lets go.
//   node test/sampler/keep.mjs
import { rig } from '../link/rig.mjs';
import { run, HELPERS, sleep } from './helpers.mjs';

const { startServer, stopServer, openBrowser, page, ok, until, finish } = rig({ port: 3088, debugPort: 9402 });
const come = async (p, path) => {
  if (path) await p.load(path);
  await until('the sampler code arrives', p, `typeof SMPUI === 'object' && typeof SMP === 'object'`);
  await p.ev(HELPERS); await p.ev(`try{dismissLanding()}catch(e){}; switchTab('sampler'); 1`); await run(p, `await SMP.ready; return true;`); await p.tap('#modSampler .smp-bpm small');
};
/* a script that runs before the page's own, on every load until it is taken back */
const before = async (p, source) => { const { identifier } = await p.send('Page.addScriptToEvaluateOnNewDocument', { source }); return () => p.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); };
const fill = (p, from, to, tag) => run(p, `for (var i = ${from}; i < ${to}; i++) await SMP.savePad(i, __sine(1, 200 + 50 * i, 48000), { name: '${tag}' + (i + 1) }); return SMPS.flush();`);
const names = (p) => run(p, `return SMP.state.pads.map(function (q, i) { return SMP.buffers[i] ? q.name : ''; }).filter(Boolean).join();`);
const note = (p) => p.ev(`(function () { var n = document.querySelector('#modSampler .smp-note'); return n.hidden ? '' : n.textContent; })()`);
const pad = (i) => `.smp-pad[data-i="${i}"]`;

try {
  await startServer(); await openBrowser();
  const p = await page('/?sampler=on'); await come(p);

  /* ── the browser drops the connection to its storage, as an iPhone does to a page in the background ── */
  let takeBack = await before(p, `(function () { var real = IDBFactory.prototype.open; window.__dbs = []; IDBFactory.prototype.open = function () { var r = real.apply(this, arguments); r.addEventListener('success', function () { __dbs.push(r.result); }); return r; }; })();`);
  await come(p, '/');
  const line = await run(p, `await SMP.savePad(0, __sine(1, 200, 48000), { name: 's1' }); var n = __dbs.length; __dbs.forEach(function (d) { d.close(); });
    var r = await SMP.savePad(1, __sine(1, 250, 48000), { name: 's2' }), id = SMP.state.pads[1].id; return { r: r, fresh: __dbs.length - n, there: !!id && !!(await SMPS.getAudio(id)), open: n };`);
  ok('the connection to the storage is gone: the next save opens a new one', line.r && line.r.ok === true && line.fresh === 1 && line.there === true, line);
  await takeBack();

  /* ── one visit on which the storage does not answer ── */
  await fill(p, 0, 4, 's');
  const ids = await run(p, `return SMP.state.pads.slice(0, 4).map(function (q) { return q.id; });`);
  takeBack = await before(p, `(function () { window.__deaf = true; var real = IDBObjectStore.prototype.get; IDBObjectStore.prototype.get = function () { var r = real.apply(this, arguments); if (window.__deaf) this.transaction.abort(); return r; }; })();`);
  await come(p, '/');
  const said = await note(p);
  ok('sounds that could not be read: the screen says so', said === '4 pads could not be read. Tap one to try again', said);
  const look = await p.ev(`(function () { var b = [].slice.call(document.querySelectorAll('.smp-pad')).sort(function (x, y) { return x.dataset.i - y.dataset.i; }); return [0, 3, 4].map(function (i) { return [b[i].children[2].textContent, getComputedStyle(b[i], '::after').content.charAt(1), b[i].classList.contains('filled')].join(); }).join(' '); })()`);
  ok('such a pad does not look empty: its name, and no plus', look === 's1,?,false s4,?,false ,+,false', look);
  await p.tap('#modSampler .smp-getkey');
  const aim = await p.ev(`SMPGET.target`);
  const saved = await run(p, `await SMPGET.fromFile(__wavFile(__sine(1, 900, 48000), 'new.wav')); document.querySelector('.smp-take-save').click(); await __till(function () { return /^Saved/.test(SMPGET.msg); }); var o = [SMPGET.msg, SMPGET.target]; SMPGET.close(); return o;`);
  ok('GET does not aim at them, before a save or after it', aim === 4 && saved[0] === 'Saved to pad 05' && saved[1] === 5, { aim, saved });
  const key = await run(p, `SMPUI.select(0); await SMP.rec.start('sampler'); await __w(200); await SMP.rec.stop(); var o = [SMPGET.target]; SMPGET.open(1); o.push(document.querySelector('.smp-take-save').textContent); SMPGET.close(); SMPUI.select(4); return o.join();`);
  ok('nor does a recording that was not made for a pad; aimed at one by hand, the key says REPLACE', key === '5,REPLACE PAD 02', key);
  await p.tap('#modSampler .smp-dots'); await p.tap('.smp-menu [data-a="copy"]'); await p.tap(pad(1));
  const copy = { says: await note(p), id: await p.ev(`SMP.state.pads[1].id`) };
  ok('COPY TO does not land on one', copy.says === 'Pad 02 is full. Clear it first' && copy.id === ids[1], copy);
  await p.tap('.smp-copy-x');
  await p.tap(pad(0));
  const still = { says: await note(p), sheet: await p.ev(`SMPGET.target`) };
  ok('a tap on one tries again, and says that the sound is not lost', still.says === 'Pad 01 could not be read. Its sound is still stored' && still.sheet === -1, still);
  await p.ev(`window.__deaf = false; 1`); await p.tap(pad(0));
  await until('once the storage answers, the tap brings the sound back', p, `!!SMP.buffers[0] && document.querySelector('${pad(0)}').classList.contains('filled') && SMP.unread.indexOf(0) < 0`);
  await until('and the others with it', p, `SMP.unread.length === 0 && SMP.buffers.slice(0, 4).every(Boolean)`);
  await p.tap(pad(0)); ok('and the next one plays it', await p.ev(`SMP._voices(0)`) === 1, await p.ev(`SMP._voices(0)`));
  await p.ev(`SMP.stopAll(); SMPS.flush(); 1`); await takeBack();
  await come(p, '/');
  const kept = { names: await names(p), old: await run(p, `var a = await SMPS.ids(); return ${JSON.stringify(ids)}.every(function (x) { return a.indexOf(x) >= 0; });`) };
  ok('nothing was lost: on the next visit they are all there', kept.names === 's1,s2,s3,s4,new' && kept.old === true, kept);

  const late = await run(p, `var g = SMPS.getAudio; SMPS.getAudio = function (id) { return g(id).then(function (r) { return __w(300).then(function () { return r; }); }); }; var r = SMP.reread(3); await __w(50);
    await SMP.savePad(3, __sine(2, 700, 48000), { name: 's4' }); await r; SMPS.getAudio = g; return SMP.buffers[3].duration;`);
  ok('a sound saved on a pad while its old one is still being read stays', late === 2, late);

  /* ── one visit on which the phone has no memory for two of them ── */
  takeBack = await before(p, `(function () { var A = window.AudioBuffer, n = 0; window.AudioBuffer = function (o) { n++; if (n === 3 || n === 4) throw new DOMException('no memory', 'NotSupportedError'); return new A(o); }; window.AudioBuffer.prototype = A.prototype; })();`);
  await come(p, '/');
  const tight = await p.ev(`JSON.stringify({ unread: SMP.unread.length, missing: SMP.missing.length, ids: SMP.state.pads.filter(function (q) { return q.id; }).length })`);
  await p.ev(`SMPS.flush(); 1`); await takeBack(); await come(p, '/');
  const roomy = await names(p);
  ok('no memory for a sound is not a lost sound: it is there again on the next visit', tight === '{"unread":2,"missing":0,"ids":5}' && roomy === 's1,s2,s3,s4,new', { tight, roomy });

  /* ── settings that cannot be written ── */
  const full = await run(p, `var set = Storage.prototype.setItem, q = JSON.stringify(SMP.state.pads[0]), id = SMP.state.pads[0].id, b = SMP.buffers[0], n = (await SMPS.ids()).length; Storage.prototype.setItem = function () { throw new Error('full'); };
    var r = await SMP.savePad(0, __sine(1, 900, 48000), { name: 'over' }), e = await SMP.savePad(12, __sine(1, 900, 48000), { name: 'on' }); Storage.prototype.setItem = set;
    return { over: r.why, on: e.why, same: JSON.stringify(SMP.state.pads[0]) === q && SMP.buffers[0] === b, empty: SMP.state.pads[12].id === null && !SMP.buffers[12], old: !!(await SMPS.getAudio(id)), left: (await SMPS.ids()).length - n };`);
  ok('a save whose settings the browser does not take is no save: it says so, and the pad keeps what it had', full.over === 'store' && full.on === 'store' && full.same === true && full.empty === true && full.old === true && full.left === 0, full);
  const order = await run(p, `var del = SMPS.delAudio, o = [SMP.state.pads[0].id, SMP.state.pads[4].id].map(function (id) { return localStorage.getItem('psm_').indexOf(id) > 0; }); SMPS.delAudio = function (id) { o.push(localStorage.getItem('psm_').indexOf(id) < 0); return del(id); }; await SMP.savePad(0, __sine(1, 200, 48000), { name: 's1' }); await SMP.clearPad(4); SMPS.delAudio = del; return o.join();`);
  ok('a recording is deleted only after the settings that no longer need it are written', order === 'true,true,true,true', order);

  /* ── the app is open twice ── tab p has slept through what tab q did, as a tab in the background does */
  takeBack = await before(p, `window.addEventListener('storage', function (e) { if (window.__asleep) e.stopImmediatePropagation(); }, true);`);
  await run(p, `for (var i = 0; i < 16; i++) await SMP.clearPad(i); return SMPS.flush();`); await fill(p, 0, 2, 'A'); await come(p, '/'); await takeBack();
  const stale = await p.ev(`(function () { var o = JSON.parse(localStorage.getItem('psm_')); o.v = 1; return JSON.stringify(o); })()`);
  const q = await page('/'); await come(q);
  await p.ev(`window.__asleep = true; 1`); await fill(q, 2, 6, 'B');
  await p.tap(pad(1)); await sleep(600);
  const r = await page('/'); await come(r);
  const both = { p: await names(p), r: await names(r) };
  ok('a touch in the older tab does not cost what the newer one has saved, and brings it in', both.r === 'A1,A2,B3,B4,B5,B6' && both.p === both.r, both);
  const shared = await run(q, `var id = SMP.state.pads[0].id; await SMP.copyPad(0, 7); SMPS.flush(); return id;`);
  await run(p, `await SMP.clearPad(0); return true;`);
  ok('a recording the other tab has put on another pad is not deleted with this one\'s', await run(p, `return !!(await SMPS.getAudio('${shared}'));`) === true);
  const file = await run(p, `window.__kit = await (await SMP.backup()).arrayBuffer(); return __kit.byteLength > 1000;`);
  await run(q, `await SMP.copyPad(1, 9); return true;`);
  const back = await run(p, `var r = await SMP.restore(__kit); return { r: r.ok, pad: SMP.state.pads[9].name, there: !!(await SMPS.getAudio(SMP.state.pads[9].id)), late: await __till(function () { return !!SMP.buffers[9]; }) };`);
  ok('nor with the kit that a RESTORE takes away', file === true && back.r === true && back.pad === 'A2' && back.there === true && back.late === true, back);
  await run(p, `await SMP.clearPad(9); return true;`); await until('(both are the same again)', q, `!SMP.state.pads[9].id && SMP.buffers.filter(Boolean).length === 6`);
  await run(q, `SMP.set(4, 'vol', 7); return SMPS.flush();`); await sleep(200); const slept = await p.ev(`SMP.state.pads[4].vol`);
  const hid = await p.away(300); await p.ev(HELPERS);          /* away() has a __w of its own */
  await until('a tab that slept through it has it when it is looked at again', p, `SMP.state.pads[4].vol === 7 && ${hid} && ${slept} !== 7`);
  await p.ev(`window.__asleep = false; 1`);
  await run(p, `SMP.set(1, 'pitch', 5); return true;`); await run(q, `SMP.set(1, 'pitch', -5); SMP.set(2, 'vol', 33); return SMPS.flush();`);
  await until('awake, a tab follows the other at once, and keeps what is being changed in it', p, `SMP.state.pads[2].vol === 33 && !!SMP.buffers[2] && SMP.state.pads[1].pitch === 5`);
  await until('and that is what both have in the end', q, `SMP.state.pads[1].pitch === 5`);
  await run(p, `SMP.set(5, 'loop', true); SMP.play(5); SMPS.flush(); await __w(400); return true;`);
  await run(q, `SMP.setBus('vol', 44); SMP.setRatio('on', true); SMP.set(2, 'e', 0.5); await SMP.savePad(5, __sine(2, 500, 48000), { name: 'B6' }); return true;`);
  const there = await run(p, `var o = { on: await __till(function () { return SMP.buffers[5] && SMP.buffers[5].duration === 2; }), v: SMP._voices(5), vol: smpBusVol, ends: (SMP.slices[2] || []).reduce(function (n, x) { return n + x.dur; }, 0) };
    SMP.play(2); await __w(100); o.dry = SMP._nodes.rf.dry.gain.value; SMP.stopAll(); return o;`);
  ok('another sound on a pad that is looping here, the bus, the ratio filter, a moved E: all as they are there', there.on === true && there.v === 0 && there.vol === 44 && Math.abs(there.ends - 0.5) < 1e-6 && there.dry < 0.01, there);
  await run(q, `SMP.setBus('vol', 80); SMP.setRatio('on', false); return SMPS.flush();`); await until('(the bus is put back)', p, `smpBusVol === 80`);
  const word = await run(p, `SMPGET.open(11); await SMPGET.fromFile(__wavFile(__sine(1, 900, 48000), 'x.wav')); return document.querySelector('.smp-take-save').textContent;`);
  await run(q, `await SMP.savePad(11, __sine(1, 500, 48000), { name: 'B12' }); return true;`);
  await until('GET open here for a pad that is filled there: the key says REPLACE', p, `'${word}' === 'SAVE TO PAD 12' && document.querySelector('.smp-take-save').textContent === 'REPLACE PAD 12'`);
  await run(p, `SMPGET.close(); await SMP.clearPad(11); return true;`); await until('(and it is empty again in both)', q, `!SMP.state.pads[11].id && !SMP.buffers[11]`);
  await q.ev(`localStorage.setItem('psm_', ${JSON.stringify(stale)}); 1`); await sleep(300);
  await p.tap(pad(2)); await sleep(600); const last = { p: await names(p), kept: await p.ev(`JSON.parse(localStorage.getItem('psm_')).pads.filter(function (x) { return x.id; }).length`) };
  ok('a page that still runs the app\'s older code cannot empty pads here', last.p === 'A2,B3,B4,B5,B6,A1' && last.kept === 6, last);

  /* ── playing while INSIDE records ── */
  await run(p, `SMP.stopAll(); SMPGET.open(8, 'inside'); return true;`); await p.tap('.smp-src-inside .smp-rec'); await until('recording', p, `SMP.rec.secs > 0.2`);
  await p.tap(pad(9)); const stray = { sheet: await p.ev(`SMPGET.target`), on: await p.ev(`SMP.rec.active`) };
  await p.tap(pad(2)); stray.plays = await p.ev(`SMP._voices(2)`); await p.tap('.tab[data-tab="sampler"]'); stray.take = await p.ev(`SMPGET.target + ' ' + (SMPGET.takeMeta && SMPGET.takeMeta.src)`); await p.ev(`SMPGET.close(); SMP.stopAll(); 1`);
  ok('a stray touch on an empty pad opens nothing over the pads that are being played', stray.sheet === -1 && stray.on === true && stray.plays === 1 && stray.take === '8 inside', stray);

  /* ── the phone takes the audio away while a loop is latched ── */
  await run(p, `SMP.set(3, 'loop', true); SMP.play(3); await __w(300); await AC.suspend(); await __w(100); return true;`);
  await p.tap(pad(3)); const wakes = await run(p, `await __till(function () { return AC.state === 'running'; }); await __w(150); return { v: SMP._voices(3), pk: await __peak(FX.ports('sampler').tap, 200) };`);
  await p.tap(pad(3)); await sleep(200); wakes.then = await p.ev(`SMP._voices(3)`);
  ok('the first tap on a loop the phone had silenced is heard, the next one stops it', wakes.v === 1 && wakes.pk > 0.05 && wakes.then === 0, wakes);

  /* ── the server has gone since the page came ── */
  const REC = `var on = await SMP.rec.start('sampler'); await __w(400); var r = on ? await SMP.rec.stop() : null; var says = SMPGET.msg; SMPGET.close(); return { on: on, secs: r ? +r.buffer.duration.toFixed(1) : 0, says: says };`;
  await come(p, '/'); await stopServer(); await sleep(300);
  const alone = await run(p, REC); ok('the first recording needs nothing from it', alone.on === true && alone.secs > 0.2, alone);
  await startServer();
  for (const [what, gives] of [['did not come with the page', `Promise.reject(new Error('no'))`], ['came as something else', `Promise.resolve(new Response('<html>'))`]]) {
    takeBack = await before(p, `(function () { var f = window.fetch; window.fetch = function (u) { return /rec[.]js/.test(String(u)) ? ${gives} : f.apply(this, arguments); }; })();`);
    await come(p, '/'); await takeBack(); await stopServer(); await sleep(300);
    const none = await run(p, REC); await startServer(); await sleep(300); const then = await run(p, REC);
    ok(`where its code ${what}, it is asked for again, and works once the server is back`, none.on === false && then.on === true && then.secs > 0.2, { none, then });
  }
  ok('no page threw', p.errors.length + q.errors.length + r.errors.length === 0, [p.errors, q.errors, r.errors]);
} catch (e) { ok(String(e && e.stack || e), false); }
finish();
