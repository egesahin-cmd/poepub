/* ═══════════════════════════════════════════════════════════════════════════
   SAMPLER, what is kept between visits.

   Settings (every pad's fields, the bus, the ratio filter) are one
   localStorage key, psm_, written 300 ms after the last edit.
   Audio is in IndexedDB (phonelab-sampler / samples), one record per sample:
   { id, sr, ch, pcm: Int16Array[] }, 16-bit PCM, a quarter of the float size.

   Nothing here throws: a browser that refuses storage (private mode, a full
   disk) gets defaults from loadState and a rejected Promise from the audio
   calls, and the engine decides what to tell the player.
   Spec: docs/superpowers/specs/2026-12-14-sampler-design.md (section 12)
   ═══════════════════════════════════════════════════════════════════════════ */
var SMPS = (function () {
  'use strict';
  var KEY = 'psm_', DB = 'phonelab-sampler', STORE = 'samples';

  /* ── settings ──
     live: the state itself, the object the engine works on. last: the text of the settings as this page last
     read or wrote them. When something else is stored, another tab with the app open has written since. */
  var saveT = null, live = null, last = null, merged = null;
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function loadState() {
    last = stored();
    return (live = last ? SMPC.normalize(last) : SMPC.defaults());
  }
  /* Then what it has changed comes in first (SMPC.merge): this page must not write it away again. */
  function look() {
    var s = stored(), was = last, came;
    if (!live || !s || s === last || !SMPC.merges(s)) return;
    last = s;
    came = SMPC.merge(live, SMPC.normalize(was), SMPC.normalize(s));
    if (merged && (came.pads.length || came.bus || came.ratio)) merged(came);
  }
  function write() {
    look();
    var s = SMPC.serialize(live);
    try { localStorage.setItem(KEY, s); } catch (e) { return false; }
    last = s;
    return true;
  }
  function saveState(state) {
    live = state;
    clearTimeout(saveT);
    saveT = setTimeout(function () { saveT = null; write(); }, 300);
  }
  /* Now, not in a moment. False when the browser would not take them. */
  function flush() {
    if (!saveT) return true;
    clearTimeout(saveT); saveT = null; return write();
  }
  /* an edit made in the last 300 ms must not be lost to a closed tab or a locked phone */
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); else look(); });
    /* what another tab writes is taken in at once, or by one that was asleep then, when it is looked at again */
    window.addEventListener('storage', function (e) { if (e.key === KEY) look(); });
    window.addEventListener('pageshow', look);
  }

  /* ── audio ── */
  var dbP = null;
  function refused(e) { return e || new Error('storage refused'); }
  function open() {
    if (dbP) return dbP;
    var p = new Promise(function (res, rej) {
      var rq;
      try { rq = indexedDB.open(DB, 1); } catch (e) { rej(refused(e)); return; }
      rq.onupgradeneeded = function () { if (!rq.result.objectStoreNames.contains(STORE)) rq.result.createObjectStore(STORE, { keyPath: 'id' }); };
      rq.onsuccess = function () {
        var db = rq.result;
        db.onversionchange = function () { db.close(); dbP = null; };
        res(db);
      };
      rq.onerror = function () { rej(refused(rq.error)); };
      rq.onblocked = function () { rej(refused()); };
    });
    dbP = p;
    p.catch(function () { if (dbP === p) dbP = null; });   /* a refusal is not remembered: the next call tries again */
    return p;
  }
  /* One transaction, one request; resolves with the request's result once the transaction has
     completed (so a "saved" answer means it is on disk, not only queued). A browser may drop the
     connection behind the page's back, an iPhone does it to one in the background, and then nothing
     works on it any more: what fails is tried once more on a new one. */
  function tx(mode, fn, last) {
    var p = open();
    return p.then(function (db) {
      return new Promise(function (res, rej) {
        var t, rq;
        try { t = db.transaction(STORE, mode); rq = fn(t.objectStore(STORE)); } catch (e) { rej(refused(e)); return; }
        t.oncomplete = function () { res(rq ? rq.result : undefined); };
        t.onerror = t.onabort = function () { rej(refused(t.error)); };
      }).catch(function (e) {
        if (last || e.name === 'QuotaExceededError') throw e;                     /* a full disk stays full */
        if (dbP === p) { dbP = null; db.close(); }
        return tx(mode, fn, true);
      });
    });
  }
  function putAudio(id, rec) { return tx('readwrite', function (s) { return s.put({ id: id, sr: rec.sr, ch: rec.ch, pcm: rec.pcm }); }).then(function () {}); }
  function getAudio(id) { return tx('readonly', function (s) { return s.get(id); }).then(function (r) { return r || null; }); }
  function delAudio(id) { return tx('readwrite', function (s) { return s.delete(id); }).then(function () {}); }
  function ids() { return tx('readonly', function (s) { return s.getAllKeys(); }); }

  /* ── will the browser keep it? ──
     persist() asks once (browsers decide silently, or after "Add to Home Screen" on iOS);
     persisted() answers true / false, or null where the browser cannot say. */
  var asked = false;
  function persisted() {
    try {
      if (navigator.storage && navigator.storage.persisted) return navigator.storage.persisted().then(function (v) { return !!v; }, function () { return null; });
    } catch (e) {}
    return Promise.resolve(null);
  }
  function persist() {
    if (asked) return persisted().then(function (v) { return v === true; });
    asked = true;
    try {
      if (navigator.storage && navigator.storage.persist) return navigator.storage.persist().then(function (v) { return !!v; }, function () { return false; });
    } catch (e) {}
    return Promise.resolve(false);
  }

  return { loadState: loadState, saveState: saveState, flush: flush,
           onMerge: function (cb) { merged = cb; },          /* told what came in from another tab, once it is in the state */
           putAudio: putAudio, getAudio: getAudio, delAudio: delAudio, ids: ids,
           persist: persist, persisted: persisted };
})();
