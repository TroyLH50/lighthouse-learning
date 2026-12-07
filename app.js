/* Lighthouse Learning Textbook - phone reader (static page). Talks to the Apps Script web app with GET ?api=... (no cookies). */
(function () {
'use strict';
var CFG = window.LT_CONFIG || {};
var API = CFG.apiUrl || '';
var C = null;              // content
var $app = document.getElementById('app');
var LS = window.localStorage;
var SECTIONS = [['beginner', 'Beginner', 'Beginner'], ['intermediate', 'Intermediate', 'Intermediate'], ['advanced', 'Advanced', 'Advanced'], ['example', 'At Lighthouse', 'Shop example'], ['gofurther', 'Go further', 'Go further']];
var FIELD = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', example: 'ShopExample', gofurther: 'GoFurther' };

function lsGet(k, d) { try { var v = LS.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function lsSet(k, v) { try { LS.setItem(k, JSON.stringify(v)); } catch (e) {} }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function inline(s) { return esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>'); }
function md(t) {
  var out = [], blocks = String(t || '').replace(/\r/g, '').split(/\n\s*\n/);
  blocks.forEach(function (b) {
    var lines = b.split('\n').filter(function (l) { return l.trim() !== ''; });
    if (!lines.length) return;
    if (lines.every(function (l) { return /^\s*- /.test(l); })) out.push('<ul>' + lines.map(function (l) { return '<li>' + inline(l.replace(/^\s*- /, '')) + '</li>'; }).join('') + '</ul>');
    else if (lines.every(function (l) { return /^\s*\d+\. /.test(l); })) out.push('<ol>' + lines.map(function (l) { return '<li>' + inline(l.replace(/^\s*\d+\. /, '')) + '</li>'; }).join('') + '</ol>');
    else if (lines.every(function (l) { return /^> /.test(l); })) out.push('<blockquote>' + lines.map(function (l) { return inline(l.slice(2)); }).join('<br>') + '</blockquote>');
    else out.push('<p>' + lines.map(inline).join('<br>') + '</p>');
  });
  return out.join('');
}
function plain(t) { return String(t || '').replace(/\*\*|\*/g, '').replace(/^\s*[->]\s?/gm, '').replace(/^\s*\d+\.\s/gm, '').replace(/–/g, ', ').replace(/\s+/g, ' ').trim(); }
function toast(msg, ms) { var t = document.getElementById('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toast._t); toast._t = setTimeout(function () { t.style.display = 'none'; }, ms || 3200); }

/* ---------- API ---------- */
function api(action, params, timeoutMs) {
  if (!API) return Promise.reject(new Error('noapi'));
  var qs = ['api=' + encodeURIComponent(action)];
  Object.keys(params || {}).forEach(function (k) { qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k])); });
  var ctl = window.AbortController ? new AbortController() : null;
  var timer = ctl ? setTimeout(function () { ctl.abort(); }, timeoutMs || 15000) : null;
  return fetch(API + '?' + qs.join('&'), { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'follow', referrerPolicy: 'no-referrer', signal: ctl ? ctl.signal : undefined })
    .then(function (r) { if (timer) clearTimeout(timer); return r.json(); });
}

/* ---------- content ---------- */
function setContent(c) {
  c.pages.forEach(function (p) { p.PageID = String(p.PageID); p.Chapter = Number(p.Chapter); p.Order = Number(p.Order); });
  c.chapters.forEach(function (ch) { ch.Chapter = Number(ch.Chapter); });
  c.pages.sort(function (a, b) { return a.Chapter - b.Chapter || a.Order - b.Order; });
  c.chapters.sort(function (a, b) { return a.Chapter - b.Chapter; });
  C = c;
}
function pageById(id) { for (var i = 0; i < C.pages.length; i++) if (C.pages[i].PageID === String(id)) return C.pages[i]; return null; }
function chapter(n) { for (var i = 0; i < C.chapters.length; i++) if (C.chapters[i].Chapter === Number(n)) return C.chapters[i]; return null; }
function chapterPages(n) { return C.pages.filter(function (p) { return p.Chapter === Number(n); }); }
function quizFor(id) { return C.quiz.filter(function (q) { return String(q.PageID) === String(id); }); }

function loadContent() {
  var cached = lsGet('lt_content', null);
  return fetch('content.json', { cache: 'no-cache' }).then(function (r) { return r.json(); })
    .then(function (snap) {
      var use = snap;
      if (cached && cached.version && cached.pages && cached.pages.length && String(cached.version) > String(snap.version)) use = cached;
      setContent(use);
    })
    .catch(function () { if (cached) setContent(cached); else throw new Error('offline'); })
    .then(function () {
      if (!API) return;
      api('content', {}, 12000).then(function (live) {
        if (live && live.ok && live.pages && live.pages.length) {
          var changed = !C || JSON.stringify(live.pages) !== JSON.stringify(C.pages) || JSON.stringify(live.glossary) !== JSON.stringify(C.glossary) || JSON.stringify(live.quiz) !== JSON.stringify(C.quiz) || JSON.stringify(live.chapters) !== JSON.stringify(C.chapters);
          lsSet('lt_content', live);
          if (changed) { setContent(live); route(true); }
        }
      }).catch(function () {});
    });
}

/* ---------- speech ---------- */
var speaking = null;
function stopSpeech() { if (window.speechSynthesis) window.speechSynthesis.cancel(); speaking = null; document.querySelectorAll('.listen.on').forEach(function (b) { b.classList.remove('on'); b.textContent = '🔊 ' + uiText('listen'); }); }
function pickVoice(code) {
  var vs = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [];
  var info = langInfo(code || 'en') || LANGS[0];
  var pref = code && code !== 'en' ? [info[3], code] : ['en-CA', 'en-US', 'en-GB', 'en'];
  for (var i = 0; i < pref.length; i++) for (var j = 0; j < vs.length; j++) if (vs[j].lang && vs[j].lang.replace('_', '-').toLowerCase().indexOf(pref[i].toLowerCase()) === 0) return vs[j];
  return null;
}
// Reads text aloud. For a translated page it uses a voice in that language if the phone has one;
// if not, it says so and reads the English text instead.
function speak(text, btn, code, englishText) {
  if (!window.speechSynthesis) { toast('Sorry, this phone\'s browser can\'t read aloud.'); return; }
  if (speaking === btn) { stopSpeech(); return; }
  stopSpeech();
  var info = langInfo(code || 'en') || LANGS[0];
  var v = pickVoice(info[0]);
  if (info[0] !== 'en' && !v) { toast('This phone has no ' + info[1] + ' voice, so Listen reads the English.', 4500); text = englishText || text; info = LANGS[0]; v = pickVoice('en'); }
  speaking = btn; btn.classList.add('on'); btn.textContent = '⏹ ' + uiText('stop');
  var parts = plain(text).match(/[^.!?\u0964\u061F]+[.!?\u0964\u061F]*["')]*\s*/g) || [plain(text)];
  parts.forEach(function (s, i) {
    var u = new SpeechSynthesisUtterance(s.trim());
    if (v) u.voice = v; u.lang = v ? v.lang : info[3]; u.rate = 0.92;
    if (i === parts.length - 1) u.onend = function () { if (speaking === btn) stopSpeech(); };
    window.speechSynthesis.speak(u);
  });
}

/* ---------- languages (machine translation by the backend, Troy Dec 2 2026) ---------- */
// [code, English name, own name, speech language]
var LANGS = [['en', 'English', 'English', 'en-CA'], ['pa', 'Punjabi', 'ਪੰਜਾਬੀ', 'pa-IN'], ['gu', 'Gujarati', 'ગુજરાતી', 'gu-IN'],
  ['hi', 'Hindi', 'हिन्दी', 'hi-IN'], ['ko', 'Korean', '한국어', 'ko-KR'], ['fa', 'Farsi (Persian)', 'فارسی', 'fa-IR']];
var UI_EN = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', example: 'Shop example', gofurther: 'Go further', quiz: 'Test yourself',
  start: 'Start the quiz', listen: 'Listen', stop: 'Stop', related: 'Related pages', note: 'Machine translation. Key words stay in English. Ask a lead if something is unclear.', showEn: 'Show English' };
var TR = {}, englishFor = null, trOff = false;
function langInfo(code) { for (var i = 0; i < LANGS.length; i++) if (LANGS[i][0] === code) return LANGS[i]; return null; }
function lang() { var l = lsGet('lt_lang', 'en'); return langInfo(l) ? l : 'en'; }
function dirAttr(code) { return code && code !== 'en' ? ' lang="' + code + '"' + (code === 'fa' ? ' dir="rtl"' : '') : ''; }
function sig(o) { var s = JSON.stringify(o), h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h >>> 0); }
function pageSig(p) { return sig([p.Title, p.Summary, p.Beginner, p.Intermediate, p.Advanced, p.ShopExample, p.GoFurther, quizFor(p.PageID)]); }
function trCached(code, id, s) {
  var k = code + ':' + id; if (TR[k] && TR[k].s === s) return TR[k].t;
  var c = lsGet('lt_tr:' + k, null); if (c && c.s === s && c.t) { TR[k] = c; return c.t; }
  return null;
}
function trStore(code, id, s, t) {
  var k = code + ':' + id, rec = { s: s, t: t }; TR[k] = rec;
  var idx = lsGet('lt_tr_idx', []).filter(function (x) { return x !== k; }); idx.push(k);
  while (idx.length > 30) { try { LS.removeItem('lt_tr:' + idx.shift()); } catch (e) {} }
  lsSet('lt_tr_idx', idx); lsSet('lt_tr:' + k, rec);
}
function fetchTr(code, id, s) {
  return api('translate', { page: id, lang: code }, 45000).then(function (r) {
    if (r && r.ok && r.t) { trStore(code, id, s, r.t); return r.t; }
    throw new Error((r && r.error) || 'fail');
  }).catch(function (e) { if (e && e.name === 'SyntaxError') trOff = true; throw e; });
}
function uiText(k) { var l = lang(), t = l !== 'en' ? trCached(l, '_ui', 'ui1') : null; return (t && t[k]) || UI_EN[k]; }
function loadUi() { var l = lang(); if (l === 'en' || !API || trOff || trCached(l, '_ui', 'ui1')) return; fetchTr(l, '_ui', 'ui1').then(function () { if (/^#\/p\//.test(location.hash)) route(true); }).catch(function () {}); }
function translatedPage(p, t) {
  var o = {}; Object.keys(p).forEach(function (k) { o[k] = p[k]; });
  ['Title', 'Summary', 'Beginner', 'Intermediate', 'Advanced', 'ShopExample', 'GoFurther'].forEach(function (f) { if (t[f]) o[f] = t[f]; });
  return o;
}
function translatedQuiz(qz, t) {
  return qz.map(function (q) { var o = {}; Object.keys(q).forEach(function (k) { o[k] = q[k]; }); ['Question', 'A', 'B', 'C', 'D', 'Explanation'].forEach(function (f) { var v = t['q|' + q.QuizID + '|' + f]; if (v) o[f] = v; }); return o; });
}
function openLang() {
  var cur = lang();
  showModal('<h2>🌐 Language</h2><p class="muted small">Pages are machine-translated. Key words like TIM WOODS, constraint and our value names stay in English. Menus, search and the index stay in English.</p><div class="langlist">' +
    LANGS.map(function (L) { return '<button class="btn' + (L[0] === cur ? ' on' : '') + '" data-lang="' + L[0] + '"><span' + dirAttr(L[0]) + '>' + esc(L[2]) + '</span><span class="small muted">' + esc(L[1]) + (L[0] === cur ? ' ✓' : '') + '</span></button>'; }).join('') +
    '<button class="btn" id="langreq"><span>＋ Request another language</span><span class="small muted">goes to Troy</span></button></div><div class="row"><button class="btn" data-close>Close</button></div>');
  document.querySelectorAll('[data-lang]').forEach(function (b) { b.onclick = function () {
    var code = b.getAttribute('data-lang'); lsSet('lt_lang', code); englishFor = null; closeModal();
    var L = langInfo(code); toast(code === 'en' ? 'Showing English.' : 'Pages will show in ' + L[1] + '.'); loadUi(); route(true);
  }; });
  document.getElementById('langreq').onclick = function () { closeModal(); openLangRequest(); };
}
function openLangRequest() {
  var u = user();
  if (!u) { showModal('<h2>Request another language</h2><p>Please sign in first (first name + 4-digit PIN) so Troy knows who is asking.</p><div class="row"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lrsi">Sign in</button></div>'); document.getElementById('lrsi').onclick = function () { closeModal(); openSignIn(); }; return; }
  showModal('<h2>Request another language</h2><p class="muted small">Troy approves or declines each request.</p>' +
    '<label for="ln">Which language?</label><input id="ln" maxlength="60" placeholder="Example: Tagalog">' +
    '<label for="lnote">Anything else? (optional)</label><textarea id="lnote" maxlength="400"></textarea>' +
    '<p class="small muted">Sent as <strong>' + esc(u.name) + '</strong>.</p>' +
    '<div class="row"><button class="btn" data-close>Cancel</button><button class="btn amber" id="lsend">Send to Troy</button></div>');
  document.getElementById('lsend').onclick = function () {
    var name = document.getElementById('ln').value.trim(), note = document.getElementById('lnote').value.trim();
    if (!name) { toast('Please type the language.'); return; }
    var req = { token: u.token, search: '[Language] ' + name, text: 'Please add ' + name + ' to the language picker.' + (note ? ' ' + note : '') };
    closeModal();
    var keep = function (msg) { var qq = lsGet('lt_requests', []); qq.push(req); lsSet('lt_requests', qq); toast(msg, 4500); };
    if (!API) { keep('Thanks! Saved on this phone; it will be sent as soon as requests are switched on.'); return; }
    api('request', req).then(function (r) {
      if (r && r.ok) toast('Thanks! Your language request went to Troy.', 4000);
      else if (r && r.error === 'limit') toast('You have sent a lot of requests today. Please try again tomorrow.', 4500);
      else throw new Error('fail');
    }).catch(function () { keep('Saved on this phone; it will be sent to Troy as soon as it can.'); });
  };
}

/* ---------- anonymous usage counts (Troy Dec 2 2026) ---------- */
// A random reader ID made on this phone (never a device ID). A new one is made at sign-in and at sign-out,
// so reading done while signed out is never tied to a name. Views wait in a queue and go in small batches.
function newAnon() { var a = new Uint8Array(12); window.crypto.getRandomValues(a); return 'a' + Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
function anonId() { var a = lsGet('lt_anon', null); if (!a || !/^a[0-9a-f]{16,40}$/.test(a)) { a = newAnon(); lsSet('lt_anon', a); } return a; }
function rotateAnon() { lsSet('lt_anon', newAnon()); }
var usageOff = false, usageTimer = null;
function logView(kind, id) {
  var last = lsGet('lt_lastview', {}), k = kind + ':' + id, now = Date.now();
  if (last.k === k && now - last.t < 10 * 60000) return;   // a refresh or quick back-and-forth counts once
  lsSet('lt_lastview', { k: k, t: now });
  var q = lsGet('lt_views', []); q.push([kind, String(id), now, anonId(), user() ? 1 : 0]); if (q.length > 300) q = q.slice(-300); lsSet('lt_views', q);
  clearTimeout(usageTimer); usageTimer = setTimeout(flushViews, 2500);
}
function flushViews() {
  if (!API || usageOff) return;
  var q = lsGet('lt_views', []); if (!q.length) return;
  var first = q[0], u = user(), batch = [];
  for (var i = 0; i < q.length && batch.length < 25; i++) { if (q[i][3] === first[3] && q[i][4] === first[4]) batch.push(q[i]); else break; }
  var params = { anon: first[3], v: JSON.stringify(batch.map(function (x) { return [x[0], x[1], x[2]]; })) };
  if (first[4] && u) params.token = u.token;   // only views made while signed in carry the sign-in
  api('usage', params).then(function (r) {
    if (r && (r.ok || r.error === 'bad')) { var qq = lsGet('lt_views', []); qq.splice(0, batch.length); lsSet('lt_views', qq); if (qq.length) flushViews(); }
  }).catch(function (e) { if (e && e.name === 'SyntaxError') usageOff = true; });   // backend not updated yet: keep the queue, stop trying this visit
}

/* ---------- anonymous search log (Troy Dec 7 2026) ---------- */
// What people look for, so Troy can see popular topics and searches that found nothing (gaps to fill).
// Sent with the random reader ID only: never a name or a sign-in token, even while signed in.
// A search is logged once it settles: 1.5 s after the results show, or as soon as the reader opens a result.
// A search replaced within 1.5 s (a quick retype) is not logged. Min 2 characters, lower-case, max 80 characters,
// and the same search from the same phone counts once per 30 minutes. Older backends (v3) don't know the
// 'search' call: the queue just waits on the phone until the backend is updated.
var searchOff = false, searchTimer = null, searchFlushTimer = null, pendingSearch = null;
function normQuery(q) { return String(q || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80).trim(); }
function noteSearch(q, results, extra) {
  var n = normQuery(q);
  clearTimeout(searchTimer); pendingSearch = null;
  if (n.length < 2) return;
  pendingSearch = { q: n, r: results, x: extra };
  searchTimer = setTimeout(commitSearch, 1500);
}
function commitSearch() {
  clearTimeout(searchTimer); var s = pendingSearch; pendingSearch = null; if (!s) return;
  var now = Date.now(), seen = lsGet('lt_recentsearch', {}), keep = {};
  Object.keys(seen).forEach(function (k) { if (now - seen[k] < 30 * 60000) keep[k] = seen[k]; });   // forget after 30 minutes
  if (keep[s.q]) { lsSet('lt_recentsearch', keep); return; }
  keep[s.q] = now; lsSet('lt_recentsearch', keep);
  var q = lsGet('lt_searches', []); q.push([s.q, s.r, s.x, now, anonId()]); if (q.length > 200) q = q.slice(-200); lsSet('lt_searches', q);
  clearTimeout(searchFlushTimer); searchFlushTimer = setTimeout(flushSearches, 2500);
}
function flushSearches() {
  if (!API || searchOff) return;
  var q = lsGet('lt_searches', []); if (!q.length) return;
  var first = q[0], batch = [];
  for (var i = 0; i < q.length && batch.length < 20; i++) { if (q[i][4] === first[4]) batch.push(q[i]); else break; }
  api('search', { anon: first[4], s: JSON.stringify(batch.map(function (x) { return [x[0], x[1], x[2], x[3]]; })) }).then(function (r) {
    if (r && (r.ok || r.error === 'bad')) { var qq = lsGet('lt_searches', []); qq.splice(0, batch.length); lsSet('lt_searches', qq); if (qq.length) flushSearches(); }
  }).catch(function () { searchOff = true; });   // backend not updated yet (or offline): keep the queue, try again next visit
}

/* ---------- user, bookmarks, scores ---------- */
function user() { return lsGet('lt_user', null); }
// "Something look wrong?" is only for the review team (Troy's list, Dec 1 2026). The backend (v3) has the final say via canReport;
// until it answers, the list in config.js is used. Everyone else never sees the button.
var REVIEWERS = (CFG.reporters || []).map(function (n) { return String(n).trim().toLowerCase(); });
function canReport() {
  var u = user(); if (!u) return false;
  if (u.canReport === true || u.canReport === false) return u.canReport;
  return REVIEWERS.indexOf(String(u.name || '').trim().toLowerCase()) >= 0;
}
function bookmarks() { return lsGet('lt_bm', []); }
function scores() { return lsGet('lt_scores', {}); }
function isBm(id) { return bookmarks().indexOf(id) >= 0; }
function toggleBm(id) {
  var b = bookmarks(), on = b.indexOf(id) < 0;
  if (on) b.push(id); else b = b.filter(function (x) { return x !== id; });
  lsSet('lt_bm', b);
  var u = user();
  if (u) api('bookmark', { token: u.token, page: id, on: on ? 1 : 0 }).catch(function () {});
  toast(on ? 'Bookmarked. Find it under ☆ My page.' : 'Bookmark removed.');
  return on;
}
function saveScore(id, s, of) {
  var sc = scores(), cur = sc[id];
  if (!cur || s / of >= cur.best / cur.outOf) sc[id] = { best: s, outOf: of, last: new Date().toISOString().slice(0, 10) };
  lsSet('lt_scores', sc);
  var u = user();
  if (u) api('score', { token: u.token, page: id, score: s, outOf: of }).catch(function () {});
}
function syncMe() {
  var u = user(); if (!u || !API) return Promise.resolve();
  return api('me', { token: u.token }).then(function (r) {
    if (!r || !r.ok) { if (r && r.error === 'auth') { LS.removeItem('lt_user'); } return; }
    if (typeof r.canReport === 'boolean') { var uu = user(); if (uu) { uu.canReport = r.canReport; lsSet('lt_user', uu); } }
    var local = bookmarks(), merged = local.slice();
    (r.bookmarks || []).forEach(function (b) { if (merged.indexOf(b) < 0) merged.push(b); });
    local.forEach(function (b) { if ((r.bookmarks || []).indexOf(b) < 0) api('bookmark', { token: u.token, page: b, on: 1 }).catch(function () {}); });
    lsSet('lt_bm', merged);
    var sc = scores();
    Object.keys(r.scores || {}).forEach(function (k) { var s = r.scores[k]; if (!sc[k] || s.best / s.outOf > sc[k].best / sc[k].outOf) sc[k] = s; });
    lsSet('lt_scores', sc);
  }).catch(function () {});
}

/* ---------- reports ---------- */
function flushReports() {
  var q = lsGet('lt_reports', []), u = user(); if (!q.length || !API) return;
  var next = q[0]; if (u && !next.token) next.token = u.token;
  api('report', next).then(function (r) {
    if (r && (r.ok || r.error === 'notallowed' || r.error === 'empty')) { q.shift(); lsSet('lt_reports', q); flushReports(); }
  }).catch(function () {});
}
function flushRequests() {
  var q = lsGet('lt_requests', []); if (!q.length || !API) return;
  api('request', q[0]).then(function (r) {
    if (r && (r.ok || r.error === 'auth' || r.error === 'empty' || r.error === 'limit')) { q.shift(); lsSet('lt_requests', q); flushRequests(); }
  }).catch(function () {});
}
function flushAll() { flushReports(); flushRequests(); flushViews(); flushSearches(); }
function openReport(page) {
  var u = user();
  if (!canReport()) return;
  var opts = ['Whole page'].concat(SECTIONS.map(function (s) { return s[1]; })).concat(['Test yourself quiz']);
  showModal('<h2>Something look wrong?</h2><p class="muted small">Thanks for checking! Tell us what looks wrong or confusing on <strong>' + esc(page ? page.Title : 'this page') + '</strong>. It goes to the review list that Carl checks, and Troy if needed.</p>' +
    '<label for="rs">Which part?</label><select id="rs">' + opts.map(function (o) { return '<option>' + esc(o) + '</option>'; }).join('') + '</select>' +
    '<label for="rt">What looks wrong?</label><textarea id="rt" maxlength="1500" placeholder="Example: The Overview says… but the slide says…"></textarea>' +
    '<p class="small muted">Sent as <strong>' + esc(u.name) + '</strong> (review team).</p>' +
    '<div class="row"><button class="btn" data-close>Cancel</button><button class="btn amber" id="rsend">Send</button></div>');
  document.getElementById('rsend').onclick = function () {
    var text = document.getElementById('rt').value.trim();
    if (!text) { toast('Please type what looks wrong.'); return; }
    var rep = { page: page ? page.PageID : location.hash, title: page ? page.Title : '', section: document.getElementById('rs').value, text: text, name: u.name, token: u.token, ua: navigator.userAgent.slice(0, 150) };
    closeModal();
    if (!API) { var q = lsGet('lt_reports', []); q.push(rep); lsSet('lt_reports', q); toast('Thanks! Saved on this phone; it will be sent as soon as reporting is switched on.', 4500); return; }
    api('report', rep).then(function (r) {
      if (r && r.ok) toast('Thanks! Your note was sent.');
      else throw new Error('fail');
    }).catch(function () { var q = lsGet('lt_reports', []); q.push(rep); lsSet('lt_reports', q); toast('No connection right now. Saved; it will send next time.', 4000); });
  };
}

/* ---------- modal ---------- */
function showModal(html) {
  var m = document.getElementById('modal'); document.getElementById('sheet').innerHTML = html; m.classList.add('show');
  m.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = closeModal; });
}
function closeModal() { document.getElementById('modal').classList.remove('show'); }
document.getElementById('modal').addEventListener('click', function (e) { if (e.target.id === 'modal') closeModal(); });

function openSignIn() {
  if (!API) { showModal('<h2>Sign in</h2><p>Sign-in is being switched on soon. Until then, your bookmarks and quiz scores are saved on this phone.</p><div class="row"><button class="btn primary" data-close>OK</button></div>'); return; }
  showModal('<h2>Sign in (optional)</h2><p class="muted small">You never need to sign in to read. Signing in just keeps your bookmarks and quiz scores private to you, on any phone.</p>' +
    '<label for="sn">Your first name (as on the team list)</label><input id="sn" maxlength="40" autocomplete="given-name">' +
    '<label for="sp">4-digit PIN</label><input id="sp" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off">' +
    '<p class="muted small">First time? Just pick any 4 digits. That becomes your PIN for next time.</p>' +
    '<div class="row"><button class="btn" data-close>Cancel</button><button class="btn primary" id="sgo">Sign in</button></div>');
  document.getElementById('sgo').onclick = function () {
    var n = document.getElementById('sn').value.trim(), p = document.getElementById('sp').value.trim();
    if (!n) { toast('Please type your first name.'); return; }
    if (!/^\d{4}$/.test(p)) { toast('The PIN is 4 numbers.'); return; }
    this.disabled = true; this.textContent = 'Checking…';
    var self = this;
    api('signin', { name: n, pin: p }).then(function (r) {
      if (r && r.ok) { rotateAnon(); lsSet('lt_user', { name: r.name, token: r.token, canReport: typeof r.canReport === 'boolean' ? r.canReport : undefined }); closeModal(); toast(r.created ? 'Welcome, ' + r.name + '! Your PIN is set.' : 'Welcome back, ' + r.name + '!'); syncMe().then(function () { route(true); }); }
      else { self.disabled = false; self.textContent = 'Sign in'; toast((r && r.message) || 'Could not sign in.', 4500); }
    }).catch(function () { self.disabled = false; self.textContent = 'Sign in'; toast('No connection. Try again in a moment.'); });
  };
}

/* ---------- search ---------- */
var STOP = 'a an the and or of to in is it for on at by with what which who how why does do this that are be as from'.split(' ');
function tokens(q) { return String(q || '').toLowerCase().replace(/[^a-z0-9\- ]+/g, ' ').split(/\s+/).filter(function (t) { return t.length > 1 && STOP.indexOf(t) < 0; }).map(function (t) { return t.length > 4 ? t.replace(/(ing|es|s)$/, '') : t; }); }
function countHits(text, t) { var m = String(text || '').toLowerCase().match(new RegExp('\\b' + t.replace(/[-]/g, '\\-'), 'g')); return m ? m.length : 0; }
function search(q) {
  var ts = tokens(q); if (!ts.length) return { pages: [], terms: [], soon: [] };
  var results = [];
  C.pages.forEach(function (p) {
    var total = 0, all = true, best = null, bestScore = 0;
    ts.forEach(function (t) {
      var s = countHits(p.Title, t) * 12 + countHits(p.Keywords, t) * 6 + countHits(p.Summary, t) * 3;
      var any = s > 0;
      SECTIONS.forEach(function (sec) { var c = countHits(p[FIELD[sec[0]]], t); if (c) any = true; s += Math.min(c, 5); });
      if (!any) all = false; total += s;
    });
    SECTIONS.forEach(function (sec) {
      var sc = 0; ts.forEach(function (t) { sc += countHits(p[FIELD[sec[0]]], t) ? 1 : 0; });
      if (sc > bestScore) { bestScore = sc; best = sec[0]; }
    });
    if (total > 0) results.push({ p: p, score: total + (all ? 100 : 0), all: all, section: best || 'beginner' });
  });
  results.sort(function (a, b) { return b.score - a.score; });
  if (results.some(function (r) { return r.all; })) results = results.filter(function (r) { return r.all; });
  var terms = C.glossary.filter(function (g) { var x = (g.Term + ' ').toLowerCase(); return ts.some(function (t) { return x.indexOf(t) >= 0; }); });
  var soon = [];
  C.chapters.forEach(function (ch) {
    if (String(ch.Status).toLowerCase() === 'live') return;
    String(ch.PlannedTopics || '').split(';').forEach(function (tp) { tp = tp.trim(); var low = tp.toLowerCase(); if (tp && ts.some(function (t) { return low.indexOf(t) >= 0; })) soon.push({ ch: ch, topic: tp }); });
  });
  return { pages: results.slice(0, 12), terms: terms.slice(0, 6), soon: soon.slice(0, 6) };
}
function snippet(text, ts) {
  var p = plain(text), low = p.toLowerCase(), at = -1;
  ts.forEach(function (t) { var i = low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; });
  var start = Math.max(0, at - 60), s = (start > 0 ? '…' : '') + p.slice(start, start + 170) + (p.length > start + 170 ? '…' : '');
  return highlight(esc(s), ts);
}
function highlight(html, ts) {
  ts.forEach(function (t) { if (t.length < 2) return; html = html.replace(new RegExp('(\\b' + t.replace(/[-]/g, '\\-') + '[a-z]*)(?![^<]*>)', 'gi'), '<mark>$1</mark>'); });
  return html;
}

/* ---------- views ---------- */
function chapterCard(ch) {
  var live = String(ch.Status).toLowerCase() === 'live';
  var n = live ? chapterPages(ch.Chapter).length : 0;
  return '<a class="card ch' + (live ? '' : ' soon') + '" href="#/c/' + ch.Chapter + '"><div class="num">' + ch.Chapter + '</div><div><h3>' + esc(ch.Title) +
    '<span class="badge ' + (live ? 'live">' + n + ' pages' : 'soon">Coming soon') + '</span></h3><p>' + esc(ch.Summary) + '</p></div></a>';
}
function azStrip() {
  var have = {}; C.glossary.forEach(function (g) { var L = g.Term.charAt(0).toUpperCase(); if (!/[A-Z]/.test(L)) L = '#'; have[L] = 1; });
  var s = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(function (L) { return have[L] ? '<a href="#/index/' + (L === '#' ? 'num' : L) + '">' + L + '</a>' : '<span>' + L + '</span>'; }).join('');
  return '<div class="az">' + s + '</div>';
}
function viewHome() {
  document.title = 'LH Learning';
  var last = lsGet('lt_last', null), lp = last && pageById(last.id);
  var u = user();
  var chips = ['TIM WOODS', '5S', 'Kaizen', 'Constraint', 'Respect', 'PDCA'];
  var h = '<section class="hero"><h1>Lighthouse Learning</h1><p>The Lighthouse way, one page at a time. Look anything up, fill in a gap, or dig deeper.</p>' +
    '<form class="search" id="hs"><input id="hq" type="search" enterkeyhint="search" placeholder="Search: a word, topic or question" aria-label="Search the book"><button>Search</button></form>' +
    '<div class="chips">' + chips.map(function (c) { return '<button class="chip" data-q="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div></section>';
  if (lp) h += '<a class="card" href="#/p/' + lp.PageID + '"><div class="small muted">Continue where you left off</div><strong>' + esc(lp.Title) + '</strong></a>';
  h += '<div class="card small"><strong>Missed a game question?</strong> Search the topic, or type the question number shown in the game (like <a href="#/search/LEAN-09">LEAN-09</a>) to go straight to the page that explains it.</div>';
  h += '<div class="sec-title">Index A–Z</div>' + azStrip() + '<p class="small"><a href="#/index">See the whole index →</a></p>';
  h += '<div class="sec-title">Chapters</div>' + C.chapters.map(chapterCard).join('');
  h += '<div class="sec-title">You</div><a class="card" href="#/me"><strong>☆ My page</strong><div class="small muted">' + (u ? 'Signed in as ' + esc(u.name) + '. ' : '') + 'Bookmarks, quiz scores, and how to add this book to your home screen.</div></a>';
  h += '<footer class="foot">' + (canReport() ? 'You are on the review team: every page has a ⚑ Something look wrong? button at the bottom.<br>' : '') + 'Content version ' + esc(C.version || '') + '</footer>';
  $app.innerHTML = h;
  document.getElementById('hs').onsubmit = function (e) { e.preventDefault(); var q = document.getElementById('hq').value.trim(); if (q) location.hash = '#/search/' + encodeURIComponent(q); };
  $app.querySelectorAll('.chip').forEach(function (b) { b.onclick = function () { location.hash = '#/search/' + encodeURIComponent(b.getAttribute('data-q')); }; });
}
function viewChapter(n) {
  var ch = chapter(n); if (!ch) return viewNotFound();
  document.title = ch.Title + ' · LH Learning';
  var live = String(ch.Status).toLowerCase() === 'live';
  logView('c', ch.Chapter);
  var h = '<div class="crumbs"><a href="#/">Home</a> › Chapter ' + ch.Chapter + '</div><h1 class="pt">' + ch.Chapter + '. ' + esc(ch.Title) + '</h1><p class="summary">' + esc(ch.Summary) + '</p>';
  if (live) {
    var sc = scores();
    h += chapterPages(n).map(function (p) {
      var s = sc[p.PageID];
      return '<a class="card" href="#/p/' + p.PageID + '"><strong>' + esc(p.Title) + '</strong>' + (isBm(p.PageID) ? ' ☆' : '') + '<div class="small muted">' + esc(p.Summary) + '</div>' + (s ? '<div class="small" style="color:var(--beg)">Your best quiz score: ' + s.best + '/' + s.outOf + '</div>' : '') + '</a>';
    }).join('');
    h += '<p class="small muted">Every page starts simple (Beginner) and goes deeper (Intermediate, Advanced). Read as far as you like.</p>';
  } else {
    h += '<div class="soonbox"><strong>Coming soon.</strong> This chapter is planned to cover:<ul>' + String(ch.PlannedTopics || '').split(';').filter(function (x) { return x.trim(); }).map(function (t) { return '<li>' + esc(t.trim()) + '</li>'; }).join('') + '</ul><a class="small" href="#/">Back to all chapters →</a></div>';
  }
  var prev = chapter(Number(n) - 1), next = chapter(Number(n) + 1);
  h += '<div class="pn">' + (prev ? '<a class="btn" href="#/c/' + prev.Chapter + '">‹ Ch. ' + prev.Chapter + '</a>' : '<span style="flex:1"></span>') + (next ? '<a class="btn" style="justify-content:flex-end" href="#/c/' + next.Chapter + '">Ch. ' + next.Chapter + ' ›</a>' : '') + '</div>';
  $app.innerHTML = h;
}
function viewPage(id, section, hl, again) {
  var pe = pageById(id); if (!pe) return viewNotFound();
  var ch = chapter(pe.Chapter);
  document.title = pe.Title + ' · LH Learning';
  lsSet('lt_last', { id: pe.PageID, t: Date.now() });
  if (!again) logView('p', pe.PageID);
  var ts = hl ? tokens(hl) : [];
  var hlf = function (html) { return ts.length ? highlight(html, ts) : html; };
  var qe = quizFor(pe.PageID);
  // Translation: show the cached translation, or English plus a "Translating..." note while the backend works.
  var code = lang(), info = langInfo(code), want = code !== 'en' && englishFor !== pe.PageID, ps = pageSig(pe);
  var t = want ? trCached(code, pe.PageID, ps) : null, on = !!t, da = on ? dirAttr(code) : '';
  var p = on ? translatedPage(pe, t) : pe, qz = on ? translatedQuiz(qe, t) : qe;
  var note = '';
  if (on) note = '<div class="trnote"' + dirAttr(code) + '>🌐 <span>' + esc(uiText('note')) + '</span><button class="btn" id="tren">' + esc(uiText('showEn')) + '</button></div>';
  else if (want && (!API || trOff)) note = '<div class="trnote">🌐 Translation into ' + esc(info[1]) + ' is being switched on soon. Showing English for now.</div>';
  else if (want) note = '<div class="trnote" id="trwait">🌐 Translating this page into ' + esc(info[1]) + '… <span class="small muted">(the first time can take a few seconds)</span></div>';
  else if (code !== 'en') note = '<div class="trnote">Showing English. <button class="btn" id="trback">Show ' + esc(info[2]) + '</button></div>';
  var h = '<div class="crumbs"><a href="#/">Home</a> › <a href="#/c/' + p.Chapter + '">Ch. ' + p.Chapter + ' ' + esc(ch ? ch.Title : '') + '</a></div>' +
    '<h1 class="pt"' + da + '>' + esc(p.Title) + '</h1><p class="summary"' + da + '>' + esc(p.Summary) + '</p>' + note +
    '<div class="toolbar"><button class="btn' + (isBm(p.PageID) ? ' on' : '') + '" id="bm">' + (isBm(p.PageID) ? '★ Bookmarked' : '☆ Bookmark') + '</button>' +
    '<button class="btn" id="langb" aria-label="Choose a language">🌐 ' + esc(info[2]) + '</button>' +
    (canReport() ? '<button class="btn" id="rep1">⚑ Something look wrong?</button>' : '') + '</div>';
  h += '<nav class="jump">' + SECTIONS.filter(function (s) { return String(p[FIELD[s[0]]] || '').trim(); }).map(function (s) { return '<a class="j-' + s[0] + '" href="#/p/' + p.PageID + '/' + s[0] + '">' + s[1] + '</a>'; }).join('') + (qz.length ? '<a class="j-quiz" href="#/p/' + p.PageID + '/quiz">Test yourself</a>' : '') + '</nav>';
  SECTIONS.forEach(function (s) {
    var txt = p[FIELD[s[0]]]; if (!String(txt || '').trim()) return;
    h += '<section class="lvl ' + s[0] + '" id="s-' + s[0] + '"><div class="lh"><h2><span class="tag"' + da + '>' + esc(on ? uiText(s[0]) : s[2]) + '</span></h2><button class="listen" data-sec="' + s[0] + '">🔊 ' + esc(on ? uiText('listen') : 'Listen') + '</button></div><div class="body"' + da + '>' + hlf(md(txt)) + '</div></section>';
  });
  if (qz.length) {
    var sc = scores()[p.PageID];
    h += '<section class="lvl quizbox" id="s-quiz"' + da + '><div class="lh"><h2><span class="tag">' + esc(on ? uiText('quiz') : 'Test yourself') + '</span></h2></div><div id="quiz"><p>' + qz.length + ' quick questions. Just for you: nothing is reported or required.' + (sc ? ' Your best so far: ' + sc.best + '/' + sc.outOf + '.' : '') + '</p><button class="btn primary" id="qstart">Start the quiz</button></div></section>';
  }
  var rel = String(p.Related || '').split(';').map(function (x) { return pageById(x.trim()); }).filter(Boolean);
  if (rel.length) h += '<div class="sec-title">Related pages</div>' + rel.map(function (r) { return '<a class="card" href="#/p/' + r.PageID + '"><strong>' + esc(r.Title) + '</strong><div class="small muted">' + esc(r.Summary) + '</div></a>'; }).join('');
  var list = chapterPages(p.Chapter), i = list.indexOf(p), prev = list[i - 1], next = list[i + 1];
  h += '<div class="pn">' + (prev ? '<a class="btn" href="#/p/' + prev.PageID + '">‹ ' + esc(prev.Title) + '</a>' : '<span style="flex:1"></span>') + (next ? '<a class="btn" style="justify-content:flex-end" href="#/p/' + next.PageID + '">' + esc(next.Title) + ' ›</a>' : '') + '</div>';
  if (canReport()) h += '<div class="reportbar"><button class="btn" id="rep2">⚑ Something look wrong? Tell us</button></div>';
  $app.innerHTML = h;
  document.getElementById('bm').onclick = function () { var on = toggleBm(p.PageID); this.className = 'btn' + (on ? ' on' : ''); this.textContent = on ? '★ Bookmarked' : '☆ Bookmark'; };
  $app.querySelectorAll('#rep1,#rep2').forEach(function (b) { b.onclick = function () { openReport(p); }; });
  $app.querySelectorAll('.listen').forEach(function (b) { b.onclick = function () { var f = FIELD[b.getAttribute('data-sec')]; speak(p[f], b, on ? code : 'en', pe[f]); }; });
  document.getElementById('langb').onclick = openLang;
  var tren = document.getElementById('tren'); if (tren) tren.onclick = function () { englishFor = pe.PageID; viewPage(id, section, hl, true); };
  var trback = document.getElementById('trback'); if (trback) trback.onclick = function () { englishFor = null; viewPage(id, section, hl, true); };
  if (want && !on && API && !trOff) {
    var myHash = location.hash;
    fetchTr(code, pe.PageID, ps).then(function () { if (location.hash === myHash && lang() === code) { var y = window.scrollY; viewPage(id, null, hl, true); window.scrollTo(0, y); } })
      .catch(function () { var w = document.getElementById('trwait'); if (w && location.hash === myHash) w.innerHTML = '🌐 ' + (trOff ? 'Translation into ' + esc(info[1]) + ' is being switched on soon.' : 'Couldn\'t translate right now.') + ' Showing English.'; });
  }
  var qs = document.getElementById('qstart'); if (qs) qs.onclick = function () { runQuiz(p, qz); };
  if (section) { var el = document.getElementById('s-' + section); if (el) setTimeout(function () { el.scrollIntoView({ behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto', block: 'start' }); }, 30); if (section === 'quiz' && qs) runQuiz(p, qz); }
  else window.scrollTo(0, 0);
}
function runQuiz(p, qz) {
  var box = document.getElementById('quiz'), answered = 0, right = 0;
  box.innerHTML = qz.map(function (q, i) {
    var letters = ['A', 'B', 'C', 'D'].filter(function (L) { return String(q[L] || '').trim(); });
    if (letters.length > 2) for (var k = letters.length - 1; k > 0; k--) { var r = Math.floor(Math.random() * (k + 1)), t = letters[k]; letters[k] = letters[r]; letters[r] = t; }
    return '<div class="q" data-i="' + i + '"><div class="qt">' + (i + 1) + '. ' + esc(q.Question) + '</div>' + letters.map(function (L) { return '<button class="opt" data-l="' + L + '">' + esc(q[L]) + '</button>'; }).join('') + '<div class="fb"></div></div>';
  }).join('') + '<div id="qres"></div>';
  box.querySelectorAll('.q').forEach(function (div) {
    var q = qz[Number(div.getAttribute('data-i'))], done = false;
    div.querySelectorAll('.opt').forEach(function (b) {
      b.onclick = function () {
        if (done) return; done = true; answered++;
        var ok = b.getAttribute('data-l') === String(q.Correct).trim().toUpperCase();
        if (ok) right++;
        div.querySelectorAll('.opt').forEach(function (o) { if (o.getAttribute('data-l') === String(q.Correct).trim().toUpperCase()) o.classList.add('right'); else if (o === b) o.classList.add('wrong'); });
        var fb = div.querySelector('.fb'); fb.className = 'fb ' + (ok ? 'ok' : 'no'); fb.innerHTML = (ok ? '✓ Right. ' : '✗ Not quite. ') + esc(q.Explanation || '');
        if (answered === qz.length) {
          saveScore(p.PageID, right, qz.length);
          document.getElementById('qres').innerHTML = '<div class="score">You got ' + right + ' out of ' + qz.length + '.' + (right === qz.length ? ' 🎉 Perfect!' : '') + '</div><button class="btn" id="qagain">Try again</button>' + (user() ? '' : ' <span class="small muted">Saved on this phone.</span>');
          document.getElementById('qagain').onclick = function () { runQuiz(p, qz); };
        }
      };
    });
  });
}
function viewSearch(q) {
  document.title = 'Search · LH Learning';
  var kq = String(q || '').trim().toUpperCase().replace(/\s+/g, '');
  var bu = null; (C.brushup || []).forEach(function (b) { if (String(b.ItemID).toUpperCase() === kq) bu = b; });
  var h = '<form class="search" id="ss" style="margin:4px 0 14px"><input id="sq" type="search" enterkeyhint="search" placeholder="Search the book" value="' + esc(q) + '" aria-label="Search the book"><button class="btn amber">Search</button></form>';
  if (!q) { h += '<p class="muted">Type a word, a topic, or a game question number (like LEAN-09).</p>' + azStrip(); }
  else {
    var r = search(q), ts = tokens(q);
    if (bu) { var bp = pageById(bu.PageID); if (bp) h += '<div class="sec-title">Game question ' + esc(bu.ItemID) + '</div><a class="card" href="#/p/' + bp.PageID + '/' + esc(bu.Section || '') + '"><strong>Brush up: ' + esc(bp.Title) + '</strong><div class="small muted">The page that explains this question.</div></a>'; }
    if (r.terms.length) h += '<div class="sec-title">In the index</div>' + r.terms.map(function (g) {
      var gp = g.PageID ? pageById(g.PageID) : null;
      return '<div class="card"><strong>' + highlight(esc(g.Term), ts) + '</strong><div>' + esc(g.Definition) + '</div>' + (gp ? '<a class="small" href="#/p/' + gp.PageID + '/' + esc(g.Section || '') + '">Read more: ' + esc(gp.Title) + ' →</a>' : '<span class="small muted">Coming soon (' + esc(String(g.Section || '').replace('ch', 'Chapter ')) + ')</span>') + '</div>';
    }).join('');
    if (r.pages.length) h += '<div class="sec-title">Pages</div>' + r.pages.map(function (x) {
      var secName = (SECTIONS.filter(function (s) { return s[0] === x.section; })[0] || [0, ''])[1];
      return '<a class="card res" href="#/p/' + x.p.PageID + '/' + x.section + '?h=' + encodeURIComponent(q) + '"><div class="rt">' + highlight(esc(x.p.Title), ts) + '</div><div class="rs">Ch. ' + x.p.Chapter + ' · ' + secName + '</div><div class="rx">' + snippet(x.p[FIELD[x.section]], ts) + '</div></a>';
    }).join('');
    if (r.soon.length) h += '<div class="sec-title">Coming soon</div>' + r.soon.map(function (s) { return '<a class="card" href="#/c/' + s.ch.Chapter + '"><strong>' + highlight(esc(s.topic), ts) + '</strong><div class="small muted">Chapter ' + s.ch.Chapter + ', ' + esc(s.ch.Title) + ' (coming soon)</div></a>'; }).join('');
    if (!bu && !r.terms.length && !r.pages.length && !r.soon.length) h += '<div class="empty">Nothing found for “' + esc(q) + '”.<br>Try a shorter word, or browse the <a href="#/index">index</a>.</div>';
    var found = r.pages.length + r.terms.length + r.soon.length + (bu ? 1 : 0);
    noteSearch(q, found, r.pages.filter(function (x) { return String(x.p.GoFurther || '').trim(); }).length);
    h += '<p class="small muted" style="margin-top:18px">Read all of that? <a id="more" href="#/more/' + encodeURIComponent(q) + '">Extra resources for “' + esc(q) + '” →</a></p>';
  }
  $app.innerHTML = h;
  var inp = document.getElementById('sq');
  document.getElementById('ss').onsubmit = function (e) { e.preventDefault(); var v = inp.value.trim(); location.hash = '#/search/' + encodeURIComponent(v); };
  if (!q) inp.focus();
}
function viewIndex(letter) {
  document.title = 'Index · LH Learning';
  var g = C.glossary.slice().sort(function (a, b) { return a.Term.toLowerCase().localeCompare(b.Term.toLowerCase()); });
  var groups = {};
  g.forEach(function (x) { var L = x.Term.charAt(0).toUpperCase(); if (!/[A-Z]/.test(L)) L = '#'; (groups[L] = groups[L] || []).push(x); });
  var h = '<div class="crumbs"><a href="#/">Home</a> › Index</div><h1 class="pt">Index A–Z</h1><p class="summary">Every term in the book, in plain words. Tap a term\'s link to read the full explanation.</p>' + azStrip() + '<div class="gl">';
  Object.keys(groups).sort(function (a, b) { return a === '#' ? -1 : b === '#' ? 1 : a.localeCompare(b); }).forEach(function (L) {
    h += '<h3 id="L-' + (L === '#' ? 'num' : L) + '">' + L + '</h3><dl>' + groups[L].map(function (x) {
      var p = x.PageID ? pageById(x.PageID) : null;
      var where = p ? '<a class="where" href="#/p/' + p.PageID + '/' + esc(x.Section || '') + '">Ch. ' + p.Chapter + ' · ' + esc(p.Title) + ' →</a>' : '<span class="where muted">Coming soon · ' + esc(String(x.Section || '').replace('ch', 'Chapter ')) + '</span>';
      return '<dt>' + esc(x.Term) + '</dt><dd>' + esc(x.Definition) + '<br>' + where + '</dd>';
    }).join('') + '</dl>';
  });
  h += '</div>';
  $app.innerHTML = h;
  if (letter) { var el = document.getElementById('L-' + letter); if (el) setTimeout(function () { el.scrollIntoView(); }, 30); } else window.scrollTo(0, 0);
}
function viewMe() {
  document.title = 'My page · LH Learning';
  var u = user(), bm = bookmarks().map(pageById).filter(Boolean), sc = scores();
  var h = '<div class="crumbs"><a href="#/">Home</a> › My page</div><h1 class="pt">☆ My page</h1>';
  h += '<div class="card">' + (u ? 'Signed in as <strong>' + esc(u.name) + '</strong>. Your bookmarks and scores are private to you. <div class="toolbar"><button class="btn" id="so">Sign out</button></div>' :
    'You don\'t need to sign in to read. Your bookmarks and quiz scores are saved on this phone. <strong>Sign in</strong> (first name + 4-digit PIN) to keep them private to you on any phone.<div class="toolbar"><button class="btn primary" id="si">Sign in</button></div>') + '</div>';
  h += '<div class="sec-title">Bookmarks</div>' + (bm.length ? bm.map(function (p) { return '<a class="card" href="#/p/' + p.PageID + '"><strong>' + esc(p.Title) + '</strong><div class="small muted">Ch. ' + p.Chapter + '</div></a>'; }).join('') : '<p class="muted small">No bookmarks yet. Tap ☆ Bookmark on any page.</p>');
  var sk = Object.keys(sc).filter(pageById);
  h += '<div class="sec-title">My quiz scores</div>' + (sk.length ? '<div class="card">' + sk.map(function (k) { return '<div>' + esc(pageById(k).Title) + ': <strong>' + sc[k].best + '/' + sc[k].outOf + '</strong></div>'; }).join('') + '</div>' : '<p class="muted small">No quizzes yet. Each page ends with an optional "Test yourself".</p>');
  h += '<div class="sec-title">Put this book on your home screen</div><div class="card small"><strong>iPhone (Safari):</strong> tap the Share button <span aria-hidden="true">⬆︎</span>, then <em>Add to Home Screen</em>.<br><strong>Android (Chrome):</strong> tap the ⋮ menu, then <em>Add to Home screen</em> or <em>Install app</em>.<br>After that, open it from the LH Learning icon. No QR code needed.</div>';
  h += '<div class="sec-title">About this book</div><div class="card small">Lighthouse Learning: the Lighthouse way, one page at a time. It is voluntary: use it to fill a gap after a game or challenge, look something up, or go deeper. Each page starts simple and goes deeper as you scroll. The 🔊 Listen button reads a section out loud. It is written only from our own meeting material and the books we use (<em>2 Second Lean</em>, <em>The Goal</em>, <em>Lean Thinking</em>, <em>It\'s Not Luck</em> and <em>Critical Chain</em>). A small review team checks the pages and flags anything that looks wrong.<br><br><strong>Languages:</strong> tap 🌐 to read pages in Punjabi, Gujarati, Hindi, Korean or Farsi (machine translation; key words stay in English).<br><strong>Privacy:</strong> the book counts which pages get read and which words people search for, using a random number made on this phone. Searches are never linked to a name. Page counts only know who you are while you are signed in.</div>';
  $app.innerHTML = h;
  var si = document.getElementById('si'); if (si) si.onclick = openSignIn;
  var so = document.getElementById('so'); if (so) so.onclick = function () { var uu = user(); if (uu) api('signout', { token: uu.token }).catch(function () {}); LS.removeItem('lt_user'); rotateAnon(); toast('Signed out. Bookmarks stay on this phone.'); viewMe(); };
}
/* ---------- extra resources + the hidden "Request a topic" key ---------- */
// Troy, Dec 1 2026: the request key must not be easy to stumble on. It only appears at the very end of the
// extra-resources page, which is reached only from a search, after the reader has scrolled past every result,
// every "Go further" list for that search and the whole reading list.
var READING = [
  ['2 Second Lean', 'Paul Akers', 'Our required reading. Small daily improvements, seeing waste, and a culture that grows people.'],
  ['The Goal', 'Eliyahu Goldratt', 'A novel about a plant manager who learns the Theory of Constraints. Chapters 10 to 12 of this book retell it.'],
  ['Lean Thinking', 'James Womack and Daniel Jones', 'The five lean principles, batch-and-queue versus flow, and real factory stories like Lantech.'],
  ['It\'s Not Luck', 'Eliyahu Goldratt', 'The sequel to The Goal: thinking tools for problems that are rules and habits, not machines.'],
  ['Critical Chain', 'Eliyahu Goldratt', 'A novel about using the Theory of Constraints to finish projects on time.']
];
function viewMore(q) {
  document.title = 'Extra resources · LH Learning';
  var r = search(q), ts = tokens(q);
  var h = '<div class="crumbs"><a href="#/">Home</a> › <a href="#/search/' + encodeURIComponent(q) + '">Search</a> › Extra resources</div><h1 class="pt">Extra resources</h1>' +
    '<p class="summary">Going further on “' + esc(q) + '”. These are the outside readings each matching page points to, then the full reading list.</p>';
  var seen = {}, gf = r.pages.filter(function (x) { return String(x.p.GoFurther || '').trim(); });
  if (gf.length) h += '<div class="sec-title">Go further, from the pages that match</div>' + gf.map(function (x) {
    return '<div class="card"><a href="#/p/' + x.p.PageID + '/gofurther"><strong>' + highlight(esc(x.p.Title), ts) + '</strong></a><div class="body small">' + md(x.p.GoFurther) + '</div></div>';
  }).join('');
  else h += '<p class="muted small">No page in the book matches “' + esc(q) + '” yet, so there are no page-specific readings.</p>';
  h += '<div class="sec-title">The reading list</div>' + READING.map(function (b) { return '<div class="card"><strong><em>' + esc(b[0]) + '</em></strong> <span class="small muted">by ' + esc(b[1]) + '</span><div class="small">' + esc(b[2]) + '</div></div>'; }).join('');
  h += '<p class="small muted">Ask Troy or a lead if you would like to borrow one of these books.</p>';
  h += '<div id="endmark" style="height:40px"></div><div id="keyslot" class="small muted" style="text-align:center;min-height:60px"></div>';
  $app.innerHTML = h;
  var shown = false, slot = document.getElementById('keyslot');
  var reveal = function () {
    if (shown) return; shown = true;
    slot.innerHTML = 'Read all of this and still want to know more?<br><button class="btn" id="rkey" aria-label="Request a topic" style="margin-top:8px">🔑</button>';
    document.getElementById('rkey').onclick = function () { openRequest(q); };
  };
  if (window.IntersectionObserver) { var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting && window.scrollY > 0) { reveal(); io.disconnect(); } }); }); io.observe(document.getElementById('endmark')); }
  window.addEventListener('scroll', function onS() { if (!document.getElementById('endmark')) { window.removeEventListener('scroll', onS); return; } var e = document.getElementById('endmark').getBoundingClientRect(); if (e.top < window.innerHeight && window.scrollY > 0) { reveal(); window.removeEventListener('scroll', onS); } });
}
function openRequest(q) {
  var u = user();
  if (!u) { showModal('<h2>🔑 Request a topic</h2><p>You have found the request key. Please sign in first (first name + 4-digit PIN) so Troy knows who is asking.</p><div class="row"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rsi">Sign in</button></div>'); document.getElementById('rsi').onclick = function () { closeModal(); openSignIn(); }; return; }
  showModal('<h2>🔑 Request a topic</h2><p class="muted small">Tell us what you want the book to explain. Troy approves or declines each request. If he approves it, Carl writes the new section and Troy checks it before it goes in the book.</p>' +
    '<label for="qq">What did you search for?</label><input id="qq" maxlength="120" value="' + esc(q) + '">' +
    '<label for="qt">What would you like to learn about?</label><textarea id="qt" maxlength="1000" placeholder="Example: How do other shops decide what size buffer to keep?"></textarea>' +
    '<p class="small muted">Sent as <strong>' + esc(u.name) + '</strong>.</p>' +
    '<div class="row"><button class="btn" data-close>Cancel</button><button class="btn amber" id="qsend">Send to Troy</button></div>');
  document.getElementById('qsend').onclick = function () {
    var text = document.getElementById('qt').value.trim();
    if (!text) { toast('Please type what you would like to learn about.'); return; }
    var req = { token: u.token, search: document.getElementById('qq').value.trim(), text: text };
    closeModal();
    var keep = function (msg) { var qq = lsGet('lt_requests', []); qq.push(req); lsSet('lt_requests', qq); toast(msg, 4500); };
    if (!API) { keep('Thanks! Saved on this phone; it will be sent as soon as requests are switched on.'); return; }
    api('request', req).then(function (r) {
      if (r && r.ok) toast('Thanks! Your request went to Troy.', 4000);
      else if (r && r.error === 'limit') toast('You have sent a lot of requests today. Please try again tomorrow.', 4500);
      else throw new Error('fail');
    }).catch(function () { keep('Saved on this phone; it will be sent to Troy as soon as it can.'); });
  };
}
function viewNotFound() { $app.innerHTML = '<div class="empty">That page isn\'t here.<br><a href="#/">Go to the home page</a></div>'; }

/* ---------- router ---------- */
var lastHash = null;
function route(force) {
  if (!C) return;
  var hsh = location.hash || '#/';
  if (!force && hsh === lastHash) return;
  lastHash = hsh;
  stopSpeech(); closeModal();
  var q = '', qi = hsh.indexOf('?'); if (qi >= 0) { q = hsh.slice(qi + 1); hsh = hsh.slice(0, qi); }
  var hl = ''; q.split('&').forEach(function (kv) { var a = kv.split('='); if (a[0] === 'h') hl = decodeURIComponent(a[1] || ''); });
  var parts = hsh.replace(/^#\/?/, '').split('/').map(function (x) { return decodeURIComponent(x); });
  if (parts[0] !== 'search') commitSearch();   // the reader opened a result before the 1.5 s were up: that search counts
  switch (parts[0]) {
    case '': viewHome(); window.scrollTo(0, 0); break;
    case 'c': viewChapter(parts[1]); window.scrollTo(0, 0); break;
    case 'p': viewPage(parts[1], parts[2], hl); break;
    case 'search': viewSearch(parts.slice(1).join('/')); window.scrollTo(0, 0); break;
    case 'index': viewIndex(parts[1]); break;
    case 'me': viewMe(); window.scrollTo(0, 0); break;
    case 'more': viewMore(parts.slice(1).join('/')); window.scrollTo(0, 0); break;
    case 'kq': var b = (C.brushup || []).filter(function (x) { return String(x.ItemID).toUpperCase() === String(parts[1]).toUpperCase(); })[0];
      if (b) { location.replace('#/p/' + b.PageID + '/' + (b.Section || '')); } else viewSearch(parts[1]); break;
    default: viewNotFound();
  }
}
window.addEventListener('hashchange', function () { route(); });
window.addEventListener('online', flushAll);
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { commitSearch(); flushSearches(); } });
if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = function () {};

var lt = document.getElementById('langtop'); if (lt) lt.onclick = openLang;
loadContent().then(function () { route(true); flushAll(); syncMe(); loadUi(); })
  .catch(function () { $app.innerHTML = '<div class="empty">Couldn\'t load the book. Check your connection and try again.</div>'; });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
})();
