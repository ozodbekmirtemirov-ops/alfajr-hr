/* ALFAJR · HR DEPARTMENT — module A3: REGULATIONS (+ AI analysis, tasks, reminders, dashboards) */
(function () {
  'use strict';

  const T = (k, s) => HR.t('reg.' + k, s);
  const E = (s) => HR.ui.esc(s == null ? '' : String(s));
  const BUCKET = 'hr-files';
  const SECTIONS = [
    ['rules', 'Правила'], ['actions', 'Обязательные действия'], ['deadlines', 'Сроки выполнения'],
    ['norms', 'Рабочие нормы'], ['late_rules', 'Правила опоздания'], ['behavior', 'Правила поведения'],
    ['phone_rules', 'Правила работы с телефонами'], ['kpi_rules', 'Правила выполнения KPI'],
    ['consequences', 'Возможные последствия нарушения']
  ];
  const FREQ = () => ({ once: T('f_once', 'Разово'), daily: T('f_daily', 'Ежедневно'), weekly: T('f_weekly', 'Еженедельно'), monthly: T('f_monthly', 'Ежемесячно') });
  const ST_LABEL = () => ({ pending: [T('s_pending', 'В работе'), 'info'], done: [T('s_done', 'Выполнено'), 'ok'], overdue: [T('s_overdue', 'Просрочено'), 'bad'], cancelled: [T('s_cancelled', 'Отменено'), ''] });
  let adminTab = 'list';
  let empTab = 'today';

  /* ---------------- date helpers (YYYY-MM-DD, UTC arithmetic) ---------------- */
  const D = (s) => new Date(s + 'T00:00:00Z');
  const ymd = (d) => d.toISOString().slice(0, 10);
  const addDays = (s, n) => { const d = D(s); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
  const wd = (s) => D(s).getUTCDay() || 7; // 1=Mon..7=Sun
  const weekStart = (s) => addDays(s, 1 - wd(s));
  const weekEnd = (s) => addDays(s, 7 - wd(s));
  const monthEnd = (s) => HR.monthRange(s.slice(0, 7)).to;
  const dm = (s) => s ? s.slice(8, 10) + '.' + s.slice(5, 7) : '';

  function dueFor(freq, offset, start) {
    const today = HR.today();
    if (freq === 'daily') return today;
    if (freq === 'weekly') return weekEnd(today);
    if (freq === 'monthly') return monthEnd(today);
    const base = start && start > today ? start : (start || today);
    return offset != null && offset !== '' && !isNaN(+offset) ? addDays(base, Math.max(0, Math.round(+offset))) : (base < today ? today : base);
  }
  const effStatus = (t) => (t.status === 'pending' && t.due_date && t.due_date < HR.today()) ? 'overdue' : t.status;

  function calc(tasks) {
    const today = HR.today();
    const live = tasks.filter((t) => t.status !== 'cancelled');
    const done = live.filter((t) => t.status === 'done');
    const overdue = live.filter((t) => effStatus(t) === 'overdue');
    const dueSoFar = live.filter((t) => t.status === 'done' || effStatus(t) === 'overdue' || (t.due_date && t.due_date <= today));
    const todayL = live.filter((t) => t.status !== 'done' && t.due_date === today);
    const upcoming = live.filter((t) => t.status === 'pending' && (!t.due_date || t.due_date > today));
    // partial credit: done_count / target for tasks that are already due
    let num = 0, den = 0;
    dueSoFar.forEach((t) => { const tg = Math.max(1, t.target || 1); den += 1; num += t.status === 'done' ? 1 : Math.min(1, (t.done_count || 0) / tg); });
    const pct = den ? Math.round((num / den) * 100) : null;
    return { live, done, overdue, today: todayL, upcoming, pct };
  }
  const pctTxt = (p) => p == null ? '—' : p + '%';
  const pctTone = (p) => p == null ? '' : p >= 80 ? 'ok' : p >= 50 ? 'warn' : 'bad';
  const lines = (s) => String(s || '').split(/\r?\n/).map((x) => x.replace(/^\s*[-•*\d.)]+\s*/, '').trim()).filter(Boolean);
  const toArr = (v) => Array.isArray(v) ? v : (v == null || v === '' ? [] : String(v).split(','));
  const err = (e) => { HR.ui.toast(e.message || String(e), 'bad'); };

  /* ---------------- data ---------------- */
  async function loadAdmin() {
    const db = HR.db;
    const [r, a, t, dir, depts] = await Promise.all([
      db.from('hr_regulations').select('*').order('created_at', { ascending: false }),
      db.from('hr_regulation_assignments').select('*'),
      db.from('hr_regulation_tasks').select('*').order('due_date', { ascending: true }).limit(10000),
      HR.dir(), HR.depts()
    ]);
    for (const x of [r, a, t]) if (x.error) throw x.error;
    const staff = (dir || []).filter((p) => p.role !== 'camera');
    return { regs: r.data || [], asg: a.data || [], tasks: t.data || [], dir: staff, depts: depts || [] };
  }
  function membersOf(S, regId) {
    const set = new Set();
    S.asg.filter((a) => a.regulation_id === regId).forEach((a) => {
      if (a.employee_id) set.add(a.employee_id);
      if (a.department_id) S.dir.filter((p) => p.department_id === a.department_id && p.status !== 'disabled').forEach((p) => set.add(p.id));
    });
    return [...set];
  }
  const ackOf = (S, regId, empId) => { const a = S.asg.find((x) => x.regulation_id === regId && x.employee_id === empId && x.acknowledged_at); return a ? a.acknowledged_at : null; };
  const isActive = (r) => { const td = HR.today(); return (!r.start_date || r.start_date <= td) && (!r.end_date || r.end_date >= td); };

  /* recurring tasks: create current-period instance for daily/weekly/monthly templates (admin, idempotent) */
  async function rollover(S) {
    const groups = new Map();
    S.tasks.forEach((t) => {
      if (t.frequency === 'once' || t.status === 'cancelled' || !t.regulation_id) return;
      const k = [t.regulation_id, t.employee_id, t.title, t.frequency].join('|');
      const g = groups.get(k);
      if (!g || (t.due_date || '') > (g.due_date || '')) groups.set(k, t);
    });
    const rows = [];
    groups.forEach((t) => {
      const reg = S.regs.find((r) => r.id === t.regulation_id);
      if (!reg || !isActive(reg) || !membersOf(S, reg.id).includes(t.employee_id)) return;
      const due = dueFor(t.frequency);
      if ((t.due_date || '') < due) rows.push({ regulation_id: t.regulation_id, employee_id: t.employee_id, title: t.title, frequency: t.frequency, target: t.target, unit: t.unit, due_date: due, status: 'pending', done_count: 0, source: 'recurring' });
    });
    if (!rows.length) return 0;
    const { data, error } = await HR.db.from('hr_regulation_tasks').insert(rows).select();
    if (error) { err(error); return 0; }
    S.tasks.push(...(data || []));
    HR.audit('regulation_tasks_rollover', 'hr_regulation_tasks', null, { count: rows.length });
    return rows.length;
  }

  /* ---------------- shared views ---------------- */
  function sectionsHtml(reg) {
    const c = reg.content || {};
    let h = '';
    SECTIONS.forEach(([k, l]) => {
      const items = toArr(c[k]).filter(Boolean);
      if (!items.length) return;
      h += '<div class="mt"><div class="stat"><div class="l">' + E(T('sec_' + k, l)) + '</div></div><div class="list">' +
        items.map((x) => '<div class="it"><span class="badge brand">' + HR.icon('check') + '</span><div class="m">' + E(x) + '</div></div>').join('') + '</div></div>';
    });
    if (!h && c.raw_text) h = '<div class="small" style="white-space:pre-wrap;line-height:1.55">' + E(c.raw_text) + '</div>';
    return h || HR.ui.empty(T('no_sections', 'Разделы не заполнены'), '');
  }
  function fineHtml(reg) {
    const f = Array.isArray(reg.fine_rules) ? reg.fine_rules : [];
    if (!f.length) return '<div class="muted small">' + E(T('no_fines', 'Штрафные правила не установлены')) + '</div>';
    return '<div class="list">' + f.map((x) => '<div class="it"><span class="badge warn">' + E(x.code || '') + '</span><div class="m"><b>' + E(x.title) + '</b><span>' + E(x.condition || '') + '</span></div>' +
      (x.amount != null && x.amount !== '' ? '<b>' + E(HR.fmt.money(+x.amount)) + '</b>' : '<span class="muted small">' + E(T('by_decision', 'по решению')) + '</span>') + '</div>').join('') + '</div>' +
      '<div class="muted small mt">' + E(T('fine_note', 'Взыскание применяется только после проверки и одобрения администратором и в соответствии с законодательством.')) + '</div>';
  }
  function taskItem(t, opts) {
    opts = opts || {};
    const s = effStatus(t), sl = ST_LABEL()[s] || [s, ''];
    const tg = Math.max(1, t.target || 1), dc = t.done_count || 0;
    const p = Math.min(100, Math.round(dc / tg * 100));
    let btn = '';
    if (opts.employee) {
      if (t.status !== 'done' && t.status !== 'cancelled') btn = '<button class="btn sm primary" data-do="' + t.id + '">' + HR.icon('check') + (tg > 1 ? '+1' : E(T('mark_done', 'Готово'))) + '</button>';
      else if (t.status === 'done' && t.due_date >= HR.today()) btn = '<button class="btn sm ghost" data-undo="' + t.id + '">' + E(T('undo', 'Отменить')) + '</button>';
    }
    if (opts.admin) btn = (t.status !== 'cancelled' && t.status !== 'done' ? '<button class="btn sm ghost" data-cancel="' + t.id + '" title="' + E(T('cancel_task', 'Отменить задачу')) + '">' + HR.icon('x') + '</button>' : '') +
      '<button class="btn sm ghost danger" data-del="' + t.id + '" title="' + E(T('delete', 'Удалить')) + '">' + HR.icon('trash') + '</button>';
    return '<div class="it"><div class="m"><b>' + E(t.title) + '</b><span>' + E(FREQ()[t.frequency] || '') + (t.due_date ? ' · ' + E(T('due', 'срок')) + ' ' + E(HR.fmt.date(t.due_date)) : '') +
      (opts.who ? ' · ' + E(opts.who) : '') + (opts.reg ? ' · ' + E(opts.reg) : '') + '</span>' +
      (tg > 1 ? '<div class="row mt" style="margin-top:6px"><div class="prog" style="flex:1"><i style="width:' + p + '%"></i></div><span class="small muted">' + dc + '/' + tg + (t.unit ? ' ' + E(t.unit) : '') + '</span></div>' : '') +
      '</div><span class="badge ' + sl[1] + '">' + E(sl[0]) + '</span>' + btn + '</div>';
  }
  async function openFile(path) {
    const { data, error } = await HR.db.storage.from(BUCKET).createSignedUrl(path, 3600);
    if (error) return err(error);
    window.open(data.signedUrl, '_blank', 'noopener');
  }
  function fileBtn(reg) {
    if (!reg.file_url) return '';
    return '<button class="btn sm" data-file="' + E(reg.file_url) + '">' + HR.icon('file') + E(reg.file_url.split('/').pop()) + '</button>';
  }
  function bindFile(el) { el.querySelectorAll('[data-file]').forEach((b) => b.onclick = () => openFile(b.dataset.file)); }

  /* ---------------- HR.regSummary ---------------- */
  HR.regSummary = async function (uid) {
    uid = uid || HR.uid;
    const { data, error } = await HR.db.from('hr_regulation_tasks').select('*').eq('employee_id', uid).neq('status', 'cancelled').limit(5000);
    if (error) return { pct: null, today: [], overdue: 0, error: error.message };
    const c = calc(data || []);
    return { pct: c.pct, today: c.today, overdue: c.overdue.length, done: c.done.length, total: c.live.length, upcoming: c.upcoming.length };
  };

  /* =====================================================================
     ADMIN
     ===================================================================== */
  async function adminMain(el) {
    el.innerHTML = HR.ui.title({ eyebrow: 'REGULATIONS', title: T('title', 'Регламенты'), sub: T('sub_admin', 'Правила, задачи и контроль выполнения'),
      actions: '<button class="btn primary" id="rg-new">' + HR.icon('plus') + E(T('new', 'Новый регламент')) + '</button>' }) + HR.ui.skeleton(6);
    let S;
    try { S = await loadAdmin(); } catch (e) { return err(e); }
    const rolled = await rollover(S);
    if (rolled) HR.ui.toast(T('rolled', 'Созданы задачи текущего периода: ') + rolled, 'ok');

    const head = HR.ui.title({ eyebrow: 'REGULATIONS', title: T('title', 'Регламенты'), sub: T('sub_admin', 'Правила, задачи и контроль выполнения'),
      actions: '<button class="btn primary" id="rg-new">' + HR.icon('plus') + E(T('new', 'Новый регламент')) + '</button>' });
    el.innerHTML = head + '<div class="tbar">' + HR.ui.seg('rgtab', [{ v: 'list', l: T('tab_list', 'Регламенты') }, { v: 'dash', l: T('tab_dash', 'Дашборд') }, { v: 'tasks', l: T('tab_tasks', 'Все задачи') }], adminTab) + '</div><div id="rg-body"></div>';
    el.querySelector('#rg-new').onclick = () => editor(null);
    HR.ui.bindSeg(el, 'rgtab', (v) => { adminTab = v; draw(); });
    const body = el.querySelector('#rg-body');
    const draw = () => { if (adminTab === 'dash') adminDash(body, S); else if (adminTab === 'tasks') adminTasks(body, S); else adminList(body, S); };
    draw();
  }

  function adminList(body, S) {
    if (!S.regs.length) {
      body.innerHTML = HR.ui.card(HR.ui.empty(T('empty_regs', 'Регламентов пока нет'), T('empty_regs_t', 'Создайте первый регламент — вставьте текст или загрузите файл.'), '<button class="btn primary" id="rg-new2">' + HR.icon('plus') + E(T('new', 'Новый регламент')) + '</button>'));
      body.querySelector('#rg-new2').onclick = () => editor(null);
      return;
    }
    body.innerHTML = '<div class="card"><div id="rg-tbl"></div></div>';
    const rows = S.regs.map((r) => {
      const m = membersOf(S, r.id);
      const c = calc(S.tasks.filter((t) => t.regulation_id === r.id));
      const ack = m.filter((id) => ackOf(S, r.id, id)).length;
      return Object.assign({}, r, { _m: m.length, _pct: c.pct, _ack: ack, _tasks: c.live.length });
    });
    HR.ui.table(body.querySelector('#rg-tbl'), {
      columns: [
        { key: 'title', label: T('c_title', 'Название'), render: (r) => '<b>' + E(r.title) + '</b>' + (isActive(r) ? '' : ' <span class="badge">' + E(T('inactive', 'не действует')) + '</span>') + (r.description ? '<div class="small muted">' + E(String(r.description).slice(0, 90)) + '</div>' : '') },
        { key: 'version', label: T('c_ver', 'Версия'), render: (r) => '<span class="badge brand">v' + E(r.version) + '</span>', sort: (r) => r.version },
        { key: '_m', label: T('c_asg', 'Назначено'), render: (r) => E(r._m) + ' ' + E(T('people', 'чел.')), sort: (r) => r._m },
        { key: '_ack', label: T('c_ack', 'Ознакомлены'), render: (r) => E(r._ack) + '/' + E(r._m), sort: (r) => r._ack },
        { key: '_tasks', label: T('c_tasks', 'Задач'), sort: (r) => r._tasks },
        { key: '_pct', label: T('c_comp', 'Выполнение'), render: (r) => '<span class="badge ' + pctTone(r._pct) + '">' + pctTxt(r._pct) + '</span>', sort: (r) => r._pct == null ? -1 : r._pct },
        { key: 'start_date', label: T('c_period', 'Период'), render: (r) => E(r.start_date ? HR.fmt.date(r.start_date) : '—') + ' — ' + E(r.end_date ? HR.fmt.date(r.end_date) : '∞'), sort: (r) => r.start_date || '' }
      ],
      rows, search: (r) => r.title + ' ' + (r.description || ''),
      onRow: (r) => HR.go('#/regulations/' + r.id),
      exportName: 'regulations'
    });
  }

  function empStats(S) {
    return S.dir.filter((p) => S.tasks.some((t) => t.employee_id === p.id)).map((p) => {
      const c = calc(S.tasks.filter((t) => t.employee_id === p.id));
      return { p, c, name: HR.name(p) };
    }).sort((a, b) => (b.c.pct == null ? -1 : b.c.pct) - (a.c.pct == null ? -1 : a.c.pct));
  }

  function adminDash(body, S) {
    const all = calc(S.tasks);
    const es = empStats(S);
    const onTrack = es.filter((x) => x.c.pct != null && x.c.pct >= 80 && !x.c.overdue.length);
    const lag = es.filter((x) => (x.c.pct != null && x.c.pct < 80) || x.c.overdue.length);
    const toMark = S.tasks.filter((t) => t.status === 'pending' && t.due_date && t.due_date < HR.today());
    body.innerHTML =
      '<div class="grid g4">' +
      HR.ui.card(HR.ui.stat(T('st_regs', 'Регламенты'), S.regs.length, S.regs.filter(isActive).length + ' ' + T('active', 'действуют'), 'brand')) +
      HR.ui.card(HR.ui.stat(T('st_tasks', 'Задач'), all.live.length, all.today.length + ' ' + T('today_l', 'на сегодня'), 'info')) +
      HR.ui.card(HR.ui.stat(T('st_comp', 'Выполнение'), pctTxt(all.pct), all.done.length + ' ' + T('done_l', 'выполнено'), pctTone(all.pct) || 'info')) +
      HR.ui.card(HR.ui.stat(T('st_over', 'Просрочено'), all.overdue.length, toMark.length ? toMark.length + ' ' + T('not_marked', 'не отмечены в базе') : T('all_marked', 'учтены'), all.overdue.length ? 'bad' : 'ok')) +
      '</div>' +
      HR.ui.card(es.length ? '<div id="rg-chart" class="chart"></div>' : HR.ui.empty(T('no_tasks', 'Задач пока нет'), T('no_tasks_t', 'Создайте задачи из регламента через AI-анализ или вручную.')), { title: T('chart_emp', 'Выполнение по сотрудникам'), cls: 'mt' }) +
      '<div class="grid g2 mt">' +
      HR.ui.card(onTrack.length ? '<div class="list">' + onTrack.map(empRow).join('') + '</div>' : '<div class="muted small">' + E(T('nobody', 'Пока нет')) + '</div>', { title: T('on_track', 'Выполняют регламент'), right: HR.ui.badge(onTrack.length, 'ok') }) +
      HR.ui.card(lag.length ? '<div class="list">' + lag.map(empRow).join('') + '</div>' : '<div class="muted small">' + E(T('nobody_lag', 'Отстающих нет')) + '</div>', { title: T('lagging', 'Отстают'), right: HR.ui.badge(lag.length, lag.length ? 'bad' : 'ok') }) +
      '</div>' +
      HR.ui.card('<div id="rg-over"></div>', { title: T('overdue_tasks', 'Просроченные задачи'), cls: 'mt',
        right: toMark.length ? '<button class="btn sm danger" id="rg-mark">' + HR.icon('alert') + E(T('mark_overdue', 'Отметить просроченные')) + ' (' + toMark.length + ')</button>' : '' });

    function empRow(x) {
      return '<div class="it click" data-emp="' + x.p.id + '" style="cursor:pointer">' + HR.ui.av(x.p) + '<div class="m"><b>' + E(x.name) + '</b><span>' + E(x.p.position || '') +
        ' · ' + x.c.done.length + '/' + x.c.live.length + (x.c.overdue.length ? ' · ' + x.c.overdue.length + ' ' + T('overdue_l', 'просрочено') : '') + '</span>' +
        '<div style="margin-top:6px">' + HR.ui.prog(x.c.pct || 0) + '</div></div><span class="badge ' + pctTone(x.c.pct) + '">' + pctTxt(x.c.pct) + '</span></div>';
    }
    body.querySelectorAll('[data-emp]').forEach((n) => n.onclick = () => HR.go('#/employees/' + n.dataset.emp));
    if (es.length) HR.ui.chart.bar(body.querySelector('#rg-chart'), { labels: es.map((x) => x.p.first_name || x.name), series: [{ name: T('comp', 'Выполнение'), values: es.map((x) => x.c.pct || 0) }], suffix: '%', height: 220 });
    const ov = body.querySelector('#rg-over');
    const nameOf = (id) => { const p = S.dir.find((x) => x.id === id); return p ? HR.name(p) : '—'; };
    const regOf = (id) => { const r = S.regs.find((x) => x.id === id); return r ? r.title : '—'; };
    HR.ui.table(ov, {
      columns: [
        { key: 'title', label: T('c_task', 'Задача'), render: (t) => '<b>' + E(t.title) + '</b><div class="small muted">' + E(regOf(t.regulation_id)) + '</div>' },
        { key: 'employee_id', label: T('c_emp', 'Сотрудник'), render: (t) => E(nameOf(t.employee_id)), sort: (t) => nameOf(t.employee_id) },
        { key: 'due_date', label: T('c_due', 'Срок'), render: (t) => E(HR.fmt.date(t.due_date)) },
        { key: 'done_count', label: T('c_prog', 'Прогресс'), render: (t) => E((t.done_count || 0) + '/' + (t.target || 1)) },
        { key: 'status', label: T('c_status', 'Статус'), render: (t) => HR.ui.badge(t.status === 'overdue' ? T('s_overdue', 'Просрочено') : T('s_overdue_nm', 'Просрочено (не отмечено)'), 'bad') }
      ],
      rows: all.overdue, search: (t) => t.title + ' ' + nameOf(t.employee_id), empty: T('no_overdue', 'Просроченных задач нет'), exportName: 'overdue_tasks'
    });
    const mb = body.querySelector('#rg-mark');
    if (mb) mb.onclick = async () => {
      mb.disabled = true;
      const { error } = await HR.db.from('hr_regulation_tasks').update({ status: 'overdue' }).eq('status', 'pending').lt('due_date', HR.today());
      if (error) { mb.disabled = false; return err(error); }
      HR.audit('regulation_tasks_mark_overdue', 'hr_regulation_tasks', null, { count: toMark.length });
      const byEmp = {};
      toMark.forEach((t) => { (byEmp[t.employee_id] = byEmp[t.employee_id] || []).push(t.title); });
      await Promise.all(Object.keys(byEmp).map((id) => HR.notify(id, 'task', T('n_overdue', 'Просроченные задачи по регламенту'), byEmp[id].slice(0, 5).join(', '), '#/regulations')));
      HR.ui.toast(T('marked', 'Отмечено просроченных: ') + toMark.length, 'ok');
      HR.refresh();
    };
  }

  function adminTasks(body, S) {
    const nameOf = (id) => { const p = S.dir.find((x) => x.id === id); return p ? HR.name(p) : '—'; };
    const regOf = (id) => { const r = S.regs.find((x) => x.id === id); return r ? r.title : '—'; };
    let flt = 'all';
    body.innerHTML = '<div class="card"><div class="tbar">' + HR.ui.seg('rgtf', [{ v: 'all', l: T('all', 'Все') }, { v: 'pending', l: T('s_pending', 'В работе') }, { v: 'done', l: T('s_done', 'Выполнено') }, { v: 'overdue', l: T('s_overdue', 'Просрочено') }], flt) + '</div><div id="rg-tt"></div></div>';
    const draw = () => {
      const rows = S.tasks.filter((t) => flt === 'all' ? t.status !== 'cancelled' : effStatus(t) === flt).slice().sort((a, b) => (b.due_date || '').localeCompare(a.due_date || ''));
      HR.ui.table(body.querySelector('#rg-tt'), {
        columns: [
          { key: 'title', label: T('c_task', 'Задача'), render: (t) => '<b>' + E(t.title) + '</b><div class="small muted">' + E(regOf(t.regulation_id)) + '</div>' },
          { key: 'employee_id', label: T('c_emp', 'Сотрудник'), render: (t) => E(nameOf(t.employee_id)), sort: (t) => nameOf(t.employee_id) },
          { key: 'frequency', label: T('c_freq', 'Частота'), render: (t) => E(FREQ()[t.frequency] || t.frequency) },
          { key: 'due_date', label: T('c_due', 'Срок'), render: (t) => E(t.due_date ? HR.fmt.date(t.due_date) : '—'), sort: (t) => t.due_date || '' },
          { key: 'done_count', label: T('c_prog', 'Прогресс'), render: (t) => E((t.done_count || 0) + '/' + (t.target || 1) + (t.unit ? ' ' + t.unit : '')), sort: (t) => (t.done_count || 0) / Math.max(1, t.target || 1) },
          { key: 'status', label: T('c_status', 'Статус'), render: (t) => { const s = ST_LABEL()[effStatus(t)] || ['', '']; return HR.ui.badge(s[0], s[1]); }, sort: (t) => effStatus(t) }
        ],
        rows, search: (t) => t.title + ' ' + nameOf(t.employee_id) + ' ' + regOf(t.regulation_id), empty: T('no_tasks', 'Задач пока нет'), exportName: 'regulation_tasks',
        onRow: (t) => t.regulation_id && HR.go('#/regulations/' + t.regulation_id)
      });
    };
    HR.ui.bindSeg(body, 'rgtf', (v) => { flt = v; draw(); });
    draw();
  }

  /* ---------------- admin: regulation detail ---------------- */
  async function adminDetail(el, id) {
    el.innerHTML = HR.ui.skeleton(8);
    let S;
    try { S = await loadAdmin(); } catch (e) { return err(e); }
    const reg = S.regs.find((r) => r.id === id);
    if (!reg) { el.innerHTML = HR.ui.empty(T('not_found', 'Регламент не найден'), '', '<a class="btn" href="#/regulations">' + E(T('back', 'Назад')) + '</a>'); return; }
    const vers = await HR.db.from('hr_regulation_versions').select('*').eq('regulation_id', id).order('version', { ascending: false });
    if (vers.error) err(vers.error);
    const members = membersOf(S, id);
    const tasks = S.tasks.filter((t) => t.regulation_id === id);
    const c = calc(tasks);
    const adm = S.dir.find((p) => p.id === reg.admin_id);
    const nameOf = (eid) => { const p = S.dir.find((x) => x.id === eid); return p ? HR.name(p) : '—'; };
    const asgDirect = S.asg.filter((a) => a.regulation_id === id && a.employee_id && !a.department_id);
    const asgDept = S.asg.filter((a) => a.regulation_id === id && a.department_id);

    el.innerHTML = HR.ui.title({
      eyebrow: 'REGULATION · v' + reg.version, title: E(reg.title), sub: E(reg.description || ''),
      actions: '<a class="btn" href="#/regulations">' + E(T('back', 'Назад')) + '</a>' +
        '<button class="btn" id="rg-edit">' + HR.icon('edit') + E(T('edit', 'Редактировать')) + '</button>' +
        '<button class="btn" id="rg-asg">' + HR.icon('users') + E(T('assign', 'Назначить')) + '</button>' +
        '<button class="btn primary" id="rg-ai">' + HR.icon('sparkle') + E(T('ai', 'AI-анализ')) + '</button>'
    }) +
      '<div class="grid g4">' +
      HR.ui.card(HR.ui.stat(T('c_asg', 'Назначено'), members.length, members.filter((m) => ackOf(S, id, m)).length + ' ' + T('acked', 'ознакомлены'), 'brand')) +
      HR.ui.card(HR.ui.stat(T('st_tasks', 'Задач'), c.live.length, c.today.length + ' ' + T('today_l', 'на сегодня'), 'info')) +
      HR.ui.card(HR.ui.stat(T('st_comp', 'Выполнение'), pctTxt(c.pct), c.done.length + ' ' + T('done_l', 'выполнено'), pctTone(c.pct) || 'info')) +
      HR.ui.card(HR.ui.stat(T('st_over', 'Просрочено'), c.overdue.length, '', c.overdue.length ? 'bad' : 'ok')) +
      '</div>' +
      '<div class="grid g2 mt">' +
      '<div>' +
      HR.ui.card('<div class="list">' +
        '<div class="it"><div class="m"><span>' + E(T('period', 'Период действия')) + '</span><b>' + E(reg.start_date ? HR.fmt.date(reg.start_date) : '—') + ' — ' + E(reg.end_date ? HR.fmt.date(reg.end_date) : T('unlimited', 'бессрочно')) + '</b></div>' + (isActive(reg) ? HR.ui.badge(T('active1', 'Действует'), 'ok') : HR.ui.badge(T('inactive', 'не действует'), '')) + '</div>' +
        '<div class="it"><div class="m"><span>' + E(T('resp', 'Ответственный администратор')) + '</span><b>' + E(adm ? HR.name(adm) : '—') + '</b></div></div>' +
        '<div class="it"><div class="m"><span>' + E(T('created', 'Создан')) + '</span><b>' + E(HR.fmt.dt(reg.created_at)) + '</b></div></div>' +
        '<div class="it"><div class="m"><span>' + E(T('updated', 'Обновлён')) + '</span><b>' + E(HR.fmt.dt(reg.updated_at)) + '</b></div></div>' +
        (reg.file_url ? '<div class="it"><div class="m"><span>' + E(T('file', 'Файл')) + '</span></div>' + fileBtn(reg) + '</div>' : '') +
        '</div>', { title: T('info', 'Сведения') }) +
      HR.ui.card(sectionsHtml(reg), { title: T('content', 'Содержание регламента') }) +
      HR.ui.card(fineHtml(reg), { title: T('fines', 'Штрафные правила') }) +
      (reg.content && reg.content.raw_text ? HR.ui.card('<details><summary class="small" style="cursor:pointer">' + E(T('show_raw', 'Показать исходный текст')) + '</summary><div class="small mt" style="white-space:pre-wrap;line-height:1.55">' + E(reg.content.raw_text) + '</div></details>', { title: T('raw', 'Исходный текст') }) : '') +
      '</div><div>' +
      HR.ui.card(
        (asgDept.length ? '<div class="row wrap" style="margin-bottom:8px">' + asgDept.map((a) => { const d = S.depts.find((x) => x.id === a.department_id); return '<span class="badge brand">' + E(T('dept', 'Отдел') + ': ' + (d ? d.name : '—')) + ' <a data-unasg="' + a.id + '" style="cursor:pointer">' + HR.icon('x') + '</a></span>'; }).join('') + '</div>' : '') +
        (members.length ? '<div class="list">' + members.map((m) => {
          const p = S.dir.find((x) => x.id === m) || { id: m };
          const ack = ackOf(S, id, m);
          const direct = asgDirect.find((a) => a.employee_id === m);
          const cm = calc(tasks.filter((t) => t.employee_id === m));
          return '<div class="it">' + HR.ui.av(p) + '<div class="m"><b>' + E(HR.name(p)) + '</b><span>' + (ack ? E(T('acked_at', 'Ознакомлен')) + ' ' + E(HR.fmt.dt(ack)) : E(T('not_acked', 'Не ознакомлен'))) + ' · ' + E(T('comp', 'Выполнение')) + ' ' + pctTxt(cm.pct) + '</span></div>' +
            HR.ui.badge(ack ? T('ok_ack', 'Ознакомлен') : T('wait', 'Ожидает'), ack ? 'ok' : 'warn') +
            (direct ? '<button class="btn sm ghost danger" data-unasg="' + direct.id + '" title="' + E(T('unassign', 'Снять назначение')) + '">' + HR.icon('x') + '</button>' : '') + '</div>';
        }).join('') + '</div>' : HR.ui.empty(T('no_asg', 'Регламент никому не назначен'), T('no_asg_t', 'Назначьте сотрудникам или отделу.'), '<button class="btn primary" id="rg-asg2">' + HR.icon('users') + E(T('assign', 'Назначить')) + '</button>')),
        { title: T('asg_ack', 'Назначения и ознакомление') }) +
      HR.ui.card(tasks.length ? '<div class="list" id="rg-tl">' + tasks.filter((t) => t.status !== 'cancelled').sort((a, b) => (b.due_date || '').localeCompare(a.due_date || '')).slice(0, 60).map((t) => taskItem(t, { admin: true, who: nameOf(t.employee_id) })).join('') + '</div>' :
        HR.ui.empty(T('no_tasks', 'Задач пока нет'), T('no_tasks_t2', 'Запустите AI-анализ или добавьте задачи вручную.')),
        { title: T('tasks', 'Задачи'), right: '<button class="btn sm" id="rg-addt">' + HR.icon('plus') + E(T('add_task', 'Задача')) + '</button>' }) +
      HR.ui.card((vers.data || []).length ? '<div class="list">' + vers.data.map((v) => '<div class="it" data-ver="' + v.id + '" style="cursor:pointer"><span class="badge brand">v' + E(v.version) + '</span><div class="m"><b>' + E((v.snapshot && v.snapshot.title) || reg.title) + '</b><span>' + E(HR.fmt.dt(v.created_at)) + ' · ' + E(nameOf(v.created_by)) + '</span></div>' + HR.icon('eye') + '</div>').join('') + '</div>' :
        '<div class="muted small">' + E(T('no_versions', 'Предыдущих версий нет. Версия создаётся при каждом редактировании.')) + '</div>', { title: T('versions', 'История версий') }) +
      '<div class="mt"><button class="btn danger block" id="rg-delete">' + HR.icon('trash') + E(T('delete_reg', 'Удалить регламент')) + '</button></div>' +
      '</div></div>';

    bindFile(el);
    el.querySelector('#rg-edit').onclick = () => editor(reg);
    el.querySelector('#rg-asg').onclick = () => assign(reg, S);
    const a2 = el.querySelector('#rg-asg2'); if (a2) a2.onclick = () => assign(reg, S);
    el.querySelector('#rg-ai').onclick = () => aiAnalyze(reg, S);
    el.querySelector('#rg-addt').onclick = () => taskEditor(reg, S, [{ title: '', frequency: 'daily', target: 1, unit: '', due_offset_days: null }], { source: 'manual' });
    el.querySelectorAll('[data-ver]').forEach((n) => n.onclick = () => {
      const v = vers.data.find((x) => x.id === n.dataset.ver); const snap = v.snapshot || {};
      const vs = HR.ui.sheet('<h2>' + E(snap.title || '') + ' · v' + E(v.version) + '</h2><div class="muted small">' + E(snap.description || '') + '</div>' + sectionsHtml(snap) + '<div class="mt">' + fineHtml(snap) + '</div><div class="acts"><button class="btn" data-close>' + E(T('close', 'Закрыть')) + '</button></div>');
      vs.el.querySelector('[data-close]').onclick = () => vs.close();
    });
    el.querySelectorAll('[data-unasg]').forEach((n) => n.onclick = async (ev) => {
      ev.stopPropagation();
      if (!await HR.ui.confirm(T('unassign_q', 'Снять назначение регламента?'), { okText: T('unassign', 'Снять назначение'), danger: true })) return;
      const { error } = await HR.db.from('hr_regulation_assignments').delete().eq('id', n.dataset.unasg);
      if (error) return err(error);
      HR.audit('regulation_unassign', 'hr_regulation_assignments', n.dataset.unasg, { regulation_id: id });
      HR.refresh();
    });
    el.querySelectorAll('[data-cancel]').forEach((n) => n.onclick = async () => {
      const { error } = await HR.db.from('hr_regulation_tasks').update({ status: 'cancelled' }).eq('id', n.dataset.cancel);
      if (error) return err(error);
      HR.audit('regulation_task_cancel', 'hr_regulation_tasks', n.dataset.cancel, {});
      HR.refresh();
    });
    el.querySelectorAll('[data-del]').forEach((n) => n.onclick = async () => {
      if (!await HR.ui.confirm(T('del_task_q', 'Удалить задачу?'), { okText: T('delete', 'Удалить'), danger: true })) return;
      const { error } = await HR.db.from('hr_regulation_tasks').delete().eq('id', n.dataset.del);
      if (error) return err(error);
      HR.audit('regulation_task_delete', 'hr_regulation_tasks', n.dataset.del, {});
      HR.refresh();
    });
    el.querySelector('#rg-delete').onclick = async () => {
      if (!await HR.ui.confirm(T('del_reg_q', 'Удалить регламент вместе с назначениями, задачами и версиями?'), { okText: T('delete', 'Удалить'), danger: true })) return;
      const { error } = await HR.db.from('hr_regulations').delete().eq('id', id);
      if (error) return err(error);
      if (reg.file_url) await HR.db.storage.from(BUCKET).remove([reg.file_url]);
      HR.audit('regulation_delete', 'hr_regulations', id, { title: reg.title });
      HR.ui.toast(T('deleted', 'Регламент удалён'), 'ok');
      HR.go('#/regulations');
    };
  }

  /* ---------------- admin: create / edit ---------------- */
  async function saveRegulation(old, patch) {
    if (!old) {
      const { data, error } = await HR.db.from('hr_regulations').insert(Object.assign({ admin_id: HR.uid, version: 1 }, patch)).select().single();
      if (error) throw error;
      HR.audit('regulation_create', 'hr_regulations', data.id, { title: data.title });
      return data;
    }
    const snap = {}; ['title', 'description', 'content', 'fine_rules', 'file_url', 'start_date', 'end_date', 'version', 'admin_id', 'updated_at'].forEach((k) => snap[k] = old[k]);
    const v = await HR.db.from('hr_regulation_versions').insert({ regulation_id: old.id, version: old.version, snapshot: snap, created_by: HR.uid });
    if (v.error) throw v.error;
    const { data, error } = await HR.db.from('hr_regulations').update(Object.assign({}, patch, { version: (old.version || 1) + 1, updated_at: new Date().toISOString() })).eq('id', old.id).select().single();
    if (error) throw error;
    HR.audit('regulation_update', 'hr_regulations', old.id, { version: data.version });
    return data;
  }

  function fineRowHtml(f) {
    f = f || {};
    return '<div class="row wrap rg-fine" style="gap:6px;margin-bottom:8px;align-items:flex-start" data-code="' + E(f.code || '') + '">' +
      '<input class="inp" name="f_title" placeholder="' + E(T('fr_title', 'Правило')) + '" value="' + E(f.title || '') + '" style="flex:2;min-width:140px">' +
      '<input class="inp" name="f_cond" placeholder="' + E(T('fr_cond', 'Условие')) + '" value="' + E(f.condition || '') + '" style="flex:3;min-width:160px">' +
      '<input class="inp" name="f_amount" type="number" step="0.01" min="0" placeholder="$" value="' + E(f.amount == null ? '' : f.amount) + '" style="flex:1;min-width:80px;max-width:120px">' +
      '<button type="button" class="btn sm ghost danger" data-rmf>' + HR.icon('trash') + '</button></div>';
  }

  function editor(reg) {
    const c = (reg && reg.content) || {};
    const v = (k) => toArr(c[k]).join('\n');
    const html = '<h2>' + E(reg ? T('edit_reg', 'Редактирование · v') + reg.version : T('new', 'Новый регламент')) + '</h2>' +
      '<label class="field"><span>' + E(T('f_title', 'Название')) + ' *</span><input class="inp" name="title" required value="' + E(reg ? reg.title : '') + '"></label>' +
      '<label class="field"><span>' + E(T('f_desc', 'Описание')) + '</span><textarea class="inp" name="description" style="min-height:70px">' + E(reg ? reg.description : '') + '</textarea></label>' +
      '<div class="grid g2" style="gap:10px"><label class="field"><span>' + E(T('f_start', 'Дата начала')) + '</span><input class="inp" type="date" name="start_date" value="' + E(reg ? reg.start_date || '' : HR.today()) + '"></label>' +
      '<label class="field"><span>' + E(T('f_end', 'Дата окончания')) + '</span><input class="inp" type="date" name="end_date" value="' + E(reg ? reg.end_date || '' : '') + '"></label></div>' +
      '<label class="field"><span>' + E(T('f_file', 'Файл регламента')) + '</span><input class="inp" type="file" name="file"><div class="small muted" style="margin-top:4px">' + E(T('f_file_h', '.txt и .md будут прочитаны в поле «Текст». Другие файлы (PDF, DOCX) сохраняются как вложение.')) + (reg && reg.file_url ? ' ' + E(T('current', 'Текущий:')) + ' ' + E(reg.file_url.split('/').pop()) : '') + '</div></label>' +
      '<label class="field"><span>' + E(T('f_raw', 'Текст регламента (вставьте готовый текст)')) + '</span><textarea class="inp" name="raw_text" style="min-height:160px">' + E(c.raw_text || '') + '</textarea></label>' +
      '<div class="stat"><div class="l">' + E(T('structure', 'Разделы — по одному пункту в строке')) + '</div></div>' +
      SECTIONS.map(([k, l]) => '<label class="field"><span>' + E(T('sec_' + k, l)) + '</span><textarea class="inp" name="s_' + k + '" style="min-height:70px">' + E(v(k)) + '</textarea></label>').join('') +
      '<div class="stat"><div class="l">' + E(T('fines', 'Штрафные правила')) + '</div><div class="sub">' + E(T('fines_h', 'Только если предусмотрено утверждённой политикой и законодательством')) + '</div></div>' +
      '<div id="rg-fines" class="mt">' + ((reg && Array.isArray(reg.fine_rules) ? reg.fine_rules : []).map(fineRowHtml).join('')) + '</div>' +
      '<button type="button" class="btn sm" id="rg-addf">' + HR.icon('plus') + E(T('add_fine', 'Добавить правило')) + '</button>' +
      '<div class="acts"><button type="button" class="btn" data-x>' + E(T('cancel', 'Отмена')) + '</button><button type="button" class="btn primary" data-save>' + E(T('save', 'Сохранить')) + '</button></div>';
    const sh = HR.ui.sheet(html), root = sh.el;
    const q = (n) => root.querySelector('[name="' + n + '"]');
    const fines = root.querySelector('#rg-fines');
    const bindRm = () => fines.querySelectorAll('[data-rmf]').forEach((b) => b.onclick = () => b.closest('.rg-fine').remove());
    bindRm();
    root.querySelector('#rg-addf').onclick = () => { fines.insertAdjacentHTML('beforeend', fineRowHtml()); bindRm(); };
    root.querySelector('[data-x]').onclick = () => sh.close();
    const fileInp = q('file');
    fileInp.onchange = async () => {
      const f = fileInp.files[0]; if (!f) return;
      if (/\.(txt|md|markdown)$/i.test(f.name)) {
        try { q('raw_text').value = await f.text(); HR.ui.toast(T('file_read', 'Текст файла загружен в поле'), 'ok'); } catch (e) { err(e); }
      }
    };
    root.querySelector('[data-save]').onclick = async (ev) => {
      const btn = ev.currentTarget;
      const title = q('title').value.trim();
      if (!title) { q('title').focus(); return HR.ui.toast(T('need_title', 'Укажите название'), 'bad'); }
      const sd = q('start_date').value || null, ed = q('end_date').value || null;
      if (sd && ed && ed < sd) return HR.ui.toast(T('bad_dates', 'Дата окончания раньше даты начала'), 'bad');
      const content = { raw_text: q('raw_text').value };
      SECTIONS.forEach(([k]) => content[k] = lines(q('s_' + k).value));
      const used = new Set();
      const fine_rules = [...fines.querySelectorAll('.rg-fine')].map((r) => ({
        code: r.dataset.code, title: r.querySelector('[name=f_title]').value.trim(), condition: r.querySelector('[name=f_cond]').value.trim(),
        amount: r.querySelector('[name=f_amount]').value === '' ? null : +r.querySelector('[name=f_amount]').value
      })).filter((x) => x.title).map((x, i) => { let code = x.code || ('F' + (i + 1)), k = i + 2; while (used.has(code)) code = 'F' + (k++); used.add(code); x.code = code; return x; });
      btn.disabled = true;
      try {
        let saved = await saveRegulation(reg, { title, description: q('description').value.trim() || null, content, fine_rules, start_date: sd, end_date: ed });
        const f = fileInp.files[0];
        if (f && !/\.(txt|md|markdown)$/i.test(f.name)) {
          const path = 'regulations/' + saved.id + '/' + f.name.replace(/[^\w.\-]+/g, '_');
          const up = await HR.db.storage.from(BUCKET).upload(path, f, { upsert: true, contentType: f.type || undefined });
          if (up.error) err(up.error);
          else {
            const u = await HR.db.from('hr_regulations').update({ file_url: path }).eq('id', saved.id);
            if (u.error) err(u.error);
            else if (reg && reg.file_url && reg.file_url !== path) await HR.db.storage.from(BUCKET).remove([reg.file_url]);
          }
        }
        if (reg) {
          const members = await regMembers(saved.id);
          await Promise.all(members.map((m) => HR.notify(m, 'regulation', T('n_updated', 'Регламент обновлён'), saved.title + ' · v' + saved.version, '#/regulations/' + saved.id)));
        }
        HR.ui.toast(reg ? T('saved_v', 'Сохранено, версия ') + saved.version : T('created_ok', 'Регламент создан'), 'ok');
        sh.close();
        if (reg) HR.refresh(); else HR.go('#/regulations/' + saved.id);
      } catch (e) { btn.disabled = false; err(e); }
    };
  }

  async function regMembers(regId) {
    const [a, dir] = await Promise.all([HR.db.from('hr_regulation_assignments').select('*').eq('regulation_id', regId), HR.dir()]);
    if (a.error) return [];
    return membersOf({ asg: a.data || [], dir: (dir || []).filter((p) => p.role !== 'camera') }, regId);
  }

  /* ---------------- admin: assign ---------------- */
  async function assign(reg, S) {
    const before = membersOf(S, reg.id);
    const directIds = new Set(S.asg.filter((a) => a.regulation_id === reg.id && a.employee_id && !a.department_id).map((a) => a.employee_id));
    const deptIds = new Set(S.asg.filter((a) => a.regulation_id === reg.id && a.department_id).map((a) => a.department_id));
    const emps = S.dir.filter((p) => p.status !== 'disabled' && p.role !== 'admin' && !directIds.has(p.id));
    const vals = await HR.ui.form({
      title: T('assign_t', 'Назначить регламент'),
      fields: [
        { name: 'emps', label: T('f_emps', 'Сотрудники'), type: 'multiselect', options: emps.map((p) => ({ v: p.id, l: HR.name(p) + (p.position ? ' · ' + p.position : '') })) },
        { name: 'depts', label: T('f_depts', 'Весь отдел'), type: 'multiselect', options: S.depts.filter((d) => !deptIds.has(d.id)).map((d) => ({ v: d.id, l: d.name })), hint: T('f_depts_h', 'Регламент получат все текущие и будущие сотрудники отдела') }
      ],
      submit: T('assign', 'Назначить')
    });
    if (!vals) return;
    const e = toArr(vals.emps).filter(Boolean), d = toArr(vals.depts).filter(Boolean);
    if (!e.length && !d.length) return HR.ui.toast(T('nothing', 'Ничего не выбрано'), 'bad');
    const rows = e.map((id) => ({ regulation_id: reg.id, employee_id: id })).concat(d.map((id) => ({ regulation_id: reg.id, department_id: id })));
    const { data, error } = await HR.db.from('hr_regulation_assignments').insert(rows).select();
    if (error) return err(error);
    S.asg.push(...(data || []));
    const after = membersOf(S, reg.id);
    const fresh = after.filter((id) => !before.includes(id));
    HR.audit('regulation_assign', 'hr_regulations', reg.id, { employees: e, departments: d });
    await Promise.all(fresh.map((id) => HR.notify(id, 'regulation', T('n_assigned', 'Вам назначен регламент'), reg.title + '. ' + T('n_ack', 'Ознакомьтесь и подтвердите.'), '#/regulations/' + reg.id)));
    // copy existing task templates (current period) to newly covered employees
    const tpl = new Map();
    S.tasks.filter((t) => t.regulation_id === reg.id && t.status !== 'cancelled').forEach((t) => { const k = t.title + '|' + t.frequency; if (!tpl.has(k)) tpl.set(k, t); });
    let copied = 0;
    if (fresh.length && tpl.size) {
      const trows = [];
      fresh.forEach((emp) => tpl.forEach((t) => trows.push({ regulation_id: reg.id, employee_id: emp, title: t.title, frequency: t.frequency, target: t.target, unit: t.unit, due_date: t.frequency === 'once' ? (t.due_date && t.due_date >= HR.today() ? t.due_date : HR.today()) : dueFor(t.frequency), status: 'pending', done_count: 0, source: t.source || 'manual' })));
      const r = await HR.db.from('hr_regulation_tasks').insert(trows);
      if (r.error) err(r.error); else copied = trows.length;
    }
    HR.ui.toast(T('assigned', 'Назначено: ') + fresh.length + (copied ? ' · ' + T('tasks_copied', 'задач создано: ') + copied : ''), 'ok');
    HR.refresh();
  }

  /* ---------------- admin: AI analysis + task editor ---------------- */
  function regText(reg) {
    const c = reg.content || {};
    if (c.raw_text && c.raw_text.trim()) return c.raw_text;
    let s = reg.title + '\n' + (reg.description || '') + '\n';
    SECTIONS.forEach(([k, l]) => { const a = toArr(c[k]); if (a.length) s += '\n' + l + ':\n- ' + a.join('\n- '); });
    (reg.fine_rules || []).forEach((f) => { s += '\nШтраф: ' + f.title + ' — ' + (f.condition || '') + (f.amount != null ? ' (' + f.amount + ' $)' : ''); });
    return s.trim();
  }

  async function aiAnalyze(reg, S) {
    const text = regText(reg);
    if (text.length < 15) return HR.ui.toast(T('ai_need_text', 'Добавьте текст регламента или заполните разделы'), 'bad');
    const wait = HR.ui.sheet('<h2>' + E(T('ai', 'AI-анализ')) + '</h2>' + HR.ui.skeleton(5) + '<div class="muted small">' + E(T('ai_wait', 'Анализируем текст регламента…')) + '</div>');
    let res;
    try { res = await HR.ai('regulation_parse', { text }); } catch (e) { res = { ok: false, reason: e.message || 'error' }; }
    wait.close();
    if (!res || !res.ok) {
      const nc = res && res.reason === 'not_configured';
      const sh = HR.ui.sheet('<h2>' + E(T('ai', 'AI-анализ')) + '</h2>' + HR.ui.card('<div class="row">' + HR.icon('sparkle') + '<div class="small">' +
        E(nc ? T('ai_nc', 'AI-анализ пока не подключён (не задан ключ ANTHROPIC_API_KEY в Supabase). Вы можете создать задачи вручную — всё остальное работает.') : T('ai_fail', 'AI сейчас недоступен: ') + (res && res.reason || '')) + '</div></div>') +
        '<div class="acts"><button class="btn" data-x>' + E(T('close', 'Закрыть')) + '</button><button class="btn primary" data-m>' + HR.icon('plus') + E(T('manual', 'Создать задачи вручную')) + '</button></div>');
      sh.el.querySelector('[data-x]').onclick = () => sh.close();
      sh.el.querySelector('[data-m]').onclick = () => { sh.close(); taskEditor(reg, S, [{ title: '', frequency: 'daily', target: 1, unit: '', due_offset_days: null }], { source: 'manual' }); };
      return;
    }
    const d = res.data || {};
    HR.audit('regulation_ai_parse', 'hr_regulations', reg.id, { tasks: (d.tasks || []).length });
    taskEditor(reg, S, (d.tasks || []).length ? d.tasks : [{ title: '', frequency: 'daily', target: 1, unit: '', due_offset_days: null }], { source: 'ai', ai: d });
  }

  function taskRowHtml(t) {
    const fo = FREQ();
    return '<div class="rg-trow card" style="padding:12px;margin-top:8px">' +
      '<div class="row"><input type="checkbox" name="inc" checked><input class="inp" name="title" value="' + E(t.title || '') + '" placeholder="' + E(T('c_task', 'Задача')) + '" style="flex:1"><button type="button" class="btn sm ghost danger" data-rmt>' + HR.icon('trash') + '</button></div>' +
      '<div class="row wrap mt" style="margin-top:8px;gap:6px">' +
      '<select class="inp" name="frequency" style="flex:1;min-width:120px">' + Object.keys(fo).map((k) => '<option value="' + k + '"' + (k === t.frequency ? ' selected' : '') + '>' + E(fo[k]) + '</option>').join('') + '</select>' +
      '<input class="inp" type="number" min="1" name="target" value="' + E(t.target || 1) + '" title="' + E(T('target', 'Количество')) + '" style="width:80px;flex:0 0 80px">' +
      '<input class="inp" name="unit" value="' + E(t.unit || '') + '" placeholder="' + E(T('unit', 'ед.')) + '" style="width:100px;flex:0 0 100px">' +
      '<input class="inp" type="number" min="0" name="offset" value="' + E(t.due_offset_days == null ? '' : t.due_offset_days) + '" placeholder="' + E(T('offset', 'дней от начала')) + '" title="' + E(T('offset_h', 'Для разовых задач: срок = дата начала + N дней')) + '" style="width:130px;flex:0 0 130px">' +
      '</div></div>';
  }

  function taskEditor(reg, S, tasks, opt) {
    const ai = opt.ai;
    const members = membersOf(S, reg.id);
    const nm = (id) => { const p = S.dir.find((x) => x.id === id); return p ? HR.name(p) : id; };
    let h = '<h2>' + E(ai ? T('ai_result', 'Результат AI-анализа') : T('new_tasks', 'Новые задачи')) + '</h2>';
    if (ai && ai.summary) h += HR.ui.card('<div class="row" style="align-items:flex-start">' + HR.icon('sparkle') + '<div class="small">' + E(ai.summary) + '</div></div>');
    if (ai) h += '<div class="muted small mt">' + E(T('ai_check', 'Проверьте и отредактируйте задачи перед созданием. AI анализирует только текст регламента.')) + '</div>';
    h += '<div id="rg-trows">' + tasks.map(taskRowHtml).join('') + '</div><button type="button" class="btn sm mt" id="rg-addrow">' + HR.icon('plus') + E(T('add_row', 'Добавить задачу')) + '</button>';
    if (ai && ((ai.deadlines || []).length || (ai.actions || []).length)) {
      h += '<label class="row mt small"><input type="checkbox" name="merge_sec"> ' + E(T('ai_merge', 'Дополнить разделы «Сроки» и «Обязательные действия» найденными пунктами')) + ' (' + ((ai.deadlines || []).length + (ai.actions || []).length) + ')</label>';
    }
    if (ai && (ai.fine_rules || []).length) {
      h += '<div class="mt">' + fineHtml({ fine_rules: ai.fine_rules }) + '</div><label class="row mt small"><input type="checkbox" name="merge_fines"> ' + E(T('ai_fines', 'Добавить найденные штрафные правила в регламент')) + '</label>';
    }
    h += '<div class="stat mt"><div class="l">' + E(T('for_whom', 'Для кого')) + '</div></div>';
    h += members.length ? '<div class="list">' + members.map((m) => '<label class="it" style="cursor:pointer"><input type="checkbox" name="emp" value="' + E(m) + '" checked><div class="m"><b>' + E(nm(m)) + '</b></div></label>').join('') + '</div>'
      : '<div class="muted small">' + E(T('ai_no_members', 'Регламент ещё никому не назначен — задачи будут созданы после назначения. Сначала назначьте сотрудников.')) + '</div>';
    h += '<div class="muted small mt">' + E(T('due_rule', 'Сроки: разовые — дата начала + N дней; ежедневные — сегодня; еженедельные — конец недели; ежемесячные — конец месяца. Периодические задачи продлеваются автоматически.')) + '</div>';
    h += '<div class="acts"><button type="button" class="btn" data-x>' + E(T('cancel', 'Отмена')) + '</button><button type="button" class="btn primary" data-ok>' + HR.icon('check') + E(T('create_tasks', 'Утвердить и создать')) + '</button></div>';
    const sh = HR.ui.sheet(h), root = sh.el;
    const wrap = root.querySelector('#rg-trows');
    const bind = () => wrap.querySelectorAll('[data-rmt]').forEach((b) => b.onclick = () => b.closest('.rg-trow').remove());
    bind();
    root.querySelector('#rg-addrow').onclick = () => { wrap.insertAdjacentHTML('beforeend', taskRowHtml({ frequency: 'daily', target: 1 })); bind(); };
    root.querySelector('[data-x]').onclick = () => sh.close();
    root.querySelector('[data-ok]').onclick = async (ev) => {
      const btn = ev.currentTarget;
      const list = [...wrap.querySelectorAll('.rg-trow')].filter((r) => r.querySelector('[name=inc]').checked).map((r) => ({
        title: r.querySelector('[name=title]').value.trim(), frequency: r.querySelector('[name=frequency]').value,
        target: Math.max(1, parseInt(r.querySelector('[name=target]').value, 10) || 1), unit: r.querySelector('[name=unit]').value.trim() || null,
        offset: r.querySelector('[name=offset]').value
      })).filter((x) => x.title);
      const emps = [...root.querySelectorAll('[name=emp]:checked')].map((x) => x.value);
      const mergeSec = root.querySelector('[name=merge_sec]'), mergeF = root.querySelector('[name=merge_fines]');
      const doMerge = (mergeSec && mergeSec.checked) || (mergeF && mergeF.checked);
      if ((!list.length || !emps.length) && !doMerge) return HR.ui.toast(!list.length ? T('need_task', 'Добавьте хотя бы одну задачу') : T('need_emp', 'Выберите сотрудников'), 'bad');
      btn.disabled = true;
      try {
        if (doMerge) {
          const c = Object.assign({}, reg.content || {});
          let fr = Array.isArray(reg.fine_rules) ? reg.fine_rules.slice() : [];
          if (mergeSec && mergeSec.checked) {
            c.deadlines = [...new Set(toArr(c.deadlines).concat(ai.deadlines || []))];
            c.actions = [...new Set(toArr(c.actions).concat(ai.actions || []))];
          }
          if (mergeF && mergeF.checked) {
            const codes = new Set(fr.map((f) => f.code));
            (ai.fine_rules || []).forEach((f) => { if (fr.some((x) => x.title === f.title)) return; let code = f.code || 'F1'; let i = fr.length + 1; while (codes.has(code)) code = 'F' + (i++); codes.add(code); fr.push({ code, title: f.title, condition: f.condition, amount: f.amount }); });
          }
          reg = await saveRegulation(reg, { content: c, fine_rules: fr });
        }
        let n = 0;
        if (list.length && emps.length) {
          const rows = [];
          emps.forEach((emp) => list.forEach((t) => rows.push({ regulation_id: reg.id, employee_id: emp, title: t.title, frequency: t.frequency, target: t.target, unit: t.unit, due_date: dueFor(t.frequency, t.offset, reg.start_date), status: 'pending', done_count: 0, source: opt.source })));
          const { error } = await HR.db.from('hr_regulation_tasks').insert(rows);
          if (error) throw error;
          n = rows.length;
          HR.audit('regulation_tasks_create', 'hr_regulations', reg.id, { count: n, source: opt.source });
          await Promise.all(emps.map((emp) => HR.notify(emp, 'task', T('n_tasks', 'Новые задачи по регламенту'), reg.title + ': ' + list.map((t) => t.title).slice(0, 4).join(', ') + (list.length > 4 ? '…' : ''), '#/regulations')));
        }
        HR.ui.toast(T('tasks_created', 'Создано задач: ') + n, 'ok');
        sh.close();
        HR.refresh();
      } catch (e) { btn.disabled = false; err(e); }
    };
  }

  /* =====================================================================
     EMPLOYEE
     ===================================================================== */
  async function loadEmp() {
    const db = HR.db;
    const [r, a, t] = await Promise.all([
      db.from('hr_regulations').select('*').order('created_at', { ascending: false }),
      db.from('hr_regulation_assignments').select('*'),
      db.from('hr_regulation_tasks').select('*').eq('employee_id', HR.uid).order('due_date', { ascending: true }).limit(5000)
    ]);
    for (const x of [r, a, t]) if (x.error) throw x.error;
    return { regs: r.data || [], asg: a.data || [], tasks: t.data || [] };
  }
  const myAck = (S, regId) => { const a = S.asg.find((x) => x.regulation_id === regId && x.employee_id === HR.uid && x.acknowledged_at); return a ? a.acknowledged_at : null; };

  function reminders(S) {
    const today = HR.today(), out = [];
    const live = S.tasks.filter((t) => t.status !== 'cancelled' && t.status !== 'done');
    S.regs.filter((r) => !myAck(S, r.id)).forEach((r) => out.push({ tone: 'info', icon: 'file', title: T('r_ack', 'Ознакомьтесь с регламентом'), text: r.title, link: '#/regulations/' + r.id }));
    live.filter((t) => t.due_date === today).forEach((t) => {
      const left = Math.max(1, (t.target || 1) - (t.done_count || 0));
      out.push({ tone: 'warn', icon: 'clock', title: T('r_today', 'Согласно твоему регламенту, сегодня необходимо'), text: t.title + ((t.target || 1) > 1 || t.unit ? ' — ' + T('left', 'осталось') + ' ' + left + (t.unit ? ' ' + t.unit : '') : '') });
    });
    live.filter((t) => t.frequency !== 'daily' && t.due_date && t.due_date > today && HR.daysBetween(today, t.due_date) <= 1).forEach((t) => {
      out.push({ tone: 'warn', icon: 'calendar', title: T('r_soon', 'Не забудь: срок завтра'), text: t.title + ' — ' + (t.done_count || 0) + '/' + (t.target || 1) + (t.unit ? ' ' + t.unit : '') });
    });
    live.filter((t) => (t.frequency === 'weekly' || t.frequency === 'monthly') && (t.target || 1) > 1 && t.due_date && t.due_date >= today).forEach((t) => {
      const start = t.frequency === 'weekly' ? weekStart(t.due_date) : t.due_date.slice(0, 8) + '01';
      const total = HR.daysBetween(start, t.due_date) + 1, passed = Math.min(total, Math.max(1, HR.daysBetween(start, today) + 1));
      const expected = Math.floor((t.target || 1) * passed / total);
      if ((t.done_count || 0) < expected && HR.daysBetween(today, t.due_date) > 1) out.push({ tone: 'bad', icon: 'trend', title: t.frequency === 'weekly' ? T('r_behind_w', 'Ты отстаёшь от недельного плана') : T('r_behind_m', 'Текущий темп ниже установленного'), text: t.title + ': ' + (t.done_count || 0) + ' ' + T('of', 'из') + ' ' + (t.target || 1) + ', ' + T('expected', 'к сегодняшнему дню ожидалось') + ' ' + expected });
    });
    const ov = S.tasks.filter((t) => effStatus(t) === 'overdue');
    if (ov.length) out.push({ tone: 'bad', icon: 'alert', title: T('r_overdue', 'Ты пока не выполнил запланированные задачи'), text: ov.length + ' ' + T('overdue_l', 'просрочено') + ': ' + ov.slice(0, 3).map((t) => t.title).join(', ') });
    return out;
  }

  async function empMain(el) {
    el.innerHTML = HR.ui.title({ eyebrow: 'REGULATIONS', title: T('my_title', 'Мой регламент'), sub: T('sub_emp', 'Правила, задачи и выполнение') }) + HR.ui.skeleton(6);
    let S;
    try { S = await loadEmp(); } catch (e) { return err(e); }
    const c = calc(S.tasks);
    const rem = reminders(S);
    const title = HR.ui.title({ eyebrow: 'REGULATIONS', title: T('my_title', 'Мой регламент'), sub: T('sub_emp', 'Правила, задачи и выполнение') });
    if (!S.regs.length && !S.tasks.length) { el.innerHTML = title + HR.ui.card(HR.ui.empty(T('emp_empty', 'Регламент пока не назначен'), T('emp_empty_t', 'Когда администратор назначит регламент, он появится здесь.'))); return; }
    el.innerHTML = title +
      (rem.length ? '<div class="grid g2">' + rem.slice(0, 6).map((r) => '<div class="card"' + (r.link ? ' data-go="' + E(r.link) + '" style="cursor:pointer"' : '') + '><div class="row" style="align-items:flex-start"><span class="badge ' + r.tone + '">' + HR.icon(r.icon) + '</span><div class="m"><b class="small">' + E(r.title) + '</b><div>' + E(r.text) + '</div></div></div></div>').join('') + '</div>' : '') +
      '<div class="grid g4 mt">' +
      HR.ui.card(HR.ui.stat(T('st_comp', 'Выполнение'), pctTxt(c.pct), c.done.length + ' ' + T('of', 'из') + ' ' + c.live.length, pctTone(c.pct) || 'info') + '<div class="mt">' + HR.ui.prog(c.pct || 0) + '</div>') +
      HR.ui.card(HR.ui.stat(T('today', 'Сегодня'), c.today.length, T('tasks_l', 'задач'), c.today.length ? 'warn' : 'ok')) +
      HR.ui.card(HR.ui.stat(T('st_over', 'Просрочено'), c.overdue.length, '', c.overdue.length ? 'bad' : 'ok')) +
      HR.ui.card(HR.ui.stat(T('upcoming', 'Предстоящие'), c.upcoming.length, '', 'info')) +
      '</div>' +
      '<div class="card mt"><div class="tbar">' + HR.ui.seg('rgemp', [{ v: 'today', l: T('today', 'Сегодня') + ' · ' + c.today.length }, { v: 'overdue', l: T('s_overdue', 'Просрочено') + ' · ' + c.overdue.length }, { v: 'upcoming', l: T('upcoming', 'Предстоящие') + ' · ' + c.upcoming.length }, { v: 'done', l: T('s_done', 'Выполнено') + ' · ' + c.done.length }], empTab) + '</div><div id="rg-etl"></div></div>' +
      '<div class="grid g2 mt">' +
      HR.ui.card(S.regs.length ? '<div class="list">' + S.regs.map((r) => { const ack = myAck(S, r.id); const cr = calc(S.tasks.filter((t) => t.regulation_id === r.id)); return '<div class="it" data-go="#/regulations/' + r.id + '" style="cursor:pointer"><span class="badge brand">' + HR.icon('file') + '</span><div class="m"><b>' + E(r.title) + '</b><span>v' + E(r.version) + ' · ' + E(T('comp', 'Выполнение')) + ' ' + pctTxt(cr.pct) + '</span></div>' + HR.ui.badge(ack ? T('ok_ack', 'Ознакомлен') : T('need_ack', 'Нужно ознакомиться'), ack ? 'ok' : 'warn') + HR.icon('chevron') + '</div>'; }).join('') + '</div>' : HR.ui.empty(T('emp_empty', 'Регламент пока не назначен'), ''), { title: T('my_regs', 'Мои регламенты') }) +
      HR.ui.card('<div id="rg-hist" class="chart"></div>', { title: T('history', 'История выполнения · 8 недель') }) +
      '</div>';
    el.querySelectorAll('[data-go]').forEach((n) => n.onclick = () => HR.go(n.dataset.go));
    const regName = (id) => { const r = S.regs.find((x) => x.id === id); return r ? r.title : ''; };
    const tl = el.querySelector('#rg-etl');
    const drawList = () => {
      const src = empTab === 'today' ? c.today : empTab === 'overdue' ? c.overdue : empTab === 'upcoming' ? c.upcoming : c.done.slice().sort((a, b) => (b.done_at || '').localeCompare(a.done_at || '')).slice(0, 50);
      tl.innerHTML = src.length ? '<div class="list">' + src.map((t) => taskItem(t, { employee: true, reg: regName(t.regulation_id) })).join('') + '</div>' : HR.ui.empty(empTab === 'today' ? T('no_today', 'На сегодня задач нет') : T('nothing_here', 'Здесь пока пусто'), '');
      bindTaskActions(tl, S.tasks);
    };
    HR.ui.bindSeg(el, 'rgemp', (v) => { empTab = v; drawList(); });
    drawList();
    // history: last 8 weeks done vs total (by due_date week)
    const today = HR.today(), labels = [], tot = [], dn = [];
    for (let i = 7; i >= 0; i--) {
      const ws = addDays(weekStart(today), -7 * i), we = addDays(ws, 6);
      const wk = S.tasks.filter((t) => t.status !== 'cancelled' && t.due_date && t.due_date >= ws && t.due_date <= we);
      labels.push(dm(ws)); tot.push(wk.length); dn.push(wk.filter((t) => t.status === 'done').length);
    }
    const hist = el.querySelector('#rg-hist');
    if (tot.some((x) => x)) HR.ui.chart.bar(hist, { labels, series: [{ name: T('total', 'Всего'), values: tot, color: 'var(--line2)' }, { name: T('s_done', 'Выполнено'), values: dn, color: 'var(--ok)' }], height: 200 });
    else hist.innerHTML = '<div class="muted small">' + E(T('no_hist', 'История появится, когда будут задачи.')) + '</div>';
  }

  function bindTaskActions(root, tasks) {
    root.querySelectorAll('[data-do]').forEach((b) => b.onclick = async () => {
      const t = tasks.find((x) => x.id === b.dataset.do); if (!t) return;
      b.disabled = true;
      const n = (t.done_count || 0) + 1, tg = Math.max(1, t.target || 1);
      const patch = n >= tg ? { done_count: n, status: 'done', done_at: new Date().toISOString() } : { done_count: n };
      const { error } = await HR.db.from('hr_regulation_tasks').update(patch).eq('id', t.id);
      if (error) { b.disabled = false; return err(error); }
      HR.ui.toast(n >= tg ? T('task_done', 'Задача выполнена') : T('progress_saved', 'Прогресс: ') + n + '/' + tg, 'ok');
      HR.refresh();
    });
    root.querySelectorAll('[data-undo]').forEach((b) => b.onclick = async () => {
      const t = tasks.find((x) => x.id === b.dataset.undo); if (!t) return;
      b.disabled = true;
      const { error } = await HR.db.from('hr_regulation_tasks').update({ done_count: Math.max(0, (t.done_count || 1) - 1), status: 'pending', done_at: null }).eq('id', t.id);
      if (error) { b.disabled = false; return err(error); }
      HR.refresh();
    });
  }

  async function empDetail(el, id) {
    el.innerHTML = HR.ui.skeleton(8);
    let S;
    try { S = await loadEmp(); } catch (e) { return err(e); }
    const reg = S.regs.find((r) => r.id === id);
    if (!reg) { el.innerHTML = HR.ui.empty(T('not_found', 'Регламент не найден'), '', '<a class="btn" href="#/regulations">' + E(T('back', 'Назад')) + '</a>'); return; }
    const ack = myAck(S, id);
    const tasks = S.tasks.filter((t) => t.regulation_id === id && t.status !== 'cancelled');
    const c = calc(tasks);
    const open = tasks.filter((t) => t.status !== 'done').sort((a, b) => (a.due_date || '9').localeCompare(b.due_date || '9'));
    el.innerHTML = HR.ui.title({ eyebrow: 'REGULATION · v' + reg.version, title: E(reg.title), sub: E(reg.description || ''), actions: '<a class="btn" href="#/regulations">' + E(T('back', 'Назад')) + '</a>' + fileBtn(reg) }) +
      HR.ui.card('<div class="row wrap">' + (ack ? HR.ui.badge(T('acked_at', 'Ознакомлен') + ' ' + HR.fmt.dt(ack), 'ok') + '<span class="muted small">' + E(T('ack_thanks', 'Спасибо, ознакомление подтверждено.')) + '</span>' :
        '<div class="m" style="flex:1"><b>' + E(T('ack_q', 'Подтвердите ознакомление с регламентом')) + '</b><div class="muted small">' + E(T('ack_h', 'Прочитайте разделы ниже и нажмите кнопку.')) + '</div></div><button class="btn primary" id="rg-ack">' + HR.icon('check') + E(T('ack_btn', 'Ознакомлен')) + '</button>') +
        '<span class="right muted small">' + E(T('period', 'Период действия')) + ': ' + E(reg.start_date ? HR.fmt.date(reg.start_date) : '—') + ' — ' + E(reg.end_date ? HR.fmt.date(reg.end_date) : T('unlimited', 'бессрочно')) + '</span></div>') +
      '<div class="grid g2 mt"><div>' +
      HR.ui.card(sectionsHtml(reg), { title: T('content', 'Содержание регламента') }) +
      HR.ui.card(fineHtml(reg), { title: T('fines', 'Штрафные правила') }) +
      '</div><div>' +
      HR.ui.card(HR.ui.stat(T('st_comp', 'Выполнение'), pctTxt(c.pct), c.done.length + ' ' + T('of', 'из') + ' ' + c.live.length, pctTone(c.pct) || 'info') + '<div class="mt">' + HR.ui.prog(c.pct || 0) + '</div>') +
      HR.ui.card(open.length ? '<div class="list" id="rg-dtl">' + open.slice(0, 40).map((t) => taskItem(t, { employee: true })).join('') + '</div>' : HR.ui.empty(T('no_open', 'Открытых задач нет'), ''), { title: T('my_tasks', 'Мои задачи') }) +
      '</div></div>';
    bindFile(el);
    const dtl = el.querySelector('#rg-dtl'); if (dtl) bindTaskActions(dtl, tasks);
    const ab = el.querySelector('#rg-ack');
    if (ab) ab.onclick = async () => {
      ab.disabled = true;
      const now = new Date().toISOString();
      const u = await HR.db.from('hr_regulation_assignments').update({ acknowledged_at: now }).eq('regulation_id', id).eq('employee_id', HR.uid).select();
      if (u.error || !(u.data || []).length) {
        const r = await HR.db.rpc('hr_ack_regulation', { rid: id });
        if (r.error) { ab.disabled = false; return HR.ui.toast(T('ack_fail', 'Не удалось подтвердить: ') + r.error.message, 'bad'); }
      }
      HR.audit('regulation_ack', 'hr_regulations', id, { version: reg.version });
      HR.notifyAdmins('regulation', T('n_acked', 'Ознакомление с регламентом'), HR.name(HR.me) + ': ' + reg.title + ' (v' + reg.version + ')', '#/regulations/' + id);
      HR.ui.toast(T('ack_ok', 'Ознакомление подтверждено'), 'ok');
      HR.refresh();
    };
  }

  /* ---------------- register ---------------- */
  HR.register({
    id: 'regulations',
    roles: ['admin', 'employee'],
    render: async (el, ctx) => {
      const id = ctx.params && ctx.params[0];
      if (ctx.isAdmin) return id ? adminDetail(el, id) : adminMain(el);
      return id ? empDetail(el, id) : empMain(el);
    }
  });

  HR.i18n && HR.i18n.add && HR.i18n.add({
    en: { 'reg.title': 'Regulations', 'reg.my_title': 'My regulation', 'reg.new': 'New regulation', 'reg.ai': 'AI analysis', 'reg.assign': 'Assign', 'reg.edit': 'Edit', 'reg.ack_btn': 'Acknowledged', 'reg.st_comp': 'Completion', 'reg.st_over': 'Overdue', 'reg.today': 'Today', 'reg.upcoming': 'Upcoming', 'reg.s_done': 'Done' },
    uz: { 'reg.title': 'Reglamentlar', 'reg.my_title': 'Mening reglamentim', 'reg.new': 'Yangi reglament', 'reg.ai': 'AI tahlil', 'reg.assign': 'Tayinlash', 'reg.edit': 'Tahrirlash', 'reg.ack_btn': 'Tanishdim', 'reg.st_comp': 'Bajarilish', 'reg.st_over': 'Muddati o‘tgan', 'reg.today': 'Bugun', 'reg.upcoming': 'Kelgusi', 'reg.s_done': 'Bajarildi' }
  });
})();
