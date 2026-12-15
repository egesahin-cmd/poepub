/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, getting a sound: the GET sheet, the take, and the sources MIC,
   INSIDE (the instrument's own sound, recorded while it is played) and FILE.

   Every source (the mic, the app's own output, a file, later a link, Freesound)
   ends the same way: it hands over one decoded sound, the TAKE. The take is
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
    micFail: 'The microphone could not be opened'
  };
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

  function say(text) { msg = text || ''; if (el) el.note.textContent = msg; }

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
      b.addEventListener('click', function () { if (micOn()) return; say(''); showSource(s.key); });   /* a running MIC take is not left behind unseen */
      el.srcs.appendChild(b);
    });
    el.src = h('div', 'smp-get-src');
    el.note = h('div', 'smp-get-note');
    el.take = h('div', 'smp-take-slot');
    el.sheet = add(h('div', 'smp-get'), add(h('div', 'smp-get-head'), el.title, el.x), el.srcs, el.src, el.note, el.take);
    add(root, el.shade, el.sheet);
    el.x.addEventListener('click', close);
    /* a touch beside the sheet must not reach the pads under it, and must not close it either:
       a take is easy to lose and slow to get back */
    el.shade.addEventListener('pointerdown', function (ev) { ev.preventDefault(); });
  }
  function title() {
    if (!el) return;
    el.title.textContent = 'GET A SOUND FOR PAD ' + two(target + 1);
    if (tk) tk.saveKey.textContent = (SMP.buffers[target] ? 'REPLACE PAD ' : 'SAVE TO PAD ') + two(target + 1);
  }
  function open(pad, src) {
    if (!(pad >= 0 && pad < SMPC.PADS) || !document.getElementById('modSampler')) return;
    target = pad;
    if (!el) { build(); say(''); showSource(src || SMP.state.src); }
    else if (src) showSource(src);
    title();
  }
  function close() {
    job++;
    if (micOn() || mic.asking) { mic.drop = true; mic.asking = false; if (micOn()) SMP.rec.stop(); }   /* closed while recording: nothing is kept */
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
    var data = buffer.getChannelData(0), tp = SMPC.trimPoints(data, buffer.sampleRate);
    if (!(tp.e - tp.s >= 0.01)) tp = { s: 0, e: buffer.duration };
    var screen = h('div', 'smp-screen'), body = h('div', 'smp-body'), foot = h('div', 'smp-sfoot'), left = h('span'), right = h('span');
    var play = h('button', 'smp-key smp-take-play'), zoom = h('button', 'smp-key smp-take-zoom', 'ZOOM');
    var saveKey = h('button', 'smp-key solid smp-take-save'), done = h('button', 'smp-key smp-take-done', 'DONE');
    add(el.take, add(h('div', 'smp-take'),
      add(screen, body, add(foot, left, right)),
      add(h('div', 'smp-get-row'), play, zoom, h('span', 'smp-sp'), saveKey, done)));
    function footer(s, e) { left.textContent = secs(e - s) + ' s selected'; right.textContent = clock(s) + ' to ' + clock(e); }
    var t = { buffer: buffer, meta: meta || {}, saveKey: saveKey, stop: null, wave: null };
    t.wave = SMPUI.wave(body, { buffer: buffer, s: tp.s, e: tp.e, oninput: footer });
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
  }

  /* S..E of the take as a sound of its own, at the take's sample rate. */
  function cut(buffer, s, e) {
    var sr = buffer.sampleRate, i0 = Math.max(0, Math.round(s * sr)), i1 = Math.min(buffer.length, Math.round(e * sr));
    var out = new AudioBuffer({ length: Math.max(1, i1 - i0), numberOfChannels: buffer.numberOfChannels, sampleRate: sr });
    for (var c = 0; c < buffer.numberOfChannels; c++) out.getChannelData(c).set(buffer.getChannelData(c).subarray(i0, i1));
    return out;
  }
  function nextEmpty(from) {
    for (var k = 1; k <= SMPC.PADS; k++) { var i = (from + k) % SMPC.PADS; if (!SMP.buffers[i]) return i; }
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
        take(buffer, { name: String(file.name || '').replace(/\.[^.]*$/, '').slice(0, 12), src: 'file' });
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
  /* A recording has ended: show what it caught, for the pad it was asked for. One started without
     a pad (not from this sheet) aims where the strip's GET key would. */
  SMP.rec.onState(function (st) {
    if (st.active || !('take' in st)) return;
    if (st.was === 'mic') { micRelease(); if (mic.drop) { mic.drop = false; return; } }
    if (typeof SMPUI !== 'undefined') SMPUI.mount();           /* it may have ended before the tab was ever opened */
    var sel = SMP.state.sel, pad = st.pad >= 0 ? st.pad : (!SMP.buffers[sel] ? sel : nextEmpty(sel));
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
    sources: sources,
    get target() { return target; },
    get msg() { return msg; },
    get takeBuffer() { return tk ? tk.buffer : null; },
    get takeMeta() { return tk ? tk.meta : null; }
  };
})();
