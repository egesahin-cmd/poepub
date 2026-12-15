/* MATHS noise modulation, the arithmetic: how far (Hz, RMS) the fader throws an oscillator. */
const test = require('node:test');
const assert = require('node:assert');
const M = require('../../public/js/maths-noise-mod.js');

test('deviation: nothing at 0, grows with the fader, follows the square root of the pitch, capped', () => {
  assert.equal(M.dev(0, 440, 48000), 0);
  assert.equal(M.dev(50, 0, 48000), 0);
  const a = M.dev(100, 400, 48000), b = M.dev(100, 1600, 48000);
  assert.ok(a > 0);
  assert.ok(Math.abs(b / a - 2) < 1e-9, 'four times the pitch is twice the deviation');
  assert.ok(M.dev(25, 400, 48000) < M.dev(50, 400, 48000) && M.dev(50, 400, 48000) < a);
  assert.equal(M.dev(250, 400, 48000), a, 'the fader is clamped to 100');
  assert.equal(M.dev(-5, 400, 48000), 0);
  assert.ok(M.dev(100, 20000, 48000) <= 48000 * M.K.top + 1e-9, 'never past the cap');
  assert.ok(M.dev(100, 20000, 44100) <= 44100 * M.K.top + 1e-9);
});
