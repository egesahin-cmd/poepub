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
  var root = null, mounted = false, el = {}, blank = null;

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function add(parent) { for (var i = 1; i < arguments.length; i++) parent.appendChild(arguments[i]); return parent; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  /* The engine's live state once it exists; a blank kit until then. */
  function state() { return (typeof SMP !== 'undefined' && SMP.state) || blank || (blank = SMPC.defaults()); }

  function build() {
    root.textContent = '';
    /* strip */
    el.stop = add(h('button', 'smp-stop'), h('i')); el.stop.setAttribute('aria-label', 'Stop all');
    el.bpm = h('span', 'smp-bpm-n');
    el.get = h('button', 'smp-key smp-get', 'GET');
    el.dots = h('button', 'smp-dots smp-soon', String.fromCharCode(183, 183, 183)); el.dots.setAttribute('aria-label', 'More');
    add(root, add(h('div', 'smp-strip'), el.stop, add(h('div', 'smp-bpm'), el.bpm, h('small', '', 'BPM')), h('span', 'smp-sp'), el.get, el.dots));
    /* screen */
    el.num = h('span', 'smp-num'); el.name = h('span', 'smp-big'); el.len = h('span', 'smp-len');
    el.body = h('div', 'smp-body'); el.foot = h('div', 'smp-sfoot');
    el.screen = add(h('div', 'smp-screen'), add(h('div', 'smp-srow'), add(h('span'), el.num, el.name), el.len), el.body, el.foot);
    add(root, el.screen);
    /* page row */
    el.pages = h('div', 'smp-pages');
    SMPC.PAGES.forEach(function (p) { var b = h('button', 'smp-pg' + (p === 'wave' ? '' : ' smp-soon'), PAGE_NAME[p]); b.dataset.p = p; el.pages.appendChild(b); });
    add(root, el.pages);
    /* mode keys */
    el.modes = h('div', 'smp-modes');
    MODES.forEach(function (m) { var b = h('button', 'smp-key smp-mode smp-soon', m[1]); b.dataset.k = m[0]; el.modes.appendChild(b); });
    var warp = h('button', 'smp-key smp-mode smp-soon', 'WARP'); warp.dataset.k = 'warp';
    add(el.modes, h('span', 'smp-sp'), warp);
    add(root, el.modes);
    /* pads: rows are built top to bottom, so the top row is 13..16 and the bottom row 01..04 */
    el.grid = h('div', 'smp-grid'); el.pad = [];
    for (var r = 3; r >= 0; r--) for (var c = 0; c < 4; c++) {
      var i = r * 4 + c, b = h('button', 'smp-pad');
      b.dataset.i = i;
      add(b, h('span', 'smp-pn', two(i + 1)), h('span', 'smp-pt'), h('span', 'smp-pm'));
      el.pad[i] = b; el.grid.appendChild(b);
    }
    add(root, add(h('div', 'smp-pads'), el.grid));
    /* NOISIFY */
    el.nzFill = h('div', 'smp-nz-fill'); el.nzThumb = h('div', 'smp-nz-thumb'); el.nzV = h('span', 'smp-nz-v', '0');
    el.nzTrack = add(h('div', 'smp-nz-track'), el.nzFill, el.nzThumb);
    add(root, add(h('div', 'smp-nz smp-soon'), h('span', '', 'NOISIFY'), el.nzTrack, el.nzV));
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

  function render() {
    if (!mounted) return;
    var s = state(), sel = s.sel, p = s.pads[sel];
    el.bpm.textContent = typeof TF !== 'undefined' ? TF.state.bpm : 120;
    el.num.textContent = two(sel + 1);
    el.name.textContent = p.id ? (p.name || 'sound') : 'empty';
    [].forEach.call(el.pages.children, function (b) { b.classList.toggle('on', b.dataset.p === s.page); });
    el.pad.forEach(function (b, i) {
      var q = s.pads[i];
      b.classList.toggle('filled', !!q.id);
      b.classList.toggle('sel', i === sel);
      b.children[2].textContent = q.id ? q.name : '';
    });
    el.body.textContent = '';
    el.body.appendChild(h('div', 'smp-say', 'tap a pad to get a sound'));
  }

  function mount() {
    if (mounted) return;
    root = document.getElementById('modSampler');
    if (!root) return;
    mounted = true;
    build(); layout(); render();
    window.addEventListener('resize', layout);
    /* the tab is display:none while another is open: measure again whenever it gets its size back */
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(layout).observe(root);
  }

  return { mount: mount, render: render, layout: layout };
})();
/* The tab can be tapped before this file has arrived: switchTab found no SMPUI then, so mount now. */
if (typeof smpInit !== 'undefined' && !smpInit && document.getElementById('modSampler') && document.getElementById('modSampler').classList.contains('active')) { smpInit = true; SMPUI.mount(); }
