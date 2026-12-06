/* ALFAJR · SALES DEPARTMENT — s-payroll.js: зарплаты, комиссии WHOLE, бонусы/штрафы/авансы, утверждение и выплаты.
   Все суммы считает сервер (sl__compute). Интерфейс только показывает составляющие. */
(function () {
  'use strict';
  var HR = window.HR, U = HR.ui, esc = HR.esc, SL = HR.sales;
  var ST = { pending: ['Pending', ''], calculated: ['Calculated', 'info'], approved: ['Approved', 'brand'], paid: ['Paid', 'ok'] };
  var stBadge = function (s) { var x = ST[s] || [s, '']; return U.badge(x[0], x[1]); };
  var METHODS = [{ v: 'cash', l: 'Наличные' }, { v: 'card', l: 'Карта' }, { v: 'bank', l: 'Банковский перевод' }, { v: 'other', l: 'Другое' }];
  var mName = function (v) { var m = METHODS.find(function (x) { return x.v === v; }); return m ? m.l : v; };

  SL.page('s-payroll', function () { return SL.role === 'ceo' ? 'Payroll — зарплаты' : 'Моя зарплата'; }, null, async function (el, ctx, act) {
    if (SL.role !== 'ceo') return myPayroll(el);
    var tab = ctx.query.tab || 'calc';
    el.innerHTML = U.seg('ptab', [{ v: 'calc', l: 'Расчёт' }, { v: 'rules', l: 'Условия оплаты' }, { v: 'bonus', l: 'Бонусы' }, { v: 'penalty', l: 'Штрафы' }, { v: 'advance', l: 'Авансы' }, { v: 'pay', l: 'Выплаты' }, { v: 'hist', l: 'История условий' }], tab) + '<div id="pB" class="mt"></div>';
    var go = function (t) { tab = t; var b = el.querySelector('#pB'); b.innerHTML = U.skeleton(5); ({ calc: calcTab, rules: rulesTab, bonus: function (b) { return moneyTab(b, 'bonus'); }, penalty: function (b) { return moneyTab(b, 'penalty'); }, advance: function (b) { return moneyTab(b, 'advance'); }, pay: payTab, hist: histTab })[t](b).catch(function (e) { b.innerHTML = U.card(U.empty('Ошибка', esc(e.message))); }); };
    U.bindSeg(el, 'ptab', go); go(tab);
  });

  var period = HR.ym();
  function monthPicker(id) { var o = []; for (var i = -12; i <= 1; i++) o.push(SL.ymShift(HR.ym(), i)); return '<select class="inp" id="' + id + '" style="width:auto">' + o.reverse().map(function (m) { return '<option value="' + m + '" ' + (m === period ? 'selected' : '') + '>' + SL.ymLabel(m) + '</option>'; }).join('') + '</select>'; }

  /* ---------- расчёт ---------- */
  async function calcTab(b) {
    var teams = await SL.teams();
    b.innerHTML = '<div class="card"><div class="row wrap" style="gap:10px">' + monthPicker('pM') + '<select class="inp" id="pTm" style="width:auto"><option value="">Все команды</option>' + teams.map(function (t) { return '<option value="' + t.id + '">' + esc(t.name) + '</option>'; }).join('') + '</select>' +
      '<button class="btn primary" id="pCalc">' + HR.icon('refresh', 16) + ' Рассчитать</button><button class="btn" id="pExp">' + HR.icon('download', 16) + ' Экспорт</button></div>' +
      '<p class="small muted" style="margin:8px 0 0">Формула: Net Sales = Gross − Refunds · Commission = Net × достигнутый % (WHOLE — на всю сумму) · Earned = Fixed + Commission + Bonuses − Penalties · Remaining = Earned − Advances − Paid. Утверждённые месяцы не пересчитываются.</p></div><div id="pT" class="card mt"></div>';
    var load = async function () {
      var box = b.querySelector('#pT'); box.innerHTML = U.skeleton(5);
      var r = await HR.db.from('sl_payroll_calcs').select('*').eq('period', period); if (r.error) throw r.error;
      var ppl = await SL.people(), tm = b.querySelector('#pTm').value, emps = await SL.teamEmps(tm);
      var rows = r.data.filter(function (x) { return (!emps || emps[x.employee_id]) && (x.status !== 'pending' || b._showPending); }).map(function (x) { return Object.assign({ name: SL.name(ppl, x.employee_id) }, x); });
      var pend = r.data.filter(function (x) { return x.status === 'pending' && (!emps || emps[x.employee_id]); });
      b._rows = rows;
      if (!rows.length) { box.innerHTML = U.empty(pend.length ? 'Нет сотрудников с условиями оплаты' : 'За ' + SL.ymLabel(period) + ' расчёта ещё нет', pend.length ? 'Сначала настройте фикс и проценты во вкладке «Условия оплаты», затем нажмите «Рассчитать».' : 'Нажмите «Рассчитать». В расчёт попадут сотрудники отдела продаж с настроенными условиями оплаты.'); return; }
      var tot = {}; rows.forEach(function (x) { var t = tot[x.currency] || (tot[x.currency] = { earned: 0, remaining: 0, paid: 0 }); t.earned += +x.earned; t.remaining += +x.remaining; t.paid += +x.paid; });
      U.table(box, {
        rows: rows, columns: [
          { label: 'Сотрудник', key: 'name' }, { label: 'Fixed', key: 'fixed_salary', render: function (x) { return SL.money(x.fixed_salary, x.currency); } },
          { label: 'Gross', key: 'gross_sales', render: function (x) { return SL.money(x.gross_sales, x.currency); } }, { label: 'Refunds', key: 'refunds', render: function (x) { return +x.refunds ? '<span class="neg">' + SL.money(x.refunds, x.currency) + '</span>' : '—'; } },
          { label: 'Net', key: 'net_sales', render: function (x) { return SL.money(x.net_sales, x.currency); } }, { label: '%', key: 'rate', render: function (x) { return SL.pct(+x.rate); } },
          { label: 'Комиссия', key: 'commission', render: function (x) { return SL.money(x.commission, x.currency); } }, { label: 'Бонусы', key: 'bonuses', render: function (x) { return +x.bonuses ? '<span class="pos">+' + SL.money(x.bonuses, x.currency) + '</span>' : '—'; } },
          { label: 'Штрафы', key: 'penalties', render: function (x) { return +x.penalties ? '<span class="neg">−' + SL.money(x.penalties, x.currency) + '</span>' : '—'; } }, { label: 'Начислено', key: 'earned', render: function (x) { return '<b>' + SL.money(x.earned, x.currency) + '</b>'; } },
          { label: 'Авансы', key: 'advances', render: function (x) { return +x.advances ? SL.money(x.advances, x.currency) : '—'; } }, { label: 'Выплачено', key: 'paid', render: function (x) { return +x.paid ? SL.money(x.paid, x.currency) : '—'; } },
          { label: 'К выплате', key: 'remaining', render: function (x) { return +x.remaining < 0 ? '<span class="neg">Долг ' + SL.money(-x.remaining, x.currency) + '</span>' : '<b>' + SL.money(x.remaining, x.currency) + '</b>'; } },
          { label: 'Статус', key: 'status', render: function (x) { return x.status === 'pending' ? U.badge('Нет условий оплаты', 'warn') : stBadge(x.status) + (x.warnings && x.warnings.length ? ' ' + U.badge('!', 'warn') : ''); } }],
        onRow: function (x) { calcSheet(x, load); }, search: function (x) { return x.name; }
      });
      if (pend.length && !b._showPending) box.insertAdjacentHTML('beforeend', '<p class="small muted mt">Без условий оплаты: ' + pend.map(function (x) { return esc(SL.name(ppl, x.employee_id)); }).join(', ') + ' — настройте во вкладке «Условия оплаты».</p>');
      box.insertAdjacentHTML('beforeend', '<div class="row wrap mt small" style="gap:18px">' + Object.keys(tot).map(function (c) { return '<span>Итого ' + c + ': начислено <b>' + SL.money(tot[c].earned, c) + '</b> · выплачено <b>' + SL.money(tot[c].paid, c) + '</b> · осталось <b>' + SL.money(tot[c].remaining, c) + '</b></span>'; }).join('') + '</div>');
    };
    b.querySelector('#pM').onchange = function (e) { period = e.target.value; load(); };
    b.querySelector('#pTm').onchange = load;
    b.querySelector('#pCalc').onclick = async function () { var btn = this; btn.disabled = true; try { var n = await SL.rpc('sl_payroll_calculate', { p_period: period, p_emp: null }); U.toast('Рассчитано: ' + n, 'ok'); await load(); } catch (e) { SL.fail(e); } btn.disabled = false; };
    b.querySelector('#pExp').onclick = function () {
      SL.exportMenu('payroll_' + period, ['Сотрудник', 'Период', 'Валюта', 'Fixed', 'Gross', 'Refunds', 'Net', 'Rate %', 'Commission', 'Bonuses', 'Penalties', 'Earned', 'Advances', 'Paid', 'Remaining', 'Status', 'Approved at'], function () {
        return (b._rows || []).map(function (x) { return [x.name, x.period, x.currency, x.fixed_salary, x.gross_sales, x.refunds, x.net_sales, x.rate, x.commission, x.bonuses, x.penalties, x.earned, x.advances, x.paid, x.remaining, x.status, x.approved_at || '']; });
      });
    };
    await load();
  }
  SL.calcBreakdown = function (x) {
    var c = x.currency, row = function (l, v, cls) { return '<div class="it"><div class="m"><span>' + l + '</span></div><b class="' + (cls || '') + '">' + v + '</b></div>'; };
    var d = x.details || {};
    return '<div class="list">' + row('Fixed Salary', SL.money(x.fixed_salary, c)) + row('Gross Sales', SL.money(x.gross_sales, c)) + row('Refunds', '−' + SL.money(x.refunds, c), 'neg') + row('Net Sales', SL.money(x.net_sales, c)) +
      row('Достигнутый процент (WHOLE)', SL.pct(+x.rate)) + row('Commission = Net × %', SL.money(x.commission, c)) + row('Bonuses', '+' + SL.money(x.bonuses, c), 'pos') + row('Penalties', '−' + SL.money(x.penalties, c), 'neg') +
      row('<b>Earned Salary</b>', SL.money(x.earned, c)) + (+x.carry_in ? row('Перенос с прошлого месяца', SL.money(x.carry_in, c), 'neg') : '') + row('Advances', '−' + SL.money(x.advances, c)) + row('Previously Paid', '−' + SL.money(x.paid, c)) +
      row('<b>Remaining Payable</b>', +x.remaining < 0 ? 'Задолженность ' + SL.money(-x.remaining, c) : SL.money(x.remaining, c), +x.remaining < 0 ? 'neg' : '') + '</div>' +
      (d.tiers && d.tiers.length ? '<p class="small muted">Диапазоны: ' + d.tiers.map(function (t) { return SL.money(t.min, c) + (t.max != null ? '–' + SL.money(t.max, c) : '+') + ' → ' + t.rate + '%'; }).join(' · ') + ' (нижняя граница включительно, верхняя — нет)</p>' : '') +
      (x.warnings && x.warnings.length ? '<div class="card warnbox">' + x.warnings.map(function (w) { return '<div class="small">⚠ ' + esc(w) + '</div>'; }).join('') + '</div>' : '');
  };
  async function calcSheet(x, reload) {
    var pays = (await HR.db.from('sl_payments').select('*').eq('calc_id', x.id).order('paid_at')).data || [];
    var s = U.sheet('<h2>' + esc(x.name) + ' · ' + SL.ymLabel(x.period) + '</h2><p>' + stBadge(x.status) + (x.approved_at ? ' <span class="small muted">утверждено ' + HR.fmt.dt(x.approved_at) + '</span>' : '') + '</p>' + SL.calcBreakdown(x) +
      (pays.length ? '<h3 class="mt">Выплаты</h3><div class="list">' + pays.map(function (p) { return '<div class="it"><div class="m"><b>' + SL.money(p.amount, p.currency) + '</b><span>' + HR.fmt.date(p.paid_at) + ' · ' + mName(p.method) + (p.comment ? ' · ' + esc(p.comment) : '') + '</span></div></div>'; }).join('') + '</div>' : '') +
      '<div class="acts">' + (x.status === 'calculated' ? '<button class="btn primary" data-a>Утвердить</button>' : '') + (x.status === 'approved' && +x.paid === 0 ? '<button class="btn" data-ro>Вернуть в расчёт</button>' : '') + ((x.status === 'approved' || x.status === 'paid') && +x.remaining > 0 ? '<button class="btn primary" data-p>Зарегистрировать выплату</button>' : '') + '<button class="btn" data-x>PDF</button></div>');
    var q = function (k) { return s.el.querySelector(k); };
    if (q('[data-a]')) q('[data-a]').onclick = async function () { if (!(await U.confirm('Утвердить ' + SL.money(x.earned, x.currency) + ' для ' + x.name + '? После утверждения расчёт фиксируется.'))) return; try { await SL.rpc('sl_payroll_approve', { p_calc: x.id }); s.close(); U.toast('Утверждено', 'ok'); reload(); } catch (e) { SL.fail(e); } };
    if (q('[data-ro]')) q('[data-ro]').onclick = async function () { var r = await U.prompt('Вернуть в расчёт', 'Причина'); if (!r) return; try { await SL.rpc('sl_payroll_reopen', { p_calc: x.id, p_reason: r }); s.close(); reload(); } catch (e) { SL.fail(e); } };
    if (q('[data-p]')) q('[data-p]').onclick = async function () {
      s.close();
      var key = 'pay-' + x.id + '-' + Date.now();
      var v = await U.form({ title: 'Выплата · ' + x.name, intro: 'Остаток к выплате: <b>' + SL.money(x.remaining, x.currency) + '</b>', fields: [{ name: 'amount', label: 'Сумма, ' + x.currency, type: 'number', step: '0.01', value: x.remaining, required: true }, { name: 'paid_at', label: 'Дата выплаты', type: 'date', value: HR.today(), required: true }, { name: 'method', label: 'Способ', type: 'select', options: METHODS }, { name: 'comment', label: 'Комментарий', type: 'textarea' }] });
      if (!v) return;
      try { await SL.rpc('sl_payroll_pay', { p_calc: x.id, p_amount: v.amount, p_paid_at: v.paid_at, p_method: v.method, p_comment: v.comment || null, p_idem: key }); U.toast('Выплата сохранена', 'ok'); reload(); } catch (e) { SL.fail(e); }
    };
    q('[data-x]').onclick = function () { U.printPDF('Расчёт зарплаты · ' + x.name + ' · ' + SL.ymLabel(x.period), SL.calcBreakdown(x).replace(/class="list"/g, '').replace(/<div class="it"><div class="m"><span>(.*?)<\/span><\/div><b[^>]*>(.*?)<\/b><\/div>/g, '<table><tr><td>$1</td><td style="text-align:right"><b>$2</b></td></tr></table>')); };
  }

  /* ---------- условия оплаты ---------- */
  async function rulesTab(b) {
    var ms = (await SL.members()).filter(function (m) { return m.active; });
    var r = await HR.db.from('sl_salary_rules').select('*, sl_salary_tiers(*)').order('effective_from', { ascending: false }).order('created_at', { ascending: false });
    if (r.error) throw r.error;
    var cur = {}, next = {}, ym1 = HR.ym() + '-01';
    r.data.forEach(function (x) { if (x.effective_from <= ym1) { if (!cur[x.employee_id]) cur[x.employee_id] = x; } else if (!next[x.employee_id]) next[x.employee_id] = x; });
    b.innerHTML = '<div class="card"><p class="small muted" style="margin-top:0">У каждого сотрудника свои фикс и процентные диапазоны. Новые условия действуют с 1-го числа выбранного месяца и не меняют прошлые расчёты.</p><div id="rT"></div></div>';
    var tierTxt = function (x) { return (x.sl_salary_tiers || []).sort(function (a, c) { return a.min_amount - c.min_amount; }).map(function (t) { return SL.money(t.min_amount, x.currency) + (t.max_amount != null ? '–' + SL.money(t.max_amount, x.currency) : '+') + ': ' + (+t.rate) + '%'; }).join(' · '); };
    U.table(b.querySelector('#rT'), {
      rows: ms.map(function (m) { return { id: m.employee_id, name: HR.name(m.p), role: m.sales_role === 'rop' ? 'РОП' : 'Оператор', r: cur[m.employee_id], n: next[m.employee_id] }; }),
      columns: [{ label: 'Сотрудник', key: 'name' }, { label: 'Роль', key: 'role' }, { label: 'Фикс', key: 'r', render: function (x) { return x.r ? SL.money(x.r.fixed_salary, x.r.currency) : '<span class="muted">не задано</span>'; }, sort: function (x) { return x.r ? +x.r.fixed_salary : -1; } },
        { label: 'Процентные диапазоны (WHOLE)', key: 'r', render: function (x) { return x.r ? '<span class="small">' + esc(tierTxt(x.r)) + '</span>' : '—'; }, sort: function () { return 0; } },
        { label: 'Действует с', key: 'r', render: function (x) { return x.r ? HR.fmt.date(x.r.effective_from) : '—'; }, sort: function (x) { return x.r ? x.r.effective_from : ''; } },
        { label: 'Запланировано', key: 'n', render: function (x) { return x.n ? 'с ' + HR.fmt.date(x.n.effective_from) : '—'; }, sort: function () { return 0; } },
        { label: '', key: 'id', render: function () { return '<span class="btn sm">Настроить</span>'; }, sort: function () { return 0; } }],
      onRow: function (x) { ruleEditor(x.id, x.name, x.n || x.r, function () { rulesTab(b); }); }, search: function (x) { return x.name; }, empty: 'Нет сотрудников отдела продаж'
    });
  }
  async function ruleEditor(emp, name, base, done) {
    var tiers = base && base.sl_salary_tiers && base.sl_salary_tiers.length ? base.sl_salary_tiers.slice().sort(function (a, c) { return a.min_amount - c.min_amount; }).map(function (t) { return { min: +t.min_amount, max: t.max_amount == null ? '' : +t.max_amount, rate: +t.rate }; }) : [{ min: 0, max: 2000, rate: 0 }, { min: 2000, max: 4000, rate: 5 }, { min: 4000, max: '', rate: 10 }];
    var months = []; for (var i = -1; i <= 6; i++) months.push(SL.ymShift(HR.ym(), i));
    var s = U.sheet('<h2>Условия оплаты · ' + esc(name) + '</h2><p class="small muted">Комиссия WHOLE: достигнутый процент применяется ко всей сумме Net Sales. Диапазон [от; до): нижняя граница включительно, верхняя — нет. Пример: при Net ровно $2 000 действует диапазон «$2 000–$4 000».</p>' +
      '<div class="grid g3"><label class="field"><span>Действует с</span><select class="inp" id="eF">' + months.map(function (m) { return '<option value="' + m + '-01" ' + (m === HR.ym() ? 'selected' : '') + '>' + SL.ymLabel(m) + '</option>'; }).join('') + '</select></label>' +
      '<label class="field"><span>Фиксированный оклад</span><input class="inp" id="eX" type="number" step="0.01" min="0" value="' + (base ? +base.fixed_salary : 0) + '"></label>' +
      '<label class="field"><span>Валюта</span><select class="inp" id="eC">' + SL.currencies().map(function (c) { return '<option ' + ((base ? base.currency : SL.baseCur()) === c ? 'selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label></div>' +
      '<h3>Диапазоны Net Sales</h3><div id="eT"></div><button class="btn sm" id="eAdd">' + HR.icon('plus', 14) + ' Добавить диапазон</button><div id="eErr" class="small neg mt"></div>' +
      '<label class="field mt"><span>Причина изменения</span><input class="inp" id="eR" placeholder="например: повышение с января"></label>' +
      '<div class="card mt" id="ePrev"></div><div class="acts"><button class="btn" data-n>Отмена</button><button class="btn primary" data-s>Сохранить новые условия</button></div>');
    var el = s.el;
    var draw = function () {
      el.querySelector('#eT').innerHTML = '<div class="tiers">' + tiers.map(function (t, i) {
        return '<div class="tier"><span class="small muted">от</span><input class="inp" type="number" step="0.01" data-i="' + i + '" data-k="min" value="' + t.min + '" ' + (i === 0 ? 'disabled' : '') + '><span class="small muted">до</span><input class="inp" type="number" step="0.01" data-i="' + i + '" data-k="max" value="' + t.max + '" placeholder="и выше" ' + (i === tiers.length - 1 ? 'disabled' : '') + '><input class="inp" type="number" step="0.001" min="0" max="100" data-i="' + i + '" data-k="rate" value="' + t.rate + '"><span>%</span>' + (tiers.length > 1 ? '<button class="btn sm ghost" data-del="' + i + '">' + HR.icon('trash', 14) + '</button>' : '') + '</div>';
      }).join('') + '</div>';
      el.querySelectorAll('#eT input').forEach(function (inp) {
        inp.oninput = function () {
          var i = +inp.dataset.i, k = inp.dataset.k; tiers[i][k] = inp.value === '' ? '' : +inp.value;
          if (k === 'max' && tiers[i + 1]) { tiers[i + 1].min = tiers[i][k]; var n = el.querySelector('[data-i="' + (i + 1) + '"][data-k=min]'); if (n) n.value = tiers[i][k]; }
          check();
        };
      });
      el.querySelectorAll('[data-del]').forEach(function (bt) { bt.onclick = function () { var i = +bt.dataset.del; tiers.splice(i, 1); fix(); draw(); }; });
      check();
    };
    var fix = function () { tiers[0].min = 0; for (var i = 1; i < tiers.length; i++) tiers[i].min = tiers[i - 1].max === '' ? tiers[i].min : tiers[i - 1].max; tiers[tiers.length - 1].max = ''; };
    var check = function () {
      var err = ''; for (var i = 0; i < tiers.length; i++) { var t = tiers[i]; if (t.rate === '' || t.rate < 0 || t.rate > 100) err = 'Процент должен быть от 0 до 100'; if (i < tiers.length - 1 && (t.max === '' || +t.max <= +t.min)) err = 'Верхняя граница диапазона ' + (i + 1) + ' должна быть больше нижней'; }
      el.querySelector('#eErr').textContent = err; el.querySelector('[data-s]').disabled = !!err;
      // пример расчёта
      var c = el.querySelector('#eC').value, fx = +el.querySelector('#eX').value || 0, ex = [1500, 2000, 3000, 4500, 5000];
      if (!err) el.querySelector('#ePrev').innerHTML = '<b class="small">Проверка на примерах</b><div class="small">' + ex.map(function (n) { var t = tiers.find(function (t) { return n >= +t.min && (t.max === '' || n < +t.max); }) || tiers[0]; return 'Net ' + SL.money(n, c) + ' → ' + t.rate + '% → комиссия ' + SL.money(Math.round(n * t.rate) / 100, c) + ', итого с фиксом ' + SL.money(fx + Math.round(n * t.rate) / 100, c); }).join('<br>') + '</div>';
      return !err;
    };
    el.querySelector('#eAdd').onclick = function () { var last = tiers[tiers.length - 1]; last.max = (+last.min || 0) + 2000; tiers.push({ min: last.max, max: '', rate: last.rate }); draw(); };
    el.querySelector('#eX').oninput = el.querySelector('#eC').onchange = check;
    el.querySelector('[data-n]').onclick = s.close;
    el.querySelector('[data-s]').onclick = async function () {
      if (!check()) return;
      var reason = el.querySelector('#eR').value.trim(); if (!reason) { el.querySelector('#eErr').textContent = 'Укажите причину изменения'; return; }
      try {
        await SL.rpc('sl_save_salary_rule', { p_emp: emp, p_from: el.querySelector('#eF').value, p_fixed: +el.querySelector('#eX').value || 0, p_currency: el.querySelector('#eC').value, p_tiers: tiers.map(function (t) { return { min: +t.min, max: t.max === '' ? null : +t.max, rate: +t.rate }; }), p_reason: reason });
        s.close(); U.toast('Условия сохранены. Прошлые периоды не изменены.', 'ok'); done && done();
      } catch (e) { el.querySelector('#eErr').textContent = e.message; }
    };
    draw();
  }

  /* ---------- бонусы / штрафы / авансы ---------- */
  var MT = { bonus: ['sl_bonuses', 'Бонус', 'Бонусы назначает только CEO вручную. Автоматических премий нет.'], penalty: ['sl_penalties', 'Штраф', 'Штрафы назначает только CEO вручную. Система ничего не списывает автоматически.'], advance: ['sl_advances', 'Аванс', 'Аванс вычитается из суммы к выплате за месяц, в котором выдан. Один аванс учитывается один раз.'] };
  async function moneyTab(b, kind) {
    var t = MT[kind], ppl = await SL.people();
    b.innerHTML = '<div class="card"><div class="row wrap" style="justify-content:space-between"><p class="small muted" style="margin:0">' + t[2] + '</p><button class="btn primary" id="mAdd">' + HR.icon('plus', 16) + ' ' + t[1] + '</button></div><div id="mT" class="mt"></div></div>';
    var r = await HR.db.from(t[0]).select('*').order('op_date', { ascending: false }).limit(500); if (r.error) throw r.error;
    U.table(b.querySelector('#mT'), {
      rows: r.data, exportName: kind + 's', columns: [{ label: 'Дата', key: 'op_date', render: function (x) { return HR.fmt.date(x.op_date); } }, { label: 'Сотрудник', key: 'employee_id', render: function (x) { return esc(SL.name(ppl, x.employee_id)); }, text: function (x) { return SL.name(ppl, x.employee_id); } },
        { label: 'Сумма', key: 'amount', render: function (x) { return SL.money(x.amount, x.currency); }, sort: function (x) { return +x.amount; } }, { label: kind === 'advance' ? 'Комментарий' : 'Причина', key: kind === 'advance' ? 'comment' : 'reason' },
        { label: 'Статус', key: 'status', render: function (x) { return x.status === 'cancelled' ? U.badge('отменено', '') + '<div class="small muted">' + esc(x.cancel_reason || '') + '</div>' : x.status === 'draft' ? U.badge('черновик', 'warn') : U.badge(kind === 'advance' ? 'учтён' : 'утверждено', 'ok'); } }],
      onRow: function (x) { moneySheet(kind, x, function () { moneyTab(b, kind); }); }, search: function (x) { return SL.name(ppl, x.employee_id) + ' ' + (x.reason || x.comment || ''); }, empty: 'Записей нет'
    });
    b.querySelector('#mAdd').onclick = async function () {
      var emps = await SL.empOptions();
      var f = [{ name: 'employee_id', label: 'Сотрудник', type: 'select', options: emps, required: true }, { name: 'amount', label: 'Сумма', type: 'number', step: '0.01', min: 0.01, required: true }, { name: 'currency', label: 'Валюта', type: 'select', value: SL.baseCur(), options: SL.currencies().map(function (c) { return { v: c, l: c }; }), hint: 'Должна совпадать с валютой зарплаты, иначе нужен курс.' }, { name: 'op_date', label: 'Дата (определяет месяц расчёта)', type: 'date', value: HR.today(), required: true }];
      if (kind === 'advance') f.push({ name: 'comment', label: 'Комментарий', type: 'textarea' });
      else { f.push({ name: 'reason', label: 'Причина', type: 'textarea', required: true }); f.push({ name: 'approve', label: 'Сразу утвердить', type: 'checkbox', value: true }); }
      var v = await U.form({ title: 'Новый ' + t[1].toLowerCase(), fields: f }); if (!v) return;
      var row = { employee_id: v.employee_id, amount: v.amount, currency: v.currency, op_date: v.op_date };
      if (kind === 'advance') { row.comment = v.comment || null; row.idem_key = 'adv-' + v.employee_id + '-' + Date.now(); } else { row.reason = v.reason; row.status = v.approve ? 'approved' : 'draft'; }
      var x = await HR.db.from(t[0]).insert(row); if (x.error) return SL.fail(x.error);
      U.toast(t[1] + ' сохранён', 'ok'); moneyTab(b, kind);
    };
  }
  async function moneySheet(kind, x, reload) {
    var t = MT[kind];
    if (x.status === 'cancelled') return;
    var s = U.sheet('<h2>' + t[1] + ' · ' + SL.money(x.amount, x.currency) + '</h2><p>' + HR.fmt.date(x.op_date) + ' · ' + esc(x.reason || x.comment || '') + '</p><div class="acts">' + (x.status === 'draft' ? '<button class="btn primary" data-a>Утвердить</button>' : '') + '<button class="btn danger" data-c>Отменить начисление</button></div>');
    var a = s.el.querySelector('[data-a]'); if (a) a.onclick = async function () { var r = await HR.db.from(t[0]).update({ status: 'approved' }).eq('id', x.id); s.close(); if (r.error) return SL.fail(r.error); reload(); };
    s.el.querySelector('[data-c]').onclick = async function () { s.close(); var why = await U.prompt('Отмена начисления', 'Причина (сохранится в истории)'); if (!why) return; var r = await HR.db.from(t[0]).update({ status: 'cancelled', cancel_reason: why }).eq('id', x.id); if (r.error) return SL.fail(r.error); U.toast('Отменено, история сохранена', 'ok'); reload(); };
  }

  /* ---------- выплаты ---------- */
  async function payTab(b) {
    var ppl = await SL.people(), r = await HR.db.from('sl_payments').select('*').order('paid_at', { ascending: false }).limit(1000); if (r.error) throw r.error;
    b.innerHTML = '<div class="card" id="yT"></div>';
    U.table(b.querySelector('#yT'), {
      rows: r.data, exportName: 'payments_history', columns: [{ label: 'Дата', key: 'paid_at', render: function (x) { return HR.fmt.date(x.paid_at); } }, { label: 'Сотрудник', key: 'employee_id', render: function (x) { return esc(SL.name(ppl, x.employee_id)); }, text: function (x) { return SL.name(ppl, x.employee_id); } },
        { label: 'Период', key: 'period' }, { label: 'Сумма', key: 'amount', render: function (x) { return SL.money(x.amount, x.currency); } }, { label: 'Способ', key: 'method', render: function (x) { return mName(x.method); } }, { label: 'Комментарий', key: 'comment' },
        { label: 'Зарегистрировал', key: 'created_by', render: function (x) { return esc(x.created_by === HR.uid ? HR.name(HR.me) : SL.name(ppl, x.created_by)); } }],
      search: function (x) { return SL.name(ppl, x.employee_id) + ' ' + x.period; }, empty: 'Выплат ещё не было'
    });
  }

  /* ---------- история условий ---------- */
  async function histTab(b) {
    var ppl = await SL.people(), r = await HR.db.from('sl_salary_history').select('*').order('created_at', { ascending: false }); if (r.error) throw r.error;
    var tt = function (t, c) { return (t || []).map(function (x) { return SL.money(x.min, c) + (x.max != null ? '–' + SL.money(x.max, c) : '+') + ' ' + x.rate + '%'; }).join(' · ') || '—'; };
    b.innerHTML = '<div class="card" id="hT"></div>';
    U.table(b.querySelector('#hT'), {
      rows: r.data, exportName: 'salary_history', columns: [{ label: 'Изменено', key: 'created_at', render: function (x) { return HR.fmt.dt(x.created_at); } }, { label: 'Сотрудник', key: 'employee_id', render: function (x) { return esc(SL.name(ppl, x.employee_id)); }, text: function (x) { return SL.name(ppl, x.employee_id); } },
        { label: 'Действует с', key: 'effective_from', render: function (x) { return HR.fmt.date(x.effective_from); } }, { label: 'Старый фикс', key: 'old_fixed', render: function (x) { return x.old_fixed == null ? '—' : SL.money(x.old_fixed, x.currency); } }, { label: 'Новый фикс', key: 'new_fixed', render: function (x) { return SL.money(x.new_fixed, x.currency); } },
        { label: 'Старые %', key: 'old_tiers', render: function (x) { return '<span class="small">' + esc(tt(x.old_tiers, x.currency)) + '</span>'; }, text: function (x) { return tt(x.old_tiers, x.currency); } }, { label: 'Новые %', key: 'new_tiers', render: function (x) { return '<span class="small">' + esc(tt(x.new_tiers, x.currency)) + '</span>'; }, text: function (x) { return tt(x.new_tiers, x.currency); } },
        { label: 'Кто изменил', key: 'created_by', render: function (x) { return esc(x.created_by === HR.uid ? HR.name(HR.me) : SL.name(ppl, x.created_by)); } }, { label: 'Причина', key: 'reason' }],
      empty: 'Изменений ещё не было'
    });
  }

  /* ---------- сотрудник: моя зарплата ---------- */
  async function myPayroll(el) {
    el.innerHTML = U.skeleton(5);
    var cur = await SL.rpc('sl_payroll_preview', { p_emp: HR.uid, p_period: HR.ym() }).catch(function () { return null; });
    var calcs = (await HR.db.from('sl_payroll_calcs').select('*').eq('employee_id', HR.uid).order('period', { ascending: false })).data || [];
    var pays = (await HR.db.from('sl_payments').select('*').eq('employee_id', HR.uid).order('paid_at', { ascending: false })).data || [];
    var bon = (await HR.db.from('sl_bonuses').select('*').eq('employee_id', HR.uid).order('op_date', { ascending: false }).limit(50)).data || [];
    var pen = (await HR.db.from('sl_penalties').select('*').eq('employee_id', HR.uid).order('op_date', { ascending: false }).limit(50)).data || [];
    var adv = (await HR.db.from('sl_advances').select('*').eq('employee_id', HR.uid).order('op_date', { ascending: false }).limit(50)).data || [];
    var saved = calcs.find(function (c) { return c.period === HR.ym(); });
    var p = saved && (saved.status === 'approved' || saved.status === 'paid') ? saved : cur;
    var html = '';
    if (!p || p.status === 'pending') html += U.card(U.empty('Условия оплаты ещё не настроены', 'CEO настроит фикс и процентные диапазоны.'));
    else {
      var c = p.currency;
      html += '<div class="grid g4">' + U.stat('Fixed Salary', SL.money(p.fixed_salary, c)) + U.stat('Gross Sales', SL.money(p.gross_sales, c)) + U.stat('Refunds', '<span class="neg">' + SL.money(p.refunds, c) + '</span>') + U.stat('Net Sales', SL.money(p.net_sales, c)) +
        U.stat('Current Commission Rate', SL.pct(+p.rate)) + U.stat('Commission Amount', SL.money(p.commission, c)) + U.stat('Bonuses', '<span class="pos">' + SL.money(p.bonuses, c) + '</span>') + U.stat('Penalties', '<span class="neg">' + SL.money(p.penalties, c) + '</span>') +
        U.stat('Advances', SL.money(p.advances, c)) + U.stat('Total Earned', '<b>' + SL.money(p.earned, c) + '</b>') + U.stat('Remaining Payable', +p.remaining < 0 ? '<span class="neg">Долг ' + SL.money(-p.remaining, c) + '</span>' : SL.money(p.remaining, c)) +
        U.stat('Payment Status', saved ? (ST[saved.status] || [saved.status])[0] : 'Pending') + '</div>' +
        U.card(p.to_next_tier != null ? '<div class="row" style="justify-content:space-between"><span>До следующего уровня комиссии <b>' + SL.pct(+p.next_tier_rate) + '</b> осталось</span><b class="bignum">' + SL.money(p.to_next_tier, c) + '</b></div>' + U.prog(+p.next_tier_min ? (+p.net_sales) / (+p.next_tier_min) * 100 : 0) + '<p class="small muted">Процент применяется ко всей сумме Net Sales (WHOLE). Подарки Hadya в расчёт не входят.</p>' : '<b>Вы на максимальном уровне комиссии</b>', { title: 'Distance to Next Commission Tier · ' + SL.ymLabel(HR.ym()), cls: 'mt' }) +
        U.card(SL.calcBreakdown(Object.assign({ details: p }, p)), { title: 'Как посчитано', cls: 'mt' });
    }
    html += U.card('<div id="myC"></div>', { title: 'История начислений', cls: 'mt' }) + U.card('<div id="myP"></div>', { title: 'История выплат', cls: 'mt' }) +
      '<div class="grid g3 mt">' + U.card(listOf(bon, 'reason'), { title: 'Мои бонусы' }) + U.card(listOf(pen, 'reason'), { title: 'Мои штрафы' }) + U.card(listOf(adv, 'comment'), { title: 'Мои авансы' }) + '</div>' +
      '<p class="small muted">Сотрудник не может изменять свою зарплату. Вопросы по начислениям — к CEO.</p>';
    el.innerHTML = html;
    U.table(el.querySelector('#myC'), { rows: calcs, columns: [{ label: 'Месяц', key: 'period', render: function (x) { return SL.ymLabel(x.period); } }, { label: 'Net', key: 'net_sales', render: function (x) { return SL.money(x.net_sales, x.currency); } }, { label: 'Комиссия', key: 'commission', render: function (x) { return SL.money(x.commission, x.currency); } }, { label: 'Начислено', key: 'earned', render: function (x) { return SL.money(x.earned, x.currency); } }, { label: 'К выплате', key: 'remaining', render: function (x) { return SL.money(x.remaining, x.currency); } }, { label: 'Статус', key: 'status', render: function (x) { return stBadge(x.status); } }], onRow: function (x) { U.sheet('<h2>' + SL.ymLabel(x.period) + '</h2>' + SL.calcBreakdown(x)); }, empty: 'Расчётов пока нет' });
    U.table(el.querySelector('#myP'), { rows: pays, columns: [{ label: 'Дата', key: 'paid_at', render: function (x) { return HR.fmt.date(x.paid_at); } }, { label: 'За период', key: 'period' }, { label: 'Сумма', key: 'amount', render: function (x) { return SL.money(x.amount, x.currency); } }, { label: 'Способ', key: 'method', render: function (x) { return mName(x.method); } }], empty: 'Выплат пока нет' });
  }
  function listOf(a, k) { return a.length ? '<div class="list">' + a.map(function (x) { return '<div class="it"><div class="m"><b>' + SL.money(x.amount, x.currency) + (x.status === 'cancelled' ? ' ' + U.badge('отменено', '') : '') + '</b><span>' + HR.fmt.date(x.op_date) + ' · ' + esc(x[k] || '') + '</span></div></div>'; }).join('') + '</div>' : '<p class="small muted">Нет</p>'; }
})();
