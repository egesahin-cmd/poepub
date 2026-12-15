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
