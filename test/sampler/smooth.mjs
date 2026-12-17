// SAMPLER, FIT SMOOTH in a real browser: the stretched copy a pad plays, and when it is made anew.
// The stretching itself is checked in stretch.test.js.
//   node test/sampler/smooth.mjs
import { rig } from '../link/rig.mjs';
import { run, HELPERS } from './helpers.mjs';

const { startServer, openBrowser, page, ok, until, finish } = rig({ port: 3087, debugPort: 9401 });
const near = (a, b, by) => Math.abs(a - b) <= by;

/* what is heard is read from a take (__take), in seconds from its first sound */
const MORE = `
window.__first = function (k) { var i = 0; while (i < k.d.length && Math.abs(k.d[i]) < 0.02) i++; return i; };
/* the pitch from a to b: the one it has for most of that time, so that a short burst does not count */
window.__hz = function (k, a, b) { var i0 = __first(k), per = [], last = -1; for (var i = i0 + Math.round(a * k.sr) + 1; i < i0 + b * k.sr; i++) if (k.d[i - 1] < 0 && k.d[i] >= 0) { if (last > 0) per.push(i - last); last = i; } per.sort(function (x, y) { return x - y; }); var all = 0, sum = 0, n = 0; per.forEach(function (x) { all += x; }); while (n < per.length && (sum += per[n]) < all / 2) n++; return per.length ? Math.round(k.sr / per[n]) : 0; };
/* how far its level strays from its usual one, down and up, in 10 ms windows */
window.__even = function (k, a, b) { var i0 = __first(k), w = Math.round(0.01 * k.sr), r = []; for (var i = i0 + Math.round(a * k.sr); i < i0 + b * k.sr; i += w) { for (var s = 0, q = i; q < i + w; q++) s += k.d[q] * k.d[q]; r.push(Math.sqrt(s / w)); } r.sort(function (x, y) { return x - y; }); return [r[0] / r[r.length >> 1], r[r.length - 1] / r[r.length >> 1]]; };
/* one tone, then another, each sec / 2 long */
window.__halves = function (sec, hz1, hz2, sr) { var a = __sine(sec / 2, hz1, sr).getChannelData(0), c = __sine(sec / 2, hz2, sr).getChannelData(0), b = new AudioBuffer({ length: a.length + c.length, numberOfChannels: 1, sampleRate: sr }); b.getChannelData(0).set(a); b.getChannelData(0).set(c, a.length); return b; };
/* a quiet tone of hz with a short loud burst on each time given: a stretch blurs a 2 ms click, these it leaves whole */
window.__hits = function (sec, hz, sr, at) { var b = __sine(sec, hz, sr), d = b.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] *= 0.2; at.forEach(function (t) { for (var k = 0, a = Math.round(t * sr); k < 0.06 * sr && a + k < d.length; k++) d[a + k] += 0.8 * Math.exp(-k / (0.02 * sr)) * Math.sin(2 * Math.PI * 2500 * k / sr); }); return b; };
window.__at = function (k) { return __hitsIn(k, 0.35, 0.2).map(function (h) { return +h.t.toFixed(3); }); };
/* a sound on a pad, at full level */
window.__put = async function (pad, b, set) { await SMP.savePad(pad, b, { name: 'p' + pad }); await SMP.analyse(pad); SMP.set(pad, 'vol', 100); for (var k in set) if (k === 'bpm') SMP.setBpm(pad, set[k]); else SMP.set(pad, k, set[k]); };
1`;

try {
  await startServer(); await openBrowser();
  const p = await page('/?sampler=on');
  const ready = async (label) => { await until(label, p, `typeof SMPUI === 'object' && typeof SMP === 'object'`); await p.ev(HELPERS); await p.ev(MORE); await p.ev(`try{dismissLanding()}catch(e){}; switchTab('sampler'); 1`); await p.tap('.smp-strip'); await run(p, `await SMP.ready; getAC(); SMP.setBus('vol', 100); return __till(function () { return AC.state === 'running'; });`); };
  await ready('the sampler code arrives');

  /* ── a phone that cannot do it: what it needs does not arrive, or will not start ── */
  const BEATS = `var W = window.Worker, o = { was: SMP.smooth.ready }; TF.setBpm(60);
    await __put(2, __sine(8, 400, 48000), { bpm: 60, warp: true, loop: true, fit: 'tape' }); SMP.play(2); await __w(150); o.others = 0; SMP._onSlice = function (pad) { if (pad === 2) o.others++; };
    await __put(0, __hits(1, 400, 48000, [0, 0.5]), { bpm: 120 }); SMP.set(0, 'warp', true); window.Worker = BREAK; SMP.set(0, 'fit', 'smooth'); o.r = await SMP.smooth.render(0); window.Worker = W; o.now = SMP.smooth.ready; o.busy = SMP.smooth.busy(0); SMP._onSlice = null; o.v = SMP._voices(2); SMP.stopAll(); await SMP.clearPad(2);
    var k = await __take(function () { SMP.play(0); }, 1500); o.hits = __at(k); o.hz = __hz(k, 0.1, 0.4); await SMP.clearPad(0); SMPS.flush(); return o;`;
  const says = (o) => o.was === true && o.others === 0 && o.v === 1 && o.r === null && o.now === false && o.busy === false && o.hits.length === 2 && near(o.hits[1], 1, 0.01) && near(o.hz, 400, 2);
  const once = await run(p, `var W = window.Worker, n = 0, bad = 2, o = {}; await __put(0, __sine(1, 400, 48000), { speed: 80 }); await __put(1, __sine(1, 400, 48000), { speed: 80 });
    window.Worker = function () { var w = this; this.postMessage = function (d) { n++; setTimeout(function () { w.onmessage({ data: n === bad ? null : { chans: d.chans.map(function () { return new Float32Array(d.len + d.tail); }) } }); }, n === bad ? 40 : 5); }; };
    SMP.set(0, 'fit', 'smooth'); o.a = !!(await SMP.smooth.render(0)); SMP.set(1, 'fit', 'smooth'); o.b = !!(await SMP.smooth.render(1)); window.Worker = W;
    o.ready = SMP.smooth.ready; o.full = [SMP.smooth.full(0), SMP.smooth.full(1)].join(); o.kept = !!SMP._smoothBuf(0); SMP.set(1, 'tone', 1); await __w(700); o.tries = n; SMP.set(1, 'speed', 81); o.again = await __till(function () { return !!SMP._smoothBuf(1); });
    bad = n + 1; SMP.set(1, 'speed', 70); var r = SMP.smooth.render(1); await __w(10); SMP.set(1, 'speed', 60); await r; o.other = await __till(function () { var b = SMP._smoothBuf(1); return !!b && Math.abs(b.duration - 1 / 0.6) < 0.03; }); await SMP.clearPad(0); await SMP.clearPad(1); SMPS.flush(); return o;`);
  ok('a copy that fails after others have worked: that pad does without, SMOOTH stays, and nothing is tried until another copy is wanted', once.tries === 2 && once.a === true && once.b === false && once.ready === true && once.full === 'false,true' && once.kept === true && once.again === true, once);
  ok('and when another one is wanted by the time it fails, that one is made', once.other === true, once);
  await p.load('/'); await ready('reloaded');
  const gone = await run(p, BEATS.replace('BREAK', `function (u) { return new W(/stretch/.test(u) ? 'js/nothing-here.js' : u); }`));
  ok('the stretcher does not arrive: it is said, and the pad plays in BEATS\'s way', says(gone), gone);
  await p.load('/'); await ready('reloaded');
  const dead = await run(p, BEATS.replace('BREAK', `function (u) { return new W(/stretch/.test(u) ? URL.createObjectURL(new Blob(["WebAssembly.instantiate = function () { return Promise.reject(new Error('no')); }; var real = importScripts; importScripts = function (f) { real(new URL(f, '" + location.origin + "/js/').href); }; importScripts('sampler-stretch.js');"])) : u); }`));
  ok('the same when its WebAssembly will not start', says(dead), dead);
  await p.load('/'); await ready('reloaded');

  /* ── the copy ── pad 1: a tone with a click on each of four beats at 120 */
  const one = await run(p, `TF.setBpm(90); await __put(1, __hits(2, 400, 48000, [0, 0.5, 1, 1.5]), { bpm: 120, warp: true }); var was = SMP.mem(), n = 0; SMP.set(1, 'fit', 'smooth'); var busy = SMP.smooth.busy(1), b = await SMP.smooth.render(1), q = SMP.state.pads[1];
    SMP._onSlice = function () { n++; }; var k = await __take(function () { SMP.play(1); }, 2900); SMP._onSlice = null;
    return { busy: busy, done: SMP.smooth.busy(1), off: b.duration - (q.e - q.s) * 120 / 90, mem: SMP.mem() - was - b.length * 4, n: n, over: SMP._voices(1), hits: __at(k), hz: __hz(k, 0, 2.6) };`);
  ok('SMOOTH renders S..E at the wanted length, and it counts as memory', one.busy === true && one.done === false && one.off >= 0 && one.off < 0.05 && one.mem === 0, one);
  ok('it is played as one source: the hits are on the master\'s beats, the pitch is its own', one.n === 1 && one.over === 0 && one.hits.length === 4 && one.hits.every((t, i) => near(t, i * 2 / 3, 0.008)) && one.hz === 400, one);
  const rest = await run(p, `var before = SMP._smoothBuf(1); TF.setBpm(100); var rate = SMP._rateOf(1); await __w(300); var same = SMP._smoothBuf(1) === before; await __till(function () { return SMP._smoothBuf(1) !== before; }); return { rate: rate, same: same, now: SMP._smoothBuf(1).duration, then: SMP._rateOf(1) };`);
  ok('a tempo change re-renders after 400 ms of rest, and the old render is nudged meanwhile', near(rest.rate, 100 / 90, 1e-6) && rest.same === true && near(rest.now, 2.4, 0.03) && near(rest.then, 1, 1e-6), rest);
  const oct = await run(p, `SMP.set(1, 'pitch', 12); await SMP.smooth.render(1); var k = await __take(function () { SMP.play(1); }, 2000); SMP.stopAll(); SMP.set(1, 'pitch', 0); await SMP.smooth.render(1); return { hz: __hz(k, 0, 1.9), hits: __at(k) };`);
  ok('PITCH an octave up is twice the pitch at the same length', oct.hz === 800 && oct.hits.length >= 3 && oct.hits.every((t, i) => near(t, i * 0.6, 0.008)), oct);

  /* ── a loop that is running ── */
  const live = await run(p, `TF.setBpm(90); SMP.set(1, 'loop', true); await SMP.smooth.render(1); await __w(150); var old = SMP._smoothBuf(1), o = {}, t0;
    var k = await __take(async function () { SMP.play(1); t0 = AC.currentTime; await __w(800); o.at = AC.currentTime - t0; TF.setBpm(120 * 0.6); await __w(330); o.same = SMP._smoothBuf(1) === old; o.v1 = SMP._voices(1); await __till(function () { return SMP._smoothBuf(1) !== old; }); o.land = AC.currentTime - t0; }, 2600);
    o.v2 = SMP._voices(1); SMP.play(1); await __w(60); o.v3 = SMP._voices(1); var h = __at(k); o.gaps = h.slice(1).map(function (t, i) { return +(t - h[i]).toFixed(3); });
    o.hz = [__hz(k, 0.1, 0.7), __hz(k, o.at + 0.1, o.at + 0.3), __hz(k, o.land + 0.1, o.land + 2)]; return o;`);
  ok('the tempo moves under a running loop: it goes with it at once, by its speed, and has its pitch back when the new copy is there', live.same === true && near(live.hz[0], 400, 2) && near(live.hz[1], 320, 4) && near(live.hz[2], 400, 2), live);
  ok('all the while it is one voice that keeps its place in the bar, and the next tap stops it', live.v1 === 1 && live.v2 === 1 && live.v3 === 0 && live.gaps.length >= 4 && near(live.gaps[0], 2 / 3, 0.008) && live.gaps[1] > 0.67 && live.gaps[1] < 0.836 && live.gaps.slice(2).every((g) => near(g, 60 / 72, 0.008)), live);
  /* a loop that takes up a new shape, on a page as slow as a phone's: each source is made before its time has come */
  const join = await run(p, `TF.setBpm(90); await SMP.smooth.render(1); await __w(150); var o = { late: [] }, gain = AC.createGain, start = AudioBufferSourceNode.prototype.start;
    var k = await __take(async function () { SMP.play(1); await __w(900); AC.createGain = function () { var e = performance.now() + 6; while (performance.now() < e); return gain.call(AC); };
      AudioBufferSourceNode.prototype.start = function (w) { start.apply(this, arguments); o.late.push(+(AC.currentTime - w).toFixed(4)); };
      SMP.set(1, 'fit', 'tape'); await __w(300); SMP.set(1, 'fit', 'smooth'); await __w(200); delete AC.createGain; AudioBufferSourceNode.prototype.start = start;
      SMP.set(1, 'fit', 'tape'); SMP.set(1, 'fit', 'smooth'); }, 1500); o.v = SMP._voices(1); SMP.stopAll(); var h = __at(k); o.gaps = h.slice(1).map(function (t, i) { return +(t - h[i]).toFixed(3); }); return o;`);
  ok('a new shape is begun in time, not late', join.late.length >= 2 && join.late.every((d) => d <= 0), join);
  ok('two of them at once, and the loop still keeps its place', join.v === 1 && join.gaps.length >= 3 && join.gaps.every((g) => near(g, 2 / 3, 0.008)), join);
  /* while the clock runs a new tempo takes hold 0.1 s on. Pad 7: a hit in that moment, with SMOOTH and with TAPE */
  const soon = await run(p, `TF.setBpm(120); await __put(7, __hits(2, 400, 48000, [0, 0.5, 1, 1.5]), { bpm: 120, warp: true, fit: 'tape' }); SMP.set(1, 'vol', 0); SMP.play(1); await __w(200);
    var k = await __take(async function () { TF.setBpm(90); await __w(20); SMP.play(7); }, 1500), o = { tape: [__hz(k, 0.2, 0.6), __hz(k, 0.8, 1.2)] }; SMP.set(7, 'fit', 'smooth'); await SMP.smooth.render(7);
    k = await __take(async function () { TF.setBpm(100); await __w(20); SMP.play(7); }, 1500); o.smooth = [__hz(k, 0.2, 0.4), __hz(k, 0.7, 0.9)]; SMP.stopAll(); SMP.set(1, 'vol', 100); await SMP.clearPad(7); return o;`);
  ok('a pad hit just after the tempo was moved goes with the new one, TAPE or SMOOTH', soon.tape.every((h) => near(h, 300, 2)) && soon.smooth.every((h) => near(h, 400 * 10 / 9, 3)), soon);
  /* at its own tempo a pad needs no copy: it is the sound itself, and goes with the master all the same */
  const self = await run(p, `TF.setBpm(120); SMP.set(1, 'loop', false); await __put(7, __sine(3, 400, 48000), { bpm: 120, warp: true, fit: 'smooth' }); await SMP.smooth.render(7); var o = { none: SMP._smoothBuf(7) };
    var k = await __take(async function () { SMP.play(7); await __w(400); TF.setBpm(96); }, 1200); o.hz = [__hz(k, 0.1, 0.35), __hz(k, 0.6, 1.4)]; SMP.stopAll(); TF.setBpm(120); SMP.setBpm(7, 119.97); o.hair = [SMP.smooth.busy(7), +SMP._rateOf(7).toFixed(6)].join(); SMP.setBpm(7, 119); o.more = SMP.smooth.busy(7); await SMP.clearPad(7); return o;`);
  ok('a hair off the master\'s tempo is no reason for a copy: the speed makes up for it', self.hair === 'false,' + +(120 / 119.97).toFixed(6) && self.more === true, self);
  ok('a pad at its own tempo plays the sound itself, and a hit that is running follows the master too', self.none === null && near(self.hz[0], 400, 2) && near(self.hz[1], 320, 2), self);
  /* Pad 8: a steady tone on TAPE, pitched (its round is then shorter) and put on SMOOTH before that round is over */
  const kept = await run(p, `TF.setBpm(120); await __put(8, __sine(2, 400, 48000), { bpm: 120, warp: true, loop: true, fit: 'tape' }); var b, k = await __take(async function () { SMP.play(8); b = AC.currentTime; await __w(400); SMP.set(8, 'pitch', 5); await __w(200); SMP.set(8, 'fit', 'smooth'); b = AC.currentTime - b; }, 1200); SMP.stopAll(); await SMP.clearPad(8); return { even: __even(k, b - 0.1, b + 1.1), v: SMP._voices(8) };`);
  ok('a TAPE loop pitched and given another FIT in the same round sounds on', kept.even[0] > 0.5, kept);
  /* Pad 9: the new shape comes in 5 ms after the loop has come round (the clock is held still for that one call) */
  const edge = await run(p, `await __put(9, __hits(1, 400, 48000, [0, 0.25, 0.5, 0.75]), { bpm: 120, warp: true, loop: true, fit: 'beats' }); var at = 0, was, o = { left: [] };
    var k = await __take(async function () { SMP._onSlice = function (pad, i, t) { if (pad === 9 && i === 0) at = t; }; SMP.play(9); await __w(300);
      for (var n = 0; n < 2; n++) { was = at; await __till(function () { return at !== was; }); while (AC.currentTime < at - 0.03) await __w(2); o.left.push(+(at + 0.005 - AC.currentTime).toFixed(3));
        Object.defineProperty(AC, 'currentTime', { configurable: true, get: function () { return at - 0.015; } }); try { SMP.set(9, 'fit', 'tape'); } finally { delete AC.currentTime; } await __w(600); SMP.set(9, 'fit', 'beats'); } }, 500);
    SMP._onSlice = null; SMP.stopAll(); await SMP.clearPad(9); var h = __at(k); o.gaps = h.slice(1).map(function (t, i) { return +(t - h[i]).toFixed(3); }); return o;`);
  ok('a new shape that comes in just after the loop has come round is not late by that much', edge.left.length === 2 && edge.left.every((s) => s > 0) && edge.gaps.length >= 10 && edge.gaps.every((g) => near(g, 0.25, 0.0025)), edge);
  /* WARP off: SPEED sets the length. Pad 2: one second of a steady tone, looped */
  const held = await run(p, `await __put(2, __sine(1, 400, 48000), { loop: true, speed: 80, fit: 'smooth' }); await SMP.smooth.render(2); var k = await __take(function () { SMP.play(2); }, 3000), o = { even: __even(k, 0.1, 2.8), hz: __hz(k, 0, 2.8) }, old = SMP._smoothBuf(2);
    var k2 = await __take(async function () { SMP.set(2, 'speed', 64); await __w(300); }, 10); o.nudged = __hz(k2, 0.2, 0.3); o.same = SMP._smoothBuf(2) === old; await __till(function () { return SMP._smoothBuf(2) !== old; }); await __w(100);
    k2 = await __take(function () {}, 300); o.back = __hz(k2, 0, 0.3); o.v = SMP._voices(2);
    SMP.set(2, 'loop', false); o.once = SMP.smooth.busy(2); SMP.set(2, 'loop', true); SMP.play(2); SMP.set(2, 'speed', 100); await __till(function () { return !SMP._smoothBuf(2); }); await __w(100); k2 = await __take(function () {}, 300); o.own = __hz(k2, 0, 0.3); o.v2 = SMP._voices(2); o.left = SMP._smoothBuf(2); SMP.stopAll(); return o;`);
  ok('a looped tone at SPEED 80 %: its own pitch, and coming round is not heard', held.hz === 400 && held.even[0] > 0.94 && held.even[1] < 1.06, held);
  ok('LOOP switched: a copy made to go round is not the one for a single hit', held.once === true, held);
  ok('SPEED turned under it: the same, first by its speed, then at its own pitch; at 100 % it is the sound itself again', held.same === true && near(held.nudged, 320, 3) && near(held.back, 400, 2) && held.v === 1 && near(held.own, 400, 2) && held.v2 === 1 && held.left === null, held);
  const left = await run(p, `var o = [], make = AC.createBufferSource, n; await __put(9, __sine(3, 400, 48000), { loop: true, speed: 80, fit: 'smooth' });
    for (var rev of [false, true]) { SMP.set(9, 'rev', rev); await SMP.smooth.render(9); SMP.play(9); await __w(150); n = 0; AC.createBufferSource = function () { n++; return make.call(AC); }; SMP.set(9, 'fit', 'tape'); await __w(500); delete AC.createBufferSource; o.push(n + (SMP._smoothBuf(9) ? ' copy' : '') + ' ' + SMP._voices(9)); SMP.stopAll(); SMP.set(9, 'fit', 'smooth'); }
    await SMP.clearPad(9); return o;`);
  ok('off SMOOTH again: a running loop goes over to the sound itself, once, REV or not', left.join() === '1 1,1 1', left);

  /* a plucked note begins at nothing, and so must its copy, though the stretch spreads the attack to both sides */
  const tick = await run(p, `var b = new AudioBuffer({ length: 48000, numberOfChannels: 1, sampleRate: 48000 }), d = b.getChannelData(0); for (var i = 0; i < d.length; i++) { var t = i / 48000, s = 0; [220, 440, 660, 880, 1320].forEach(function (h) { s += Math.sin(2 * Math.PI * h * t); }); d[i] = 0.16 * s * Math.min(1, t / 0.002) * Math.exp(-t / 0.5); }
    var jump = function (d, a, z) { for (var m = 0, i = a; i < z; i++) m = Math.max(m, Math.abs(d[i] - d[i - 1])); return +m.toFixed(3); }, o = {}; SMP.stopAll(); await __w(300); await __put(2, b, { speed: 80, fit: 'smooth' }); var c = (await SMP.smooth.render(2)).getChannelData(0); o.copy = +Math.abs(c[0]).toFixed(3); o.usual = jump(c, 9600, 48000);
    var k = await __take(function () { SMP.play(2); }, 600), i0 = 1; while (Math.abs(k.d[i0]) < 0.01) i0++; o.heard = jump(k.d, i0, i0 + 96); o.level = +Math.max.apply(null, k.d.slice(i0, i0 + 960)).toFixed(2);
    SMP.set(2, 'loop', true); await SMP.smooth.render(2); k = await __take(function () { SMP.play(2); }, 300); SMP.stopAll(); i0 = 1; while (Math.abs(k.d[i0]) < 0.01) i0++; o.loop = jump(k.d, i0, i0 + 96); return o;`);
  ok('a copy begins without a click, and still with its attack', tick.copy < 0.01 && tick.heard <= 1.5 * tick.usual && tick.loop <= 1.5 * tick.usual && tick.level > 0.4, tick);
  /* ── S, E and REV ── pad 3: 300 Hz, then 600 Hz, at 44.1 kHz */
  const part = await run(p, `await __put(3, __halves(2, 300, 600, 44100), { speed: 50, fit: 'smooth' }); await SMP.smooth.render(3); var old = SMP._smoothBuf(3), o = {}; SMP.set(3, 's', 1);
    var k = await __take(function () { SMP.play(3); o.old = SMP._smoothBuf(3) === old; }, 250); o.hz = __hz(k, 0.02, 0.2); SMP.stopAll(); await SMP.smooth.render(3); o.len = SMP._smoothBuf(3).duration;
    SMP.set(3, 's', 0); k = await __take(function () { SMP.play(3); }, 250); o.out = __hz(k, 0.05, 0.2); SMP.stopAll();
    SMP.set(3, 'rev', true); await SMP.smooth.render(3); k = await __take(function () { SMP.play(3); }, 2400); SMP.stopAll(); o.rev = [__hz(k, 0.1, 1.8), __hz(k, 2.1, 2.3)]; old = SMP._smoothBuf(3);
    SMP.set(3, 'e', 1); k = await __take(function () { SMP.play(3); o.old2 = SMP._smoothBuf(3) === old; }, 250); o.rev2 = __hz(k, 0.05, 0.2); SMP.stopAll(); SMP.set(3, 'e', 2); return o;`);
  ok('S moved: the next hit begins there, at its own pitch, out of the copy there is', part.old === true && near(part.hz, 600, 6) && near(part.len, 2, 0.03), part);
  ok('S moved to before what the copy holds: the sound itself is played, at the speed that gives the length', near(part.out, 150, 2), part);
  ok('E moved on a reversed pad: the next hit begins there, out of the copy there is', part.old2 === true && near(part.rev2, 300, 4), part);
  ok('REV: backwards, at the wanted length', near(part.rev[0], 600, 3) && near(part.rev[1], 300, 6), part);
  const tune = await run(p, `var o = {}; SMP.set(3, 'rev', false); await SMP.smooth.render(3); var k = await __take(function () { var t = AC.currentTime + 0.05; SMP.play(3, t, t + 1, { by: 'x', tune: 12 }); }, 2300); o.hz = [__hz(k, 0.1, 0.9), __hz(k, 1.1, 1.9)]; o.over = SMP._voices(3); return o;`);
  ok('TUNE of a TRACKER lane works on the copy as on a tape', near(tune.hz[0], 600, 4) && near(tune.hz[1], 1200, 10) && tune.over === 0, tune);

  /* a phone that follows another one in LINK plays no pads: it makes no copies either, until it is its own again */
  const led = await run(p, `TF.setBpm(90); await SMP.smooth.render(1); var info = LINK.info, role = 'slave', old = SMP._smoothBuf(1), o = {}; LINK.info = function () { var i = info(); i.role = role; return i; };
    TF.setBpm(80); await __w(900); o.same = SMP._smoothBuf(1) === old; role = null; LINK.start('master', 'r', 'k'); LINK.stop(); /* it announces its state, as it does when a room ends */ o.after = await __till(function () { return SMP._smoothBuf(1) !== old; }); LINK.info = info; return o;`);
  ok('a phone led by another makes no copies, and catches up when the room has ended', led.same === true && led.after === true, led);

  /* ── memory ── */
  const full = await run(p, `var cap = SMPC.LIM.mem, o = {}; await __put(4, __sine(1, 500, 48000), { speed: 50 }); var m = SMP.mem(), sec = 48000 * 4;
    SMPC.LIM.mem = m + 1.9 * sec; o.no = SMP.set(4, 'fit', 'smooth'); o.fit = SMP.state.pads[4].fit; SMP.set(4, 'e', 0.5); SMPC.LIM.mem = m + 1.1 * sec; o.yes = SMP.set(4, 'fit', 'smooth'); o.got = !!(await SMP.smooth.render(4)); o.mem = SMP.mem() <= SMPC.LIM.mem;
    SMP.set(4, 'e', 1); o.late = await SMP.smooth.render(4); o.full = SMP.smooth.full(4); o.busy = SMP.smooth.busy(4); o.left = SMP._smoothBuf(4); o.rate = SMP._rateOf(4); o.back = SMP.mem() === m; SMP.set(4, 'speed', 51); o.stays = SMP.smooth.full(4) && SMP._rateOf(4) === 1; SMP.set(4, 'speed', 50);
    SMPC.LIM.mem = cap; SMP.set(4, 'tone', 1); o.again = await __till(function () { return !!SMP._smoothBuf(4); }); o.ok = SMP.smooth.full(4); await SMP.clearPad(4); return o;`);
  ok('no room for the copy: SMOOTH is refused, and nothing changes', full.no && full.no.ok === false && full.no.why === 'mem' && full.fit === 'tape', full);
  ok('a copy that would grow past the room there is: there is none, the pad plays without it, and it comes by itself once there is room', full.yes.ok === true && full.got === true && full.mem === true && full.late === null && full.full === true && full.busy === false && full.left === null && full.rate === 1 && full.back === true && full.stays === true && full.again === true && full.ok === false, full);
  const pair = await run(p, `TF.setBpm(90); await SMP.smooth.render(1); var m = SMP.mem(), o = {}; SMP.copyPad(1, 5); await SMP.smooth.render(5); o.one = SMP._smoothBuf(5) === SMP._smoothBuf(1) && SMP.mem() === m; SMP.set(5, 'fine', 40); await SMP.smooth.render(5); o.two = SMP._smoothBuf(5) !== SMP._smoothBuf(1) && SMP._smoothBuf(1) !== null && SMP.mem() > m; return o;`);
  ok('COPY TO: the two pads share one copy until one of them is changed', pair.one === true && pair.two === true, pair);
  const race = await run(p, `await __put(6, __sine(8, 500, 48000), { speed: 60, fit: 'smooth' }); var r = SMP.smooth.render(6); await __w(5); await SMP.clearPad(6); await SMP.savePad(6, __sine(1, 250, 48000), { name: 'new' }); var b = await r; await __w(600); return { b: b, left: SMP._smoothBuf(6), busy: SMP.smooth.busy(6), fit: SMP.state.pads[6].fit };`);
  ok('a pad cleared and filled anew while its copy is being made does not get that copy', race.b === null && race.left === null && race.busy === false && race.fit === 'tape', race);

  const kit = await run(p, `SMP.set(5, 'fine', 0); await SMP.smooth.render(5); var old = SMP._smoothBuf(1), f = await (await SMP.backup()).arrayBuffer(), r = await SMP.restore(f); var o = { ok: r.ok, gone: SMP._smoothBuf(1) !== old }; o.again = await __till(function () { return !!SMP._smoothBuf(1) && SMP._smoothBuf(5) === SMP._smoothBuf(1); }); return o;`);
  ok('a kit put back: its SMOOTH pads have copies of their own sounds again, one for two pads that are alike', kit.ok === true && kit.gone === true && kit.again === true, kit);
  await run(p, `await SMP.clearPad(6); SMPS.flush(); return true;`); await p.load('/'); await until('reloaded', p, `typeof SMPUI === 'object' && typeof SMP === 'object'`);
  await until('on the next visit a SMOOTH pad has its copy without being asked, and no audio was woken for it', p, `!!SMP._smoothBuf(1) && !!SMP._smoothBuf(3) && !SMP.smooth.busy(1) && !AC`, 8000);
  ok('no page errors', p.errors.length === 0, p.errors);
  finish();
} catch (e) { console.log('FAIL', e.stack || e.message); finish(1); }
