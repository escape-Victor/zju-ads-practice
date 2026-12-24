/* ADS 刷题台 — 单页应用（历年真题 + 分讲练习；数据来自 assets/data.js） */
(function () {
  'use strict';

  const DATA = window.ADS_DATA || { exams: [], lectures: [], stats: {} };
  const STORE_KEY = 'ads-hub-v2';
  const TYPE_ORDER = ['tf', 'mc', 'multi', 'fill', 'prog', 'code', 'func'];
  const TYPE_INFO = {
    tf: { name: '判断题', short: '判断' },
    mc: { name: '单选题', short: '单选' },
    multi: { name: '多选题', short: '多选' },
    fill: { name: '程序填空题', short: '填空' },
    prog: { name: '编程题', short: '编程' },
    code: { name: '代码补全', short: '补全' },
    func: { name: '函数题', short: '函数' }
  };

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.prototype.slice.call((root || document).querySelectorAll(sel));
  const app = $('#app');
  const modalRoot = $('#modal-root');
  const toastEl = $('#toast');

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = sec % 60;
    return pad(h) + ':' + pad(m) + ':' + pad(s);
  }
  function fmtDate(ts) {
    if (!ts) return '—';
    try { return new Date(ts).toLocaleString('zh-CN', { hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return '—'; }
  }
  function fmtNum(n) {
    const v = Math.round((Number(n) || 0) * 100) / 100;
    return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }
  function pct(a, b) { return b > 0 ? Math.max(0, Math.min(100, Math.round(a * 100 / b))) : 0; }

  let toastTimer = null;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
  }

  /* ---------------- storage ---------------- */
  function defaultDb() {
    return { v: 2, papers: {}, history: [], lastPaperId: null, settings: { single: false, font: 15, hideClock: false, instant: false } };
  }
  function loadDb() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return defaultDb();
      const d = JSON.parse(raw);
      if (!d || typeof d !== 'object') return defaultDb();
      d.papers = d.papers || {};
      d.history = Array.isArray(d.history) ? d.history : [];
      d.lastPaperId = d.lastPaperId || null;
      d.settings = Object.assign({ single: false, font: 15, hideClock: false, instant: false }, d.settings || {});
      return d;
    } catch (e) { return defaultDb(); }
  }
  let db = defaultDb();
  let storageOk = true;
  try { db = loadDb(); } catch (e) { storageOk = false; }
  let saveTimer = null;
  function saveDb() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); }
    catch (e) { if (storageOk) { storageOk = false; toast('浏览器不允许本地保存，进度无法持久化'); } }
  }
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDb, 200);
  }
  function getState(paperId) {
    if (!db.papers[paperId]) {
      db.papers[paperId] = { ans: {}, drafts: {}, instant: {}, done: false, seconds: 0, started: false, lastType: null, lastPos: 0, submittedAt: null, result: null };
    }
    const st = db.papers[paperId];
    st.ans = st.ans || {}; st.drafts = st.drafts || {}; st.instant = st.instant || {};
    return st;
  }

  /* ---------------- registry & preprocessing ---------------- */
  const REG = {};
  const EXAM_LIST = DATA.exams || [];
  const LECTURE_LIST = DATA.lectures || [];

  function isGradableDef(q) {
    if (q.ungraded) return false;
    if (q.type === 'tf' || q.type === 'mc' || q.type === 'multi') return !!q.answer && q.answer !== '?';
    if (q.type === 'fill') {
      const ans = Array.isArray(q.answers) ? q.answers : (Array.isArray(q.answer) ? q.answer : (q.answer ? [q.answer] : []));
      return ans.length > 0;
    }
    return false;
  }
  function qAnswers(q) {
    if (q.type === 'fill') {
      if (Array.isArray(q.answers)) return q.answers;
      if (Array.isArray(q.answer)) return q.answer;
      return q.answer ? [q.answer] : [];
    }
    return q.answer ? [String(q.answer)] : [];
  }
  function qMaxDef(q) {
    if (!isGradableDef(q)) return 0;
    if (q.type === 'fill') {
      const ans = qAnswers(q);
      const bs = Array.isArray(q.blanks) ? q.blanks : [];
      if (bs.length === ans.length && bs.every(function (b) { return b && b.score != null && !isNaN(Number(b.score)); })) {
        return bs.reduce(function (a, b) { return a + Number(b.score); }, 0);
      }
      return Number(q.score) || 0;
    }
    return Number(q.score) || 0;
  }
  function mdLite(text) {
    return String(text || '').split(/\n{2,}/).map(function (p) { return '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>'; }).join('');
  }
  function prepPaper(paper, kind) {
    paper.registryKind = kind;
    if (kind === 'lecture') paper.kind = 'lecture';
    paper.questions = paper.questions || [];
    paper.qByKey = {};
    paper.questions.forEach(function (q, i) {
      q._key = q.id || (paper.key + '#' + i);
      if (paper.qByKey[q._key]) q._key = q._key + '#' + i;
      paper.qByKey[q._key] = q;
      q._idx = i;
      if (!q.stem_html) q.stem_html = mdLite(q.stem_md || '');
      if (!q.options_html || !q.options_html.length) {
        const src = q.options || q.options_plain || [];
        q.options_html = src.map(function (o) { return '<p>' + esc(o) + '</p>'; });
      }
      if (q.type === 'fill' && !Array.isArray(q.answers)) {
        q.answers = Array.isArray(q.answer) ? q.answer : (q.answer ? [q.answer] : []);
      }
      q._gradable = isGradableDef(q);
      q._max = qMaxDef(q);
    });
    paper.types = TYPE_ORDER.filter(function (t) { return paper.questions.some(function (q) { return q.type === t; }); });
    if (kind === 'exam') {
      paper.title = paper.label || [paper.year, paper.term].join(' ').trim();
      paper.sub = [paper.kind === 'midterm' ? '期中' : '期末', [paper.year, paper.term].filter(Boolean).join(' '), paper.class_name || '', paper.source || ''].filter(Boolean).join(' · ');
    } else {
      paper.title = '第 ' + paper.no + ' 讲 · ' + paper.title_zh;
      paper.sub = paper.title_en + ' · 作业 / 小测分讲练习';
    }
    return paper;
  }
  EXAM_LIST.forEach(function (e) {
    e.key = e.id;
    REG[e.key] = prepPaper(e, 'exam');
  });
  LECTURE_LIST.forEach(function (l) {
    l.key = 'lec-' + l.no;
    REG[l.key] = prepPaper(l, 'lecture');
  });

  function getPaper(pid) { return REG[pid] || null; }
  function typeQuestions(paper, type) { return paper.questions.filter(function (q) { return q.type === type; }); }
  function isAnswered(q, st) {
    if (!q._gradable) {
      if (q.type === 'fill' && !q.answers.length) return false;
      if (q.type === 'prog' || q.type === 'func' || q.type === 'code') return !!((st.drafts || {})[q._key] || '').trim();
      return false;
    }
    const a = st.ans[q._key];
    if (q.type === 'fill') return Array.isArray(a) && a.some(function (x) { return String(x || '').trim() !== ''; });
    if (q.type === 'multi') return Array.isArray(a) && a.length > 0;
    return !!a;
  }
  function normBlank(s) {
    return String(s == null ? '' : s).replace(/\s+/g, '').replace(/;+$/g, '').toLowerCase();
  }
  function blankCorrect(q, i, val) {
    const ref = qAnswers(q)[i];
    if (ref == null) return false;
    const alts = (q.blank_accept && q.blank_accept[i]) ? q.blank_accept[i] : [ref];
    const nv = normBlank(val);
    return alts.some(function (r) { return normBlank(r) === nv; });
  }
  function calcQuestion(q, st) {
    const out = { gradable: !!q._gradable, got: 0, max: q._max || 0, correct: false, answered: isAnswered(q, st), blankResults: [] };
    if (!q._gradable) return out;
    if (q.type === 'fill') {
      const ans = qAnswers(q);
      const bs = Array.isArray(q.blanks) ? q.blanks : [];
      let each = q._max / Math.max(1, ans.length);
      const vals = st.ans[q._key] || [];
      let allOk = true;
      ans.forEach(function (ref, i) {
        const ok = blankCorrect(q, i, vals[i] || '');
        out.blankResults.push(ok);
        const sc = (bs.length === ans.length && bs[i] && bs[i].score != null) ? Number(bs[i].score) : each;
        if (ok) out.got += sc; else allOk = false;
      });
      out.correct = allOk;
      out.got = Math.min(out.max, out.got);
      return out;
    }
    const ua = st.ans[q._key];
    const correct = q.type === 'multi' ? (Array.isArray(ua) && qAnswers(q)[0] && ua.slice().sort().join('') === String(qAnswers(q)[0]).split('').sort().join('')) : (ua === q.answer);
    out.correct = !!correct;
    if (correct) out.got = out.max;
    return out;
  }
  function calcResult(paper, st) {
    const res = { total: 0, max: 0, correct: 0, n: 0, empty: 0, byKey: {} };
    paper.questions.forEach(function (q) {
      if (!q._gradable) return;
      res.n += 1;
      res.max += q._max;
      const r = calcQuestion(q, st);
      res.byKey[q._key] = r;
      res.total += r.got;
      if (r.correct) res.correct += 1;
      if (!r.answered) res.empty += 1;
    });
    res.total = Math.round(res.total * 100) / 100;
    res.max = Math.round(res.max * 100) / 100;
    return res;
  }
  function isInstantMode() { return !!db.settings.instant; }
  function instantGraded(q, st) {
    return !!(isInstantMode() && q && q._gradable && st && st.instant && st.instant[q._key]);
  }
  function resultShownFor(q, st, done) {
    return !!done || instantGraded(q, st);
  }
  function allInstantGraded(paper, st) {
    const gradable = paper.questions.filter(function (q) { return q._gradable; });
    return gradable.length > 0 && gradable.every(function (q) { return !!st.instant[q._key]; });
  }
  function hasPaperProgress(st) {
    if (!st) return false;
    if (st.done || (st.instant && Object.keys(st.instant).length)) return true;
    if (st.ans) {
      return Object.keys(st.ans).some(function (k) {
        const a = st.ans[k];
        return Array.isArray(a) ? a.some(function (x) { return String(x == null ? '' : x).trim() !== ''; }) : !!a;
      });
    }
    return false;
  }
  function paperStats(paper) {
    const st = db.papers[paper.key];
    let gradable = 0, answered = 0, totalQ = paper.questions.length;
    paper.questions.forEach(function (q) {
      if (q._gradable) gradable += 1;
    });
    if (st) {
      paper.questions.forEach(function (q) { if (isAnswered(q, st)) answered += 1; });
    }
    const done = !!(st && st.done);
    const result = done ? (st.result || calcResult(paper, st)) : null;
    return { totalQ: totalQ, gradable: gradable, answered: answered, done: done, result: result };
  }

  /* ---------------- view state / clock ---------------- */
  let view = { mode: 'overview', tab: 'exams', filter: 'all', paperId: null, type: null, pos: 0, settingsOpen: false };
  let currentPaper = null;
  let clockStart = 0;
  let clockPaperId = null;

  function elapsedOf(st) { return (st.seconds || 0) + (clockStart && clockPaperId && clockPaperId === currentPaper?.key ? (Date.now() - clockStart) / 1000 : 0); }
  function pauseClock() {
    if (clockStart && clockPaperId) {
      const st = getState(clockPaperId);
      st.seconds = (st.seconds || 0) + (Date.now() - clockStart) / 1000;
      clockStart = 0; clockPaperId = null;
      saveDb();
    }
  }
  function resumeClock() {
    if (!currentPaper) return;
    const st = getState(currentPaper.key);
    if (!st.done && !clockStart && !document.hidden) { clockStart = Date.now(); clockPaperId = currentPaper.key; }
  }
  function currentElapsed() {
    if (!currentPaper) return 0;
    const st = getState(currentPaper.key);
    if (clockStart && clockPaperId === currentPaper.key) return (st.seconds || 0) + (Date.now() - clockStart) / 1000;
    return st.seconds || 0;
  }
  setInterval(function () {
    if (!currentPaper || view.mode !== 'paper') return;
    const st = getState(currentPaper.key);
    if (st.done) return;
    const txt = $('.timer-text');
    if (txt) txt.textContent = fmtClock(currentElapsed());
    if (clockStart && Date.now() - clockStart > 15000) {
      st.seconds = currentElapsed(); clockStart = Date.now(); saveDb();
    }
  }, 1000);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) pauseClock();
    else if (view.mode === 'paper' && currentPaper) resumeClock();
  });
  window.addEventListener('pagehide', pauseClock);
  window.addEventListener('beforeunload', pauseClock);

  /* ---------------- MathJax ---------------- */
  function scheduleTypeset(el) {
    const target = el || app;
    const run = function () {
      if (window.MathJax && window.MathJax.typesetPromise) {
        try { window.MathJax.typesetPromise([target]).catch(function () {}); } catch (e) {}
      }
    };
    if (window.MathJax && window.MathJax.typesetPromise) run();
    else setTimeout(run, 250);
  }

  /* ---------------- modal ---------------- */
  let modalHandlers = {};
  function openModal(html, handlers) {
    modalHandlers = handlers || {};
    modalRoot.innerHTML = '<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal" role="dialog" aria-modal="true">' + html + '</div></div>';
    const first = modalRoot.querySelector('button, [href], input');
    if (first) setTimeout(function () { try { first.focus(); } catch (e) {} }, 30);
  }
  function closeModal() { modalRoot.innerHTML = ''; modalHandlers = {}; }
  function isModalOpen() { return !!modalRoot.firstChild; }

  /* ---------------- overview ---------------- */
  function totals() {
    let totalQ = 0, attempted = 0, gradableTotal = 0, donePapers = 0;
    EXAM_LIST.forEach(function (e) { totalQ += e.questions.length; });
    LECTURE_LIST.forEach(function (l) { totalQ += l.questions.length; });
    Object.keys(REG).forEach(function (k) {
      const p = REG[k], s = paperStats(p);
      attempted += s.answered; gradableTotal += s.gradable;
      if (s.done) donePapers += 1;
    });
    return { totalQ: totalQ, attempted: attempted, gradableTotal: gradableTotal, donePapers: donePapers, submitted: db.history.length };
  }
  function typeTagsHtml(qs) {
    const counts = {};
    qs.forEach(function (q) { counts[q.type] = (counts[q.type] || 0) + 1; });
    return TYPE_ORDER.filter(function (t) { return counts[t]; }).map(function (t) {
      return '<span class="tag">' + TYPE_INFO[t].short + ' ' + counts[t] + '</span>';
    }).join('');
  }
  var ROW_ICON = '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><path d="M14 3v6h6"></path><path d="M8 13h8M8 17h5"></path></svg>';
  var ARROW_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
  var OVERVIEW_KINDS = { tf: '判断', mc: '单选', multi: '多选', fill: '程序填空', prog: '编程', code: '代码补全', func: '函数' };
  function typeIconHtml(t) {
    var icons = { tf: '✓✗', mc: 'A.', multi: '☑', fill: '</>', prog: '</>', code: '{}', func: 'ƒ' };
    return '<span class="type-ico">' + esc(icons[t] || '') + '</span>';
  }
  var EXAM_WARNINGS = {
    'final-2021-22': '缺单选及函数题正文',
    'final-2019-20': '单选第 18 题不计分',
    'final-2023-24': '仅存档单选 20 题 + 程序填空 1 题',
    'midterm-2025-26-ch': '原卷缺 2-1 选项',
    'midterm-2026-zgc': '与 2025–26 毛宇尘 / 陈林班同卷',
    'midterm-2025-26-yy': '原卷未标分值，已按题型折算'
  };
  function overviewKinds(qs) {
    var counts = {};
    qs.forEach(function (q) { counts[q.type] = (counts[q.type] || 0) + 1; });
    return TYPE_ORDER.filter(function (t) { return counts[t]; }).map(function (t) { return OVERVIEW_KINDS[t] || TYPE_INFO[t].short; }).join(' · ');
  }
  function truncateText(s, n) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  function rowStatusHtml(s) {
    if (s.done) return '<div class="col-status status"><i></i>已提交</div>';
    if (s.answered > 0) return '<div class="col-status status"><i></i>作答中</div>';
    return '<div class="col-status status"><i></i>未开始</div>';
  }
  function renderOverview() {
    currentPaper = null;
    renderHeader(null);
    app.className = 'pt-main';
    app.innerHTML =
      '<div class="homebg"><main id="lobby">' +
        '<div class="homehead"><h1>' + (view.tab === 'lectures' ? '分讲练习' : '试卷概览') + '</h1><span class="countlabel" id="overviewCount"></span></div>' +
        '<div id="overviewBody"></div>' +
        '<p class="homefoot">进度保存在此浏览器中。试卷右上角可切换「整卷提交 / 即时批改」模式；未作答或答错的题目可展开参考解析。</p>' +
      '</main></div>';
    renderOverviewBody();
  }
  function renderOverviewBody() {
    const body = $('#overviewBody');
    if (!body) return;
    const isLec = view.tab === 'lectures';
    const allList = isLec ? LECTURE_LIST : EXAM_LIST;
    let doneCount = 0;
    allList.forEach(function (p) { if (paperStats(p).done) doneCount += 1; });
    const countEl = $('#overviewCount');
    if (countEl) countEl.textContent = '已提交 ' + doneCount + ' / ' + allList.length + ' ' + (isLec ? '讲' : '套');
    const mids = EXAM_LIST.filter(function (e) { return e.kind === 'midterm'; }).length;
    const finals = EXAM_LIST.filter(function (e) { return e.kind !== 'midterm'; }).length;
    let switches = '<div class="switches">' +
      '<button type="button" data-action="switch-tab" data-tab="exams" class="' + (!isLec ? 'sel' : '') + '">历年真题 <small>' + EXAM_LIST.length + '</small></button>' +
      '<button type="button" data-action="switch-tab" data-tab="lectures" class="' + (isLec ? 'sel' : '') + '">分讲练习 <small>' + LECTURE_LIST.length + '</small></button>';
    if (!isLec) {
      switches += '<div class="switches-right">' +
        '<button type="button" class="' + (view.filter === 'all' ? 'on' : '') + '" data-action="filter" data-filter="all">全部 ' + EXAM_LIST.length + '</button>' +
        '<button type="button" class="' + (view.filter === 'midterm' ? 'on' : '') + '" data-action="filter" data-filter="midterm">期中 ' + mids + '</button>' +
        '<button type="button" class="' + (view.filter === 'final' ? 'on' : '') + '" data-action="filter" data-filter="final">期末 ' + finals + '</button>' +
      '</div>';
    }
    switches += '</div>';
    let rowsHtml = '';
    if (isLec) {
      rowsHtml = '<section class="sheets mode0">' +
        '<div class="sheet labels lecture-sheet"><div>讲次</div><div>主题 / 内容</div><div>客观题进度</div><div>状态</div><div>操作</div></div>' +
        LECTURE_LIST.map(function (l) {
          const s = paperStats(l);
          const rowCls = s.done ? 'st3' : (s.answered > 0 ? 'st2' : 'st1');
          const p = s.done ? 100 : pct(s.answered, s.gradable || s.totalQ);
          const chips = (l.sets || []).map(function (set) {
            return '<span>' + esc(set.kind) + ' ' + esc(set.short) + ' · ' + set.count + ' 题</span>';
          }).join('');
          const action = s.done ? '查看详情' : (s.answered > 0 ? '继续练习' : '进入练习');
          return '<a class="sheet entry lecture-sheet ' + rowCls + '" href="#/paper/' + encodeURIComponent(l.key) + '">' +
            '<div class="col-year schoolyear"><span class="sy-icon">' + ROW_ICON + '</span><span class="sy-text"><span class="sy-main">第 ' + l.no + ' 讲</span></span></div>' +
            '<div class="col-kinds"><div class="kinds-title">' + esc(l.title_zh) + '</div><div class="kinds">' + esc(l.title_en) + (chips ? '<div class="set-tags">' + chips + '</div>' : '') + '</div></div>' +
            '<div class="col-meter meter"><span class="rail"><b style="width:' + p + '%"></b></span><span class="digits">' + s.answered + ' / ' + (s.gradable || s.totalQ) + '</span></div>' +
            rowStatusHtml(s) +
            '<div class="col-action"><span class="enter">' + action + ARROW_ICON + '</span></div>' +
          '</a>';
        }).join('') +
      '</section>';
    } else {
      let list = EXAM_LIST;
      if (view.filter !== 'all') list = EXAM_LIST.filter(function (e) { return e.kind === view.filter; });
      if (!list.length) {
        body.innerHTML = switches + '<section class="sheets mode0"><div class="emptylist"><p>暂无符合条件的试卷</p><a class="btn outline" href="#/overview/exams">查看全部试卷</a></div></section>';
        return;
      }
      rowsHtml = '<section class="sheets mode0">' +
        '<div class="sheet labels"><div>学年 / 学期</div><div>试卷内容</div><div>客观题进度</div><div>状态</div><div>操作</div></div>' +
        list.map(function (e) {
          const s = paperStats(e);
          const rowCls = s.done ? 'st3' : (s.answered > 0 ? 'st2' : 'st1');
          const p = s.done ? 100 : pct(s.answered, s.gradable || s.totalQ);
          const action = s.done ? '查看详情' : (s.answered > 0 ? '继续答题' : '开始答题');
          const warn = EXAM_WARNINGS[e.key] ? '<small class="warn">' + esc(EXAM_WARNINGS[e.key]) + '</small>' : '';
          return '<a class="sheet entry ' + rowCls + '" href="#/paper/' + encodeURIComponent(e.key) + '" title="' + esc((e.source || '') + ' ' + (e.note || '')) + '">' +
            '<div class="col-year schoolyear"><span class="sy-icon">' + ROW_ICON + '</span><span class="sy-text"><span class="sy-main">' + esc((e.year || '').replace('-', '–')) + '<em>' + esc(e.term || '') + '</em></span></span></div>' +
            '<div class="col-kinds"><div class="kinds-title">' + esc(e.title) + '</div><div class="kinds">' + esc(overviewKinds(e.questions)) + warn + '</div></div>' +
            '<div class="col-meter meter"><span class="rail"><b style="width:' + p + '%"></b></span><span class="digits">' + s.answered + ' / ' + (s.gradable || s.totalQ) + '</span></div>' +
            rowStatusHtml(s) +
            '<div class="col-action"><span class="enter">' + action + ARROW_ICON + '</span></div>' +
          '</a>';
        }).join('') +
      '</section>';
    }
    body.innerHTML = switches + rowsHtml;
  }
  function examCardHtml(e) {
    const s = paperStats(e);
    const isMid = e.kind === 'midterm';
    const p = s.done ? 100 : pct(s.answered, s.gradable || s.totalQ);
    let status = '';
    if (s.done) status = '<span class="more badge green">已提交</span>';
    else if (s.answered > 0) status = '<span class="more">进行中</span>';
    let footScore;
    if (s.done && s.result) footScore = '得分 <span class="score">' + fmtNum(s.result.total) + '</span> / ' + fmtNum(s.result.max);
    else if (s.answered > 0) footScore = '已答 <span class="num">' + s.answered + '</span> 题';
    else footScore = '尚未开始';
    return '<article class="paper-card ' + (s.done ? 'done' : '') + '">' +
      '<div class="paper-top">' +
        '<span class="badge ' + (isMid ? 'blue' : 'gray') + '">' + (isMid ? '期中' : '期末') + '</span>' +
        '<span class="badge gray">' + esc([e.year, e.term].filter(Boolean).join(' ')) + '</span>' +
        (e.class_name ? '<span class="badge green">' + esc(e.class_name) + '</span>' : '') +
        status +
      '</div>' +
      '<h3 class="paper-title">' + esc(e.title) + '</h3>' +
      '<p class="paper-sub">' + esc(e.note || e.source || '') + '</p>' +
      '<div class="paper-meta">' + typeTagsHtml(e.questions) + '</div>' +
      '<div class="progress-row"><div class="progress"><i style="width:' + p + '%"></i></div><span class="num">' + s.answered + ' / ' + (s.gradable || s.totalQ) + '</span></div>' +
      '<div class="paper-foot"><div class="score-line">' + footScore + '</div>' +
        '<a class="btn ' + (s.done ? 'soft' : 'primary') + ' sm" href="#/paper/' + encodeURIComponent(e.key) + '">' + (s.done ? '查看试卷' : s.answered > 0 ? '继续答题' : '开始答题') + '</a>' +
      '</div>' +
    '</article>';
  }
  function renderExamGrid() {
    const wrap = $('#examGridWrap');
    if (!wrap) return;
    let groups;
    if (view.filter === 'all') {
      groups = [
        { title: '期中真题', list: EXAM_LIST.filter(function (e) { return e.kind === 'midterm'; }) },
        { title: '期末真题', list: EXAM_LIST.filter(function (e) { return e.kind !== 'midterm'; }) }
      ].filter(function (g) { return g.list.length; });
    } else {
      groups = [{ title: view.filter === 'midterm' ? '期中真题' : '期末真题', list: EXAM_LIST.filter(function (e) { return e.kind === view.filter; }) }];
    }
    if (!groups.length) { wrap.innerHTML = '<div class="empty-state">暂无试卷。</div>'; return; }
    wrap.innerHTML = groups.map(function (g) {
      return '<div class="section-bar" style="margin-top:6px"><h2>' + g.title + '</h2><span class="hint">共 ' + g.list.length + ' 套</span></div>' +
        '<div class="card-grid" style="margin-bottom:22px">' + g.list.map(examCardHtml).join('') + '</div>';
    }).join('');
  }
  function renderLectures(body) {
    renderOverviewBody();
  }

  /* ---------------- header ---------------- */
  var LOCAL_TAG = '<span class="local-tag"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5c2.8-.9 5.3-.6 8 1.1v12c-2.7-1.7-5.2-2-8-1.1z"></path><path d="M20 5.5c-2.8-.9-5.3-.6-8 1.1v12c2.7-1.7 5.2-2 8-1.1z"></path><path d="M7 9h3M7 12h3M14 9h3M14 12h3"></path></svg>本地练习</span>';
  var GEAR_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>';
  var CLOCK_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path></svg>';
  function renderHeader(paper, st) {
    const back = $('#headerBack'), title = $('#headerTitle'), tools = $('#headerTools');
    if (!tools) return;
    if (!paper) {
      if (back) back.classList.add('hidden');
      if (title) title.textContent = '浙江大学《高级数据结构与算法分析》';
      tools.innerHTML = LOCAL_TAG;
      return;
    }
    if (back) back.classList.remove('hidden');
    if (title) title.textContent = '浙江大学 · ' + paper.title;
    const state = st || getState(paper.key);
    const done = !!state.done;
    const instant = isInstantMode();
    const timerStyle = db.settings.hideClock ? ' style="display:none"' : '';
    tools.innerHTML =
      '<span class="practiceState' + (done ? ' done' : '') + '">' + (done ? '已提交' : '作答中') + '</span>' +
      '<span class="timer"' + timerStyle + '>' + CLOCK_ICON + '<span class="timer-text">' + fmtClock(elapsedOf(state)) + '</span></span>' +
      '<button type="button" class="mode-switch" data-action="toggle-mode" aria-label="切换批改模式" title="点击切换：整卷提交 / 即时批改">' +
        '<span class="mode-opt' + (!instant ? ' on' : '') + '">整卷提交</span>' +
        '<span class="mode-opt' + (instant ? ' on' : '') + '">即时批改</span>' +
      '</button>' +
      (done
        ? '<button type="button" class="btn outline sm" data-action="open-result">本卷详情</button><button type="button" class="btn danger sm" data-action="restart">重做</button>'
        : '<button type="button" class="btn outline sm" data-action="paper-info">本卷详情</button><button type="button" class="btn primary sm" data-action="submit">' + (instant ? '交卷并记录' : '提交客观题') + '</button>') +
      '<div class="settings-wrap">' +
        '<button type="button" class="circleBtn" data-action="toggle-settings" aria-label="设置" title="设置">' + GEAR_ICON + '</button>' +
        '<div id="settingsPanel" class="settings-panel hidden"></div>' +
      '</div>' + LOCAL_TAG;
  }

  /* ---------------- paper ---------------- */
  function renderPaper(pid) {
    const paper = getPaper(pid);
    if (!paper) { location.hash = '#/overview/exams'; return; }
    if (!paper.types.length) { app.innerHTML = '<div class="emptylist">本卷暂无题目。</div>'; return; }
    currentPaper = paper;
    view.mode = 'paper'; view.paperId = pid; view.settingsOpen = false;
    db.lastPaperId = pid; saveSoon();
    const st = getState(pid);
    const types = paper.types;
    if (!view.type || types.indexOf(view.type) === -1) {
      view.type = (st.lastType && types.indexOf(st.lastType) !== -1) ? st.lastType : types[0];
    }
    const qs = typeQuestions(paper, view.type);
    view.pos = Math.max(0, Math.min(Number(st.lastPos) || 0, Math.max(0, qs.length - 1)));
    if (st.done && !st.result) st.result = calcResult(paper, st);
    renderHeader(paper, st);
    app.className = 'pt-main paper-mode';
    app.innerHTML =
      '<div class="paper-layout">' +
        '<aside class="paper-side" id="paperSide"></aside>' +
        '<section class="paper-main" id="paperMain"></section>' +
      '</div>';
    renderSidebar();
    renderMain();
    resumeClock();
    scheduleTypeset(app);
    updateNav();
  }
  function resultStripHtml(paper, res, st) {
    return '<div class="result-strip">' +
      '<span>已提交</span><strong>得分 ' + fmtNum(res.total) + ' / ' + fmtNum(res.max) + '</strong>' +
      '<span>答对 ' + res.correct + ' / ' + res.n + ' 题</span>' +
      '<span>用时 ' + fmtClock(st.seconds || 0) + '</span>' +
      (res.empty ? '<span>未作答 ' + res.empty + ' 题</span>' : '') +
      '<span class="muted">' + (paper.kind === 'lecture' ? '分讲练习成绩已保存' : '成绩已保存，点击题目下方“查看解析”复习错题') + '</span>' +
    '</div>';
  }
  function renderSidebar() {
    const side = $('#paperSide'); if (!side || !currentPaper) return;
    const paper = currentPaper, st = getState(paper.key), done = !!st.done;
    const instant = isInstantMode();
    const types = paper.types;
    const typeNav = types.map(function (t) {
      const qs = typeQuestions(paper, t);
      let answered = 0;
      qs.forEach(function (q) { if (isAnswered(q, st)) answered += 1; });
      return '<button type="button" class="type-btn ' + (t === view.type ? 'active' : '') + '" data-action="switch-type" data-type="' + t + '">' +
        typeIconHtml(t) + '<span>' + TYPE_INFO[t].name + '</span><span class="count">' + answered + ' / ' + qs.length + '</span></button>';
    }).join('');
    const qs = typeQuestions(paper, view.type);
    const nums = qs.map(function (q, i) {
      let cls = 'num-btn';
      const shown = resultShownFor(q, st, done);
      if (shown && q._gradable) cls += calcQuestion(q, st).correct ? ' right' : ' wrong';
      else if (shown && !q._gradable) cls += '';
      else if (isAnswered(q, st)) cls += ' answered';
      if (i === view.pos) cls += ' here';
      return '<button type="button" class="' + cls + '" data-action="jump" data-index="' + i + '" title="第 ' + (i + 1) + ' 题">' + (i + 1) + '</button>';
    }).join('');
    let totalMax = 0;
    qs.forEach(function (q) { if (q._gradable) totalMax += q._max || 0; });
    side.innerHTML =
      '<div class="side-card">' +
        '<p class="side-title side-title-row"><span>题目总览</span><span class="side-count-label">作答 / 题数</span></p>' +
        '<div class="type-nav">' + typeNav + '</div>' +
      '</div>' +
      '<div class="side-card side-numbers">' +
        '<p class="side-title side-title-row"><span>' + esc(TYPE_INFO[view.type].name) + '</span><span class="side-legend-label">图例</span></p>' +
        '<div class="num-grid" id="numGrid">' + nums + '</div>' +
        '<p class="side-hint">' +
          '<span class="legend-dot answered"></span>已答 ' +
          '<span class="legend-dot right"></span>正确 ' +
          '<span class="legend-dot wrong"></span>错误' +
        '</p>' +
        (instant ? '<p class="side-mode-hint">即时批改：判断题 / 单选题选择后立即判分；多选与程序填空点击“批改本题”。</p>' : '') +
        '<div class="side-total">共 ' + fmtNum(totalMax) + ' 分</div>' +
      '</div>';
  }
  function scrollPaperTop() {
    const sc = $('#paperScroll');
    if (sc) sc.scrollTop = 0;
    else window.scrollTo(0, 0);
  }
  function renderMain() {
    const main = $('#paperMain'); if (!main || !currentPaper) return;
    const paper = currentPaper, st = getState(paper.key), done = !!st.done;
    const qs = typeQuestions(paper, view.type);
    if (!qs.length) { main.innerHTML = '<div class="emptylist"><p>本卷暂无此类题目。</p></div>'; return; }
    if (view.pos < 0) view.pos = 0;
    if (view.pos > qs.length - 1) view.pos = qs.length - 1;
    const single = !!db.settings.single;
    const list = single ? [qs[view.pos]] : qs;
    const res = done ? (st.result || calcResult(paper, st)) : null;
    const navTitle = TYPE_INFO[view.type].name + '（' + qs.length + ' 题' + (single ? ' · 单题 ' + (view.pos + 1) + '/' + qs.length : '') + '）';
    const fullSource = [paper.source || paper.sub || '', paper.note || ''].filter(Boolean).join(' · ');
    const sourceLine = truncateText(fullSource, 120);
    main.innerHTML =
      '<div class="paper-navbar">' +
        '<span class="nav-type">‹ ' + esc(TYPE_INFO[view.type].short) + '</span>' +
        '<span class="nav-title">' + navTitle + '</span>' +
        '<div class="nav-arrows">' +
          '<button type="button" class="nav-link" data-action="prev-q">‹ 上一题</button>' +
          '<button type="button" class="nav-link" data-action="next-q">下一题 ›</button>' +
        '</div>' +
      '</div>' +
      '<div class="desc-tabs">' +
        '<span class="desc-tab">题目描述</span>' +
        '<button type="button" class="fullscreen-btn" data-action="fullscreen"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"></path></svg>全屏浏览</button>' +
      '</div>' +
      '<div class="paper-scroll" id="paperScroll">' +
        (done ? resultStripHtml(paper, res, st) : '') +
        '<div class="paper-source-line" title="' + esc(fullSource) + '">' + esc(sourceLine) + '</div>' +
        '<div id="questions">' + list.map(function (q) {
          return renderQuestion(q, qs.indexOf(q), done, st);
        }).join('') + '</div>' +
      '</div>' +
      '<div class="paper-footer">' +
        '<button type="button" class="nav-link" data-action="prev-q">‹ 上一题</button>' +
        '<div class="footer-mid">' +
          '<button type="button" class="btn primary" data-action="save-paper">保存</button>' +
          '<label class="side-check"><input type="checkbox" data-action="toggle-single" ' + (db.settings.single ? 'checked' : '') + '> 单题作答</label>' +
        '</div>' +
        '<button type="button" class="nav-link" data-action="next-q">下一题 ›</button>' +
      '</div>';
    hydrateFillInputs();
    scheduleTypeset(main);
  }
  function answerIncludes(q, key) {
    if (q.type === 'multi') {
      const a = qAnswers(q)[0] || '';
      return a.indexOf(key) !== -1;
    }
    return String(q.answer) === key;
  }
  function renderQuestion(q, idx, done, st) {
    const isChoice = q.type === 'tf' || q.type === 'mc' || q.type === 'multi';
    const isFill = q.type === 'fill';
    const isRef = q.type === 'prog' || q.type === 'func' || q.type === 'code';
    const gradable = q._gradable;
    const ua = st.ans[q._key];
    const instant = isInstantMode();
    const showResult = resultShownFor(q, st, done);
    let optsHtml = '';
    if (isChoice) {
      const opts = q.options_html || [];
      const multi = q.type === 'multi';
      const rows = [];
      const n = q.type === 'tf' ? 2 : Math.max(opts.length, (q.options_plain || []).length);
      for (let i = 0; i < n; i++) {
        const key = q.type === 'tf' ? (i === 0 ? 'T' : 'F') : String.fromCharCode(65 + i);
        const selected = multi ? (Array.isArray(ua) && ua.indexOf(key) !== -1) : ua === key;
        const correct = showResult && gradable && answerIncludes(q, key);
        const wrongPick = showResult && selected && !correct;
        const missed = showResult && correct && !selected;
        const cls = ['opt-label', selected ? 'checked' : '', correct ? 'correct' : '', wrongPick ? 'wrong' : '', missed ? 'missed' : '', showResult ? 'disabled' : ''].filter(Boolean).join(' ');
        const bodyHtml = q.type === 'tf' ? '' : (opts[i] || esc((q.options_plain || [])[i] || ''));
        const optText = String((q.options_plain || [])[i] || '').replace(/\s+/g, '');
        const optWidth = q.type === 'tf' ? '25%' : (optText.length <= 14 ? '25%' : '100%');
        rows.push(
          '<label class="' + cls + '" data-opt="' + i + '" style="width:' + optWidth + '">' +
            '<input type="' + (multi ? 'checkbox' : 'radio') + '" name="q_' + esc(q._key) + '" value="' + key + '" data-pick="1" data-q="' + esc(q._key) + '" data-key="' + key + '"' + (selected ? ' checked' : '') + ((showResult || !gradable) ? ' disabled' : '') + '>' +
            '<span class="opt-key">' + key + '</span>' +
            '<span class="opt-body">' + bodyHtml + '</span>' +
          '</label>'
        );
      }
      optsHtml = '<div class="q-options">' + rows.join('') + '</div>';
    }
    let extra = '';
    if (isRef) {
      const draft = (st.drafts || {})[q._key] || '';
      extra += '<div class="notice">参考题 · 不自动判分' + (q.reference_code ? '，下方“参考解析”提供参考实现' : '') + '；可在此写代码草稿（自动保存在本机）。</div>' +
        '<textarea class="code-draft" data-draft="' + esc(q._key) + '" spellcheck="false" placeholder="在此输入代码或解题草稿，自动保存在当前浏览器…">' + esc(draft) + '</textarea>';
    }
    if (isFill && !gradable) {
      extra += '<div class="notice">' + (q.ungraded ? '原卷未提供参考答案，本题不自动判分。' : '本题不支持自动判分。') + '</div>';
    }
    if (gradable && instant && !showResult && (q.type === 'multi' || q.type === 'fill')) {
      extra += '<div class="instant-bar">' +
        '<button type="button" class="btn primary sm" data-action="grade-q" data-q="' + esc(q._key) + '">批改本题</button>' +
        '<span class="muted">' + (q.type === 'multi' ? '选好后点击批改，提交后不可修改' : '填写后点击批改，提交后不可修改') + '</span>' +
      '</div>';
    }
    let resultBox = '';
    if (showResult && gradable) {
      const r = calcQuestion(q, st);
      const verdict = r.correct ? '答案正确' : (!r.answered ? '未作答' : (r.got > 0 ? '部分正确' : '答案错误'));
      const vcls = r.correct ? 'right' : (r.got > 0 ? 'partial' : 'wrong');
      resultBox = '<div class="q-result-box">' +
        '<div class="q-result-row"><span class="q-result-label">评测结果</span><span class="q-result-value ' + vcls + '">' + verdict + '</span></div>' +
        '<div class="q-result-row"><span class="q-result-label">得分</span><span class="q-result-value">' + fmtNum(r.got) + ' 分</span></div>' +
      '</div>';
    }
    const explain = explainPanelHtml(q, st, done);
    const sourceTag = q.source_set ? '<span class="q-source">' + esc(q.source_kind || '') + (q.source_kind ? ' · ' : '') + esc(q.source_set) + '</span>' : '';
    const metaHtml = '<span class="q-meta">' + (q.author ? '<span>作者 ' + esc(q.author) + '</span>' : '') + '<span>单位 浙江大学</span></span>';
    const autoShowExplain = !done && gradable && instant && !!st.instant[q._key];
    return '<article class="question-card ' + (q._gradable ? '' : 'ungraded') + '" data-qid="' + esc(q._key) + '" data-index="' + idx + '">' +
      '<div class="q-head">' +
        '<button type="button" class="q-label" tabindex="-1">' + esc(q.label || (idx + 1)) + '</button>' +
        (q.score != null ? '<span class="q-score">分数 ' + fmtNum(q.score) + '</span>' : '') +
        sourceTag +
        '<span class="spacer"></span>' +
        metaHtml +
      '</div>' +
      '<div class="q-stem rendered-markdown">' + (q.stem_html || '<p></p>') + '</div>' +
      optsHtml + extra + resultBox +
      '<div class="q-foot">' +
        '<button type="button" class="link-btn" data-action="explain-toggle">' + (autoShowExplain ? '收起解析' : '查看解析') + '</button>' +
        (q.answer_source === 'reference' ? '<span class="muted" style="font-size:11.5px">参考答案由题目推导整理</span>' : '') +
        '<span class="spacer"></span>' +
        '<span class="muted q-pts"></span>' +
      '</div>' +
      '<div class="explain-panel' + (autoShowExplain ? '' : ' hidden') + '">' + explain + '</div>' +
    '</article>';
  }
  function questionStatusHtml(q, st, done) {
    if (!q._gradable) {
      if (q.type === 'fill') return '<span class="q-status neutral">参考题 · 不自动判分</span>';
      return '<span class="q-status neutral">' + (isAnswered(q, st) ? '草稿已保存' : '参考题 · 不自动判分') + '</span>';
    }
    const shown = resultShownFor(q, st, done);
    if (shown) {
      const r = calcQuestion(q, st);
      if (r.correct) return '<span class="q-status right">回答正确 +' + fmtNum(r.got) + ' 分</span>';
      if (!r.answered) return '<span class="q-status wrong">未作答</span>';
      return '<span class="q-status wrong">回答错误' + (r.got > 0 ? '，得 ' + fmtNum(r.got) + ' / ' + fmtNum(r.max) + ' 分' : '') + '</span>';
    }
    if (isInstantMode() && isAnswered(q, st)) return '<span class="q-status neutral">已作答 · 待批改</span>';
    return '<span class="q-status neutral">' + (isAnswered(q, st) ? '已作答' : '未作答') + '</span>';
  }
  function explainPanelHtml(q, st, done) {
    const parts = [];
    if (q._gradable) {
      if (q.type === 'tf' || q.type === 'mc' || q.type === 'multi') {
        const ans = q.type === 'multi' ? String(q.answer || '').split('').join(' ') : String(q.answer || '');
        parts.push('<div class="ans-line">参考答案：<span class="ans">' + esc(ans) + '</span>' + (q.type === 'tf' ? '（' + (q.answer === 'T' ? '正确' : '错误') + '）' : '') + '</div>');
      } else if (q.type === 'fill') {
        const ans = qAnswers(q);
        parts.push('<div class="ans-line">参考答案：</div><ol class="fill-answer-list">' + ans.map(function (a) { return '<li><code>' + esc(a) + '</code></li>'; }).join('') + '</ol>');
      }
    } else if (q.type === 'fill') {
      parts.push('<div class="ans-line">参考答案：<span class="muted">原卷未提供官方答案</span></div>');
    }
    if (q.explanation) parts.push('<p>' + esc(q.explanation) + '</p>');
    if (q.reference_code) {
      parts.push('<details class="ref-code" open><summary>参考实现（' + esc(q.reference_language || 'C/C++') + '）</summary><pre><code>' + esc(q.reference_code) + '</code></pre></details>');
    }
    if (!parts.length) parts.push('<p class="muted">暂无额外解析。</p>');
    return parts.join('');
  }
  function hydrateFillInputs() {
    if (!currentPaper) return;
    const st = getState(currentPaper.key);
    const done = !!st.done;
    $$('#paperMain .question-card').forEach(function (card) {
      const q = currentPaper.qByKey[card.dataset.qid];
      if (!q || q.type !== 'fill') return;
      const arr = st.ans[q._key] || [];
      const shown = resultShownFor(q, st, done);
      $$('.blank-input', card).forEach(function (inp) {
        const i = Number(inp.dataset.blank);
        inp.value = arr[i] || '';
        inp.disabled = shown || !q._gradable;
        inp.classList.remove('correct', 'wrong');
        if (shown && q._gradable) {
          const ok = blankCorrect(q, i, inp.value);
          inp.classList.add(ok ? 'correct' : 'wrong');
        }
      });
    });
  }
  function refreshFillCardStatus(card, q, st) {
    const slot = $('.q-status-slot', card); if (!slot) return;
    slot.innerHTML = questionStatusHtml(q, st, !!st.done);
  }
  function refreshChoiceCard(card, q, st) {
    $$('.opt-label', card).forEach(function (lab) {
      const inp = lab.querySelector('input');
      lab.classList.toggle('checked', !!(inp && inp.checked));
    });
    refreshFillCardStatus(card, q, st);
  }
  function updateSidebarOnly() { renderSidebar(); }
  function currentQuestionFromCard(card) {
    if (!currentPaper || !card) return null;
    return currentPaper.qByKey[card.dataset.qid] || null;
  }
  function refreshQuestionCard(card, q, st) {
    if (!currentPaper || !card) return;
    const idx = typeQuestions(currentPaper, q.type).indexOf(q);
    if (idx === -1) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = renderQuestion(q, idx, !!st.done, st);
    const next = tmp.firstElementChild;
    if (!next) return;
    card.replaceWith(next);
    hydrateFillInputs();
    scheduleTypeset(next);
  }
  function gradeQuestionInstant(q, card) {
    if (!currentPaper || !q || !q._gradable) return;
    const st = getState(currentPaper.key);
    if (st.done || !isInstantMode() || st.instant[q._key]) return;
    if (!isAnswered(q, st)) {
      toast(q.type === 'fill' ? '请先填写答案再批改' : '请先选择答案再批改');
      return;
    }
    st.instant[q._key] = Date.now();
    st.started = true;
    saveSoon();
    const paper = currentPaper;
    if (allInstantGraded(paper, st)) {
      finishSubmit(true);
      return;
    }
    if (!card) {
      $$('#paperMain .question-card').some(function (c) {
        if (c.dataset.qid === q._key) { card = c; return true; }
        return false;
      });
    }
    if (card) refreshQuestionCard(card, q, st);
    renderSidebar();
  }

  function handlePick(inp) {
    if (!currentPaper) return;
    const q = currentPaper.qByKey[inp.dataset.q]; if (!q || !q._gradable) return;
    const st = getState(currentPaper.key); if (st.done) return;
    if (isInstantMode() && st.instant[q._key]) return;
    const key = inp.dataset.key;
    if (q.type === 'multi') {
      const card = inp.closest('.question-card');
      const vals = $$('input[type=checkbox]:checked', card).map(function (x) { return x.value; }).sort();
      st.ans[q._key] = vals;
    } else {
      st.ans[q._key] = key;
    }
    st.started = true; saveSoon();
    const card = inp.closest('.question-card');
    const qs = typeQuestions(currentPaper, view.type);
    const i = qs.indexOf(q); if (i !== -1) view.pos = i;
    st.lastPos = view.pos;
    if (isInstantMode() && q.type !== 'multi') {
      gradeQuestionInstant(q, card);
      return;
    }
    if (card) refreshChoiceCard(card, q, st);
    renderSidebar();
  }
  function handleBlankInput(inp) {
    if (!currentPaper) return;
    const card = inp.closest('.question-card'); if (!card) return;
    const q = currentQuestionFromCard(card); if (!q || q.type !== 'fill' || !q._gradable) return;
    const st = getState(currentPaper.key); if (st.done) return;
    if (isInstantMode() && st.instant[q._key]) return;
    const arr = Array.isArray(st.ans[q._key]) ? st.ans[q._key].slice() : [];
    arr[Number(inp.dataset.blank)] = inp.value;
    st.ans[q._key] = arr; st.started = true; saveSoon();
    refreshFillCardStatus(card, q, st);
    const qs = typeQuestions(currentPaper, view.type);
    const i = qs.indexOf(q); if (i !== -1) { view.pos = i; st.lastPos = i; }
    renderSidebar();
  }
  function stepQuestion(delta) {
    if (!currentPaper) return;
    const paper = currentPaper, types = paper.types;
    const qs = typeQuestions(paper, view.type);
    let t = view.type, pos = view.pos + delta;
    if (pos < 0) {
      const ti = types.indexOf(t) - 1;
      if (ti < 0) return;
      t = types[ti];
      const prev = typeQuestions(paper, t); pos = prev.length - 1;
    } else if (pos >= qs.length) {
      const ti = types.indexOf(t) + 1;
      if (ti >= types.length) return;
      t = types[ti]; pos = 0;
    }
    const st = getState(paper.key);
    if (t !== view.type) {
      view.type = t; view.pos = pos; st.lastType = t; st.lastPos = pos; saveSoon();
      renderSidebar(); renderMain(); scrollPaperTop();
      return;
    }
    view.pos = pos; st.lastPos = pos; saveSoon();
    if (db.settings.single) { renderMain(); renderSidebar(); scrollPaperTop(); }
    else {
      renderSidebar();
      const card = $('.question-card[data-index="' + pos + '"]', app);
      if (card) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }
  function jumpTo(index) {
    if (!currentPaper) return;
    const qs = typeQuestions(currentPaper, view.type);
    if (index < 0 || index >= qs.length) return;
    const st = getState(currentPaper.key);
    view.pos = index; st.lastPos = index; saveSoon();
    if (db.settings.single) { renderMain(); renderSidebar(); scrollPaperTop(); }
    else {
      renderSidebar();
      const card = $('.question-card[data-index="' + index + '"]', app);
      if (card) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }
  function switchType(type) {
    if (!currentPaper || type === view.type) return;
    const types = currentPaper.types; if (types.indexOf(type) === -1) return;
    const st = getState(currentPaper.key);
    view.type = type; view.pos = 0; st.lastType = type; st.lastPos = 0; saveSoon();
    renderSidebar(); renderMain();
    scrollPaperTop();
  }
  function applySettingsUi() {
    document.documentElement.style.setProperty('--problemSize', (db.settings.font || 15) + 'px');
    const timer = $('.timer'); if (timer) timer.style.display = db.settings.hideClock ? 'none' : '';
  }
  function renderSettingsPanel() {
    const p = $('#settingsPanel'); if (!p) return;
    p.classList.toggle('hidden', !view.settingsOpen);
    if (!view.settingsOpen) return;
    const fonts = [14, 15, 16, 17, 18, 20];
    p.innerHTML =
      '<label>题目字号 <select data-setting="font">' + fonts.map(function (n) { return '<option value="' + n + '"' + ((db.settings.font || 15) === n ? ' selected' : '') + '>' + n + 'px</option>'; }).join('') + '</select></label>' +
      '<label>显示用时 <input type="checkbox" data-setting="clock"' + (!db.settings.hideClock ? ' checked' : '') + '></label>' +
      '<label>单题作答 <input type="checkbox" data-setting="single"' + (db.settings.single ? ' checked' : '') + '></label>';
  }

  /* ---------------- submit / result / restart ---------------- */
  function doSubmit() {
    if (!currentPaper) return;
    const paper = currentPaper, st = getState(paper.key);
    if (st.done) return;
    const res = calcResult(paper, st);
    if (!res.n) { toast('本卷没有可自动判分的客观题'); return; }
    if (isInstantMode()) {
      const graded = paper.questions.filter(function (q) { return q._gradable && st.instant[q._key]; }).length;
      const pending = Math.max(0, res.n - graded);
      openModal(
        '<h3>交卷并记录成绩</h3>' +
        '<p>本卷可判分 <b>' + res.n + '</b> 题，当前已批改 <b>' + graded + '</b> 题' +
        (pending ? '，尚有 <b>' + pending + '</b> 题未完成（未作答或待批改）' : '') +
        '。交卷后整卷将锁定，未批改题目按未作答计分，并记录本次成绩。</p>' +
        '<div class="modal-actions"><button type="button" class="btn" data-action="modal-close">继续作答</button><button type="button" class="btn primary" data-action="confirm-submit">确认交卷</button></div>'
      );
      return;
    }
    openModal(
      '<h3>提交' + (paper.kind === 'lecture' ? '本讲练习' : '本卷客观题') + '</h3>' +
      '<p>本' + (paper.kind === 'lecture' ? '讲' : '卷') + '可判分 <b>' + res.n + '</b> 题，共 <b>' + fmtNum(res.max) + '</b> 分，尚有 <b>' + res.empty + '</b> 题未作答。提交后客观题答案将锁定，并显示对错与参考解析。</p>' +
      '<div class="modal-actions"><button type="button" class="btn" data-action="modal-close">再检查一下</button><button type="button" class="btn primary" data-action="confirm-submit">确认提交</button></div>'
    );
  }
  function finishSubmit(autoFinal) {
    if (!currentPaper) return;
    const paper = currentPaper, st = getState(paper.key);
    if (st.done) { closeModal(); return; }
    const res = calcResult(paper, st);
    st.seconds = currentElapsed(); clockStart = 0; clockPaperId = null;
    st.done = true; st.submittedAt = Date.now(); st.result = res;
    db.history.push({
      paperId: paper.key, paperTitle: paper.title,
      kind: paper.kind === 'lecture' ? 'lecture' : paper.kind,
      kindLabel: paper.kind === 'lecture' ? '分讲' : (paper.kind === 'midterm' ? '期中' : '期末'),
      at: st.submittedAt, score: res.total, max: res.max, correct: res.correct, n: res.n, seconds: Math.round(st.seconds || 0)
    });
    saveDb(); closeModal();
    renderPaper(paper.key);
    openResultModal(true, autoFinal);
  }
  function openResultModal(justSubmitted, autoFinal) {
    if (!currentPaper) return;
    const paper = currentPaper, st = getState(paper.key);
    if (!st.done) return;
    const res = st.result || calcResult(paper, st);
    const rate = pct(res.total, res.max);
    const answers = paper.questions.filter(function (q) { return q._gradable; }).map(function (q) {
      let a = q.type === 'fill' ? qAnswers(q).join('  /  ') : (q.type === 'multi' ? String(q.answer).split('').join(' ') : String(q.answer));
      return '<li>' + esc(q.label || '') + '：<b>' + esc(a) + '</b></li>';
    }).join('');
    openModal(
      '<h3>' + (autoFinal ? '全部完成 · ' : (justSubmitted ? '提交成功 · ' : '')) + esc(paper.title) + '</h3>' +
      '<div class="score-big"><strong>' + fmtNum(res.total) + '</strong><span>/ ' + fmtNum(res.max) + ' 分 · 得分率 ' + rate + '%</span></div>' +
      '<div class="kpi-row">' +
        '<div class="kpi"><span>答对</span><strong>' + res.correct + ' / ' + res.n + ' 题</strong></div>' +
        '<div class="kpi"><span>未作答</span><strong>' + res.empty + ' 题</strong></div>' +
        '<div class="kpi"><span>用时</span><strong>' + fmtClock(st.seconds || 0) + '</strong></div>' +
      '</div>' +
      '<p class="muted" style="font-size:12.5px;margin-top:10px">编程 / 函数参考题不计入自动判分；作答记录已保存在本机浏览器。</p>' +
      '<details style="margin-top:10px"><summary style="cursor:pointer;font-size:13px;font-weight:600;color:var(--ink-2)">查看全部客观题参考答案</summary><ol class="answer-list">' + answers + '</ol></details>' +
      '<div class="modal-actions"><button type="button" class="btn" data-action="modal-close">查看试卷</button><a class="btn primary" href="#/overview/' + view.tab + '" data-action="modal-close">返回概览</a></div>'
    );
  }
  function openPaperInfo() {
    if (!currentPaper) return;
    const paper = currentPaper, st = getState(paper.key), res = calcResult(paper, st);
    const mode = isInstantMode() ? '即时批改' : '整卷提交';
    openModal(
      '<h3>' + esc(paper.title) + '</h3>' +
      '<p>' + esc(paper.sub || '') + '</p>' +
      (paper.note ? '<p>' + esc(paper.note) + '</p>' : '') +
      '<div class="kpi-row">' +
        '<div class="kpi"><span>题目总数</span><strong>' + paper.questions.length + ' 题</strong></div>' +
        '<div class="kpi"><span>可自动判分</span><strong>' + res.n + ' 题 / ' + fmtNum(res.max) + ' 分</strong></div>' +
        '<div class="kpi"><span>当前批改模式</span><strong>' + mode + '</strong></div>' +
      '</div>' +
      '<div class="modal-actions"><button type="button" class="btn primary" data-action="modal-close">知道了</button></div>'
    );
  }
  function confirmRestart() {
    if (!currentPaper) return;
    openModal(
      '<h3>重做本题？</h3><p>当前作答、用时和本次得分将被清空；历史提交记录会保留。</p>' +
      '<div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="button" class="btn danger" data-action="confirm-restart">确认重做</button></div>'
    );
  }
  function toggleMode() {
    if (!currentPaper) return;
    const paper = currentPaper, st = getState(paper.key);
    const newInstant = !db.settings.instant;
    const targetLabel = newInstant ? '即时批改' : '整卷提交';
    if (hasPaperProgress(st)) {
      openModal(
        '<h3>切换为「' + targetLabel + '」模式？</h3>' +
        '<p>' + (newInstant
          ? '切换后，判断题 / 单选题选择后立即判分；多选题和程序填空题点击“批改本题”后立即判分并显示解析。'
          : '切换后，所有客观题作答完毕后统一点击“提交客观题”批改。') + '</p>' +
        '<p class="muted">当前作答' + (st.done ? '与本次成绩' : '') + '将被清空，历史提交记录会保留。</p>' +
        '<div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button>' +
        '<button type="button" class="btn primary" data-action="confirm-mode" data-mode="' + (newInstant ? 'instant' : 'full') + '">确认切换</button></div>'
      );
      return;
    }
    applyModeChange(newInstant);
  }
  function applyModeChange(newInstant) {
    if (!currentPaper) return;
    const paper = currentPaper, st = getState(paper.key);
    db.settings.instant = !!newInstant;
    st.ans = {}; st.instant = {}; st.done = false; st.result = null; st.seconds = 0; st.started = false;
    st.submittedAt = null; st.lastType = null; st.lastPos = 0;
    saveDb(); closeModal();
    view.type = null; view.pos = 0;
    renderPaper(paper.key);
    toast('已切换为「' + (newInstant ? '即时批改' : '整卷提交') + '」模式');
  }
  function doRestart() {
    if (!currentPaper) return;
    const paper = currentPaper, st = getState(paper.key);
    st.ans = {}; st.drafts = {}; st.instant = {}; st.done = false; st.result = null; st.seconds = 0; st.started = false; st.submittedAt = null; st.lastType = null; st.lastPos = 0;
    saveDb(); closeModal();
    view.type = null; view.pos = 0;
    renderPaper(paper.key);
  }

  /* ---------------- records & scores ---------------- */
  function kindTagHtml(r) {
    const k = r.kind === 'midterm' ? 'midterm' : (r.kind === 'final' ? 'final' : 'lecture');
    return '<span class="tag ' + k + '">' + esc(r.kindLabel || (r.kind === 'lecture' ? '分讲' : (r.kind === 'midterm' ? '期中' : '期末'))) + '</span>';
  }
  function emptyListHtml(text) {
    return '<section class="sheets mode0"><div class="emptylist"><p>' + esc(text) + '</p><a class="btn outline" href="#/overview/exams">查看全部试卷</a></div></section>';
  }
  function renderRecords() {
    currentPaper = null;
    renderHeader(null);
    app.className = 'pt-main';
    const hist = db.history.slice().sort(function (a, b) { return b.at - a.at; });
    let content;
    if (!hist.length) {
      content = emptyListHtml('还没有提交记录');
    } else {
      const rows = hist.map(function (r) {
        return '<div class="sheet entry records-row">' +
          '<div class="col-kinds"><a class="row-link" href="#/paper/' + encodeURIComponent(r.paperId) + '">' + esc(r.paperTitle || r.paperId) + '</a></div>' +
          '<div class="col-kind">' + kindTagHtml(r) + '</div>' +
          '<div class="col-time num">' + esc(fmtDate(r.at)) + '</div>' +
          '<div class="col-duration num">' + fmtClock(r.seconds) + '</div>' +
          '<div class="col-correct num">' + r.correct + ' / ' + r.n + '</div>' +
          '<div class="col-score num"><span class="score-strong' + (pct(r.score, r.max) >= 60 ? ' pass' : '') + '">' + fmtNum(r.score) + '</span> / ' + fmtNum(r.max) + '</div>' +
          '<div class="col-action"><a class="enter" href="#/paper/' + encodeURIComponent(r.paperId) + '">查看' + ARROW_ICON + '</a></div>' +
        '</div>';
      }).join('');
      content = '<div class="records-sheet"><section class="sheets mode0">' +
        '<div class="sheet labels"><div>试卷 / 练习</div><div>类型</div><div>提交时间</div><div>答题用时</div><div>答对</div><div>客观题得分</div><div>操作</div></div>' +
        rows + '</section></div>';
    }
    app.innerHTML =
      '<div class="homebg"><main id="lobby">' +
        '<div class="homehead"><h1>提交列表</h1>' +
          (hist.length ? '<div class="head-actions"><span class="countlabel">共 ' + hist.length + ' 条</span><button type="button" class="clear-link" data-action="clear-history">清空记录</button></div>' : '') +
        '</div>' +
        content +
        '<p class="homefoot">进度保存在此浏览器中（localStorage），不会上传到任何服务器。</p>' +
      '</main></div>';
  }
  function renderScores() {
    currentPaper = null;
    renderHeader(null);
    app.className = 'pt-main';
    const latest = {};
    db.history.forEach(function (r) {
      if (!latest[r.paperId] || r.at > latest[r.paperId].at) latest[r.paperId] = r;
    });
    const rowsData = Object.keys(latest).map(function (k) { return latest[k]; }).sort(function (a, b) { return b.at - a.at; });
    let content;
    if (!rowsData.length) {
      content = emptyListHtml('还没有提交记录');
    } else {
      const rows = rowsData.map(function (r) {
        const rate = pct(r.score, r.max);
        return '<div class="sheet entry scores-row">' +
          '<div class="col-kinds"><a class="row-link" href="#/paper/' + encodeURIComponent(r.paperId) + '">' + esc(r.paperTitle || r.paperId) + '</a></div>' +
          '<div class="col-kind">' + kindTagHtml(r) + '</div>' +
          '<div class="col-correct num">' + r.correct + ' / ' + r.n + '</div>' +
          '<div class="col-rate num">' + rate + '%</div>' +
          '<div class="col-score num"><span class="score-strong' + (rate >= 60 ? ' pass' : '') + '">' + fmtNum(r.score) + '</span> / ' + fmtNum(r.max) + '</div>' +
          '<div class="col-action"><a class="enter" href="#/paper/' + encodeURIComponent(r.paperId) + '">查看试卷' + ARROW_ICON + '</a></div>' +
        '</div>';
      }).join('');
      content = '<div class="scores-sheet"><section class="sheets mode0">' +
        '<div class="sheet labels"><div>试卷 / 练习</div><div>类型</div><div>答对题数</div><div>得分率</div><div>客观题得分</div><div>操作</div></div>' +
        rows + '</section></div>';
    }
    app.innerHTML =
      '<div class="homebg"><main id="lobby">' +
        '<div class="homehead"><h1>客观题成绩</h1><span class="countlabel">' + rowsData.length + ' 条成绩记录</span></div>' +
        content +
        '<p class="homefoot">每套试卷 / 练习显示最近一次提交成绩；历史记录可在「提交列表」查看。</p>' +
      '</main></div>';
  }

  /* ---------------- navigation ---------------- */
  function updateNav() {
    $$('.pt-nav-item').forEach(function (a) {
      const nav = a.getAttribute('data-nav');
      const active =
        (nav === 'overview' && view.mode === 'overview') ||
        (nav === 'questions' && view.mode === 'paper') ||
        (nav === 'records' && view.mode === 'records') ||
        (nav === 'scores' && view.mode === 'scores');
      a.classList.toggle('active', active);
    });
  }
  function route() {
    pauseClock();
    closeModal();
    const raw = (location.hash || '#/overview').replace(/^#\/?/, '');
    const segs = raw.split('?')[0].split('/').filter(Boolean);
    view.settingsOpen = false;
    if (segs[0] === 'paper' && segs[1]) {
      view.mode = 'paper'; view.paperId = decodeURIComponent(segs[1]);
      view.type = null; // let paper restore last type
      renderPaper(view.paperId);
    } else if (segs[0] === 'questions') {
      let target = db.lastPaperId || (currentPaper && currentPaper.key);
      if (!target || !REG[target]) target = EXAM_LIST.length ? EXAM_LIST[0].key : null;
      if (target) location.hash = '#/paper/' + encodeURIComponent(target);
      else location.hash = '#/overview/exams';
      return;
    } else if (segs[0] === 'records') {
      view.mode = 'records'; renderRecords(); updateNav(); window.scrollTo(0, 0);
    } else if (segs[0] === 'scores') {
      view.mode = 'scores'; renderScores(); updateNav(); window.scrollTo(0, 0);
    } else {
      view.mode = 'overview'; view.tab = segs[1] === 'lectures' ? 'lectures' : 'exams';
      renderOverview(); updateNav(); window.scrollTo(0, 0);
    }
  }
  window.addEventListener('hashchange', route);

  /* ---------------- event delegation ---------------- */
  document.addEventListener('click', function (e) {
    const actEl = e.target.closest('[data-action]');
    if (!actEl) return;
    const act = actEl.getAttribute('data-action');
    if (act === 'modal-backdrop') { if (e.target === actEl) closeModal(); return; }
    if (modalHandlers[act]) { e.preventDefault(); modalHandlers[act](e, actEl); return; }
    if (act === 'modal-close' && actEl.tagName !== 'A') { e.preventDefault(); closeModal(); return; }
    if (act === 'header-back') { location.hash = '#/overview/' + (view.tab || 'exams'); return; }
    if (act === 'switch-tab') {
      const tab = actEl.getAttribute('data-tab');
      if (view.mode === 'overview' && view.tab === tab) return;
      location.hash = '#/overview/' + tab; return;
    }
    if (act === 'filter') { view.filter = actEl.getAttribute('data-filter') || 'all'; renderOverviewBody(); return; }
    if (act === 'switch-type') { switchType(actEl.getAttribute('data-type')); return; }
    if (act === 'toggle-mode') { toggleMode(); return; }
    if (act === 'confirm-mode') { applyModeChange(actEl.getAttribute('data-mode') === 'instant'); return; }
    if (act === 'grade-q') {
      const q = currentPaper && currentPaper.qByKey[actEl.getAttribute('data-q')];
      gradeQuestionInstant(q, actEl.closest('.question-card'));
      return;
    }
    if (act === 'jump') { jumpTo(Number(actEl.getAttribute('data-index'))); return; }
    if (act === 'prev-q') { stepQuestion(-1); return; }
    if (act === 'next-q') { stepQuestion(1); return; }
    if (act === 'explain-toggle') {
      const card = actEl.closest('.question-card'); if (!card) return;
      const panel = $('.explain-panel', card); if (!panel) return;
      const hide = panel.classList.toggle('hidden');
      actEl.textContent = hide ? '查看解析' : '收起解析';
      if (!hide) scheduleTypeset(panel);
      return;
    }
    if (act === 'toggle-settings') {
      view.settingsOpen = !view.settingsOpen; renderSettingsPanel(); return;
    }
    if (act === 'submit') { doSubmit(); return; }
    if (act === 'confirm-submit') { finishSubmit(); return; }
    if (act === 'open-result') { openResultModal(false); return; }
    if (act === 'paper-info') { openPaperInfo(); return; }
    if (act === 'save-paper') { saveDb(); toast('已保存'); return; }
    if (act === 'fullscreen') {
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
        else if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
      } catch (err) {}
      return;
    }
    if (act === 'restart') { confirmRestart(); return; }
    if (act === 'confirm-restart') { doRestart(); return; }
    if (act === 'clear-history') {
      openModal('<h3>清空刷题记录？</h3><p>将删除全部历史提交记录（各试卷的当前作答状态不受影响），此操作不可恢复。</p><div class="modal-actions"><button type="button" class="btn" data-action="modal-close">取消</button><button type="button" class="btn danger" data-action="confirm-clear">确认清空</button></div>', {
        'confirm-clear': function () { db.history = []; saveDb(); closeModal(); renderRecords(); }
      });
      return;
    }
  });
  document.addEventListener('change', function (e) {
    const el = e.target;
    if (el.matches && el.matches('input[data-pick]')) { handlePick(el); return; }
    if (el.matches && el.matches('input[data-action="toggle-single"]')) {
      db.settings.single = !!el.checked; saveDb();
      if (currentPaper) {
        const st = getState(currentPaper.key); st.started = true;
        if (db.settings.single) { st.lastPos = view.pos; }
        renderSettingsPanel(); renderMain(); renderSidebar();
      }
      return;
    }
    if (el.matches && el.matches('[data-setting]')) {
      const s = el.getAttribute('data-setting');
      if (s === 'font') { db.settings.font = Number(el.value) || 15; applySettingsUi(); saveDb(); }
      else if (s === 'clock') { db.settings.hideClock = !el.checked; applySettingsUi(); saveDb(); }
      else if (s === 'single') {
        db.settings.single = !!el.checked; saveDb();
        if (currentPaper) { renderMain(); renderSidebar(); }
      }
      return;
    }
  });
  document.addEventListener('input', function (e) {
    const el = e.target;
    if (!el || !el.classList) return;
    if (el.classList.contains('blank-input')) { handleBlankInput(el); return; }
    if (el.classList.contains('code-draft')) {
      if (!currentPaper) return;
      const q = currentPaper.qByKey[el.getAttribute('data-draft')]; if (!q) return;
      const st = getState(currentPaper.key);
      st.drafts[q._key] = el.value; st.started = true; saveSoon();
      const card = el.closest('.question-card');
      if (card) refreshFillCardStatus(card, q, st);
      renderSidebar();
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (isModalOpen()) { closeModal(); return; }
      if (view.settingsOpen) { view.settingsOpen = false; renderSettingsPanel(); }
    }
  });
  document.addEventListener('click', function (e) {
    if (!view.settingsOpen) return;
    if (e.target.closest && (e.target.closest('.settings-wrap'))) return;
    view.settingsOpen = false; renderSettingsPanel();
  });

  /* ---------------- init ---------------- */
  function init() {
    applySettingsUi();
    if (!window.ADS_DATA) {
      app.innerHTML = '<div class="empty-state">题库数据加载失败（assets/data.js）。</div>';
      return;
    }
    if (!storageOk) toast('浏览器不允许本地保存，进度无法持久化');
    if (!location.hash) location.hash = '#/overview/exams';
    route();
    if (window.MathJax && window.MathJax.startup && window.MathJax.startup.promise) {
      window.MathJax.startup.promise.then(function () { if (view.mode === 'paper') scheduleTypeset(app); }).catch(function () {});
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
