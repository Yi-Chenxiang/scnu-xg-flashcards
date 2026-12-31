(() => {
  'use strict';

  const META = window.XG_META || {};
  const PAPERS = window.XG_PAPERS || {};
  const PAPER_LIST = Object.values(PAPERS);
  const OUTLINES = window.XG_OUTLINES || [];
  const CARDS = window.XG_CARDS || [];

  const ALL_QUESTIONS = [];
  const QUESTION_BY_ID = {};
  PAPER_LIST.forEach((paper) => {
    (paper.questions || []).forEach((q) => {
      q.paperId = paper.id;
      q.paperShort = paper.short;
      ALL_QUESTIONS.push(q);
      QUESTION_BY_ID[q.id] = q;
    });
  });

  const CARD_BY_ID = {};
  CARDS.forEach((card) => { CARD_BY_ID[card.id] = card; });

  const TYPE_LABEL = { single: '单选', multi: '多选', analysis: '辨析', material: '材料' };
  const TYPE_NAME = { single: '单选题', multi: '多选题', analysis: '辨析题', material: '材料分析' };
  const TOPICS = Array.from(new Set((META.topics || []).concat(ALL_QUESTIONS.map((q) => q.topic)).filter(Boolean)));

  const STATE_KEY = 'scnu_xg_state_v1';
  const MOCK_SESSION_KEY = 'scnu_xg_mock_session_v1';
  const MOCK_RECORDS_KEY = 'scnu_xg_mock_records_v1';

  const $ = (id) => document.getElementById(id);
  const money = (n) => (Math.round(n * 10) / 10).toString();

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function multiline(value) {
    return escapeHtml(value || '').replace(/\n/g, '<br />');
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* local file or storage blocked */ }
  }

  let state = readJson(STATE_KEY, { questions: {}, cards: {}, today: { date: todayStr(), count: 0 } });
  if (!state.questions) state.questions = {};
  if (!state.cards) state.cards = {};
  if (!state.today || state.today.date !== todayStr()) state.today = { date: todayStr(), count: 0 };

  function ensureToday() {
    if (!state.today || state.today.date !== todayStr()) {
      state.today = { date: todayStr(), count: 0 };
      saveState();
    }
  }

  function bumpToday() {
    ensureToday();
    state.today.count = (state.today.count || 0) + 1;
    saveState();
  }

  function saveState() { saveJson(STATE_KEY, state); }
  function questionState(id) { return state.questions[id] || {}; }
  function cardState(id) { return state.cards[id] || {}; }

  let currentView = 'home';
  let practiceSession = null;
  let mockSession = null;
  let mockRecords = readJson(MOCK_RECORDS_KEY, []);
  if (!Array.isArray(mockRecords)) mockRecords = [];
  let currentResult = null;
  let mockTimerHandle = null;

  let fcDeck = 'outline';
  let fcQueue = [];
  let fcIdx = 0;
  let fcFlipped = false;
  let fcSwipeAt = 0;
  let fcDirty = true;
  let fcShuffleRequested = false;
  let fcOnlyUnmastered = false;

  function showToast(message, ms = 2200) {
    const el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.hidden = true; }, ms);
  }

  function shuffle(items) {
    const arr = items.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function setEqual(a, b) {
    const left = Array.from(new Set((a || []).map(String))).sort().join('');
    const right = Array.from(new Set((b || []).map(String))).sort().join('');
    return left === right;
  }

  function isCorrect(q, answer) {
    if (q.type === 'single') return String(answer || '') === String(q.answer || '');
    if (q.type === 'multi') return setEqual(Array.isArray(answer) ? answer : String(answer || '').split(''), String(q.answer || '').split(''));
    return false;
  }

  function typeStats(type) {
    const list = ALL_QUESTIONS.filter((q) => q.type === type);
    const mastered = list.filter((q) => questionState(q.id).mastered).length;
    return { total: list.length, mastered };
  }

  function countdownDays() {
    const target = new Date(META.examDate || '2027-01-04T00:00:00+08:00');
    const now = new Date();
    const targetDay = new Date(target.getFullYear(), target.getMonth(), target.getDate());
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.ceil((targetDay - today) / 86400000);
  }

  /* ==================== 视图路由 ==================== */
  function showView(name) {
    if (!['home', 'flashcards', 'practice', 'mock'].includes(name)) name = 'home';
    currentView = name;
    document.querySelectorAll('.view').forEach((el) => el.classList.toggle('active', el.id === `view-${name}`));
    document.querySelectorAll('.nav-tab').forEach((el) => el.classList.toggle('active', el.dataset.view === name));

    if (name !== 'mock') stopMockTimer();

    if (name === 'home') renderHome();
    if (name === 'flashcards') renderFlashcards();
    if (name === 'practice') {
      if (practiceSession) showPracticeRunner();
      else showPracticeSetup();
    }
    if (name === 'mock') {
      if (currentResult) renderMockResult(currentResult);
      else if (mockSession) renderMockRunner();
      else renderMockHome();
    }

    if (location.hash !== `#${name}`) {
      try { history.replaceState(null, '', `#${name}`); } catch { /* ignore */ }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderHome() {
    ensureToday();
    renderCountdown();
    renderHeroStats();
    renderTypeGrid();
    renderPaperList();
  }

  function renderCountdown() {
    const days = countdownDays();
    const title = $('heroTitle');
    if (!title) return;
    if (days > 0) {
      title.innerHTML = `距考试 <span>${days}</span> 天<br /><em>把 100 分拆开背</em>`;
    } else if (days === 0) {
      title.innerHTML = `今天考试<br /><em>把 100 分拆开背</em>`;
    } else {
      title.innerHTML = `考试已结束<br /><em>整理错题，继续复盘</em>`;
    }
  }

  function renderHeroStats() {
    const qTotal = ALL_QUESTIONS.length;
    const cTotal = CARDS.length;
    const qMastered = ALL_QUESTIONS.filter((q) => questionState(q.id).mastered).length;
    const cMastered = CARDS.filter((c) => cardState(c.id).remembered).length;
    const qWrong = ALL_QUESTIONS.filter((q) => questionState(q.id).wrong).length;
    const denom = qTotal + cTotal;
    const percent = denom ? ((qMastered + cMastered) / denom) * 100 : 0;

    const heroPercent = $('heroPercent');
    const heroBar = $('heroBar');
    const heroSub = $('heroSub');
    if (heroPercent) heroPercent.textContent = `${percent.toFixed(1)}%`;
    if (heroBar) heroBar.style.width = `${percent.toFixed(1)}%`;
    if (heroSub) {
      heroSub.textContent = `刷题 ${qMastered}/${qTotal} · 翻卡 ${cMastered}/${cTotal} · 今 ${state.today.count || 0} · 错 ${qWrong}`;
    }
  }

  function renderTypeGrid() {
    const grid = $('typeGrid');
    if (!grid) return;
    const specs = META.format || [];
    grid.innerHTML = specs.map((spec) => {
      const stat = typeStats(spec.type);
      const percent = stat.total ? (stat.mastered / stat.total) * 100 : 0;
      return `
        <button type="button" class="type-card t-${spec.type}" data-type="${spec.type}">
          <div class="type-row">
            <span class="type-icon">${escapeHtml(spec.icon || '')}</span>
            <span class="type-points">${escapeHtml(spec.score)}分</span>
          </div>
          <h3>${escapeHtml(spec.name)}</h3>
          <div class="type-spec">${escapeHtml(spec.spec)}</div>
          <div class="type-progress">
            <div class="type-progress-line">
              <span>题库 ${stat.total} 题</span>
              <span><strong>${stat.mastered}</strong> 已掌握</span>
            </div>
            <div class="bar"><i style="width:${percent}%"></i></div>
          </div>
        </button>
      `;
    }).join('');
  }

  function bestMock(paperId) {
    const list = mockRecords.filter((item) => item.paperId === paperId);
    if (!list.length) return null;
    return list.reduce((best, item) => (Number(item.total) > Number(best.total) ? item : best), list[0]);
  }

  function renderPaperList() {
    const list = $('paperList');
    if (!list) return;
    if (!PAPER_LIST.length) {
      list.innerHTML = '<div class="empty-state">题库还在加载。</div>';
      return;
    }
    list.innerHTML = PAPER_LIST.map((paper, index) => {
      const best = bestMock(paper.id);
      const pdf = paper.pdf ? `<a class="btn btn-ghost" href="${escapeHtml(paper.pdf)}" target="_blank" rel="noopener">原卷 PDF</a>` : '';
      return `
        <article class="paper-card">
          <div class="paper-index">${String(index + 1).padStart(2, '0')}</div>
          <div class="paper-info">
            <div class="paper-year">${escapeHtml(paper.short)} · 真题原卷</div>
            <h3>${escapeHtml(paper.title)}</h3>
            <p>${paper.questions.length} 题 · 100 分 · 120 分钟${best && Number(best.total) > 0 ? ` · 最佳 ${escapeHtml(best.total)} 分` : ''}</p>
          </div>
          <div class="paper-actions">
            <button type="button" class="btn btn-primary" data-mock="${escapeHtml(paper.id)}">全真模考</button>
            ${pdf}
          </div>
        </article>
      `;
    }).join('');
  }

  /* ==================== 刷题 ==================== */
  function populatePracticeSetup() {
    const typeWrap = $('practiceTypeChips');
    if (typeWrap) {
      const options = [{ id: 'all', label: '全部' }].concat((META.format || []).map((f) => ({ id: f.type, label: f.name.replace('题', '').replace('材料分析', '材料') })));
      typeWrap.innerHTML = options.map((option, i) => `<button type="button" class="type-chip${i === 0 ? ' active' : ''}" data-practice-type="${option.id}">${option.label}</button>`).join('');
    }
    const paperSelect = $('practicePaper');
    if (paperSelect) {
      paperSelect.innerHTML = '<option value="all">全部试卷</option>' + PAPER_LIST.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.short)}</option>`).join('');
    }
    const topicSelect = $('practiceTopic');
    if (topicSelect) {
      topicSelect.innerHTML = '<option value="all">全部专题</option>' + TOPICS.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
    }
    const homeTopic = $('homeTopic');
    if (homeTopic) {
      homeTopic.innerHTML = '<option value="all">全部专题</option>' + TOPICS.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join('');
    }
    const total = $('setupBankTotal');
    if (total) total.textContent = String(ALL_QUESTIONS.length);
    updatePracticeHint();
  }

  function practiceTypeValue() {
    const active = document.querySelector('#practiceTypeChips .type-chip.active');
    return active ? active.dataset.practiceType : 'all';
  }

  function practiceFiltersFromSetup() {
    return {
      type: practiceTypeValue(),
      paperId: $('practicePaper')?.value || 'all',
      topic: $('practiceTopic')?.value || 'all',
      wrongOnly: Boolean($('practiceWrongOnly')?.checked),
      order: $('practiceOrder')?.value || 'seq',
      smart: false
    };
  }

  function filteredQuestions(filters) {
    let list = ALL_QUESTIONS.filter((q) => {
      if (filters.type && filters.type !== 'all' && q.type !== filters.type) return false;
      if (filters.paperId && filters.paperId !== 'all' && q.paperId !== filters.paperId) return false;
      if (filters.topic && filters.topic !== 'all' && q.topic !== filters.topic) return false;
      if (filters.wrongOnly && !questionState(q.id).wrong) return false;
      return true;
    });
    if (filters.smart) {
      const rank = (q) => {
        const s = questionState(q.id);
        if (s.wrong) return 0;
        if (!s.seen) return 1;
        if (!s.mastered) return 2;
        return 3;
      };
      list = list.slice().sort((a, b) => rank(a) - rank(b) || Math.random() - 0.5);
    } else if (filters.order === 'random') {
      list = shuffle(list);
    }
    return list;
  }

  function updatePracticeHint() {
    const hint = $('practiceHint');
    if (!hint) return;
    const filters = practiceFiltersFromSetup();
    hint.textContent = `可抽 ${filteredQuestions(filters).length} 题`;
  }

  function showPracticeSetup() {
    const setup = $('practiceSetup');
    const runner = $('practiceRunner');
    if (setup) setup.hidden = false;
    if (runner) runner.hidden = true;
    updatePracticeHint();
  }

  function labelForFilters(filters) {
    const parts = [];
    if (filters.type && filters.type !== 'all') parts.push(TYPE_NAME[filters.type] || filters.type);
    if (filters.paperId && filters.paperId !== 'all') parts.push(PAPERS[filters.paperId]?.short || filters.paperId);
    if (filters.topic && filters.topic !== 'all') parts.push(filters.topic);
    if (filters.wrongOnly) parts.push('错题');
    if (!parts.length) parts.push(filters.smart ? '智能冲刺' : '全部题目');
    return parts.join(' · ');
  }

  function startPractice(filters = {}) {
    const normalized = {
      type: filters.type || 'all',
      paperId: filters.paperId || 'all',
      topic: filters.topic || 'all',
      wrongOnly: Boolean(filters.wrongOnly),
      order: filters.order || 'seq',
      smart: Boolean(filters.smart)
    };
    const queue = filteredQuestions(normalized).map((q) => q.id);
    if (!queue.length) {
      showToast(normalized.wrongOnly ? '错题本里还没有题，先做一套吧。' : '这个范围里暂时没有题目。');
      return;
    }
    practiceSession = {
      queue,
      idx: 0,
      records: {},
      selections: {},
      filters: normalized,
      title: labelForFilters(normalized)
    };
    showView('practice');
    showPracticeRunner();
  }

  function showPracticeRunner() {
    if (!practiceSession) return showPracticeSetup();
    const setup = $('practiceSetup');
    const runner = $('practiceRunner');
    if (setup) setup.hidden = true;
    if (runner) runner.hidden = false;
    renderPracticeQuestion();
  }

  function currentPracticeQuestion() {
    if (!practiceSession) return null;
    const id = practiceSession.queue[practiceSession.idx];
    return id ? QUESTION_BY_ID[id] : null;
  }

  function renderPracticeQuestion() {
    const q = currentPracticeQuestion();
    const card = $('practiceCard');
    if (!card) return;
    if (!q) {
      card.innerHTML = '<div class="empty-state">这一轮已经刷完了。点击“返回”重新选择范围。</div>';
      return;
    }
    const session = practiceSession;
    const rec = session.records[q.id] || null;
    const submitted = Boolean(rec && rec.submitted);
    const currentSelection = session.selections[q.id];
    const title = $('practiceTitle');
    const count = $('practiceCount');
    const bar = $('practiceBar');
    const wrongBtn = $('practiceWrongBtn');
    if (title) title.textContent = session.title;
    if (count) count.textContent = `${session.idx + 1} / ${session.queue.length}`;
    if (bar) bar.style.width = `${((session.idx + 1) / session.queue.length) * 100}%`;
    if (wrongBtn) {
      const wrongCount = ALL_QUESTIONS.filter((item) => questionState(item.id).wrong).length;
      wrongBtn.textContent = `错题 ${wrongCount}`;
    }

    const paper = PAPERS[q.paperId];
    const materialHtml = materialBlock(q, paper);
    const top = `
      <div class="q-topline">
        <span class="badge type-badge">${TYPE_LABEL[q.type] || q.type}</span>
        <span class="badge q-topic">${escapeHtml(q.topic || '专题')}</span>
        ${q.explanation ? '<span class="badge prio-badge">有备注</span>' : ''}
        <span class="q-source">${escapeHtml(paper?.short || '')} · 第 ${q.n} 题</span>
      </div>
    `;
    const stem = `<h2 class="q-title">${multiline(q.stem)}</h2>`;

    if (q.type === 'single' || q.type === 'multi') {
      const selected = submitted ? rec.selected : (currentSelection || (q.type === 'multi' ? [] : ''));
      const selectedArr = Array.isArray(selected) ? selected : (selected ? [selected] : []);
      const correctKeys = String(q.answer || '').split('');
      const options = q.options.map((text, index) => {
        const key = String.fromCharCode(65 + index);
        const isSelected = selectedArr.includes(key);
        let cls = '';
        if (isSelected) cls += ' selected';
        if (submitted) {
          if (correctKeys.includes(key)) cls += ' correct';
          if (isSelected && !correctKeys.includes(key)) cls += ' wrong';
        }
        return `
          <button type="button" class="option${cls}" data-option="${key}" ${submitted ? 'disabled' : ''}>
            <span class="option-key">${key}</span>
            <span>${escapeHtml(text)}</span>
          </button>
        `;
      }).join('');
      const submitRow = q.type === 'multi' && !submitted
        ? `<div class="submit-row"><button type="button" class="btn btn-primary" data-submit-multi ${selectedArr.length ? '' : 'disabled'}>提交多选</button></div>`
        : '';
      let feedback = '';
      if (submitted) {
        const correct = rec.correct;
        const answerText = q.type === 'single'
          ? `${q.answer}. ${q.options[String(q.answer).charCodeAt(0) - 65] || ''}`
          : String(q.answer).split('').map((k) => `${k}. ${q.options[k.charCodeAt(0) - 65] || ''}`).join('；');
        feedback = `
          <div class="feedback ${correct ? 'ok' : 'bad'}">
            <strong>${correct ? '答对了' : '答错了'} · 正确答案：${escapeHtml(q.answer)}</strong>
            <div>${escapeHtml(answerText)}</div>
            ${q.explanation ? `<div class="q-note">${escapeHtml(q.explanation)}</div>` : ''}
          </div>
          <div class="submit-row"><button type="button" class="btn btn-primary" data-practice-next>${session.idx + 1 >= session.queue.length ? '完成本轮' : '下一题 →'}</button></div>
        `;
      }
      card.innerHTML = `<article class="question-card">${top}${materialHtml}${stem}
        <div class="options">${options}</div>
        ${submitRow}
        ${feedback}
      </article>`;
      return;
    }

    const revealed = Boolean(rec && rec.revealed);
    const selfRate = rec?.selfRate || '';
    const textValue = rec?.text || '';
    const ref = `<div class="ref-box">
      <div class="ref-box-label">${q.type === 'analysis' && q.verdict ? `判断：${escapeHtml(q.verdict)} · ` : ''}参考答案 / 得分点</div>
      <div class="ref-box-body">${multiline(q.reference || '')}</div>
    </div>`;
    const assess = revealed ? `
      ${ref}
      <div class="self-assess">
        <span>对照答案，给自己一个判断：</span>
        <button type="button" class="assess-btn bad ${selfRate === 'bad' ? 'active' : ''}" data-self-rate="bad">没记住</button>
        <button type="button" class="assess-btn mid ${selfRate === 'mid' ? 'active' : ''}" data-self-rate="mid">模糊</button>
        <button type="button" class="assess-btn good ${selfRate === 'good' ? 'active' : ''}" data-self-rate="good">已掌握</button>
      </div>
      ${selfRate ? `<div class="submit-row"><button type="button" class="btn btn-primary" data-practice-next>${session.idx + 1 >= session.queue.length ? '完成本轮' : '下一题 →'}</button></div>` : ''}
    ` : '';
    card.innerHTML = `<article class="question-card">${top}${materialHtml}${stem}
      <textarea class="subj-area" data-subjective-input placeholder="先自己写要点，再对照参考答案……">${escapeHtml(textValue)}</textarea>
      <div class="submit-row">
        <button type="button" class="btn btn-primary" data-reveal>${revealed ? '已查看参考答案' : '查看参考答案'}</button>
      </div>
      ${assess}
    </article>`;
  }

  function materialBlock(q, paper) {
    if (!q.materialIds || !q.materialIds.length) return '';
    const map = {};
    (paper?.materials || []).forEach((m) => { map[m.id] = m; });
    const blocks = q.materialIds.map((id) => map[id]).filter(Boolean).map((m) => `
      <div class="material-block">
        <div class="material-title">${escapeHtml(m.title || '材料')}</div>
        <div>${multiline(m.text || '')}</div>
      </div>
    `).join('');
    if (!blocks) return '';
    return `<details class="q-material" open>
      <summary>背景材料（点此折叠）</summary>
      ${blocks}
    </details>`;
  }

  function markQuestion(q, correct) {
    const s = state.questions[q.id] || {};
    s.seen = true;
    s.attempts = (s.attempts || 0) + 1;
    s.last = Date.now();
    if (correct) {
      s.correct = true;
      s.mastered = true;
      s.wrong = false;
    } else {
      s.correct = false;
      s.mastered = false;
      s.wrong = true;
    }
    state.questions[q.id] = s;
    saveState();
    bumpToday();
  }

  function applySelfRate(q, rate, record) {
    const s = state.questions[q.id] || {};
    s.seen = true;
    if (!record.graded) {
      s.attempts = (s.attempts || 0) + 1;
      s.last = Date.now();
      record.graded = true;
      bumpToday();
    }
    if (rate === 'good') {
      s.mastered = true;
      s.wrong = false;
    } else if (rate === 'bad') {
      s.mastered = false;
      s.wrong = true;
    } else {
      s.mastered = false;
      s.wrong = false;
    }
    state.questions[q.id] = s;
    saveState();
  }

  function submitObjective(q, answer) {
    if (!practiceSession) return;
    const existing = practiceSession.records[q.id];
    if (existing?.submitted) return;
    const correct = isCorrect(q, answer);
    const record = {
      selected: answer,
      submitted: true,
      correct,
      graded: existing?.graded || false
    };
    if (!record.graded) {
      record.graded = true;
      markQuestion(q, correct);
    }
    practiceSession.records[q.id] = record;
    practiceSession.selections[q.id] = answer;
    renderPracticeQuestion();
  }

  function practiceNext() {
    if (!practiceSession) return;
    if (practiceSession.idx >= practiceSession.queue.length - 1) {
      showToast('本轮完成！');
      practiceSession = null;
      showPracticeSetup();
      return;
    }
    practiceSession.idx += 1;
    renderPracticeQuestion();
    const card = $('practiceCard');
    if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function practicePrev() {
    if (!practiceSession) return;
    if (practiceSession.idx <= 0) {
      showToast('已经是第一题了。');
      return;
    }
    practiceSession.idx -= 1;
    renderPracticeQuestion();
  }

  /* ==================== 翻卡 ==================== */
  function deckCards(deck) {
    if (deck === 'outline') return CARDS.filter((c) => c.deck === 'outline');
    if (deck === 'quick') return CARDS.filter((c) => c.deck === 'quick');
    if (deck === 'wrong') return CARDS.filter((c) => cardState(c.id).wrong);
    return [];
  }

  function formatCardAnswer(text) {
    return String(text || '')
      .replace(/；/g, '；\n')
      .replace(/([①②③④⑤⑥⑦⑧⑨⑩])/g, '\n$1')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function rebuildFcQueue() {
    let list = deckCards(fcDeck);
    if (fcOnlyUnmastered) list = list.filter((c) => !cardState(c.id).remembered);
    if (fcShuffleRequested) {
      list = shuffle(list);
      fcShuffleRequested = false;
    }
    fcQueue = list.map((c) => c.id);
    fcIdx = 0;
    fcFlipped = false;
    fcDirty = false;
  }

  function renderFcDeckTabs() {
    const wrap = $('fcDeckTabs');
    if (!wrap) return;
    const tabs = [
      { id: 'outline', label: `提纲必背 ${deckCards('outline').length}` },
      { id: 'quick', label: `秒杀速配 ${deckCards('quick').length}` },
      { id: 'wrong', label: `错题卡 ${deckCards('wrong').length}` }
    ];
    wrap.innerHTML = tabs.map((tab) => `<button type="button" class="seg-btn${tab.id === fcDeck ? ' active' : ''}" data-deck="${tab.id}">${escapeHtml(tab.label)}</button>`).join('');
  }

  function renderFlashcards() {
    if (fcDirty) rebuildFcQueue();
    renderFcDeckTabs();
    const deck = deckCards(fcDeck);
    const mastered = deck.filter((c) => cardState(c.id).remembered).length;
    const counter = $('fcCounter');
    const masteredEl = $('fcMastered');
    const bar = $('fcBar');
    if (counter) counter.textContent = fcQueue.length ? `${fcIdx + 1}/${fcQueue.length}` : '0/0';
    if (masteredEl) masteredEl.textContent = `已牢记 ${mastered}/${deck.length}`;
    if (bar) bar.style.width = deck.length ? `${(mastered / deck.length) * 100}%` : '0%';

    const card = fcQueue.length ? CARD_BY_ID[fcQueue[fcIdx]] : null;
    const flashcard = $('flashcard');
    if (!card) {
      if (flashcard) flashcard.classList.remove('flipped');
      const front = $('fcFrontText');
      if (front) front.textContent = fcDeck === 'wrong' && !deck.length
        ? '错题卡还是空的。先去刷题或模考，没记住的会自动进来。'
        : '这一组已经全部掌握，或者还没有卡片。';
      const back = $('fcBackText');
      if (back) back.textContent = '';
      const count = $('fcCounter');
      if (count) count.textContent = '0/0';
      return;
    }

    const frontText = $('fcFrontText');
    const backText = $('fcBackText');
    const frontTag = $('fcFrontTag');
    const frontId = $('fcFrontId');
    const backId = $('fcBackId');
    if (frontText) frontText.textContent = card.front;
    if (backText) backText.textContent = formatCardAnswer(card.back);
    if (frontTag) frontTag.textContent = card.tag || (card.deck === 'quick' ? '秒杀速配' : '提纲');
    const idLabel = `#${String(card.num || '').padStart(2, '0')}`;
    if (frontId) frontId.textContent = idLabel;
    if (backId) backId.textContent = idLabel;
    if (flashcard) flashcard.classList.toggle('flipped', fcFlipped);
  }

  function flipCard() {
    if (!fcQueue.length) return;
    if (Date.now() - fcSwipeAt < 350) return;
    fcFlipped = !fcFlipped;
    $('flashcard')?.classList.toggle('flipped', fcFlipped);
  }

  function markCard(remembered) {
    if (!fcQueue.length) return;
    const id = fcQueue[fcIdx];
    const card = CARD_BY_ID[id];
    if (!card) return;
    const s = state.cards[id] || {};
    s.seen = true;
    s.attempts = (s.attempts || 0) + 1;
    s.remembered = remembered;
    s.wrong = !remembered;
    s.last = Date.now();
    state.cards[id] = s;
    saveState();
    bumpToday();

    if (remembered) {
      if (fcDeck === 'wrong' || fcOnlyUnmastered) {
        fcQueue.splice(fcIdx, 1);
        if (fcIdx >= fcQueue.length) fcIdx = 0;
      } else {
        fcIdx += 1;
      }
    } else {
      if (!fcQueue.slice(fcIdx + 1).includes(id)) fcQueue.push(id);
      fcIdx += 1;
    }
    if (fcQueue.length && fcIdx >= fcQueue.length) fcIdx = 0;
    fcFlipped = false;
    renderFlashcards();
  }

  function fcNext() {
    if (!fcQueue.length) return;
    fcIdx = (fcIdx + 1) % fcQueue.length;
    fcFlipped = false;
    renderFlashcards();
  }

  function fcPrev() {
    if (!fcQueue.length) return;
    fcIdx = (fcIdx - 1 + fcQueue.length) % fcQueue.length;
    fcFlipped = false;
    renderFlashcards();
  }

  /* ==================== 模考 ==================== */
  function mockQuestionIds(paperId) {
    if (paperId === 'smart') return generateSmartMock();
    const paper = PAPERS[paperId];
    return paper ? paper.questions.map((q) => q.id) : [];
  }

  function generateSmartMock() {
    const uniqueByStem = (type) => {
      const seen = new Set();
      return ALL_QUESTIONS.filter((q) => {
        if (q.type !== type) return false;
        const key = String(q.stem || '').replace(/\s+/g, '');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    const singles = shuffle(uniqueByStem('single')).slice(0, 30).map((q) => q.id);
    const multis = shuffle(uniqueByStem('multi')).slice(0, 10).map((q) => q.id);
    const analyses = shuffle(ALL_QUESTIONS.filter((q) => q.type === 'analysis')).slice(0, 2).map((q) => q.id);
    const candidates = PAPER_LIST.map((p) => p.questions.filter((q) => q.type === 'material')).filter((list) => list.length >= 2);
    const materialPair = candidates.length ? shuffle(candidates)[0].slice(0, 2).map((q) => q.id) : [];
    return [...singles, ...multis, ...analyses, ...materialPair];
  }

  function createMockSession(paperId) {
    if (mockSession) {
      if (mockSession.paperId === paperId) {
        currentResult = null;
        showView('mock');
        return;
      }
      if (!window.confirm('你还有一场未交卷的模考。开始新考试将放弃旧进度，确定吗？')) {
        currentResult = null;
        showView('mock');
        return;
      }
    }
    const qids = mockQuestionIds(paperId);
    if (!qids.length) {
      showToast('还没有可以组卷的题目。');
      return;
    }
    const title = paperId === 'smart' ? '2026秋 · 智能模拟卷' : `${PAPERS[paperId]?.short || ''} 全真模考`;
    mockSession = {
      id: `mock-${Date.now()}`,
      paperId,
      title,
      qids,
      answers: {},
      selfScores: {},
      startedAt: Date.now(),
      duration: (META.duration || 120) * 60,
      idx: 0,
      submitted: false
    };
    currentResult = null;
    saveMockSession();
    showView('mock');
  }

  function saveMockSession() {
    if (mockSession) saveJson(MOCK_SESSION_KEY, mockSession);
    else { try { localStorage.removeItem(MOCK_SESSION_KEY); } catch { /* ignore */ } }
  }

  function startMockTimer() {
    stopMockTimer();
    updateMockTimer();
    mockTimerHandle = setInterval(updateMockTimer, 1000);
  }

  function stopMockTimer() {
    if (mockTimerHandle) {
      clearInterval(mockTimerHandle);
      mockTimerHandle = null;
    }
  }

  function updateMockTimer() {
    if (!mockSession) return;
    const remaining = Math.max(0, mockSession.duration - Math.floor((Date.now() - mockSession.startedAt) / 1000));
    const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
    const ss = String(remaining % 60).padStart(2, '0');
    const timer = $('mockTimer');
    if (timer) timer.textContent = `${mm}:${ss}`;
    if (remaining <= 0) {
      stopMockTimer();
      submitMock(true);
    }
  }

  function renderMockHome() {
    const home = $('mockHome');
    const runner = $('mockRunner');
    const result = $('mockResult');
    if (home) home.hidden = false;
    if (runner) runner.hidden = true;
    if (result) result.hidden = true;

    const banner = $('mockResumeBanner');
    if (banner) {
      if (mockSession) {
        banner.innerHTML = `<div class="resume-banner">
          <div><strong>还有一场模考没交卷</strong><span>${escapeHtml(mockSession.title || '模考')} · 已答 ${Object.keys(mockSession.answers || {}).length} / ${mockSession.qids.length} 题</span></div>
          <button type="button" class="btn btn-primary" data-resume-mock>继续考试</button>
        </div>`;
      } else {
        banner.innerHTML = '';
      }
    }

    const list = $('mockList');
    if (!list) return;
    const defs = [{ id: 'smart', short: '智能', title: '2026秋 · 智能模拟卷', desc: '30 单 + 10 多 + 2 辨析 + 2 材料，系统按错题和未掌握优先抽题。' }]
      .concat(PAPER_LIST.map((paper) => ({ id: paper.id, short: paper.short, title: paper.title, desc: `${paper.questions.length} 题 · 100 分 · 120 分钟，原卷按题型结构组卷。` })));
    list.innerHTML = defs.map((item) => {
      const best = bestMock(item.id);
      const isActive = mockSession && mockSession.paperId === item.id;
      const count = item.id === 'smart' ? 44 : (PAPERS[item.id]?.questions.length || 0);
      return `
        <article class="mock-card${item.id === 'smart' ? ' smart' : ''}">
          <div class="mock-badge">${escapeHtml(item.id === 'smart' ? '卷' : item.short.slice(0, 1))}</div>
          <div class="mock-info">
            <h3>${escapeHtml(item.title)}</h3>
            <p>${escapeHtml(item.desc)}</p>
            <div class="mock-meta"><span>${count} 题</span><span>${META.duration || 120} 分钟</span><span>100 分</span>${best && Number(best.total) > 0 ? `<span>最佳 ${escapeHtml(best.total)} 分</span>` : ''}</div>
          </div>
          <div class="mock-action">
            <button type="button" class="btn btn-primary" data-start-mock="${escapeHtml(item.id)}">${isActive ? '继续考试' : '开始模考'}</button>
            <span class="mock-best">${isActive ? '已保存进度' : '客观题自动判分'}</span>
          </div>
        </article>
      `;
    }).join('');
  }

  function renderMockRunner() {
    if (!mockSession) return renderMockHome();
    const home = $('mockHome');
    const runner = $('mockRunner');
    const result = $('mockResult');
    if (home) home.hidden = true;
    if (runner) runner.hidden = false;
    if (result) result.hidden = true;

    const title = $('mockTitle');
    if (title) title.textContent = mockSession.title;
    if (mockSession.idx >= mockSession.qids.length) mockSession.idx = 0;
    renderMockQuestion();
    renderMockSheet();
    startMockTimer();
  }

  function renderMockQuestion() {
    if (!mockSession) return;
    const qid = mockSession.qids[mockSession.idx];
    const q = QUESTION_BY_ID[qid];
    const wrap = $('mockQuestion');
    const bar = $('mockBar');
    if (!q || !wrap) return;
    if (bar) bar.style.width = `${((mockSession.idx + 1) / mockSession.qids.length) * 100}%`;
    const paper = PAPERS[q.paperId];
    const current = mockSession.answers[qid];
    const currentArr = q.type === 'multi' ? (Array.isArray(current) ? current : []) : [];
    const materialHtml = materialBlock(q, paper);
    const top = `<div class="q-topline">
      <span class="badge type-badge">${TYPE_LABEL[q.type] || q.type}</span>
      <span class="badge q-topic">${escapeHtml(q.topic || '专题')}</span>
      <span class="q-source">第 ${mockSession.idx + 1} 题 / ${mockSession.qids.length} · ${q.score} 分</span>
    </div>`;
    if (q.type === 'single' || q.type === 'multi') {
      const options = q.options.map((text, index) => {
        const key = String.fromCharCode(65 + index);
        const selected = q.type === 'single' ? current === key : currentArr.includes(key);
        return `<button type="button" class="option${selected ? ' selected' : ''}" data-mock-option="${key}">
          <span class="option-key">${key}</span><span>${escapeHtml(text)}</span>
        </button>`;
      }).join('');
      wrap.innerHTML = `<article class="question-card">${top}${materialHtml}
        <h2 class="q-title">${multiline(q.stem)}</h2>
        <div class="options">${options}</div>
        ${q.type === 'multi' ? '<div class="kbd-hint" style="text-align:left;margin-top:12px;">多选题：选出所有正确项；错选、漏选均不得分。</div>' : ''}
        ${mockNavHtml()}
      </article>`;
    } else {
      wrap.innerHTML = `<article class="question-card">${top}${materialHtml}
        <h2 class="q-title">${multiline(q.stem)}</h2>
        <textarea class="subj-area" data-mock-subjective placeholder="在这里写要点，交卷后再对照参考答案自评……">${escapeHtml(current || '')}</textarea>
        ${mockNavHtml()}
      </article>`;
    }
  }

  function mockNavHtml() {
    return `<div class="submit-row">
      <button type="button" class="btn btn-ghost" data-mock-nav="prev" ${mockSession.idx <= 0 ? 'disabled' : ''}>‹ 上一题</button>
      <button type="button" class="btn btn-ghost" data-mock-nav="next" ${mockSession.idx >= mockSession.qids.length - 1 ? 'disabled' : ''}>下一题 ›</button>
    </div>`;
  }

  function renderMockSheet() {
    const wrap = $('mockSheetList');
    if (!wrap || !mockSession) return;
    const groups = [
      { type: 'single', label: '一、单选' },
      { type: 'multi', label: '二、多选' },
      { type: 'analysis', label: '三、辨析' },
      { type: 'material', label: '四、材料' }
    ];
    let groupIndex = 0;
    const html = groups.map((group) => {
      const indexes = [];
      mockSession.qids.forEach((qid, index) => {
        if (QUESTION_BY_ID[qid]?.type === group.type) indexes.push(index);
      });
      if (!indexes.length) return '';
      groupIndex += 1;
      const buttons = indexes.map((index) => {
        const qid = mockSession.qids[index];
        const answer = mockSession.answers[qid];
        const answered = Array.isArray(answer) ? answer.length > 0 : Boolean(String(answer || '').trim());
        return `<button type="button" class="sheet-num${answered ? ' answered' : ''}${index === mockSession.idx ? ' current' : ''}" data-sheet-index="${index}">${index + 1}</button>`;
      }).join('');
      return `<div class="sheet-group"><div class="sheet-group-title">${escapeHtml(group.label)}</div><div class="sheet-grid">${buttons}</div></div>`;
    }).join('');
    wrap.innerHTML = html + '<div class="sheet-legend"><i></i>已答 <i></i>未答 <i></i>当前</div>';
  }

  function updateMockAnswer(q, key) {
    if (!mockSession) return;
    if (q.type === 'single') {
      mockSession.answers[q.id] = key;
    } else if (q.type === 'multi') {
      const current = Array.isArray(mockSession.answers[q.id]) ? mockSession.answers[q.id].slice() : [];
      const at = current.indexOf(key);
      if (at >= 0) current.splice(at, 1);
      else current.push(key);
      mockSession.answers[q.id] = current.sort();
    }
    saveMockSession();
    renderMockQuestion();
    renderMockSheet();
  }

  function mockGo(delta) {
    if (!mockSession) return;
    const next = mockSession.idx + delta;
    if (next < 0 || next >= mockSession.qids.length) return;
    mockSession.idx = next;
    saveMockSession();
    renderMockQuestion();
    renderMockSheet();
    const q = $('mockQuestion');
    if (q) q.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function countUnanswered() {
    if (!mockSession) return 0;
    return mockSession.qids.filter((qid) => {
      const q = QUESTION_BY_ID[qid];
      if (!q) return true;
      const value = mockSession.answers[qid];
      if (q.type === 'single') return !value;
      if (q.type === 'multi') return !Array.isArray(value) || !value.length;
      return !String(value || '').trim();
    }).length;
  }

  function submitMock(auto = false) {
    if (!mockSession) return;
    if (!auto) {
      const unanswered = countUnanswered();
      const message = unanswered
        ? `还有 ${unanswered} 题未答，确定现在交卷吗？`
        : '确定交卷吗？交卷后会显示客观题成绩，并让你对主观题自评。';
      if (!window.confirm(message)) return;
    }
    stopMockTimer();
    const record = gradeMock(mockSession, auto);
    mockRecords.push(record);
    saveJson(MOCK_RECORDS_KEY, mockRecords);
    mockSession = null;
    saveMockSession();
    currentResult = record;
    renderMockResult(record);
  }

  function gradeMock(session, auto) {
    const record = {
      id: session.id,
      paperId: session.paperId,
      title: session.title,
      qids: session.qids.slice(),
      answers: JSON.parse(JSON.stringify(session.answers || {})),
      selfScores: {},
      objectiveScore: 0,
      subjectiveScore: 0,
      total: 0,
      byType: {},
      startedAt: session.startedAt,
      submittedAt: Date.now(),
      autoSubmitted: Boolean(auto),
      duration: session.duration || (META.duration || 120) * 60
    };
    session.qids.forEach((qid) => {
      const q = QUESTION_BY_ID[qid];
      if (!q) return;
      if (q.type === 'analysis' || q.type === 'material') {
        const initial = Number(session.selfScores?.[qid] || 0);
        record.selfScores[qid] = Math.max(0, Math.min(Number(q.score) || 0, initial));
      }
    });
    recalcRecord(record);
    return record;
  }

  function recalcRecord(record) {
    const byType = {};
    const init = (type) => {
      if (!byType[type]) byType[type] = { count: 0, possible: 0, obtained: 0, correct: 0, selfScores: {} };
    };
    let objective = 0;
    let subjective = 0;
    record.qids.forEach((qid) => {
      const q = QUESTION_BY_ID[qid];
      if (!q) return;
      init(q.type);
      const bucket = byType[q.type];
      bucket.count += 1;
      bucket.possible += Number(q.score) || 0;
      if (q.type === 'single' || q.type === 'multi') {
        if (isCorrect(q, record.answers?.[qid])) {
          bucket.correct += 1;
          bucket.obtained += Number(q.score) || 0;
          objective += Number(q.score) || 0;
        }
      } else {
        const score = Math.max(0, Math.min(Number(q.score) || 0, Number(record.selfScores?.[qid] || 0)));
        bucket.obtained += score;
        bucket.selfScores[qid] = score;
        record.selfScores[qid] = score;
        subjective += score;
      }
    });
    record.byType = byType;
    record.objectiveScore = objective;
    record.subjectiveScore = subjective;
    record.total = objective + subjective;
  }

  function refreshResultScores(record) {
    const total = $('resultTotal');
    const breakdown = $('resultBreakdown');
    if (total) total.textContent = String(round(record.total));
    if (breakdown) breakdown.textContent = `客观 ${round(record.objectiveScore)}/50 + 主观 ${round(record.subjectiveScore)}/50`;
    ['single', 'multi', 'analysis', 'material'].forEach((type) => {
      const el = document.querySelector(`[data-result-type="${type}"]`);
      const bucket = record.byType?.[type];
      if (el && bucket) {
        const extra = (type === 'single' || type === 'multi') ? ` · 对 ${bucket.correct}/${bucket.count}` : ` · 自评`;
        el.textContent = `${round(bucket.obtained)} / ${bucket.possible}${extra}`;
      }
    });
  }

  function round(n) { return Math.round((Number(n) || 0) * 10) / 10; }

  function renderMockResult(record) {
    const home = $('mockHome');
    const runner = $('mockRunner');
    const wrap = $('mockResult');
    if (home) home.hidden = true;
    if (runner) runner.hidden = true;
    if (wrap) wrap.hidden = false;

    const buckets = record.byType || {};
    const section = (type, label) => {
      const bucket = buckets[type] || { obtained: 0, possible: 0, correct: 0, count: 0 };
      const extra = (type === 'single' || type === 'multi') ? ` · 对 ${bucket.correct}/${bucket.count}` : ' · 自评';
      return `<div class="result-section">
        <div class="rs-label">${label}</div>
        <div class="rs-score" data-result-type="${type}">${round(bucket.obtained)} / ${bucket.possible}${extra}</div>
      </div>`;
    };

    const subjectiveRows = record.qids.filter((qid) => ['analysis', 'material'].includes(QUESTION_BY_ID[qid]?.type)).map((qid, index) => {
      const q = QUESTION_BY_ID[qid];
      const value = Number(record.selfScores?.[qid] || 0);
      const prompt = `${index + 1}. ${q.stem.replace(/\n/g, ' ')}`;
      return `<div class="self-row">
        <div class="self-q">${escapeHtml(prompt.slice(0, 150))}${prompt.length > 150 ? '…' : ''}</div>
        <div class="self-control">自评 <input type="number" min="0" max="${Number(q.score) || 0}" step="1" value="${value}" data-self-score="${escapeHtml(qid)}" /> / ${Number(q.score) || 0} 分</div>
      </div>`;
    }).join('');

    const review = record.qids.map((qid, index) => {
      const q = QUESTION_BY_ID[qid];
      if (!q) return '';
      let answerHtml = '';
      let status = '';
      if (q.type === 'single' || q.type === 'multi') {
        const correct = isCorrect(q, record.answers?.[qid]);
        status = correct ? '已答对' : '已答错';
        const userAnswer = Array.isArray(record.answers?.[qid]) ? record.answers[qid].join('') : (record.answers?.[qid] || '未作答');
        answerHtml = `<div class="review-answer ${correct ? 'good' : 'bad'}">
          <strong>${correct ? '回答正确' : '回答错误'}</strong> · 你的答案：${escapeHtml(userAnswer)} · 正确答案：${escapeHtml(q.answer)}
        </div>${q.explanation ? `<div class="review-answer">备注：${escapeHtml(q.explanation)}</div>` : ''}`;
      } else {
        const score = record.selfScores?.[qid] || 0;
        status = `自评 ${score} 分`;
        answerHtml = `<div class="review-answer"><strong>${q.type === 'analysis' && q.verdict ? `判断：${escapeHtml(q.verdict)}` : '参考答案'}</strong><br />${multiline(q.reference || '')}</div>`;
      }
      return `<details class="review-item">
        <summary>${index + 1}. ${escapeHtml(q.stem.replace(/\n/g, ' ').slice(0, 110))}${q.stem.length > 110 ? '…' : ''} · ${status}</summary>
        <div class="review-body">
          <div class="review-stem">${multiline(q.stem)}</div>
          ${answerHtml}
        </div>
      </details>`;
    }).join('');

    wrap.innerHTML = `
      <div class="mock-result-hero">
        <div>
          <h2>交卷完成</h2>
          <p>${escapeHtml(record.title)} · 客观题已自动判分；主观题请对照参考答案自评。</p>
        </div>
        <div class="result-score">
          <div class="big" id="resultTotal">${round(record.total)}</div>
          <div class="small" id="resultBreakdown">客观 ${round(record.objectiveScore)}/50 + 主观 ${round(record.subjectiveScore)}/50</div>
        </div>
      </div>
      <div class="result-sections">
        ${section('single', '一、单选 30 分')}
        ${section('multi', '二、多选 20 分')}
        ${section('analysis', '三、辨析 20 分')}
        ${section('material', '四、材料 30 分')}
      </div>
      ${subjectiveRows ? `<div class="result-self">
        <h3>主观题自评</h3>
        <p>客观题是机器判的；辨析题和材料题请对照后面的参考答案，按“要点是否写全”给自己的每题打分。分数会即时汇总到总分。</p>
        ${subjectiveRows}
      </div>` : ''}
      <div class="result-actions">
        <button type="button" class="btn btn-primary" data-mock-retry="${escapeHtml(record.paperId)}">再考一次</button>
        <button type="button" class="btn btn-ghost" data-mock-home>返回模考</button>
        <button type="button" class="btn btn-ghost" data-result-home>回首页</button>
      </div>
      <div class="review-list">${review}</div>
    `;
  }

  /* ==================== 全局事件 ==================== */
  function openMockFromButton(paperId) {
    if (mockSession && mockSession.paperId === paperId) {
      currentResult = null;
      showView('mock');
      return;
    }
    if (mockSession && mockSession.paperId !== paperId) {
      if (!window.confirm('你还有一场未交卷的模考。开始新考试将放弃旧进度，确定吗？')) return;
      mockSession = null;
      saveMockSession();
    }
    createMockSession(paperId);
  }

  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach((tab) => {
      tab.addEventListener('click', () => showView(tab.dataset.view));
    });
    $('brandHomeBtn')?.addEventListener('click', () => showView('home'));

    $('smartStartBtn')?.addEventListener('click', () => startPractice({ type: 'all', order: 'random', smart: true }));
    $('wrongStartBtn')?.addEventListener('click', () => startPractice({ type: 'all', wrongOnly: true, order: 'seq' }));
    $('homeRandomBtn')?.addEventListener('click', () => {
      const type = 'all';
      const filters = {
        type,
        paperId: 'all',
        topic: $('homeTopic')?.value || 'all',
        wrongOnly: Boolean($('homeWrongOnly')?.checked),
        order: 'random'
      };
      startPractice(filters);
    });
    $('homeTopic')?.addEventListener('change', () => { /* 刷题时读取 */ });
    $('typeGrid')?.addEventListener('click', (event) => {
      const card = event.target.closest('[data-type]');
      if (!card) return;
      startPractice({
        type: card.dataset.type,
        topic: $('homeTopic')?.value || 'all',
        wrongOnly: Boolean($('homeWrongOnly')?.checked),
        order: 'seq'
      });
    });
    $('paperList')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-mock]');
      if (btn) openMockFromButton(btn.dataset.mock);
    });

    $('fcDeckTabs')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-deck]');
      if (!btn) return;
      fcDeck = btn.dataset.deck;
      fcDirty = true;
      renderFlashcards();
    });
    $('fcUnmasteredOnly')?.addEventListener('change', (event) => {
      fcOnlyUnmastered = Boolean(event.target.checked);
      fcDirty = true;
      renderFlashcards();
    });
    $('fcShuffleBtn')?.addEventListener('click', () => {
      if (!fcQueue.length) { fcDirty = true; renderFlashcards(); }
      if (!fcQueue.length) return;
      fcQueue = shuffle(fcQueue);
      fcIdx = 0;
      fcFlipped = false;
      renderFlashcards();
    });
    $('fcWrongBtn')?.addEventListener('click', () => {
      fcDeck = 'wrong';
      fcDirty = true;
      renderFlashcards();
    });
    $('fcScene')?.addEventListener('click', flipCard);
    $('fcPrevBtn')?.addEventListener('click', fcPrev);
    $('fcNextBtn')?.addEventListener('click', fcNext);
    $('fcForgotBtn')?.addEventListener('click', () => markCard(false));
    $('fcKnowBtn')?.addEventListener('click', () => markCard(true));

    $('practiceTypeChips')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-practice-type]');
      if (!btn) return;
      document.querySelectorAll('#practiceTypeChips .type-chip').forEach((item) => item.classList.toggle('active', item === btn));
      updatePracticeHint();
    });
    ['practicePaper', 'practiceTopic', 'practiceOrder', 'practiceWrongOnly'].forEach((id) => {
      $(id)?.addEventListener('change', updatePracticeHint);
    });
    $('practiceStartBtn')?.addEventListener('click', () => startPractice(practiceFiltersFromSetup()));
    $('practiceBackBtn')?.addEventListener('click', () => {
      practiceSession = null;
      showPracticeSetup();
    });
    $('practiceWrongBtn')?.addEventListener('click', () => {
      if (!practiceSession) return;
      startPractice({ ...practiceSession.filters, wrongOnly: true, smart: false, order: 'seq' });
    });
    $('practicePrevBtn')?.addEventListener('click', practicePrev);
    $('practiceNextBtn')?.addEventListener('click', practiceNext);
    $('practiceCard')?.addEventListener('click', (event) => {
      if (!practiceSession) return;
      const q = currentPracticeQuestion();
      if (!q) return;
      const option = event.target.closest('[data-option]');
      if (option) {
        const key = option.dataset.option;
        if (q.type === 'single') {
          submitObjective(q, key);
        } else {
          const current = Array.isArray(practiceSession.selections[q.id]) ? practiceSession.selections[q.id].slice() : [];
          const at = current.indexOf(key);
          if (at >= 0) current.splice(at, 1);
          else current.push(key);
          practiceSession.selections[q.id] = current.sort();
          renderPracticeQuestion();
        }
        return;
      }
      const submit = event.target.closest('[data-submit-multi]');
      if (submit) {
        const selected = practiceSession.selections[q.id] || [];
        if (!selected.length) return;
        submitObjective(q, selected);
        return;
      }
      const reveal = event.target.closest('[data-reveal]');
      if (reveal) {
        const textarea = $('practiceCard')?.querySelector('[data-subjective-input]');
        const record = practiceSession.records[q.id] || {};
        record.revealed = true;
        record.text = textarea ? textarea.value : (record.text || '');
        record.selfRate = record.selfRate || '';
        record.graded = Boolean(record.graded);
        practiceSession.records[q.id] = record;
        renderPracticeQuestion();
        return;
      }
      const rate = event.target.closest('[data-self-rate]');
      if (rate) {
        const record = practiceSession.records[q.id] || { revealed: true, text: '' };
        record.selfRate = rate.dataset.selfRate;
        practiceSession.records[q.id] = record;
        applySelfRate(q, record.selfRate, record);
        renderPracticeQuestion();
        return;
      }
      if (event.target.closest('[data-practice-next]')) {
        practiceNext();
      }
    });
    $('practiceCard')?.addEventListener('input', (event) => {
      if (!practiceSession) return;
      const q = currentPracticeQuestion();
      if (!q) return;
      if (event.target.matches('[data-subjective-input]')) {
        const record = practiceSession.records[q.id] || {};
        record.text = event.target.value;
        practiceSession.records[q.id] = record;
      }
    });

    $('mockList')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-start-mock]');
      if (btn) openMockFromButton(btn.dataset.startMock);
    });
    $('mockResumeBanner')?.addEventListener('click', (event) => {
      if (event.target.closest('[data-resume-mock]')) {
        currentResult = null;
        showView('mock');
      }
    });
    $('mockExitBtn')?.addEventListener('click', () => {
      stopMockTimer();
      currentResult = null;
      renderMockHome();
    });
    $('mockSubmitBtn')?.addEventListener('click', () => submitMock(false));
    $('mockQuestion')?.addEventListener('click', (event) => {
      if (!mockSession) return;
      const q = QUESTION_BY_ID[mockSession.qids[mockSession.idx]];
      if (!q) return;
      const option = event.target.closest('[data-mock-option]');
      if (option) {
        updateMockAnswer(q, option.dataset.mockOption);
        return;
      }
      const nav = event.target.closest('[data-mock-nav]');
      if (nav) mockGo(nav.dataset.mockNav === 'next' ? 1 : -1);
    });
    $('mockQuestion')?.addEventListener('input', (event) => {
      if (!mockSession) return;
      const q = QUESTION_BY_ID[mockSession.qids[mockSession.idx]];
      if (!q) return;
      if (event.target.matches('[data-mock-subjective]')) {
        mockSession.answers[q.id] = event.target.value;
        saveMockSession();
        renderMockSheet();
      }
    });
    $('mockSheetList')?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-sheet-index]');
      if (!btn || !mockSession) return;
      mockSession.idx = Number(btn.dataset.sheetIndex);
      saveMockSession();
      renderMockQuestion();
      renderMockSheet();
    });
    $('mockResult')?.addEventListener('input', (event) => {
      if (!currentResult) return;
      if (event.target.matches('[data-self-score]')) {
        const qid = event.target.dataset.selfScore;
        const q = QUESTION_BY_ID[qid];
        if (!q) return;
        const value = Math.max(0, Math.min(Number(q.score) || 0, Number(event.target.value) || 0));
        currentResult.selfScores[qid] = value;
        recalcRecord(currentResult);
        const idx = mockRecords.findIndex((item) => item.id === currentResult.id);
        if (idx >= 0) mockRecords[idx] = currentResult;
        saveJson(MOCK_RECORDS_KEY, mockRecords);
        refreshResultScores(currentResult);
      }
    });
    $('mockResult')?.addEventListener('click', (event) => {
      const retry = event.target.closest('[data-mock-retry]');
      if (retry) {
        currentResult = null;
        createMockSession(retry.dataset.mockRetry);
        return;
      }
      if (event.target.closest('[data-mock-home]')) {
        currentResult = null;
        renderMockHome();
        return;
      }
      if (event.target.closest('[data-result-home]')) {
        currentResult = null;
        showView('home');
      }
    });

    $('installBtn')?.addEventListener('click', async () => {
      if (!deferredPrompt) {
        showToast('如果浏览器没有弹出安装提示，可以在浏览器菜单里选择“安装应用”。');
        return;
      }
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      deferredPrompt = null;
      $('installBtn').hidden = true;
    });

    document.addEventListener('keydown', (event) => {
      const target = event.target;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (currentView === 'flashcards') {
        if (event.code === 'Space') {
          if (target && target.closest && target.closest('button')) return;
          event.preventDefault();
          flipCard();
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          fcNext();
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          fcPrev();
        } else if (event.key === '1') {
          markCard(false);
        } else if (event.key === '2') {
          markCard(true);
        }
      }
    });

    let touchStartX = 0;
    let touchStartY = 0;
    $('fcScene')?.addEventListener('touchstart', (event) => {
      const touch = event.changedTouches[0];
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
    }, { passive: true });
    $('fcScene')?.addEventListener('touchend', (event) => {
      const touch = event.changedTouches[0];
      const dx = touch.clientX - touchStartX;
      const dy = touch.clientY - touchStartY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        fcSwipeAt = Date.now();
        if (dx < 0) fcNext();
        else fcPrev();
      }
    }, { passive: true });
  }

  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    const btn = $('installBtn');
    if (btn) btn.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    const btn = $('installBtn');
    if (btn) btn.hidden = true;
  });

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    navigator.serviceWorker.register('./sw.js').catch(() => { /* ignore */ });
  }

  window.addEventListener('hashchange', () => {
    const name = location.hash.replace('#', '');
    if (['home', 'flashcards', 'practice', 'mock'].includes(name)) showView(name);
  });

  function init() {
    ensureToday();
    populatePracticeSetup();
    bindEvents();

    mockSession = readJson(MOCK_SESSION_KEY, null);
    if (mockSession && (mockSession.submitted || !Array.isArray(mockSession.qids) || !mockSession.qids.length)) {
      mockSession = null;
      saveMockSession();
    }

    const hash = location.hash.replace('#', '');
    const initial = ['home', 'flashcards', 'practice', 'mock'].includes(hash) ? hash : 'home';
    showView(initial);
    registerServiceWorker();

    setInterval(() => {
      if (currentView === 'home') {
        renderCountdown();
        renderHeroStats();
      }
    }, 60000);
  }

  init();
})();
