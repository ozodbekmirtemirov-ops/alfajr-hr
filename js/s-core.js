/* ALFAJR · SALES DEPARTMENT — s-core.js: роли, навигация, загрузка данных, единая модель расчёта показателей */
(function () {
  'use strict';
  var HR = window.HR, U = HR.ui, esc = HR.esc;
  var SL = HR.sales = { role: null, member: null, ready: false };

  /* ---------- i18n (архитектура под en/uz) ---------- */
  HR.i18n.add({
    en: { s_dash: 'Sales Dashboard', s_ops: 'Operators', s_funnel: 'Sales Funnel', s_lb: 'Leaderboard', s_plans: 'Plan & Targets', s_quality: 'Quality Control', s_activity: 'Daily Activity', s_revenue: 'Revenue Analytics', s_history: 'Sales History', s_payroll: 'Payroll', s_ai: 'AI Sales Assistant', s_integr: 'Integrations', s_reports: 'Reports', s_settings: 'Settings', s_my: 'My Office' },
    uz: { s_dash: 'Sotuv paneli', s_ops: 'Operatorlar', s_funnel: 'Sotuv voronkasi', s_lb: 'Reyting', s_plans: 'Reja va maqsadlar', s_quality: 'Sifat nazorati', s_activity: 'Kunlik faollik', s_revenue: 'Tushum tahlili', s_history: 'Sotuvlar tarixi', s_payroll: 'Ish haqi', s_ai: 'AI yordamchi', s_integr: 'Integratsiyalar', s_reports: 'Hisobotlar', s_settings: 'Sozlamalar', s_my: 'Mening kabinetim' }
  });

  /* ---------- навигация по ролям ---------- */
  var NAV = [
    ['s-dashboard', 'home', 's_dash', 'Sales Dashboard', ['ceo', 'rop', 'operator']],
    ['s-operators', 'users', 's_ops', 'Операторы', ['ceo', 'rop']],
    ['s-funnel', 'trend', 's_funnel', 'Воронка', ['ceo', 'rop', 'operator']],
    ['s-leaderboard', 'target', 's_lb', 'Рейтинг', ['ceo', 'rop', 'operator']],
    ['s-plans', 'calendar', 's_plans', 'План и цели', ['ceo', 'rop', 'operator']],
    ['s-quality', 'shield', 's_quality', 'Качество', ['ceo', 'rop', 'operator']],
    ['s-activity', 'clock', 's_activity', 'Активность', ['ceo', 'rop', 'operator']],
    ['s-revenue', 'wallet', 's_revenue', 'Выручка', ['ceo', 'rop']],
    ['s-history', 'list', 's_history', 'История продаж', ['ceo', 'rop', 'operator']],
    ['s-payroll', 'wallet', 's_payroll', 'Зарплата', ['ceo', 'rop', 'operator']],
    ['s-ai', 'sparkle', 's_ai', 'AI-помощник', ['ceo', 'rop']],
    ['s-reports', 'file', 's_reports', 'Отчёты', ['ceo', 'rop']],
    ['s-integrations', 'refresh', 's_integr', 'Интеграции', ['ceo']],
    ['s-settings', 'gear', 's_settings', 'Настройки', ['ceo']]
  ];
  HR.salesNav = function () {
    var r = SL.role;
    if (!r) return [['s-dashboard', 'home', 's_dash', 'Отдел продаж']];
    return NAV.filter(function (n) { return n[4].indexOf(r) >= 0; }).map(function (n) {
      if (r === 'operator' && n[0] === 's-dashboard') return [n[0], n[1], 's_my', 'Мой кабинет'];
      if (r !== 'ceo' && n[0] === 's-payroll') return [n[0], n[1], 's_payroll', 'Моя зарплата'];
      return n;
    });
  };
  SL.can = function (id) { var n = NAV.find(function (x) { return x[0] === id; }); return !!(n && SL.role && n[4].indexOf(SL.role) >= 0); };

  HR.salesInit = async function () {
    SL.role = null; SL.member = null; SL.ready = false; SL.err = null;
    try {
      var r = await HR.db.rpc('sl_my_role');
      if (r.error) throw r.error;
      SL.role = r.data || null; SL.ready = true;
      if (SL.role && SL.role !== 'ceo') {
        var m = await HR.db.from('sl_members').select('*').eq('employee_id', HR.uid).maybeSingle();
        SL.member = m.data || null;
      }
      var st = await HR.db.from('hr_settings').select('key,value').like('key', 'sales.%');
      SL.settings = {};
      (st.data || []).forEach(function (x) { SL.settings[x.key.slice(6)] = x.value; });
    } catch (e) { SL.err = e.message || String(e); }
  };
  SL.setting = function (k, d) { return SL.settings && SL.settings[k] != null ? SL.settings[k] : d; };
  SL.baseCur = function () { return SL.setting('base_currency', 'USD'); };
  SL.currencies = function () { return SL.setting('currencies', ['USD', 'UZS']); };

  /* страница-обёртка: проверяет роль и готовность базы */
  SL.page = function (id, title, sub, render) {
    HR.register({
      id: id, roles: ['admin', 'employee'], render: async function (el, ctx) {
        if (!SL.ready) {
          el.innerHTML = U.title({ eyebrow: 'SALES DEPARTMENT', title: 'Отдел продаж' }) + U.card(U.empty('Модуль ещё не подключён к базе', 'Администратору нужно выполнить файл <b>sql/sales.sql</b> в Supabase (см. ЗАПУСК.md).' + (SL.err ? '<div class="small muted mt">' + esc(SL.err) + '</div>' : '')));
          return;
        }
        if (!SL.role) {
          el.innerHTML = U.title({ eyebrow: 'SALES DEPARTMENT', title: 'Отдел продаж' }) + U.card(U.empty('Вы не состоите в отделе продаж', 'Доступ выдаёт CEO в разделе «Продажи → Настройки → Команды».'));
          return;
        }
        if (!SL.can(id)) { el.innerHTML = U.title({ eyebrow: 'SALES DEPARTMENT', title: 'Нет доступа' }) + U.card(U.empty('Этот раздел недоступен для вашей роли', '')); return; }
        el.innerHTML = U.title({ eyebrow: 'SALES DEPARTMENT · ' + SL.roleName(), title: typeof title === 'function' ? title(ctx) : title, sub: sub, actions: '<span id="sAct" class="row wrap"></span>' }) + '<div id="sBody"></div>';
        await render(el.querySelector('#sBody'), ctx, el.querySelector('#sAct'));
      }
    });
  };
  SL.roleName = function () { return { ceo: 'CEO', rop: 'РОП', operator: 'ОПЕРАТОР' }[SL.role] || ''; };

  /* ---------- форматирование денег (валюты никогда не смешиваются) ---------- */
  SL.money = function (n, cur) {
    n = Math.round((+n || 0) * 100) / 100; cur = cur || SL.baseCur();
    var s = Math.abs(n).toLocaleString('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).replace(/\s/g, '\u00a0');
    var sign = n < 0 ? '−' : '';
    if (cur === 'USD') return sign + '$' + s;
    if (cur === 'UZS') return sign + s + '\u00a0сум';
    return sign + s + ' ' + cur;
  };
  SL.pm = function (n, cur, inv) { var c = (+n || 0) === 0 ? '' : ((+n > 0) !== !!inv ? 'pos' : 'neg'); return '<span class="' + c + '">' + SL.money(n, cur) + '</span>'; };
  SL.pct = function (v) { return v == null || !isFinite(v) ? '—' : (Math.round(v * 10) / 10) + '%'; };
  SL.typeName = { sale: 'Продажа', gift: 'Hadya', refund: 'Возврат' };
  SL.typeBadge = function (t) { return U.badge(SL.typeName[t] || t, t === 'sale' ? 'ok' : t === 'gift' ? 'info' : 'bad'); };

  /* ---------- периоды ---------- */
  var PERIODS = [['today', 'Сегодня'], ['yesterday', 'Вчера'], ['week', 'Эта неделя'], ['month', 'Этот месяц'], ['custom', 'Период']];
  SL.range = function (k, f, t) {
    var d = HR.today();
    if (k === 'today') return { key: k, from: d, to: d };
    if (k === 'yesterday') { var y = HR.addDays(d, -1); return { key: k, from: y, to: y }; }
    if (k === 'week') return { key: k, from: HR.addDays(d, 1 - HR.weekday(d)), to: d };
    if (k === 'month') return { key: k, from: d.slice(0, 8) + '01', to: d };
    if (k === 'lastmonth') { var r = HR.monthRange(SL.ymShift(d.slice(0, 7), -1)); return { key: k, from: r.from, to: r.to }; }
    return { key: 'custom', from: f || d.slice(0, 8) + '01', to: t || d };
  };
  SL.prevRange = function (r) { var n = HR.daysBetween(r.from, r.to) + 1; return { from: HR.addDays(r.from, -n), to: HR.addDays(r.from, -1) }; };
  SL.ymShift = function (ym, k) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + k; y += Math.floor(m / 12); m = ((m % 12) + 12) % 12; return y + '-' + (m < 9 ? '0' : '') + (m + 1); };
  SL.ymLabel = function (ym) { return ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'][+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4); };
  SL.days = function (from, to) { var out = [], d = from; while (d <= to && out.length < 400) { out.push(d); d = HR.addDays(d, 1); } return out; };
  SL.rangeLabel = function (r) { return r.from === r.to ? HR.fmt.date(r.from) : HR.fmt.date(r.from) + ' — ' + HR.fmt.date(r.to); };

  /* фильтр-панель: период + (валюта) + (команда/оператор) */
  SL.filterBar = function (o) {
    o = o || {};
    var st = SL._f || (SL._f = { period: 'month', cur: SL.baseCur(), team: '', emp: '' });
    var r = SL.range(st.period, st.from, st.to);
    var html = '<div class="card sfilter"><div class="row wrap" style="gap:10px">' +
      '<div class="seg" data-seg="sp">' + PERIODS.map(function (p) { return '<button type="button" data-v="' + p[0] + '" class="' + (st.period === p[0] ? 'on' : '') + '">' + p[1] + '</button>'; }).join('') + '</div>' +
      '<span class="row ' + (st.period === 'custom' ? '' : 'hide') + '" data-cust><input type="date" class="inp" data-f value="' + r.from + '"><input type="date" class="inp" data-t value="' + r.to + '"></span>' +
      (o.currency !== false ? '<select class="inp" data-cur style="width:auto">' + SL.currencies().map(function (c) { return '<option ' + (c === st.cur ? 'selected' : '') + '>' + c + '</option>'; }).join('') + '</select>' : '') +
      (o.team && SL.role === 'ceo' ? '<select class="inp" data-team style="width:auto"><option value="">Все команды</option></select>' : '') +
      '<span class="small muted" data-lbl>' + esc(SL.rangeLabel(r)) + '</span></div></div>';
    return html;
  };
  SL.bindFilter = async function (root, cb) {
    var st = SL._f, w = root.querySelector('.sfilter'); if (!w) return;
    var fire = function () { var r = SL.range(st.period, st.from, st.to); w.querySelector('[data-lbl]').textContent = SL.rangeLabel(r); cb(Object.assign({}, r, { cur: st.cur, team: st.team })); };
    U.bindSeg(w, 'sp', function (v) { st.period = v; w.querySelector('[data-cust]').classList.toggle('hide', v !== 'custom'); fire(); });
    var f = w.querySelector('[data-f]'), t = w.querySelector('[data-t]');
    f.onchange = t.onchange = function () { if (f.value && t.value && f.value <= t.value) { st.from = f.value; st.to = t.value; fire(); } };
    var c = w.querySelector('[data-cur]'); if (c) c.onchange = function () { st.cur = c.value; fire(); };
    var tm = w.querySelector('[data-team]');
    if (tm) {
      var teams = await SL.teams();
      tm.innerHTML = '<option value="">Все команды</option>' + teams.map(function (x) { return '<option value="' + x.id + '" ' + (x.id === st.team ? 'selected' : '') + '>' + esc(x.name) + '</option>'; }).join('');
      tm.onchange = function () { st.team = tm.value; fire(); };
    }
    fire();
  };

  /* ---------- загрузка данных (RLS сам ограничивает видимость) ---------- */
  SL.all = async function (build) {
    var out = [], step = 1000;
    for (var i = 0; i < 200; i++) {
      var r = await build().range(i * step, i * step + step - 1);
      if (r.error) throw r.error;
      out = out.concat(r.data || []);
      if (!r.data || r.data.length < step) break;
    }
    return out;
  };
  var cache = {};
  SL.cached = function (k, f, ttl) {
    var c = cache[k]; if (c && Date.now() - c.t < (ttl || 60000)) return c.p;
    var p = f().catch(function (e) { delete cache[k]; throw e; }); cache[k] = { t: Date.now(), p: p }; return p;
  };
  SL.invalidate = function () { cache = {}; };
  SL.members = function () {
    return SL.cached('members', async function () {
      var m = await HR.db.from('sl_members').select('*'); if (m.error) throw m.error;
      var ids = m.data.map(function (x) { return x.employee_id; });
      var src = HR.isAdmin ? 'hr_profiles' : 'hr_directory';
      var p = ids.length ? await HR.db.from(src).select('*').in('id', ids) : { data: [] };
      var pm = {}; (p.data || []).forEach(function (x) { pm[x.id] = x; });
      return m.data.map(function (x) { return Object.assign({}, x, { p: pm[x.employee_id] || { id: x.employee_id, first_name: '—' } }); });
    });
  };
  SL.teams = function () { return SL.cached('teams', async function () { var r = await HR.db.from('sl_teams').select('*').order('name'); if (r.error) throw r.error; return r.data; }); };
  SL.people = async function () { var ms = await SL.members(), o = {}; ms.forEach(function (m) { o[m.employee_id] = m; }); return o; };
  SL.name = function (ppl, id) { var m = ppl[id]; return m ? HR.name(m.p) : (id === HR.uid ? HR.name(HR.me) : '—'); };
  SL.operators = async function (teamId) {
    var ms = await SL.members();
    return ms.filter(function (m) { return m.active && m.sales_role === 'operator' && (!teamId || m.team_id === teamId); });
  };

  SL.loadOps = function (from, to) {
    return SL.cached('ops:' + from + ':' + to, function () {
      return SL.all(function () { return HR.db.from('sl_operations').select('*').eq('status', 'active').gte('op_date', from).lte('op_date', to).order('op_date'); });
    }, 30000);
  };
  var tsFrom = function (d) { return d + 'T00:00:00+05:00'; }, tsTo = function (d) { return HR.addDays(d, 1) + 'T00:00:00+05:00'; };
  SL.localDate = function (ts) { return ts ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(ts)) : null; };
  SL.loadLeads = function (from, to) {
    return SL.cached('leads:' + from + ':' + to, function () {
      return SL.all(function () { return HR.db.from('sl_crm_leads').select('amo_id,name,price,stage,employee_id,loss_reason,created_at_crm,closed_at,first_contact_at,pipeline_id,status_id').gte('created_at_crm', tsFrom(from)).lt('created_at_crm', tsTo(to)); });
    }, 30000);
  };
  SL.loadTasks = function (from, to) {
    return SL.cached('tasks:' + from + ':' + to, function () {
      return SL.all(function () { return HR.db.from('sl_tasks').select('*').or('and(due_at.gte.' + tsFrom(from) + ',due_at.lt.' + tsTo(to) + '),and(created_at.gte.' + tsFrom(from) + ',created_at.lt.' + tsTo(to) + '),and(status.eq.open,due_at.lt.' + new Date().toISOString() + ')'); });
    }, 30000);
  };
  SL.loadCalls = function (from, to) {
    return SL.cached('calls:' + from + ':' + to, function () {
      return SL.all(function () { return HR.db.from('sl_crm_calls').select('amo_id,lead_id,employee_id,direction,duration_s,is_repeat,called_at,recording_url').gte('called_at', tsFrom(from)).lt('called_at', tsTo(to)); });
    }, 30000);
  };

  /* ---------- ЕДИНАЯ модель расчёта показателей ----------
     Sales Count  = число операций «Продажа»
     Gross Sales  = сумма продаж (в выбранной валюте)
     Refunds      = сумма возвратов, зарегистрированных в периоде
     Net Sales    = Gross − Refunds   (Hadya не входят)
     Total Issued = Sales + Gifts (штук)
     Conversion   = продажи / полученные лиды
  */
  SL.metrics = function (d, o) {
    o = o || {}; var cur = o.cur || SL.baseCur(), emp = o.emp, teamEmps = o.emps;
    var keep = function (id) { return (!emp || id === emp) && (!teamEmps || teamEmps[id]); };
    var m = { leads: 0, processed: 0, unprocessed: 0, sales: 0, salesCur: 0, gifts: 0, giftValue: 0, refundsCount: 0, gross: 0, refunds: 0, net: 0, avgCheck: null, conversion: null, issued: 0, tasksDone: 0, tasksOverdue: 0, tasksNew: 0, calls: 0, repeatCalls: 0, lost: 0, otherCur: {} };
    (d.ops || []).forEach(function (x) {
      if (!keep(x.employee_id)) return;
      var a = +x.amount;
      if (x.type === 'sale') { m.sales++; if (x.currency === cur) { m.salesCur++; m.gross += a; } else m.otherCur[x.currency] = (m.otherCur[x.currency] || 0) + a; }
      else if (x.type === 'gift') { m.gifts++; if (x.currency === cur) m.giftValue += a; }
      else if (x.type === 'refund') { m.refundsCount++; if (x.currency === cur) m.refunds += a; else m.otherCur[x.currency] = (m.otherCur[x.currency] || 0) - a; }
    });
    m.gross = Math.round(m.gross * 100) / 100; m.refunds = Math.round(m.refunds * 100) / 100;
    m.net = Math.round((m.gross - m.refunds) * 100) / 100;
    m.avgCheck = m.salesCur ? m.gross / m.salesCur : null;
    m.issued = m.sales + m.gifts;
    (d.leads || []).forEach(function (l) { if (!keep(l.employee_id)) return; m.leads++; if (l.first_contact_at) m.processed++; if (l.stage === 'lost') m.lost++; });
    m.unprocessed = m.leads - m.processed;
    m.conversion = m.leads ? m.sales / m.leads * 100 : null;
    var now = new Date().toISOString(), from = d.from, to = d.to;
    (d.tasks || []).forEach(function (t) {
      if (!keep(t.employee_id) || t.status === 'cancelled') return;
      var ld = SL.localDate(t.done_at), cd = SL.localDate(t.created_at);
      if (t.status === 'done' && ld && ld >= from && ld <= to) m.tasksDone++;
      if (t.status === 'open' && t.due_at && t.due_at < now) m.tasksOverdue++;
      if (cd && cd >= from && cd <= to) m.tasksNew++;
    });
    (d.calls || []).forEach(function (c) { if (!keep(c.employee_id)) return; m.calls++; if (c.is_repeat) m.repeatCalls++; });
    return m;
  };
  SL.load = async function (r) {
    var res = await Promise.all([SL.loadOps(r.from, r.to), SL.loadLeads(r.from, r.to).catch(function () { return []; }), SL.loadTasks(r.from, r.to).catch(function () { return []; }), SL.loadCalls(r.from, r.to).catch(function () { return []; })]);
    return { from: r.from, to: r.to, ops: res[0], leads: res[1], tasks: res[2], calls: res[3] };
  };
  SL.teamEmps = async function (teamId) {
    if (!teamId) return null;
    var ms = await SL.members(), o = {}; ms.forEach(function (m) { if (m.team_id === teamId) o[m.employee_id] = 1; }); return o;
  };
  /* ряды по дням */
  SL.series = function (d, days, cur, filter) {
    var idx = {}; days.forEach(function (x, i) { idx[x] = i; });
    var z = function () { return days.map(function () { return 0; }); };
    var s = { sales: z(), gross: z(), refunds: z(), net: z(), gifts: z(), leads: z(), processed: z() };
    (d.ops || []).forEach(function (x) {
      if (filter && !filter(x.employee_id)) return; var i = idx[x.op_date]; if (i == null) return;
      if (x.type === 'sale') { s.sales[i]++; if (x.currency === cur) { s.gross[i] += +x.amount; s.net[i] += +x.amount; } }
      if (x.type === 'gift') s.gifts[i]++;
      if (x.type === 'refund' && x.currency === cur) { s.refunds[i] += +x.amount; s.net[i] -= +x.amount; }
    });
    (d.leads || []).forEach(function (l) {
      if (filter && !filter(l.employee_id)) return; var i = idx[SL.localDate(l.created_at_crm)]; if (i == null) return;
      s.leads[i]++; if (l.first_contact_at) s.processed[i]++;
    });
    s.conv = days.map(function (_, i) { return s.leads[i] ? Math.round(s.sales[i] / s.leads[i] * 1000) / 10 : 0; });
    return s;
  };
  SL.dlabel = function (d) { var p = d.split('-'); return (+p[2]) + '.' + p[1]; };

  /* KPI-плитка с переходом к подробному отчёту */
  SL.kpi = function (label, value, sub, href, tone) {
    return '<a class="card stat skpi ' + (tone || '') + '" ' + (href ? 'href="' + href + '"' : '') + '><div class="l">' + esc(label) + '</div><div class="v">' + value + '</div>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + '</a>';
  };
  SL.delta = function (cur, prev, inv) {
    if (prev == null || cur == null) return '';
    if (!prev) return cur ? '<span class="small muted">новое</span>' : '';
    var p = (cur - prev) / Math.abs(prev) * 100, good = inv ? p < 0 : p > 0;
    return '<span class="small ' + (Math.abs(p) < 0.5 ? 'muted' : good ? 'pos' : 'neg') + '">' + (p > 0 ? '▲ ' : p < 0 ? '▼ ' : '') + Math.abs(Math.round(p)) + '% к пред. периоду</span>';
  };
  SL.fail = function (e) { U.toast(e && e.message ? e.message : String(e), 'bad'); };
  SL.rpc = async function (fn, args) { var r = await HR.db.rpc(fn, args); if (r.error) throw r.error; return r.data; };
  SL.invoke = async function (fn, body) {
    try {
      var r = await HR.db.functions.invoke(fn, { body: body });
      if (r.error) {
        var msg = r.error.message || '';
        try { var ctx = r.error.context; if (ctx && ctx.json) { var j = await ctx.json(); if (j && j.reason) return { ok: false, reason: j.reason }; } } catch (_) { }
        return { ok: false, reason: /Failed to send|not found|404/i.test(msg) ? 'Функция «' + fn + '» не развёрнута в Supabase' : msg };
      }
      return r.data || { ok: false, reason: 'Пустой ответ' };
    } catch (e) { return { ok: false, reason: e.message }; }
  };
  SL.empOptions = async function (o) {
    o = o || {}; var ms = await SL.members();
    return ms.filter(function (m) { return m.active && (!o.role || m.sales_role === o.role); }).map(function (m) { return { v: m.employee_id, l: HR.name(m.p) + (m.code ? ' · ' + m.code : '') }; });
  };
  SL.exportRows = function (name, header, rows, kind) {
    if (kind === 'xlsx') return U.exportXLSX(name + '.xlsx', { [name.slice(0, 31)]: [header].concat(rows) });
    if (kind === 'pdf') return U.printPDF(name, '<table><thead><tr>' + header.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table>');
    return U.exportCSV(name, [header].concat(rows));
  };
  SL.exportMenu = function (name, header, rowsFn) {
    var s = U.sheet('<h2>Экспорт</h2><p class="muted small">' + esc(name) + '</p><div class="list"><a class="it" data-k="xlsx"><div class="m"><b>Excel (.xlsx)</b></div></a><a class="it" data-k="csv"><div class="m"><b>CSV</b></div></a><a class="it" data-k="pdf"><div class="m"><b>PDF (печать)</b></div></a></div>');
    s.el.querySelectorAll('[data-k]').forEach(function (a) { a.onclick = async function () { s.close(); SL.exportRows(name, header, await rowsFn(), a.dataset.k); }; });
  };

  /* живое обновление при новой продаже */
  var ch;
  SL.live = function (cb) {
    try { if (ch) HR.db.removeChannel(ch); ch = HR.db.channel('sl-ops').on('postgres_changes', { event: '*', schema: 'public', table: 'sl_operations' }, function () { SL.invalidate(); cb(); }).subscribe(); } catch (e) { }
  };
})();
