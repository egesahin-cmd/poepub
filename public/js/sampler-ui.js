/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, the tab: strip, blue screen, page row, mode keys, 4x4 pads,
   and the menu behind the three dots.
   A screen over the engine (SMP) and the pure core (SMPC); it holds no sound
   and no saved state of its own.

   Loaded as a CLASSIC script, only where the sampler is switched on, and
   mounted by switchTab('sampler') the first time the tab is opened.
   Spec: docs/superpowers/specs/2026-12-14-sampler-design.md (sections 5, 6, 8)
   ═══════════════════════════════════════════════════════════════════════════ */
var SMPUI = (function () {
  'use strict';
  var PAGE_NAME = { wave: 'WAVE', pad: 'PAD', time: 'TIME', env: 'ENV', bus: 'BUS', ratio: 'RATIO' };
  var MODES = [['hold', 'HOLD'], ['loop', 'LOOP'], ['rev', 'REV'], ['warp', 'WARP']];
  var DOTS = String.fromCharCode(0x2026);
  var BUS_PAGES = { bus: 'bus', ratio: 'ratio filter' };   /* pages about the whole sampler, not the selected pad: their head line */
  var INK = '#ede7d4';
  var FULL = 'Memory is full. Clear a pad first';
  var FROM = { file: 'file', mic: 'microphone', inside: 'this app', link: 'link', freesound: 'Freesound' };
  var root = null, mounted = false, el = {};
  var built = '', pageApi = null;            /* which page is on the screen, for which pad and sound */
  var knobs = {};                            /* page name -> its knobs by pad field, while that page is on the screen */
  var copyFrom = null;                       /* COPY TO: the pad being copied, while the next tap picks where it goes */
  var menu = null, noteT = 0;

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function add(parent) { for (var i = 1; i < arguments.length; i++) parent.appendChild(arguments[i]); return parent; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  /* 0:02.41 */
  function clock(sec) { var m = Math.floor(sec / 60), r = sec - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(2); }
  function secs(sec) { return (sec < 10 ? sec.toFixed(2) : sec.toFixed(1)) + ' s'; }
  function st() { return SMP.state; }
  /* read-outs: 250 ms / 1.2 s, +7 / -3, 1.2k / 300 */
  function ms(x) { return x < 1000 ? Math.round(x) + ' ms' : (x / 1000).toFixed(1) + ' s'; }
  function signed(v) { return v > 0 ? '+' + v : String(v); }
  /* a pad's tempo: 92.0 bpm, 8 beats / 92.0 bpm / no tempo / ... while it is being listened to */
  function bpmText(i) { var p = st().pads[i]; return p.bpm != null ? p.bpm.toFixed(1) : SMP.listening(i) ? DOTS : 'no tempo'; }
  function beatsText(p) { return p.bpm != null && p.beats ? p.beats + (p.beats === 1 ? ' beat' : ' beats') : ''; }
  function tempoText(i) { var p = st().pads[i], b = beatsText(p); return bpmText(i) + (p.bpm != null ? ' bpm' : '') + (b ? ', ' + b : ''); }
  function hz(f) { return f >= 1000 ? (f / 1000).toFixed(1) + 'k' : String(Math.round(f)); }
  /* One line over the bottom of the screen, gone again by itself. */
  function note(text, stay) {
    if (!el.note) return;
    el.note.textContent = text; el.note.hidden = false;
    clearTimeout(noteT);
    noteT = setTimeout(function () { el.note.hidden = true; el.note.textContent = ''; }, stay || 2600);
  }

  /* A browser starts audio only from a touch. Opening the tab is one, so the context is running
     before the first pad is hit (a hit that had to wake it would sound late). */
  function wake() {
    try { var c = getAC(); if (c.state !== 'running' && c.state !== 'closed') c.resume().catch(function () {}); } catch (e) {}
  }

  /* ═══ the waveform with its S and E handles (WAVE page, and the take view in GET) ═══
     opt: { buffer, s, e, onsets, oninput(s, e), onchange(which, seconds) }
     The whole picture is the touch target: a touch takes the nearer handle and moves it by the
     distance dragged, so a handle never jumps to the finger. When the two handles sit on top of
     each other the direction of the drag decides (left pulls S, right pulls E), so a closed
     region can always be pulled open. On release a handle snaps to a zero crossing within 5 ms,
     except at the very start or end of the sound. */
  function wave(host, opt) {
    var box = h('div', 'smp-wave'), cv = h('canvas'), hs = h('div', 'smp-hs', 'S'), he = h('div', 'smp-he', 'E');
    add(host, add(box, cv, hs, he));
    var buf = opt.buffer, data = buf.getChannelData(0), sr = buf.sampleRate, dur = buf.duration;
    var s = opt.s, e = opt.e, v0 = 0, v1 = dur, zoomed = false, W = 0, H = 0, pk = null, pkKey = '', drag = null;
    var g = cv.getContext('2d');

    function x(t) { return (t - v0) / (v1 - v0) * W; }
    function peaks() {
      var cols = Math.max(1, Math.floor(W / 2)), key = v0 + ':' + v1 + ':' + cols;
      if (key !== pkKey) {
        var i0 = clamp(Math.floor(v0 * sr), 0, data.length), i1 = clamp(Math.ceil(v1 * sr), i0, data.length);
        pk = SMPC.peaks(data.subarray(i0, i1), cols); pkKey = key;
      }
      return pk;
    }
    function draw() {
      if (!W || !H) return;
      var p = peaks(), cols = p.length / 2, xs = x(s), xe = x(e), mid = H / 2, c, px, y0, y1;
      g.clearRect(0, 0, W, H);
      g.fillStyle = INK; g.globalAlpha = 0.10; g.fillRect(xs, 0, Math.max(0, xe - xs), H);
      g.strokeStyle = INK; g.lineWidth = 1.3;
      for (var pass = 0; pass < 2; pass++) {                 /* outside S..E dim, inside bright */
        g.globalAlpha = pass ? 1 : 0.32; g.beginPath();
        for (c = 0; c < cols; c++) {
          px = (c + 0.5) * W / cols;
          if ((px >= xs && px <= xe) !== !!pass) continue;
          y0 = mid - p[c * 2 + 1] * H * 0.48; y1 = mid - p[c * 2] * H * 0.48;
          if (y1 - y0 < 1) { y0 = mid - 0.5; y1 = mid + 0.5; }
          g.moveTo(px, y0); g.lineTo(px, y1);
        }
        g.stroke();
      }
      g.globalAlpha = 0.8; g.lineWidth = 1; g.beginPath();   /* where hits begin */
      (opt.onsets || []).forEach(function (t) { var ox = x(t); if (ox > xs + 1 && ox < xe - 1) { g.moveTo(ox, 0); g.lineTo(ox, 5); } });
      g.stroke();
      g.globalAlpha = 1; g.lineWidth = 1.5; g.beginPath();
      g.moveTo(xs, 0); g.lineTo(xs, H); g.moveTo(xe, 0); g.lineTo(xe, H); g.stroke();
      /* the flags stay inside the picture even when the region is at an edge or closed */
      hs.style.left = clamp(xs, 0, W - 13) + 'px'; he.style.left = clamp(xe - 13, 0, W - 13) + 'px';
    }
    function size() {
      var w = box.clientWidth, hh = box.clientHeight, dpr = window.devicePixelRatio || 1;
      if (!w || !hh || (w === W && hh === H)) return;
      W = w; H = hh;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    }
    function view() {
      if (zoomed) { var m = Math.max(0.005, (e - s) * 0.1); v0 = Math.max(0, s - m); v1 = Math.min(dur, e + m); }
      else { v0 = 0; v1 = dur; }
      draw();
    }
    function move(which, t) {
      if (which === 's') s = clamp(t, Math.max(0, v0), e - 0.01); else e = clamp(t, s + 0.01, Math.min(dur, v1));
      draw();
      if (opt.oninput) opt.oninput(s, e);
    }
    box.addEventListener('pointerdown', function (ev) {
      if (drag) return;
      ev.preventDefault();
      var px = ev.clientX - box.getBoundingClientRect().left, xs = x(s), xe = x(e);
      /* the flags are 13 px wide and sit inside the region: their centres are what a finger aims at */
      var which = xe - xs < 26 ? null : Math.abs(px - (xs + 6.5)) <= Math.abs(px - (xe - 6.5)) ? 's' : 'e';
      drag = { id: ev.pointerId, which: which, x0: ev.clientX, t0: which === 'e' ? e : s };
      try { box.setPointerCapture(ev.pointerId); } catch (er) {}
    });
    box.addEventListener('pointermove', function (ev) {
      if (!drag || ev.pointerId !== drag.id || !W) return;
      var dx = ev.clientX - drag.x0;
      if (!drag.which) {
        if (Math.abs(dx) < 2) return;
        drag.which = dx < 0 ? 's' : 'e'; drag.t0 = dx < 0 ? s : e;
      }
      move(drag.which, drag.t0 + dx / W * (v1 - v0));
    });
    function up(ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      var which = drag.which, t = which === 's' ? s : e, edge = 1.5 / sr;
      drag = null;
      if (!which) return;                                    /* a touch that never moved */
      if (t <= edge) t = 0;
      else if (t >= dur - edge) t = dur;
      else t = SMPC.snapZero(data, Math.round(t * sr), Math.round(0.005 * sr)) / sr;
      if (which === 's') s = clamp(t, 0, e - 0.01); else e = clamp(t, s + 0.01, dur);
      draw();
      if (opt.onchange) opt.onchange(which, which === 's' ? s : e);
    }
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    var ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(size) : null;
    if (ro) ro.observe(box);
    size();
    return {
      el: box,
      set: function (ns, ne) { if (drag) return; s = ns; e = ne; draw(); },
      zoom: function (on) { zoomed = !!on; view(); },
      get zoomed() { return zoomed; },
      get s() { return s; }, get e() { return e; },
      setOnsets: function (a) { opt.onsets = a; draw(); },
      destroy: function () { if (ro) ro.disconnect(); }
    };
  }

  /* A pad's own little waveform: S..E as 26 bars, drawn in the pad's ink so it turns with the light. */
  function thumb(buf, s, e) {
    var data = buf.getChannelData(0), sr = buf.sampleRate, n = 26;
    var i0 = clamp(Math.floor(s * sr), 0, data.length), i1 = clamp(Math.ceil(e * sr), i0, data.length);
    var p = SMPC.peaks(data.subarray(i0, i1), n), d = '', top = 0, c, a;
    for (c = 0; c < n; c++) top = Math.max(top, -p[c * 2], p[c * 2 + 1]);
    for (c = 0; c < n; c++) {
      a = Math.max(-p[c * 2], p[c * 2 + 1]) / (top || 1) * 14.4;
      if (a < 0.6) a = 0.6;
      d += 'M' + ((c + 0.5) * 60 / n).toFixed(1) + ' ' + (15 - a).toFixed(1) + 'V' + (15 + a).toFixed(1);
    }
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 60 30'); svg.setAttribute('preserveAspectRatio', 'none');
    path.setAttribute('d', d); svg.appendChild(path);
    return svg;
  }

  /* ═══ build ═══ */
  function build() {
    root.textContent = '';
    /* strip */
    el.stop = add(h('button', 'smp-stop'), h('i')); el.stop.setAttribute('aria-label', 'Stop all');
    /* the master tempo: TRACKER's own number, set from here as well */
    var dn = h('button', 'smp-bpm-k smp-bpm-dn', String.fromCharCode(0x2212)), up = h('button', 'smp-bpm-k smp-bpm-up', '+'), bpm = h('span', 'smp-bpm-n');
    function tempo(v) { TF.setBpm(v); render(); }
    bpm.id = 'smpMaster'; bpm.onclick = function () { tapNum('smpMaster', 40, 240, tempo, true); };
    dn.setAttribute('aria-label', 'Slower'); up.setAttribute('aria-label', 'Faster');
    dn.addEventListener('click', function () { tempo(TF.state.bpm - 1); }); up.addEventListener('click', function () { tempo(TF.state.bpm + 1); });
    el.get = h('button', 'smp-key smp-getkey', 'GET');
    el.dots = h('button', 'smp-dots', String.fromCharCode(183, 183, 183)); el.dots.setAttribute('aria-label', 'More');
    add(root, add(h('div', 'smp-strip'), el.stop, dn, add(h('div', 'smp-bpm'), bpm, h('small', '', 'BPM')), up, h('span', 'smp-sp'), el.get, el.dots));
    /* screen */
    el.num = h('span', 'smp-num'); el.name = h('span', 'smp-big'); el.tools = h('span', 'smp-tools');
    el.body = h('div', 'smp-body'); el.foot = h('div', 'smp-sfoot');
    el.note = h('div', 'smp-note'); el.note.hidden = true;
    el.screen = add(h('div', 'smp-screen'), add(h('div', 'smp-srow'), add(h('span', 'smp-who'), el.num, el.name), el.tools), el.body, el.foot, el.note);
    add(root, el.screen);
    /* page row */
    el.pages = h('div', 'smp-pages');
    SMPC.PAGES.forEach(function (p) {
      var b = h('button', 'smp-pg', PAGE_NAME[p]);
      b.dataset.p = p;
      b.addEventListener('click', function () { page(p); });
      el.pages.appendChild(b);
    });
    add(root, el.pages);
    /* mode keys */
    el.modes = h('div', 'smp-modes'); el.mode = {};
    MODES.forEach(function (m) {
      var b = h('button', 'smp-key smp-mode', m[1]);
      b.dataset.k = m[0]; el.mode[m[0]] = b;
      if (m[0] === 'warp') el.modes.appendChild(h('span', 'smp-sp'));
      el.modes.appendChild(b);
      b.addEventListener('click', function () { flip(m[0]); });
    });
    add(root, el.modes);
    /* pads: rows are built top to bottom, so the top row is 13..16 and the bottom row 01..04 */
    el.grid = h('div', 'smp-grid'); el.pad = []; el.padKey = [];
    for (var r = 3; r >= 0; r--) for (var c = 0; c < 4; c++) {
      var i = r * 4 + c, b = h('button', 'smp-pad');
      b.dataset.i = i;
      add(b, h('span', 'smp-pn', two(i + 1)), h('span', 'smp-pt'), h('span', 'smp-pm'));
      el.pad[i] = b; el.padKey[i] = ''; el.grid.appendChild(b);
      touchPad(b, i);
    }
    add(root, add(h('div', 'smp-pads'), el.grid));

    el.stop.addEventListener('pointerdown', function (ev) { ev.preventDefault(); SMP.stopAll(); });
    el.get.addEventListener('click', function () {
      if (SMP.rec.active) { SMP.rec.stop(); return; }           /* it reads STOP then */
      if (typeof SMPGET === 'undefined') return;
      copyFrom = null; SMPGET.open(getTarget()); render();
    });
    el.dots.addEventListener('click', openMenu);
  }

  /* HOLD, LOOP, REV or WARP of the selected pad. */
  function flip(k) {
    var s = st(), i = s.sel, on = !s.pads[i][k], r;
    if (!SMP.buffers[i]) return;
    r = SMP.set(i, k, on);
    if (r && r.ok === false) note(FULL);                     /* REV keeps a reversed copy; there was no room for it */
    else if (k === 'warp' && on && s.pads[i].bpm == null && !SMP.listening(i)) note('No tempo found. Type one on the TIME page');
  }

  /* Pads answer the moment they are touched, several at once. A filled pad plays and becomes the
     selected one. An empty pad opens GET on the finished tap (its click), never on touch-down or
     lift: the sheet rises under the finger, and a sheet that is already there when the browser
     works out what was tapped takes the tap for one of its own keys. */
  function touchPad(b, i) {
    var held = null;
    b.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      if (held !== null) return;
      held = ev.pointerId;
      try { b.setPointerCapture(ev.pointerId); } catch (er) {}
      if (copyFrom !== null || !SMP.buffers[i]) return;      /* while a copy is looking for its pad, pads do not play */
      SMP.play(i);
      select(i);
    });
    function up(ev) {
      if (ev.pointerId !== held) return;
      held = null;
      if (SMP.buffers[i]) SMP.release(i);
    }
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('click', function () {
      if (copyFrom !== null) { copyTo(i); return; }
      if (SMP.unread.indexOf(i) >= 0) { tryAgain(i); return; }
      if (!SMP.taken(i) && typeof SMPGET !== 'undefined') SMPGET.open(i);
    });
    b.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
  }
  /* Its sound is stored but could not be read: once more. */
  function tryAgain(i) {
    select(i);
    SMP.reread(i).then(function (ok) {
      note(ok ? 'Pad ' + two(i + 1) + ' is back' : SMP.taken(i) ? 'Pad ' + two(i + 1) + ' could not be read. Its sound is still stored' : lost([i]), 5000);
    });
  }
  function lost(list) { return (list.length === 1 ? 'pad ' : 'pads ') + list.map(function (i) { return two(i + 1); }).join(', ') + (list.length === 1 ? ' lost its sound' : ' lost their sound'); }
  /* COPY TO, second half: the tapped pad takes the copy if it is empty. A full pad is never
     replaced this way (CLEAR it first); a tap on the pad being copied calls it off. */
  function copyTo(i) {
    var from = copyFrom;
    if (i !== from && SMP.taken(i)) { note('Pad ' + two(i + 1) + ' is full. Clear it first'); return; }
    copyFrom = null;
    if (i === from || !SMP.buffers[from]) { render(); return; }
    st().sel = i;
    SMP.copyPad(from, i);
    note('Copied to pad ' + two(i + 1));
  }
  /* The pad the strip's GET key fills: the selected one if it is empty, else the first empty one,
     else the selected one (to replace it). */
  function getTarget() {
    var s = st();
    if (!SMP.taken(s.sel)) return s.sel;
    for (var i = 0; i < SMPC.PADS; i++) if (!SMP.taken(i)) return i;
    return s.sel;
  }

  /* Screen height and pad size follow the room there is (SMPC.layout). */
  function layout() {
    if (!root) return;
    var tabs = document.querySelector('.tabs'), content = document.querySelector('.content'), app = document.getElementById('app');
    var tabH = tabs ? tabs.offsetHeight : 46;
    var L = SMPC.layout(app.clientWidth, content.clientHeight + tabH, tabH);
    root.style.setProperty('--smp-screen', L.screen + 'px');
    root.style.setProperty('--smp-pad', L.pad + 'px');
  }

  /* ═══ the screen's pages ═══
     A page is built once for a pad and its sound, then only updated in place: a rebuild in the
     middle of a drag would pull the control out from under the finger. */
  var PAGES = {
    wave: function (pad, p, buf) {
      var zoom = h('button', 'smp-skey smp-zoom', 'ZOOM'), left = h('span'), len = h('span'), right = h('span');
      el.tools.appendChild(zoom);
      add(el.foot, left, len, right);
      function foot(s, e) { left.textContent = tempoText(pad); len.textContent = secs(e - s); right.textContent = clock(s) + ' to ' + clock(e); }
      var hits = SMP.onsets[pad], w = wave(el.body, { buffer: buf, s: p.s, e: p.e, onsets: hits, oninput: foot, onchange: function (which, t) { SMP.set(pad, which, t); } });
      zoom.addEventListener('click', function () { w.zoom(!w.zoomed); zoom.classList.toggle('on', w.zoomed); });
      foot(p.s, p.e);
      return { update: function (q) {
        w.set(q.s, q.e); foot(q.s, q.e);
        if (SMP.onsets[pad] !== hits) { hits = SMP.onsets[pad]; w.setOnsets(hits); }   /* they arrive a moment after the sound */
      }, destroy: w.destroy };
    },
    pad: knobPage('pad', [
      { key: 'vol', name: 'VOL', min: 0, max: 100, fmt: String },
      { key: 'pitch', name: 'PITCH', min: -24, max: 24, bip: true, fmt: signed },
      { key: 'fine', name: 'FINE', min: -50, max: 50, bip: true, fmt: signed },
      { key: 'tone', name: 'TONE', min: -100, max: 100, bip: true,
        fmt: function (v) { return v === 0 ? 'flat' : v < 0 ? 'lp ' + hz(SMPC.tone(v).lp) : 'hp ' + hz(SMPC.tone(v).hp); } }
    ]),
    /* How the pad keeps time: WARP and its tempo above, FIT and SPEED below. */
    time: function (pad, p) {
      var warp = h('button', 'smp-skey smp-time-warp', 'WARP'), num = h('span', 'smp-time-bpm'), unit = h('small', '', 'BPM'), beats = h('span', 'smp-cap smp-time-beats');
      var half = h('button', 'smp-skey smp-time-half', String.fromCharCode(247) + '2'), dbl = h('button', 'smp-skey smp-time-dbl', String.fromCharCode(215) + '2');
      var seg = h('span', 'smp-seg'), speed = h('div', 'smp-time-speed'), cap = h('span', 'smp-time-lab', 'SPEED'), why = h('span', 'smp-time-why'), fits = [['tape', 'TAPE'], ['beats', 'BEATS'], ['smooth', 'SMOOTH']].map(function (f) {
        var b = h('button', 'smp-skey smp-fit', f[1]);
        b.dataset.k = f[0]; seg.appendChild(b);
        b.addEventListener('click', function () { var r = SMP.set(pad, 'fit', f[0]); if (r && r.ok === false) note(FULL); });   /* SMOOTH keeps a stretched copy */
        return b;
      }), sm = fits[2], could = SMP.smooth.ready;
      num.id = 'smpPadBpm';
      /* opened and left as it was: the tempo heard is finer than the one decimal shown, and stays */
      function type(v) { var b = st().pads[pad].bpm; if (b == null || v.toFixed(1) !== b.toFixed(1)) SMP.setBpm(pad, v); render(); }
      num.onclick = function () { tapNum('smpPadBpm', 20, 999, type, false, 1); };
      warp.addEventListener('click', function () { flip('warp'); });
      half.addEventListener('click', function () { SMP.setBpm(pad, st().pads[pad].bpm / 2); });
      dbl.addEventListener('click', function () { SMP.setBpm(pad, st().pads[pad].bpm * 2); });
      add(speed, add(h('span', 'smp-cap'), cap, why));
      var k = FX.knob(speed, { value: p.speed, min: 50, max: 200, readout: 'always', cls: 'smk',
        onchange: function (v) { if (v !== st().pads[pad].speed) SMP.set(pad, 'speed', v); } });
      add(el.body, add(h('div', 'smp-time'), add(h('div', 'smp-tline'), warp, num, unit, half, dbl, h('span', 'smp-sp'), beats), add(h('div', 'smp-tline'), seg, h('span', 'smp-sp'), speed)));
      knobs.time = { speed: k };
      function paint() {
        var q = st().pads[pad], n = document.getElementById('smpPadBpm'), has = q.bpm != null, off = has ? SMPC.tapeRate(TF.state.bpm, q.bpm) : 1;
        if (n) { n.textContent = bpmText(pad); n.classList.toggle('none', !has); }      /* not there while it is being typed */
        unit.hidden = !has; beats.textContent = beatsText(q).toUpperCase();
        warp.classList.toggle('on', q.warp);
        half.classList.toggle('smp-idle', !has || q.bpm < 40); dbl.classList.toggle('smp-idle', !has || q.bpm > 499.5);
        half.classList.toggle('hint', off < SMPC.T.hintLo); dbl.classList.toggle('hint', off > SMPC.T.hintHi);   /* the one that brings it nearer the master */
        /* SMOOTH: … while its copy is on the way. Where it cannot run there is no such key, and the pad plays as BEATS. */
        var can = SMP.smooth.ready, fit = q.fit === 'smooth' && !can ? 'beats' : q.fit;
        if (!can && sm.parentNode) seg.removeChild(sm); else if (can && !sm.parentNode) seg.appendChild(sm);
        if (could && !can) note('SMOOTH does not run here. The pad plays as BEATS');
        could = can;
        sm.textContent = SMP.smooth.busy(pad) ? DOTS : 'SMOOTH';
        fits.forEach(function (b) { b.classList.toggle('on', b.dataset.k === fit); });
        cap.textContent = SMP.smooth.full(pad) ? 'MEMORY FULL' : 'SPEED';               /* no room for the copy: as BEATS too, until there is */
        var dead = q.warp ? (has ? 'tempo sets it' : 'no tempo: as recorded') : q.fit === 'tape' ? 'tape: pitch sets it' : '';
        speed.classList.toggle('dim', !!dead); why.textContent = dead || q.speed + ' %';
        k.set(q.speed);
      }
      paint();
      return { update: paint, destroy: function () { delete knobs.time; } };
    },
    env: knobPage('env', [
      { key: 'att', name: 'ATTACK', min: 0, max: 100, fmt: function (v) { return ms(SMPC.attMs(v)); } },
      /* One knob, two jobs. A one-shot fades out over it (FULL: it does not). With HOLD on it is what
         the sound does after the finger lifts, and at the top of its travel that is nothing at all:
         the sound stops with the finger. A loop that is not held has no end for it to shape. */
      { key: 'dec', name: function (q) { return q.hold ? 'RELEASE' : 'DECAY'; }, min: 0, max: 100,
        fmt: function (v, q) { return v >= 100 ? (q.hold ? 'off' : 'full') : ms(SMPC.decMs(v)); },
        dead: function (q) { return q.loop && !q.hold; } },
      { key: 'bend', name: 'BEND', min: -24, max: 24, bip: true, fmt: signed },
      { key: 'bendT', name: 'BEND TIME', min: 0, max: 100, fmt: function (v) { return ms(SMPC.bendMs(v)); } }
    ]),
    /* The bus: its fader (the mixer's fifth column is the same number), the EQ, and the three sends.
       The sends are the mixer's own (FX channel `sampler`), shown here in their units' colours. */
    bus: knobPage('bus', [
      { key: 'vol', name: 'VOL', min: 0, max: 100, fmt: String, get: function () { return st().bus.vol; }, put: function (v) { SMP.setBus('vol', v); } },
      eqKnob('lo', 'LO'), eqKnob('mid', 'MID'), eqKnob('hi', 'HI'),
      sendKnob('drive', 'DRIVE'), sendKnob('comp', 'COMP'), sendKnob('verb', 'REV')
    ]),
    /* The ratio filter. MATHS tunes it (list and fundamental), as it tunes NOISE's; these eight
       settings are the sampler's own. ON sits at the left of the head line. */
    ratio: function (pad, p) {
      var page = knobPage('ratio', [
        { key: 'q', name: 'Q', min: 0, max: 100, fmt: qText, get: function () { return qPos(st().ratio.q); }, put: function (v) { SMP.setRatio('q', qVal(v)); } },
        ratioKnob('lo', 'FROM', 1, 32, String), ratioKnob('hi', 'TO', 1, 32, String), ratioKnob('mix', 'MIX', 0, 100, String),
        ratioKnob('tilt', 'TILT', -100, 100, function (v) { return (v / 100).toFixed(2); }, true),
        ratioKnob('spread', 'SPREAD', -100, 100, function (v) { return (v / 500).toFixed(2); }, true),
        ratioKnob('oct', 'OCT', -4, 4, signed, true)
      ])(pad, p);
      var key = h('button', 'smp-skey smp-rf-on', 'ON'), row = el.tools.parentNode;
      function paint() { var on = !!st().ratio.on; key.classList.toggle('on', on); key.setAttribute('aria-pressed', on ? 'true' : 'false'); }
      key.addEventListener('click', function () { SMP.setRatio('on', !st().ratio.on); });
      row.insertBefore(key, row.firstChild);
      paint();
      return { update: function (q) { page.update(q); paint(); }, destroy: function () { key.remove(); page.destroy(); } };
    }
  };
  function ratioKnob(key, name, min, max, fmt, bip) {
    return { key: key, name: name, min: min, max: max, bip: !!bip, fmt: fmt, get: function () { return st().ratio[key]; }, put: function (v) { SMP.setRatio(key, v); } };
  }
  /* Q runs 1..200 on a curve, as NOISE's does: the knob holds a position 0..100. It reads the
     saved Q itself whenever the knob stands on that Q's position. */
  var Q_LN = Math.log(200);
  function qPos(q) { return Math.round(100 * Math.log(Math.max(1, q)) / Q_LN); }
  function qVal(pos) { return Math.round(100 * Math.pow(200, pos / 100)) / 100; }
  function qText(v) { var q = st().ratio.q; if (qPos(q) !== v) q = qVal(v); return q >= 10 ? String(Math.round(q)) : q.toFixed(1); }
  function eqKnob(key, name) {
    return { key: key, name: name, min: -SMPC.EQ.range, max: SMPC.EQ.range, bip: true, fmt: function (v) { return signed(v) + ' dB'; },
             get: function () { return st().bus[key]; }, put: function (v) { SMP.setBus(key, v); } };
  }
  function sendKnob(unit, name) {
    return { key: unit, name: name, min: 0, max: 100, fmt: String, cls: 'u-' + unit,
             get: function () { return FX.amt(unit, 'sampler'); }, put: function (v) { FX.setAmt(unit, 'sampler', v); } };
  }
  /* A page of knobs. Each is one field of the pad, unless it brings its own get and put (the bus).
     They are the app's own knob (FX.knob: drag up and down), drawn cream on blue by the `smk` class. */
  function knobPage(name, defs) {
    return function (pad, p) {
      var row = h('div', 'smp-knobs' + (defs.length > 4 ? ' smp-many' : '')), ks = {};
      function label(d, q) { return typeof d.name === 'function' ? d.name(q) : d.name; }
      function val(d) { return d.get ? d.get() : st().pads[pad][d.key]; }
      defs.forEach(function (d) {
        var k = FX.knob(row, { name: label(d, p), value: val(d), min: d.min, max: d.max, bipolar: !!d.bip, readout: 'always', cls: 'smk' + (d.cls ? ' ' + d.cls : ''),
          fmt: function (v) { return d.fmt(v, st().pads[pad]); },
          onchange: function (v) { if (v === val(d)) return; if (d.put) d.put(v); else SMP.set(pad, d.key, v); } });
        k.el.dataset.k = d.key;
        k.el.classList.toggle('fxk-inert', !!d.dead && d.dead(p));
        ks[d.key] = k;
      });
      el.body.appendChild(row);
      knobs[name] = ks;
      return {
        update: function (q) {
          defs.forEach(function (d) {
            var k = ks[d.key];
            k.el.firstChild.textContent = label(d, q);
            k.el.classList.toggle('fxk-inert', !!d.dead && d.dead(q));
            k.set(val(d));
          });
        },
        destroy: function () { if (knobs[name] === ks) delete knobs[name]; }
      };
    };
  }
  function paintScreen() {
    var s = st(), sel = s.sel, p = s.pads[sel], buf = SMP.buffers[sel];
    var name = PAGES[s.page] ? s.page : 'wave', whole = BUS_PAGES[name];
    var deaf = SMP.unread.indexOf(sel) >= 0;
    var key = copyFrom !== null ? 'copy:' + copyFrom : whole ? name : buf ? name + ':' + sel + ':' + p.id : (deaf ? 'unread:' : p.id ? 'coming:' : 'empty:') + sel;
    el.num.textContent = whole && copyFrom === null ? '' : two(sel + 1);
    el.name.textContent = whole && copyFrom === null ? whole : p.id ? (p.name || 'sound') : 'empty';
    [].forEach.call(el.pages.children, function (b) { b.classList.toggle('on', b.dataset.p === name); });
    if (key === built) { if (pageApi && pageApi.update) pageApi.update(p); return; }
    /* a number still being typed on the page that goes: take it. iOS would drop it without a word */
    if (el.body.contains(document.activeElement)) document.activeElement.blur();
    if (pageApi && pageApi.destroy) pageApi.destroy();
    pageApi = null; built = key;
    el.body.textContent = ''; el.foot.textContent = ''; el.tools.textContent = '';
    if (copyFrom !== null) {
      var x = h('button', 'smp-skey smp-copy-x', 'CANCEL');
      x.addEventListener('click', function () { copyFrom = null; render(); });
      el.tools.appendChild(x);
      el.body.appendChild(h('div', 'smp-say', 'tap an empty pad to copy ' + two(copyFrom + 1) + ' there'));
      return;
    }
    if (!buf && !whole) { el.body.appendChild(h('div', 'smp-say', deaf ? 'its sound could not be read. Tap the pad to try again' : p.id ? '' : 'tap a pad to get a sound')); return; }
    pageApi = PAGES[name](sel, p, buf);
  }
  function paintModes() {
    var s = st(), p = s.pads[s.sel], filled = !!SMP.buffers[s.sel];
    MODES.forEach(function (m) {
      el.mode[m[0]].classList.toggle('on', filled && !!p[m[0]]);
      el.mode[m[0]].classList.toggle('smp-idle', !filled);
    });
  }
  function paintPads() {
    var s = st();
    el.pad.forEach(function (b, i) {
      var q = s.pads[i], buf = SMP.buffers[i], key = buf ? q.id + ':' + q.s + ':' + q.e : '';
      b.classList.toggle('filled', !!buf);
      b.classList.toggle('coming', !buf && !!q.id); b.classList.toggle('unread', SMP.unread.indexOf(i) >= 0);
      b.classList.toggle('sel', i === s.sel);
      b.children[1].textContent = buf ? (q.loop ? String.fromCharCode(0x221E) : '') + (q.warp ? 'w' : '') : '';
      b.children[2].textContent = q.id ? q.name : '';
      if (key === el.padKey[i]) return;
      el.padKey[i] = key;
      var old = b.querySelector('svg'); if (old) b.removeChild(old);
      if (buf) b.appendChild(thumb(buf, q.s, q.e));
    });
  }
  function render() {
    if (!mounted) return;
    var bpm = document.getElementById('smpMaster');
    if (bpm) bpm.textContent = TF.state.bpm;                 /* not there while it is being typed */
    paintPads(); paintModes(); paintScreen();
  }

  /* ═══ the menu behind the three dots: the selected pad, then the kit ═══
     A sheet over the pads, like GET. It is built for the pad that was selected when it opened and
     shut by anything that changes that. */
  function closeMenu() {
    if (!menu) return;
    root.removeChild(menu.shade); root.removeChild(menu.box);
    menu = null;
  }
  function openMenu() {
    closeMenu();
    if (typeof SMPGET !== 'undefined' && SMPGET.target >= 0) SMPGET.close();
    if (copyFrom !== null) { copyFrom = null; render(); }
    var s = st(), i = s.sel, p = s.pads[i], buf = SMP.buffers[i], nn = two(i + 1), asked = false;
    var shade = h('div', 'smp-shade'), box = h('div', 'smp-menu');
    var x = h('button', 'smp-menu-x', String.fromCharCode(0x2715)); x.setAttribute('aria-label', 'Close');
    var info = h('div', 'smp-menu-info'), store = h('div', 'smp-menu-store');
    function item(a, text, cls) { var b = h('button', 'smp-key' + (cls ? ' ' + cls : ''), text); b.dataset.a = a; return b; }
    var idle = buf ? '' : 'smp-idle';
    var bInfo = item('info', 'INFO', idle), bCopy = item('copy', 'COPY TO' + String.fromCharCode(0x2026), idle),
        bClear = item('clear', 'CLEAR', p.id ? '' : 'smp-idle'), bWav = item('wav', 'EXPORT WAV', idle);
    var bBackup = item('backup', 'BACKUP KIT', SMP.buffers.some(Boolean) ? '' : 'smp-idle'), bRestore = h('label', 'smp-key smp-get-pick', 'RESTORE KIT'), pick = h('input');
    bRestore.dataset.a = 'restore'; pick.type = 'file';        /* no `accept`: a phone may grey out files of a kind it does not know */
    add(box,
      add(h('div', 'smp-menu-head'), h('span', '', 'PAD ' + nn + '  ' + (p.id ? (p.name || 'sound') : 'empty')), x),
      add(h('div', 'smp-menu-row'), bInfo, bCopy, bClear, bWav),
      info,
      h('div', 'smp-menu-lab', 'KIT'),
      add(h('div', 'smp-menu-row'), bBackup, add(bRestore, pick)),
      store);
    add(root, shade, box);
    menu = { shade: shade, box: box };
    shade.addEventListener('click', closeMenu);
    x.addEventListener('click', closeMenu);

    bInfo.addEventListener('click', function () {
      if (info.firstChild) { info.textContent = ''; bInfo.classList.remove('on'); return; }
      bInfo.classList.add('on');
      var m = p.meta || {}, whole = buf.duration, len = p.e - p.s;
      function row(k, v) { add(info, add(h('div', 'smp-menu-line'), h('span', 'smp-menu-k', k), typeof v === 'string' ? h('span', 'smp-menu-v', v) : v)); }
      row('NAME', p.name || 'sound');
      row('LENGTH', secs(len) + (whole - len > 0.005 ? ' of ' + secs(whole) : ''));
      row('FROM', FROM[m.src] || 'unknown');
      if (m.author) row('BY', String(m.author));
      if (m.licence) row('LICENCE', String(m.licence));
      if (m.url) {
        var u = String(m.url), link = null;
        if (u.indexOf('https://') === 0 || u.indexOf('http://') === 0) { link = h('a', 'smp-menu-v', u); link.href = u; link.target = '_blank'; link.rel = 'noopener'; }
        row('PAGE', link || u);
      }
    });
    bCopy.addEventListener('click', function () {
      closeMenu();
      for (var k = 0; k < SMPC.PADS; k++) if (!SMP.taken(k)) { copyFrom = i; render(); return; }
      note('No empty pad. Clear one first');
    });
    bClear.addEventListener('click', function () {
      if (!asked) { asked = true; bClear.textContent = 'CLEAR PAD ' + nn + '? TAP AGAIN'; bClear.classList.add('solid'); return; }
      closeMenu();
      SMP.clearPad(i);
      note('Cleared pad ' + nn);
    });
    bWav.addEventListener('click', function () {
      closeMenu();
      note('Exported ' + exportWav(i));
    });
    bBackup.addEventListener('click', function () { closeMenu(); backupKit(); });
    /* The file is looked through first, so that the question can say what would come. With nothing here
       to replace there is no question. */
    pick.addEventListener('change', function () {
      var f = pick.files && pick.files[0], mine = menu;
      pick.value = '';
      if (!f) return;
      /* a file larger than any kit that fits (a film, say) is not even read */
      (f.size > SMPC.LIM.mem ? Promise.reject() : f.arrayBuffer()).then(function (bytes) {
        var n = pads(SMPC.unpackKit(bytes).state.pads.filter(function (q) { return q.id; }).length);
        function go() { closeMenu(); restoreKit(bytes, n); }
        if (menu !== mine) return;                             /* shut meanwhile */
        if (!s.pads.some(function (q) { return q.id; })) { go(); return; }
        var sure = item('restore', 'REPLACE WITH ' + n.toUpperCase() + '? TAP AGAIN', 'solid');
        bRestore.parentNode.replaceChild(sure, bRestore);
        sure.addEventListener('click', go);
      }).catch(function () { if (menu === mine) { closeMenu(); note(NOT.file); } });
    });

    /* Safari may empty a site's storage after a week away unless the app is on the Home Screen. */
    store.textContent = 'storage: checking';
    SMPS.persisted().then(function (kept) {
      store.textContent = kept === true ? 'storage: kept' : 'storage: may be cleared, add to Home Screen';
    });
  }
  /* S to E of a pad, as it was recorded (no pitch, no envelope), handed to the phone as a WAV file. */
  function exportWav(i) {
    var p = st().pads[i], buf = SMP.buffers[i], sr = buf.sampleRate, chans = [];
    var i1 = clamp(Math.round(p.e * sr), 1, buf.length), i0 = clamp(Math.round(p.s * sr), 0, i1 - 1);
    for (var c = 0; c < buf.numberOfChannels; c++) chans.push(buf.getChannelData(c).subarray(i0, i1));
    var file = (p.name || 'pad-' + two(i + 1)).replace(/[\/\\:*?"<>|]+/g, '_') + '.wav';
    handOver(new Blob([SMPC.wav(chans, sr)], { type: 'audio/wav' }), file);
    return file;
  }
  function handOver(blob, file) {
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = url; a.download = file; a.style.display = 'none';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);          /* the phone's own save sheet may still be reading it */
  }
  /* The kit as one file, and back. A pad whose sound could not be read on this visit is not in the file,
     and the screen says so. */
  var NOT = { file: 'That file cannot be read as a kit', mem: 'Not restored: that kit needs too much memory', store: 'Not restored: this phone would not store it' };
  function pads(n) { return n + (n === 1 ? ' pad' : ' pads'); }
  function backupKit() {
    var d = new Date(), n = pads(SMP.buffers.filter(Boolean).length);
    var lost = st().pads.map(function (p, i) { return p.id && !SMP.buffers[i] ? two(i + 1) : ''; }).filter(Boolean);
    note('Backing up' + DOTS, 60000);
    SMP.backup().then(function (blob) {
      handOver(blob, 'phonelab-kit-' + d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '.psk');
      if (lost.length) note('Backed up ' + n + ', without ' + lost.join(', ') + ': no sound could be read there', 8000); else note('Backed up ' + n);
    }).catch(function () { note('Not backed up: too little memory'); });
  }
  function restoreKit(bytes, n) {
    note('Restoring' + DOTS, 60000);
    SMP.restore(bytes).then(function (r) { note(r.ok ? 'Restored ' + n : NOT[r.why]); }, function () { note(NOT.mem); });
  }

  function select(pad) {
    var s = st();
    if (!(pad >= 0 && pad < SMPC.PADS) || s.sel === pad) return;
    s.sel = pad; SMP.save(); render();
  }
  function page(name) {
    var s = st();
    if (SMPC.PAGES.indexOf(name) < 0 || s.page === name) return;
    s.page = name; SMP.save(); render();
  }

  /* ═══ a recording that runs while the instrument is played ═══
     It is visible from every tab: the SAMPLER tab reads as a red dot and the running time, and a
     tap on it stops the recording (the tab's own handler then opens SAMPLER, where the take is).
     On the SAMPLER tab the strip's GET key reads STOP. This is set up when the file loads, not at
     mount, so it holds even for a recording that began before the tab was first opened. */
  function recTab() { return document.querySelector('.tab[data-tab="sampler"]'); }
  function recPaint() {
    var tab = recTab(), on = SMP.rec.active, s = Math.floor(SMP.rec.secs);
    var text = on ? String.fromCharCode(0x25CF) + ' ' + Math.floor(s / 60) + ':' + two(s % 60) : 'SAMPLER';
    if (tab) { if (tab.textContent !== text) tab.textContent = text; tab.classList.toggle('rec', on); }
    if (mounted) { el.get.textContent = on ? 'STOP' : 'GET'; el.get.classList.toggle('rec', on); }
  }
  SMP.rec.onState(recPaint);
  if (recTab()) recTab().addEventListener('click', function () { if (SMP.rec.active) SMP.rec.stop(); }, true);

  function mount() {
    if (mounted) return;
    root = document.getElementById('modSampler');
    if (!root) return;
    mounted = true;
    wake();
    build(); layout(); render(); recPaint();
    SMP.onChange(render);
    SMP.onHeard(function (i, on) { el.pad[i].classList.toggle('on', on); });
    el.pad.forEach(function (b, i) { b.classList.toggle('on', SMP.lit(i)); });         /* TRACKER may have been playing them for a while */
    SMP.ready.then(function () {
      var n = SMP.unread.length;
      if (SMP.missing.length) note(lost(SMP.missing), 8000);
      else if (n) note(n === 1 ? 'Pad ' + two(SMP.unread[0] + 1) + ' could not be read. Tap it to try again' : n + ' pads could not be read. Tap one to try again', 8000);
    });
    window.addEventListener('resize', layout);
    /* the tab is display:none while another is open: measure again whenever it gets its size back */
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(layout).observe(root);
    /* every later opening of the tab, and any touch inside it, is a chance to get audio back
       after the phone took it away (a call, the lock button) */
    var tab = document.querySelector('.tab[data-tab="sampler"]');
    if (tab) tab.addEventListener('click', function () { wake(); render(); });   /* the mixer may have moved the bus while we were away */
    root.addEventListener('pointerup', function () { if (typeof AC !== 'undefined' && AC && AC.state !== 'running') wake(); });
  }

  return { mount: mount, render: render, layout: layout, select: select, page: page, wave: wave, knobs: knobs };
})();
/* The tab can be tapped before this file has arrived: switchTab found no SMPUI then, so mount now. */
if (typeof smpInit !== 'undefined' && !smpInit && document.getElementById('modSampler') && document.getElementById('modSampler').classList.contains('active')) { smpInit = true; SMPUI.mount(); }
