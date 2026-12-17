// SMOOTH's stretching (public/js/sampler-stretch.js), run here the way its Worker runs it, with the real library.
//   node --test test/sampler/stretch.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '..', '..', 'public', 'js');
/* A Worker's scope: just what that script may count on. */
function worker() {
  const waiting = [], c = vm.createContext({ console, setTimeout, atob, performance, WebAssembly });
  c.self = vm.runInContext('globalThis', c);
  c.postMessage = (m) => { const f = waiting.shift(); if (f) f(m); };
  c.importScripts = (f) => vm.runInContext(fs.readFileSync(path.join(JS, f), 'utf8'), c, { filename: f });
  vm.runInContext(fs.readFileSync(path.join(JS, 'sampler-stretch.js'), 'utf8'), c, { filename: 'sampler-stretch.js' });
  return (d) => new Promise((f) => { waiting.push(f); c.onmessage({ data: d }); });
}
const SR = 48000;
const sine = (sec, hz, sr = SR, amp = 0.5) => Float32Array.from({ length: Math.round(sec * sr) }, (_, i) => amp * Math.sin(2 * Math.PI * hz * i / sr));
const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const freq = (x, a, b, sr = SR) => { let n = 0, first = 0, last = 0; for (let i = a; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) { if (!n++) first = i; last = i; } return (n - 1) * sr / (last - first); };
const job = (chans, f, o) => Object.assign({ chans, sr: SR, len: Math.round(chans[0].length * f), tail: 0, semis: 0, loop: false }, o);
const smooth = worker();

test('a sound comes out exactly as long as it was asked for, as loud and at its own pitch', async () => {
  for (const f of [1.25, 0.8, 2, 0.5]) {
    const x = sine(2, 440), o = (await smooth(job([x], f, { tail: 960 }))).chans, n = Math.round(x.length * f);
    assert.equal(o.length, 1); assert.equal(o[0].length, n + 960);
    const a = Math.round(n * 0.2), b = Math.round(n * 0.8);
    assert.ok(Math.abs(rms(o[0], a, b) / rms(x, 0, x.length) - 1) < 0.02, `level at ${f}`);
    assert.ok(Math.abs(freq(o[0], a, b) - 440) < 1, `pitch at ${f}`);
  }
});

test('hits stay where they belong: at t they come at t times the factor', async () => {
  const x = new Float32Array(2 * SR); for (let k = 0; k < 4; k++) for (let i = 0; i < 96; i++) x[k * SR / 2 + i] = 0.9 * (1 - i / 96) * (i % 2 ? -1 : 1);
  for (const f of [1.25, 0.8, 4 / 3]) {
    const o = (await smooth(job([x], f))).chans[0];
    for (let k = 0; k < 4; k++) {
      const c = Math.round(k * SR / 2 * f); let top = 0, at = 0;
      for (let i = Math.max(0, c - 4000); i < Math.min(o.length, c + 4000); i++) if (Math.abs(o[i]) > top) { top = Math.abs(o[i]); at = i; }
      assert.ok(Math.abs(at - c) < 0.002 * SR, `hit ${k} at ${f}: ${(at - c) / SR * 1000} ms off`);
    }
  }
});

test('pitch moves without the length, and the length without the pitch', async () => {
  const x = sine(2, 440), o = (await smooth(job([x], 0.8, { semis: 7 }))).chans[0];
  assert.equal(o.length, Math.round(x.length * 0.8));
  assert.ok(Math.abs(freq(o, 20000, 60000) - 440 * Math.pow(2, 7 / 12)) < 2);
});

test('channels stay apart, and another sample rate is taken as it comes', async () => {
  const o = (await smooth(job([sine(1, 500, 44100), sine(1, 800, 44100)], 1.25, { sr: 44100 }))).chans;
  assert.equal(o.length, 2); assert.equal(o[1].length, 55125);
  assert.ok(Math.abs(freq(o[0], 15000, 45000, 44100) - 500) < 2); assert.ok(Math.abs(freq(o[1], 15000, 45000, 44100) - 800) < 2);
});

/* Stretching spreads an attack a little to both sides, and what lies before S is cut off: left so, it begins on a click. */
test('a sound that begins at nothing still does, and keeps its attack', async () => {
  const x = Float32Array.from({ length: SR }, (_, i) => { const t = i / SR; return 0.16 * [220, 440, 660, 880, 1320].reduce((s, h) => s + Math.sin(2 * Math.PI * h * t), 0) * Math.min(1, t / 0.002) * Math.exp(-t / 0.5); });
  const jump = (o, a, b) => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(o[i] - (i ? o[i - 1] : 0))); return m; };
  for (const f of [1.25, 0.8]) for (const loop of [false, true]) {
    const o = (await smooth(job([x], f, { loop, tail: 960 }))).chans[0];
    assert.ok(jump(o, 0, 240) < 1.5 * jump(o, 4800, 24000), `${f}, loop ${loop}: ${jump(o, 0, 240)} against ${jump(o, 4800, 24000)}`);
    assert.ok(rms(o, 96, 960) > 0.6 * rms(o, 960, 2880), `${f}, loop ${loop}: the attack is still there`);
  }
});

/* The engine starts a loop over at each round and crosses the two with 5 ms fades: the same here. */
test('a loop is stretched as a loop: coming round is not heard on a steady tone', async () => {
  const x = sine(1, 200), fade = 240;
  for (const f of [1.25, 0.8]) {
    const n = Math.round(x.length * f), o = (await smooth(job([x], f, { loop: true, tail: fade }))).chans[0], two = new Float32Array(2 * n + fade);
    for (let r = 0; r < 2; r++) for (let i = 0; i < n + fade; i++) two[r * n + i] += o[i] * (r && i < fade ? i / fade : 1) * (i >= n ? 1 - (i - n) / fade : 1);
    const mid = rms(two, n / 2 | 0, (n / 2 | 0) + 4800);
    for (let a = n - 4800; a < n + 4800; a += 240) assert.ok(Math.abs(20 * Math.log10(rms(two, a, a + 480) / mid)) < 0.5, `${f}: ${(a - n) / SR * 1000} ms from the seam`);
  }
});

test('one sound leaves nothing behind for the next', async () => {
  const x = sine(0.5, 330), first = (await smooth(job([x], 1.25))).chans[0];
  await smooth(job([sine(0.3, 900, 44100), sine(0.3, 50, 44100)], 0.7, { sr: 44100, semis: -9, loop: true }));
  assert.deepEqual((await smooth(job([x], 1.25))).chans[0], first);
});

test('a scrap of a sound, and lengths far from its own, still come out whole', async () => {
  for (const [sec, f] of [[0.01, 1.25], [0.01, 0.8], [0.3, 12], [3, 1 / 12]]) for (const loop of [false, true]) {
    const x = sine(sec, 300), o = (await smooth(job([x], f, { loop, tail: 960 }))).chans[0];
    assert.equal(o.length, Math.round(x.length * f) + 960);
    assert.ok(o.every((v) => Math.abs(v) < 2), `${sec} s by ${f}`); assert.ok(rms(o, 0, o.length - 960) > 0.02, `${sec} s by ${f} is not silent`);
  }
});
