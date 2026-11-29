/* ALFAJR · HR — A5: Penalty management (admin) + Salary (admin & employee) + HR.salaryCalc */
(function () {
  'use strict';
  const T = (k, s) => HR.t('pen.' + k, s);
  const E = (s) => HR.ui.esc(s == null ? '' : String(s));
  const M = (n) => HR.fmt.money(Number(n) || 0);
  const TZ = '+05:00';
  const ST = {
    pending: [T('st_pending', 'На рассмотрении'), 'warn'],
    approved: [T('st_approved', 'Одобрен'), 'bad'],
    rejected: [T('st_rejected', 'Отклонён'), 'ok'],
    cancelled: [T('st_cancelled', 'Отменён'), 'info'],
    disputed: [T('st_disputed', 'Оспорен'), 'brand']
  };
  const SAL_ST = {
    draft: [T('sal_draft', 'Черновик'), 'info'],
    approved: [T('sal_approved', 'Утверждено'), 'ok'],
    paid: [T('sal_paid', 'Выплачено'), 'brand']
  };
  const ACT = {
    approve: T('a_approve', 'Одобрено'), reject: T('a_reject', 'Отклонено'), request_review: T('a_review', 'Запрошена доп. проверка'),
    comment: T('a_comment', 'Комментарий'), dispute: T('a_dispute', 'Возражение сотрудника'), cancel: T('a_cancel', 'Отменено')
  };
  const TYPES = ['Опоздание', 'Невыполнение задачи', 'Несвоевременный отчёт', 'Нарушение правил', 'Использование телефона', 'Повторное нарушение', 'Другое'];
  const stBadge = (s) => { const x = ST[s] || [s || '—', 'info']; return HR.ui.badge(x[0], x[1]); };
  const salBadge = (s) => { const x = SAL_ST[s]; return x ? HR.ui.badge(x[0], x[1]) : HR.ui.badge(T('sal_none', 'Не сохранено'), 'warn'); };
  const toastErr = (e) => HR.ui.toast((e && e.message) || String(e), 'bad');
  const chk = (r) => { if (r && r.error) throw r.error; return r ? r.data : null; };

  // ---------- date helpers ----------
  const pad = (n) => String(n).padStart(2, '0');
  function mRange(ym) {
    if (HR.monthRange) { const r = HR.monthRange(ym); if (r && r.from && r.to) return { from: String(r.from).slice(0, 10), to: String(r.to).slice(0, 10) }; }
    const [y, m] = ym.split('-').map(Number); const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: `${ym}-01`, to: `${ym}-${pad(last)}` };
  }
  function shiftYm(ym, d) { let [y, m] = ym.split('-').map(Number); m += d; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } return `${y}-${pad(m)}`; }
  function wd(dateStr) { const [y, m, d] = dateStr.split('-').map(Number); const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); return w || 7; }
  function addDays(dateStr, n) { const [y, m, d] = dateStr.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; }
  const tsFrom = (d) => `${d}T00:00:00${TZ}`;
  const tsTo = (d) => `${d}T23:59:59.999${TZ}`;
  const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const ymLabel = (ym) => { const [y, m] = ym.split('-'); return `${MONTHS[Number(m) - 1]} ${y}`; };
  function localDate(ts) { // date in Asia/Tashkent
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts)); } catch (e) { return String(ts).slice(0, 10); }
  }

  // ---------- settings ----------
  async function getFormula() {
    const r = await HR.db.from('hr_settings').select('value').eq('key', 'company').maybeSingle();
    if (r.error) throw r.error;
    const f = r.data && r.data.value && r.data.value.salary_formula;
    return f === 'base_full' ? 'base_full' : 'base_prorated';
  }

  // ---------- salary calculation (bulk) ----------
  async function profilesFor(uids) {
    const map = {};
    if (HR.isAdmin) { (await HR.dir()).forEach((p) => { map[p.id] = p; }); }
    if (HR.me) map[HR.me.id] = HR.me;
    uids.forEach((u) => { if (!map[u]) throw new Error(T('no_access', 'Нет доступа к данным сотрудника')); });
    return map;
  }

  async function calcMany(uids, ym, opts) {
    opts = opts || {};
    const out = {};
    if (!uids.length) return out;
    const { from, to } = mRange(ym);
    const [formula, pmap] = await Promise.all([opts.formula ? Promise.resolve(opts.formula) : getFormula(), opts.pmap ? Promise.resolve(opts.pmap) : profilesFor(uids)]);
    const [att, rew, pen, goals] = await Promise.all([
      HR.db.from('hr_attendance').select('employee_id,date,status,check_in').in('employee_id', uids).gte('date', from).lte('date', to).then(chk),
      HR.db.from('hr_kpi_rewards').select('id,goal_id,employee_id,amount,status,period').in('employee_id', uids).eq('period', ym).then(chk),
      HR.db.from('hr_penalties').select('id,employee_id,regulation_id,rule,type,amount,occurred_at,decided_at').in('employee_id', uids).eq('status', 'approved').gte('occurred_at', tsFrom(from)).lte('occurred_at', tsTo(to)).then(chk),
      HR.db.from('hr_kpi_goals').select('id,employee_id,title,target,reward,period_end,status').in('employee_id', uids).gte('period_end', from).lte('period_end', to).neq('status', 'cancelled').then(chk)
    ]);
    const gids = (goals || []).map((g) => g.id);
    let prog = [], grew = [];
    if (gids.length) {
      [prog, grew] = await Promise.all([
        HR.db.from('hr_kpi_progress').select('goal_id,value').in('goal_id', gids).then(chk),
        HR.db.from('hr_kpi_rewards').select('goal_id,status').in('goal_id', gids).then(chk)
      ]);
    }
    const progSum = {}; (prog || []).forEach((x) => { progSum[x.goal_id] = (progSum[x.goal_id] || 0) + Number(x.value || 0); });
    const hasRew = {}; (grew || []).forEach((x) => { hasRew[x.goal_id] = true; });

    // optional external KPI summary (A4) for pending bonus
    const ext = {};
    if (typeof HR.kpiSummary === 'function') {
      await Promise.all(uids.map(async (u) => {
        try { const r = await HR.kpiSummary(u, ym); const v = r && (r.pending ?? r.pendingReward ?? r.kpiPending); if (typeof v === 'number' && isFinite(v)) ext[u] = v; } catch (e) { /* fall back to own computation */ }
      }));
    }

    uids.forEach((u) => {
      const p = pmap[u] || {};
      const base = Number(p.salary) || 0;
      const days = (p.schedule && Array.isArray(p.schedule.days) && p.schedule.days.length ? p.schedule.days : [1, 2, 3, 4, 5, 6]).map(Number);
      let workDays = 0; for (let d = from; d <= to; d = addDays(d, 1)) if (days.includes(wd(d))) workDays++;
      const worked = new Set();
      (att || []).filter((a) => a.employee_id === u).forEach((a) => {
        if ((a.check_in && (a.status === 'present' || a.status === 'late')) || a.status === 'excused') worked.add(a.date);
      });
      const workedDays = Math.min(worked.size, workDays);
      const prorated = formula === 'base_full' ? base : (workDays ? Math.round((base * workedDays / workDays) * 100) / 100 : 0);
      const myRew = (rew || []).filter((r) => r.employee_id === u);
      const confirmed = myRew.filter((r) => r.status === 'confirmed' || r.status === 'paid');
      const kpiConfirmed = confirmed.reduce((s, r) => s + Number(r.amount || 0), 0);
      const pendList = myRew.filter((r) => r.status === 'earned').map((r) => ({ source: 'reward', id: r.id, goal_id: r.goal_id, amount: Number(r.amount || 0) }));
      const pendGoalIds = new Set(pendList.map((x) => x.goal_id));
      (goals || []).filter((g) => g.employee_id === u).forEach((g) => {
        const done = (progSum[g.id] || 0) >= Number(g.target || 0) && Number(g.target) > 0;
        if (done && !hasRew[g.id] && !pendGoalIds.has(g.id)) pendList.push({ source: 'goal', goal_id: g.id, title: g.title, amount: Number(g.reward || 0) });
      });
      const gTitle = {}; (goals || []).forEach((g) => { gTitle[g.id] = g.title; });
      pendList.forEach((x) => { if (!x.title) x.title = gTitle[x.goal_id] || 'KPI'; });
      const kpiPending = ext[u] != null ? ext[u] : pendList.reduce((s, x) => s + x.amount, 0);
      const myPen = (pen || []).filter((x) => x.employee_id === u);
      const deductions = myPen.reduce((s, x) => s + Number(x.amount || 0), 0);
      const total = Math.round((prorated + kpiConfirmed - deductions) * 100) / 100;
      out[u] = {
        base, workDays, workedDays, prorated, kpiConfirmed, kpiPending, deductions, total,
        details: {
          period: ym, formula, schedule_days: days, work_days: workDays, worked_days: workedDays,
          formula_text: formula === 'base_full' ? 'Базовая зарплата + подтверждённые KPI − одобренные удержания' : `Базовая × ${workedDays}/${workDays} + подтверждённые KPI − одобренные удержания`,
          kpi_rewards: confirmed.map((r) => ({ id: r.id, goal_id: r.goal_id, title: gTitle[r.goal_id] || null, amount: Number(r.amount || 0), status: r.status })),
          kpi_pending: pendList,
          penalties: myPen.map((x) => ({ id: x.id, rule: x.rule, type: x.type, amount: Number(x.amount || 0), occurred_at: x.occurred_at })),
          computed_at: new Date().toISOString()
        }
      };
    });
    return out;
  }

  HR.salaryCalc = async function (uid, ym) {
    ym = ym || HR.ym();
    const r = await calcMany([uid], ym);
    return r[uid];
  };

  // ---------- evidence ----------
  function evidenceHtml(ev) {
    const list = Array.isArray(ev) ? ev : [];
    if (!list.length) return `<div class="muted small">${T('no_ev', 'Доказательства не приложены')}</div>`;
    return '<div class="list">' + list.map((x, i) => {
      if (!x || typeof x !== 'object') return `<div class="it"><div class="m">${E(x)}</div></div>`;
      const parts = [];
      if (x.text) parts.push(`<div>${E(x.text)}</div>`);
      if (x.url) parts.push(`<a href="${E(x.url)}" target="_blank" rel="noopener">${E(x.name || x.url)}</a>`);
      if (x.path) parts.push(`<div data-sp="${i}" data-b="${E(x.bucket || '')}" data-p="${E(x.path)}" class="muted small">${T('loading', 'Загрузка файла…')}</div>`);
      if (x.key && !parts.length) parts.push(`<div class="muted small">${E(x.key)}</div>`);
      return `<div class="it">${HR.icon(x.path ? 'camera' : x.url ? 'file' : 'list')}<div class="m">${parts.join('')}</div></div>`;
    }).join('') + '</div>';
  }
  async function resolveEvidence(root) {
    const nodes = root.querySelectorAll('[data-sp]');
    for (const n of nodes) {
      const path = n.getAttribute('data-p'); const b = n.getAttribute('data-b');
      const buckets = b ? [b] : ['hr-snapshots', 'hr-files'];
      let url = null;
      for (const bk of buckets) {
        const r = await HR.db.storage.from(bk).createSignedUrl(path, 3600);
        if (!r.error && r.data && r.data.signedUrl) { url = r.data.signedUrl; break; }
      }
      if (!url) { n.textContent = T('no_file', 'Файл недоступен: ') + path; continue; }
      const isImg = /\.(png|jpe?g|webp|gif|bmp)$/i.test(path) || (!b || b === 'hr-snapshots') && !/\.(pdf|docx?|xlsx?|txt)$/i.test(path);
      n.className = '';
      n.innerHTML = isImg
        ? `<a href="${E(url)}" target="_blank" rel="noopener"><img src="${E(url)}" alt="" style="max-width:100%;max-height:260px;border-radius:12px;display:block"></a>`
        : `<a href="${E(url)}" target="_blank" rel="noopener">${E(path.split('/').pop())}</a>`;
    }
  }

  async function reviewsHtml(pid, nameOf) {
    const r = await HR.db.from('hr_penalty_reviews').select('*').eq('penalty_id', pid).order('created_at', { ascending: true });
    if (r.error) return `<div class="muted small">${E(r.error.message)}</div>`;
    if (!r.data.length) return `<div class="muted small">${T('no_hist', 'История пока пуста')}</div>`;
    return '<div class="list">' + r.data.map((x) => `<div class="it">${HR.icon(x.action === 'dispute' ? 'alert' : x.action === 'approve' ? 'check' : x.action === 'reject' || x.action === 'cancel' ? 'x' : 'edit')}<div class="m"><b>${E(ACT[x.action] || x.action)}</b><span>${E(nameOf(x.author_id))} · ${E(HR.fmt.dt(x.created_at))}</span>${x.comment ? `<div class="small mt">${E(x.comment)}</div>` : ''}</div></div>`).join('') + '</div>';
  }

  function kv(label, val) { return `<div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line)"><span class="muted small">${E(label)}</span><b style="text-align:right">${val}</b></div>`; }

  // =====================================================================
  // PENALTIES (admin)
  // =====================================================================
  async function renderPenalties(el, ctx) {
    const today = HR.today();
    const st = { status: (ctx.query && ctx.query.status) || 'all', emp: '', range: { from: addDays(today, -29), to: today } };
    const [dir, regsR] = await Promise.all([HR.dir(), HR.db.from('hr_regulations').select('id,title,fine_rules').order('title')]);
    if (regsR.error) { toastErr(regsR.error); }
    const regs = regsR.data || [];
    const regById = {}; regs.forEach((r) => { regById[r.id] = r; });
    const staff = dir.filter((p) => p.role !== 'camera');
    const pById = {}; dir.forEach((p) => { pById[p.id] = p; });
    const nameOf = (id) => (pById[id] ? HR.name(pById[id]) : (id ? T('unknown', 'Пользователь') : T('system', 'Система')));

    el.innerHTML = HR.ui.title({
      eyebrow: 'PENALTY MANAGEMENT', title: T('title', 'Штрафы по регламенту'),
      sub: T('sub', 'Система выявляет потенциальные нарушения, решение всегда принимает администратор'),
      actions: `<button class="btn" id="pScan">${HR.icon('refresh')} ${T('scan', 'Проверить нарушения')}</button><button class="btn primary" id="pNew">${HR.icon('plus')} ${T('new', 'Новое нарушение')}</button>`
    }) +
      `<div class="grid g3" id="pStats">${HR.ui.skeleton(2)}</div>` +
      `<div class="card mt"><div class="tbar">${HR.ui.seg('pst', [{ v: 'all', l: T('all', 'Все') }, { v: 'pending', l: ST.pending[0] }, { v: 'approved', l: ST.approved[0] }, { v: 'rejected', l: ST.rejected[0] }, { v: 'cancelled', l: ST.cancelled[0] }, { v: 'disputed', l: ST.disputed[0] }], st.status)}</div>
        <div class="tbar"><select class="inp" id="pEmp"><option value="">${T('all_emp', 'Все сотрудники')}</option>${staff.map((p) => `<option value="${E(p.id)}">${E(HR.name(p))}</option>`).join('')}</select>${HR.ui.period()}</div>
        <div id="pList">${HR.ui.skeleton(5)}</div></div>`;

    HR.ui.bindSeg(el, 'pst', (v) => { st.status = v; loadList(); });
    el.querySelector('#pEmp').onchange = (e) => { st.emp = e.target.value; loadList(); };
    HR.ui.bindPeriod(el, (r) => { if (r && r.from && r.to) { st.range = { from: String(r.from).slice(0, 10), to: String(r.to).slice(0, 10) }; loadList(); } });
    el.querySelector('#pNew').onclick = () => createManual();
    el.querySelector('#pScan').onclick = (e) => scan(e.currentTarget);

    async function loadStats() {
      const { from, to } = mRange(HR.ym());
      const [a, b, c] = await Promise.all([
        HR.db.from('hr_penalties').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        HR.db.from('hr_penalties').select('amount').eq('status', 'approved').gte('occurred_at', tsFrom(from)).lte('occurred_at', tsTo(to)),
        HR.db.from('hr_penalties').select('id', { count: 'exact', head: true }).eq('status', 'disputed')
      ]);
      const err = a.error || b.error || c.error; if (err) toastErr(err);
      const sum = (b.data || []).reduce((s, x) => s + Number(x.amount || 0), 0);
      el.querySelector('#pStats').innerHTML =
        HR.ui.stat(T('s_pending', 'На рассмотрении'), String(a.count || 0), T('s_pending_sub', 'ожидают решения'), 'warn') +
        HR.ui.stat(T('s_approved', 'Одобрено за месяц'), M(sum), `${(b.data || []).length} ${T('s_cases', 'случаев')}`, 'bad') +
        HR.ui.stat(T('s_disputed', 'Оспорено'), String(c.count || 0), T('s_disputed_sub', 'возражения сотрудников'), 'brand');
    }

    async function loadList() {
      const box = el.querySelector('#pList'); box.innerHTML = HR.ui.skeleton(5);
      let q = HR.db.from('hr_penalties').select('*').order('occurred_at', { ascending: false }).limit(500)
        .gte('occurred_at', tsFrom(st.range.from)).lte('occurred_at', tsTo(st.range.to));
      if (st.status !== 'all') q = q.eq('status', st.status);
      if (st.emp) q = q.eq('employee_id', st.emp);
      const r = await q;
      if (r.error) { toastErr(r.error); box.innerHTML = HR.ui.empty(T('err', 'Ошибка загрузки'), E(r.error.message)); return; }
      if (!r.data.length) { box.innerHTML = HR.ui.empty(T('empty', 'Нарушений нет'), T('empty_t', 'За выбранный период карточек нет. Нажмите «Проверить нарушения» или создайте вручную.')); return; }
      box.innerHTML = '<div class="list">' + r.data.map((p) => `<div class="it" data-id="${E(p.id)}" style="cursor:pointer">${HR.ui.av(pById[p.employee_id] || {})}<div class="m"><b>${E(nameOf(p.employee_id))}</b><span>${E(HR.fmt.date(p.occurred_at))} ${E(HR.fmt.time(p.occurred_at))} · ${E(p.type || '—')} · ${E(p.rule || '')}</span><span>${E(regById[p.regulation_id] ? regById[p.regulation_id].title : T('no_reg', 'Без регламента'))}</span></div><div style="text-align:right"><b>${M(p.amount)}</b><div class="mt">${stBadge(p.status)}</div></div></div>`).join('') + '</div>';
      const byId = {}; r.data.forEach((p) => { byId[p.id] = p; });
      box.querySelectorAll('[data-id]').forEach((n) => { n.onclick = () => openCard(byId[n.getAttribute('data-id')]); });
    }

    async function openCard(p) {
      const reg = regById[p.regulation_id];
      const s = HR.ui.sheet(`<div class="page-title"><h2>${T('card', 'Карточка нарушения')}</h2></div>
        <div class="row">${HR.ui.av(pById[p.employee_id] || {})}<div><b>${E(nameOf(p.employee_id))}</b><div class="muted small">${E((pById[p.employee_id] || {}).position || '')}</div></div><div class="right">${stBadge(p.status)}</div></div>
        <div class="mt">${kv(T('f_date', 'Дата'), E(HR.fmt.date(p.occurred_at)))}${kv(T('f_time', 'Время'), E(HR.fmt.time(p.occurred_at)))}${kv(T('f_type', 'Тип нарушения'), E(p.type || '—'))}${kv(T('f_reg', 'Регламент'), E(reg ? reg.title : '—'))}${kv(T('f_rule', 'Правило'), E(p.rule || '—'))}${kv(T('f_amount', 'Сумма'), M(p.amount))}${kv(T('f_source', 'Источник'), E(p.source === 'auto' ? 'Автопроверка' : p.source === 'manual' ? 'Вручную' : p.source || '—'))}${p.decided_at ? kv(T('f_decided', 'Решение'), E(nameOf(p.decided_by) + ' · ' + HR.fmt.dt(p.decided_at))) : ''}</div>
        <h3 class="mt">${T('evidence', 'Доказательства')}</h3><div id="pcEv">${evidenceHtml(p.evidence)}</div>
        <h3 class="mt">${T('ai', 'Комментарий ИИ')}</h3><div class="small ${p.ai_comment ? '' : 'muted'}">${p.ai_comment ? E(p.ai_comment) : T('no_ai', 'Нет комментария ИИ')}</div>
        <h3 class="mt">${T('history', 'История рассмотрения')}</h3><div id="pcHist">${HR.ui.skeleton(2)}</div>
        <div class="row wrap mt">
          <button class="btn primary" data-a="approve">${HR.icon('check')} ${T('b_approve', 'Одобрить')}</button>
          <button class="btn" data-a="reject">${HR.icon('x')} ${T('b_reject', 'Отклонить')}</button>
          <button class="btn" data-a="request_review">${HR.icon('search')} ${T('b_review', 'Запросить проверку')}</button>
          <button class="btn" data-a="comment">${HR.icon('edit')} ${T('b_comment', 'Комментарий')}</button>
          <button class="btn" data-a="cancel">${HR.icon('trash')} ${T('b_cancel', 'Отменить')}</button>
        </div>`);
      resolveEvidence(s.el.querySelector('#pcEv')).catch(() => {});
      s.el.querySelector('#pcHist').innerHTML = await reviewsHtml(p.id, nameOf);
      s.el.querySelectorAll('[data-a]').forEach((b) => {
        const a = b.getAttribute('data-a');
        if ((a === 'approve' && p.status === 'approved') || (a === 'reject' && p.status === 'rejected') || (a === 'cancel' && p.status === 'cancelled')) b.disabled = true;
        b.onclick = async () => { const ok = await act(p, a); if (ok) { s.close(); loadList(); loadStats(); } };
      });
    }

    async function act(p, a) {
      let comment = '', amount = Number(p.amount) || 0;
      if (a === 'approve') {
        const v = await HR.ui.form({ title: T('b_approve', 'Одобрить'), fields: [
          { name: 'amount', label: T('f_amount', 'Сумма') + ' ($)', type: 'number', value: amount, required: true, step: '0.01' },
          { name: 'comment', label: T('f_reason', 'Причина'), type: 'textarea', value: p.rule || '', required: true }], submit: T('b_approve', 'Одобрить') });
        if (!v) return false; amount = Number(v.amount) || 0; comment = v.comment;
        if (amount < 0) { HR.ui.toast(T('neg', 'Сумма не может быть отрицательной'), 'bad'); return false; }
      } else if (a === 'comment') {
        comment = await HR.ui.prompt(T('b_comment', 'Комментарий'), T('f_comment', 'Текст комментария'), '');
        if (!comment) return false;
      } else {
        const titles = { reject: T('b_reject', 'Отклонить'), request_review: T('b_review', 'Запросить проверку'), cancel: T('b_cancel', 'Отменить') };
        const v = await HR.ui.form({ title: titles[a], fields: [{ name: 'comment', label: a === 'request_review' ? T('f_what', 'Какая информация нужна') : T('f_reason', 'Причина'), type: 'textarea', required: a !== 'cancel' }], submit: titles[a], danger: a === 'cancel' });
        if (!v) return false; comment = v.comment || '';
      }
      try {
        const map = { approve: 'approved', reject: 'rejected', request_review: 'pending', cancel: 'cancelled' };
        chk(await HR.db.from('hr_penalty_reviews').insert({ penalty_id: p.id, author_id: HR.uid, action: a, comment: comment || null }));
        if (map[a]) {
          const upd = { status: map[a], decided_by: HR.uid, decided_at: new Date().toISOString() };
          if (a === 'approve') upd.amount = amount;
          chk(await HR.db.from('hr_penalties').update(upd).eq('id', p.id));
        }
        HR.audit('penalty.' + a, 'hr_penalties', p.id, { from: p.status, to: map[a] || p.status, amount, comment, employee_id: p.employee_id });
        const titles = {
          approve: T('n_approve', 'Штраф одобрен'), reject: T('n_reject', 'Штраф отклонён'), request_review: T('n_review', 'Штраф: запрошена дополнительная проверка'),
          comment: T('n_comment', 'Комментарий по штрафу'), cancel: T('n_cancel', 'Штраф отменён')
        };
        const body = `${p.rule || p.type || ''} · ${HR.fmt.date(p.occurred_at)} · ${M(amount)}. ${T('n_decision', 'Решение')}: ${ACT[a]}${comment ? '. ' + T('f_reason', 'Причина') + ': ' + comment : ''}`;
        await HR.notify(p.employee_id, 'penalty', titles[a], body, '#/salary');
        HR.ui.toast(T('saved', 'Сохранено'), 'ok');
        return true;
      } catch (e) { toastErr(e); return false; }
    }

    async function createManual() {
      const now = HR.nowLocal ? HR.nowLocal() : { date: today, time: '09:00' };
      const s = HR.ui.sheet(`<div class="page-title"><h2>${T('new', 'Новое нарушение')}</h2></div>
        <div class="field"><label>${T('f_emp', 'Сотрудник')}</label><select class="inp" name="emp" required><option value="">—</option>${staff.filter((p) => p.status === 'active').map((p) => `<option value="${E(p.id)}">${E(HR.name(p))}</option>`).join('')}</select></div>
        <div class="field"><label>${T('f_reg', 'Регламент')}</label><select class="inp" name="reg"><option value="">${T('no_reg', 'Без регламента')}</option>${regs.map((r) => `<option value="${E(r.id)}">${E(r.title)}</option>`).join('')}</select></div>
        <div class="field"><label>${T('f_fine', 'Правило штрафа')}</label><select class="inp" name="fine"><option value="">${T('custom', 'Своё правило')}</option></select></div>
        <div class="field"><label>${T('f_rule', 'Правило')}</label><input class="inp" name="rule" required></div>
        <div class="grid g2"><div class="field"><label>${T('f_amount', 'Сумма')} ($)</label><input class="inp" type="number" step="0.01" min="0" name="amount" value="0"></div>
        <div class="field"><label>${T('f_type', 'Тип нарушения')}</label><select class="inp" name="type">${TYPES.map((t) => `<option>${E(t)}</option>`).join('')}</select></div></div>
        <div class="grid g2"><div class="field"><label>${T('f_date', 'Дата')}</label><input class="inp" type="date" name="date" value="${E(now.date || today)}"></div>
        <div class="field"><label>${T('f_time', 'Время')}</label><input class="inp" type="time" name="time" value="${E(now.time ? String(now.time).slice(0, 5) : '09:00')}"></div></div>
        <div class="field"><label>${T('f_ev', 'Доказательство (описание)')}</label><textarea class="inp" name="ev" rows="3"></textarea></div>
        <div class="field"><label>${T('f_file', 'Файл / фото')}</label><input class="inp" type="file" name="file"></div>
        <div class="field"><label>${T('f_comment', 'Комментарий')}</label><textarea class="inp" name="comment" rows="2"></textarea></div>
        <div class="muted small">${T('pending_note', 'Карточка будет создана со статусом «На рассмотрении». Удержание возможно только после одобрения.')}</div>
        <div class="row mt"><button class="btn" id="mcX">${T('close', 'Закрыть')}</button><button class="btn primary right" id="mcOk">${T('create', 'Создать')}</button></div>`);
      const f = (n) => s.el.querySelector(`[name="${n}"]`);
      f('reg').onchange = () => {
        const r = regById[f('reg').value]; const fr = (r && Array.isArray(r.fine_rules)) ? r.fine_rules : [];
        f('fine').innerHTML = `<option value="">${T('custom', 'Своё правило')}</option>` + fr.map((x, i) => `<option value="${i}">${E((x.title || x.condition || x.code || 'Правило') + (x.amount != null ? ' · ' + M(x.amount) : ''))}</option>`).join('');
      };
      f('fine').onchange = () => {
        const r = regById[f('reg').value]; const x = r && Array.isArray(r.fine_rules) ? r.fine_rules[Number(f('fine').value)] : null;
        if (f('fine').value !== '' && x) { f('rule').value = x.condition || x.title || ''; f('amount').value = Number(x.amount) || 0; if (/опозд/i.test((x.condition || '') + (x.title || ''))) f('type').value = 'Опоздание'; else if (/отч[её]т/i.test((x.condition || '') + (x.title || ''))) f('type').value = 'Несвоевременный отчёт'; else if (/задач/i.test((x.condition || '') + (x.title || ''))) f('type').value = 'Невыполнение задачи'; }
      };
      s.el.querySelector('#mcX').onclick = () => s.close();
      s.el.querySelector('#mcOk').onclick = async (ev) => {
        const btn = ev.currentTarget;
        if (!f('emp').value || !f('rule').value.trim()) { HR.ui.toast(T('req', 'Заполните сотрудника и правило'), 'bad'); return; }
        btn.disabled = true;
        try {
          const evidence = [];
          if (f('ev').value.trim()) evidence.push({ text: f('ev').value.trim() });
          const file = f('file').files && f('file').files[0];
          if (file) {
            const path = `penalties/${f('emp').value}/${Date.now()}_${file.name.replace(/[^\w.\-]+/g, '_')}`;
            const up = await HR.db.storage.from('hr-files').upload(path, file, { upsert: false, contentType: file.type || undefined });
            if (up.error) throw up.error;
            evidence.push({ path, bucket: 'hr-files', name: file.name });
          }
          const fineIdx = f('fine').value; const reg = regById[f('reg').value];
          if (fineIdx !== '' && reg) evidence.unshift({ key: `manual:${f('emp').value}:${f('date').value}:${(reg.fine_rules[Number(fineIdx)] || {}).code || fineIdx}`, text: T('manual_by', 'Создано вручную администратором') });
          const row = {
            employee_id: f('emp').value, regulation_id: f('reg').value || null, rule: f('rule').value.trim(), type: f('type').value,
            amount: Math.max(0, Number(f('amount').value) || 0), occurred_at: `${f('date').value || today}T${(f('time').value || '09:00').slice(0, 5)}:00${TZ}`,
            evidence, status: 'pending', source: 'manual'
          };
          const ins = await HR.db.from('hr_penalties').insert(row).select().single();
          if (ins.error) throw ins.error;
          if (f('comment').value.trim()) chk(await HR.db.from('hr_penalty_reviews').insert({ penalty_id: ins.data.id, author_id: HR.uid, action: 'comment', comment: f('comment').value.trim() }));
          HR.audit('penalty.create', 'hr_penalties', ins.data.id, row);
          HR.ui.toast(T('created', 'Карточка создана'), 'ok');
          s.close(); loadList(); loadStats();
        } catch (e) { toastErr(e); btn.disabled = false; }
      };
    }

    async function scan(btn) {
      btn.disabled = true;
      try {
        const from = st.range.from, to = st.range.to;
        const asg = chk(await HR.db.from('hr_regulation_assignments').select('regulation_id,employee_id,department_id'));
        const active = staff.filter((p) => p.status === 'active');
        const empRegs = {}; // emp -> Set(regId)
        (asg || []).forEach((a) => {
          const emps = a.employee_id ? [a.employee_id] : active.filter((p) => a.department_id && p.department_id === a.department_id).map((p) => p.id);
          emps.forEach((e) => { (empRegs[e] = empRegs[e] || new Set()).add(a.regulation_id); });
        });
        const isLate = (x) => /опозд|late|позже/i.test(`${x.condition || ''} ${x.title || ''}`);
        const lateMin = (x) => { const m = `${x.condition || ''} ${x.title || ''}`.match(/(\d+)\s*(мин|min)/i); return m ? Number(m[1]) : null; };
        const isTask = (x) => !isLate(x) && /задач|отч[её]т|task|report|срок|дедлайн|deadline/i.test(`${x.condition || ''} ${x.title || ''}`);
        const ruleKey = (x, i) => x.code || x.title || x.condition || String(i);

        const [att, tasks, existing] = await Promise.all([
          HR.db.from('hr_attendance').select('id,employee_id,date,check_in,late_min,status').gt('late_min', 0).not('check_in', 'is', null).gte('date', from).lte('date', to).then(chk),
          HR.db.from('hr_regulation_tasks').select('id,regulation_id,employee_id,title,due_date,status').or(`status.eq.overdue,and(status.eq.pending,due_date.lt.${HR.today()})`).not('regulation_id', 'is', null).then(chk),
          HR.db.from('hr_penalties').select('evidence').eq('source', 'auto').limit(10000).then(chk)
        ]);
        const keys = new Set(); (existing || []).forEach((p) => { const k = Array.isArray(p.evidence) && p.evidence[0] && p.evidence[0].key; if (k) keys.add(k); });
        const rows = [];
        (att || []).forEach((a) => {
          const set = empRegs[a.employee_id]; if (!set) return;
          set.forEach((rid) => {
            const reg = regById[rid]; if (!reg || !Array.isArray(reg.fine_rules)) return;
            let best = null, bi = -1;
            reg.fine_rules.forEach((x, i) => { if (!x || !isLate(x)) return; const n = lateMin(x); if (n != null && a.late_min >= n && (!best || n > lateMin(best))) { best = x; bi = i; } });
            if (!best) return;
            const key = `late:${a.employee_id}:${a.date}:${rid}:${ruleKey(best, bi)}`;
            if (keys.has(key)) return; keys.add(key);
            rows.push({ employee_id: a.employee_id, regulation_id: rid, rule: best.condition || best.title, type: 'Опоздание', amount: Number(best.amount) || 0,
              occurred_at: a.check_in, status: 'pending', source: 'auto',
              evidence: [{ key, text: `Опоздание ${a.late_min} мин (${HR.fmt.min(a.late_min)}) · приход ${HR.fmt.time(a.check_in)} · ${a.date}`, attendance_id: a.id }] });
          });
        });
        (tasks || []).forEach((t) => {
          if (!t.due_date || t.due_date > to) return;
          const reg = regById[t.regulation_id]; if (!reg || !Array.isArray(reg.fine_rules)) return;
          const cands = reg.fine_rules.map((x, i) => [x, i]).filter(([x]) => x && isTask(x)); if (!cands.length) return;
          const report = /отч[её]т|report/i.test(t.title);
          const pick = (report && cands.find(([x]) => /отч[её]т|report/i.test(`${x.condition || ''} ${x.title || ''}`))) || cands.find(([x]) => /задач|task/i.test(`${x.condition || ''} ${x.title || ''}`)) || cands[0];
          const [x, i] = pick;
          const key = `task:${t.employee_id}:${t.due_date}:${t.id}:${ruleKey(x, i)}`;
          if (keys.has(key)) return; keys.add(key);
          rows.push({ employee_id: t.employee_id, regulation_id: t.regulation_id, rule: x.condition || x.title, type: report ? 'Несвоевременный отчёт' : 'Невыполнение задачи', amount: Number(x.amount) || 0,
            occurred_at: `${t.due_date}T23:59:00${TZ}`, status: 'pending', source: 'auto',
            evidence: [{ key, text: `Задача «${t.title}» не выполнена к сроку ${t.due_date} (статус: ${t.status})`, task_id: t.id }] });
        });
        if (!rows.length) { HR.ui.toast(T('scan_none', 'Новых потенциальных нарушений не найдено'), 'ok'); return; }
        for (let i = 0; i < rows.length; i += 200) chk(await HR.db.from('hr_penalties').insert(rows.slice(i, i + 200)));
        HR.audit('penalty.scan', 'hr_penalties', null, { from, to, created: rows.length });
        await HR.notifyAdmins('penalty', T('n_scan', 'Новые потенциальные нарушения'), `${rows.length} ${T('n_scan_b', 'карточек ожидают рассмотрения')}`, '#/penalties');
        HR.ui.toast(`${T('scan_done', 'Создано карточек')}: ${rows.length}`, 'ok');
        loadList(); loadStats();
      } catch (e) { toastErr(e); } finally { btn.disabled = false; }
    }

    loadStats(); loadList();
  }

  // =====================================================================
  // SALARY — admin
  // =====================================================================
  async function renderSalaryAdmin(el) {
    let ym = HR.ym();
    const dir = await HR.dir();
    const staff = dir.filter((p) => p.role !== 'camera' && p.status === 'active');
    const pmap = {}; dir.forEach((p) => { pmap[p.id] = p; });
    let rows = [], recs = {}, formula = 'base_prorated';

    el.innerHTML = HR.ui.title({
      eyebrow: 'SALARY', title: T('sal_title', 'Зарплата'), sub: T('sal_sub', 'Базовая + подтверждённые KPI − одобренные удержания. Спорные и непроверенные суммы не удерживаются.'),
      actions: `<input class="inp" type="month" id="sYm" value="${E(ym)}" style="width:auto"><button class="btn" id="sXlsx">${HR.icon('download')} XLSX</button><button class="btn" id="sCsv">${HR.icon('download')} CSV</button>`
    }) +
      `<div class="grid g4" id="sStats">${HR.ui.skeleton(2)}</div>
      <div class="card mt"><div class="row wrap"><div class="muted small" id="sFormula"></div><div class="right row wrap"><button class="btn sm" id="sSave">${HR.icon('check')} ${T('save_calc', 'Сохранить расчёт')}</button><button class="btn sm" id="sAppr">${T('approve_all', 'Утвердить')}</button><button class="btn sm primary" id="sPaid">${T('paid_all', 'Выплачено')}</button></div></div><div id="sTbl" class="mt">${HR.ui.skeleton(5)}</div></div>
      <div class="grid g2 mt"><div class="card"><h3>${T('by_emp', 'Зарплата по сотрудникам')}</h3><div id="sBar"></div></div><div class="card"><h3>${T('trend', 'Тренд за 6 месяцев')}</h3><div id="sTrend">${HR.ui.skeleton(3)}</div></div></div>`;

    el.querySelector('#sYm').onchange = (e) => { if (e.target.value) { ym = e.target.value; load(); } };
    el.querySelector('#sSave').onclick = (e) => bulk(e.currentTarget, 'save');
    el.querySelector('#sAppr').onclick = (e) => bulk(e.currentTarget, 'approved');
    el.querySelector('#sPaid').onclick = (e) => bulk(e.currentTarget, 'paid');
    el.querySelector('#sXlsx').onclick = () => HR.ui.exportXLSX(`salary_${ym}`, { [ym]: exportRows() });
    el.querySelector('#sCsv').onclick = () => HR.ui.exportCSV(`salary_${ym}`, exportRows());

    function exportRows() {
      const h = ['Сотрудник', 'Должность', 'Базовая', 'Рабочих дней', 'Отработано дней', 'Базовая (пропорц.)', 'KPI подтверждено', 'KPI ожидает', 'Удержания', 'Итого (расчёт)', 'Статус'];
      return [h].concat(rows.map((r) => [r.name, r.position || '', r.base, r.workDays, r.workedDays, r.prorated, r.kpiConfirmed, r.kpiPending, r.deductions, r.total, r.rec ? (SAL_ST[r.rec.status] || [r.rec.status])[0] : 'Не сохранено']));
    }

    async function load() {
      el.querySelector('#sTbl').innerHTML = HR.ui.skeleton(5);
      try {
        formula = await getFormula();
        const ids = staff.map((p) => p.id);
        const [calc, rr] = await Promise.all([calcMany(ids, ym, { formula, pmap }), HR.db.from('hr_salary_records').select('*').eq('period', ym).then(chk)]);
        recs = {}; (rr || []).forEach((r) => { recs[r.employee_id] = r; });
        rows = staff.map((p) => Object.assign({ id: p.id, name: HR.name(p), position: p.position, p, rec: recs[p.id] || null }, calc[p.id]));
        draw();
        trend();
      } catch (e) { toastErr(e); el.querySelector('#sTbl').innerHTML = HR.ui.empty(T('err', 'Ошибка загрузки'), E(e.message || e)); }
    }

    function draw() {
      el.querySelector('#sFormula').textContent = `${T('formula', 'Формула')}: ${formula === 'base_full' ? T('f_full', 'полная базовая зарплата') : T('f_pror', 'базовая × отработанные дни / рабочие дни по графику')} + KPI (confirmed/paid) − ${T('f_ded', 'одобренные штрафы месяца')}`;
      const sum = (k) => rows.reduce((s, r) => s + (Number(r[k]) || 0), 0);
      el.querySelector('#sStats').innerHTML =
        HR.ui.stat(T('t_base', 'Базовая (пропорц.)'), M(sum('prorated')), `${rows.length} ${T('emps', 'сотрудников')}`, 'info') +
        HR.ui.stat(T('t_kpi', 'KPI подтверждено'), M(sum('kpiConfirmed')), `${T('pending', 'ожидает')}: ${M(sum('kpiPending'))}`, 'ok') +
        HR.ui.stat(T('t_ded', 'Удержания'), M(sum('deductions')), T('only_appr', 'только одобренные'), 'bad') +
        HR.ui.stat(T('t_total', 'Итого к выплате'), M(sum('total')), `${rows.filter((r) => r.rec && r.rec.status === 'paid').length} ${T('paid_n', 'выплачено')}`, 'brand');
      HR.ui.table(el.querySelector('#sTbl'), {
        columns: [
          { key: 'name', label: T('c_emp', 'Сотрудник'), render: (r) => `<div class="row">${HR.ui.av(r.p, 28)}<div><b>${E(r.name)}</b><div class="muted small">${E(r.position || '')}</div></div></div>`, sort: (r) => r.name },
          { key: 'base', label: T('c_base', 'Базовая'), render: (r) => M(r.base), sort: (r) => r.base },
          { key: 'workedDays', label: T('c_days', 'Отработано дней'), render: (r) => `${r.workedDays} / ${r.workDays}`, sort: (r) => r.workedDays },
          { key: 'prorated', label: T('c_pror', 'Базовая (пропорц.)'), render: (r) => M(r.prorated), sort: (r) => r.prorated },
          { key: 'kpiConfirmed', label: T('c_kpi', 'KPI подтв.'), render: (r) => M(r.kpiConfirmed), sort: (r) => r.kpiConfirmed },
          { key: 'kpiPending', label: T('c_kpip', 'KPI ожидает'), render: (r) => `<span class="muted">${M(r.kpiPending)}</span>`, sort: (r) => r.kpiPending },
          { key: 'deductions', label: T('c_ded', 'Удержания'), render: (r) => (r.deductions ? '−' + M(r.deductions) : M(0)), sort: (r) => r.deductions },
          { key: 'total', label: T('c_total', 'Итого (расчёт)'), render: (r) => `<b>${M(r.total)}</b>${r.rec && Number(r.rec.total) !== r.total ? `<div class="muted small">${T('saved_v', 'сохранено')}: ${M(r.rec.total)}</div>` : ''}`, sort: (r) => r.total },
          { key: 'status', label: T('c_st', 'Статус'), render: (r) => salBadge(r.rec && r.rec.status), sort: (r) => (r.rec ? r.rec.status : '') }
        ],
        rows, search: (r) => `${r.name} ${r.position || ''}`, onRow: (r) => openRow(r), empty: T('no_emp', 'Нет активных сотрудников')
      });
      const top = rows.slice().sort((a, b) => b.total - a.total);
      const bar = el.querySelector('#sBar');
      if (!top.length) bar.innerHTML = HR.ui.empty(T('no_data', 'Нет данных'), '');
      else HR.ui.chart.bar(bar, { labels: top.map((r) => r.name), series: [{ name: T('c_pror', 'Базовая (пропорц.)'), values: top.map((r) => r.prorated) }, { name: 'KPI', values: top.map((r) => r.kpiConfirmed) }], stacked: true, height: 240, suffix: ' $' });
    }

    async function trend() {
      const box = el.querySelector('#sTrend'); box.innerHTML = HR.ui.skeleton(3);
      try {
        const months = []; for (let i = 5; i >= 0; i--) months.push(shiftYm(ym, -i));
        const ids = staff.map((p) => p.id);
        const res = await Promise.all(months.map((m) => (m === ym ? Promise.resolve(null) : calcMany(ids, m, { formula, pmap }))));
        const vals = months.map((m, i) => {
          if (m === ym) return Math.round(rows.reduce((s, r) => s + r.total, 0) * 100) / 100;
          return Math.round(Object.values(res[i] || {}).reduce((s, r) => s + r.total, 0) * 100) / 100;
        });
        const ded = months.map((m, i) => (m === ym ? rows : Object.values(res[i] || {})).reduce((s, r) => s + r.deductions, 0));
        HR.ui.chart.line(box, { labels: months.map(ymLabel), series: [{ name: T('t_total', 'Итого'), values: vals }, { name: T('t_ded', 'Удержания'), values: ded }], height: 240, suffix: ' $' });
      } catch (e) { box.innerHTML = HR.ui.empty(T('err', 'Ошибка загрузки'), E(e.message || e)); }
    }

    async function saveOne(r, status) {
      const ex = recs[r.id]; const es = ex && ex.status;
      if (es === 'paid') return false;
      if (es === 'approved' && status !== 'paid') return false; // approved values are frozen
      let res;
      if (es === 'approved' && status === 'paid') {
        res = await HR.db.from('hr_salary_records').update({ status: 'paid' }).eq('id', ex.id).select().single();
      } else {
        const row = { employee_id: r.id, period: ym, base: r.prorated, kpi: r.kpiConfirmed, deductions: r.deductions, total: r.total,
          status: status === 'save' ? 'draft' : status, details: Object.assign({}, r.details, { base_full: r.base, saved_by: HR.uid }) };
        res = await HR.db.from('hr_salary_records').upsert(row, { onConflict: 'employee_id,period' }).select().single();
      }
      if (res.error) throw res.error;
      recs[r.id] = res.data; r.rec = res.data;
      HR.audit('salary.' + status, 'hr_salary_records', res.data.id, { employee_id: r.id, period: ym, total: res.data.total, status: res.data.status });
      if (status === 'approved' || status === 'paid') {
        await HR.notify(r.id, 'salary', status === 'paid' ? T('n_paid', 'Зарплата выплачена') : T('n_appr', 'Зарплата утверждена'),
          `${ymLabel(ym)}: ${M(res.data.total)} (${T('t_base', 'базовая')} ${M(res.data.base)} + KPI ${M(res.data.kpi)} − ${T('t_ded', 'удержания')} ${M(res.data.deductions)})`, '#/salary');
      }
      return true;
    }

    async function bulk(btn, status) {
      const label = { save: T('save_calc', 'Сохранить расчёт'), approved: T('approve_all', 'Утвердить'), paid: T('paid_all', 'Выплачено') }[status];
      const target = rows.filter((r) => {
        const s = r.rec && r.rec.status;
        if (status === 'save') return !s || s === 'draft';
        if (status === 'approved') return s !== 'approved' && s !== 'paid';
        return s !== 'paid';
      });
      if (!target.length) { HR.ui.toast(T('nothing', 'Нет записей для изменения'), 'ok'); return; }
      if (!(await HR.ui.confirm(`${label}: ${target.length} ${T('emps', 'сотрудников')} · ${ymLabel(ym)}?`, { okText: label }))) return;
      btn.disabled = true;
      let n = 0;
      try { for (const r of target) { if (await saveOne(r, status)) n++; } HR.ui.toast(`${T('done', 'Готово')}: ${n}`, 'ok'); } catch (e) { toastErr(e); } finally { btn.disabled = false; draw(); }
    }

    function breakdownHtml(r) {
      const d = r.details || {};
      return `${kv(T('b_base', 'Базовая зарплата (оклад)'), M(r.base))}
        ${kv(T('b_days', 'Рабочих дней по графику / отработано'), `${r.workDays} / ${r.workedDays}`)}
        ${kv(d.formula === 'base_full' ? T('b_full', 'Базовая (полная)') : T('b_pror', 'Базовая пропорционально'), M(r.prorated))}
        ${kv(T('b_kpi', '+ Подтверждённые KPI'), M(r.kpiConfirmed))}
        ${(d.kpi_rewards || []).map((x) => `<div class="small muted" style="padding-left:12px">${E(x.title || 'KPI')} · ${M(x.amount)}</div>`).join('')}
        ${kv(T('b_ded', '− Одобренные удержания'), r.deductions ? '−' + M(r.deductions) : M(0))}
        ${(d.penalties || []).map((x) => `<div class="small muted" style="padding-left:12px">${E(HR.fmt.date(x.occurred_at))} · ${E(x.rule || x.type || '')} · ${M(x.amount)}</div>`).join('')}
        ${kv(T('b_total', '= Расчётная зарплата'), `<span style="font-size:18px">${M(r.total)}</span>`)}
        <div class="mt">${kv(T('b_kpip', 'KPI ожидает подтверждения (не входит в итог)'), `<span class="muted">${M(r.kpiPending)}</span>`)}</div>
        ${(d.kpi_pending || []).map((x) => `<div class="small muted" style="padding-left:12px">${E(x.title || 'KPI')} · ${M(x.amount)}</div>`).join('')}
        <div class="muted small mt">${E(d.formula_text || '')}</div>`;
    }

    function openRow(r) {
      const s = HR.ui.sheet(`<div class="page-title"><h2>${E(r.name)}</h2><div class="muted">${E(ymLabel(ym))} · ${salBadge(r.rec && r.rec.status)}</div></div>
        <div>${breakdownHtml(r)}</div>
        ${r.rec ? `<div class="muted small mt">${T('saved_v', 'Сохранено')}: ${M(r.rec.total)} · ${E(HR.fmt.dt(r.rec.created_at))}</div>` : ''}
        <div class="row wrap mt">
          <button class="btn" data-s="save" ${r.rec && r.rec.status !== 'draft' ? 'disabled' : ''}>${T('save_calc', 'Сохранить расчёт')}</button>
          <button class="btn" data-s="approved" ${r.rec && (r.rec.status === 'approved' || r.rec.status === 'paid') ? 'disabled' : ''}>${T('approve_all', 'Утвердить')}</button>
          <button class="btn primary" data-s="paid" ${r.rec && r.rec.status === 'paid' ? 'disabled' : ''}>${T('paid_all', 'Выплачено')}</button>
          <button class="btn right" data-go="1">${HR.icon('user')} ${T('profile', 'Профиль')}</button>
        </div>`);
      s.el.querySelector('[data-go]').onclick = () => { s.close(); HR.go('#/employees/' + r.id); };
      s.el.querySelectorAll('[data-s]').forEach((b) => {
        b.onclick = async () => {
          b.disabled = true;
          try { await saveOne(r, b.getAttribute('data-s')); HR.ui.toast(T('saved', 'Сохранено'), 'ok'); s.close(); draw(); } catch (e) { toastErr(e); b.disabled = false; }
        };
      });
    }

    load();
  }

  // =====================================================================
  // SALARY — employee (financial dashboard + my penalties)
  // =====================================================================
  async function renderSalaryEmployee(el) {
    let ym = HR.ym();
    const nameOf = (id) => (id === HR.uid ? T('me', 'Вы') : T('admin', 'Администратор'));
    el.innerHTML = HR.ui.title({
      eyebrow: 'MY SALARY', title: T('my_title', 'Моя зарплата'), sub: T('my_sub', 'Прозрачный расчёт: базовая + подтверждённые KPI − одобренные удержания'),
      actions: `<input class="inp" type="month" id="eYm" value="${E(ym)}" style="width:auto">`
    }) +
      `<div class="grid g3" id="eCards">${HR.ui.skeleton(3)}</div>
      <div class="grid g2 mt"><div class="card"><h3>${T('breakdown', 'Расчёт')}</h3><div id="eBreak">${HR.ui.skeleton(4)}</div></div>
      <div class="card"><h3>${T('cmp', 'Текущий и прошлый месяц')}</h3><div id="eCmp">${HR.ui.skeleton(3)}</div></div></div>
      <div class="card mt"><h3>${T('trend', 'Тренд за 6 месяцев')}</h3><div id="eTrend">${HR.ui.skeleton(3)}</div></div>
      <div class="card mt"><h3>${T('my_pen', 'Мои штрафы')}</h3><div id="ePen">${HR.ui.skeleton(3)}</div></div>
      <div class="card mt"><h3>${T('pay_hist', 'История выплат')}</h3><div id="eHist">${HR.ui.skeleton(3)}</div></div>`;
    el.querySelector('#eYm').onchange = (e) => { if (e.target.value) { ym = e.target.value; loadMain(); } };

    async function loadMain() {
      try {
        const formula = await getFormula();
        const prev = shiftYm(ym, -1);
        const [cur, pv] = await Promise.all([calcMany([HR.uid], ym, { formula }), calcMany([HR.uid], prev, { formula })]);
        const c = cur[HR.uid], p = pv[HR.uid];
        el.querySelector('#eCards').innerHTML =
          HR.ui.stat('Base Salary', M(c.prorated), formula === 'base_full' ? T('full', 'полный оклад') : `${c.workedDays}/${c.workDays} ${T('days', 'дней')} · ${T('oklad', 'оклад')} ${M(c.base)}`, 'info') +
          HR.ui.stat('Earned KPI Bonus', M(c.kpiConfirmed), T('confirmed', 'подтверждено'), 'ok') +
          HR.ui.stat('Pending KPI Bonus', M(c.kpiPending), T('not_in_total', 'ожидает, не входит в итог'), 'warn') +
          HR.ui.stat('Approved Deductions', c.deductions ? '−' + M(c.deductions) : M(0), T('only_appr', 'только одобренные'), 'bad') +
          HR.ui.stat('Estimated Total', M(c.total), ymLabel(ym), 'brand');
        const d = c.details;
        el.querySelector('#eBreak').innerHTML = `${kv(T('b_base', 'Оклад'), M(c.base))}${kv(T('b_days', 'Рабочих дней / отработано'), `${c.workDays} / ${c.workedDays}`)}${kv(formula === 'base_full' ? T('b_full', 'Базовая (полная)') : T('b_pror', 'Базовая пропорционально'), M(c.prorated))}${kv(T('b_kpi', '+ Подтверждённые KPI'), M(c.kpiConfirmed))}${d.kpi_rewards.map((x) => `<div class="small muted" style="padding-left:12px">${E(x.title || 'KPI')} · ${M(x.amount)}</div>`).join('')}${kv(T('b_ded', '− Одобренные удержания'), c.deductions ? '−' + M(c.deductions) : M(0))}${d.penalties.map((x) => `<div class="small muted" style="padding-left:12px">${E(HR.fmt.date(x.occurred_at))} · ${E(x.rule || x.type || '')} · ${M(x.amount)}</div>`).join('')}${kv(T('b_total', '= Расчётная зарплата'), `<span style="font-size:18px">${M(c.total)}</span>`)}<div class="muted small mt">${E(d.formula_text)}. ${T('no_disp', 'Спорные и непроверенные штрафы не удерживаются.')}</div>`;
        const delta = (a, b) => { const df = Math.round((a - b) * 100) / 100; return df === 0 ? HR.ui.badge('0', 'info') : HR.ui.badge((df > 0 ? '+' : '−') + M(Math.abs(df)), df > 0 ? 'ok' : 'bad'); };
        const line = (l, a, b) => `<div class="row" style="padding:6px 0;border-bottom:1px solid var(--line)"><span class="muted small" style="flex:1">${E(l)}</span><span class="small muted">${M(b)}</span><b style="min-width:90px;text-align:right">${M(a)}</b>${delta(a, b)}</div>`;
        el.querySelector('#eCmp').innerHTML = `<div class="row small muted"><span style="flex:1"></span><span>${E(ymLabel(prev))}</span><span style="min-width:90px;text-align:right">${E(ymLabel(ym))}</span><span style="min-width:60px"></span></div>` +
          line(T('base', 'Базовая'), c.prorated, p.prorated) + line('KPI', c.kpiConfirmed, p.kpiConfirmed) + line(T('t_ded', 'Удержания'), c.deductions, p.deductions) + line(T('t_total', 'Итого'), c.total, p.total) +
          `<div class="small muted mt">${T('worked', 'Отработано дней')}: ${p.workedDays} → ${c.workedDays}</div>`;
        // trend
        const months = []; for (let i = 5; i >= 0; i--) months.push(shiftYm(ym, -i));
        const res = await Promise.all(months.map((m) => (m === ym ? Promise.resolve(cur) : m === prev ? Promise.resolve(pv) : calcMany([HR.uid], m, { formula }))));
        HR.ui.chart.bar(el.querySelector('#eTrend'), { labels: months.map(ymLabel), series: [{ name: T('t_total', 'Итого'), values: res.map((r) => r[HR.uid].total) }, { name: 'KPI', values: res.map((r) => r[HR.uid].kpiConfirmed) }], height: 220, suffix: ' $' });
      } catch (e) { toastErr(e); el.querySelector('#eCards').innerHTML = HR.ui.empty(T('err', 'Ошибка загрузки'), E(e.message || e)); }
    }

    async function loadHist() {
      const r = await HR.db.from('hr_salary_records').select('*').eq('employee_id', HR.uid).order('period', { ascending: false });
      const box = el.querySelector('#eHist');
      if (r.error) { box.innerHTML = HR.ui.empty(T('err', 'Ошибка загрузки'), E(r.error.message)); return; }
      if (!r.data.length) { box.innerHTML = HR.ui.empty(T('no_pay', 'Выплат пока нет'), T('no_pay_t', 'Записи появятся после сохранения расчёта администратором')); return; }
      box.innerHTML = '<div class="list">' + r.data.map((x) => `<div class="it">${HR.icon('wallet')}<div class="m"><b>${E(ymLabel(x.period))}</b><span>${T('base', 'Базовая')} ${M(x.base)} + KPI ${M(x.kpi)} − ${M(x.deductions)}</span></div><div style="text-align:right"><b>${M(x.total)}</b><div class="mt">${salBadge(x.status)}</div></div></div>`).join('') + '</div>';
    }

    async function loadPen() {
      const box = el.querySelector('#ePen');
      const [r, regs] = await Promise.all([
        HR.db.from('hr_penalties').select('*').eq('employee_id', HR.uid).order('occurred_at', { ascending: false }).limit(200),
        HR.db.from('hr_regulations').select('id,title')
      ]);
      if (r.error) { box.innerHTML = HR.ui.empty(T('err', 'Ошибка загрузки'), E(r.error.message)); return; }
      const regT = {}; (regs.data || []).forEach((x) => { regT[x.id] = x.title; });
      if (!r.data.length) { box.innerHTML = HR.ui.empty(T('no_pen', 'Штрафов нет'), T('no_pen_t', 'Отличная дисциплина')); return; }
      box.innerHTML = '<div class="list">' + r.data.map((p) => `<div class="it" data-id="${E(p.id)}" style="cursor:pointer">${HR.icon('alert')}<div class="m"><b>${E(p.rule || p.type || '—')}</b><span>${E(HR.fmt.date(p.occurred_at))} ${E(HR.fmt.time(p.occurred_at))} · ${E(p.type || '')}${regT[p.regulation_id] ? ' · ' + E(regT[p.regulation_id]) : ''}</span></div><div style="text-align:right"><b>${M(p.amount)}</b><div class="mt">${stBadge(p.status)}</div></div></div>`).join('') + '</div>';
      const byId = {}; r.data.forEach((p) => { byId[p.id] = p; });
      box.querySelectorAll('[data-id]').forEach((n) => { n.onclick = () => openMine(byId[n.getAttribute('data-id')], regT); });
    }

    async function openMine(p, regT) {
      const canDispute = p.status === 'pending' || p.status === 'approved';
      const s = HR.ui.sheet(`<div class="page-title"><h2>${T('card', 'Карточка нарушения')}</h2><div>${stBadge(p.status)}</div></div>
        ${kv(T('f_date', 'Дата'), E(HR.fmt.date(p.occurred_at) + ' ' + HR.fmt.time(p.occurred_at)))}${kv(T('f_type', 'Тип нарушения'), E(p.type || '—'))}${kv(T('f_reg', 'Регламент'), E(regT[p.regulation_id] || '—'))}${kv(T('f_rule', 'Причина / правило'), E(p.rule || '—'))}${kv(T('f_amount', 'Сумма'), M(p.amount))}${p.decided_at ? kv(T('f_decided', 'Дата решения'), E(HR.fmt.dt(p.decided_at))) : ''}
        <div class="muted small mt">${p.status === 'approved' ? T('appr_note', 'Одобренный штраф учитывается в расчёте зарплаты за месяц нарушения.') : p.status === 'pending' ? T('pend_note', 'Штраф на рассмотрении и не удерживается из зарплаты.') : p.status === 'disputed' ? T('disp_note', 'Возражение отправлено. До решения администратора сумма не удерживается.') : T('nod_note', 'Сумма не удерживается.')}</div>
        <h3 class="mt">${T('evidence', 'Доказательства')}</h3><div id="mEv">${evidenceHtml((p.evidence || []).filter((x) => !(x && x.path && x.bucket !== 'hr-files')))}</div>
        <h3 class="mt">${T('history', 'История рассмотрения')}</h3><div id="mHist">${HR.ui.skeleton(2)}</div>
        <div class="row mt">${canDispute ? `<button class="btn primary" id="mDisp">${HR.icon('alert')} ${T('dispute', 'Отправить возражение')}</button>` : ''}<button class="btn right" id="mX">${T('close', 'Закрыть')}</button></div>`);
      s.el.querySelector('#mX').onclick = () => s.close();
      resolveEvidence(s.el.querySelector('#mEv')).catch(() => {});
      s.el.querySelector('#mHist').innerHTML = await reviewsHtml(p.id, nameOf);
      const d = s.el.querySelector('#mDisp');
      if (d) d.onclick = async () => {
        const reason = await HR.ui.prompt(T('dispute', 'Отправить возражение'), T('dispute_l', 'Опишите, почему вы не согласны'), '');
        if (!reason || !reason.trim()) return;
        d.disabled = true;
        const r = await HR.db.rpc('hr_dispute_penalty', { pid: p.id, reason: reason.trim() });
        if (r.error) { toastErr(r.error); d.disabled = false; return; }
        HR.audit('penalty.dispute', 'hr_penalties', p.id, { reason: reason.trim() });
        HR.ui.toast(T('disp_sent', 'Возражение отправлено администратору'), 'ok');
        s.close(); loadPen(); loadMain();
      };
    }

    loadMain(); loadPen(); loadHist();
  }

  // ---------- register ----------
  HR.register({ id: 'penalties', roles: ['admin'], render: (el, ctx) => renderPenalties(el, ctx) });
  HR.register({ id: 'salary', roles: ['admin', 'employee'], render: (el, ctx) => (ctx.isAdmin ? renderSalaryAdmin(el, ctx) : renderSalaryEmployee(el, ctx)) });
})();
