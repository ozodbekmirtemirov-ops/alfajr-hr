/* ALFAJR · SALES DEPARTMENT — s-pages2.js: Качество, Активность, Выручка, История продаж */
(function () {
  'use strict';
  var HR = window.HR, U = HR.ui, esc = HR.esc, SL = HR.sales, C = U.chart;

  /* ================= КОНТРОЛЬ КАЧЕСТВА ================= */
  SL.page('s-quality', 'Контроль качества', 'Оценки и комментарии руководителя. Записи звонков — только если их отдаёт подключённая телефония.', async function (el, ctx, act) {
    if (SL.role !== 'operator') { act.innerHTML = '<button class="btn primary" id="qAdd">' + HR.icon('plus', 16) + ' Оценить звонок</button>'; act.querySelector('#qAdd').onclick = function () { addReview(); }; }
    el.innerHTML = SL.filterBar({ team: true, currency: false }) + '<div id="qB" class="mt"></div>';
    var draw = async function (r) {
      var box = el.querySelector('#qB'); box.innerHTML = U.skeleton(4);
      var q = await HR.db.from('sl_quality_reviews').select('*').gte('reviewed_at', r.from).lte('reviewed_at', r.to).order('reviewed_at', { ascending: false });
      if (q.error) { box.innerHTML = U.card(U.empty('Ошибка', esc(q.error.message))); return; }
      var emps = await SL.teamEmps(r.team), rv = q.data.filter(function (x) { return !emps || emps[x.employee_id]; }), ppl = await SL.people();
      var leads = (await SL.loadLeads(r.from, r.to)).filter(function (l) { return l.employee_id && (!emps || emps[l.employee_id]); });
      var by = {};
      var g = function (id) { return by[id] || (by[id] = { id: id, n: 0, sum: 0, comm: 0, scr: 0, spd: 0, cc: 0, cs: 0, csp: 0, compl: 0, speed: [], fails: {} }); };
      rv.forEach(function (x) {
        var o = g(x.employee_id); o.n++; if (x.score_total != null) { o.sum += +x.score_total; }
        if (x.score_communication) { o.comm += x.score_communication; o.cc++; } if (x.score_script) { o.scr += x.score_script; o.cs++; } if (x.score_speed) { o.spd += x.score_speed; o.csp++; }
        if (x.complaint) o.compl++; if (x.fail_reason) o.fails[x.fail_reason] = (o.fails[x.fail_reason] || 0) + 1;
      });
      leads.forEach(function (l) { if (l.first_contact_at) g(l.employee_id).speed.push((new Date(l.first_contact_at) - new Date(l.created_at_crm)) / 6e4); });
      var med = function (a) { if (!a.length) return null; a = a.slice().sort(function (x, y) { return x - y; }); return a[Math.floor(a.length / 2)]; };
      var fails = {}; rv.forEach(function (x) { if (x.fail_reason) fails[x.fail_reason] = (fails[x.fail_reason] || 0) + 1; });
      var avg = rv.filter(function (x) { return x.score_total != null; });
      box.innerHTML = '<div class="grid g4">' + U.stat('Проверено звонков', rv.length) + U.stat('Средняя оценка', avg.length ? (Math.round(avg.reduce(function (a, x) { return a + +x.score_total; }, 0) / avg.length * 10) / 10) + ' / 5' : '—') +
        U.stat('Жалобы клиентов', '<span class="' + (rv.some(function (x) { return x.complaint; }) ? 'neg' : '') + '">' + rv.filter(function (x) { return x.complaint; }).length + '</span>') +
        U.stat('Скорость обработки лида', (function () { var all = []; Object.values(by).forEach(function (o) { all = all.concat(o.speed); }); var m = med(all); return m == null ? '—' : HR.fmt.min(m); })(), 'медиана, по amoCRM') + '</div>' +
        U.card('<div id="qT"></div>', { title: 'Операторы', cls: 'mt' }) +
        '<div class="grid g2 mt">' + U.card(Object.keys(fails).length ? '<div class="list">' + Object.keys(fails).sort(function (a, b) { return fails[b] - fails[a]; }).map(function (k) { return '<div class="it"><div class="m"><b>' + esc(k) + '</b></div>' + U.badge(fails[k], 'warn') + '</div>'; }).join('') + '</div>' : U.empty('Нет данных', ''), { title: 'Причины неудачных разговоров' }) +
        U.card('<div id="qL"></div>', { title: 'Последние оценки' }) + '</div>';
      U.table(box.querySelector('#qT'), {
        rows: Object.values(by).map(function (o) { return { id: o.id, name: SL.name(ppl, o.id), n: o.n, avg: o.n ? o.sum / o.n : null, comm: o.cc ? o.comm / o.cc : null, scr: o.cs ? o.scr / o.cs : null, spd: o.csp ? o.spd / o.csp : null, compl: o.compl, speed: med(o.speed) }; }),
        columns: [{ label: 'Оператор', key: 'name' }, { label: 'Проверено', key: 'n' }, { label: 'Оценка', key: 'avg', render: function (x) { return x.avg == null ? '—' : (Math.round(x.avg * 10) / 10) + ' / 5'; } },
          { label: 'Общение', key: 'comm', render: function (x) { return x.comm == null ? '—' : (Math.round(x.comm * 10) / 10); } }, { label: 'Скрипт', key: 'scr', render: function (x) { return x.scr == null ? '—' : (Math.round(x.scr * 10) / 10); } },
          { label: 'Скорость (оценка)', key: 'spd', render: function (x) { return x.spd == null ? '—' : (Math.round(x.spd * 10) / 10); } }, { label: 'Жалобы', key: 'compl' }, { label: 'Время до 1-го контакта', key: 'speed', render: function (x) { return x.speed == null ? '—' : HR.fmt.min(x.speed); } }],
        onRow: SL.role === 'operator' ? null : function (x) { HR.go('#/s-operators/' + x.id); }, empty: 'Оценок за период нет'
      });
      box.querySelector('#qL').innerHTML = rv.length ? '<div class="list">' + rv.slice(0, 20).map(function (x) {
        return '<div class="it"><div class="m"><b>' + esc(SL.name(ppl, x.employee_id)) + ' · ' + (x.score_total == null ? '—' : (Math.round(x.score_total * 10) / 10) + '/5') + (x.complaint ? ' ' + U.badge('жалоба', 'bad') : '') + '</b><span>' + HR.fmt.date(x.reviewed_at) + (x.lead_id ? ' · сделка ' + x.lead_id : '') + (x.comment ? ' · ' + esc(x.comment) : '') + '</span>' + (x.recording_url ? '<a class="small" href="' + esc(x.recording_url) + '" target="_blank" rel="noopener">Запись звонка</a>' : '') + '</div></div>';
      }).join('') + '</div>' : U.empty('Нет оценок', '');
    };
    await SL.bindFilter(el, draw);
  });
  async function addReview() {
    var ops = await SL.empOptions({ role: 'operator' });
    if (SL.role === 'rop') { var mine = await SL.members(); ops = ops.filter(function (o) { var m = mine.find(function (x) { return x.employee_id === o.v; }); return m && SL.member && m.team_id === SL.member.team_id; }); }
    var sc = [{ v: '', l: '—' }, { v: 1, l: '1' }, { v: 2, l: '2' }, { v: 3, l: '3' }, { v: 4, l: '4' }, { v: 5, l: '5' }];
    var v = await U.form({
      title: 'Оценка звонка', fields: [
        { name: 'employee_id', label: 'Оператор', type: 'select', options: ops, required: true },
        { name: 'lead_id', label: 'ID сделки amoCRM (необязательно)', type: 'number' },
        { name: 'recording_url', label: 'Ссылка на запись (если телефония её даёт)', placeholder: 'https://…' },
        { name: 'score_communication', label: 'Качество общения (1–5)', type: 'select', options: sc },
        { name: 'score_script', label: 'Соблюдение скрипта (1–5)', type: 'select', options: sc },
        { name: 'score_speed', label: 'Скорость реакции (1–5)', type: 'select', options: sc },
        { name: 'complaint', label: 'Есть жалоба клиента', type: 'checkbox' },
        { name: 'fail_reason', label: 'Причина неудачного разговора', placeholder: 'например: не выявил потребность' },
        { name: 'comment', label: 'Комментарий руководителя', type: 'textarea' }]
    });
    if (!v) return;
    var n = function (x) { return x === '' || x == null ? null : +x; };
    var x = await HR.db.from('sl_quality_reviews').insert({ employee_id: v.employee_id, lead_id: v.lead_id, recording_url: v.recording_url || null, score_communication: n(v.score_communication), score_script: n(v.score_script), score_speed: n(v.score_speed), complaint: v.complaint, fail_reason: v.fail_reason || null, comment: v.comment || null, reviewer_id: HR.uid });
    if (x.error) return SL.fail(x.error);
    U.toast('Оценка сохранена', 'ok'); HR.refresh();
  }

  /* ================= ЕЖЕДНЕВНАЯ АКТИВНОСТЬ ================= */
  SL.page('s-activity', 'Ежедневная активность', null, async function (el, ctx, act) {
    if (SL.role !== 'operator') { act.innerHTML = '<button class="btn primary" id="tAdd">' + HR.icon('plus', 16) + ' Поставить задачу</button>'; act.querySelector('#tAdd').onclick = addTask; }
    var st = SL._f || (SL._f = { period: 'month', cur: SL.baseCur() });
    if (!SL._actInit) { st.period = 'today'; SL._actInit = 1; }
    el.innerHTML = SL.filterBar({ team: true, currency: false }) + '<div id="aB" class="mt"></div>';
    var draw = async function (r) {
      var box = el.querySelector('#aB'); box.innerHTML = U.skeleton(5);
      var d = await SL.load(r), emps = await SL.teamEmps(r.team), ppl = await SL.people(), ops = (await SL.operators(r.team || null));
      if (SL.role === 'operator') ops = ops.filter(function (o) { return o.employee_id === HR.uid; });
      var rows = ops.map(function (o) { var m = SL.metrics(d, { emp: o.employee_id }); return Object.assign({ id: o.employee_id, name: HR.name(o.p) }, m); });
      // календарь активности за месяц конца периода
      var ym = r.to.slice(0, 7), mr = HR.monthRange(ym), md = await SL.load({ from: mr.from, to: mr.to }), heat = {};
      md.ops.forEach(function (x) { if (x.type !== 'refund' && (!emps || emps[x.employee_id]) && (SL.role !== 'operator' || x.employee_id === HR.uid)) heat[x.op_date] = (heat[x.op_date] || 0) + 1; });
      md.leads.forEach(function (l) { if (l.first_contact_at && (!emps || emps[l.employee_id]) && (SL.role !== 'operator' || l.employee_id === HR.uid)) { var k = SL.localDate(l.first_contact_at); heat[k] = (heat[k] || 0) + 1; } });
      var mxh = Math.max(1, Math.max.apply(null, Object.values(heat).concat([0])));
      var first = HR.weekday(mr.from), cells = '';
      for (var i = 1; i < first; i++) cells += '<i class="hc e"></i>';
      SL.days(mr.from, mr.to).forEach(function (dd) { var v = heat[dd] || 0; cells += '<i class="hc" title="' + dd + ': ' + v + '" style="--a:' + (v ? 0.15 + 0.85 * v / mxh : 0) + '"><span>' + (+dd.slice(8)) + '</span></i>'; });
      var tasks = d.tasks.filter(function (t) { return (!emps || emps[t.employee_id]) && t.status !== 'cancelled'; }).sort(function (a, b) { return String(a.due_at).localeCompare(String(b.due_at)); });
      box.innerHTML = U.card('<div id="aT"></div>', { title: 'Активность сотрудников · ' + SL.rangeLabel(r) }) +
        '<div class="grid g2 mt">' + U.card('<div class="heat"><b>Пн</b><b>Вт</b><b>Ср</b><b>Чт</b><b>Пт</b><b>Сб</b><b>Вс</b>' + cells + '</div><p class="small muted">Продажи, подарки и обработанные лиды по дням.</p>', { title: 'Календарь активности · ' + SL.ymLabel(ym) }) +
        U.card('<div id="aTasks"></div>', { title: 'Задачи' }) + '</div>';
      U.table(box.querySelector('#aT'), {
        rows: rows, exportName: 'activity_' + r.from + '_' + r.to,
        columns: [{ label: 'Сотрудник', key: 'name' }, { label: 'Получено лидов', key: 'leads' }, { label: 'Обработано', key: 'processed' }, { label: 'Звонки', key: 'calls' }, { label: 'Повторные', key: 'repeatCalls' },
          { label: 'Новые задачи', key: 'tasksNew' }, { label: 'Выполнено', key: 'tasksDone' }, { label: 'Просрочено', key: 'tasksOverdue', render: function (x) { return x.tasksOverdue ? '<span class="neg">' + x.tasksOverdue + '</span>' : '0'; }, sort: function (x) { return x.tasksOverdue; } },
          { label: 'Продажи', key: 'sales' }, { label: 'Подарки', key: 'gifts' }],
        onRow: SL.role === 'operator' ? null : function (x) { HR.go('#/s-operators/' + x.id); }, empty: 'Нет сотрудников'
      });
      var now = new Date().toISOString();
      box.querySelector('#aTasks').innerHTML = tasks.length ? '<div class="list">' + tasks.slice(0, 60).map(function (t) {
        var over = t.status === 'open' && t.due_at && t.due_at < now;
        var canDone = t.status === 'open' && t.source === 'internal';
        return '<div class="it"><div class="m"><b>' + esc(t.title) + '</b><span>' + esc(SL.name(ppl, t.employee_id)) + ' · ' + (t.due_at ? 'до ' + HR.fmt.dt(t.due_at) : 'без срока') + ' · ' + (t.source === 'amocrm' ? 'amoCRM' : 'внутренняя') + '</span></div>' +
          (t.status === 'done' ? U.badge('выполнена', 'ok') : over ? U.badge('просрочена', 'bad') : U.badge('открыта', '')) + (canDone ? ' <button class="btn sm" data-done="' + t.id + '">' + HR.icon('check', 14) + '</button>' : '') + '</div>';
      }).join('') + '</div>' : U.empty('Задач нет', '');
      box.querySelectorAll('[data-done]').forEach(function (b) { b.onclick = async function () { var x = await HR.db.from('sl_tasks').update({ status: 'done', done_at: new Date().toISOString() }).eq('id', b.dataset.done); if (x.error) return SL.fail(x.error); SL.invalidate(); draw(r); }; });
    };
    await SL.bindFilter(el, draw);
  });
  async function addTask() {
    var ops = await SL.empOptions({ role: 'operator' });
    if (SL.role === 'rop') { var ms = await SL.members(); ops = ops.filter(function (o) { var m = ms.find(function (x) { return x.employee_id === o.v; }); return m && SL.member && m.team_id === SL.member.team_id; }); }
    var v = await U.form({ title: 'Новая задача', fields: [{ name: 'employee_id', label: 'Сотрудник', type: 'select', options: ops, required: true }, { name: 'title', label: 'Задача', required: true }, { name: 'due', label: 'Срок', type: 'datetime-local', required: true }, { name: 'lead_id', label: 'ID сделки amoCRM (необязательно)', type: 'number' }] });
    if (!v) return;
    var x = await HR.db.from('sl_tasks').insert({ employee_id: v.employee_id, title: v.title, due_at: new Date(v.due + ':00+05:00').toISOString(), lead_id: v.lead_id, source: 'internal' });
    if (x.error) return SL.fail(x.error);
    SL.invalidate(); U.toast('Задача поставлена', 'ok'); HR.refresh();
  }

  /* ================= ВЫРУЧКА ================= */
  SL.page('s-revenue', 'Финансовая аналитика', 'Единая модель: Чистая выручка = сумма продаж − возвраты. Hadya в выручку не входят.', async function (el) {
    el.innerHTML = SL.filterBar({ team: true }) + '<div id="rB" class="mt"></div>';
    var draw = async function (r) {
      var box = el.querySelector('#rB'); box.innerHTML = U.skeleton(5);
      var emps = await SL.teamEmps(r.team), d = await SL.load(r), m = SL.metrics(d, { cur: r.cur, emps: emps }), ppl = await SL.people(), teams = await SL.teams(), tn = {};
      teams.forEach(function (t) { tn[t.id] = t.name; });
      var ops = d.ops.filter(function (x) { return x.currency === r.cur && (!emps || emps[x.employee_id]); });
      var grp = function (key) { var o = {}; ops.forEach(function (x) { var k = key(x) || '—', a = o[k] || (o[k] = { k: k, sales: 0, gross: 0, refunds: 0, net: 0, gifts: 0 }); if (x.type === 'sale') { a.sales++; a.gross += +x.amount; a.net += +x.amount; } if (x.type === 'refund') { a.refunds += +x.amount; a.net -= +x.amount; } if (x.type === 'gift') a.gifts++; }); return Object.values(o).sort(function (a, b) { return b.net - a.net; }); };
      // сравнение месяцев: последние 6
      var ym = r.to.slice(0, 7), months = [], i; for (i = 5; i >= 0; i--) months.push(SL.ymShift(ym, -i));
      var mFrom = months[0] + '-01', md = await SL.loadOps(mFrom, HR.monthRange(ym).to);
      var mNet = months.map(function (mm) { var s = 0, rf = 0; md.forEach(function (x) { if (x.currency !== r.cur || x.op_date.slice(0, 7) !== mm || (emps && !emps[x.employee_id])) return; if (x.type === 'sale') s += +x.amount; if (x.type === 'refund') rf += +x.amount; }); return [s, rf]; });
      var days = SL.days(r.from, r.to), s = SL.series(d, days, r.cur, emps ? function (id) { return emps[id]; } : null);
      box.innerHTML = '<div class="grid g4">' + U.stat('Сумма продаж', SL.money(m.gross, r.cur)) + U.stat('Возвраты', '<span class="neg">' + SL.money(m.refunds, r.cur) + '</span>', m.refundsCount + ' шт.') + U.stat('Чистая выручка', '<span class="pos">' + SL.money(m.net, r.cur) + '</span>') + U.stat('Средний чек', m.avgCheck == null ? '—' : SL.money(m.avgCheck, r.cur)) +
        U.stat('Количество продаж', HR.fmt.num(m.sales)) + U.stat('Подарки', HR.fmt.num(m.gifts), m.giftValue ? 'стоимость ' + SL.money(m.giftValue, r.cur) : '') + U.stat('Всего выдано', HR.fmt.num(m.issued)) + U.stat('Доля возвратов', m.gross ? SL.pct(m.refunds / m.gross * 100) : '—') + '</div>' +
        '<div class="grid g2 mt">' + U.card('<div id="r1"></div>', { title: 'Выручка по дням' }) + U.card('<div id="r2"></div>', { title: 'Возвраты по дням' }) + '</div>' +
        U.card('<div id="r3"></div>', { title: 'Сравнение месяцев, ' + r.cur, cls: 'mt' }) +
        '<div class="grid g2 mt">' + U.card('<div id="r4"></div>', { title: 'Revenue by Operator' }) + U.card('<div id="r5"></div>', { title: 'Revenue by Product' }) + '</div>' +
        U.card('<div id="r6"></div>', { title: 'Revenue by Team', cls: 'mt' }) +
        U.card('<div id="r7"></div>', { title: 'Ваучеры, выданные покупателям (не входят в выручку)', cls: 'mt' }) +
        '<div class="grid g2 mt">' + U.card('<div id="r8"></div>', { title: 'По источнику клиента' }) + U.card('<div id="r9"></div>', { title: 'По способу оплаты' }) + '</div>' +
        U.card('<div id="r10"></div>', { title: 'По филиалу', cls: 'mt' });
      var lab = days.map(SL.dlabel);
      C.line(box.querySelector('#r1'), { labels: lab, series: [{ name: 'Продажи, сумма', values: s.gross, color: '#B08D57' }, { name: 'Чистая выручка', values: s.net, color: '#2E7D50' }] });
      C.bar(box.querySelector('#r2'), { labels: lab, series: [{ name: 'Возвраты', values: s.refunds, color: '#B5402F' }] });
      C.bar(box.querySelector('#r3'), { labels: months.map(function (mm) { return SL.ymLabel(mm).slice(0, 3) + ' ' + mm.slice(2, 4); }), series: [{ name: 'Продажи, сумма', values: mNet.map(function (x) { return x[0]; }), color: '#B08D57' }, { name: 'Возвраты', values: mNet.map(function (x) { return x[1]; }), color: '#B5402F' }, { name: 'Чистая выручка', values: mNet.map(function (x) { return x[0] - x[1]; }), color: '#2E7D50' }] });
      var cols = function (l) { return [{ label: l, key: 'k' }, { label: 'Продажи', key: 'sales' }, { label: 'Продажи, сумма', key: 'gross', render: function (x) { return SL.money(x.gross, r.cur); } }, { label: 'Возвраты', key: 'refunds', render: function (x) { return x.refunds ? '<span class="neg">' + SL.money(x.refunds, r.cur) + '</span>' : '—'; } }, { label: 'Чистая выручка', key: 'net', render: function (x) { return SL.pm(x.net, r.cur); } }, { label: 'Hadya', key: 'gifts' }]; };
      U.table(box.querySelector('#r4'), { rows: grp(function (x) { return SL.name(ppl, x.employee_id); }), columns: cols('Оператор'), exportName: 'revenue_by_operator_' + r.from + '_' + r.to });
      U.table(box.querySelector('#r5'), { rows: grp(function (x) { return x.product_name; }), columns: cols('Продукт'), exportName: 'revenue_by_product_' + r.from + '_' + r.to });
      U.table(box.querySelector('#r6'), { rows: grp(function (x) { return tn[x.team_id]; }), columns: cols('Команда'), exportName: 'revenue_by_team_' + r.from + '_' + r.to });
      var vch = d.ops.filter(function (x) { return x.voucher_amount && (!emps || emps[x.employee_id]); }), vby = {};
      vch.forEach(function (x) { var c = x.voucher_currency || x.currency, k = SL.name(ppl, x.employee_id) + '|' + c, a = vby[k] || (vby[k] = { k: SL.name(ppl, x.employee_id), c: c, n: 0, s: 0 }); a.n++; a.s += +x.voucher_amount; });
      var vtot = {}; vch.forEach(function (x) { var c = x.voucher_currency || x.currency; vtot[c] = (vtot[c] || 0) + +x.voucher_amount; });
      box.querySelector('#r7').innerHTML = '<div class="grid g3 mini">' + U.stat('Выдано ваучеров', HR.fmt.num(vch.length)) + Object.keys(vtot).map(function (c) { return U.stat('На сумму, ' + c, SL.money(vtot[c], c)); }).join('') + '</div><div id="r7t" class="mt"></div>';
      U.table(box.querySelector('#r7t'), { rows: Object.values(vby), columns: [{ label: 'Продавец', key: 'k' }, { label: 'Ваучеров', key: 'n' }, { label: 'Сумма', key: 's', render: function (x) { return SL.money(x.s, x.c); } }], exportName: 'vouchers_' + r.from + '_' + r.to, empty: 'Ваучеров за период не выдавали' });
      U.table(box.querySelector('#r8'), { rows: grp(function (x) { return x.source_channel; }), columns: cols('Источник'), exportName: 'revenue_by_source_' + r.from + '_' + r.to });
      U.table(box.querySelector('#r9'), { rows: grp(function (x) { return x.payment_method; }), columns: cols('Оплата'), exportName: 'revenue_by_payment_' + r.from + '_' + r.to });
      U.table(box.querySelector('#r10'), { rows: grp(function (x) { return x.branch; }), columns: cols('Филиал'), exportName: 'revenue_by_branch_' + r.from + '_' + r.to });
    };
    await SL.bindFilter(el, draw);
  });

  /* ================= ИСТОРИЯ ОПЕРАЦИЙ ================= */
  SL.page('s-history', 'История продаж', 'Все операции: продажи, Hadya и возвраты. Исходные продажи никогда не удаляются.', async function (el, ctx, act) {
    if (SL.role === 'ceo') {
      act.innerHTML = '<button class="btn primary" id="hAdd">' + HR.icon('plus', 16) + ' Операция</button>';
      act.querySelector('#hAdd').onclick = function () { addOp(); };
    }
    var f = { type: ctx.query.type || '', status: 'active', emp: '', q: '', min: '', max: '', product: '', from: HR.addDays(HR.today(), -29), to: HR.today() };
    var emps = await SL.empOptions();
    el.innerHTML = U.card('<div class="grid g4 hfil">' +
      '<label class="field"><span>Тип операции</span><select class="inp" data-k="type"><option value="">Все</option><option value="sale">Продажи</option><option value="gift">Hadya</option><option value="refund">Возвраты</option></select></label>' +
      (SL.role !== 'operator' ? '<label class="field"><span>Оператор</span><select class="inp" data-k="emp"><option value="">Все</option>' + emps.map(function (o) { return '<option value="' + o.v + '">' + esc(o.l) + '</option>'; }).join('') + '</select></label>' : '') +
      '<label class="field"><span>Клиент / ID</span><input class="inp" data-k="q" placeholder="Поиск"></label><label class="field"><span>Продукт</span><input class="inp" data-k="product"></label>' +
      '<label class="field"><span>С даты</span><input type="date" class="inp" data-k="from" value="' + f.from + '"></label><label class="field"><span>По дату</span><input type="date" class="inp" data-k="to" value="' + f.to + '"></label>' +
      '<label class="field"><span>Сумма от / до</span><span class="row"><input class="inp" type="number" data-k="min"><input class="inp" type="number" data-k="max"></span></label>' +
      '<label class="field"><span>Статус</span><select class="inp" data-k="status"><option value="active">Активные</option><option value="cancelled">Отменённые</option><option value="">Все</option></select></label></div>') +
      '<div id="hT" class="card mt"></div>' + (SL.role === 'ceo' ? '<div id="hE" class="mt"></div>' : '');
    el.querySelector('[data-k=type]').value = f.type;
    var draw = async function () {
      var box = el.querySelector('#hT'); box.innerHTML = U.skeleton(6);
      var rows;
      try {
        rows = await SL.all(function () {
          var q = HR.db.from('sl_operations').select('*').gte('op_date', f.from).lte('op_date', f.to).order('op_date', { ascending: false }).order('created_at', { ascending: false });
          if (f.type) q = q.eq('type', f.type); if (f.status) q = q.eq('status', f.status); if (f.emp) q = q.eq('employee_id', f.emp);
          if (f.min !== '') q = q.gte('amount', +f.min); if (f.max !== '') q = q.lte('amount', +f.max);
          if (f.product) q = q.ilike('product_name', '%' + f.product + '%');
          if (f.q) q = q.or('client_name.ilike.%' + f.q.replace(/[,()]/g, ' ') + '%,ext_id.ilike.%' + f.q.replace(/[,()]/g, ' ') + '%');
          return q;
        });
      } catch (e) { box.innerHTML = U.empty('Ошибка', esc(e.message)); return; }
      var ppl = await SL.people(), byId = {}; rows.forEach(function (x) { byId[x.id] = x; });
      U.table(box, {
        rows: rows, exportName: 'sales_history_' + f.from + '_' + f.to,
        columns: [{ label: 'Дата', key: 'op_date', render: function (x) { return HR.fmt.date(x.op_date); } }, { label: 'Тип', key: 'type', render: function (x) { return SL.typeBadge(x.type) + (x.status === 'cancelled' ? ' ' + U.badge('отменена', '') : ''); }, text: function (x) { return SL.typeName[x.type]; } },
          { label: 'ID', key: 'ext_id' }, { label: 'Оператор', key: 'employee_id', render: function (x) { return esc(SL.name(ppl, x.employee_id)); }, text: function (x) { return SL.name(ppl, x.employee_id); }, sort: function (x) { return SL.name(ppl, x.employee_id); } },
          { label: 'Клиент', key: 'client_name' }, { label: 'Продукт', key: 'product_name' },
          { label: 'Сумма', key: 'amount', render: function (x) { return x.type === 'refund' ? '<span class="neg">−' + SL.money(x.amount, x.currency) + '</span>' : x.type === 'gift' ? '<span class="muted">' + SL.money(x.amount, x.currency) + '</span>' : '<span class="pos">' + SL.money(x.amount, x.currency) + '</span>'; }, sort: function (x) { return +x.amount; }, text: function (x) { return x.amount + ' ' + x.currency; } },
          { label: 'Кол-во', key: 'quantity' }, { label: 'Ваучер', key: 'voucher_amount', render: function (x) { return x.voucher_amount ? SL.money(x.voucher_amount, x.voucher_currency || x.currency) : '—'; }, sort: function (x) { return +x.voucher_amount || 0; } }, { label: 'Канал', key: 'source_channel' }, { label: 'Источник', key: 'source', render: function (x) { return x.source === 'telegram' ? 'Telegram' : x.source === 'manual' ? 'Вручную' : x.source; } }],
        onRow: function (x) { opSheet(x, byId[x.original_id], ppl, draw); }, empty: 'Нет операций по фильтру'
      });
      if (SL.role === 'ceo') tgErrors(el.querySelector('#hE'));
    };
    var t; el.querySelectorAll('[data-k]').forEach(function (i) { i.addEventListener(i.tagName === 'INPUT' && i.type !== 'date' ? 'input' : 'change', function () { f[i.dataset.k] = i.value; clearTimeout(t); t = setTimeout(draw, 300); }); });
    draw();
  });

  async function tgErrors(box) {
    var r = await HR.db.from('sl_telegram_events').select('*').in('status', ['invalid', 'unknown_operator', 'duplicate']).order('created_at', { ascending: false }).limit(15);
    if (r.error || !r.data.length) { box.innerHTML = ''; return; }
    box.innerHTML = U.card('<div class="list">' + r.data.map(function (e) { return '<div class="it"><div class="m"><b>' + U.badge(e.status === 'duplicate' ? 'Duplicate' : e.status === 'invalid' ? 'Ошибка формата' : 'Оператор не найден', e.status === 'duplicate' ? 'warn' : 'bad') + ' Сообщение ' + e.message_id + '</b><span>' + HR.fmt.dt(e.created_at) + ' · ' + esc(e.error || '') + '</span></div></div>'; }).join('') + '</div><a class="btn sm mt" href="#/s-integrations">Весь журнал бота</a>', { title: 'Не учтённые сообщения Telegram' });
  }

  async function opSheet(x, orig, ppl, redraw) {
    var hist = await HR.db.from('sl_operation_history').select('*').eq('operation_id', x.id).order('created_at', { ascending: false });
    var refs = x.type === 'sale' ? (await HR.db.from('sl_operations').select('*').eq('original_id', x.id).order('op_date')).data || [] : [];
    var refunded = refs.filter(function (r) { return r.status === 'active'; }).reduce(function (a, r) { return a + +r.amount; }, 0);
    var row = function (l, v) { return '<div class="it"><div class="m"><span>' + l + '</span></div><b>' + v + '</b></div>'; };
    var s = U.sheet('<h2>' + SL.typeName[x.type] + ' · ' + esc(x.ext_id) + '</h2><div class="list">' +
      row('Оператор / ответственный', esc(SL.name(ppl, x.employee_id))) + row('Клиент', esc(x.client_name || '—')) + row('Продукт', esc(x.product_name || '—')) +
      row(x.type === 'gift' ? 'Стоимость (не выручка)' : 'Сумма', SL.money(x.amount, x.currency)) + row('Дата', HR.fmt.date(x.op_date)) + row('Сделка amoCRM', esc(x.crm_deal_id || '—')) +
      (x.type === 'refund' ? row('Исходная продажа', esc(orig ? orig.ext_id : x.original_id)) + row('Причина', esc(x.reason || '—')) : '') +
      (x.type === 'sale' ? row('Возвращено', refunded ? '<span class="neg">' + SL.money(refunded, x.currency) + '</span>' : '—') : '') +
      (x.quantity ? row('Количество', esc(x.quantity)) : '') + (x.extras ? row('Доп. товары', esc(x.extras)) : '') + (x.payment_method ? row('Оплата', esc(x.payment_method)) : '') + (x.voucher_amount ? row('Выдан ваучер', SL.money(x.voucher_amount, x.voucher_currency || x.currency)) : '') + (x.source_channel ? row('Источник клиента', esc(x.source_channel)) : '') + (x.branch ? row('Филиал', esc(x.branch)) : '') + (x.recipient ? row('Кому', esc(x.recipient)) : '') + (x.delivery ? row('Доставка', esc(x.delivery)) : '') + (x.client_phone ? row('Телефон клиента', esc(x.client_phone)) : '') + row('Источник записи', x.source === 'telegram' ? 'Telegram (автоматически)' : 'Вручную') + row('Статус', x.status === 'active' ? 'Активна' : 'Отменена') + '</div>' +
      (refs.length ? '<h3 class="mt">Возвраты по продаже</h3><div class="list">' + refs.map(function (r) { return '<div class="it"><div class="m"><b>' + esc(r.ext_id) + '</b><span>' + HR.fmt.date(r.op_date) + ' · ' + esc(r.reason || '') + '</span></div><b class="neg">−' + SL.money(r.amount, r.currency) + '</b></div>'; }).join('') + '</div>' : '') +
      '<h3 class="mt">История изменений</h3>' + ((hist.data || []).length ? '<div class="list">' + hist.data.map(function (h) {
        var ch = []; ['amount', 'currency', 'op_date', 'employee_id', 'client_name', 'product_name', 'crm_deal_id', 'status', 'reason'].forEach(function (k) { if (String(h.old_value[k]) !== String(h.new_value[k])) ch.push(k + ': ' + (k === 'employee_id' ? SL.name(ppl, h.old_value[k]) + ' → ' + SL.name(ppl, h.new_value[k]) : (h.old_value[k] ?? '—') + ' → ' + (h.new_value[k] ?? '—'))); });
        return '<div class="it"><div class="m"><b>' + esc(ch.join('; ') || 'без изменений') + '</b><span>' + HR.fmt.dt(h.created_at) + ' · ' + esc(SL.name(ppl, h.changed_by) === '—' && h.changed_by === HR.uid ? HR.name(HR.me) : SL.name(ppl, h.changed_by)) + ' · причина: ' + esc(h.reason) + '</span></div></div>';
      }).join('') + '</div>' : '<p class="small muted">Изменений не было</p>') +
      (SL.role === 'ceo' && x.status === 'active' ? '<div class="acts">' + (x.type === 'sale' && refunded < +x.amount ? '<button class="btn" data-rf>Оформить возврат</button>' : '') + '<button class="btn" data-ed>Исправить</button><button class="btn danger" data-cn>Отменить</button></div>' : ''));
    var g = function (q) { return s.el.querySelector(q); };
    if (g('[data-ed]')) g('[data-ed]').onclick = async function () {
      s.close();
      var emps = await SL.empOptions();
      var v = await U.form({
        title: 'Исправить операцию ' + x.ext_id, intro: 'Старое значение, новое значение, автор, дата и причина сохранятся в истории.', fields: [
          { name: 'employee_id', label: 'Оператор', type: 'select', value: x.employee_id, options: emps }, { name: 'client_name', label: 'Клиент', value: x.client_name || '' }, { name: 'product_name', label: 'Продукт', value: x.product_name || '' },
          { name: 'amount', label: 'Сумма', type: 'number', step: '0.01', value: x.amount, required: true }, { name: 'currency', label: 'Валюта', type: 'select', value: x.currency, options: SL.currencies().map(function (c) { return { v: c, l: c }; }) },
          { name: 'op_date', label: 'Дата', type: 'date', value: x.op_date, required: true }, { name: 'crm_deal_id', label: 'ID сделки amoCRM', value: x.crm_deal_id || '' },
          { name: 'reason', label: 'Причина изменения', type: 'textarea', required: true }]
      });
      if (!v) return;
      var patch = {}; ['employee_id', 'client_name', 'product_name', 'amount', 'currency', 'op_date', 'crm_deal_id'].forEach(function (k) { if (String(v[k] ?? '') !== String(x[k] ?? '')) patch[k] = v[k]; });
      if (x.type === 'refund') delete patch.employee_id;
      if (!Object.keys(patch).length) return U.toast('Нет изменений');
      try { await SL.rpc('sl_edit_operation', { p_id: x.id, p_patch: patch, p_reason: v.reason }); SL.invalidate(); U.toast('Сохранено, история записана', 'ok'); redraw(); } catch (e) { SL.fail(e); }
    };
    if (g('[data-cn]')) g('[data-cn]').onclick = async function () {
      s.close();
      var reason = await U.prompt('Отменить операцию ' + x.ext_id, 'Причина отмены (сохранится в истории)');
      if (!reason) return;
      try { await SL.rpc('sl_edit_operation', { p_id: x.id, p_patch: { status: 'cancelled' }, p_reason: reason }); SL.invalidate(); U.toast('Операция отменена', 'ok'); redraw(); } catch (e) { SL.fail(e); }
    };
    if (g('[data-rf]')) g('[data-rf]').onclick = function () { s.close(); addOp('refund', x, +x.amount - refunded); };
  }

  async function addOp(type, orig, maxRefund) {
    var emps = await SL.empOptions();
    type = type || null;
    if (!type) {
      var t = await U.form({ title: 'Новая операция', fields: [{ name: 't', label: 'Тип', type: 'select', options: [{ v: 'sale', l: 'Продажа' }, { v: 'gift', l: 'Hadya (подарок)' }, { v: 'refund', l: 'Возврат по продаже' }] }], submit: 'Далее' });
      if (!t) return; type = t.t;
    }
    if (type === 'refund' && !orig) {
      var id = await U.prompt('Возврат', 'Sale ID исходной продажи');
      if (!id) return;
      var o = await HR.db.from('sl_operations').select('*').eq('type', 'sale').eq('ext_id', id.trim()).maybeSingle();
      if (!o.data) return U.toast('Продажа «' + id + '» не найдена', 'bad');
      orig = o.data; var rr = await HR.db.from('sl_operations').select('amount').eq('original_id', orig.id).eq('status', 'active'); maxRefund = +orig.amount - (rr.data || []).reduce(function (a, x) { return a + +x.amount; }, 0);
    }
    var fields = type === 'refund' ? [
      { name: 'html', type: 'html', html: '<p class="small">Продажа <b>' + esc(orig.ext_id) + '</b> · ' + esc(orig.client_name || '') + ' · ' + SL.money(orig.amount, orig.currency) + '. Можно вернуть до <b>' + SL.money(maxRefund, orig.currency) + '</b>. Исходная продажа сохранится.</p>' },
      { name: 'ext_id', label: 'Refund ID (необязательно)' }, { name: 'amount', label: 'Сумма возврата, ' + orig.currency, type: 'number', step: '0.01', value: maxRefund, required: true },
      { name: 'op_date', label: 'Дата возврата', type: 'date', value: HR.today(), required: true }, { name: 'reason', label: 'Причина', type: 'textarea', required: true }]
      : [{ name: 'ext_id', label: type === 'gift' ? 'Gift ID' : 'Sale ID', required: true }, { name: 'employee_id', label: type === 'gift' ? 'Ответственный сотрудник' : 'Оператор', type: 'select', options: emps, required: true },
        { name: 'client_name', label: 'Клиент', required: true }, { name: 'client_phone', label: 'Телефон клиента' }, { name: 'product_name', label: 'Продукт', required: true },
        { name: 'amount', label: type === 'gift' ? 'Стоимость (не входит в выручку)' : 'Сумма', type: 'number', step: '0.01', required: true }, { name: 'currency', label: 'Валюта', type: 'select', value: SL.baseCur(), options: SL.currencies().map(function (c) { return { v: c, l: c }; }) },
        { name: 'op_date', label: 'Дата', type: 'date', value: HR.today(), required: true }].concat(type === 'sale' ? [{ name: 'crm_deal_id', label: 'ID сделки amoCRM', hint: 'Одна сделка = одна продажа: повтор будет отклонён.' }] : []);
    var v = await U.form({ title: type === 'sale' ? 'Новая продажа' : type === 'gift' ? 'Новый подарок (Hadya)' : 'Возврат', fields: fields });
    if (!v) return;
    var p = Object.assign({ type: type }, v);
    if (type === 'refund') { p.original_id = orig.id; p.currency = orig.currency; }
    try { await SL.rpc('sl_add_operation', { p: p }); SL.invalidate(); U.toast('Операция зарегистрирована', 'ok'); HR.refresh(); } catch (e) { SL.fail(e); }
  }
})();
