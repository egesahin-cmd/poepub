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
  assert.equal(s.pads[0].dec, 100); assert.equal(s.page, 'wave'); assert.equal(s.bus.vol, 80); assert.equal(s.noisify, 0);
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

test('layout: 150 px screen when pads stay at least 48 px, else 110', () => {
  assert.deepEqual(C.layout(390, 844, 46), { screen: 150, pad: 86 });
  const small = C.layout(375, 553, 46);
  assert.equal(small.screen, 110); assert.ok(small.pad >= 48 && small.pad <= 56);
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
