'use strict';
/* The sampler's server routes. No network and no yt-dlp here: `run` and `fetch` are fakes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const express = require('express');
const S = require('../../sampler-server');

test('videoId: the five link shapes, nothing else', () => {
  for (const u of ['https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=65', 'https://youtu.be/aqz-KE-bpKQ?t=1m5s', 'https://m.youtube.com/shorts/aqz-KE-bpKQ', 'https://youtube.com/live/aqz-KE-bpKQ', 'https://music.youtube.com/embed/aqz-KE-bpKQ'])
    assert.equal(S.videoId(u), 'aqz-KE-bpKQ');
  for (const u of ['http://youtu.be/aqz-KE-bpKQ', 'https://evil.example/watch?v=aqz-KE-bpKQ', 'https://youtu.be/short', 'https://www.youtube.com/playlist?list=x', 'nonsense', null])
    assert.equal(S.videoId(u), null);
});

test('videoId: nothing but the eleven characters gets through', () => {
  assert.equal(S.videoId('https://www.youtube.com/watch?v=aqz-KE-bpKQ --exec x'), null);
  assert.equal(S.videoId('https://www.youtube.com/watch?v=-aqzKEbpKQ1'), '-aqzKEbpKQ1');     // an id may start with a dash
  assert.equal(S.videoId('https://youtube.com.evil.example/watch?v=aqz-KE-bpKQ'), null);
  assert.equal(S.videoId('https://user@youtu.be/aqz-KE-bpKQ'), 'aqz-KE-bpKQ');                // the address is rebuilt, the rest is dropped
  assert.equal(S.videoId({ toString() { return 'https://youtu.be/aqz-KE-bpKQ'; } }), null);   // strings only
  assert.equal(S.videoId('  https://youtu.be/aqz-KE-bpKQ  '), 'aqz-KE-bpKQ');
});

test('cut: 30, 60 or 90 seconds, never more', () => {
  assert.deepEqual(S.cut({ start: 65, dur: 60 }), { start: 65, dur: 60 });
  assert.deepEqual(S.cut({ start: -5, dur: 500 }), { start: 0, dur: 90 });
  assert.deepEqual(S.cut({}), { start: 0, dur: 30 });
  assert.deepEqual(S.cut({ start: '12.6', dur: '45' }), { start: 13, dur: 60 });
  assert.deepEqual(S.cut({ start: 1e9, dur: 'x' }), { start: 86400, dur: 30 });
  assert.deepEqual(S.cut(null), { start: 0, dur: 30 });
});

test('ytArgs: plain stereo AAC only, the cut, no shell, the rebuilt address', () => {
  const a = S.ytArgs({ id: 'aqz-KE-bpKQ', start: 60, dur: 90, dir: '/tmp/x' });
  assert.equal(a[a.indexOf('-f') + 1], '140/bestaudio[ext=m4a][audio_channels<=2]');
  assert.equal(a[a.indexOf('--download-sections') + 1], '*60-150');
  for (const f of ['--no-playlist', '--no-cache-dir', '--no-part']) assert.ok(a.includes(f));
  assert.equal(a[a.indexOf('--js-runtimes') + 1], 'node');
  assert.equal(a[a.length - 1], 'https://www.youtube.com/watch?v=aqz-KE-bpKQ');
  assert.ok(!a.includes('--cookies') && !a.includes('--proxy') && !a.includes('--ffmpeg-location'));
  assert.equal(S.ytArgs({ id: 'aqz-KE-bpKQ', start: 0, dur: 30, dir: '/tmp/x', ffmpeg: '/opt/ffmpeg' }).includes('--ffmpeg-location'), true);
  assert.equal(a[a.indexOf('--max-filesize') + 1], '40M');
  assert.equal(a[a.indexOf('--socket-timeout') + 1], '20');
  assert.equal(a[a.indexOf('-o') + 1], path.join('/tmp/x', 'a.%(ext)s'));
  assert.ok(!a.some((x) => /cookies|proxy|po.?token|impersonate|extractor-args/i.test(x)), 'no measure against the bot checks');
});

test('reason: one plain line, the raw text kept', () => {
  assert.equal(S.reason("ERROR: [youtube] x: Sign in to confirm you're not a bot").line, 'YouTube refused this server');
  assert.equal(S.reason('ERROR: Requested format is not available').line, 'No plain stereo audio for this video');
  assert.equal(S.reason('ERROR: Video unavailable').line, 'That video is not available');
  assert.equal(S.reason('something else').line, 'The fetch failed'); assert.equal(S.reason('something else').raw, 'something else');
  assert.equal(S.reason('ERROR: [youtube] x: Private video. Sign in if you have been granted access').line, 'That video is not available');
  assert.equal(S.reason('ERROR: [youtube] x: Sign in to confirm your age').line, 'YouTube wants a sign-in for this video');
  assert.equal(S.reason('ERROR: unable to download: HTTP Error 429: Too Many Requests').line, 'YouTube refused this server');
  assert.equal(S.reason('', 'timeout').line, 'The fetch took too long');
  assert.equal(S.reason('', 'ENOENT').line, 'The fetcher is not installed on the server');
  const long = Array.from({ length: 40 }, (_, i) => 'line ' + i + ' ' + 'x'.repeat(80)).join('\n');
  assert.ok(S.reason(long).raw.length <= 600 && /line 39/.test(S.reason(long).raw), 'the raw text is the tail, and short');
});

test('fsUrl: search, fifteen a page, up to 60 s, the fields we show', () => {
  const u = new URL(S.fsUrl('rain drops', 2, 'tok'));
  assert.equal(u.origin + u.pathname, 'https://freesound.org/apiv2/search/');
  assert.equal(u.searchParams.get('query'), 'rain drops'); assert.equal(u.searchParams.get('page'), '2'); assert.equal(u.searchParams.get('page_size'), '15');
  assert.equal(u.searchParams.get('filter'), 'duration:[0 TO 60]'); assert.equal(u.searchParams.get('token'), 'tok');
  assert.equal(u.searchParams.get('fields'), 'id,name,username,license,duration,previews,url,bpm');
});

test('licence: the short name of a Creative Commons address', () => {
  assert.equal(S.licence('http://creativecommons.org/publicdomain/zero/1.0/'), 'CC0');
  assert.equal(S.licence('https://creativecommons.org/licenses/by/4.0/'), 'CC BY 4.0');
  assert.equal(S.licence('https://creativecommons.org/licenses/by-nc/3.0/'), 'CC BY-NC 3.0');
  assert.equal(S.licence('http://creativecommons.org/licenses/sampling+/1.0/'), 'Sampling+');
  assert.equal(S.licence('Attribution'), 'Attribution'); assert.equal(S.licence(null), '');
});

/* ── the routes, on a real express app at a free port ── */
function serve(opts) {
  const app = express();
  S.attach(app, opts);
  return new Promise((resolve) => {
    const srv = http.createServer(app).listen(0, '127.0.0.1', () => resolve({ srv, base: 'http://127.0.0.1:' + srv.address().port }));
  });
}
const post = (base, body, key) => fetch(base + '/smp/yt', { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, key == null ? {} : { 'x-key': key }), body: JSON.stringify(body) });
const AUDIO = Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20, 1, 2, 3, 4, 5, 6, 7, 8]);
const BOT = "WARNING: one\nERROR: [youtube] aqz-KE-bpKQ: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.";

/* a stand-in for yt-dlp and ffmpeg: answers --version, writes a.m4a where -o points, and records what it was asked */
function fakeRun(over) {
  const calls = [], f = async function (file, args, ms) {
    calls.push({ file, args, ms });
    if (args[0] === '--version' || args[0] === '-version') return { ok: true, code: 0, out: file + '-version\n', err: '', ms: 1 };
    if (over) { const r = await over(file, args, ms); if (r) return r; }
    fs.writeFileSync(args[args.indexOf('-o') + 1].replace('%(ext)s', 'm4a'), AUDIO);
    return { ok: true, code: 0, out: '', err: '', ms: 5 };
  };
  f.calls = calls; f.fetches = () => calls.filter((c) => c.args.indexOf('-o') >= 0);
  return f;
}
const FS_REPLY = { count: 31, next: 'https://freesound.org/apiv2/search/?query=rain&page=3&token=f', previous: null, results: [
  { id: 1, name: 'rain on tin', username: 'someone', license: 'http://creativecommons.org/publicdomain/zero/1.0/', duration: 4.2, url: 'https://freesound.org/s/1/', bpm: 92.4,
    previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/previews/0/1_hq.mp3', 'preview-lq-mp3': 'https://cdn.freesound.org/previews/0/1_lq.mp3' } },
  { id: 2, name: 'drip', username: 'other', license: 'https://creativecommons.org/licenses/by/4.0/', duration: 0.6, url: 'https://freesound.org/s/2/', previews: { 'preview-hq-mp3': 'https://cdn.freesound.org/previews/0/2_hq.mp3' } },
] };
function fakeFetch(reply, status) {
  const calls = [], f = async function (url) {
    calls.push(String(url));
    if (reply instanceof Error) throw reply;
    return { ok: (status || 200) < 400, status: status || 200, json: async () => reply };
  };
  f.calls = calls; return f;
}

test('routes: key rules, one fetch at a time, nothing kept', async (t) => {
  const open = [];
  const up = async (opts) => { const s = await serve(opts); open.push(s.srv); return s.base; };
  t.after(() => open.forEach((s) => s.close()));
  const LINK = 'https://youtu.be/aqz-KE-bpKQ?t=65';

  await t.test('no key configured: every guarded route refuses, and says why', async () => {
    const base = await up({ key: '', bin: 'x', ffmpeg: '/opt/ffmpeg', run: fakeRun(), fetch: fakeFetch(FS_REPLY), fsKey: 'f' });
    let r = await post(base, { url: LINK }, 'anything');
    assert.equal(r.status, 503); assert.deepEqual(await r.json(), { error: 'No key is set on the server' });
    r = await fetch(base + '/smp/fs?q=rain', { headers: { 'x-key': '' } });
    assert.equal(r.status, 503); assert.deepEqual(await r.json(), { error: 'No key is set on the server' });
  });

  const run = fakeRun(), ff = fakeFetch(FS_REPLY);
  const base = await up({ key: 'k', bin: 'x', ffmpeg: '/opt/ffmpeg', run, fetch: ff, fsKey: 'f' });

  await t.test('wrong key: 403 on both guarded routes, and nothing is run', async () => {
    for (const r of [await post(base, { url: LINK }, 'nope'), await post(base, { url: LINK }), await fetch(base + '/smp/fs?q=rain', { headers: { 'x-key': 'nope' } }), await fetch(base + '/smp/fs?q=rain')]) {
      assert.equal(r.status, 403); assert.deepEqual(await r.json(), { error: 'Wrong key' });
    }
    assert.equal(run.fetches().length, 0); assert.equal(ff.calls.length, 0);
  });

  await t.test('right key, bad link: 400', async () => {
    for (const body of [{ url: 'https://vimeo.com/1' }, { url: 12 }, {}, null]) {
      const r = await post(base, body, 'k');
      assert.equal(r.status, 400); assert.deepEqual(await r.json(), { error: 'That link is not a YouTube video' });
    }
    assert.equal(run.fetches().length, 0);
  });

  await t.test('a body that is not JSON, or far too large, is refused without a stack trace', async () => {
    let r = await fetch(base + '/smp/yt', { method: 'POST', headers: { 'content-type': 'application/json', 'x-key': 'k' }, body: '{oops' });
    assert.equal(r.status, 400); assert.deepEqual(await r.json(), { error: 'That link is not a YouTube video' });
    r = await fetch(base + '/smp/yt', { method: 'POST', headers: { 'content-type': 'application/json', 'x-key': 'k' }, body: JSON.stringify({ url: 'x'.repeat(20000) }) });
    assert.equal(r.status, 400); assert.deepEqual(await r.json(), { error: 'That link is not a YouTube video' });
  });

  await t.test('right key, good link: the bytes as audio/mp4, the cut asked for, and the temp folder gone', async () => {
    const r = await post(base, { url: LINK, start: 65, dur: 60 }, 'k');
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'audio/mp4'); assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), AUDIO);
    const c = run.fetches()[0];
    assert.equal(c.file, 'x'); assert.equal(c.ms, 120000);
    assert.equal(c.args[c.args.length - 1], 'https://www.youtube.com/watch?v=aqz-KE-bpKQ');
    assert.equal(c.args[c.args.indexOf('--download-sections') + 1], '*65-125');
    assert.equal(c.args[c.args.indexOf('--ffmpeg-location') + 1], '/opt/ffmpeg');
    const dir = path.dirname(c.args[c.args.indexOf('-o') + 1]);
    assert.ok(path.basename(dir).startsWith('smp-yt-')); assert.equal(fs.existsSync(dir), false);
  });

  await t.test('two at once: the second is told another fetch is running; afterwards the next one goes through', async () => {
    let release; const gate = new Promise((r) => { release = r; });
    const slow = fakeRun(async () => { await gate; return null; });
    const b2 = await up({ key: 'k', bin: 'x', ffmpeg: '/opt/ffmpeg', run: slow });
    const first = post(b2, { url: LINK }, 'k');
    while (!slow.fetches().length) await new Promise((r) => setTimeout(r, 5));
    const second = await post(b2, { url: LINK }, 'k');
    assert.equal(second.status, 429); assert.deepEqual(await second.json(), { error: 'Another fetch is running' });
    release(); assert.equal((await first).status, 200);
    assert.equal((await post(b2, { url: LINK }, 'k')).status, 200);
    assert.equal(slow.fetches().length, 2);
  });

  await t.test('yt-dlp fails with the bot line: 502, the plain line and the raw text; the folder is gone and the next fetch is free', async () => {
    let dir = null, n = 0;
    const bad = fakeRun(async (file, args) => { dir = path.dirname(args[args.indexOf('-o') + 1]); return ++n === 1 ? { ok: false, code: 1, out: '', err: BOT, ms: 9 } : null; });
    const b3 = await up({ key: 'k', bin: 'x', ffmpeg: '/opt/ffmpeg', run: bad });
    const r = await post(b3, { url: LINK }, 'k');
    assert.equal(r.status, 502);
    const j = await r.json();
    assert.equal(j.error, 'YouTube refused this server'); assert.match(j.raw, /Sign in to confirm/); assert.deepEqual(Object.keys(j).sort(), ['error', 'raw']);
    assert.equal(fs.existsSync(dir), false);
    assert.equal((await post(b3, { url: LINK }, 'k')).status, 200);
  });

  await t.test('yt-dlp says it worked but left no audio: 502, not an empty 200', async () => {
    const empty = fakeRun(async () => ({ ok: true, code: 0, out: '', err: '', ms: 3 }));
    const b4 = await up({ key: 'k', bin: 'x', ffmpeg: '/opt/ffmpeg', run: empty });
    const r = await post(b4, { url: LINK }, 'k');
    assert.equal(r.status, 502); assert.equal((await r.json()).error, 'The fetch failed');
  });

  await t.test('a run that throws does not leave the route locked', async () => {
    let n = 0;
    const boom = fakeRun(async () => { if (++n === 1) throw new Error('spawn failed'); return null; });
    const b5 = await up({ key: 'k', bin: 'x', ffmpeg: '/opt/ffmpeg', run: boom });
    const r = await post(b5, { url: LINK }, 'k');
    assert.equal(r.status, 502); assert.equal((await r.json()).error, 'The fetch failed');
    assert.equal((await post(b5, { url: LINK }, 'k')).status, 200);
  });

  await t.test('no fetcher, or no ffmpeg: 503 with the reason, and /smp/info says the same', async () => {
    const none = async (file, args) => ({ ok: false, code: 'ENOENT', out: '', err: '', ms: 1 });
    const b6 = await up({ key: 'k', bin: '/nowhere/yt-dlp', ffmpeg: '/opt/ffmpeg', run: none, fsKey: '' });
    let r = await post(b6, { url: LINK }, 'k');
    assert.equal(r.status, 503); assert.deepEqual(await r.json(), { error: 'The fetcher is not installed on the server' });
    assert.deepEqual(await (await fetch(b6 + '/smp/info')).json(), { ytdlp: null, ffmpeg: true, key: true, freesound: false });
    const b7 = await up({ key: 'k', bin: 'x', ffmpeg: false, run: fakeRun(), fsKey: '' });
    r = await post(b7, { url: LINK }, 'k');
    assert.equal(r.status, 503); assert.deepEqual(await r.json(), { error: 'The server has no ffmpeg' });
    assert.deepEqual(await (await fetch(b7 + '/smp/info')).json(), { ytdlp: 'x-version', ffmpeg: false, key: true, freesound: false });
  });

  await t.test('a system ffmpeg found by name is used without --ffmpeg-location', async () => {
    const sys = fakeRun(), had = process.env.FFMPEG_PATH;
    delete process.env.FFMPEG_PATH;
    t.after(() => { if (had != null) process.env.FFMPEG_PATH = had; });
    const b8 = await up({ key: 'k', bin: 'x', run: sys });
    assert.equal((await post(b8, { url: LINK }, 'k')).status, 200);
    assert.ok(sys.calls.some((c) => c.file === 'ffmpeg' && c.args[0] === '-version'));
    assert.equal(sys.fetches()[0].args.includes('--ffmpeg-location'), false);
    assert.equal((await (await fetch(b8 + '/smp/info')).json()).ffmpeg, true);
  });

  await t.test('GET /smp/info needs no key and gives four facts, no more', async () => {
    const r = await fetch(base + '/smp/info');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ytdlp: 'x-version', ffmpeg: true, key: true, freesound: true });
    const bare = await up({ key: '', bin: 'x', ffmpeg: '/opt/ffmpeg', run: fakeRun(), fsKey: '' });
    assert.deepEqual(await (await fetch(bare + '/smp/info')).json(), { ytdlp: 'x-version', ffmpeg: true, key: false, freesound: false });
  });

  await t.test('GET /smp/fs: one request to Freesound with the server token, mapped to the eight fields; the token stays on the server', async () => {
    const r = await fetch(base + '/smp/fs?q=rain&page=2', { headers: { 'x-key': 'k' } });
    assert.equal(r.status, 200);
    assert.deepEqual(ff.calls, [S.fsUrl('rain', 2, 'f')]);
    const text = await r.text(), j = JSON.parse(text);
    assert.deepEqual(j, { count: 31, next: true, results: [
      { id: 1, name: 'rain on tin', author: 'someone', licence: 'CC0', dur: 4.2, preview: 'https://cdn.freesound.org/previews/0/1_hq.mp3', url: 'https://freesound.org/s/1/', bpm: 92.4 },
      { id: 2, name: 'drip', author: 'other', licence: 'CC BY 4.0', dur: 0.6, preview: 'https://cdn.freesound.org/previews/0/2_hq.mp3', url: 'https://freesound.org/s/2/', bpm: null },
    ] });
    assert.ok(!/token/.test(text));
  });

  await t.test('GET /smp/fs: an empty search, no Freesound key, and Freesound not answering each get one plain line', async () => {
    let r = await fetch(base + '/smp/fs?q=%20%20', { headers: { 'x-key': 'k' } });
    assert.equal(r.status, 400); assert.deepEqual(await r.json(), { error: 'Type something to search for' });
    const nokey = await up({ key: 'k', bin: 'x', ffmpeg: '/opt/ffmpeg', run: fakeRun(), fetch: fakeFetch(FS_REPLY), fsKey: '' });
    r = await fetch(nokey + '/smp/fs?q=rain', { headers: { 'x-key': 'k' } });
    assert.equal(r.status, 503); assert.deepEqual(await r.json(), { error: 'No Freesound key is set on the server' });
    for (const f of [fakeFetch(new Error('ECONNRESET')), fakeFetch({ detail: 'Invalid token' }, 401), fakeFetch({ detail: 'throttled' }, 429), fakeFetch('not what we expected')]) {
      const b = await up({ key: 'k', bin: 'x', ffmpeg: '/opt/ffmpeg', run: fakeRun(), fetch: f, fsKey: 'secret-token' });
      r = await fetch(b + '/smp/fs?q=rain', { headers: { 'x-key': 'k' } });
      const text = await r.text();
      assert.equal(r.status, 502); assert.ok(!/secret-token/.test(text));
      assert.match(JSON.parse(text).error, /^Freesound /);
    }
  });

  await t.test('GET /smp/fs: page and query are tamed before they leave', async () => {
    const f = fakeFetch(FS_REPLY), b = await up({ key: 'k', bin: 'x', ffmpeg: '/opt/ffmpeg', run: fakeRun(), fetch: f, fsKey: 'f' });
    await fetch(b + '/smp/fs?q=' + encodeURIComponent('  kick&token=evil  ') + '&page=-4', { headers: { 'x-key': 'k' } });
    await fetch(b + '/smp/fs?q=' + 'a'.repeat(300) + '&page=abc', { headers: { 'x-key': 'k' } });
    assert.deepEqual(f.calls, [S.fsUrl('kick&token=evil', 1, 'f'), S.fsUrl('a'.repeat(100), 1, 'f')]);
    assert.equal(new URL(f.calls[0]).searchParams.getAll('token').join(), 'f');
  });
});

/* ── the fetcher's installer (tools/get-ytdlp.js), with a fake download ── */
const os = require('node:os');
const crypto = require('node:crypto');
const G = require('../../tools/get-ytdlp');

test('installer: the right release file for the machine, none for an unknown one', () => {
  assert.equal(G.asset('darwin', 'arm64'), 'yt-dlp_macos'); assert.equal(G.asset('darwin', 'x64'), 'yt-dlp_macos');
  assert.equal(G.asset('linux', 'x64'), 'yt-dlp_linux'); assert.equal(G.asset('linux', 'arm64'), 'yt-dlp_linux_aarch64');
  assert.equal(G.asset('win32', 'x64'), null);
});

test('installer: writes bin/yt-dlp only when the download matches the release checksum; never throws', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-get-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'bin', 'yt-dlp');
  const body = Buffer.from('#!/bin/sh\necho 2026.01.01\n'), sum = crypto.createHash('sha256').update(body).digest('hex');
  const net = (files) => { const asked = []; const f = async (url) => { asked.push(String(url)); const name = String(url).split('/').pop();
    if (!(name in files)) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
    if (files[name] instanceof Error) throw files[name];
    const b = Buffer.from(files[name]); return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }; };
    f.asked = asked; return f; };
  const sums = (hex) => 'aaaa  yt-dlp\n' + hex + '  yt-dlp_linux\n' + 'bbbb  yt-dlp_macos\n';

  const good = net({ 'yt-dlp_linux': body, 'SHA2-256SUMS': sums(sum) });
  let r = await G.install({ fetch: good, out, platform: 'linux', arch: 'x64' });
  assert.equal(r.ok, true); assert.match(r.line, /^yt-dlp: installed /);
  assert.deepEqual(good.asked.sort(), ['https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS', 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux']);
  assert.deepEqual(fs.readFileSync(out), body); assert.equal(fs.statSync(out).mode & 0o777, 0o755);
  assert.deepEqual(fs.readdirSync(path.dirname(out)), ['yt-dlp'], 'no half-written file is left beside it');

  /* a download that does not match its checksum is not installed, and the one already there stays */
  r = await G.install({ fetch: net({ 'yt-dlp_linux': 'tampered', 'SHA2-256SUMS': sums(sum) }), out, platform: 'linux', arch: 'x64' });
  assert.equal(r.ok, false); assert.match(r.line, /^yt-dlp: not installed \(.*checksum/);
  assert.deepEqual(fs.readFileSync(out), body); assert.deepEqual(fs.readdirSync(path.dirname(out)), ['yt-dlp']);

  const fresh = path.join(dir, 'other', 'yt-dlp');
  for (const f of [net({ 'yt-dlp_linux': 'tampered', 'SHA2-256SUMS': sums(sum) }), net({ 'yt-dlp_linux': body, 'SHA2-256SUMS': 'cccc  something_else\n' }),
    net({ 'yt-dlp_linux': body }), net({ 'yt-dlp_linux': new Error('offline'), 'SHA2-256SUMS': sums(sum) }), net({ 'yt-dlp_linux': '', 'SHA2-256SUMS': sums(crypto.createHash('sha256').update('').digest('hex')) })]) {
    r = await G.install({ fetch: f, out: fresh, platform: 'linux', arch: 'x64' });
    assert.equal(r.ok, false); assert.match(r.line, /^yt-dlp: not installed \(/); assert.ok(!/\n/.test(r.line)); assert.equal(fs.existsSync(fresh), false);
  }
  r = await G.install({ fetch: good, out: fresh, platform: 'win32', arch: 'x64' });
  assert.equal(r.ok, false); assert.match(r.line, /^yt-dlp: not installed \(no build for win32/); assert.equal(fs.existsSync(fresh), false);
});
