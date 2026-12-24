/* A7 · Overview (admin), My Dashboard (employee), Notifications, Reports — ALFAJR · HR DEPARTMENT */
(function () {
  'use strict';
  const HR = window.HR;
  const U = () => HR.ui;
  const esc = s => HR.esc(s);
  const t = (k, s) => HR.t('ov_' + k, s);
  const money = n => HR.fmt.money(n);
  const pct = p => HR.fmt.pct(p);
  const C = { b: '#6B4A35', gold: '#B08D57', ok: '#2E7D50', info: '#3A6EA5', bad: '#B5402F', warn: '#B7791F', grey: '#8C7F74' };

  /* ---------------- date helpers ---------------- */
  const TZ = (window.HR_CONFIG && window.HR_CONFIG.TZ) || 'Asia/Tashkent';
  const DF = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const tzDate = ts => (ts ? DF.format(new Date(ts)) : null);
  const iso0 = d => new Date(d + 'T00:00:00+05:00').toISOString();
  const iso1 = d => new Date(d + 'T23:59:59.999+05:00').toISOString();
  const addM = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; while (m < 1) { m += 12; y--; } while (m > 12) { m -= 12; y++; } return y + '-' + String(m).padStart(2, '0'); };
  const monthsIn = (a, b) => { const out = []; let m = a.slice(0, 7); const e = b.slice(0, 7); while (m <= e && out.length < 60) { out.push(m); m = addM(m, 1); } return out; };
  const daysIn = (a, b) => { const out = []; let d = a; while (d <= b && out.length < 800) { out.push(d); d = HR.addDays(d, 1); } return out; };
  const minD = (a, b) => (a < b ? a : b), maxD = (a, b) => (a > b ? a : b);
  const ddmm = d => d.slice(8, 10) + '.' + d.slice(5, 7);
  const MONTHS = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const mLabel = ym => MONTHS[+ym.slice(5, 7) - 1] + ' ' + ym.slice(2, 4);
  const WD = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
  const num = v => (v == null || v === '' || isNaN(+v) ? null : +v);
  const sum = (a, f) => a.reduce((s, x) => s + (+f(x) || 0), 0);
  const avg = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
  const r1 = v => Math.round(v * 10) / 10;

  /* ---------------- realtime channel bookkeeping ---------------- */
  let chans = [];
  function unsubAll() { chans.forEach(c => { try { HR.db.removeChannel(c); } catch (e) { /* ignore */ } }); chans = []; }
  function sub(name, filter, host, cb) {
    if (!HR.db || typeof HR.db.channel !== 'function') return;
    let timer = null;
    const c = HR.db.channel(name + '-' + Date.now()).on('postgres_changes', filter, p => {
      if (!host.isConnected) { unsubAll(); return; }
      clearTimeout(timer); timer = setTimeout(() => cb(p), 600);
    }).subscribe();
    chans.push(c);
  }
  window.addEventListener('hashchange', () => setTimeout(() => { if (chans.length && !document.querySelector('[data-a7-live]')) unsubAll(); }, 50));

  /* ---------------- data access ---------------- */
  async function fetchAll(build, cap = 20000) {
    const out = [];
    for (let i = 0; i < cap; i += 1000) {
      const { data, error } = await build().range(i, i + 999);
      if (error) throw error;
      out.push(...(data || []));
      if (!data || data.length < 1000) break;
    }
    return out;
  }
  const byEmp = (q, ids) => (ids == null ? q : ids.length === 1 ? q.eq('employee_id', ids[0]) : q.in('employee_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']));

  /* need: att, goals, prog, rew, sal, pen, tasks */
  async function loadData(from, to, ids, need) {
    const n = new Set(need || ['att', 'goals', 'prog', 'rew', 'sal', 'pen', 'tasks']);
    const out = { att: [], goals: [], prog: [], rew: [], sal: [], pen: [], tasks: [] };
    const jobs = [];
    if (n.has('att')) jobs.push(fetchAll(() => byEmp(HR.db.from('hr_attendance').select('id,employee_id,date,check_in,check_out,late_min,worked_min,status,method,distance_m,bio_verified,note').gte('date', from).lte('date', to), ids).order('date')).then(d => { out.att = d; }));
    if (n.has('goals') || n.has('prog')) jobs.push(fetchAll(() => byEmp(HR.db.from('hr_kpi_goals').select('*').lte('period_start', to).gte('period_end', from).neq('status', 'cancelled'), ids).order('period_start')).then(async d => {
      out.goals = d;
      if (n.has('prog') && d.length) {
        const s = d.reduce((m, g) => minD(m, g.period_start), d[0].period_start);
        const e = d.reduce((m, g) => maxD(m, g.period_end), d[0].period_end);
        const gids = new Set(d.map(g => g.id));
        const pr = await fetchAll(() => byEmp(HR.db.from('hr_kpi_progress').select('id,goal_id,employee_id,date,value').gte('date', s).lte('date', e), ids).order('date'));
        out.prog = pr.filter(p => gids.has(p.goal_id));
      }
    }));
    if (n.has('rew')) jobs.push(fetchAll(() => byEmp(HR.db.from('hr_kpi_rewards').select('*').or(`period.gte.${from.slice(0, 7)},created_at.gte.${iso0(from)}`), ids).order('created_at')).then(d => { out.rew = d.filter(r => rewYm(r) >= from.slice(0, 7) && rewYm(r) <= to.slice(0, 7)); }));
    if (n.has('sal')) jobs.push(fetchAll(() => byEmp(HR.db.from('hr_salary_records').select('*').gte('period', from.slice(0, 7)).lte('period', to.slice(0, 7)), ids).order('period')).then(d => { out.sal = d; }));
    if (n.has('pen')) jobs.push(fetchAll(() => byEmp(HR.db.from('hr_penalties').select('*').gte('occurred_at', iso0(from)).lte('occurred_at', iso1(to)), ids).order('occurred_at')).then(d => { out.pen = d; }));
    if (n.has('tasks')) jobs.push(fetchAll(() => byEmp(HR.db.from('hr_regulation_tasks').select('*').or(`and(due_date.gte.${from},due_date.lte.${to}),and(due_date.is.null,created_at.gte.${iso0(from)},created_at.lte.${iso1(to)})`), ids).order('created_at')).then(d => { out.tasks = d; }));
    await Promise.all(jobs);
    return out;
  }

  /* ---------------- calculations ---------------- */
  const rewYm = r => (r.period && /^\d{4}-\d{2}/.test(r.period) ? r.period.slice(0, 7) : (tzDate(r.created_at) || '').slice(0, 7));
  const taskDate = x => x.due_date || tzDate(x.created_at);
  const schedDays = p => (p && p.schedule && Array.isArray(p.schedule.days) ? p.schedule.days.map(Number) : [1, 2, 3, 4, 5, 6]);

  function goalKpi(g, prog, upto) {
    const today = HR.today();
    const end = minD(upto || today, today);
    const list = prog.filter(p => p.goal_id === g.id && p.date <= end);
    if (typeof HR.kpiCalc === 'function') {
      try {
        const r = HR.kpiCalc(g, list, end);
        if (r && typeof r.then !== 'function' && num(r.pct) != null) {
          const own = ownKpi(g, list, end);
          return { pct: +r.pct, fact: num(r.fact) ?? num(r.sum) ?? own.fact, expected: num(r.expected) ?? own.expected, behind: typeof r.behind === 'boolean' ? r.behind : own.behind, done: typeof r.done === 'boolean' ? r.done : +r.pct >= 100 };
        }
      } catch (e) { /* fall back */ }
    }
    return ownKpi(g, list, end);
  }
  function ownKpi(g, list, end) {
    const fact = sum(list, p => p.value), tg = +g.target || 0;
    const p = tg > 0 ? (fact / tg) * 100 : 0;
    const total = Math.max(1, HR.daysBetween(g.period_start, g.period_end) + 1);
    const el = Math.max(0, Math.min(total, HR.daysBetween(g.period_start, end) + 1));
    const expected = (el / total) * 100;
    return { pct: p, fact, expected, behind: p < 100 && p + 0.0001 < expected && g.status === 'active', done: p >= 100 };
  }
  /* avg KPI % (capped at 100 per goal) for goals overlapping [from,to] */
  function kpiAvg(goals, prog, from, to, empId) {
    const gs = goals.filter(g => (!empId || g.employee_id === empId) && g.period_start <= to && g.period_end >= from && g.status !== 'cancelled');
    if (!gs.length) return null;
    return avg(gs.map(g => Math.min(100, goalKpi(g, prog, to).pct)));
  }
  function compliance(tasks, empId) {
    const today = HR.today();
    const ts = tasks.filter(x => x.status !== 'cancelled' && (!empId || x.employee_id === empId));
    const done = ts.filter(x => x.status === 'done').length;
    const overdue = ts.filter(x => x.status === 'overdue' || (x.status === 'pending' && x.due_date && x.due_date < today)).length;
    return { total: ts.length, done, overdue, pending: ts.length - done - overdue, pct: ts.length ? (done / ts.length) * 100 : null };
  }
  function attStats(p, att, from, to) {
    const today = HR.today();
    const end = minD(to, today);
    const start = maxD(from, p.start_date || from);
    const days = schedDays(p);
    const recs = att.filter(a => a.employee_id === p.id && a.date >= from && a.date <= to);
    const excused = new Set(recs.filter(a => a.status === 'excused' || a.status === 'day_off').map(a => a.date));
    let sched = 0;
    if (start <= end) daysIn(start, end).forEach(d => { if (days.includes(HR.weekday(d)) && !excused.has(d)) sched++; });
    const present = recs.filter(a => a.check_in).length;
    const late = recs.filter(a => a.status === 'late' || (+a.late_min || 0) > 0).length;
    return { sched, present, late, lateMin: sum(recs, a => a.late_min), worked: sum(recs, a => workedMin(a)), absent: Math.max(0, sched - present), pct: sched ? Math.min(100, (present / sched) * 100) : null, recs };
  }
  const workedMin = a => (+a.worked_min || 0) || (a.check_in && !a.check_out && a.date === HR.today() ? Math.max(0, Math.floor((Date.now() - new Date(a.check_in)) / 60000)) : 0);

  function ownSalary(p, ym, d) {
    const base = +p.salary || 0;
    const rw = d.rew.filter(r => r.employee_id === p.id && rewYm(r) === ym);
    const kpiOk = sum(rw.filter(r => r.status === 'confirmed' || r.status === 'paid'), r => r.amount);
    const kpiPend = sum(rw.filter(r => r.status === 'earned'), r => r.amount);
    const ded = sum(d.pen.filter(x => x.employee_id === p.id && x.status === 'approved' && (tzDate(x.occurred_at) || '').slice(0, 7) === ym), x => x.amount);
    const rec = d.sal.find(s => s.employee_id === p.id && s.period === ym);
    return { base, kpi: kpiOk, pending: kpiPend, deductions: ded, total: base + kpiOk - ded, record: rec || null, source: 'own' };
  }
  async function salaryOf(p, ym, d, pre) {
    const own = ownSalary(p, ym, d);
    if (typeof HR.salaryCalc === 'function') {
      try {
        const r = pre && pre[p.id] ? pre[p.id] : await HR.salaryCalc(p.id, ym);
        const tot = r && (num(r.total) ?? num(r.estimated) ?? num(r.net));
        if (tot != null) return { base: num(r.base) ?? own.base, kpi: num(r.kpi) ?? num(r.kpiConfirmed) ?? own.kpi, pending: num(r.kpiPending) ?? num(r.pending) ?? own.pending, deductions: num(r.deductions) ?? own.deductions, total: tot, record: own.record, source: 'module' };
      } catch (e) { /* fall back */ }
    }
    return own;
  }

  /* bucket days for trend charts */
  function buckets(from, to) {
    const ds = daysIn(from, to);
    if (ds.length <= 35) return { mode: 'day', keys: ds, key: d => d, label: ddmm };
    if (ds.length <= 120) {
      const wk = d => HR.addDays(d, 1 - HR.weekday(d));
      const keys = [...new Set(ds.map(wk))];
      return { mode: 'week', keys, key: wk, label: ddmm };
    }
    const keys = monthsIn(from, to);
    return { mode: 'month', keys, key: d => d.slice(0, 7), label: mLabel };
  }
  const bucketNote = m => (m === 'day' ? t('by_day', 'по дням') : m === 'week' ? t('by_week', 'по неделям (сумма)') : t('by_month', 'по месяцам (сумма)'));

  const ST = { present: ['Вовремя', 'ok'], late: ['Опоздание', 'warn'], absent: ['Отсутствие', 'bad'], excused: ['Уважительная', 'info'], day_off: ['Выходной', ''] };
  const stBadge = s => U().badge(t('st_' + s, (ST[s] || [s || '—'])[0]), (ST[s] || [])[1]);
  const PEN = { pending: ['На рассмотрении', 'warn'], approved: ['Одобрен', 'bad'], rejected: ['Отклонён', 'ok'], cancelled: ['Отменён', ''], disputed: ['Оспорен', 'info'] };
  const REW = { earned: ['Ожидает подтверждения', 'warn'], confirmed: ['Подтверждён', 'ok'], paid: ['Выплачен', 'brand'], rejected: ['Отклонён', 'bad'] };
  const TASK = { pending: ['В работе', 'warn'], done: ['Выполнено', 'ok'], overdue: ['Просрочено', 'bad'], cancelled: ['Отменено', ''] };
  const SAL = { draft: ['Черновик', ''], approved: ['Утверждено', 'info'], paid: ['Выплачено', 'ok'] };
  const lbl = (m, k) => t('s_' + k, (m[k] || [k || '—'])[0]);
  const bdg = (m, k) => U().badge(lbl(m, k), (m[k] || [])[1]);

  const errCard = e => U().card(U().empty(t('err', 'Ошибка загрузки'), esc(e && e.message || e), `<button class="btn" onclick="HR.refresh()">${t('retry', 'Повторить')}</button>`));
  const delta = (a, b, suf = '%', inv = false) => {
    if (a == null || b == null) return U().badge(t('nodata', 'нет данных'), '');
    const d = r1(b - a); const good = inv ? d < 0 : d > 0;
    return U().badge((d > 0 ? '+' : '') + d + suf, d === 0 ? '' : good ? 'ok' : 'bad');
  };

  /* ======================================================================
     EMPLOYEE DASHBOARD
     ====================================================================== */
  async function renderDashboard(el) {
    unsubAll();
    const me = HR.me, uid = HR.uid, today = HR.today(), ym = HR.ym(), prevYm = addM(ym, -1);
    const nl = HR.nowLocal();
    const hi = nl.minutes < 300 ? t('gn', 'Доброй ночи') : nl.minutes < 720 ? t('gm', 'Доброе утро') : nl.minutes < 1080 ? t('gd', 'Добрый день') : t('ge', 'Добрый вечер');
    el.innerHTML = U().title({ eyebrow: 'MY DASHBOARD', title: `${hi}, ${me.first_name || HR.name(me)}`, sub: `${t('wd' + nl.weekday, WD[nl.weekday - 1])}, ${HR.fmt.date(today)}` }) + U().skeleton(6);
    let d, notif, ownTasks;
    try {
      const from = HR.monthRange(prevYm).from;
      [d, notif, ownTasks] = await Promise.all([
        loadData(from, HR.monthRange(ym).to, [uid]),
        HR.db.from('hr_notifications').select('*').eq('user_id', uid).order('created_at', { ascending: false }).limit(5).then(r => { if (r.error) throw r.error; return r.data; }),
        fetchAll(() => HR.db.from('hr_regulation_tasks').select('*').eq('employee_id', uid).in('status', ['pending', 'overdue']).order('due_date', { ascending: true, nullsFirst: false }))
      ]);
    } catch (e) { HR.ui.toast(e.message, 'bad'); el.innerHTML = U().title({ eyebrow: 'MY DASHBOARD', title: hi }) + errCard(e); return; }

    const tRec = d.att.find(a => a.date === today);
    const mr = HR.monthRange(ym), pr = HR.monthRange(prevYm);
    const kNow = kpiAvg(d.goals, d.prog, mr.from, today, uid);
    const kPrev = kpiAvg(d.goals, d.prog, pr.from, pr.to, uid);
    const curGoals = d.goals.filter(g => g.period_start <= mr.to && g.period_end >= mr.from).map(g => ({ g, k: goalKpi(g, d.prog, today) }));
    let ksum = null;
    if (typeof HR.kpiSummary === 'function') { try { ksum = await HR.kpiSummary(uid, ym); } catch (e) { ksum = null; } }
    const kpiPctShown = ksum && num(ksum.pct) != null ? +ksum.pct : kNow;
    let rsum = null;
    if (typeof HR.regSummary === 'function') { try { rsum = await HR.regSummary(uid); } catch (e) { rsum = null; } }
    const tasksToday = ownTasks.filter(x => !x.due_date || x.due_date <= today);
    const doneToday = d.tasks.filter(x => x.status === 'done' && tzDate(x.done_at) === today).length;
    const overdue = ownTasks.filter(x => x.status === 'overdue' || (x.due_date && x.due_date < today)).length;
    const sal = await salaryOf(me, ym, d);
    const potential = sum(curGoals.filter(x => x.g.status === 'active' && !x.k.done && !d.rew.some(r => r.goal_id === x.g.id)), x => x.g.reward);

    const attTone = !tRec ? 'warn' : tRec.status === 'late' ? 'warn' : tRec.check_out ? 'info' : 'ok';
    const attTxt = !tRec ? t('noin', 'Приход не отмечен') : tRec.check_out ? t('dayend', 'День завершён') : tRec.check_in ? t('atwork', 'На работе') : lbl(ST, tRec.status);
    const regTxt = rsum && rsum.text ? String(rsum.text) : `${tasksToday.length} ${t('tasks_open', 'открытых задач')}${overdue ? ' · ' + overdue + ' ' + t('overdue_s', 'просрочено') : ''}`;

    el.innerHTML = U().title({ eyebrow: 'MY DASHBOARD', title: `${hi}, ${me.first_name || HR.name(me)}`, sub: `${t('wd' + nl.weekday, WD[nl.weekday - 1])}, ${HR.fmt.date(today)}${me.position ? ' · ' + me.position : ''}` }) +
      `<div class="grid g2"><div id="a7att">${U().card(`<div class="row"><div class="m" style="flex:1"><b>${esc(attTxt)}</b><div class="small muted">${tRec && tRec.check_in ? t('since', 'Приход') + ' ' + HR.fmt.time(tRec.check_in) : t('mark_hint', 'Отметьте приход в разделе посещаемости')}</div></div>${U().badge(attTxt, attTone)}</div><a class="btn primary block mt" href="#/attendance">${HR.icon('clock', 18)} ${t('to_att', 'Открыть посещаемость')}</a>`, { title: t('att', 'Посещаемость сегодня') })}</div>` +
      U().card(`<div class="grid g2" style="gap:10px"><div><div class="small muted">${t('in', 'Приход')}</div><div style="font-size:24px;font-weight:700">${tRec && tRec.check_in ? HR.fmt.time(tRec.check_in) : '—'}</div>${tRec ? stBadge(tRec.status) : ''}</div><div><div class="small muted">${t('out', 'Уход')}</div><div style="font-size:24px;font-weight:700">${tRec && tRec.check_out ? HR.fmt.time(tRec.check_out) : '—'}</div>${tRec && (tRec.check_out || tRec.check_in) ? `<span class="small muted">${t('worked', 'Отработано')}: ${HR.fmt.min(workedMin(tRec))}</span>` : ''}</div></div>${tRec && tRec.late_min > 0 ? `<div class="small mt" style="color:var(--warn)">${t('late_by', 'Опоздание')}: ${HR.fmt.min(tRec.late_min)}</div>` : ''}`, { title: t('times', 'Время прихода и ухода') }) + `</div>` +
      `<div class="grid g4 mt">${U().stat(t('kpi_st', 'Статус KPI'), pct(kpiPctShown), curGoals.length ? `${curGoals.filter(x => x.k.done).length}/${curGoals.length} ${t('goals_done', 'целей выполнено')}` : t('no_goals', 'Нет целей'), curGoals.some(x => x.k.behind) ? 'warn' : curGoals.length ? 'ok' : '')}` +
      U().stat(t('reg_st', 'Регламент'), `${doneToday}<span class="small muted"> / ${tasksToday.length + doneToday}</span>`, regTxt, overdue ? 'bad' : 'ok') +
      U().stat(t('est_sal', 'Расчётная зарплата'), money(sal.total), sal.source === 'module' ? t('sal_mod', 'по модулю зарплаты') : t('sal_own', 'оклад + подтв. KPI − удержания'), 'brand') +
      U().stat(t('lates_m', 'Опозданий в месяце'), String(d.att.filter(a => a.date >= mr.from && (a.status === 'late' || a.late_min > 0)).length), `${d.att.filter(a => a.date >= mr.from && a.check_in).length} ${t('days_present', 'дней присутствия')}`) + `</div>` +

      `<div class="card mt"><h3>${HR.icon('wallet', 18)} ${t('fin', 'Финансы')} · ${esc(mLabel(ym))}<span class="r"><a class="small" href="#/salary">${t('more_l', 'Подробнее')}</a></span></h3><div class="grid g4" style="gap:10px">` +
      finTile(t('base', 'Base Salary · оклад'), money(sal.base), '') +
      finTile(t('kpi_earned', 'Earned KPI Bonus · подтверждён'), money(sal.kpi), 'ok') +
      finTile(t('kpi_pending', 'Pending KPI Bonus · ожидает'), money(sal.pending), 'warn') +
      finTile(t('ded', 'Approved Deductions · удержания'), money(sal.deductions), 'bad') +
      finTile(t('est_total', 'Estimated Total · итого'), money(sal.total), 'brand') +
      `</div><div class="small muted mt">${t('potential', 'Потенциальный бонус по активным целям (не начислен)')}: <b>${money(potential)}</b>${sal.record ? ' · ' + t('rec', 'Ведомость') + ': ' + money(sal.record.total) + ' ' + bdg(SAL, sal.record.status) : ''}</div></div>` +

      `<div class="grid g2 mt">` +
      U().card(curGoals.length ? `<div class="list">${curGoals.slice(0, 6).map(({ g, k }) => `<div class="it"><div class="m"><b>${esc(g.title)}</b><span>${r1(k.fact)} / ${esc(g.target)} ${esc(g.unit || '')} · ${t('reward', 'бонус')} ${money(g.reward)}</span>${U().prog(k.pct, k.done ? C.ok : k.behind ? C.warn : C.b)}</div>${U().badge(pct(k.pct), k.done ? 'ok' : k.behind ? 'warn' : 'brand')}</div>`).join('')}</div>` : U().empty(t('no_goals_m', 'Целей KPI на этот месяц нет'), ''), { title: t('kpi_m', 'KPI этого месяца'), right: '<a class="small" href="#/kpi">' + t('all', 'Все') + '</a>' }) +
      U().card(ownTasks.length ? `<div class="list">${ownTasks.slice(0, 6).map(x => `<div class="it"><div class="m"><b>${esc(x.title)}</b><span>${x.due_date ? t('due', 'Срок') + ': ' + HR.fmt.date(x.due_date) : esc(x.frequency || '')}${x.target > 1 ? ' · ' + (x.done_count || 0) + '/' + x.target : ''}</span></div>${bdg(TASK, x.status === 'pending' && x.due_date && x.due_date < today ? 'overdue' : x.status)}</div>`).join('')}</div>` : U().empty(t('no_tasks', 'Открытых задач нет'), ''), { title: t('tasks', 'Рабочие задачи'), right: '<a class="small" href="#/regulations">' + t('all', 'Все') + '</a>' }) +
      `</div>` +
      U().card(`<div data-nl>${notif.length ? `<div class="list">${notif.map(nRow).join('')}</div>` : U().empty(t('no_notif', 'Уведомлений пока нет'), '')}</div>`, { title: t('notif', 'Уведомления'), right: '<a class="small" href="#/notifications">' + t('all', 'Все') + '</a>', cls: 'mt' }) +

      `<div class="card mt"><h3>${HR.icon('trend', 18)} Your Performance</h3>${perfBlock(kPrev, kNow)}</div>` +
      `<div class="card mt" data-a7-an><h3>${t('analytics', 'Аналитика')}</h3><div class="tbar">${U().period('30d')}</div><div data-an>${U().skeleton(3)}</div></div>`;

    const card = el.querySelector('#a7att');
    if (typeof HR.attendanceCard === 'function') { const fb = card.innerHTML; try { card.innerHTML = ''; await HR.attendanceCard(card); if (!card.innerHTML.trim()) card.innerHTML = fb; } catch (e) { console.warn(e); card.innerHTML = fb; } }
    const nl2 = el.querySelector('[data-nl]');
    const redrawN = () => { nl2.innerHTML = `<div class="list">${notif.map(nRow).join('')}</div>`; bindNotifRows(nl2, notif, redrawN); };
    if (notif.length) bindNotifRows(nl2, notif, redrawN);
    const an = el.querySelector('[data-a7-an]');
    let tok = 0;
    const load = async rg => {
      const my = ++tok; const box = an.querySelector('[data-an]'); box.innerHTML = U().skeleton(3);
      try {
        const dd = await loadData(minD(rg.from, HR.monthRange(rg.from.slice(0, 7)).from), rg.to, [uid], ['att', 'goals', 'prog', 'sal', 'tasks', 'rew']);
        if (my !== tok) return;
        empAnalytics(box, dd, rg);
      } catch (e) { if (my === tok) box.innerHTML = U().empty(t('err', 'Ошибка загрузки'), esc(e.message)); }
    };
    U().bindPeriod(an, load);
    load(U().periodRange('30d'));
  }
  const finTile = (l, v, tone) => `<div style="padding:12px;border-radius:14px;background:var(--s2);border:1px solid var(--line)"><div class="small muted">${esc(l)}</div><div style="font-size:21px;font-weight:700;margin-top:2px;${tone ? 'color:var(--' + (tone === 'brand' ? 'b' : tone) + ')' : ''}">${v}</div></div>`;
  function perfBlock(prev, now) {
    if (prev == null && now == null) return U().empty(t('perf_nd', 'Недостаточно данных'), t('perf_nd2', 'Нет целей KPI ни в прошлом, ни в текущем месяце.'));
    const d = prev != null && now != null ? Math.round(now - prev) : null;
    return `<div class="grid g3" style="gap:10px"><div><div class="small muted">${t('prev_m', 'Прошлый месяц')}</div><div style="font-size:30px;font-weight:700">${prev == null ? '—' : pct(prev)}</div></div><div><div class="small muted">${t('cur_m', 'Текущий месяц')}</div><div style="font-size:30px;font-weight:700">${now == null ? '—' : pct(now)}</div></div><div><div class="small muted">${t('change', 'Изменение')}</div><div style="font-size:22px;font-weight:700;color:var(--${d == null ? 't3' : d >= 0 ? 'ok' : 'bad'})">${d == null ? t('perf_nd', 'Недостаточно данных') : (d > 0 ? '+' : '') + d + '% ' + (d >= 0 ? 'improvement' : 'decline')}</div></div></div><div class="small muted mt">${t('perf_note', 'Performance = средний % выполнения целей KPI за месяц (каждая цель не более 100%).')}</div>`;
  }
  function empAnalytics(box, d, rg) {
    const from = rg.from, to = rg.to, uid = HR.uid;
    const att = d.att.filter(a => a.date >= from && a.date <= to);
    const st = attStats(HR.me, d.att, from, to);
    const tasks = d.tasks.filter(x => taskDate(x) >= from && taskDate(x) <= to);
    const cp = compliance(tasks, uid);
    const rw = d.rew.filter(r => rewYm(r) >= from.slice(0, 7));
    const b = buckets(from, to);
    const hrs = {}; att.forEach(a => { const k = b.key(a.date); hrs[k] = (hrs[k] || 0) + workedMin(a) / 60; });
    const months = monthsIn(from, to);
    const kv = months.map(m => { const r = HR.monthRange(m); const v = kpiAvg(d.goals, d.prog, r.from, minD(r.to, to), uid); return v == null ? 0 : Math.round(v); });
    const salRecs = d.sal.filter(s => months.includes(s.period));
    box.innerHTML = `<div class="grid g4" style="gap:10px">` +
      finTile(t('att_pct', 'Посещаемость'), st.pct == null ? '—' : pct(st.pct), '') +
      finTile(t('lates', 'Опоздания'), String(st.late), st.late ? 'warn' : '') +
      finTile(t('tasks_done', 'Задач выполнено'), `${cp.done} / ${cp.total}`, 'ok') +
      finTile(t('hours', 'Отработано'), HR.fmt.min(st.worked), '') +
      finTile(t('kpi_bonus', 'KPI-бонусы подтв.'), money(sum(rw.filter(r => r.status === 'confirmed' || r.status === 'paid'), r => r.amount)), 'ok') +
      finTile(t('kpi_bonus_p', 'KPI-бонусы ожидают'), money(sum(rw.filter(r => r.status === 'earned'), r => r.amount)), 'warn') +
      `</div><div class="grid g2 mt"><div><b class="small">${t('ch_hours', 'Отработанные часы')} · ${bucketNote(b.mode)}</b><div data-c1></div></div><div><b class="small">${t('ch_kpi', 'KPI по месяцам')}</b><div data-c2></div></div><div><b class="small">${t('ch_sal', 'Зарплата по месяцам (ведомости)')}</b><div data-c3></div></div><div><b class="small">${t('pay_hist', 'История выплат')}</b><div data-c4></div></div></div>`;
    if (att.length) U().chart.bar(box.querySelector('[data-c1]'), { labels: b.keys.map(b.label), series: [{ name: t('hours_s', 'Часы'), values: b.keys.map(k => r1(hrs[k] || 0)), color: C.b }], suffix: '' });
    else box.querySelector('[data-c1]').innerHTML = U().empty(t('no_att', 'Нет отметок за период'), '');
    if (d.goals.length) U().chart.line(box.querySelector('[data-c2]'), { labels: months.map(mLabel), series: [{ name: 'KPI', values: kv, color: C.gold }], suffix: '%' });
    else box.querySelector('[data-c2]').innerHTML = U().empty(t('no_goals_p', 'Нет целей KPI за период'), '');
    if (salRecs.length) U().chart.bar(box.querySelector('[data-c3]'), { labels: months.map(mLabel), series: [{ name: t('total', 'Итого'), values: months.map(m => sum(salRecs.filter(s => s.period === m), s => s.total)), color: C.ok }] });
    else box.querySelector('[data-c3]').innerHTML = U().empty(t('no_sal', 'Ведомостей за период нет'), t('no_sal2', 'Появятся после расчёта зарплаты администратором.'));
    const ph = d.sal.slice().sort((a, b2) => (a.period < b2.period ? 1 : -1)).slice(0, 6);
    box.querySelector('[data-c4]').innerHTML = ph.length ? `<div class="list">${ph.map(s => `<div class="it"><div class="m"><b>${esc(mLabel(s.period))}</b><span>${t('base_s', 'оклад')} ${money(s.base)} · KPI ${money(s.kpi)} · ${t('ded_s', 'удерж.')} ${money(s.deductions)}</span></div><b>${money(s.total)}</b>${bdg(SAL, s.status)}</div>`).join('')}</div>` : U().empty(t('no_pay', 'Выплат за период нет'), '');
  }

  /* ======================================================================
     ADMIN OVERVIEW
     ====================================================================== */
  async function renderOverview(el) {
    unsubAll();
    const today = HR.today(), ym = HR.ym(), prevYm = addM(ym, -1);
    el.innerHTML = U().title({ eyebrow: 'OVERVIEW', title: t('ov_title', 'Обзор компании'), sub: HR.fmt.date(today), actions: `<button class="btn sm" data-rf>${HR.icon('refresh', 16)} ${t('refresh', 'Обновить')}</button><a class="btn sm primary" href="#/reports">${HR.icon('file', 16)} ${t('reports', 'Отчёты')}</a>` }) + `<div data-a7-live>${U().skeleton(8)}</div>`;
    el.querySelector('[data-rf]').onclick = () => HR.refresh();
    const host = el.querySelector('[data-a7-live]');
    const S = {};
    try {
      const [dir, depts, d, camPend, penPend] = await Promise.all([
        HR.dir(), HR.depts().catch(() => []),
        loadData(HR.monthRange(prevYm).from, HR.monthRange(ym).to, null),
        HR.db.from('hr_camera_events').select('id', { count: 'exact', head: true }).eq('status', 'pending').then(r => { if (r.error) throw r.error; return r.count || 0; }),
        HR.db.from('hr_penalties').select('id,status', { count: 'exact' }).in('status', ['pending', 'disputed']).limit(1000).then(r => { if (r.error) throw r.error; return r.data || []; })
      ]);
      Object.assign(S, { dir, depts, d, camPend, penPend });
    } catch (e) { HR.ui.toast(e.message, 'bad'); host.innerHTML = errCard(e); return; }
    S.staff = S.dir.filter(p => (p.role || 'employee') === 'employee');
    S.active = S.staff.filter(p => p.status === 'active');
    S.deptName = id => (S.depts.find(x => x.id === id) || {}).name || '—';
    S.sal = {};
    let pre = null; if (typeof HR.salaryCalcMany === 'function') { try { pre = await HR.salaryCalcMany(S.active.map(p => p.id), ym); } catch (e) { pre = null; } }
    await Promise.all(S.active.map(async p => { S.sal[p.id] = await salaryOf(p, ym, S.d, pre); }));

    host.innerHTML = `<div data-stats></div>
      <div class="grid g2 mt">${U().card(`<div data-live></div>`, { title: t('in_office', 'Сейчас в офисе'), right: U().badge('LIVE', 'ok') })}${U().card(`<div data-mc></div>`, { title: t('mcomp', 'Сравнение месяцев') + ' · ' + mLabel(prevYm) + ' → ' + mLabel(ym) })}</div>
      <div class="card mt" data-pan><h3>${t('analytics', 'Аналитика')}<span class="r small muted">${t('per_hint', 'период для графиков и таблицы')}</span></h3><div class="tbar">${U().period('30d')}</div><div data-an>${U().skeleton(4)}</div></div>`;
    drawStats(host, S);
    drawLive(host, S);
    drawMonthly(host, S);

    const pan = host.querySelector('[data-pan]');
    let tok = 0;
    const load = async rg => {
      const my = ++tok; const box = pan.querySelector('[data-an]'); box.innerHTML = U().skeleton(4);
      try {
        const pd = await loadData(rg.from, rg.to, null);
        if (my !== tok) return;
        drawAnalytics(box, S, pd, rg);
      } catch (e) { if (my === tok) { box.innerHTML = U().empty(t('err', 'Ошибка загрузки'), esc(e.message)); } }
    };
    U().bindPeriod(pan, load);
    load(U().periodRange('30d'));

    sub('a7-att', { event: '*', schema: 'public', table: 'hr_attendance' }, host, async () => {
      const { data, error } = await HR.db.from('hr_attendance').select('id,employee_id,date,check_in,check_out,late_min,worked_min,status,method,distance_m,bio_verified,note').eq('date', HR.today());
      if (error || !host.isConnected) return;
      S.d.att = S.d.att.filter(a => a.date !== HR.today()).concat(data || []);
      drawStats(host, S); drawLive(host, S);
    });
  }

  function todayInfo(S) {
    const today = HR.today(), wd = HR.weekday(today);
    const recs = S.d.att.filter(a => a.date === today);
    const rec = id => recs.find(a => a.employee_id === id);
    const sched = S.active.filter(p => schedDays(p).includes(wd) && (!p.start_date || p.start_date <= today));
    const atWork = recs.filter(a => a.check_in && !a.check_out);
    const late = recs.filter(a => a.status === 'late' || a.late_min > 0);
    const absent = sched.filter(p => { const r = rec(p.id); return !r || (!r.check_in && r.status !== 'excused' && r.status !== 'day_off'); });
    return { recs, rec, sched, atWork, late, absent };
  }

  function kpiBreakdown(S, ks, mode) {
    const by = {};
    ks.forEach(x => { (by[x.g.employee_id] = by[x.g.employee_id] || []).push(x); });
    let rows = Object.keys(by).map(id => { const p = S.active.find(q => q.id === id) || { id }; const L = by[id]; return { p, L, done: L.filter(x => x.k.done).length, behind: L.filter(x => x.k.behind).length, pct: avg(L.map(x => Math.min(100, x.k.pct))) }; });
    if (mode === 'behind') rows = rows.filter(r => r.behind > 0);
    rows.sort((a, b) => (b.done / b.L.length) - (a.done / a.L.length) || b.pct - a.pct);
    const noGoals = mode === 'all' ? S.active.filter(p => !by[p.id]) : [];
    const html = `<h2>${mode === 'behind' ? 'Отстают от KPI' : 'KPI компании по сотрудникам'}</h2><p class="muted small">Месяц: ${esc(HR.ym())} · нажмите на сотрудника, чтобы увидеть его цели</p>` +
      (rows.length ? `<div class="list">${rows.map((r, i) => `<div class="it" style="flex-wrap:wrap;cursor:pointer" data-i="${i}">${U().av(r.p)}<div class="m"><b>${esc(HR.name(r.p))}</b><span>Выполнено <b style="display:inline;color:var(--ok)">${r.done}</b> из ${r.L.length} · не выполнено <b style="display:inline;color:var(--bad)">${r.L.length - r.done}</b>${r.behind ? ` · отстают ${r.behind}` : ''}</span>${U().prog(r.pct, r.behind ? 'var(--warn)' : r.done === r.L.length ? 'var(--ok)' : '')}</div>${U().badge(pct(r.pct), r.done === r.L.length ? 'ok' : r.behind ? 'warn' : 'brand')}<div data-g="${i}" class="hide" style="flex-basis:100%;padding:8px 0 0 50px">${r.L.map(({ g, k }) => `<div class="row small" style="padding:5px 0;border-top:1px dashed var(--line)"><span style="flex:1">${esc(g.title)}</span><span class="muted">${r1(k.fact)} / ${esc(g.target)} ${esc(g.unit || '')}</span>${U().badge(k.done ? 'Выполнено' : k.behind ? 'Отстаёт' : 'В процессе', k.done ? 'ok' : k.behind ? 'warn' : 'brand')}</div>`).join('')}<a class="small" href="#/employees/${esc(r.p.id)}">Открыть профиль →</a></div></div>`).join('')}</div>` : U().empty(mode === 'behind' ? 'Никто не отстаёт' : 'Целей KPI в этом месяце нет', '')) +
      (noGoals.length ? `<p class="small muted mt">Без KPI в этом месяце: ${noGoals.map(p => esc(HR.name(p))).join(', ')}</p>` : '') +
      `<div class="acts"><a class="btn" href="#/kpi">Открыть KPI Performance</a></div>`;
    const sh = U().sheet(html);
    sh.el.querySelectorAll('[data-i]').forEach(it => it.addEventListener('click', e => { if (e.target.closest('a')) { sh.close(); return; } sh.el.querySelector(`[data-g="${it.dataset.i}"]`).classList.toggle('hide'); }));
    sh.el.querySelectorAll('a[href^="#/"]').forEach(a => a.addEventListener('click', () => sh.close()));
  }
  function drawStats(host, S) {
    const box = host.querySelector('[data-stats]'); if (!box) return;
    const today = HR.today(), ym = HR.ym(), mr = HR.monthRange(ym);
    const ti = todayInfo(S);
    const goals = S.d.goals.filter(g => g.period_start <= mr.to && g.period_end >= mr.from && S.active.some(p => p.id === g.employee_id));
    const ks = goals.map(g => ({ g, k: goalKpi(g, S.d.prog, today) }));
    const kAll = ks.length ? avg(ks.map(x => Math.min(100, x.k.pct))) : null;
    const behind = new Set(ks.filter(x => x.k.behind).map(x => x.g.employee_id));
    box.onclick = e => { const k = e.target.closest('[data-kbd]'); if (k) kpiBreakdown(S, ks, k.dataset.kbd); };
    const rw = S.d.rew.filter(r => rewYm(r) === ym);
    const rwOk = sum(rw.filter(r => r.status === 'confirmed' || r.status === 'paid'), r => r.amount);
    const rwPend = sum(rw.filter(r => r.status === 'earned'), r => r.amount);
    const payroll = sum(S.active, p => (S.sal[p.id] || {}).total);
    const fromModule = S.active.length && S.active.every(p => (S.sal[p.id] || {}).source === 'module');
    const penPending = S.penPend.filter(p => p.status === 'pending').length, penDisp = S.penPend.filter(p => p.status === 'disputed').length;
    const cp = compliance(S.d.tasks.filter(x => taskDate(x) >= mr.from && taskDate(x) <= mr.to && S.active.some(p => p.id === x.employee_id)));
    box.innerHTML = `<div class="grid g4">` +
      U().stat(t('k_emp', 'Сотрудники'), String(S.active.length), `${S.staff.length - S.active.length} ${t('disabled', 'отключено')}`) +
      U().stat(t('k_atwork', 'На работе сейчас'), String(ti.atWork.length), `${ti.recs.filter(a => a.check_in).length} ${t('came', 'отметились сегодня')}`, 'ok') +
      U().stat(t('k_late', 'Опоздали сегодня'), String(ti.late.length), ti.late.length ? HR.fmt.min(sum(ti.late, a => a.late_min)) + ' ' + t('total_s', 'всего') : t('none', 'нет'), ti.late.length ? 'warn' : 'ok') +
      U().stat(t('k_abs', 'Отсутствуют'), String(ti.absent.length), `${t('of_sched', 'из')} ${ti.sched.length} ${t('sched_today', 'по графику, без прихода')}`, ti.absent.length ? 'bad' : 'ok') +
      '<div data-kbd="all" style="cursor:pointer" title="Подробнее">' + U().stat(t('k_kpi', 'KPI компании'), pct(kAll), ks.length ? `${ks.length} ${t('goals_m', 'целей в месяце')}` : t('no_goals', 'Нет целей'), 'brand') + '</div>' +
      '<div data-kbd="behind" style="cursor:pointer" title="Подробнее">' + U().stat(t('k_behind', 'Отстают от KPI'), String(behind.size), t('behind_note', 'ниже плана по темпу'), behind.size ? 'warn' : 'ok') + '</div>' +
      U().stat(t('k_bonus', 'KPI-бонусы (подтв.)'), money(rwOk), `${t('pending_s', 'ожидают')}: ${money(rwPend)}`, 'ok') +
      U().stat(t('k_payroll', 'Расчётный ФОТ'), money(payroll), fromModule ? t('sal_mod', 'по модулю зарплаты') : t('payroll_note', 'оклады + подтв. KPI − удержания'), 'brand') +
      U().stat(t('k_viol', 'Потенциальные нарушения'), String(S.camPend + penPending), `${t('cam', 'камеры')}: ${S.camPend} · ${t('pen', 'штрафы')}: ${penPending}`, S.camPend + penPending ? 'warn' : 'ok') +
      U().stat(t('k_penrev', 'Штрафы на рассмотрении'), String(penPending + penDisp), `${t('disputed', 'оспорено')}: ${penDisp}`, penPending + penDisp ? 'warn' : 'ok') +
      U().stat(t('k_reg', 'Выполнение регламентов'), pct(cp.pct), cp.total ? `${cp.done}/${cp.total} · ${t('overdue_s', 'просрочено')} ${cp.overdue}` : t('no_tasks_m', 'нет задач в месяце'), cp.overdue ? 'warn' : 'ok') +
      U().stat(t('k_month', 'Посещений в месяце'), String(S.d.att.filter(a => a.date >= mr.from && a.check_in).length), `${t('lates', 'Опоздания')}: ${S.d.att.filter(a => a.date >= mr.from && (a.status === 'late' || a.late_min > 0)).length}`) +
      `</div>`;
  }
  function drawLive(host, S) {
    const box = host.querySelector('[data-live]'); if (!box) return;
    const ti = todayInfo(S);
    const who = id => S.dir.find(p => p.id === id);
    const rows = ti.atWork.slice().sort((a, b) => (a.check_in < b.check_in ? -1 : 1));
    box.innerHTML = rows.length ? `<div class="list">${rows.map(a => { const p = who(a.employee_id); return `<div class="it" style="cursor:pointer" data-emp="${esc(a.employee_id)}">${U().av(p)}<div class="m"><b>${esc(HR.name(p))}</b><span>${esc(p && p.position || '')} · ${t('since', 'Приход')} ${HR.fmt.time(a.check_in)} · ${HR.fmt.min(workedMin(a))}</span></div>${stBadge(a.status)}</div>`; }).join('')}</div>` +
      (ti.absent.length ? `<div class="small muted mt">${t('not_in', 'Не отметились')}: ${ti.absent.slice(0, 12).map(p => esc(HR.name(p))).join(', ')}${ti.absent.length > 12 ? ' …' : ''}</div>` : '')
      : U().empty(t('nobody', 'Сейчас в офисе никого нет'), ti.absent.length ? `${t('not_in', 'Не отметились')}: ${ti.absent.length}` : '');
    box.querySelectorAll('[data-emp]').forEach(x => x.onclick = () => HR.go('#/employees/' + x.dataset.emp));
  }
  function monthFacts(S, ym) {
    const r = HR.monthRange(ym), to = minD(r.to, HR.today()), d = S.d;
    const att = d.att.filter(a => a.date >= r.from && a.date <= r.to);
    return {
      visits: att.filter(a => a.check_in).length,
      lates: att.filter(a => a.status === 'late' || a.late_min > 0).length,
      hours: Math.round(sum(att, workedMin) / 60),
      kpi: kpiAvg(d.goals, d.prog, r.from, to),
      tasks: compliance(d.tasks.filter(x => taskDate(x) >= r.from && taskDate(x) <= r.to)),
      bonus: sum(d.rew.filter(x => rewYm(x) === ym && (x.status === 'confirmed' || x.status === 'paid')), x => x.amount),
      pen: sum(d.pen.filter(x => x.status === 'approved' && (tzDate(x.occurred_at) || '').slice(0, 7) === ym), x => x.amount),
      penN: d.pen.filter(x => (tzDate(x.occurred_at) || '').slice(0, 7) === ym).length,
      payroll: sum(d.sal.filter(s => s.period === ym), s => s.total)
    };
  }
  function drawMonthly(host, S) {
    const box = host.querySelector('[data-mc]'); if (!box) return;
    const ym = HR.ym(), a = monthFacts(S, addM(ym, -1)), b = monthFacts(S, ym);
    const row = (l, x, y, f, dl) => `<tr><td>${esc(l)}</td><td>${f(x)}</td><td>${f(y)}</td><td>${dl}</td></tr>`;
    const pd = (x, y, inv) => (x == null || y == null ? U().badge('—') : x === 0 ? (y === 0 ? U().badge('0%') : U().badge(t('new', 'новое'), 'info')) : delta(0, ((y - x) / Math.abs(x)) * 100, '%', inv));
    box.innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>${t('metric', 'Показатель')}</th><th>${esc(mLabel(addM(ym, -1)))}</th><th>${esc(mLabel(ym))}</th><th>Δ</th></tr></thead><tbody>` +
      row(t('visits', 'Посещения (чел.-дни)'), a.visits, b.visits, String, pd(a.visits, b.visits)) +
      row(t('lates', 'Опоздания'), a.lates, b.lates, String, pd(a.lates, b.lates, true)) +
      row(t('hours_t', 'Отработано часов'), a.hours, b.hours, String, pd(a.hours, b.hours)) +
      row(t('kpi_avg', 'Средний KPI'), a.kpi, b.kpi, pct, delta(a.kpi, b.kpi, ' п.п.')) +
      row(t('reg_pct', 'Регламенты выполнено'), a.tasks.pct, b.tasks.pct, pct, delta(a.tasks.pct, b.tasks.pct, ' п.п.')) +
      row(t('kpi_bonus', 'KPI-бонусы подтв.'), a.bonus, b.bonus, money, pd(a.bonus, b.bonus)) +
      row(t('pen_appr', 'Штрафы одобрено'), a.pen, b.pen, money, pd(a.pen, b.pen, true)) +
      row(t('payroll_rec', 'ФОТ по ведомостям'), a.payroll, b.payroll, money, pd(a.payroll, b.payroll)) +
      `</tbody></table></div><div class="small muted">${t('mc_note', 'Текущий месяц — данные на сегодня.')}</div>`;
  }

  function drawAnalytics(box, S, pd, rg) {
    const from = rg.from, to = rg.to, ym = HR.ym();
    const b = buckets(from, to);
    const months = monthsIn(from, to);
    box.innerHTML = `<div class="grid g2">
      <div><b class="small">Attendance Trend · ${bucketNote(b.mode)}</b><div data-c="att"></div></div>
      <div><b class="small">KPI Trend · ${t('reg_tr', 'и регламенты')}</b><div data-c="kpi"></div></div>
      <div><b class="small">Salary Trend · ${t('sal_tr', 'ведомости и KPI-бонусы')}</b><div data-c="sal"></div></div>
      <div><b class="small">Penalty Review Analytics</b><div data-c="pen"></div><b class="small" style="display:block;margin-top:10px">Reward Analytics</b><div data-c="rew"></div></div>
    </div><div class="mt"><b class="small">Team Performance · KPI / ${t('att_s', 'посещаемость')} / ${t('reg_s', 'регламенты')}</b><div data-c="team"></div></div>
    <div class="mt"><h3 style="margin:18px 0 10px">${t('emp_an', 'Аналитика сотрудников')}</h3><div class="tbar"><select class="inp" data-fd style="flex:0 1 200px"><option value="">${t('all_depts', 'Все отделы')}</option>${S.depts.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select><select class="inp" data-fs style="flex:0 1 200px"><option value="">${t('all_st', 'Все статусы')}</option><option value="work">${t('f_work', 'На работе')}</option><option value="absent">${t('f_abs', 'Отсутствуют сегодня')}</option><option value="behind">${t('f_behind', 'Отстают от KPI')}</option><option value="late">${t('f_late', 'С опозданиями')}</option><option value="disabled">${t('f_dis', 'Отключены')}</option></select><button class="btn sm" data-xl>${HR.icon('download', 16)} Excel</button></div><div data-tbl></div></div>`;

    /* attendance trend */
    const came = {}, late = {}, hrs = {};
    pd.att.forEach(a => { const k = b.key(a.date); if (a.check_in) came[k] = (came[k] || 0) + 1; if (a.status === 'late' || a.late_min > 0) late[k] = (late[k] || 0) + 1; hrs[k] = (hrs[k] || 0) + workedMin(a) / 60; });
    const ca = box.querySelector('[data-c="att"]');
    if (pd.att.length) U().chart.line(ca, { labels: b.keys.map(b.label), series: [{ name: t('came_s', 'Пришли'), values: b.keys.map(k => came[k] || 0), color: C.b }, { name: t('lates', 'Опоздания'), values: b.keys.map(k => late[k] || 0), color: C.warn }] });
    else ca.innerHTML = U().empty(t('no_att', 'Нет отметок за период'), '');
    /* kpi + regulation trend */
    const ck = box.querySelector('[data-c="kpi"]');
    if (pd.goals.length || pd.tasks.length) U().chart.line(ck, { labels: months.map(mLabel), series: [{ name: 'KPI', values: months.map(m => { const r = HR.monthRange(m); const v = kpiAvg(pd.goals, pd.prog, r.from, minD(r.to, to)); return v == null ? 0 : Math.round(v); }), color: C.gold }, { name: t('reg_s2', 'Регламенты'), values: months.map(m => { const r = HR.monthRange(m); const v = compliance(pd.tasks.filter(x => taskDate(x) >= r.from && taskDate(x) <= r.to)).pct; return v == null ? 0 : Math.round(v); }), color: C.info }], suffix: '%' });
    else ck.innerHTML = U().empty(t('no_goals_p', 'Нет целей KPI за период'), '');
    /* salary trend */
    const cs = box.querySelector('[data-c="sal"]');
    if (pd.sal.length || pd.rew.length) U().chart.bar(cs, { labels: months.map(mLabel), series: [{ name: t('payroll_rec', 'ФОТ по ведомостям'), values: months.map(m => Math.round(sum(pd.sal.filter(s => s.period === m), s => s.total))), color: C.b }, { name: t('kpi_bonus', 'KPI-бонусы подтв.'), values: months.map(m => Math.round(sum(pd.rew.filter(r => rewYm(r) === m && (r.status === 'confirmed' || r.status === 'paid')), r => r.amount))), color: C.ok }] });
    else cs.innerHTML = U().empty(t('no_sal', 'Ведомостей за период нет'), '');
    /* penalty donut */
    const cpn = box.querySelector('[data-c="pen"]');
    if (pd.pen.length) U().chart.donut(cpn, { items: Object.keys(PEN).map(k => ({ label: lbl(PEN, k), value: pd.pen.filter(p => p.status === k).length, color: { pending: C.warn, approved: C.bad, rejected: C.ok, cancelled: C.grey, disputed: C.info }[k] })), center: String(pd.pen.length) });
    else cpn.innerHTML = U().empty(t('no_pen', 'Штрафов за период нет'), '');
    const crw = box.querySelector('[data-c="rew"]');
    if (pd.rew.length) U().chart.donut(crw, { items: Object.keys(REW).map(k => ({ label: lbl(REW, k) + ' · ' + money(sum(pd.rew.filter(r => r.status === k), r => r.amount)), value: pd.rew.filter(r => r.status === k).length, color: { earned: C.warn, confirmed: C.ok, paid: C.b, rejected: C.bad }[k] })), center: String(pd.rew.length) });
    else crw.innerHTML = U().empty(t('no_rew', 'Вознаграждений за период нет'), '');

    /* per-employee rows */
    const ti = todayInfo(S);
    const rows = S.staff.map(p => {
      const a = attStats(p, pd.att, from, to);
      const k = kpiAvg(pd.goals, pd.prog, from, to, p.id);
      const behind = pd.goals.some(g => g.employee_id === p.id && g.status === 'active' && g.period_end >= HR.today() && goalKpi(g, pd.prog, to).behind);
      const c = compliance(pd.tasks, p.id);
      const s = S.sal[p.id] || ownSalary(p, ym, S.d);
      const r = ti.rec(p.id);
      const live = p.status !== 'active' ? 'disabled' : r && r.check_in && !r.check_out ? 'work' : r && r.check_out ? 'left' : ti.absent.includes(p) ? 'absent' : 'off';
      return { p, id: p.id, name: HR.name(p), dept: S.deptName(p.department_id), att: a, kpi: k, behind, reg: c, sal: s.total, live };
    });
    const ctm = box.querySelector('[data-c="team"]');
    const tr = rows.filter(r => r.p.status === 'active' && (r.kpi != null || r.att.pct != null || r.reg.pct != null)).slice(0, 30);
    if (tr.length) U().chart.bar(ctm, { labels: tr.map(r => (r.p.first_name || r.name) + (r.p.last_name ? ' ' + r.p.last_name[0] + '.' : '')), series: [{ name: 'KPI', values: tr.map(r => Math.round(r.kpi || 0)), color: C.gold }, { name: t('att_s2', 'Посещаемость'), values: tr.map(r => Math.round(r.att.pct || 0)), color: C.b }, { name: t('reg_s2', 'Регламенты'), values: tr.map(r => Math.round(r.reg.pct || 0)), color: C.info }], suffix: '%' });
    else ctm.innerHTML = U().empty(t('no_team', 'Нет данных по сотрудникам за период'), '');

    const LIVE = { work: [t('l_work', 'На работе'), 'ok'], left: [t('l_left', 'Ушёл'), 'info'], absent: [t('l_abs', 'Нет отметки'), 'bad'], off: [t('l_off', 'Не по графику'), ''], disabled: [t('l_dis', 'Отключён'), ''] };
    const cols = [
      { key: 'name', label: 'Employee', sort: r => r.name, render: r => `<div class="row">${U().av(r.p, 32)}<div><b>${esc(r.name)}</b><div class="small muted">${esc(r.p.position || '')}${r.dept !== '—' ? ' · ' + esc(r.dept) : ''}</div></div></div>` },
      { key: 'att', label: 'Attendance', sort: r => (r.att.pct == null ? -1 : r.att.pct), render: r => `${pct(r.att.pct)}<div class="small muted">${r.att.present}/${r.att.sched} · ${t('late_short', 'опозд.')} ${r.att.late}</div>` },
      { key: 'kpi', label: 'KPI', sort: r => (r.kpi == null ? -1 : r.kpi), render: r => (r.kpi == null ? '<span class="muted">—</span>' : `${pct(r.kpi)}${r.behind ? ' ' + U().badge(t('behind', 'отстаёт'), 'warn') : ''}<div style="width:90px">${U().prog(r.kpi, r.behind ? C.warn : C.gold)}</div>`) },
      { key: 'reg', label: 'Regulations', sort: r => (r.reg.pct == null ? -1 : r.reg.pct), render: r => (r.reg.total ? `${pct(r.reg.pct)}<div class="small muted">${r.reg.done}/${r.reg.total}${r.reg.overdue ? ' · ' + t('overdue_s', 'просрочено') + ' ' + r.reg.overdue : ''}</div>` : '<span class="muted">—</span>') },
      { key: 'sal', label: 'Salary', sort: r => r.sal, render: r => `${money(r.sal)}<div class="small muted">${esc(mLabel(ym))}</div>` },
      { key: 'live', label: 'Status', sort: r => r.live, render: r => U().badge(LIVE[r.live][0], LIVE[r.live][1]) }
    ];
    const tbl = box.querySelector('[data-tbl]'), fd = box.querySelector('[data-fd]'), fs = box.querySelector('[data-fs]');
    const filtered = () => rows.filter(r => (!fd.value || r.p.department_id === fd.value) && (!fs.value || (fs.value === 'work' ? r.live === 'work' : fs.value === 'absent' ? r.live === 'absent' : fs.value === 'behind' ? r.behind : fs.value === 'late' ? r.att.late > 0 : fs.value === 'disabled' ? r.live === 'disabled' : true)));
    const draw = () => U().table(tbl, { columns: cols, rows: filtered(), search: r => [r.name, r.dept, r.p.position, r.p.phone].join(' '), onRow: r => HR.go('#/employees/' + r.id), empty: t('no_emp', 'Сотрудников не найдено') });
    fd.onchange = draw; fs.onchange = draw; draw();
    box.querySelector('[data-xl]').onclick = () => {
      const fr = filtered();
      U().exportXLSX('alfajr-employees-' + from + '_' + to, { [t('emp_sheet', 'Сотрудники')]: [['Сотрудник', 'Должность', 'Отдел', 'Посещаемость %', 'Присутствовал', 'По графику', 'Опоздания', 'KPI %', 'Отстаёт', 'Регламенты %', 'Задач выполнено', 'Задач всего', 'Зарплата ' + ym, 'Статус'], ...fr.map(r => [r.name, r.p.position || '', r.dept, r.att.pct == null ? '' : Math.round(r.att.pct), r.att.present, r.att.sched, r.att.late, r.kpi == null ? '' : Math.round(r.kpi), r.behind ? 'да' : '', r.reg.pct == null ? '' : Math.round(r.reg.pct), r.reg.done, r.reg.total, r2(r.sal), LIVE[r.live][0]])] });
      HR.audit('export', 'employee_analytics', null, { from, to, rows: fr.length });
    };
  }
  const r2 = v => Math.round((+v || 0) * 100) / 100;

  /* ======================================================================
     NOTIFICATIONS
     ====================================================================== */
  const CAT = { attendance: ['Посещаемость', 'info'], late: ['Опоздание', 'warn'], regulation: ['Регламент', 'brand'], task: ['Задача', 'brand'], kpi: ['KPI', 'info'], reward: ['Вознаграждение', 'ok'], salary: ['Зарплата', 'ok'], penalty: ['Штраф', 'bad'], camera: ['Камера', 'warn'], report: ['Отчёт', 'info'], system: ['Система', ''], sales: ['Продажи', 'ok'] };
  const CAT_IC = { attendance: 'clock', late: 'clock', regulation: 'list', task: 'check', kpi: 'target', reward: 'sparkle', salary: 'wallet', penalty: 'alert', camera: 'camera', report: 'file', system: 'gear', sales: 'trend' };
  const safeLink = l => (l && /^#\/[\w\-/?=&.%]*$/.test(l) ? l : null);
  function nRow(n) {
    const c = CAT[n.category] || [n.category || t('other', 'Прочее'), ''];
    return `<div class="it" data-nid="${esc(n.id)}" style="cursor:pointer;${n.read_at ? '' : 'background:linear-gradient(90deg,var(--soft),transparent);margin:0 -10px;padding-left:10px;padding-right:10px;border-radius:12px'}"><div class="av" style="${n.read_at ? 'background:var(--s2);color:var(--t3)' : ''}">${HR.icon(CAT_IC[n.category] || 'bell', 18)}</div><div class="m"><b>${esc(n.title)}</b><span>${n.body ? esc(n.body) + ' · ' : ''}${HR.fmt.dt(n.created_at)}</span></div><div style="text-align:right">${U().badge(t('cat_' + (n.category || 'x'), c[0]), c[1])}${n.read_at ? '' : `<div class="small" style="color:var(--b);font-weight:700;margin-top:4px">${t('new_n', 'Новое')}</div>`}${safeLink(n.link) ? `<div class="small muted" style="margin-top:2px">${t('open', 'Открыть')} ${HR.icon('chevron', 12)}</div>` : ''}</div></div>`;
  }
  async function markRead(ids) {
    if (!ids.length) return true;
    const { error } = await HR.db.from('hr_notifications').update({ read_at: new Date().toISOString() }).in('id', ids).eq('user_id', HR.uid);
    if (error) { HR.ui.toast(error.message, 'bad'); return false; }
    if (typeof HR.updateUnread === 'function') HR.updateUnread();
    return true;
  }
  function bindNotifRows(root, list, after) {
    root.querySelectorAll('[data-nid]').forEach(x => x.onclick = async () => {
      const n = list.find(y => y.id === x.dataset.nid); if (!n) return;
      if (!n.read_at && await markRead([n.id])) n.read_at = new Date().toISOString();
      const l = safeLink(n.link);
      if (l) HR.go(l); else if (after) after();
    });
  }
  async function renderNotifications(el) {
    unsubAll();
    el.innerHTML = U().title({ eyebrow: 'NOTIFICATIONS', title: t('n_title', 'Уведомления'), sub: t('n_sub', 'Все события по вашей роли'), actions: `<button class="btn sm" data-all>${HR.icon('check', 16)} ${t('mark_all', 'Прочитать все')}</button>` }) + `<div data-a7-live>${U().skeleton(6)}</div>`;
    const host = el.querySelector('[data-a7-live]');
    let list = [], limit = 200, f = 'all', cat = '';
    const load = async () => {
      const { data, error } = await HR.db.from('hr_notifications').select('*').eq('user_id', HR.uid).order('created_at', { ascending: false }).limit(limit);
      if (error) throw error; list = data || [];
    };
    try { await load(); } catch (e) { HR.ui.toast(e.message, 'bad'); host.innerHTML = errCard(e); return; }
    host.innerHTML = `<div class="card"><div class="tbar">${U().seg('nf', [{ v: 'all', l: t('all_n', 'Все') }, { v: 'unread', l: t('unread', 'Непрочитанные') }, { v: 'read', l: t('read', 'Прочитанные') }], 'all')}<select class="inp" data-cat style="flex:0 1 220px"><option value="">${t('all_cat', 'Все категории')}</option>${Object.keys(CAT).map(k => `<option value="${k}">${esc(t('cat_' + k, CAT[k][0]))}</option>`).join('')}</select><span class="small muted right" data-cnt></span></div><div data-list></div><div data-more class="tc"></div></div>`;
    const draw = () => {
      const rows = list.filter(n => (f === 'all' || (f === 'unread' ? !n.read_at : !!n.read_at)) && (!cat || n.category === cat));
      host.querySelector('[data-cnt]').textContent = `${t('unread', 'Непрочитанные')}: ${list.filter(n => !n.read_at).length}`;
      const lb = host.querySelector('[data-list]');
      lb.innerHTML = rows.length ? `<div class="list">${rows.map(nRow).join('')}</div>` : U().empty(f === 'unread' ? t('all_read', 'Всё прочитано') : t('no_notif', 'Уведомлений пока нет'), t('n_empty', 'Новые события появятся здесь автоматически.'));
      bindNotifRows(lb, list, draw);
      host.querySelector('[data-more]').innerHTML = list.length >= limit ? `<button class="btn sm mt" data-lm>${t('load_more', 'Показать ещё')}</button>` : '';
      const lm = host.querySelector('[data-lm]');
      if (lm) lm.onclick = async () => { limit += 200; lm.disabled = true; try { await load(); } catch (e) { HR.ui.toast(e.message, 'bad'); } draw(); };
    };
    U().bindSeg(host, 'nf', v => { f = v; draw(); });
    host.querySelector('[data-cat]').onchange = e => { cat = e.target.value; draw(); };
    el.querySelector('[data-all]').onclick = async () => {
      const { error } = await HR.db.from('hr_notifications').update({ read_at: new Date().toISOString() }).eq('user_id', HR.uid).is('read_at', null);
      if (error) { HR.ui.toast(error.message, 'bad'); return; }
      const now = new Date().toISOString(); list.forEach(n => { if (!n.read_at) n.read_at = now; });
      if (typeof HR.updateUnread === 'function') HR.updateUnread();
      HR.ui.toast(t('marked', 'Все уведомления прочитаны'), 'ok'); draw();
    };
    draw();
    sub('a7-notif', { event: 'INSERT', schema: 'public', table: 'hr_notifications', filter: 'user_id=eq.' + HR.uid }, host, p => {
      if (p && p.new && !list.some(n => n.id === p.new.id)) { list.unshift(p.new); draw(); }
    });
  }

  /* ======================================================================
     REPORTS
     ====================================================================== */
  const RT_ADMIN = [['daily', 'Ежедневный'], ['weekly', 'Еженедельный'], ['monthly', 'Ежемесячный'], ['attendance', 'Посещаемость'], ['kpi', 'KPI'], ['salary', 'Зарплата'], ['regulations', 'Регламенты'], ['penalties', 'Потенциальные нарушения и штрафы'], ['office', 'Офисные события (камеры)']];
  const RT_EMP = [['monthly', 'Сводный за период'], ['attendance', 'Моя посещаемость'], ['kpi', 'Мой KPI'], ['salary', 'Моя зарплата'], ['penalties', 'Мои штрафы'], ['regulations', 'Мои задачи']];
  function defRange(type) {
    const today = HR.today();
    if (type === 'daily') return { from: today, to: today };
    if (type === 'weekly') return { from: HR.addDays(today, 1 - HR.weekday(today)), to: today };
    if (type === 'monthly' || type === 'salary') return { from: HR.monthRange(HR.ym()).from, to: today };
    return { from: HR.addDays(today, -29), to: today };
  }
  const yn = b => (b ? 'да' : 'нет');
  const hm = ts => (ts ? HR.fmt.time(ts) : '');

  async function buildReport(o) {
    const { type, from, to, staff } = o;
    const ids = HR.isAdmin ? (o.allStaff ? null : staff.map(p => p.id)) : [HR.uid];
    const name = id => HR.name(staff.find(p => p.id === id) || (id === HR.uid ? HR.me : null));
    const dept = id => { const p = staff.find(x => x.id === id); return p ? o.deptName(p.department_id) : ''; };
    const need = { attendance: ['att'], kpi: ['goals', 'prog', 'rew'], salary: ['rew', 'sal', 'pen'], regulations: ['tasks'], penalties: ['pen'], office: [] }[type] || ['att', 'goals', 'prog', 'rew', 'sal', 'pen', 'tasks'];
    const d = need.length ? await loadData(from, to, ids, need) : { att: [], goals: [], prog: [], rew: [], sal: [], pen: [], tasks: [] };
    const R = { summary: [], sheets: [] };
    const add = (s, sh) => { R.summary.push(...s); R.sheets.push(...sh); };

    const attPart = () => {
      const per = staff.map(p => ({ p, s: attStats(p, d.att, from, to) }));
      const rows = d.att.slice().sort((a, b) => (a.date === b.date ? (name(a.employee_id) > name(b.employee_id) ? 1 : -1) : a.date < b.date ? -1 : 1)).map(a => ({ 'Дата': a.date, 'Сотрудник': name(a.employee_id), 'Отдел': dept(a.employee_id), 'Приход': hm(a.check_in), 'Уход': hm(a.check_out), 'Опоздание, мин': +a.late_min || 0, 'Отработано, ч': r1(workedMin(a) / 60), 'Статус': lbl(ST, a.status), 'Метод': a.method || '', 'Расстояние, м': a.distance_m == null ? '' : Math.round(a.distance_m), 'Биометрия': yn(a.bio_verified) }));
      const sum1 = per.map(({ p, s }) => ({ 'Сотрудник': HR.name(p), 'Отдел': o.deptName(p.department_id), 'По графику, дн': s.sched, 'Присутствовал, дн': s.present, 'Отсутствовал, дн': s.absent, 'Опозданий': s.late, 'Опоздание, мин': s.lateMin, 'Отработано, ч': r1(s.worked / 60), 'Посещаемость, %': s.pct == null ? '' : Math.round(s.pct) }));
      const sch = sum(per, x => x.s.sched), pres = sum(per, x => x.s.present);
      add([['Отметок', d.att.filter(a => a.check_in).length], ['Опозданий', sum(per, x => x.s.late)], ['Пропусков (по графику)', sum(per, x => x.s.absent)], ['Посещаемость', sch ? Math.round((pres / sch) * 100) + '%' : '—'], ['Отработано часов', r1(sum(per, x => x.s.worked) / 60)]],
        [{ name: 'Посещаемость · сводка', rows: sum1 }, { name: 'Посещаемость · отметки', rows }]);
    };
    const kpiPart = () => {
      const rows = d.goals.map(g => { const k = goalKpi(g, d.prog, to); return { 'Сотрудник': name(g.employee_id), 'Цель': g.title, 'Период': g.period_start + ' — ' + g.period_end, 'План': +g.target, 'Факт': r1(k.fact), 'Ед.': g.unit || '', 'Выполнение, %': Math.round(k.pct), 'Ожидалось по темпу, %': Math.round(k.expected), 'Отстаёт': yn(k.behind), 'Бонус': +g.reward || 0, 'Статус': g.status }; });
      const rw = d.rew.map(r => ({ 'Сотрудник': name(r.employee_id), 'Период': r.period || rewYm(r), 'Сумма': +r.amount || 0, 'Статус': lbl(REW, r.status), 'Подтверждено': r.confirmed_at ? HR.fmt.dt(r.confirmed_at) : '' }));
      const av = rows.length ? avg(rows.map(r => Math.min(100, r['Выполнение, %']))) : null;
      add([['Целей KPI', rows.length], ['Средний KPI', av == null ? '—' : Math.round(av) + '%'], ['Целей выполнено', rows.filter(r => r['Выполнение, %'] >= 100).length], ['Отстают', rows.filter(r => r['Отстаёт'] === 'да').length], ['KPI-бонусы подтверждены', money(sum(d.rew.filter(r => r.status === 'confirmed' || r.status === 'paid'), r => r.amount))], ['KPI-бонусы ожидают', money(sum(d.rew.filter(r => r.status === 'earned'), r => r.amount))]],
        [{ name: 'KPI · цели', rows }, { name: 'KPI · бонусы', rows: rw }]);
    };
    const salPart = async () => {
      const months = monthsIn(from, to), rows = [];
      for (const m of months) for (const p of staff) {
        const rec = d.sal.find(s => s.employee_id === p.id && s.period === m);
        const est = m === HR.ym() ? await salaryOf(p, m, d) : ownSalary(p, m, d);
        if (!rec && !(+p.salary) && !est.kpi && !est.deductions && !est.pending) continue;
        rows.push({ 'Месяц': m, 'Сотрудник': HR.name(p), 'Отдел': o.deptName(p.department_id), 'Оклад': rec ? +rec.base : est.base, 'KPI подтв.': rec ? +rec.kpi : est.kpi, 'KPI ожидает': est.pending, 'Удержания': rec ? +rec.deductions : est.deductions, 'Итого': rec ? +rec.total : r2(est.total), 'Источник': rec ? 'Ведомость · ' + lbl(SAL, rec.status) : 'Расчёт (оценка)' });
      }
      add([['Начислено (итого)', money(sum(rows, r => r['Итого']))], ['Оклады', money(sum(rows, r => r['Оклад']))], ['KPI подтверждено', money(sum(rows, r => r['KPI подтв.']))], ['Удержания', money(sum(rows, r => r['Удержания']))], ['Ведомостей', d.sal.length]], [{ name: 'Зарплата', rows }]);
    };
    const regPart = async () => {
      let regs = [];
      const rids = [...new Set(d.tasks.map(x => x.regulation_id).filter(Boolean))];
      if (rids.length) { const { data } = await HR.db.from('hr_regulations').select('id,title').in('id', rids); regs = data || []; }
      const c = compliance(d.tasks);
      const rows = d.tasks.map(x => ({ 'Сотрудник': name(x.employee_id), 'Задача': x.title, 'Регламент': (regs.find(r => r.id === x.regulation_id) || {}).title || '', 'Частота': x.frequency || '', 'Срок': x.due_date || '', 'Цель': x.target || 1, 'Выполнено': x.done_count || 0, 'Статус': lbl(TASK, x.status === 'pending' && x.due_date && x.due_date < HR.today() ? 'overdue' : x.status), 'Выполнена': x.done_at ? HR.fmt.dt(x.done_at) : '' }));
      add([['Задач', c.total], ['Выполнено', c.done], ['Просрочено', c.overdue], ['Выполнение регламентов', c.pct == null ? '—' : Math.round(c.pct) + '%']], [{ name: 'Регламенты · задачи', rows }]);
    };
    const penPart = () => {
      const rows = d.pen.map(x => ({ 'Дата': HR.fmt.dt(x.occurred_at), 'Сотрудник': name(x.employee_id), 'Правило': x.rule || '', 'Тип': x.type || '', 'Сумма': +x.amount || 0, 'Статус': lbl(PEN, x.status), 'Источник': x.source || '', 'Комментарий AI': x.ai_comment || '', 'Решение': x.decided_at ? HR.fmt.dt(x.decided_at) : '' }));
      add([['Нарушений/штрафов', rows.length], ['На рассмотрении', d.pen.filter(x => x.status === 'pending').length], ['Оспорено', d.pen.filter(x => x.status === 'disputed').length], ['Одобрено', d.pen.filter(x => x.status === 'approved').length + ' · ' + money(sum(d.pen.filter(x => x.status === 'approved'), x => x.amount))], ['Отклонено/отменено', d.pen.filter(x => x.status === 'rejected' || x.status === 'cancelled').length]], [{ name: 'Штрафы', rows }]);
    };
    const officePart = async () => {
      if (!HR.isAdmin) return;
      const ev = await fetchAll(() => { let q = HR.db.from('hr_camera_events').select('*').gte('started_at', iso0(from)).lte('started_at', iso1(to)); if (ids) q = q.in('employee_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']); return q.order('started_at'); });
      const { data: cams } = await HR.db.from('hr_camera_devices').select('id,name,location');
      const cn = id => { const c = (cams || []).find(x => x.id === id); return c ? c.name + (c.location ? ' · ' + c.location : '') : ''; };
      const rows = ev.map(x => ({ 'Время': HR.fmt.dt(x.started_at), 'Камера': cn(x.camera_id), 'Событие': x.type, 'Длительность, с': x.duration_s || '', 'Зона': x.zone || '', 'Сотрудник': x.employee_id ? name(x.employee_id) : '', 'Статус': { pending: 'Ожидает проверки', confirmed: 'Подтверждено', dismissed: 'Отклонено' }[x.status] || x.status, 'Комментарий AI': x.ai_comment || '' }));
      add([['Событий камер', rows.length], ['Ожидают проверки', ev.filter(x => x.status === 'pending').length], ['Подтверждено', ev.filter(x => x.status === 'confirmed').length]].concat(ids ? [['Примечание', 'при фильтре по сотруднику — только события с распознанным сотрудником']] : []), [{ name: 'Офисные события', rows }]);
    };

    if (type === 'attendance') attPart();
    else if (type === 'kpi') kpiPart();
    else if (type === 'salary') await salPart();
    else if (type === 'regulations') await regPart();
    else if (type === 'penalties') penPart();
    else if (type === 'office') await officePart();
    else { attPart(); kpiPart(); await regPart(); penPart(); if (type === 'monthly') await salPart(); if (HR.isAdmin) await officePart(); }
    return R;
  }

  async function renderReports(el, ctx) {
    unsubAll();
    const admin = ctx.isAdmin;
    const types = admin ? RT_ADMIN : RT_EMP;
    el.innerHTML = U().title({ eyebrow: admin ? 'REPORTS' : 'MY REPORTS', title: admin ? t('r_title', 'Отчёты') : t('r_title_e', 'Мои отчёты'), sub: admin ? t('r_sub', 'Формирование, просмотр и экспорт в Excel и PDF') : t('r_sub_e', 'Посещаемость, KPI, зарплата и штрафы за выбранный период') }) + U().skeleton(4);
    let dir = [], depts = [];
    try { [dir, depts] = await Promise.all([admin ? HR.dir() : Promise.resolve([HR.me]), HR.depts().catch(() => [])]); } catch (e) { el.innerHTML = errCard(e); return; }
    const staffAll = admin ? dir.filter(p => (p.role || 'employee') === 'employee') : [HR.me];
    const deptName = id => (depts.find(x => x.id === id) || {}).name || '—';
    const r0 = defRange(types[0][0]);
    el.innerHTML = U().title({ eyebrow: admin ? 'REPORTS' : 'MY REPORTS', title: admin ? t('r_title', 'Отчёты') : t('r_title_e', 'Мои отчёты'), sub: admin ? t('r_sub', 'Формирование, просмотр и экспорт в Excel и PDF') : t('r_sub_e', 'Посещаемость, KPI, зарплата и штрафы за выбранный период') }) +
      `<div class="card"><div class="grid g4" style="gap:10px">
        <label class="field"><span>${t('r_type', 'Тип отчёта')}</span><select class="inp" data-type>${types.map(x => `<option value="${x[0]}">${esc(t('rt_' + x[0], x[1]))}</option>`).join('')}</select></label>
        <label class="field"><span>${t('from', 'С')}</span><input type="date" class="inp" data-from value="${r0.from}"></label>
        <label class="field"><span>${t('to', 'По')}</span><input type="date" class="inp" data-to value="${r0.to}"></label>
        ${admin ? `<label class="field"><span>${t('dept', 'Отдел')}</span><select class="inp" data-dept><option value="">${t('all_depts', 'Все отделы')}</option>${depts.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></label>
        <label class="field"><span>${t('emp', 'Сотрудник')}</span><select class="inp" data-emp><option value="">${t('all_emp', 'Все сотрудники')}</option>${staffAll.map(p => `<option value="${esc(p.id)}">${esc(HR.name(p))}${p.status !== 'active' ? ' (' + t('l_dis', 'отключён') + ')' : ''}</option>`).join('')}</select></label>` : ''}
      </div><div class="row wrap"><button class="btn primary" data-gen>${HR.icon('file', 18)} ${t('gen', 'Сформировать')}</button><button class="btn" data-xl disabled>${HR.icon('download', 18)} Excel</button><button class="btn" data-pdf disabled>${HR.icon('file', 18)} PDF</button>${admin ? `<button class="btn" data-ai disabled>${HR.icon('sparkle', 18)} ${t('ai', 'AI-резюме')}</button>` : ''}</div></div>
      <div data-out class="mt">${U().card(U().empty(t('r_empty', 'Отчёт ещё не сформирован'), t('r_empty2', 'Выберите тип и период, затем нажмите «Сформировать».')))}</div>`;
    const $ = s => el.querySelector(s);
    const typeName = v => t('rt_' + v, (types.find(x => x[0] === v) || [v, v])[1]);
    $('[data-type]').onchange = e => { const r = defRange(e.target.value); $('[data-from]').value = r.from; $('[data-to]').value = r.to; };
    let cur = null, aiText = null;

    $('[data-gen]').onclick = async () => {
      const type = $('[data-type]').value; let from = $('[data-from]').value, to = $('[data-to]').value;
      if (!from || !to) { HR.ui.toast(t('need_dates', 'Укажите период'), 'bad'); return; }
      if (from > to) [from, to] = [to, from];
      if (HR.daysBetween(from, to) > 400) { HR.ui.toast(t('too_long', 'Период не более 13 месяцев'), 'bad'); return; }
      const dId = admin ? $('[data-dept]').value : '', eId = admin ? $('[data-emp]').value : '';
      let staff = staffAll;
      if (eId) staff = staffAll.filter(p => p.id === eId); else if (dId) staff = staffAll.filter(p => p.department_id === dId);
      const btn = $('[data-gen]'); btn.disabled = true; $('[data-out]').innerHTML = U().skeleton(5);
      try {
        const R = await buildReport({ type, from, to, staff, allStaff: admin && !eId && !dId, deptName });
        const filt = [eId ? HR.name(staff[0]) : '', dId ? deptName(dId) : ''].filter(Boolean).join(' · ') || (admin ? t('all_emp', 'Все сотрудники') : HR.name(HR.me));
        cur = { ...R, type, from, to, title: `${typeName(type)} · ${from === to ? HR.fmt.date(from) : HR.fmt.date(from) + ' — ' + HR.fmt.date(to)}`, filt };
        aiText = null; drawReport();
        $('[data-xl]').disabled = false; $('[data-pdf]').disabled = false; if ($('[data-ai]')) $('[data-ai]').disabled = false;
        if (admin) HR.audit('report_generate', 'report', null, { type, from, to, dept: dId || null, employee: eId || null });
      } catch (e) { HR.ui.toast(e.message, 'bad'); $('[data-out]').innerHTML = errCard(e); }
      btn.disabled = false;
    };
    const drawReport = () => {
      const out = $('[data-out]');
      const sheets = cur.sheets;
      out.innerHTML = `<div class="card"><h3>${esc(cur.title)}<span class="r small muted">${esc(cur.filt)}</span></h3><div class="grid g4" style="gap:10px">${cur.summary.map(([l, v]) => finTile(l, esc(v), '')).join('')}</div><div data-aibox></div></div>` +
        `<div class="card mt">${sheets.length > 1 ? `<div class="tbar">${U().seg('rs', sheets.map((s, i) => ({ v: String(i), l: s.name + ' (' + s.rows.length + ')' })), '0')}</div>` : `<h3>${esc(sheets[0] ? sheets[0].name : '')}</h3>`}<div data-rt></div></div>`;
      const show = i => {
        const s = sheets[+i]; const box = out.querySelector('[data-rt]');
        if (!s || !s.rows.length) { box.innerHTML = U().empty(t('no_rows', 'Нет данных за выбранный период'), ''); return; }
        const keys = Object.keys(s.rows[0]);
        U().table(box, { columns: keys.map(k => ({ key: k, label: k, sort: r => r[k] })), rows: s.rows, search: true, empty: t('no_rows', 'Нет данных за выбранный период') });
      };
      if (sheets.length > 1) U().bindSeg(out, 'rs', show);
      show(0);
      if (aiText) drawAi();
    };
    const drawAi = () => { const b = $('[data-aibox]'); if (b) b.innerHTML = `<div class="mt" style="padding:14px;border-radius:14px;background:var(--soft)"><b class="small">${HR.icon('sparkle', 14)} ${t('ai', 'AI-резюме')}</b><div class="small" style="white-space:pre-wrap;margin-top:6px">${esc(aiText)}</div></div>`; };
    const aoa = s => (s.rows.length ? [Object.keys(s.rows[0]), ...s.rows.map(r => Object.values(r))] : [[t('no_rows', 'Нет данных за выбранный период')]]);
    $('[data-xl]').onclick = () => {
      if (!cur) return;
      const sh = { 'Сводка': [['Отчёт', cur.title], ['Фильтр', cur.filt], ['Сформирован', new Date().toLocaleString('ru-RU')], [], ...cur.summary.map(([l, v]) => [l, v])].concat(aiText ? [[], ['AI-резюме', aiText]] : []) };
      const used = new Set(['Сводка']);
      cur.sheets.forEach(s => { let n = s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31); while (used.has(n)) n = n.slice(0, 28) + '_' + used.size; used.add(n); sh[n] = aoa(s); });
      U().exportXLSX(`alfajr-${cur.type}-${cur.from}_${cur.to}`, sh);
      if (admin) HR.audit('report_export', 'report', null, { type: cur.type, format: 'xlsx', from: cur.from, to: cur.to });
    };
    $('[data-pdf]').onclick = () => {
      if (!cur) return;
      const tb = s => (s.rows.length ? `<table><thead><tr>${Object.keys(s.rows[0]).map(k => `<th>${esc(k)}</th>`).join('')}</tr></thead><tbody>${s.rows.map(r => `<tr>${Object.values(r).map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : `<p class="muted">${t('no_rows', 'Нет данных за выбранный период')}</p>`);
      const html = `<p class="muted">${esc(cur.filt)}</p><div style="display:flex;flex-wrap:wrap;gap:10px;margin:16px 0">${cur.summary.map(([l, v]) => `<div style="border:1px solid #e5ddd3;border-radius:12px;padding:10px 14px;min-width:150px"><div style="font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#B08D57;font-weight:700">${esc(l)}</div><div style="font-size:18px;font-weight:700;margin-top:2px">${esc(v)}</div></div>`).join('')}</div>` +
        (aiText ? `<div style="background:#F1E7DC;border-radius:12px;padding:12px 14px;margin-bottom:14px"><b>AI-резюме</b><div style="white-space:pre-wrap">${esc(aiText)}</div></div>` : '') +
        cur.sheets.map(s => `<h2 style="font-size:15px;margin:22px 0 4px;color:#6B4A35">${esc(s.name)} <span class="muted" style="font-weight:400">(${s.rows.length})</span></h2>${tb(s)}`).join('');
      U().printPDF(cur.title, html);
      if (admin) HR.audit('report_export', 'report', null, { type: cur.type, format: 'pdf', from: cur.from, to: cur.to });
    };
    if ($('[data-ai]')) $('[data-ai]').onclick = async () => {
      if (!cur) return;
      const b = $('[data-ai]'); b.disabled = true;
      const res = await HR.ai('report_summary', { facts: { report: cur.title, filter: cur.filt, period: { from: cur.from, to: cur.to }, summary: cur.summary, rows: cur.sheets.map(s => ({ sheet: s.name, count: s.rows.length })) } });
      b.disabled = false;
      if (res && res.ok) {
        const v = res.data ?? res.summary ?? res.text ?? res.result;
        aiText = typeof v === 'string' ? v : v && (v.summary || v.text || v.result) ? String(v.summary || v.text || v.result) : v != null ? JSON.stringify(v, null, 2) : t('ai_emp', 'AI вернул пустой ответ');
        drawAi();
      } else if (res && res.reason === 'not_configured') {
        const box = $('[data-aibox]'); if (box) box.innerHTML = `<div class="mt small muted" style="padding:12px;border-radius:14px;border:1px dashed var(--line2)">${t('ai_nc', 'AI не подключён: резюме недоступно. Чтобы включить, задайте ключ AI в edge-функции hr-ai (Supabase). Цифры отчёта выше рассчитаны из базы данных.')}</div>`;
      } else HR.ui.toast(t('ai_err', 'AI не смог сформировать резюме') + (res && res.reason ? ': ' + res.reason : ''), 'bad');
    };
  }

  /* ---------------- register ---------------- */
  HR.register({ id: 'overview', roles: ['admin'], render: el => renderOverview(el) });
  HR.register({ id: 'dashboard', roles: ['employee'], render: el => renderDashboard(el) });
  HR.register({ id: 'notifications', roles: ['admin', 'employee'], render: el => renderNotifications(el) });
  HR.register({ id: 'reports', roles: ['admin', 'employee'], render: (el, ctx) => renderReports(el, ctx) });
})();
