/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, getting a sound: the GET sheet, the take, and the sources MIC,
   INSIDE (the instrument's own sound, recorded while it is played), LINK (a cut
   of a YouTube video, fetched by this app's server), FREESOUND and FILE.

   Every source ends the same way: it hands over one decoded sound, the TAKE. The take is
   shown on a blue screen with S and E handles; SAVE copies S..E onto the target
   pad. The take stays open after a save and aims at the next empty pad, so one
   fetch can fill several pads.

   Loaded as a CLASSIC script after sampler-engine.js. It draws inside the tab
   (#modSampler) and uses SMPUI.wave, which exists by the time anything is opened.
   Spec: docs/superpowers/specs/2026-12-14-sampler-design.md (section 7)
   ═══════════════════════════════════════════════════════════════════════════ */
var SMPGET = (function () {
  'use strict';
  var ORDER = ['mic', 'inside', 'link', 'freesound', 'file'];   /* left to right in the sheet */
  var SAY = {
    long: '30 seconds at most',
    mem: 'Memory is full. Clear a pad first',
    store: 'Not saved: this phone would not store it',
    empty: 'This file has no sound in it',
    unread: 'Could not read this file. Use MP4, M4A, MP3 or WAV',
    tooLong: 'Longer than 5 minutes. Cut it shorter first',
    norec: 'Recording did not start. Tap the screen and try again',
    nothing: 'Nothing was recorded',
    https: 'Recording needs the https address of this site',
    busy: 'Something is being recorded already',
    micBlocked: 'The microphone is blocked for this site',
    micNone: 'No microphone was found',
    micHttps: 'The microphone needs the https address of this site',
    micFail: 'The microphone could not be opened',
    notYt: 'That link is not a YouTube video',
    from: 'FROM is a time, like 1:05',
    key: 'Type the server key first',
    badKey: 'Wrong key',
    silent: 'No answer from the server',
    odd: 'The server sent something unexpected',
    badAudio: 'Could not read what the server sent',
    noQuery: 'Type something to search for',
    none: 'Nothing found',
    noPreview: 'Could not play this preview',
    fsGet: 'Could not get this sound',
    paste: 'Paste was not allowed. Hold the field and choose Paste'
  };
  var T = { fetchMs: 130000, searchMs: 20000, useMs: 30000 };   /* how long each kind of request may take; the server gives a fetch 120 s */
  var ELL = String.fromCharCode(0x2026);
  var sources = [];
  var target = -1, msg = '', el = null;
  var tk = null;            /* the open take: { buffer, meta, wave, stop } */
  var job = 0;              /* counts imports: a slow decode that is no longer wanted is dropped */
  var saving = false;

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function add(parent) { for (var i = 1; i < arguments.length; i++) parent.appendChild(arguments[i]); return parent; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function clock(sec) { var m = Math.floor(sec / 60), r = sec - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(2); }
  function secs(sec) { return sec < 10 ? sec.toFixed(2) : sec.toFixed(1); }

  /* One plain line under the source; `raw` is the server's own reason, in small type under it. */
  function say(text, raw) { msg = text || ''; if (el) { el.note.textContent = msg; el.raw.textContent = raw ? String(raw).slice(0, 600) : ''; } }

  /* ═══ sources ═══ */
  function addSource(key, label, build) {
    for (var i = 0; i < sources.length; i++) if (sources[i].key === key) { sources[i] = { key: key, label: label, build: build }; return; }
    sources.push({ key: key, label: label, build: build });
    sources.sort(function (a, b) { return ORDER.indexOf(a.key) - ORDER.indexOf(b.key); });
  }
  function source(key) { for (var i = 0; i < sources.length; i++) if (sources[i].key === key) return sources[i]; return null; }
  function showSource(key) {
    var s = source(key) || sources[0];
    if (!s || !el) return;
    if (SMP.state.src !== s.key) { SMP.state.src = s.key; SMP.save(); }
    [].forEach.call(el.srcs.children, function (b) { b.classList.toggle('on', b.dataset.k === s.key); });
    fsStop();
    el.src.className = 'smp-get-src';
    el.src.textContent = '';
    s.build(el.src);
  }

  /* ═══ the sheet ═══ */
  function build() {
    var root = document.getElementById('modSampler');
    el = {};
    el.shade = h('div', 'smp-shade');
    el.title = h('span');
    el.x = h('button', 'smp-get-x', String.fromCharCode(0x2715)); el.x.setAttribute('aria-label', 'Close');
    el.srcs = h('div', 'smp-get-srcs');
    sources.forEach(function (s) {
      var b = h('button', '', s.label); b.dataset.k = s.key;
      b.addEventListener('click', function () { if (micOn() || net.run) return; say(''); showSource(s.key); });   /* a running MIC take, or a fetch, is not left behind unseen */
      el.srcs.appendChild(b);
    });
    el.src = h('div', 'smp-get-src');
    el.note = h('div', 'smp-get-note');
    el.raw = h('div', 'smp-get-raw');
    el.take = h('div', 'smp-take-slot');
    el.sheet = add(h('div', 'smp-get'), add(h('div', 'smp-get-head'), el.title, el.x), el.srcs, el.src, el.note, el.raw, el.take);
    add(root, el.shade, el.sheet);
    askInfo();
    el.x.addEventListener('click', close);
    /* a touch beside the sheet must not reach the pads under it, and must not close it either:
       a take is easy to lose and slow to get back */
    el.shade.addEventListener('pointerdown', function (ev) { ev.preventDefault(); });
  }
  function title() {
    if (!el) return;
    el.title.textContent = 'GET A SOUND FOR PAD ' + two(target + 1);
    if (tk) tk.saveKey.textContent = (SMP.taken(target) ? 'REPLACE PAD ' : 'SAVE TO PAD ') + two(target + 1);
  }
  function open(pad, src) {
    if (!(pad >= 0 && pad < SMPC.PADS) || !document.getElementById('modSampler')) return;
    if (SMP.rec.active && !micOn()) return;                    /* INSIDE records what is being played: no sheet over the pads for a touch that missed */
    target = pad;
    if (!el) { build(); say(''); showSource(src || SMP.state.src); }
    else if (src) showSource(src);
    title();
  }
  function close() {
    job++;
    if (micOn() || mic.asking) { mic.drop = true; mic.asking = false; if (micOn()) SMP.rec.stop(); }   /* closed while recording: nothing is kept */
    netStop();                                                 /* closed while fetching: the answer is not waited for */
    dropTake();
    if (el) { el.shade.remove(); el.sheet.remove(); el = null; }
    target = -1; msg = ''; saving = false;
  }

  /* ═══ the take ═══ */
  function dropTake() {
    if (!tk) return;
    var t = tk; tk = null;
    if (t.stop) t.stop();
    t.wave.destroy();
    if (el) el.take.textContent = '';
  }
  function take(buffer, meta) {
    if (!el) return;
    dropTake();
    function trim(onsets) {
      var r = SMPC.trimPoints(buffer.getChannelData(0), buffer.sampleRate, onsets);
      if (!(r.e - r.s >= 0.01)) r = { s: 0, e: buffer.duration };
      /* a cut asked for as 30 s comes back a few hundredths longer (the encoder pads it): that hair is not the user's to trim */
      if (r.e - r.s > SMPC.LIM.pad && r.e - r.s <= SMPC.LIM.pad + 0.25) r.e = r.s + SMPC.LIM.pad;
      return r;
    }
    var tp = trim(null);
    var screen = h('div', 'smp-screen'), body = h('div', 'smp-body'), foot = h('div', 'smp-sfoot'), left = h('span'), right = h('span');
    var play = h('button', 'smp-key smp-take-play'), zoom = h('button', 'smp-key smp-take-zoom', 'ZOOM');
    var saveKey = h('button', 'smp-key solid smp-take-save'), done = h('button', 'smp-key smp-take-done', 'DONE');
    add(el.take, add(h('div', 'smp-take'),
      add(screen, body, add(foot, left, right)),
      add(h('div', 'smp-get-row'), play, zoom, h('span', 'smp-sp'), saveKey, done)));
    function footer(s, e) { left.textContent = secs(e - s) + ' s selected'; right.textContent = clock(s) + ' to ' + clock(e); }
    var t = { buffer: buffer, meta: meta || {}, saveKey: saveKey, stop: null, wave: null, onsets: null, moved: false };
    t.wave = SMPUI.wave(body, { buffer: buffer, s: tp.s, e: tp.e, oninput: function (s, e) { t.moved = true; footer(s, e); } });
    function idle() { t.stop = null; play.textContent = String.fromCharCode(0x25B6) + ' PLAY'; play.classList.remove('on'); }
    idle(); footer(tp.s, tp.e);
    play.addEventListener('click', function () {
      if (t.stop) { t.stop(); return; }
      play.textContent = String.fromCharCode(0x25A0) + ' STOP'; play.classList.add('on');
      t.stop = SMP.audition(buffer, t.wave.s, t.wave.e, idle);
    });
    zoom.addEventListener('click', function () { t.wave.zoom(!t.wave.zoomed); zoom.classList.toggle('on', t.wave.zoomed); });
    saveKey.addEventListener('click', save);
    done.addEventListener('click', close);
    tk = t;
    title();
    /* Its hits are known a moment later. S then goes to the first of them, unless a handle has been moved by hand. */
    SMP.study(buffer).then(function (r) {
      if (tk !== t) return;
      t.onsets = r.onsets; t.wave.setOnsets(r.onsets);
      if (t.moved) return;
      var b = trim(r.onsets);
      t.wave.set(b.s, b.e); footer(t.wave.s, t.wave.e);
    });
  }

  /* S..E of the take as a sound of its own, at the take's sample rate. */
  function cut(buffer, s, e) {
    var sr = buffer.sampleRate, i0 = Math.max(0, Math.round(s * sr)), i1 = Math.min(buffer.length, Math.round(e * sr));
    var out = new AudioBuffer({ length: Math.max(1, i1 - i0), numberOfChannels: buffer.numberOfChannels, sampleRate: sr });
    for (var c = 0; c < buffer.numberOfChannels; c++) out.getChannelData(c).set(buffer.getChannelData(c).subarray(i0, i1));
    return out;
  }
  function nextEmpty(from) {
    for (var k = 1; k <= SMPC.PADS; k++) { var i = (from + k) % SMPC.PADS; if (!SMP.taken(i)) return i; }
    return from;
  }
  function save() {
    if (!tk || saving || target < 0) return;
    var t = tk, pad = target, s = t.wave.s, e = t.wave.e;
    if (e - s > SMPC.LIM.pad + 1e-6) { say(SAY.long); return; }   /* before copying anything: a long take is tens of megabytes */
    saving = true;
    var piece;
    try { piece = cut(t.buffer, s, e); } catch (er) { saving = false; say(SAY.mem); return; }
    SMP.savePad(pad, piece, t.meta).then(function (r) {
      saving = false;
      if (!r.ok) { say(SAY[r.why] || SAY.store); return; }
      if (typeof SMPUI !== 'undefined') SMPUI.select(pad);
      if (!el) return;                                           /* closed while it was being stored: the pad is saved all the same */
      say('Saved to pad ' + two(pad + 1));
      if (target === pad) target = nextEmpty(pad);
      title();
    });
  }

  /* ═══ FILE ═══ */
  /* How long a file is, without decoding it: a five-minute limit is no use if finding the length
     means holding an hour of audio in memory first. null when the browser cannot tell. */
  function lengthOf(file) {
    return new Promise(function (done) {
      var a = document.createElement('audio'), url = null, timer = null, over = false;
      function end(v) {
        if (over) return; over = true;
        clearTimeout(timer);
        a.removeAttribute('src'); try { a.load(); } catch (e) {}
        if (url) URL.revokeObjectURL(url);
        done(v);
      }
      try {
        url = URL.createObjectURL(file);
        a.preload = 'metadata';
        a.addEventListener('loadedmetadata', function () { end(isFinite(a.duration) ? a.duration : null); });
        a.addEventListener('error', function () { end(null); });
        timer = setTimeout(function () { end(null); }, 4000);
        a.src = url;
        a.load();                                                /* iPhones read nothing until asked */
      } catch (e) { end(null); }
    });
  }
  function decode(bytes) {
    return new Promise(function (ok, no) {
      var c = getAC(), p;
      try { p = c.decodeAudioData(bytes, ok, no); } catch (e) { no(e); return; }
      if (p && p.then) p.then(ok, no);
    });
  }
  function fromFile(file) {
    if (!el || !file) return Promise.resolve(false);
    var mine = ++job;
    function stale() { return mine !== job || !el; }
    function refuse(line) { if (!stale()) say(line); return false; }
    dropTake();
    if (!file.size) return Promise.resolve(refuse(SAY.empty));
    if (/\.mov$/i.test(file.name || '')) return Promise.resolve(refuse(SAY.unread));
    say('Reading' + String.fromCharCode(0x2026));
    return lengthOf(file).then(function (len) {
      if (stale()) return false;
      if (len != null && len > SMPC.LIM.file) return refuse(SAY.tooLong);
      return file.arrayBuffer().then(decode).then(function (buffer) {
        if (stale()) return false;
        if (!buffer.length) return refuse(SAY.empty);
        if (buffer.duration > SMPC.LIM.file) return refuse(SAY.tooLong);
        say('');
        var fm = { name: String(file.name || '').replace(/\.[^.]*$/, '').slice(0, 12), src: 'file' }, fb = SMPC.nameBpm(file.name);
        if (fb) fm.bpm = fb;                                     /* from the whole name: the pad keeps only its first letters */
        take(buffer, fm);
        return true;
      }, function () { return refuse(SAY.unread); });
    });
  }
  /* ═══ INSIDE ═══
     Pick what to record, press REC: the sheet closes and the recording runs in the engine while
     the instrument is played, on any tab. When it ends, however it ends, the sheet comes back for
     the same pad with the take in it (the listener below). */
  var INSIDE = { all: 'ALL', voice: 'VOICE', multi: 'MATHS', birdbox: 'BIRDBOX', noise: 'NOISE', riser: 'TONE GEN', tenface: 'TRACKER', sampler: 'SAMPLER' };
  var inKey = 'all';
  addSource('inside', 'INSIDE', function (host) {
    var keys = h('div', 'smp-in-keys'), rec = h('button', 'smp-key solid smp-rec', String.fromCharCode(0x25CF) + ' REC');
    SMP.rec.KEYS.forEach(function (k) {
      var b = h('button', 'smp-key' + (k === inKey ? ' on' : ''), INSIDE[k]); b.dataset.k = k;
      b.addEventListener('click', function () { inKey = k; [].forEach.call(keys.children, function (x) { x.classList.toggle('on', x === b); }); });
      keys.appendChild(b);
    });
    rec.addEventListener('click', function () {
      if (target < 0 || SMP.rec.active) return;
      var pad = target;
      close();                                                 /* the pads, and every other tab, stay playable */
      SMP.rec.start(inKey, { pad: pad });
    });
    add(host, add(h('div', 'smp-src-inside'), keys, add(h('div', 'smp-get-row'), rec, h('span', 'smp-get-lab', 'Records while you play, on any tab. 60 s at most'))));
  });
  SMP.onChange(title);                                         /* the pad may have been filled in another tab meanwhile */
  /* A recording has ended: show what it caught, for the pad it was asked for. One started without
     a pad (not from this sheet) aims where the strip's GET key would. */
  SMP.rec.onState(function (st) {
    if (st.active || !('take' in st)) return;
    if (st.was === 'mic') { micRelease(); if (mic.drop) { mic.drop = false; return; } }
    if (typeof SMPUI !== 'undefined') SMPUI.mount();           /* it may have ended before the tab was ever opened */
    var sel = SMP.state.sel, pad = st.pad >= 0 ? st.pad : (!SMP.taken(sel) ? sel : nextEmpty(sel));
    open(pad, st.was === 'mic' ? 'mic' : 'inside');
    if (!el) return;
    if (st.take) { say(''); take(st.take.buffer, st.take.meta); }
    else say(st.why === 'https' ? SAY.https : st.failed ? SAY.norec : SAY.nothing);
  });

  /* ═══ MIC ═══
     REC opens the microphone, REC again stops; the sheet stays open and shows the level. The
     microphone is held only while it records. On an iPhone an open microphone puts the whole
     phone in a play-and-record mode that makes everything else quieter and duller, so letting go
     is done in a fixed order, however the recording ended: stop every track, put the audio
     session back as it was, wake the context. */
  var mic = { stream: null, session: null, asking: false, drop: false, raf: 0 };
  function micOn() { return SMP.rec.active && SMP.rec.key === 'mic'; }
  function micRelease() {
    var s = mic.stream;
    mic.stream = null;
    if (mic.raf) { cancelAnimationFrame(mic.raf); mic.raf = 0; }
    if (s) s.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
    try { if (navigator.audioSession && mic.session != null) navigator.audioSession.type = mic.session; } catch (e) {}
    mic.session = null;
    try { var c = getAC(); if (c.state !== 'running') c.resume(); } catch (e) {}
  }
  function micPaint() {
    var key = el && el.src.querySelector('.smp-mic-rec');
    if (!key) return;
    var on = micOn() || mic.asking, bar = el.src.querySelector('.smp-mic-level i'), lab = el.src.querySelector('.smp-mic-lab');
    key.textContent = on ? String.fromCharCode(0x25A0) + ' STOP' : String.fromCharCode(0x25CF) + ' REC';
    key.classList.toggle('on', on);
    el.srcs.classList.toggle('busy', on);
    if (!on) { bar.style.width = '0'; lab.textContent = 'Mono, 60 s at most'; }
  }
  function micMeter() {
    mic.raf = 0;
    var bar = el && el.src.querySelector('.smp-mic-level i'), lab = el && el.src.querySelector('.smp-mic-lab');
    if (!bar || !micOn()) return;
    var s = Math.floor(SMP.rec.secs);
    /* a square-root scale: quiet sounds still move the bar */
    bar.style.width = Math.round(100 * Math.sqrt(Math.min(1, SMP.rec.level))) + '%';
    lab.textContent = Math.floor(s / 60) + ':' + two(s % 60) + ' of 1:00';
    mic.raf = requestAnimationFrame(micMeter);
  }
  function micStart() {
    if (target < 0 || mic.asking) return Promise.resolve(false);
    if (SMP.rec.active) { say(SAY.busy); return Promise.resolve(false); }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { say(SAY.micHttps); return Promise.resolve(false); }
    var pad = target;
    say(''); dropTake();
    mic.asking = true; mic.drop = false; micPaint();
    try { mic.session = navigator.audioSession ? navigator.audioSession.type : null; } catch (e) { mic.session = null; }
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } }).then(function (stream) {
      mic.stream = stream;
      if (!mic.asking) { micRelease(); return false; }           /* the sheet was closed while the phone was asking */
      mic.asking = false;
      return SMP.rec.start('mic', { mono: true, max: SMPC.LIM.mic, stream: stream, pad: pad }).then(function (ok) {
        if (!ok && !SMP.rec.active) micRelease();
        micPaint();
        if (ok && !mic.raf) mic.raf = requestAnimationFrame(micMeter);
        return !!ok;
      });
    }, function (er) {
      var was = mic.asking;
      mic.asking = false; micRelease(); micPaint();
      if (was) say(er && (er.name === 'NotAllowedError' || er.name === 'SecurityError') ? SAY.micBlocked : er && (er.name === 'NotFoundError' || er.name === 'OverconstrainedError') ? SAY.micNone : SAY.micFail);
      return false;
    });
  }
  function micStop() { return micOn() ? SMP.rec.stop() : Promise.resolve(null); }
  addSource('mic', 'MIC', function (host) {
    var rec = h('button', 'smp-key solid smp-rec smp-mic-rec'), level = add(h('div', 'smp-mic-level'), h('i'));
    rec.addEventListener('click', function () { if (micOn()) micStop(); else micStart(); });
    add(host, add(h('div', 'smp-get-row'), rec, level, h('span', 'smp-get-lab smp-mic-lab')));
    micPaint();
    if (micOn() && !mic.raf) mic.raf = requestAnimationFrame(micMeter);
  });

  /* ═══ the server: LINK and FREESOUND ═══
     Both ask this app's own server (sampler-server.js), which needs a key. The key is typed once
     in the sheet, kept on this phone as psm_key and sent in the x-key header; a refusal forgets
     it, so it is asked for again. What the server can do is asked once each time the sheet opens
     (GET /smp/info, no key needed); a part it lacks is shown dim, with the reason. */
  var info = null, infoN = 0;                    /* the last answer on this page: the first guess for the next opening */
  var net = { run: null, stop: null };           /* one fetch or one download at a time */
  var typedKey = '';
  function field(cls, hint) {
    var i = h('input', 'smp-in ' + cls);
    i.type = 'text'; i.placeholder = hint; i.spellcheck = false;
    i.setAttribute('autocomplete', 'off'); i.setAttribute('autocapitalize', 'off'); i.setAttribute('autocorrect', 'off');
    return i;
  }
  /* One request, with a time limit. Resolves { status, json } or { status, bytes }, or null when
     no answer came in time (or none at all). `.stop()` gives up at once. */
  function ask(url, opts, ms) {
    var stop, p = new Promise(function (done) {
      var ctl = typeof AbortController === 'function' ? new AbortController() : null, over = false, timer = 0;
      function end(v) { if (over) return; over = true; clearTimeout(timer); done(v); }
      stop = function () { end(null); if (ctl) try { ctl.abort(); } catch (e) {} };
      timer = setTimeout(stop, ms);
      if (ctl) opts.signal = ctl.signal;
      var req;
      try { req = fetch(url, opts); } catch (e) { end(null); return; }
      req.then(function (res) {
        var json = /json/i.test(res.headers.get('content-type') || '');
        return (json ? res.json() : res.arrayBuffer()).then(function (body) { end(json ? { status: res.status, json: body } : { status: res.status, bytes: body }); });
      }).then(null, function () { end(null); });
    });
    p.stop = stop;
    return p;
  }
  function netStop() {
    var s = net.stop, f = fsq.stop;
    net.run = net.stop = null; fsq.run = fsq.stop = null;
    if (s) s();
    if (f) f();
    fsStop();
  }
  function busyPaint() {
    if (!el) return;
    var on = !!net.run, go = el.src.querySelector('.smp-link-go');
    el.srcs.classList.toggle('busy', on || micOn() || mic.asking);
    if (go) go.disabled = on;
    [].forEach.call(el.src.querySelectorAll('.smp-fs-use'), function (b) { b.disabled = on; });
  }

  function lacks(key) {                          /* why this source cannot work on this server, or '' */
    if (!info) return '';
    var why = info.none ? '' : !info.key ? 'no key is set'
      : key === 'link' ? (!info.ytdlp ? 'the fetcher is not installed' : !info.ffmpeg ? 'ffmpeg is missing' : null)
      : (!info.freesound ? 'no Freesound key is set' : null);
    return why == null ? '' : 'Not set up on the server' + (why ? ': ' + why : '');
  }
  function infoPaint() {
    if (!el) return;
    [].forEach.call(el.srcs.children, function (b) { if (b.dataset.k === 'link' || b.dataset.k === 'freesound') b.classList.toggle('off', !!lacks(b.dataset.k)); });
    var cur = SMP.state.src;
    /* redraw the open source only when the answer changes what it may show: typing is never wiped by it */
    if ((cur === 'link' || cur === 'freesound') && !!lacks(cur) !== !!el.src.querySelector('.smp-get-off')) showSource(cur);
  }
  function askInfo() {
    var mine = ++infoN;
    infoPaint();
    var req;
    try { req = fetch('/smp/info'); } catch (e) { return; }
    req.then(function (res) { return res.ok ? res.json() : { none: true }; }).then(function (j) {
      if (mine !== infoN || !el || !j || typeof j !== 'object') return;
      info = j; infoPaint();
    }, function () {});                           /* no answer: nothing is known, so nothing is dimmed */
  }
  function offLine(host, why) { add(host, h('div', 'smp-get-off', why)); }

  function storedKey() { try { return localStorage.getItem('psm_key') || ''; } catch (e) { return ''; } }
  function theKey() { return storedKey() || typedKey.trim(); }
  function keyPaint() {                           /* the key is asked for only while this phone has none */
    var slot = el && el.src.querySelector('.smp-keyslot');
    if (!slot) return;
    if (storedKey()) { slot.textContent = ''; return; }
    if (slot.firstChild) return;
    var inp = field('smp-key-in', 'asked once, kept on this phone');
    inp.value = typedKey;
    inp.addEventListener('input', function () { typedKey = inp.value; });
    add(slot, add(h('div', 'smp-get-row'), h('span', 'smp-get-lab', 'SERVER KEY'), inp));
  }
  function keyWorked(key, status) {
    if (!(status === 200 || (info && info.key)) || storedKey() === key) return;
    try { localStorage.setItem('psm_key', key); } catch (e) { return; }
    typedKey = ''; keyPaint();
  }
  function keyRefused(a) {
    try { localStorage.removeItem('psm_key'); } catch (e) {}
    keyPaint();
    say((a.json && a.json.error) || SAY.badKey);
  }

  /* ═══ LINK ═══
     Paste a YouTube link, say where to start and how long, FETCH. The server cuts that piece and
     sends it back; it can take a minute, so a counter runs and the other sources wait. */
  var lk = { url: '', from: '', dur: 30 };
  function linkFetch() {
    if (net.run) return net.run;
    var u = el && el.src.querySelector('.smp-link-url'), f = el && el.src.querySelector('.smp-link-from');
    if (!u || !f || target < 0) return Promise.resolve(false);
    var id = SMPC.linkId(u.value), start = f.value.trim() ? SMPC.parseTime(f.value) : 0, key = theKey();
    if (!id) { say(SAY.notYt); return Promise.resolve(false); }
    if (start == null) { say(SAY.from); return Promise.resolve(false); }
    if (!key) { say(SAY.key); return Promise.resolve(false); }
    var mine = ++job, t0 = Date.now(), dur = lk.dur;
    function stale() { return mine !== job || !el; }
    function refuse(line, raw) { if (!stale()) say(line, raw); return false; }
    function tick() { if (!stale()) say('Fetching' + ELL + ' ' + Math.floor((Date.now() - t0) / 1000) + ' s'); }
    dropTake();
    tick();
    var timer = setInterval(tick, 500);
    var a = ask('/smp/yt', { method: 'POST', headers: { 'content-type': 'application/json', 'x-key': key }, body: JSON.stringify({ url: 'https://youtu.be/' + id, start: start, dur: dur }) }, T.fetchMs);
    var p = a.then(function (r) {
      clearInterval(timer);
      if (stale()) return false;
      if (!r) return refuse(SAY.silent);
      if (r.status === 403) { keyRefused(r); return false; }
      keyWorked(key, r.status);
      if (r.status !== 200 || !r.bytes) return refuse((r.json && r.json.error) || SAY.odd, r.json && r.json.raw);
      return decode(r.bytes).then(function (buffer) {
        if (stale()) return false;
        if (!buffer.length) return refuse(SAY.badAudio);
        say('');
        take(buffer, { src: 'link', name: 'yt ' + id.slice(0, 5), url: 'https://youtu.be/' + id + (start ? '?t=' + start : '') });
        return true;
      }, function () { return refuse(SAY.badAudio); });
    }).then(function (ok) {
      if (net.run === p) net.run = net.stop = null;
      busyPaint();
      return ok;
    });
    net.run = p; net.stop = a.stop;
    busyPaint();
    return p;
  }
  addSource('link', 'LINK', function (host) {
    var why = lacks('link');
    if (why) { offLine(host, why); return; }
    var url = field('smp-link-url', 'paste a YouTube link'), from = field('smp-link-from', '0:00');
    var durs = h('div', 'smp-link-for'), go = h('button', 'smp-key solid smp-link-go', 'FETCH'), top = h('div', 'smp-get-row');
    url.inputMode = 'url'; url.value = lk.url; from.value = lk.from; from.inputMode = 'numeric';
    function typed() {
      lk.url = url.value;
      if (SMPC.linkId(url.value)) from.value = lk.from = SMPC.fmtTime(SMPC.linkStart(url.value));   /* the link's own t= is where to start */
    }
    url.addEventListener('input', typed);
    url.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { url.blur(); linkFetch(); } });
    from.addEventListener('input', function () { lk.from = from.value; });
    [30, 60, 90].forEach(function (d) {
      var b = h('button', 'smp-key' + (d === lk.dur ? ' on' : ''), String(d));
      b.addEventListener('click', function () { lk.dur = d; [].forEach.call(durs.children, function (x) { x.classList.toggle('on', x === b); }); });
      durs.appendChild(b);
    });
    go.addEventListener('click', linkFetch);
    add(top, url);
    if (navigator.clipboard && navigator.clipboard.readText) {
      var paste = h('button', 'smp-key smp-link-paste', 'PASTE');
      paste.addEventListener('click', function () {
        navigator.clipboard.readText().then(function (t) { url.value = String(t || '').trim().slice(0, 300); typed(); say(''); }, function () { say(SAY.paste); });
      });
      add(top, paste);
    }
    add(host, h('div', 'smp-keyslot'), top,
      add(h('div', 'smp-get-row'), h('span', 'smp-get-lab', 'FROM'), from, h('span', 'smp-get-lab', 'FOR'), durs, h('span', 'smp-get-lab', 's'), h('span', 'smp-sp'), go));
    keyPaint(); busyPaint();
  });

  /* ═══ FREESOUND ═══
     Search, tap a row to hear its preview, USE to make a take of it. The preview plays through an
     audio element straight from Freesound; USE downloads that same preview and decodes it, and the
     take remembers who made the sound and under which licence. */
  var fsq = { q: '', page: 0, next: false, rows: [], run: null, stop: null };
  var fsAudio = null, fsOn = -1;
  function fsRow(i) { return el ? el.src.querySelector('.smp-fs-row[data-i="' + i + '"]') : null; }
  function fsMark(i, on) {
    var r = fsRow(i);
    if (!r) return;
    r.classList.toggle('on', on);
    r.firstChild.textContent = String.fromCharCode(on ? 0x25A0 : 0x25B6);
  }
  function fsStop() {
    var was = fsOn;
    fsOn = -1;
    if (fsAudio) { try { fsAudio.pause(); } catch (e) {} }
    if (was >= 0) fsMark(was, false);
  }
  function fsPlay(i) {
    var r = fsq.rows[i];
    if (!r) return;
    if (fsOn === i) { fsStop(); return; }
    fsStop();
    if (!fsAudio) {
      fsAudio = new Audio();
      fsAudio.preload = 'none';
      fsAudio.addEventListener('ended', fsStop);
      fsAudio.addEventListener('error', function () { if (fsOn >= 0) { fsStop(); say(SAY.noPreview); } });
    }
    say('');
    fsOn = i; fsMark(i, true);
    fsAudio.src = r.preview;
    var pl;
    try { pl = fsAudio.play(); } catch (e) { fsStop(); say(SAY.noPreview); return; }
    if (pl && pl.then) pl.then(null, function () { if (fsOn === i) { fsStop(); say(SAY.noPreview); } });
  }
  function fsUse(i) {
    var r = fsq.rows[i];
    if (net.run) return net.run;
    if (!el || !r || target < 0) return Promise.resolve(false);
    var mine = ++job;
    function stale() { return mine !== job || !el; }
    function refuse() { if (!stale()) say(SAY.fsGet); return false; }
    fsStop(); dropTake();
    say('Getting the sound' + ELL);
    var meta = { src: 'freesound', name: r.name.replace(/\.[^.]*$/, '').slice(0, 12), author: r.author, licence: r.licence, url: r.url };
    var bpm = SMPC.nameBpm(r.name) || r.bpm;                    /* what its maker wrote, before what Freesound's own ear made of it */
    if (bpm) meta.bpm = bpm;
    var a = ask(r.preview, {}, T.useMs), p = a.then(function (res) {
      if (stale()) return false;
      if (!res || res.status !== 200 || !res.bytes) return refuse();
      return decode(res.bytes).then(function (buffer) {
        if (stale()) return false;
        if (!buffer.length) return refuse();
        say('');
        take(buffer, meta);
        return true;
      }, refuse);
    }).then(function (ok) {
      if (net.run === p) net.run = net.stop = null;
      busyPaint();
      return ok;
    });
    net.run = p; net.stop = a.stop;
    busyPaint();
    return p;
  }
  /* What the server sent, as this sheet shows it: text is cut to size and a link is kept only if it is https. */
  function fsTidy(x) {
    x = x || {};
    function txt(v, n) { return String(v == null ? '' : v).slice(0, n); }
    function https(v) { v = txt(v, 300); return v.indexOf('https://') === 0 ? v : ''; }
    return { name: txt(x.name, 80), author: txt(x.author, 40), licence: txt(x.licence, 40), dur: +x.dur > 0 ? +x.dur : 0, preview: txt(x.preview, 300), url: https(x.url), bpm: +x.bpm > 0 ? Math.round(+x.bpm) : null };
  }
  function fsPaint() {
    var list = el && el.src.querySelector('.smp-fs-list'), go = el && el.src.querySelector('.smp-fs-go');
    if (!list) return;
    var top = list.scrollTop;
    go.disabled = !!fsq.run;
    list.textContent = '';
    fsq.rows.forEach(function (r, i) {
      var row = h('div', 'smp-fs-row' + (i === fsOn ? ' on' : '')), use = h('button', 'smp-key smp-fs-use', 'USE');
      row.dataset.i = i;
      add(row, h('span', 'smp-fs-pl', String.fromCharCode(i === fsOn ? 0x25A0 : 0x25B6)),
        add(h('div', 'smp-fs-txt'), h('span', 'smp-fs-name', r.name),
          add(h('span', 'smp-fs-by'), h('b', '', SMPC.fmtTime(r.dur)), h('b', '', r.licence), h('i', '', r.author))),
        use);
      row.addEventListener('click', function () { fsPlay(i); });
      use.addEventListener('click', function (ev) { ev.stopPropagation(); fsUse(i); });
      list.appendChild(row);
    });
    if (fsq.next) {
      var more = h('button', 'smp-key smp-fs-more', 'MORE');
      more.disabled = !!fsq.run;
      more.addEventListener('click', function () { fsSearch(fsq.q, fsq.page + 1); });
      list.appendChild(more);
    }
    list.scrollTop = top;
    busyPaint();
  }
  function fsSearch(q, page) {
    if (fsq.run) return fsq.run;
    if (!el) return Promise.resolve(false);
    q = String(q == null ? '' : q).trim().slice(0, 100);
    page = page > 1 ? Math.floor(page) : 1;
    var key = theKey(), box = el.src.querySelector('.smp-fs-q');
    if (!q) { say(SAY.noQuery); return Promise.resolve(false); }
    if (!key) { say(SAY.key); return Promise.resolve(false); }
    if (box && page === 1) box.value = q;
    fsStop();
    say('Searching' + ELL);
    var a = ask('/smp/fs?q=' + encodeURIComponent(q) + '&page=' + page, { headers: { 'x-key': key } }, T.searchMs);
    var p = a.then(function (r) {
      if (fsq.run !== p) return false;                         /* the sheet was closed meanwhile */
      fsq.run = fsq.stop = null;
      if (!el) return false;
      var ok = false;
      if (!r) say(SAY.silent);
      else if (r.status === 403) keyRefused(r);
      else {
        keyWorked(key, r.status);
        if (r.status !== 200 || !r.json || !Array.isArray(r.json.results)) say((r.json && r.json.error) || SAY.odd, r.json && r.json.raw);
        else {
          ok = true;
          fsq.q = q; fsq.page = page; fsq.next = !!r.json.next;
          fsq.rows = (page > 1 ? fsq.rows : []).concat(r.json.results.map(fsTidy).filter(function (x) { return x.preview; }));
          say(fsq.rows.length ? '' : SAY.none);
        }
      }
      fsPaint();
      return ok;
    });
    fsq.run = p; fsq.stop = a.stop;
    fsPaint();
    return p;
  }
  addSource('freesound', 'FREESOUND', function (host) {
    var why = lacks('freesound');
    if (why) { offLine(host, why); return; }
    var q = field('smp-fs-q', 'search Freesound'), go = h('button', 'smp-key solid smp-fs-go', 'SEARCH');
    host.classList.add('smp-fs-host');
    q.value = fsq.q; q.setAttribute('enterkeyhint', 'search');
    q.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { q.blur(); fsSearch(q.value, 1); } });
    go.addEventListener('click', function () { fsSearch(q.value, 1); });
    add(host, h('div', 'smp-keyslot'), add(h('div', 'smp-get-row'), q, go), h('div', 'smp-fs-list'));
    keyPaint(); fsPaint();
  });

  addSource('file', 'FILE', function (host) {
    var input = h('input'), pick = h('label', 'smp-key smp-get-pick', 'CHOOSE A FILE');
    input.type = 'file'; input.accept = 'audio/*,video/mp4,.m4a,.mp4,.wav,.mp3';
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      input.value = '';                                          /* so the same file can be chosen twice */
      if (f) fromFile(f);
    });
    add(host, add(h('div', 'smp-get-row'), add(pick, input), h('span', 'smp-get-lab', 'MP4, M4A, MP3 or WAV, up to 5 min')));
  });

  return {
    open: open, close: close, take: take, fromFile: fromFile, addSource: addSource, say: say,
    mic: { start: micStart, stop: micStop, get stream() { return mic.stream; } },
    T: T,
    link: { fetch: linkFetch },
    fs: { search: fsSearch, use: fsUse, get audio() { return fsAudio; }, get rows() { return fsq.rows; } },
    get info() { return info; },
    sources: sources,
    get target() { return target; },
    get msg() { return msg; },
    get takeBuffer() { return tk ? tk.buffer : null; },
    get takeMeta() { return tk ? tk.meta : null; },
    get takeOnsets() { return tk ? tk.onsets : null; }
  };
})();
