'use strict';
/* SAMPLER, the server side. Three routes, attached from server.js next to link-server:

     GET  /smp/info                 what is present here: the fetcher, ffmpeg, a key, a Freesound key
     POST /smp/yt  {url,start,dur}  that stretch of a YouTube video's audio, as plain stereo AAC
     GET  /smp/fs?q=&page=          a Freesound text search, asked with the server's own token

   The two that do work are locked with a key in the `x-key` header: SAMPLER_KEY, else LINK_KEY, and
   with neither set they refuse everyone.

   The YouTube fetch runs yt-dlp without a shell on an address rebuilt from the 11-character video id,
   one fetch at a time, into a temp folder that is removed before the answer leaves. Nothing is kept
   and only the id, the cut and the time taken are logged. There is deliberately NO measure against
   YouTube's bot checks here (no cookies, proxies or token providers): when YouTube refuses this
   server, the phone is told so. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const express = require('express');
const { keyOk } = require('./link-server');

const HOSTS = ['www.youtube.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'];
const DURS = [30, 60, 90];                                    // the only lengths a fetch can have
/* 140 is YouTube's plain stereo AAC, which every phone decodes; else another two-channel m4a.
   No wider fallback: a film upload's "best" audio is a 5.1 or a WebM track. */
const FORMAT = '140/bestaudio[ext=m4a][audio_channels<=2]';
const FETCH_MS = 120000, FS_MS = 15000, REPROBE_MS = 60000;
const FS_FIELDS = 'id,name,username,license,duration,previews,url,bpm';
const BAD_LINK = 'That link is not a YouTube video';
const NO_FETCHER = 'The fetcher is not installed on the server';

/* Only the id survives. The address handed to yt-dlp is rebuilt from it, never passed through. */
function videoId(raw) {
  if (typeof raw !== 'string') return null;
  let u;
  try { u = new URL(raw.trim()); } catch (e) { return null; }
  if (u.protocol !== 'https:' || HOSTS.indexOf(u.hostname) < 0) return null;
  let id = null;
  if (u.hostname === 'youtu.be') id = u.pathname.split('/')[1];
  else if (u.pathname === '/watch') id = u.searchParams.get('v');
  else { const m = u.pathname.match(/^\/(shorts|live|embed)\/([^/]+)/); if (m) id = m[2]; }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/* Where the cut starts (whole seconds, inside a day) and how long it is: 30, 60 or 90, never more. */
function cut(o) {
  const start = Math.round(+(o && o.start)), dur = +(o && o.dur);
  return { start: Math.max(0, Math.min(86400, start || 0)), dur: !(dur > 0) ? DURS[0] : DURS.find(function (d) { return dur <= d; }) || DURS[DURS.length - 1] };
}

function ytArgs(o) {
  const a = ['--no-playlist', '--js-runtimes', 'node', '--no-cache-dir', '--no-part', '--socket-timeout', '20',
    '-f', FORMAT, '--max-filesize', '40M', '-o', path.join(o.dir, 'a.%(ext)s'),
    '--download-sections', '*' + o.start + '-' + (o.start + o.dur)];
  /* yt-dlp finds an ffmpeg on PATH by itself; --ffmpeg-location takes a real path, never the bare name */
  if (o.ffmpeg) a.push('--ffmpeg-location', o.ffmpeg);
  a.push('https://www.youtube.com/watch?v=' + o.id);
  return a;
}

/* yt-dlp's last words as one plain line for the phone, with the tail of the raw text kept beside it. */
const REASONS = [
  [/not a bot|HTTP Error 429|Too Many Requests/i, 'YouTube refused this server'],
  [/Requested format is not available/i, 'No plain stereo audio for this video'],
  [/Private video|Video unavailable|is unavailable|not available|has been removed|This live event/i, 'That video is not available'],
  [/confirm your age|age-restricted|Sign in to/i, 'YouTube wants a sign-in for this video'],
  [/update yt-dlp|nsig extraction failed|Unable to extract|Signature extraction failed/i, 'The fetcher on the server is out of date'],
  [/timed out|timeout/i, 'The fetch took too long'],
];
function reason(stderr, code) {
  const text = String(stderr == null ? '' : stderr);
  const raw = text.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).slice(-6).join('\n').slice(-600);
  if (code === 'timeout') return { line: 'The fetch took too long', raw: raw };
  if (code === 'ENOENT' || code === 'EACCES') return { line: NO_FETCHER, raw: raw };
  const hit = REASONS.find(function (r) { return r[0].test(text); });
  return { line: hit ? hit[1] : 'The fetch failed', raw: raw };
}

function fsUrl(q, page, token) {
  const u = new URL('https://freesound.org/apiv2/search/');
  u.searchParams.set('query', q);
  u.searchParams.set('page', String(page));
  u.searchParams.set('page_size', '15');
  u.searchParams.set('filter', 'duration:[0 TO 60]');
  u.searchParams.set('fields', FS_FIELDS);
  u.searchParams.set('token', token);
  return u.toString();
}

/* Freesound names a licence by its address; the phone shows the short name. */
function licence(u) {
  const s = String(u == null ? '' : u);
  if (/publicdomain\/zero/i.test(s)) return 'CC0';
  const m = s.match(/creativecommons\.org\/licenses\/([a-z+-]+)\/(\d+(?:\.\d+)?)/i);
  if (m) return m[1].toLowerCase() === 'sampling+' ? 'Sampling+' : 'CC ' + m[1].toUpperCase() + ' ' + m[2];
  return s.slice(0, 40);
}
const https = function (v) { return typeof v === 'string' && /^https:\/\//.test(v) ? v : null; };
function fsRow(s) {
  const pv = (s && s.previews) || {};
  return { id: s.id, name: String(s.name == null ? '' : s.name).slice(0, 120), author: String(s.username == null ? '' : s.username).slice(0, 60),
    licence: licence(s.license), dur: +s.duration || 0, preview: https(pv['preview-hq-mp3']), url: https(s.url),
    bpm: typeof s.bpm === 'number' && isFinite(s.bpm) && s.bpm > 0 ? s.bpm : null };
}

/* No shell: the arguments go to the program as they are. */
function run(file, args, ms) {
  return new Promise(function (resolve) {
    const t0 = Date.now();
    execFile(file, args, { timeout: ms, maxBuffer: 4e6 }, function (err, stdout, stderr) {
      resolve({ ok: !err, code: err ? (err.killed ? 'timeout' : err.code) : 0, out: String(stdout || ''), err: String(stderr || ''), ms: Date.now() - t0 });
    });
  });
}

/* opts, every one optional and there for the tests: { key, bin, ffmpeg, run, fetch, fsKey }.
   `ffmpeg` is a path to trust as it is, or false for "there is none". */
function attach(app, opts) {
  opts = opts || {};
  const key = opts.key != null ? opts.key : (process.env.SAMPLER_KEY || process.env.LINK_KEY || '');
  const bin = opts.bin || path.join(__dirname, 'bin', 'yt-dlp');
  const runner = opts.run || run;
  const get = opts.fetch || function (u, o) { return fetch(u, o); };
  const fsKey = opts.fsKey != null ? opts.fsKey : (process.env.FREESOUND_KEY || '');
  let busy = false, seen = null, seenAt = 0;

  const answers = async function (file, flag, ms) { try { const r = await runner(file, [flag], ms); return r && r.ok ? String(r.out || '').trim() || 'yes' : null; } catch (e) { return null; } };
  async function findFfmpeg() {
    if (opts.ffmpeg === false) return null;
    if (typeof opts.ffmpeg === 'string') return { path: opts.ffmpeg };
    const env = process.env.FFMPEG_PATH;
    if (env && await answers(env, '-version', 8000)) return { path: env };
    if (await answers('ffmpeg', '-version', 8000)) return { path: null };          // on PATH
    let st = null;
    try { st = require('ffmpeg-static'); } catch (e) { /* the optional package is not installed */ }
    if (st && await answers(st, '-version', 8000)) return { path: st };
    return null;
  }
  /* Looked up on the first request, not at boot, and looked up again (at most once a minute) for as
     long as something is missing: a slow first answer must not read as "not installed" for good. */
  function ready() {
    if (seen && (seenAt === 0 || Date.now() - seenAt < REPROBE_MS)) return seen;
    seenAt = 0;
    seen = (async function () {
      const v = await answers(bin, '--version', 20000);
      const found = { yt: v ? v.split('\n')[0].slice(0, 40) : null, ff: await findFfmpeg() };
      seenAt = found.yt && found.ff ? 0 : Date.now();
      return found;
    })();
    return seen;
  }

  const r = express.Router();
  const guard = function (req, res, next) {
    if (!key) return res.status(503).json({ error: 'No key is set on the server' });
    if (!keyOk(req.get('x-key'), key)) return res.status(403).json({ error: 'Wrong key' });
    next();
  };

  r.get('/smp/info', async function (req, res) {
    const p = await ready();
    res.set('Cache-Control', 'no-store').json({ ytdlp: p.yt, ffmpeg: !!p.ff, key: !!key, freesound: !!fsKey });
  });

  r.post('/smp/yt', guard, express.json({ limit: '4kb' }), async function (req, res) {
    const id = videoId(req.body && req.body.url);
    if (!id) return res.status(400).json({ error: BAD_LINK });
    const p = await ready();
    if (!p.yt) return res.status(503).json({ error: NO_FETCHER });
    if (!p.ff) return res.status(503).json({ error: 'The server has no ffmpeg' });
    if (busy) return res.status(429).json({ error: 'Another fetch is running' });
    busy = true;
    const c = cut(req.body), t0 = Date.now();
    let dir = null, audio = null, why = null;
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smp-yt-'));
      const got = await runner(bin, ytArgs({ id: id, start: c.start, dur: c.dur, dir: dir, ffmpeg: p.ff.path }), FETCH_MS);
      const file = got.ok ? fs.readdirSync(dir).filter(function (f) { return /\.(m4a|mp4)$/i.test(f); })[0] : null;
      if (file) audio = fs.readFileSync(path.join(dir, file));
      else why = got.ok ? reason('') : reason(got.err || got.out, got.code);
    } catch (e) {
      why = reason(String((e && e.message) || e));
    } finally {
      busy = false;
      if (dir) try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* the system clears its temp folder anyway */ }
    }
    console.log('smp/yt', id, c.start + '+' + c.dur + 's', audio ? 'ok' : 'failed', (Date.now() - t0) + 'ms');
    if (!audio || !audio.length) return res.status(502).json({ error: (why || reason('')).line, raw: (why || reason('')).raw });
    res.set({ 'Content-Type': 'audio/mp4', 'Cache-Control': 'no-store' }).send(audio);
  });
  /* a body that is not JSON, or is far too large, is simply not a link */
  r.use('/smp/yt', function (err, req, res, next) { res.status(400).json({ error: BAD_LINK }); });

  r.get('/smp/fs', guard, async function (req, res) {
    if (!fsKey) return res.status(503).json({ error: 'No Freesound key is set on the server' });
    const q = String(req.query.q == null ? '' : req.query.q).trim().slice(0, 100);
    if (!q) return res.status(400).json({ error: 'Type something to search for' });
    const page = Math.max(1, Math.min(200, Math.floor(+req.query.page) || 1));
    let j = null, status = 0;
    try {
      const a = await get(fsUrl(q, page, fsKey), { signal: AbortSignal.timeout(FS_MS) });
      status = a.status;
      if (a.ok) j = await a.json();
    } catch (e) { /* no answer: said below, without the address (it holds the token) */ }
    if (!j || !Array.isArray(j.results)) {
      return res.status(502).json({ error: status === 401 || status === 403 ? 'Freesound refused the key set on the server'
        : status === 429 ? 'Freesound is busy, try again in a minute' : status ? 'Freesound sent something unexpected' : 'Freesound did not answer' });
    }
    res.set('Cache-Control', 'no-store').json({ count: +j.count || 0, next: !!j.next,
      results: j.results.filter(function (s) { return s && s.id != null; }).map(fsRow).filter(function (s) { return s.preview; }) });
  });

  app.use(r);
}

module.exports = { attach, videoId, cut, ytArgs, reason, fsUrl, licence };
