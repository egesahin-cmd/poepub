'use strict';
/* The pure half of the sampler: state, layout arithmetic, waveform and PCM helpers. */
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../public/js/sampler-core.js');

test('defaults: 16 empty pads, WAVE page, warp off', () => {
  const s = C.defaults();
  assert.equal(s.pads.length, 16);
  assert.deepEqual(s.pads[0], C.pad());
  assert.equal(s.pads[0].id, null); assert.equal(s.pads[0].warp, false); assert.equal(s.pads[0].fit, 'tape');
  assert.equal(s.pads[0].dec, 100); assert.equal(s.page, 'wave'); assert.equal(s.bus.vol, 80);
  assert.equal('noisify' in s, false);            /* NOISIFY belongs to MATHS, not to the sampler */
  assert.equal('noisify' in C.normalize('{"noisify":40}'), false);
});

test('normalize: one bad field never costs the rest', () => {
  const s = C.normalize('{"sel":3,"page":"nope","pads":[{"id":"a","vol":999,"pitch":"x","name":7,"fit":"zzz","e":2}],"bus":{"vol":-5}}');
  assert.equal(s.sel, 3); assert.equal(s.page, 'wave'); assert.equal(s.pads.length, 16);
  assert.equal(s.pads[0].id, 'a'); assert.equal(s.pads[0].vol, 100); assert.equal(s.pads[0].pitch, 0);
  assert.equal(s.pads[0].name, ''); assert.equal(s.pads[0].fit, 'tape'); assert.equal(s.pads[0].e, 2);
  assert.equal(s.bus.vol, 0);
  assert.deepEqual(C.normalize('garbage'), C.defaults());
  assert.deepEqual(C.normalize(C.serialize(C.defaults())), C.defaults());
});

test('layout: 150 px screen when pads stay at least 56 px, else 110', () => {
  assert.deepEqual(C.layout(390, 844, 46), { screen: 150, pad: 86 });
  const small = C.layout(375, 553, 46);
  assert.deepEqual(small, { screen: 110, pad: 60 });   /* nothing under the pads: the grid has the room */
  assert.equal(C.layout(375, 667, 46).screen, 150);
  assert.equal(C.layout(480, 1000, 46).pad, 108);
});

test('peaks, snapZero, trimPoints, pcm16', () => {
  const d = new Float32Array(48000 * 2); for (let i = 24000; i < 72000; i++) d[i] = Math.sin(i * 0.05) * 0.5;
  const p = C.peaks(d, 4); assert.equal(p.length, 8); assert.equal(p[0], 0); assert.ok(p[3] > 0.49 && p[2] < -0.49);
  const t = C.trimPoints(d, 48000); assert.ok(Math.abs(t.s - 0.495) < 0.003); assert.ok(Math.abs(t.e - 1.505) < 0.003);
  const z = C.snapZero(d, 30000, 240); assert.ok(d[z] * d[z + 1] <= 0);
  assert.equal(C.snapZero(new Float32Array(100).fill(1), 50, 10), 50);
  const r = C.fromPcm16(C.toPcm16(Float32Array.of(0, 0.5, -0.5, 2, -2)));
  assert.ok(Math.abs(r[1] - 0.5) < 1 / 32767); assert.ok(r[3] <= 1 && r[4] >= -1);
  assert.equal(C.memBytes(48000, 2), 384000);
});

test('wav: 16-bit PCM header', () => {
  const b = Buffer.from(C.wav([Float32Array.of(0, 0.5), Float32Array.of(0, -0.5)], 44100));
  assert.equal(b.toString('ascii', 0, 4), 'RIFF'); assert.equal(b.toString('ascii', 8, 12), 'WAVE');
  assert.equal(b.readUInt16LE(22), 2); assert.equal(b.readUInt32LE(24), 44100); assert.equal(b.readUInt16LE(34), 16);
  assert.equal(b.readUInt32LE(40), 8); assert.equal(b.length, 52);
  assert.equal(b.readUInt32LE(4), 44); assert.equal(b.readUInt16LE(20), 1); assert.equal(b.readUInt32LE(28), 44100 * 4); assert.equal(b.readUInt16LE(32), 4);
  assert.equal(b.readInt16LE(44), 0); assert.equal(b.readInt16LE(46), 0);                    // frame 1: L, R
  assert.equal(b.readInt16LE(48), 16384); assert.equal(b.readInt16LE(50), -16383);           // frame 2: L = 0.5, R = -0.5 (interleaved; halves round up)
});

test('knob mappings', () => {
  assert.equal(C.rate(12, 0), 2); assert.ok(Math.abs(C.rate(0, 50) - Math.pow(2, 50 / 1200)) < 1e-12);
  assert.equal(C.attMs(0), 0); assert.equal(C.attMs(100), 2000);
  assert.equal(C.decMs(100), Infinity); assert.ok(Math.abs(C.decMs(0) - 10) < 1e-9); assert.ok(Math.abs(C.decMs(99) - 4000) < 1e-6);
  assert.ok(Math.abs(C.bendMs(0) - 5) < 1e-9); assert.ok(Math.abs(C.bendMs(100) - 2000) < 1e-6);
  assert.deepEqual(C.tone(0), { lp: 20000, hp: 20 });
  assert.ok(Math.abs(C.tone(-100).lp - 200) < 1e-6); assert.ok(Math.abs(C.tone(100).hp - 4000) < 1e-6);
  assert.equal(C.tone(-100).hp, 20); assert.equal(C.tone(100).lp, 20000);
});

test('lasts: how long S to E takes to play when the pitch glides in', () => {
  const content = (T, r, r0, tau) => r * T + (r0 - r) * tau * (1 - Math.exp(-T / tau));
  assert.equal(C.lasts(1, 2, 2, 0.05), 0.5);                   // no glide: length / rate
  assert.equal(C.lasts(3, 1, 1, 0.05), 3);
  const T = C.lasts(1, 1, 2, 0.1);                             // starts an octave up: over sooner than 1 s, later than 0.5 s
  assert.ok(T > 0.5 && T < 1); assert.ok(Math.abs(content(T, 1, 2, 0.1) - 1) < 1e-9);
  const U = C.lasts(1, 1, 0.5, 0.1);                           // starts an octave down: takes longer
  assert.ok(U > 1 && U < 2); assert.ok(Math.abs(content(U, 1, 0.5, 0.1) - 1) < 1e-9);
});

test('the bus EQ: three fixed bands, 12 dB either way', () => {
  assert.deepEqual(C.EQ, { lo: { type: 'lowshelf', f: 200 }, mid: { type: 'peaking', f: 1000, q: 0.7 }, hi: { type: 'highshelf', f: 4000 }, range: 12 });
  const s = C.normalize(JSON.stringify({ bus: { vol: 140, lo: -30, mid: 5, hi: 'x' } }));
  assert.deepEqual(s.bus, { vol: 100, lo: -12, mid: 5, hi: 0 });
});

test('ratioFreqs: fund x ratio x 2^oct, spread pins band 1, out of range is capped and muted', () => {
  const r = Array.from({ length: 32 }, (_, i) => i + 1);
  const a = C.ratioFreqs(r, 49, 0, 0); assert.equal(a.freq[0], 49); assert.equal(a.freq[31], 1568); assert.ok(a.ok.every(Boolean));
  const b = C.ratioFreqs(r, 49, 4, 0); assert.equal(b.freq[0], 784); assert.equal(b.freq[31], 20000); assert.equal(b.ok[31], false); assert.equal(b.ok[24], true);
  const c = C.ratioFreqs(r, 49, 0, 0.2); assert.equal(c.freq[0], 49); assert.ok(c.freq[1] > 98);
  const d = C.ratioFreqs(null, 49, 0, 0); assert.ok(d.ok.every((x) => x === false)); assert.equal(d.freq.length, 32);
  const e = C.ratioFreqs([1, 2, 3], 10, 0, 0); assert.deepEqual(e.ok.slice(0, 4), [false, true, true, false]); assert.equal(e.freq[0], 20);   // 10 Hz is under the floor; a short list leaves the rest muted
  const f = C.ratioFreqs(r, 49, -1, -0.2); assert.equal(f.freq[0], 24.5); assert.ok(f.freq[1] < 49);
});

test('link times', () => {
  assert.equal(C.linkStart('https://youtu.be/aqz-KE-bpKQ?t=1m5s'), 65); assert.equal(C.linkStart('https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=65'), 65);
  assert.equal(C.linkStart('https://youtu.be/aqz-KE-bpKQ?t=1h2m3s'), 3723); assert.equal(C.linkStart('https://youtube.com/embed/aqz-KE-bpKQ?start=40'), 40);
  assert.equal(C.linkStart('https://youtu.be/aqz-KE-bpKQ'), 0); assert.equal(C.linkStart('not a link'), 0);
  assert.equal(C.fmtTime(65), '1:05'); assert.equal(C.fmtTime(3723), '62:03'); assert.equal(C.parseTime('1:05'), 65); assert.equal(C.parseTime('90'), 90); assert.equal(C.parseTime('x'), null);
});

test('link times: the other ways a link and a hand write a time', () => {
  assert.equal(C.linkStart('https://youtu.be/aqz-KE-bpKQ?t=65s'), 65); assert.equal(C.linkStart('https://youtu.be/aqz-KE-bpKQ?t=2m'), 120);
  assert.equal(C.linkStart('https://youtu.be/aqz-KE-bpKQ#t=65'), 65); assert.equal(C.linkStart('https://youtu.be/aqz-KE-bpKQ?t=abc'), 0);
  assert.equal(C.linkStart('https://youtu.be/aqz-KE-bpKQ?t=999999999'), 86400); assert.equal(C.linkStart(null), 0);
  assert.equal(C.fmtTime(4.2), '0:04'); assert.equal(C.fmtTime(0), '0:00'); assert.equal(C.fmtTime(NaN), '0:00'); assert.equal(C.fmtTime(-3), '0:00');
  assert.equal(C.parseTime('1:02:03'), 3723); assert.equal(C.parseTime(' 0:30 '), 30); assert.equal(C.parseTime(''), null);
  assert.equal(C.parseTime('-5'), null); assert.equal(C.parseTime('1:2:3:4'), null); assert.equal(C.parseTime('1.5'), null);
});

test('linkId: the phone and the server agree on what a YouTube link is', () => {
  const S = require('../../sampler-server');
  const links = ['https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=65', 'https://youtu.be/aqz-KE-bpKQ?t=1m5s', 'https://m.youtube.com/shorts/aqz-KE-bpKQ', 'https://youtube.com/live/aqz-KE-bpKQ',
    'https://music.youtube.com/embed/aqz-KE-bpKQ', '  https://youtu.be/aqz-KE-bpKQ  ', 'http://youtu.be/aqz-KE-bpKQ', 'https://evil.example/watch?v=aqz-KE-bpKQ', 'https://youtu.be/short',
    'https://www.youtube.com/playlist?list=x', 'https://vimeo.com/1', 'nonsense', '', null, 12];
  for (const u of links) assert.equal(C.linkId(u), S.videoId(u), String(u));
  assert.equal(C.linkId('https://youtu.be/aqz-KE-bpKQ?t=1m5s'), 'aqz-KE-bpKQ');
});

/* ── time: onsets and slices ── */
/* one 2 ms decaying click on every beat, as a mono array */
function clicks(bpm, beats, sr) {
  const per = 60 / bpm, d = new Float32Array(Math.round(beats * per * sr)), n = Math.round(0.002 * sr);
  for (let k = 0; k < beats; k++) { const at = Math.round(k * per * sr); for (let i = 0; i < n && at + i < d.length; i++) d[at + i] = 0.9 * (1 - i / n) * (i % 2 ? -1 : 1); }
  return d;
}
function sine(sec, hz, sr, g = 0.5) { const d = new Float32Array(Math.round(sec * sr)); for (let i = 0; i < d.length; i++) d[i] = g * Math.sin(2 * Math.PI * hz * i / sr); return d; }
/* the same noise every run */
function noise(sec, sr, g) { const d = new Float32Array(Math.round(sec * sr)); let x = 12345; for (let i = 0; i < d.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; d[i] = (x / 2147483648 - 1) * g; } return d; }
/* a struck sound at t: a burst of noise over a ringing low tone, gone after `ring` seconds */
function strike(d, sr, t, g, ring = 0.25) {
  const at = Math.round(t * sr); let x = 777;
  for (let i = 0; i < ring * 4 * sr && at + i < d.length; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    d[at + i] += g * (Math.exp(-i / (0.02 * sr)) * (x / 2147483648 - 1) * 0.6 + Math.exp(-i / (ring * sr)) * Math.sin(2 * Math.PI * 90 * i / sr)); }
}

test('onsets: found on clicks, absent on silence, at most one on a steady tone', () => {
  const o = C.onsets(clicks(120, 8, 44100), 44100);
  assert.equal(o.length, 8); o.forEach((t, i) => assert.ok(Math.abs(t - i * 0.5) < 0.012, 'onset ' + i + ' at ' + t));
  assert.equal(C.onsets(new Float32Array(44100), 44100).length, 0);
  assert.ok(C.onsets(sine(2, 220, 44100), 44100).length <= 1);
});

test('onsets: an onset is just before its hit, never after it, over noise and ringing tails, at any sample rate', () => {
  const at = [0.31, 0.502, 0.75, 1.125, 1.24, 1.6, 1.98];
  for (const sr of [8000, 44100, 48000, 96000]) {
    const d = noise(2.4, sr, 0.004); at.forEach((t, k) => strike(d, sr, t, k % 2 ? 0.25 : 0.7));
    const o = C.onsets(d, sr).filter((t) => t > 0.05);                     // the noise itself may begin with one
    assert.equal(o.length, at.length, sr + ': ' + o.map((t) => t.toFixed(3)).join());
    o.forEach((t, i) => assert.ok(t <= at[i] + 0.0005 && t > at[i] - 0.006, sr + ': hit at ' + at[i] + ' read at ' + t));
  }
});

test('onsets: nothing to find in steady noise, in an empty sound or in one shorter than a window', () => {
  assert.ok(C.onsets(noise(4, 48000, 0.3), 48000).length <= 1);
  assert.deepEqual(C.onsets(new Float32Array(0), 48000), []);
  assert.deepEqual(C.onsets(new Float32Array(10), 48000), []);
  const o = C.onsets(clicks(120, 1, 48000).subarray(0, 400), 48000); assert.equal(o.length, 1); assert.ok(o[0] < 0.006);
});

test('slices: one per hit; a long gap is cut on the sixteenth grid; a single hit is one slice', () => {
  const a = C.slices([0, 0.5, 1, 1.5], 0, 2, 120);
  assert.equal(a[0].t, 0); assert.ok(a.every((x) => x.dur <= 0.25 + 1e-9)); assert.equal(a.length, 16);
  const b = C.slices([0, 0.5, 1, 1.5], 0, 2, null); assert.equal(b.length, 4); assert.ok(Math.abs(b[1].t - 0.5) < 1e-9 && Math.abs(b[3].dur - 0.5) < 1e-9);
  assert.deepEqual(C.slices([0.01], 0, 1, null), [{ t: 0, dur: 1 }]);
  assert.deepEqual(C.slices([], 0, 1, 90), [{ t: 0, dur: 1 }]);
});

test('slices: they cover S to E exactly, from S, whatever lies outside; no slivers', () => {
  const on = [0.1, 0.4, 0.405, 0.9, 1.3, 1.995, 2.5];
  for (const bpm of [null, 92, 170]) {
    const a = C.slices(on, 0.35, 2, bpm); let t = 0;
    a.forEach((x) => { assert.ok(Math.abs(x.t - t) < 1e-9); assert.ok(x.dur >= 0.02, bpm + ': ' + x.dur); t = x.t + x.dur; });
    assert.ok(Math.abs(t - 1.65) < 1e-9);
  }
  const b = C.slices(on, 0.35, 2, null).map((x) => +x.t.toFixed(3));
  assert.deepEqual(b, [0, 0.05, 0.55, 0.95]);                              // 0.405 is the same hit as 0.4; 1.995 has no room before E
  assert.deepEqual(C.slices([0.7], 0, 1, 120), [{ t: 0, dur: 1 }]);        // one hit, wherever it sits, is a one-shot
});

test('slices: a cut made on the grid says so (soft), one at a hit does not', () => {
  assert.deepEqual(C.slices([0, 0.5, 1, 1.5], 0, 2, 120).map((x) => !!x.soft), Array.from({ length: 16 }, (_, i) => i % 4 !== 0));
  assert.ok(C.slices([0, 0.5, 1, 1.5], 0, 2, null).every((x) => !x.soft));
});

test('zeroCuts: every cut goes back to where the wave crosses zero, 2 ms at most, and never later', () => {
  const sr = 48000, d = sine(1, 100, sr), list = [{ t: 0, dur: 0.1 }, { t: 0.1, dur: 0.1512 }, { t: 0.2512, dur: 0.2023, soft: true }, { t: 0.4535, dur: 0.2465 }];
  const z = C.zeroCuts(list, d, sr, 0.1);                                  // S at 0.1 s: the wave crosses zero every 5 ms
  assert.equal(z[0].t, 0); assert.ok(Math.abs(z[2].t - 0.25) <= 1.01 / sr && z[2].t <= list[2].t, String(z[2].t)); assert.equal(z[2].soft, true);
  assert.ok(Math.abs(z[3].t - 0.4535) <= 1 / sr, String(z[3].t));          // 3.5 ms past the last crossing: too far back, so it stays
  let t = 0; z.forEach((x) => { assert.ok(Math.abs(x.t - t) < 1e-9); t = x.t + x.dur; }); assert.ok(Math.abs(t - 0.7) < 1e-9);
});

test('mirror: the pieces of the reversed sound, all soft (its hits are at their ends)', () => {
  assert.deepEqual(C.mirror([{ t: 0, dur: 0.5 }, { t: 0.5, dur: 0.25 }, { t: 0.75, dur: 0.25, soft: true }], 1),
    [{ t: 0, dur: 0.25, soft: true }, { t: 0.25, dur: 0.25, soft: true }, { t: 0.5, dur: 0.5, soft: true }]);
});

test('mono: the mix of the channels; one channel is handed back as it is', () => {
  const l = Float32Array.of(0.5, 0, -1), r = Float32Array.of(0.5, 1, 1);
  assert.equal(C.mono([l]), l); assert.deepEqual(Array.from(C.mono([l, r])), [0.5, 0.5, 0]);
});

test('trimPoints: with onsets S goes to the first hit, past a noisy room, but never past a sound that swells in', () => {
  const sr = 48000, d = noise(3, sr, 0.006); strike(d, sr, 1.5, 0.7); strike(d, sr, 2, 0.7);
  assert.equal(C.trimPoints(d, sr).s, 0);                                  // by level alone the room noise is already sound
  const t = C.trimPoints(d, sr, C.onsets(d, sr)); assert.ok(t.s <= 1.5 - 0.004 && t.s > 1.5 - 0.013, String(t.s)); assert.ok(t.e > 2.2);
  const w = sine(3, 220, sr); for (let i = 0; i < w.length; i++) w[i] *= Math.min(1, i / (1.5 * sr)); strike(w, sr, 2, 0.5);
  const u = C.trimPoints(w, sr, [2]); assert.ok(u.s < 0.2, String(u.s));
  assert.deepEqual(C.trimPoints(d, sr, []), C.trimPoints(d, sr));          // nothing found: by level, as before
});

/* ── time: which tempo ── */
test('fold: one octave choice against the master', () => {
  assert.equal(C.fold(184, 100), 92); assert.equal(C.fold(60, 120), 120); assert.equal(C.fold(92, 100), 92); assert.equal(C.fold(140, 100), 140); assert.equal(C.fold(150, 100), 75);
  for (const b of [0, -3, NaN, Infinity, null]) assert.equal(C.fold(b, 120), null);       // never hangs on a senseless number
  for (let b = 21; b < 900; b *= 1.07) for (const m of [40, 97, 240]) { const r = m / C.fold(b, m); assert.ok(r >= 0.707 && r < 1.414, b + ' against ' + m); }
});
test('nameBpm', () => {
  assert.equal(C.nameBpm('amen 136bpm.wav'), 136); assert.equal(C.nameBpm('Loop_92.5 BPM'), 92.5); assert.equal(C.nameBpm('take 3'), null);
  assert.equal(C.nameBpm('funk-104-bpm_A'), 104); assert.equal(C.nameBpm('20261136bpm'), null); assert.equal(C.nameBpm('12 bpm'), null); assert.equal(C.nameBpm(null), null);
});
test('lengthVotes and beatsOf: whole beats, and close means an eighth of a beat as well as 3 %', () => {
  const v = C.lengthVotes(8 * 60 / 92); assert.deepEqual(v.map((x) => x.beats), [1, 2, 4, 8, 16, 32, 64]); assert.ok(Math.abs(v[3].bpm - 92) < 1e-9);
  assert.equal(C.beatsOf(8 * 60 / 92, 92), 8); assert.equal(C.beatsOf(3 * 60 / 92, 92), 3); assert.equal(C.beatsOf(5.1, 97), null);
  assert.equal(C.beatsOf(30.4 * 60 / 120, 120), null);                     // 1.3 % off 30 beats, and nearly half a beat
  assert.equal(C.beatsOf(0.1, 120), null); assert.equal(C.beatsOf(4, null), null);
});
test('verdict: biased toward no tempo', () => {
  const none = { bpm: null, beats: null, by: null };
  assert.deepEqual(C.verdict({ dur: 1.2, onsets: 9, meta: null, analysis: { bpm: 120, confidence: 0.9 }, master: 120 }), none);        // shorter than 1.7 s
  assert.deepEqual(C.verdict({ dur: 4, onsets: 3, meta: null, analysis: { bpm: 120, confidence: 0.9 }, master: 120 }), none);          // fewer than four onsets
  assert.deepEqual(C.verdict({ dur: 4.3, onsets: 12, meta: null, analysis: null, master: 120 }), none);                               // nothing agrees
  assert.deepEqual(C.verdict({ dur: 4.3, onsets: 12, meta: null, analysis: { bpm: 118, confidence: 0.2 }, master: 120 }), none);       // low confidence, not a clean loop
  assert.deepEqual(C.verdict({ dur: 4.3, onsets: 12, meta: 101, analysis: { bpm: 118, confidence: 0.2 }, master: 120 }), none);        // a name that nothing else supports
});
test('verdict: agreement overrides', () => {
  const loop = C.verdict({ dur: 8 * 60 / 92, onsets: 16, meta: null, analysis: { bpm: 91.2, confidence: 0.2 }, master: 100 });
  assert.equal(loop.by, 'length'); assert.ok(Math.abs(loop.bpm - 92) < 1e-9); assert.equal(loop.beats, 8);
  const half = C.verdict({ dur: 8 * 60 / 92, onsets: 16, meta: null, analysis: { bpm: 184, confidence: 0.9 }, master: 100 });
  assert.ok(Math.abs(half.bpm - 92) < 1e-9);
  const meta = C.verdict({ dur: 5.1, onsets: 10, meta: 97, analysis: { bpm: 96, confidence: 0.3 }, master: 120 });
  assert.equal(meta.by, 'meta'); assert.equal(meta.bpm, 97); assert.equal(meta.beats, null);
  const sure = C.verdict({ dur: 5.1, onsets: 10, meta: null, analysis: { bpm: 126, confidence: 0.8 }, master: 120 });
  assert.equal(sure.by, 'analysis'); assert.equal(sure.bpm, 126);
  const len = C.verdict({ dur: 4 * 60 / 97, onsets: 10, meta: 97, analysis: null, master: 120 });                                      // the name and the length, with nothing heard
  assert.equal(len.by, 'meta'); assert.equal(len.bpm, 97); assert.equal(len.beats, 4);
});
test('verdict: a loose cut that only nearly fits keeps the tempo that was heard', () => {
  const v = C.verdict({ dur: 62.8 * 60 / 126, onsets: 90, meta: null, analysis: { bpm: 126, confidence: 0.9 }, master: 120 });         // 1.9 % off 64 beats: more than a beat
  assert.equal(v.by, 'analysis'); assert.equal(v.bpm, 126); assert.equal(v.beats, null);
});
test('normalize: what was heard is kept with the pad, or dropped when it makes no sense', () => {
  const heard = (v) => C.normPad({ id: 'a', heard: v }).heard;
  assert.deepEqual(heard({ bpm: 91.97, confidence: 0.8 }), { bpm: 91.97, confidence: 0.8 });
  assert.deepEqual(heard({ bpm: 91.97, confidence: null }), { bpm: 91.97, confidence: null });
  for (const v of [undefined, null, 5, {}, { bpm: 'x' }, { bpm: -1, confidence: 1 }]) assert.equal(heard(v), null);
});

/* ── the clock ── */
test('clock arithmetic', () => {
  assert.equal(C.tapeRate(90, 120), 0.75); assert.equal(C.beatOf(1.5, 120), 3); assert.equal(C.stepTime(10, 1, 120), 10.5);
  assert.equal(C.loopBeats(2.02, 120), 4); assert.equal(C.loopBeats(0.1, 120), 1);
  let t = 5; for (let i = 0; i < 64; i++) t = C.stepTime(t, 0.25, 97); assert.ok(Math.abs(t - (5 + 16 * 60 / 97)) < 1e-9);
});

test('tempoMap: the beat runs on through a change of tempo without a jump', () => {
  const m = C.tempoMap(120);
  assert.equal(m.beat(2), 4); assert.equal(m.time(4), 2);
  m.from(2, 60);                                                           // from 2 s on, half as fast
  assert.equal(m.beat(2), 4); assert.equal(m.beat(3), 5); assert.equal(m.time(6), 4);
  assert.equal(m.time(3), 1.5);                                            // what lay before the change stays where it was
  m.from(4, 120); m.from(4, 90); assert.ok(Math.abs(m.time(9) - 6) < 1e-9);   // two words for one moment: the later counts
  m.from(3, 60); assert.equal(m.time(9), 7);                               // a change that had not come yet is dropped
  m.from(0, 240); assert.equal(m.beat(1), 4);
  m.from(2, 90); assert.equal(m.bpm(1.9), 240); assert.equal(m.bpm(2), 90);   // the tempo at a moment
});

test('tempoMap: what is still to come can be asked for', () => {
  const m = C.tempoMap(120); m.from(1, 90); m.from(2, 100);
  assert.equal(m.next(0), 1); assert.equal(m.next(1), 2); assert.equal(m.next(2), Infinity); assert.equal(C.tempoMap(120).next(0), Infinity);
});
test('tempoMap fed by TRACKER keeps a loop on its steps through a sweep of 30 %', () => {
  const TF = require('../../public/js/tenface.js')._, s = TF.defaults(), ck = TF.makeClock(s, 1), m = C.tempoMap(120), steps = [];
  let last = 0, at = 4; s.bpm = 120;
  ck.onStep((j, i, t) => { if (j === 0) steps.push(t); }); ck.onGrid((t) => m.from(t, s.bpm));
  const b0 = m.beat(1), loop = [];
  for (let ms = 0; ms < 20000; ms++) {
    const now = ms / 1000;
    if (now >= at && s.bpm > 84) { s.bpm--; at += 0.04; }
    if (ms % 25 === 0) { ck.events(Math.max(last, now), now + 0.1); last = now + 0.1; }
    if (ms % 25 === 13) for (let t; (t = m.time(b0 + loop.length / 4)) < now + 0.1;) loop.push(t);
  }
  const off = loop.slice(0, steps.length).map((t, i) => Math.abs(t - steps[i]));
  assert.ok(loop.length > 100 && s.bpm === 84);
  assert.ok(Math.max(...off) < 0.002, 'worst ' + Math.max(...off)); assert.ok(off[off.length - 1] < 1e-6, 'left over ' + off[off.length - 1]);
});

test('SMOOTH: the copy a pad wants is as long as tempo or SPEED says, and pitched by PITCH and FINE alone', () => {
  const want = (o, master) => { const w = C.stretchOf(Object.assign(C.pad(), { fit: 'smooth' }, o), master); return [+w.f.toFixed(6), w.semis]; };
  assert.deepEqual(want({ warp: true, bpm: 120, speed: 50 }, 90), [1.333333, 0]);          // warped: SPEED has no say
  assert.deepEqual(want({ warp: true, bpm: null, speed: 50, pitch: 3 }, 90), [1, 3]);      // no tempo to follow: as it was recorded
  assert.deepEqual(want({ speed: 80, bpm: 120, pitch: -12, fine: 50 }, 90), [1.25, -11.5]);
  assert.deepEqual(want({ speed: 200 }, 90), [0.5, 0]);
});

test('a pad remembers that WARP has chosen BEATS for it once', () => {
  assert.equal(C.pad().warpedOnce, false); assert.equal(C.normPad({ warpedOnce: true }).warpedOnce, true); assert.equal(C.normPad({ warpedOnce: 'yes' }).warpedOnce, false);
});

/* ── the kit as one file ── */
function kit() {                                  /* a mono and a stereo sound, odd numbers of frames, and a pad that is a copy */
  const s = C.defaults(); s.sel = 5; s.page = 'time'; s.bus = { vol: 61, lo: -3, mid: 0, hi: 2 }; s.ratio.on = true; s.ratio.q = 40;
  Object.assign(s.pads[0], { id: 'a1', name: 'çığ ★ düşüş', s: 0.1, e: 0.4, rev: true, bpm: 92.3, bpmBy: 'hand', beats: 8, meta: { src: 'mic' } });
  Object.assign(s.pads[5], { id: 'b2', name: 'amen', e: 0.5, warp: true, fit: 'beats', warpedOnce: true });
  Object.assign(s.pads[6], s.pads[5], { pitch: -5 });
  return { state: s, samples: [{ id: 'a1', sr: 44100, ch: 1, pcm: [Int16Array.of(1, -2, 32767, -32768, 5)] },
                               { id: 'b2', sr: 48000, ch: 2, pcm: [Int16Array.of(7, 8, 9), Int16Array.of(-7, -8, -9)] }] };
}
test('kit: comes back with the same settings and the same sound', () => {
  const k = kit(), u = C.unpackKit(C.packKit(k.state, k.samples));
  assert.deepEqual(u.state, k.state); assert.deepEqual(u.samples, k.samples);
  const none = C.unpackKit(C.packKit(C.defaults(), []));
  assert.deepEqual(none, { state: C.defaults(), samples: [] });
});

test('kit: the file format stands, a kit is kept for years', () => {
  const head = Buffer.from(JSON.stringify({ state: { pads: [{ id: 'x', name: 'ş', e: 1 }, { id: 'gone', name: 'lost' }] }, samples: [{ id: 'x', sr: 8000, ch: 2, frames: 2 }] }));
  const len = Buffer.alloc(4); len.writeUInt32LE(head.length);
  const file = new Uint8Array(Buffer.concat([Buffer.from('PSK1'), len, head, Buffer.from([1, 0, 255, 255, 0, 128, 2, 1])])).buffer;
  const u = C.unpackKit(file);
  assert.deepEqual(u.samples, [{ id: 'x', sr: 8000, ch: 2, pcm: [Int16Array.of(1, -1), Int16Array.of(-32768, 258)] }]);
  assert.equal(u.state.pads.length, 16); assert.equal(u.state.pads[0].name, 'ş'); assert.equal(u.state.pads[0].id, 'x');
  assert.deepEqual(u.state.pads[1], C.pad());                       /* a pad whose sound is not in the file comes back empty */
  const k = kit(), b = Buffer.from(C.packKit(k.state, k.samples)), n = b.readUInt32LE(4), h = JSON.parse(b.toString('utf8', 8, 8 + n));
  assert.equal(b.toString('ascii', 0, 4), 'PSK1'); assert.deepEqual(h.state, k.state);
  assert.deepEqual(h.samples, [{ id: 'a1', sr: 44100, ch: 1, frames: 5 }, { id: 'b2', sr: 48000, ch: 2, frames: 3 }]);
  assert.equal(b.length, 8 + n + 5 * 2 + 3 * 4); assert.equal(b.readInt16LE(8 + n + 6), -32768); assert.equal(b.readInt16LE(8 + n + 10 + 6), -7);
});

test('kit: anything else, or only part of one, is refused whole', () => {
  const k = kit(), good = C.packKit(k.state, k.samples);
  const bad = (what, buf) => assert.throws(() => C.unpackKit(buf), (e) => e.message === 'not a kit file', what);
  const other = (change) => { const b = good.slice(0); change(new Uint8Array(b), new DataView(b)); return b; };
  const made = (head, pcm) => { const h = Buffer.from(typeof head === 'string' ? head : JSON.stringify(head)), n = Buffer.alloc(4); n.writeUInt32LE(h.length); return new Uint8Array(Buffer.concat([Buffer.from('PSK1'), n, h, Buffer.alloc(pcm || 0)])).buffer; };
  bad('nothing', new ArrayBuffer(0)); bad('3 bytes', new ArrayBuffer(3)); bad('another kind of file', other((b) => b.fill(88, 0, 4)));
  bad('cut 10 bytes short', good.slice(0, good.byteLength - 10)); bad('cut inside the header', good.slice(0, 60));
  bad('a header longer than the file', other((b, v) => v.setUint32(4, 0xfffffff0, true)));
  bad('a header that is no JSON', made('{nope')); bad('a header of null', made('null')); bad('no pads', made({ state: {}, samples: [] })); bad('no sounds', made({ state: C.defaults() }));
  for (const s of [null, {}, { id: 'x', sr: 8000, ch: 1, frames: 0 }, { id: 'x', sr: 8000, ch: 1, frames: 1.5 }, { id: 'x', sr: 8000, ch: 1, frames: -4 }, { id: 'x', sr: 8000, ch: 0, frames: 2 }, { id: 'x', sr: 8000, ch: 1e9, frames: 2 }, { id: 'x', sr: 'a', ch: 1, frames: 2 }, { id: 7, sr: 8000, ch: 1, frames: 2 }])
    bad('a sound that makes no sense: ' + JSON.stringify(s), made({ state: C.defaults(), samples: [s] }, 64));
});

/* ── the same kit open in two pages ── */
function kitOf(names) { const s = C.defaults(); names.forEach((n, i) => { if (n) { s.pads[i].id = 'id-' + n; s.pads[i].name = n; } }); return s; }
const again = (s) => C.normalize(C.serialize(s));
const namesOf = (s) => s.pads.map((p) => p.name).join('|').replace(/[|]+$/, '');
test('merge: what another page has changed comes in, what was changed here stands', () => {
  const was = kitOf(['a', 'b', 'c']), mine = again(was), theirs = again(was);
  theirs.pads[0] = C.pad(); theirs.pads[1].vol = 11; theirs.pads[3] = { ...C.pad(), id: 'id-d', name: 'd' }; theirs.bus.lo = 3;
  mine.pads[1].vol = 22; mine.pads[2] = C.pad(); mine.ratio.q = 99;
  const took = C.merge(mine, was, theirs);
  assert.deepEqual(took, { pads: [0, 3], sounds: [0, 3], bus: true, ratio: false });
  assert.equal(namesOf(mine), '|b||d');
  assert.deepEqual([mine.pads[1].vol, mine.bus.lo, mine.ratio.q], [22, 3, 99]);
});
test('merge: the pad that is looked at and the page on the screen are each page\'s own', () => {
  const was = kitOf(['a']), mine = again(was), theirs = again(was);
  theirs.sel = 5; theirs.page = 'env'; theirs.src = 'mic'; mine.sel = 2;
  assert.deepEqual(C.merge(mine, was, theirs), { pads: [], sounds: [], bus: false, ratio: false });
  assert.deepEqual([mine.sel, mine.page, mine.src], [2, 'wave', 'file']);
});
test('merge: a live pad that only reads differently once it is saved has not been changed here', () => {
  const was = kitOf(['a']), theirs = again(was), mine = again(was);
  mine.pads[0].heard = { bpm: 0, spare: 1 }; theirs.pads[0].vol = 5;                    /* normalize makes null of that */
  const took = C.merge(mine, was, theirs);
  assert.deepEqual([took.pads, took.sounds], [[0], []]);                              /* the same sound, set differently */
  assert.equal(mine.pads[0].vol, 5);
});
test('what a page with the older code has written can be told from the rest', () => {
  assert.equal(C.defaults().v, 2); assert.equal(C.normalize('{"v":1}').v, 2);
  assert.equal(C.merges(C.serialize(C.defaults())), true);
  for (const s of ['{"v":1,"pads":[]}', '{}', 'null', 'x', '', null]) assert.equal(C.merges(s), false, String(s));
});
