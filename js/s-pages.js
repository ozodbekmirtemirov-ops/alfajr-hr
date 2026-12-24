/* ALFAJR · SALES DEPARTMENT — s-pages.js: Dashboard / Мой кабинет, Операторы, Воронка, Рейтинг, Планы */
(function () {
  'use strict';
  var HR = window.HR, U = HR.ui, esc = HR.esc, SL = HR.sales;
  var C = U.chart;

  /* ================= DASHBOARD ================= */
  SL.page('s-dashboard', function () { return SL.role === 'operator' ? 'Мой кабинет' : 'Дашборд продаж'; }, null, async function (el) {
    if (SL.role === 'operator') return myCabinet(el);
    el.innerHTML = SL.filterBar({ team: true }) + (SL.role === 'ceo' ? '<div id="dInt"></div>' : '') + '<div id="dKpi" class="mt"></div><div id="dCh"></div>';
    if (SL.role === 'ceo') intStrip(el.querySelector('#dInt'));
    var draw = async function (r) {
      var k = el.querySelector('#dKpi'); k.innerHTML = U.skeleton(3);
      try {
        var emps = await SL.teamEmps(r.team), pr = SL.prevRange(r);
        var res = await Promise.all([SL.load(r), SL.load(pr)]), d = res[0], dp = res[1];
        var m = SL.metrics(d, { cur: r.cur, emps: emps }), mp = SL.metrics(dp, { cur: r.cur, emps: emps });
        var other = Object.keys(m.otherCur).filter(function (c) { return Math.abs(m.otherCur[c]) > 0; });
        k.innerHTML =
          '<div class="grid g4">' +
          SL.kpi('Лиды', HR.fmt.num(m.leads), SL.delta(m.leads, mp.leads), '#/s-funnel') +
          SL.kpi('Обработано лидов', HR.fmt.num(m.processed), m.leads ? SL.pct(m.processed / m.leads * 100) + ' от лидов' : '', '#/s-activity') +
          SL.kpi('Не обработано', HR.fmt.num(m.unprocessed), '', '#/s-activity', m.unprocessed ? 'warnk' : '') +
          SL.kpi('Продажи', HR.fmt.num(m.sales), SL.delta(m.sales, mp.sales), '#/s-history?type=sale') +
          SL.kpi('Конверсия', SL.pct(m.conversion), 'продажи / лиды', '#/s-funnel') +
          SL.kpi('Сумма продаж', SL.money(m.gross, r.cur), SL.delta(m.gross, mp.gross), '#/s-revenue') +
          SL.kpi('Возвраты', '<span class="neg">' + SL.money(m.refunds, r.cur) + '</span>', m.refundsCount + ' шт.', '#/s-history?type=refund') +
          SL.kpi('Чистая выручка', '<span class="pos">' + SL.money(m.net, r.cur) + '</span>', SL.delta(m.net, mp.net), '#/s-revenue') +
          SL.kpi('Средний чек', m.avgCheck == null ? '—' : SL.money(m.avgCheck, r.cur), '', '#/s-revenue') +
          SL.kpi('Подарки (Hadya)', HR.fmt.num(m.gifts), m.giftValue ? 'стоимость ' + SL.money(m.giftValue, r.cur) : 'не входят в выручку', '#/s-history?type=gift') +
          SL.kpi('Всего выдано', HR.fmt.num(m.issued), 'продажи + подарки', '#/s-history') +
          SL.kpi('Выполнено задач', HR.fmt.num(m.tasksDone), '', '#/s-activity') +
          SL.kpi('Просрочено задач', '<span class="' + (m.tasksOverdue ? 'neg' : '') + '">' + HR.fmt.num(m.tasksOverdue) + '</span>', '', '#/s-activity') +
          '</div>' + (other.length ? '<p class="small muted">Также есть операции в других валютах: ' + other.map(function (c) { return SL.money(m.otherCur[c], c); }).join(', ') + ' — выберите валюту в фильтре, валюты не суммируются.</p>' : '');
        charts(el.querySelector('#dCh'), d, r, emps, m, mp);
      } catch (e) { k.innerHTML = U.card(U.empty('Ошибка загрузки', esc(e.message))); }
    };
    await SL.bindFilter(el, draw);
    SL.live(function () { SL.bindFilter(el, draw); });
  });

  async function intStrip(box) {
    var r = await HR.db.from('sl_integrations').select('*');
    if (r.error || !r.data) return;
    var nm = { telegram: 'Telegram-бот', amocrm: 'amoCRM', ai: 'AI' }, tone = { connected: 'ok', disconnected: 'bad', error: 'bad', not_configured: '' }, st = { connected: 'Подключено', disconnected: 'Disconnected', error: 'Ошибка', not_configured: 'Не подключено' };
    box.innerHTML = '<div class="row wrap mt" style="gap:8px">' + r.data.filter(function (x) { return x.key !== 'ai'; }).map(function (x) {
      return '<a href="#/s-integrations" class="badge ' + (tone[x.status] || '') + '" style="padding:7px 12px">' + nm[x.key] + ': ' + st[x.status] + (x.last_sync_at ? ' · синхр. ' + HR.fmt.dt(x.last_sync_at) : x.last_event_at ? ' · ' + HR.fmt.dt(x.last_event_at) : '') + '</a>';
    }).join('') + '</div>';
  }

  async function charts(box, d, r, emps, m, mp) {
    var days = SL.days(r.from, r.to), filt = emps ? function (id) { return emps[id]; } : null, s = SL.series(d, days, r.cur, filt), lab = days.map(SL.dlabel);
    var ppl = await SL.people(), byOp = {};
    d.ops.forEach(function (x) {
      if (filt && !filt(x.employee_id)) return;
      var o = byOp[x.employee_id] || (byOp[x.employee_id] = { sales: 0, net: 0, gifts: 0, leads: 0 });
      if (x.type === 'sale') { o.sales++; if (x.currency === r.cur) o.net += +x.amount; }
      if (x.type === 'refund' && x.currency === r.cur) o.net -= +x.amount;
      if (x.type === 'gift') o.gifts++;
    });
    d.leads.forEach(function (l) { if (!l.employee_id || (filt && !filt(l.employee_id))) return; (byOp[l.employee_id] || (byOp[l.employee_id] = { sales: 0, net: 0, gifts: 0, leads: 0 })).leads++; });
    var ops = Object.keys(byOp).sort(function (a, b) { return byOp[b].net - byOp[a].net; }).slice(0, 15);
    box.innerHTML = '<div class="grid g2 mt">' +
      U.card('<div id="c1"></div>', { title: 'Продажи по дням' }) + U.card('<div id="c2"></div>', { title: 'Выручка по дням, ' + r.cur }) +
      U.card('<div id="c3"></div>', { title: 'Конверсия по дням' }) + U.card('<div id="c4"></div>', { title: 'Обработанные лиды' }) +
      U.card('<div id="c5"></div>', { title: 'Продажи каждого оператора' }) + U.card('<div id="c7"></div>', { title: 'Текущий период vs предыдущий' }) +
      '</div>' + U.card('<div id="c6"></div>', { title: 'Сравнение операторов', cls: 'mt' });
    C.bar(box.querySelector('#c1'), { labels: lab, series: [{ name: 'Продажи', values: s.sales }, { name: 'Hadya', values: s.gifts, color: '#3A6EA5' }], stacked: true });
    C.line(box.querySelector('#c2'), { labels: lab, series: [{ name: 'Продажи, сумма', values: s.gross, color: '#B08D57' }, { name: 'Чистая выручка', values: s.net, color: '#2E7D50' }, { name: 'Возвраты', values: s.refunds, color: '#B5402F' }] });
    C.line(box.querySelector('#c3'), { labels: lab, series: [{ name: 'Конверсия', values: s.conv }], suffix: '%' });
    C.bar(box.querySelector('#c4'), { labels: lab, series: [{ name: 'Получено', values: s.leads, color: '#8C7F74' }, { name: 'Обработано', values: s.processed, color: '#6B4A35' }] });
    if (ops.length) C.bar(box.querySelector('#c5'), { labels: ops.map(function (id) { var n = SL.name(ppl, id).split(' '); return (n[0] || '').slice(0, 9) + (n[1] ? ' ' + n[1][0] + '.' : ''); }), series: [{ name: 'Продажи', values: ops.map(function (id) { return byOp[id].sales; }) }] });
    else box.querySelector('#c5').innerHTML = U.empty('Нет продаж за период', '');
    C.bar(box.querySelector('#c7'), { labels: ['Продажи', 'Лиды', 'Обработано', 'Hadya'], series: [{ name: 'Пред. период', values: [mp.sales, mp.leads, mp.processed, mp.gifts], color: '#C9B8A6' }, { name: 'Текущий', values: [m.sales, m.leads, m.processed, m.gifts], color: '#6B4A35' }] });
    U.table(box.querySelector('#c6'), {
      rows: ops.map(function (id) { var o = byOp[id]; return { id: id, name: SL.name(ppl, id), sales: o.sales, net: o.net, gifts: o.gifts, leads: o.leads, conv: o.leads ? o.sales / o.leads * 100 : null }; }),
      columns: [{ label: 'Оператор', key: 'name' }, { label: 'Лиды', key: 'leads' }, { label: 'Продажи', key: 'sales' }, { label: 'Конверсия', key: 'conv', render: function (x) { return SL.pct(x.conv); }, sort: function (x) { return x.conv || 0; } }, { label: 'Чистая выручка, ' + r.cur, key: 'net', render: function (x) { return SL.pm(x.net, r.cur); } }, { label: 'Hadya', key: 'gifts' }],
      onRow: function (x) { HR.go('#/s-operators/' + x.id); }, empty: 'Нет данных за период'
    });
  }

  /* ================= МОЙ КАБИНЕТ (оператор) ================= */
  async function myCabinet(el) {
    el.innerHTML = SL.filterBar() + '<div id="mK" class="mt"></div><div id="mPay" class="mt"></div><div id="mCh"></div>';
    var draw = async function (r) {
      var k = el.querySelector('#mK'); k.innerHTML = U.skeleton(3);
      try {
        var d = await SL.load(r), m = SL.metrics(d, { cur: r.cur, emp: HR.uid });
        var plans = (await HR.db.from('sl_plans').select('*').eq('scope', 'operator').eq('employee_id', HR.uid).lte('period_start', r.to).gte('period_end', r.from)).data || [];
        var plan = plans.find(function (p) { return p.currency === r.cur; });
        var lb = []; try { lb = await SL.rpc('sl_leaderboard', { p_from: r.from, p_to: r.to, p_currency: r.cur }); } catch (e) { }
        var me = lb.find(function (x) { return x.is_me; });
        var planFact = plan ? await planFactFor(plan) : null;
        k.innerHTML = '<div class="grid g4">' +
          SL.kpi('Мои лиды', HR.fmt.num(m.leads), m.unprocessed ? m.unprocessed + ' не обработано' : 'все обработаны', '#/s-activity') +
          SL.kpi('Мои продажи', HR.fmt.num(m.sales), SL.money(m.gross, r.cur), '#/s-history?type=sale') +
          SL.kpi('Мои подарки (Hadya)', HR.fmt.num(m.gifts), 'не входят в выручку', '#/s-history?type=gift') +
          SL.kpi('Мои возвраты', '<span class="neg">' + SL.money(m.refunds, r.cur) + '</span>', m.refundsCount + ' шт.', '#/s-history?type=refund') +
          SL.kpi('Чистая выручка', '<span class="pos">' + SL.money(m.net, r.cur) + '</span>', '', '#/s-history') +
          SL.kpi('Моя конверсия', SL.pct(m.conversion), m.sales + ' из ' + m.leads + ' лидов', '#/s-funnel') +
          SL.kpi('Мой план', plan ? SL.money(plan.target_amount, plan.currency) : '—', plan ? HR.fmt.date(plan.period_start) + ' — ' + HR.fmt.date(plan.period_end) : 'план не назначен', '#/s-plans') +
          SL.kpi('Выполнение плана', planFact ? SL.pct(planFact.pct) : '—', planFact ? U.prog(planFact.pct) : '', '#/s-plans') +
          SL.kpi('Мой рейтинг', me ? me.rnk + ' место' : '—', me ? 'из ' + me.total + ' операторов' : '', '#/s-leaderboard') +
          '</div>';
        var days = SL.days(r.from, r.to), s = SL.series(d, days, r.cur, function (id) { return id === HR.uid; });
        el.querySelector('#mCh').innerHTML = U.card('<div id="mc1"></div>', { title: 'Мои продажи по дням', cls: 'mt' });
        C.bar(el.querySelector('#mc1'), { labels: days.map(SL.dlabel), series: [{ name: 'Продажи', values: s.sales }, { name: 'Hadya', values: s.gifts, color: '#3A6EA5' }], stacked: true });
      } catch (e) { k.innerHTML = U.card(U.empty('Ошибка загрузки', esc(e.message))); }
    };
    payMini(el.querySelector('#mPay'));
    await SL.bindFilter(el, draw);
  }
  async function payMini(box) {
    try {
      var p = await SL.rpc('sl_payroll_preview', { p_emp: HR.uid, p_period: HR.ym() });
      if (!p || p.status === 'pending') { box.innerHTML = U.card(U.empty('Зарплатные условия ещё не настроены', 'CEO настроит процентные диапазоны комиссии.'), { title: 'Мой заработок за ' + SL.ymLabel(HR.ym()) }); return; }
      var c = p.currency;
      box.innerHTML = U.card('<div class="grid g4 mini">' +
        U.stat('Оклад (в HR)', SL.money(HR.me.salary || 0, 'USD')) + U.stat('Комиссия (' + SL.pct(+p.rate) + ')', SL.money(p.commission, c)) +
        U.stat('Бонусы', '<span class="pos">' + SL.money(p.bonuses, c) + '</span>') + U.stat('Штрафы', '<span class="neg">' + SL.money(p.penalties, c) + '</span>') +
        '</div><div class="row wrap mt" style="justify-content:space-between"><div><div class="small muted">Заработок по продажам (без оклада)</div><div class="bignum">' + SL.money(p.earned, c) + '</div></div>' +
        (p.to_next_tier != null ? '<div class="small">До следующего уровня (' + SL.pct(+p.next_tier_rate) + '): <b>' + SL.money(p.to_next_tier, c) + '</b> Net Sales</div>' : '<div class="small muted">Максимальный уровень комиссии</div>') +
        '<a class="btn sm" href="#/s-payroll">Подробнее</a></div>', { title: 'Мой заработок за ' + SL.ymLabel(HR.ym()) + ' (предварительно)' });
    } catch (e) { box.innerHTML = ''; }
  }

  /* факт по плану */
  async function planFactFor(p) {
    var r = { from: p.period_start, to: p.period_end }, d = await SL.load(r);
    var o = { cur: p.currency };
    if (p.scope === 'operator') o.emp = p.employee_id;
    if (p.scope === 'team') o.emps = await SL.teamEmps(p.team_id);
    var m = SL.metrics(d, o), today = HR.today();
    var total = HR.daysBetween(p.period_start, p.period_end) + 1, passed = Math.max(0, Math.min(total, HR.daysBetween(p.period_start, today < p.period_end ? today : p.period_end) + 1));
    var forecast = passed ? m.net / passed * total : 0;
    return { m: m, pct: p.target_amount ? m.net / p.target_amount * 100 : null, left: p.target_amount ? Math.max(0, p.target_amount - m.net) : null, forecast: forecast, passed: passed, total: total, perDay: p.target_amount && total > passed ? Math.max(0, p.target_amount - m.net) / (total - passed) : null };
  }
  SL.planFactFor = planFactFor;

  /* ================= ОПЕРАТОРЫ ================= */
  SL.page('s-operators', function (ctx) { return ctx.params[0] ? 'Профиль оператора' : 'Операторы'; }, null, async function (el, ctx) {
    if (ctx.params[0]) return profile(el, ctx.params[0]);
    el.innerHTML = SL.filterBar({ team: true }) + '<div id="oL" class="card mt"></div>';
    var draw = async function (r) {
      var box = el.querySelector('#oL'); box.innerHTML = U.skeleton(5);
      var ops = await SL.operators(r.team || null), d = await SL.load(r), teams = await SL.teams(), tn = {};
      teams.forEach(function (t) { tn[t.id] = t.name; });
      var rows = ops.map(function (o) { var m = SL.metrics(d, { cur: r.cur, emp: o.employee_id }); return Object.assign({ id: o.employee_id, name: HR.name(o.p), team: tn[o.team_id] || '—', p: o.p }, m); });
      U.table(box, {
        rows: rows, search: function (x) { return x.name + ' ' + x.team; }, exportName: 'operators_' + r.from + '_' + r.to,
        columns: [
          { label: 'Оператор', key: 'name', render: function (x) { return '<div class="row">' + U.av(x.p, 30) + '<b>' + esc(x.name) + '</b></div>'; }, sort: function (x) { return x.name; } },
          { label: 'Команда', key: 'team' }, { label: 'Лиды', key: 'leads' }, { label: 'Обработано', key: 'processed' },
          { label: 'Не обработано', key: 'unprocessed', render: function (x) { return x.unprocessed ? '<span class="neg">' + x.unprocessed + '</span>' : '0'; }, sort: function (x) { return x.unprocessed; } },
          { label: 'Звонки', key: 'calls' }, { label: 'Продажи', key: 'sales' }, { label: 'Конверсия', key: 'conversion', render: function (x) { return SL.pct(x.conversion); }, sort: function (x) { return x.conversion || 0; } },
          { label: 'Чистая выручка, ' + r.cur, key: 'net', render: function (x) { return SL.pm(x.net, r.cur); }, sort: function (x) { return x.net; } },
          { label: 'Возвраты', key: 'refunds', render: function (x) { return x.refunds ? '<span class="neg">' + SL.money(x.refunds, r.cur) + '</span>' : '—'; }, sort: function (x) { return x.refunds; } },
          { label: 'Hadya', key: 'gifts' }, { label: 'Просрочено', key: 'tasksOverdue' }
        ],
        onRow: function (x) { HR.go('#/s-operators/' + x.id); }, empty: 'Операторы не назначены. CEO добавляет их в «Настройки → Команды».'
      });
    };
    await SL.bindFilter(el, draw);
  });

  async function profile(el, id) {
    if (SL.role === 'operator' && id !== HR.uid) { el.innerHTML = U.card(U.empty('Нет доступа', '')); return; }
    var ppl = await SL.people(), m0 = ppl[id], teams = await SL.teams();
    if (!m0) { el.innerHTML = U.card(U.empty('Оператор не найден или недоступен', '')); return; }
    var team = teams.find(function (t) { return t.id === m0.team_id; }), rop = team && ppl[team.rop_id];
    el.innerHTML = U.card('<div class="row" style="gap:16px">' + U.av(m0.p, 64) + '<div style="flex:1"><h2 style="margin:0">' + esc(HR.name(m0.p)) + '</h2><div class="muted small">' + esc(m0.p.position || (m0.sales_role === 'rop' ? 'Руководитель отдела продаж' : 'Оператор')) + '</div>' +
      '<div class="row wrap small mt" style="gap:14px"><span>Команда: <b>' + esc(team ? team.name : '—') + '</b></span><span>Руководитель: <b>' + esc(rop ? HR.name(rop.p) : '—') + '</b></span>' + (m0.code ? '<span>Код: <b>' + esc(m0.code) + '</b></span>' : '') + '</div></div><a class="btn sm" href="#/s-operators">Все операторы</a></div>') +
      SL.filterBar() + '<div id="pK" class="mt"></div><div id="pC"></div>';
    var draw = async function (r) {
      var box = el.querySelector('#pK'); box.innerHTML = U.skeleton(4);
      var d = await SL.load(r), m = SL.metrics(d, { cur: r.cur, emp: id });
      var reasons = {}; d.leads.forEach(function (l) { if (l.employee_id === id && l.stage === 'lost') { var k = l.loss_reason || 'Причина не указана'; reasons[k] = (reasons[k] || 0) + 1; } });
      box.innerHTML = '<div class="grid g4">' +
        U.stat('Получено лидов', HR.fmt.num(m.leads)) + U.stat('Обработано', HR.fmt.num(m.processed)) + U.stat('Не обработано', '<span class="' + (m.unprocessed ? 'neg' : '') + '">' + m.unprocessed + '</span>') +
        U.stat('Звонки', HR.fmt.num(m.calls), 'повторных: ' + m.repeatCalls) + U.stat('Продажи', HR.fmt.num(m.sales)) + U.stat('Конверсия', SL.pct(m.conversion)) +
        U.stat('Сумма продаж', SL.money(m.gross, r.cur)) + U.stat('Сумма возвратов', '<span class="neg">' + SL.money(m.refunds, r.cur) + '</span>') + U.stat('Чистая выручка', '<span class="pos">' + SL.money(m.net, r.cur) + '</span>') +
        U.stat('Средний чек', m.avgCheck == null ? '—' : SL.money(m.avgCheck, r.cur)) + U.stat('Подарки (Hadya)', HR.fmt.num(m.gifts)) + U.stat('Выдано всего', HR.fmt.num(m.issued), 'продажи + подарки') +
        U.stat('Просроченные задачи', '<span class="' + (m.tasksOverdue ? 'neg' : '') + '">' + m.tasksOverdue + '</span>') + U.stat('Потерянные клиенты', HR.fmt.num(m.lost)) + '</div>';
      var days = SL.days(r.from, r.to), s = SL.series(d, days, r.cur, function (x) { return x === id; });
      var c = el.querySelector('#pC');
      c.innerHTML = '<div class="grid g2 mt">' + U.card('<div id="p1"></div>', { title: 'Продажи и выручка по дням' }) + U.card(Object.keys(reasons).length ? '<div class="list">' + Object.keys(reasons).sort(function (a, b) { return reasons[b] - reasons[a]; }).map(function (k) { return '<div class="it"><div class="m"><b>' + esc(k) + '</b></div><b>' + reasons[k] + '</b></div>'; }).join('') + '</div>' : U.empty('Потерянных клиентов нет', 'Данные берутся из amoCRM.'), { title: 'Причины потери клиентов' }) + '</div>' +
        U.card('<div id="p2"></div>', { title: 'История операций', cls: 'mt' });
      C.line(c.querySelector('#p1'), { labels: days.map(SL.dlabel), series: [{ name: 'Чистая выручка, ' + r.cur, values: s.net, color: '#2E7D50' }, { name: 'Продажи, сумма', values: s.gross, color: '#B08D57' }] });
      var ops = d.ops.filter(function (x) { return x.employee_id === id; }).reverse();
      U.table(c.querySelector('#p2'), {
        rows: ops, columns: [{ label: 'Дата', key: 'op_date', render: function (x) { return HR.fmt.date(x.op_date); } }, { label: 'Тип', key: 'type', render: function (x) { return SL.typeBadge(x.type); } }, { label: 'ID', key: 'ext_id' }, { label: 'Клиент', key: 'client_name' }, { label: 'Продукт', key: 'product_name' }, { label: 'Сумма', key: 'amount', render: function (x) { return SL.pm(x.type === 'refund' ? -x.amount : x.type === 'gift' ? 0 : x.amount, x.currency) + (x.type === 'gift' ? ' <span class="small muted">(' + SL.money(x.amount, x.currency) + ')</span>' : ''); }, sort: function (x) { return +x.amount; } }],
        empty: 'Нет операций за период'
      });
    };
    await SL.bindFilter(el, draw);
  }

  /* ================= ВОРОНКА ================= */
  var STAGES = [['new', 'New Leads'], ['contacted', 'Contacted'], ['in_progress', 'In Progress'], ['interested', 'Interested'], ['negotiation', 'Negotiation'], ['won', 'Successful Sales'], ['lost', 'Lost']];
  var ORDER = { new: 0, contacted: 1, in_progress: 2, interested: 3, negotiation: 4, won: 5 };
  SL.page('s-funnel', 'Воронка продаж', 'По данным amoCRM. Успешные продажи сверяются с Telegram Sales Bot.', async function (el) {
    el.innerHTML = SL.filterBar({ team: true, currency: false }) + '<div id="fB" class="mt"></div>';
    var draw = async function (r) {
      var box = el.querySelector('#fB'); box.innerHTML = U.skeleton(5);
      var emps = await SL.teamEmps(r.team), leads = (await SL.loadLeads(r.from, r.to)).filter(function (l) { return (!emps || emps[l.employee_id]) && (SL.role !== 'operator' || l.employee_id === HR.uid); });
      if (!leads.length) {
        var it = await HR.db.from('sl_integrations').select('status').eq('key', 'amocrm').maybeSingle();
        box.innerHTML = U.card(U.empty('Нет лидов за период', it.data && it.data.status === 'connected' ? 'Синхронизация amoCRM работает, но за выбранный период лидов нет.' : 'amoCRM ещё не подключён. Воронка строится только на реальных данных amoCRM.', SL.role === 'ceo' ? '<a class="btn" href="#/s-integrations">Подключить amoCRM</a>' : ''));
        return;
      }
      // история статусов
      var ids = leads.map(function (l) { return l.amo_id; }), ev = [];
      for (var i = 0; i < ids.length; i += 300) { var q = await HR.db.from('sl_crm_lead_events').select('lead_id,from_stage,to_stage,created_at_crm').in('lead_id', ids.slice(i, i + 300)).order('created_at_crm'); ev = ev.concat(q.data || []); }
      var byLead = {}; ev.forEach(function (e) { (byLead[e.lead_id] = byLead[e.lead_id] || []).push(e); });
      var reached = [0, 0, 0, 0, 0, 0], lostAt = [0, 0, 0, 0, 0, 0], dur = {}, reasons = {}, lost = 0;
      leads.forEach(function (l) {
        var es = byLead[l.amo_id] || [], max = 0, lostFrom = null;
        es.forEach(function (e) { if (ORDER[e.to_stage] != null) max = Math.max(max, ORDER[e.to_stage]); if (e.to_stage === 'lost') lostFrom = e.from_stage; });
        if (ORDER[l.stage] != null) max = Math.max(max, ORDER[l.stage]);
        for (var k = 0; k <= max; k++) reached[k]++;
        if (l.stage === 'lost') { lost++; var at = ORDER[lostFrom] != null ? ORDER[lostFrom] : max; lostAt[at]++; var rr = l.loss_reason || 'Не указана'; reasons[rr] = (reasons[rr] || 0) + 1; }
        // время на этапах
        var t0 = l.created_at_crm, st = 'new';
        es.forEach(function (e) { var h = (new Date(e.created_at_crm) - new Date(t0)) / 36e5; if (h >= 0) (dur[st] = dur[st] || []).push(h); t0 = e.created_at_crm; st = e.to_stage; });
      });
      var avg = function (a) { return a && a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; };
      var fmtH = function (h) { return h == null ? '—' : h < 24 ? Math.round(h) + ' ч' : (Math.round(h / 24 * 10) / 10) + ' дн'; };
      var mx = Math.max(1, reached[0]);
      var rec = await HR.db.from('sl_reconciliation').select('*');
      var won = leads.filter(function (l) { return l.stage === 'won'; }).length;
      var ops = await SL.loadOps(r.from, r.to), salesLinked = ops.filter(function (o) { return o.type === 'sale' && o.crm_deal_id && ids.indexOf(Number(o.crm_deal_id)) >= 0; }).length;
      box.innerHTML = U.card('<div class="funnel">' + STAGES.slice(0, 6).map(function (s, i) {
        var n = reached[i], prev = i ? reached[i - 1] : null, conv = prev ? n / prev * 100 : null;
        return '<div class="fst"><div class="fbar" style="width:' + Math.max(6, n / mx * 100) + '%"><b>' + n + '</b></div><div class="fmeta"><b>' + s[1] + '</b><span>' + (i ? 'конверсия ' + SL.pct(conv) + ' · потери ' + (prev - n) : 'всего лидов') + ' · ' + fmtH(avg(dur[s[0]])) + ' на этапе</span></div></div>';
      }).join('') + '<div class="fst lost"><div class="fbar" style="width:' + Math.max(6, lost / mx * 100) + '%"><b>' + lost + '</b></div><div class="fmeta"><b>Lost</b><span>' + SL.pct(lost / mx * 100) + ' от всех лидов</span></div></div></div>', { title: 'Воронка за период' }) +
        '<div class="grid g2 mt">' + U.card(Object.keys(reasons).length ? '<div class="list">' + Object.keys(reasons).sort(function (a, b) { return reasons[b] - reasons[a]; }).map(function (k) { return '<div class="it"><div class="m"><b>' + esc(k) + '</b></div>' + U.badge(reasons[k], 'bad') + '</div>'; }).join('') + '</div>' : U.empty('Потерь нет', ''), { title: 'Причины потери клиентов' }) +
        U.card('<div class="list"><div class="it"><div class="m"><b>Выиграно в amoCRM</b><span>сделки в статусе «Успешно»</span></div><b>' + won + '</b></div><div class="it"><div class="m"><b>Подтверждено Telegram-ботом</b><span>продажи со ссылкой на эти сделки</span></div><b>' + salesLinked + '</b></div>' +
          '<div class="it"><div class="m"><b>Требуют сверки</b><span>выиграны в CRM без продажи, или продажа без сделки</span></div>' + U.badge((rec.data || []).length, (rec.data || []).length ? 'warn' : 'ok') + '</div></div>' +
          ((rec.data || []).length ? '<details class="mt"><summary class="small">Показать расхождения</summary><div class="list">' + rec.data.slice(0, 50).map(function (x) { return '<div class="it"><div class="m"><b>' + (x.kind === 'won_without_sale' ? 'Сделка ' + x.deal_id + ' без продажи' : 'Продажа без сделки') + '</b><span>' + esc(x.info || '') + ' · ' + HR.fmt.date(x.d) + '</span></div></div>'; }).join('') + '</div></details>' : ''), { title: 'Сверка CRM и финансового учёта' }) + '</div>' +
        U.card('<div id="fLoss"></div>', { title: 'Потери между этапами', cls: 'mt' });
      C.bar(box.querySelector('#fLoss'), { labels: STAGES.slice(0, 5).map(function (s) { return s[1]; }), series: [{ name: 'Ушли в Lost с этапа', values: lostAt.slice(0, 5), color: '#B5402F' }] });
    };
    await SL.bindFilter(el, draw);
  });

  /* ================= РЕЙТИНГ ================= */
  var CRIT = [['net_sales', 'Чистая выручка'], ['sales_count', 'Продажи'], ['conversion', 'Конверсия'], ['plan_pct', 'План'], ['avg_check', 'Средний чек'], ['processed', 'Обработка лидов']];
  SL.page('s-leaderboard', 'Рейтинг операторов', null, async function (el) {
    var crit = 'net_sales';
    el.innerHTML = SL.filterBar() + '<div class="mt">' + U.seg('crit', CRIT.map(function (c) { return { v: c[0], l: c[1] }; }), crit) + '</div><div id="lB" class="mt"></div>';
    var last;
    var draw = async function (r) {
      last = r; var box = el.querySelector('#lB'); box.innerHTML = U.skeleton(5);
      var rows;
      try { rows = await SL.rpc('sl_leaderboard', { p_from: r.from, p_to: r.to, p_currency: r.cur }); } catch (e) { box.innerHTML = U.card(U.empty('Ошибка', esc(e.message))); return; }
      var val = function (x) { return crit === 'processed' ? (x.leads ? x.processed / x.leads * 100 : null) : x[crit] == null ? null : +x[crit]; };
      rows.sort(function (a, b) { return (val(b) == null ? -1e18 : val(b)) - (val(a) == null ? -1e18 : val(a)); });
      var show = function (x) { var v = val(x); return v == null ? '—' : (crit === 'net_sales' || crit === 'avg_check') ? SL.money(v, r.cur) : (crit === 'sales_count') ? HR.fmt.num(v) : SL.pct(v); };
      var top = rows.slice(0, 3), ord = [1, 0, 2];
      box.innerHTML = (rows.length ? '<div class="podium">' + ord.map(function (i) { var x = top[i]; if (!x) return '<div></div>'; return '<div class="pd p' + (i + 1) + (x.is_me ? ' me' : '') + '"><div class="pdav">' + esc((x.name || '?')[0]) + '</div><b>' + esc(x.name) + '</b><span>' + show(x) + '</span><div class="pdb">' + (i + 1) + '</div></div>'; }).join('') + '</div>' : '') +
        U.card('<div id="lT"></div>', { cls: 'mt' }) + (SL.role === 'operator' && !SL.setting('public_leaderboard', false) ? '<p class="small muted">Общий рейтинг скрыт CEO — показана только ваша позиция.</p>' : '');
      U.table(box.querySelector('#lT'), {
        rows: rows.map(function (x, i) { return Object.assign({ rank: i + 1 }, x); }),
        columns: [{ label: '#', key: 'rank' }, { label: 'Оператор', key: 'name', render: function (x) { return (x.is_me ? '<b>' : '') + esc(x.name) + (x.is_me ? ' (вы)</b>' : ''); } }, { label: 'Команда', key: 'team' },
          { label: 'Продажи', key: 'sales_count' }, { label: 'Чистая выручка', key: 'net_sales', render: function (x) { return x.net_sales == null ? '<span class="muted">скрыто</span>' : SL.money(x.net_sales, r.cur); }, sort: function (x) { return +x.net_sales || 0; } },
          { label: 'Конверсия', key: 'conversion', render: function (x) { return SL.pct(x.conversion); }, sort: function (x) { return +x.conversion || 0; } },
          { label: 'План', key: 'plan_pct', render: function (x) { return SL.pct(x.plan_pct); }, sort: function (x) { return +x.plan_pct || 0; } },
          { label: 'Ср. чек', key: 'avg_check', render: function (x) { return x.avg_check == null ? '—' : SL.money(x.avg_check, r.cur); }, sort: function (x) { return +x.avg_check || 0; } },
          { label: 'Обработка', key: 'processed', render: function (x) { return x.leads ? SL.pct(x.processed / x.leads * 100) : '—'; }, sort: function (x) { return x.leads ? x.processed / x.leads : 0; } },
          { label: 'Качество', key: 'quality', render: function (x) { return x.quality == null ? '—' : x.quality + ' / 5'; } }],
        onRow: SL.role === 'operator' ? null : function (x) { HR.go('#/s-operators/' + x.employee_id); }, empty: 'Нет операторов в рейтинге'
      });
    };
    U.bindSeg(el, 'crit', function (v) { crit = v; if (last) draw(last); });
    await SL.bindFilter(el, draw);
  });

  /* ================= ПЛАНЫ ================= */
  SL.page('s-plans', 'План и цели', null, async function (el, ctx, act) {
    if (SL.role === 'ceo') { act.innerHTML = '<button class="btn primary" id="pAdd">' + HR.icon('plus', 16) + ' Новый план</button>'; act.querySelector('#pAdd').onclick = function () { editPlan(null, function () { HR.refresh(); }); }; }
    el.innerHTML = U.skeleton(4);
    var r = await HR.db.from('sl_plans').select('*').gte('period_end', HR.addDays(HR.today(), -120)).order('period_start', { ascending: false });
    if (r.error) { el.innerHTML = U.card(U.empty('Ошибка', esc(r.error.message))); return; }
    var plans = r.data, ppl = await SL.people(), teams = await SL.teams(), tn = {}; teams.forEach(function (t) { tn[t.id] = t.name; });
    if (!plans.length) { el.innerHTML = U.card(U.empty('Планов пока нет', SL.role === 'ceo' ? 'Создайте общий план отдела, план команды или индивидуальный план оператора.' : 'CEO ещё не назначил план.')); return; }
    el.innerHTML = '<div class="grid g2" id="plG"></div>';
    var g = el.querySelector('#plG');
    for (var i = 0; i < plans.length; i++) {
      var p = plans[i], f = await planFactFor(p);
      var who = p.scope === 'department' ? 'Весь отдел' : p.scope === 'team' ? 'Команда «' + (tn[p.team_id] || '—') + '»' : SL.name(ppl, p.employee_id);
      var m = f.m;
      var line = function (l, fact, target, fmt) { if (target == null) return ''; var pc = target ? fact / target * 100 : 0; return '<div class="mt"><div class="row small" style="justify-content:space-between"><span>' + l + '</span><span><b>' + fmt(fact) + '</b> / ' + fmt(target) + ' · ' + SL.pct(pc) + '</span></div>' + U.prog(pc, pc >= 100 ? 'var(--ok)' : '') + '</div>'; };
      var div = document.createElement('div');
      div.innerHTML = U.card(
        '<div class="row" style="justify-content:space-between"><div><b>' + esc(who) + '</b><div class="small muted">' + HR.fmt.date(p.period_start) + ' — ' + HR.fmt.date(p.period_end) + '</div></div>' + (SL.role === 'ceo' ? '<span class="row"><button class="btn sm" data-e>Изменить</button><button class="btn sm ghost" data-d>' + HR.icon('trash', 15) + '</button></span>' : '') + '</div>' +
        line('Сумма продаж (Net)', m.net, p.target_amount, function (v) { return SL.money(v, p.currency); }) +
        line('Количество продаж', m.sales, p.target_count, HR.fmt.num) +
        line('Обработанные лиды', m.processed, p.target_processed, HR.fmt.num) +
        (p.target_conversion != null ? '<div class="row small mt" style="justify-content:space-between"><span>Конверсия</span><span><b>' + SL.pct(m.conversion) + '</b> / цель ' + SL.pct(p.target_conversion) + '</span></div>' : '') +
        (p.target_amount ? '<div class="grid g3 mt">' + U.stat('Остаток', SL.money(f.left, p.currency)) + U.stat('Прогноз', SL.money(f.forecast, p.currency), f.forecast >= p.target_amount ? 'выполнит' : 'не успевает', f.forecast >= p.target_amount ? 'ok' : 'warn') + U.stat('Нужно в день', f.perDay == null ? '—' : SL.money(f.perDay, p.currency)) + '</div>' : '') +
        (p.note ? '<p class="small muted">' + esc(p.note) + '</p>' : ''));
      var card = div.firstChild; g.appendChild(card);
      (function (p) {
        var e = card.querySelector('[data-e]'); if (e) e.onclick = function () { editPlan(p, function () { HR.refresh(); }); };
        var d = card.querySelector('[data-d]'); if (d) d.onclick = async function () { if (!(await U.confirm('Удалить план?', { danger: true, okText: 'Удалить' }))) return; var x = await HR.db.from('sl_plans').delete().eq('id', p.id); if (x.error) return SL.fail(x.error); HR.refresh(); };
      })(p);
    }
  });
  async function editPlan(p, done) {
    p = p || {};
    var teams = await SL.teams(), ops = await SL.empOptions({ role: 'operator' }), ym = HR.ym(), mr = HR.monthRange(ym);
    var v = await U.form({
      title: p.id ? 'Изменить план' : 'Новый план', fields: [
        { name: 'scope', label: 'Уровень', type: 'select', value: p.scope || 'operator', options: [{ v: 'department', l: 'Весь отдел' }, { v: 'team', l: 'Команда' }, { v: 'operator', l: 'Оператор' }] },
        { name: 'team_id', label: 'Команда (для плана команды)', type: 'select', value: p.team_id || '', options: [{ v: '', l: '—' }].concat(teams.map(function (t) { return { v: t.id, l: t.name }; })) },
        { name: 'employee_id', label: 'Оператор (для индивидуального плана)', type: 'select', value: p.employee_id || '', options: [{ v: '', l: '—' }].concat(ops) },
        { name: 'period_start', label: 'Начало', type: 'date', value: p.period_start || mr.from, required: true },
        { name: 'period_end', label: 'Конец', type: 'date', value: p.period_end || mr.to, required: true },
        { name: 'currency', label: 'Валюта', type: 'select', value: p.currency || SL.baseCur(), options: SL.currencies().map(function (c) { return { v: c, l: c }; }) },
        { name: 'target_amount', label: 'Целевая сумма продаж (Net)', type: 'number', step: '0.01', value: p.target_amount },
        { name: 'target_count', label: 'Целевое количество продаж', type: 'number', value: p.target_count },
        { name: 'target_conversion', label: 'Целевая конверсия, %', type: 'number', step: '0.1', value: p.target_conversion },
        { name: 'target_processed', label: 'Целевое количество обработанных лидов', type: 'number', value: p.target_processed },
        { name: 'note', label: 'Комментарий', type: 'textarea', value: p.note || '' }]
    });
    if (!v) return;
    var row = { scope: v.scope, team_id: v.scope === 'team' ? v.team_id || null : null, employee_id: v.scope === 'operator' ? v.employee_id || null : null, period_start: v.period_start, period_end: v.period_end, currency: v.currency, target_amount: v.target_amount, target_count: v.target_count, target_conversion: v.target_conversion, target_processed: v.target_processed, note: v.note || null };
    if (row.scope === 'team' && !row.team_id) return U.toast('Выберите команду', 'bad');
    if (row.scope === 'operator' && !row.employee_id) return U.toast('Выберите оператора', 'bad');
    var x = p.id ? await HR.db.from('sl_plans').update(row).eq('id', p.id) : await HR.db.from('sl_plans').insert(row);
    if (x.error) return SL.fail(x.error);
    if (row.employee_id) await HR.db.from('hr_notifications').insert({ user_id: row.employee_id, category: 'sales', title: 'Изменён план продаж', body: HR.fmt.date(row.period_start) + ' — ' + HR.fmt.date(row.period_end) + (row.target_amount ? ': ' + SL.money(row.target_amount, row.currency) : ''), link: '#/s-plans' });
    U.toast('План сохранён', 'ok'); done && done();
  }
})();
