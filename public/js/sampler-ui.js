/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, the tab: strip, blue screen, page row, mode keys, 4x4 pads, NOISIFY.
   A screen over the engine (SMP) and the pure core (SMPC); it holds no sound
   and no saved state of its own.

   Loaded as a CLASSIC script, only where the sampler is switched on, and
   mounted by switchTab('sampler') the first time the tab is opened.
   Spec: docs/superpowers/specs/2026-12-14-sampler-design.md (sections 5, 6, 8)
   ═══════════════════════════════════════════════════════════════════════════ */
var SMPUI = (function () {
  'use strict';
  var PAGE_NAME = { wave: 'WAVE', pad: 'PAD', time: 'TIME', env: 'ENV', bus: 'BUS', ratio: 'RATIO' };
  var MODES = [['hold', 'HOLD'], ['loop', 'LOOP'], ['rev', 'REV']];
  var LIVE_PAGES = ['wave'];                 /* pages that exist so far; the rest are drawn dim */
  var INK = '#ede7d4';
  var root = null, mounted = false, el = {};
  var built = '', pageApi = null;            /* which page is on the screen, for which pad and sound */

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function add(parent) { for (var i = 1; i < arguments.length; i++) parent.appendChild(arguments[i]); return parent; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  /* 0:02.41 */
  function clock(sec) { var m = Math.floor(sec / 60), r = sec - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(2); }
  function secs(sec) { return (sec < 10 ? sec.toFixed(2) : sec.toFixed(1)) + ' s'; }
  function st() { return SMP.state; }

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
      g.globalAlpha = 0.8; g.lineWidth = 1; g.beginPath();   /* where hits begin (from Task 16 on) */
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
    el.bpm = h('span', 'smp-bpm-n');
    el.get = h('button', 'smp-key smp-getkey', 'GET');
    el.dots = h('button', 'smp-dots smp-soon', String.fromCharCode(183, 183, 183)); el.dots.setAttribute('aria-label', 'More');
    add(root, add(h('div', 'smp-strip'), el.stop, add(h('div', 'smp-bpm'), el.bpm, h('small', '', 'BPM')), h('span', 'smp-sp'), el.get, el.dots));
    /* screen */
    el.num = h('span', 'smp-num'); el.name = h('span', 'smp-big'); el.tools = h('span', 'smp-tools');
    el.body = h('div', 'smp-body'); el.foot = h('div', 'smp-sfoot');
    el.screen = add(h('div', 'smp-screen'), add(h('div', 'smp-srow'), add(h('span', 'smp-who'), el.num, el.name), el.tools), el.body, el.foot);
    add(root, el.screen);
    /* page row */
    el.pages = h('div', 'smp-pages');
    SMPC.PAGES.forEach(function (p) {
      var b = h('button', 'smp-pg' + (LIVE_PAGES.indexOf(p) >= 0 ? '' : ' smp-soon'), PAGE_NAME[p]);
      b.dataset.p = p;
      b.addEventListener('click', function () { page(p); });
      el.pages.appendChild(b);
    });
    add(root, el.pages);
    /* mode keys */
    el.modes = h('div', 'smp-modes');
    MODES.forEach(function (m) { var b = h('button', 'smp-key smp-mode smp-soon', m[1]); b.dataset.k = m[0]; el.modes.appendChild(b); });
    var warp = h('button', 'smp-key smp-mode smp-soon', 'WARP'); warp.dataset.k = 'warp';
    add(el.modes, h('span', 'smp-sp'), warp);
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
    /* NOISIFY */
    el.nzFill = h('div', 'smp-nz-fill'); el.nzThumb = h('div', 'smp-nz-thumb'); el.nzV = h('span', 'smp-nz-v', '0');
    el.nzTrack = add(h('div', 'smp-nz-track'), el.nzFill, el.nzThumb);
    add(root, add(h('div', 'smp-nz smp-soon'), h('span', '', 'NOISIFY'), el.nzTrack, el.nzV));

    el.stop.addEventListener('pointerdown', function (ev) { ev.preventDefault(); SMP.stopAll(); });
    el.get.addEventListener('click', function () { if (typeof SMPGET !== 'undefined') SMPGET.open(getTarget()); });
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
      if (!SMP.buffers[i]) return;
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
    b.addEventListener('click', function () { if (!SMP.buffers[i] && typeof SMPGET !== 'undefined') SMPGET.open(i); });
    b.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
  }
  /* The pad the strip's GET key fills: the selected one if it is empty, else the first empty one,
     else the selected one (to replace it). */
  function getTarget() {
    var s = st();
    if (!SMP.buffers[s.sel]) return s.sel;
    for (var i = 0; i < SMPC.PADS; i++) if (!SMP.buffers[i]) return i;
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
      var zoom = h('button', 'smp-skey smp-zoom', 'ZOOM'), left = h('span'), right = h('span');
      el.tools.appendChild(zoom);
      add(el.foot, left, right);
      function foot(s, e) { left.textContent = secs(e - s); right.textContent = clock(s) + ' to ' + clock(e); }
      var w = wave(el.body, { buffer: buf, s: p.s, e: p.e, oninput: foot, onchange: function (which, t) { SMP.set(pad, which, t); } });
      zoom.addEventListener('click', function () { w.zoom(!w.zoomed); zoom.classList.toggle('on', w.zoomed); });
      foot(p.s, p.e);
      return { update: function (q) { w.set(q.s, q.e); foot(q.s, q.e); }, destroy: w.destroy };
    }
  };
  function paintScreen() {
    var s = st(), sel = s.sel, p = s.pads[sel], buf = SMP.buffers[sel];
    var name = LIVE_PAGES.indexOf(s.page) >= 0 ? s.page : 'wave';
    var key = buf ? name + ':' + sel + ':' + p.id : 'empty:' + sel;
    el.num.textContent = two(sel + 1);
    el.name.textContent = buf ? (p.name || 'sound') : 'empty';
    [].forEach.call(el.pages.children, function (b) { b.classList.toggle('on', b.dataset.p === name); });
    if (key === built) { if (pageApi && pageApi.update) pageApi.update(p); return; }
    if (pageApi && pageApi.destroy) pageApi.destroy();
    pageApi = null; built = key;
    el.body.textContent = ''; el.foot.textContent = ''; el.tools.textContent = '';
    if (!buf) { el.body.appendChild(h('div', 'smp-say', 'tap a pad to get a sound')); return; }
    pageApi = PAGES[name](sel, p, buf);
  }
  function paintPads() {
    var s = st();
    el.pad.forEach(function (b, i) {
      var q = s.pads[i], buf = SMP.buffers[i], key = buf ? q.id + ':' + q.s + ':' + q.e : '';
      b.classList.toggle('filled', !!buf);
      b.classList.toggle('sel', i === s.sel);
      b.children[1].textContent = buf ? (q.loop ? String.fromCharCode(0x221E) : '') + (q.warp ? 'w' : '') : '';
      b.children[2].textContent = buf ? q.name : '';
      if (key === el.padKey[i]) return;
      el.padKey[i] = key;
      var old = b.querySelector('svg'); if (old) b.removeChild(old);
      if (buf) b.appendChild(thumb(buf, q.s, q.e));
    });
  }
  function render() {
    if (!mounted) return;
    el.bpm.textContent = typeof TF !== 'undefined' ? TF.state.bpm : 120;
    paintPads(); paintScreen();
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

  function mount() {
    if (mounted) return;
    root = document.getElementById('modSampler');
    if (!root) return;
    mounted = true;
    wake();
    build(); layout(); render();
    SMP.onChange(render);
    SMP.onHeard(function (i, on) { el.pad[i].classList.toggle('on', on); });
    window.addEventListener('resize', layout);
    /* the tab is display:none while another is open: measure again whenever it gets its size back */
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(layout).observe(root);
    /* every later opening of the tab, and any touch inside it, is a chance to get audio back
       after the phone took it away (a call, the lock button) */
    var tab = document.querySelector('.tab[data-tab="sampler"]');
    if (tab) tab.addEventListener('click', wake);
    root.addEventListener('pointerup', function () { if (typeof AC !== 'undefined' && AC && AC.state !== 'running') wake(); });
  }

  return { mount: mount, render: render, layout: layout, select: select, page: page, wave: wave };
})();
/* The tab can be tapped before this file has arrived: switchTab found no SMPUI then, so mount now. */
if (typeof smpInit !== 'undefined' && !smpInit && document.getElementById('modSampler') && document.getElementById('modSampler').classList.contains('active')) { smpInit = true; SMPUI.mount(); }
