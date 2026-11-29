/* ALFAJR · HR DEPARTMENT — m-kpi.js (A4): KPI MANAGERS — goals, progress, analytics, rewards */
(function () {
  'use strict';

  var MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
  var MON_S = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];

  function T(k, s, vars) {
    var r = (window.HR && HR.t) ? HR.t('kpi.' + k, s) : s;
    if (vars) Object.keys(vars).forEach(function (n) { r = String(r).split('{' + n + '}').join(vars[n]); });
    return r;
  }
  function esc(s) { return HR.ui.esc(s == null ? '' : String(s)); }
  function num(x) { var n = Number(x); return isFinite(n) ? n : 0; }

  /* ---------- pure date helpers (YYYY-MM-DD, calendar-based, timezone-free) ---------- */
  function dn(s) { var p = String(s).slice(0, 10).split('-'); return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 864e5); }
  function ds(n) { return new Date(n * 864e5).toISOString().slice(0, 10); }
  function wd(n) { return (new Date(n * 864e5).getUTCDay() + 6) % 7; } // 0 = Mon
  function ymRange(ym) {
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7);
    var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { from: ym + '-01', to: ym + '-' + (last < 10 ? '0' : '') + last };
  }
  function ymShift(ym, k) {
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1 + k;
    y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
    return y + '-' + (m < 9 ? '0' : '') + (m + 1);
  }
  function ymLabel(ym) { return MONTHS[+ym.slice(5, 7) - 1] + ' ' + ym.slice(0, 4); }
  function dShort(s) { var p = s.split('-'); return (+p[2]) + '.' + p[1]; }

  /* Calendar weeks Mon–Sun clipped to the period; edge fragments shorter than 3 days are merged into the neighbour week */
  function periodWeeks(start, end) {
    var s = dn(start), e = dn(end), out = [], cur = s;
    if (e < s) return [];
    while (cur <= e) { var we = Math.min(e, cur + (6 - wd(cur))); out.push({ a: cur, b: we }); cur = we + 1; }
    if (out.length > 1 && out[0].b - out[0].a + 1 < 3) { out[1].a = out[0].a; out.shift(); }
    var L = out.length;
    if (L > 1 && out[L - 1].b - out[L - 1].a + 1 < 3) { out[L - 2].b = out[L - 1].b; out.pop(); }
    return out.map(function (w, i) { return { n: i + 1, from: ds(w.a), to: ds(w.b), a: w.a, b: w.b, days: w.b - w.a + 1 }; });
  }
  /* Auto-split target over weeks, proportional to days; integers via largest remainder */
  function autoSplit(target, start, end) {
    var weeks = periodWeeks(start, end); target = num(target);
    if (!weeks.length) return [];
    var tot = weeks.reduce(function (a, w) { return a + w.days; }, 0);
    var raw = weeks.map(function (w) { return target * w.days / tot; });
    if (Math.round(target) !== target) return raw.map(function (x) { return Math.round(x * 10) / 10; });
    var fl = raw.map(Math.floor), rest = target - fl.reduce(function (a, b) { return a + b; }, 0);
    raw.map(function (x, i) { return { i: i, f: x - fl[i] }; }).sort(function (p, q) { return q.f - p.f || p.i - q.i; })
      .slice(0, rest).forEach(function (o) { fl[o.i]++; });
    return fl;
  }

  function nf(x) { return (Math.round(num(x) * 10) / 10).toLocaleString('ru-RU', { maximumFractionDigits: 1 }); }

  function isPublish(goal) { return /reels|рилс|stories|сторис|пост|post|публикац|видео|video/i.test((goal.unit || '') + ' ' + (goal.title || '')); }

  /* ---------- deterministic KPI calculation ---------- */
  function kpiCalc(goal, progressRows, todayStr) {
    var today = todayStr || HR.today();
    var rows = (progressRows || []).filter(function (r) { return !r.goal_id || r.goal_id === goal.id; });
    var target = num(goal.target);
    var unit = goal.unit ? ' ' + goal.unit : '';
    var done = rows.reduce(function (a, r) { return a + num(r.value); }, 0);
    var integral = Math.round(target) === target && rows.every(function (r) { return Math.round(num(r.value)) === num(r.value); });
    var up = function (x) { return x == null ? null : Math.max(0, integral ? Math.ceil(x - 1e-9) : Math.ceil(x * 10 - 1e-9) / 10); };

    var s = dn(goal.period_start), e = dn(goal.period_end), t = dn(today);
    var totalDays = Math.max(1, e - s + 1);
    var notStarted = t < s, ended = t > e;
    var asOf = Math.min(t, e);
    var elapsedDays = notStarted ? 0 : Math.min(totalDays, asOf - s + 1);
    var remainingDays = ended ? 0 : (notStarted ? totalDays : e - t + 1);   // calendar days left incl. today
    var futureDays = ended ? 0 : (notStarted ? totalDays : e - t);          // days after today
    var remaining = Math.max(0, target - done);
    var pct = target > 0 ? done / target * 100 : 0;

    var pacePerDay = elapsedDays >= 1 ? done / elapsedDays : null;
    var pacePerWeek = pacePerDay == null ? null : pacePerDay * 7;
    var reqPerDay = remainingDays > 0 ? remaining / remainingDays : null;
    var reqPerWeek = remainingDays > 0 ? (remainingDays >= 7 ? remaining / (remainingDays / 7) : remaining) : null;
    var forecast = pacePerDay == null ? null : done + pacePerDay * futureDays;

    var todayDone = rows.filter(function (r) { return String(r.date).slice(0, 10) === today; }).reduce(function (a, r) { return a + num(r.value); }, 0);
    var needToday = null;
    if (remainingDays > 0 && !notStarted) {
      var remStart = Math.max(0, target - (done - todayDone));
      needToday = Math.max(0, remStart / remainingDays - todayDone);
    }

    // weekly breakdown
    var wk = periodWeeks(goal.period_start, goal.period_end);
    var wt = Array.isArray(goal.weekly_targets) && goal.weekly_targets.length === wk.length &&
      goal.weekly_targets.every(function (x) { return x !== null && x !== '' && isFinite(Number(x)); })
      ? goal.weekly_targets.map(num) : autoSplit(target, goal.period_start, goal.period_end);
    var curIdx = -1;
    var weeks = wk.map(function (w, i) {
      var sum = rows.filter(function (r) { var d = dn(r.date); return d >= w.a && d <= w.b; }).reduce(function (a, r) { return a + num(r.value); }, 0);
      if (!notStarted && asOf >= w.a && asOf <= w.b) curIdx = i;
      return { n: w.n, from: w.from, to: w.to, days: w.days, done: sum, target: wt[i], past: w.b < t, current: false };
    });
    if (curIdx >= 0) weeks[curIdx].current = !ended;
    var cur = curIdx >= 0 ? weeks[curIdx] : null, prev = curIdx > 0 ? weeks[curIdx - 1] : null;
    var weekChange = cur && prev ? cur.done - prev.done : null;
    var weekRemaining = cur && !ended ? Math.max(0, cur.target - cur.done) : null;

    // planned cumulative amount by today (weekly checkpoints, current week prorated by days)
    var expected = 0;
    weeks.forEach(function (w) {
      var a = dn(w.from), b = dn(w.to);
      if (notStarted || a > asOf) return;
      expected += b <= asOf ? w.target : w.target * (asOf - a + 1) / w.days;
    });

    var status;
    if (target > 0 && done >= target) status = 'done';
    else if (notStarted || elapsedDays < 1 || (elapsedDays < 3 && done === 0)) status = 'insufficient_data';
    else if (ended) status = 'failed';
    else status = (forecast >= target - 1e-9 || done >= expected - 1e-9) ? 'on_track' : 'behind';
    if (status === 'insufficient_data') forecast = null;

    var monthly = totalDays >= 28;
    var head = T('m_head', 'Ты выполнил {d} из {t}{u}.', { d: nf(done), t: nf(target), u: unit });
    var msg;
    if (status === 'done') msg = T('m_done', 'Цель выполнена: {d} из {t}{u}.', { d: nf(done), t: nf(target), u: unit });
    else if (status === 'insufficient_data') {
      msg = notStarted ? T('m_ns', 'Период ещё не начался ({d}). Прогноз появится после первых данных.', { d: HR.fmt.date(goal.period_start) })
        : head + ' ' + T('m_ins', 'Недостаточно данных для прогноза: прошло {n} дн.', { n: elapsedDays });
    } else if (status === 'failed') msg = T('m_fail', 'Период завершён. Выполнено {d} из {t}{u} — цель не достигнута.', { d: nf(done), t: nf(target), u: unit });
    else if (status === 'on_track') msg = head + ' ' + (monthly ? T('m_on', 'Текущий темп позволяет достичь месячной цели.') : T('m_on2', 'Текущий темп позволяет достичь цели в срок.'));
    else {
      var verb = isPublish(goal) ? T('v_pub', 'публиковать') : T('v_do', 'выполнять');
      var till = monthly ? T('till_m', 'до конца месяца') : T('till_p', 'до конца периода');
      if (remainingDays >= 7) msg = head + ' ' + T('m_beh', 'Чтобы успеть {till}, тебе нужно в среднем {verb} {n}{u} в неделю в оставшийся период.', { till: till, verb: verb, n: nf(up(reqPerWeek)), u: unit });
      else msg = head + ' ' + T('m_beh2', 'Чтобы успеть {till}, нужно выполнить ещё {n}{u} за {d} дн.', { till: till, n: nf(up(remaining)), u: unit, d: remainingDays });
      if (needToday != null) msg += ' ' + T('m_today', 'Сегодня нужно: {n}{u}.', { n: nf(up(needToday)), u: unit });
    }

    return {
      target: target, done: done, remaining: remaining, pct: pct, pctCapped: Math.min(100, pct),
      totalDays: totalDays, elapsedDays: elapsedDays, remainingDays: remainingDays,
      elapsedWeeks: elapsedDays / 7, remainingWeeks: remainingDays / 7,
      pacePerDay: pacePerDay, pacePerWeek: pacePerWeek, reqPerDay: reqPerDay, reqPerWeek: reqPerWeek,
      reqPerDayR: up(reqPerDay), reqPerWeekR: up(reqPerWeek), needToday: needToday, needTodayR: up(needToday), todayDone: todayDone,
      forecast: forecast, expected: expected, status: status, notStarted: notStarted, ended: ended,
      weeks: weeks, currentWeek: cur, prevWeek: prev, weekChange: weekChange, weekRemaining: weekRemaining,
      dailyTarget: goal.daily_target != null && goal.daily_target !== '' ? num(goal.daily_target) : target / totalDays,
      integral: integral, message: msg
    };
  }

  /* ---------- data ---------- */
  async function loadGoals(opts) {
    var q = HR.db.from('hr_kpi_goals').select('*');
    if (opts.uid) q = q.eq('employee_id', opts.uid);
    if (opts.from) q = q.gte('period_end', opts.from);
    if (opts.to) q = q.lte('period_start', opts.to);
    var r = await q.order('period_start', { ascending: false }).order('created_at', { ascending: true });
    if (r.error) throw r.error;
    var goals = r.data || [];
    var ids = goals.map(function (g) { return g.id; });
    var prog = [], rew = [];
    for (var i = 0; i < ids.length; i += 150) {
      var part = ids.slice(i, i + 150);
      var p = await HR.db.from('hr_kpi_progress').select('*').in('goal_id', part).order('date', { ascending: false }).order('created_at', { ascending: false });
      if (p.error) throw p.error;
      var w = await HR.db.from('hr_kpi_rewards').select('*').in('goal_id', part);
      if (w.error) throw w.error;
      prog = prog.concat(p.data || []); rew = rew.concat(w.data || []);
    }
    var today = HR.today();
    goals.forEach(function (g) {
      g._rows = prog.filter(function (x) { return x.goal_id === g.id; });
      g._rew = rew.filter(function (x) { return x.goal_id === g.id && x.status !== 'rejected'; });
      g._confirmed = g._rew.filter(function (x) { return x.status === 'confirmed' || x.status === 'paid'; }).reduce(function (a, x) { return a + num(x.amount); }, 0);
      g._calc = kpiCalc(g, g._rows, today);
    });
    return goals;
  }
  function summarize(goals) {
    var act = goals.filter(function (g) { return g.status !== 'cancelled'; });
    var pct = act.length ? act.reduce(function (a, g) { return a + g._calc.pctCapped; }, 0) / act.length : 0;
    return {
      goals: act, pct: pct,
      potential: act.reduce(function (a, g) { return a + num(g.reward); }, 0),
      earned: act.filter(function (g) { return g._calc.status === 'done'; }).reduce(function (a, g) { return a + num(g.reward); }, 0),
      confirmed: act.reduce(function (a, g) { return a + g._confirmed; }, 0),
      behind: act.filter(function (g) { return g._calc.status === 'behind' && g.status === 'active'; }).length
    };
  }
  async function kpiSummary(uid, ym) {
    ym = ym || HR.ym();
    var rg = ymRange(ym);
    var goals = await loadGoals({ uid: uid, from: rg.from, to: rg.to });
    return summarize(goals);
  }

  /* ---------- UI helpers ---------- */
  var ST = {
    done: { l: 'Done', tone: 'ok', c: 'var(--ok)' },
    on_track: { l: 'On Track', tone: 'info', c: 'var(--info)' },
    behind: { l: 'Behind Schedule', tone: 'bad', c: 'var(--bad)' },
    failed: { l: 'Не выполнено', tone: 'bad', c: 'var(--bad)' },
    insufficient_data: { l: 'Недостаточно данных', tone: '', c: 'var(--t3)' }
  };
  function stBadge(c) { var m = ST[c.status]; return HR.ui.badge(T('st_' + c.status, m.l), m.tone); }
  function gsBadge(g) {
    if (g.status === 'closed') return HR.ui.badge(T('g_closed', 'Закрыт'), 'brand');
    if (g.status === 'cancelled') return HR.ui.badge(T('g_cancel', 'Отменён'), 'warn');
    return '';
  }
  function ring(pct, color, size) {
    size = size || 64; var r = size / 2 - 5, C = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '" style="flex:none">' +
      '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="var(--s2)" stroke-width="7"/>' +
      '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="7" stroke-linecap="round" stroke-dasharray="' + (C * p / 100) + ' ' + C + '" transform="rotate(-90 ' + size / 2 + ' ' + size / 2 + ')"/>' +
      '<text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" font-size="' + Math.round(size / 4.6) + '" font-weight="700" fill="var(--t)">' + Math.round(pct) + '%</text></svg>';
  }
  function monthOptions(sel) {
    var cur = HR.ym(), out = [];
    for (var k = 2; k >= -12; k--) { var m = ymShift(cur, k); out.push('<option value="' + m + '"' + (m === sel ? ' selected' : '') + '>' + esc(ymLabel(m)) + '</option>'); }
    if (out.join('').indexOf('"' + sel + '"') < 0) out.push('<option value="' + sel + '" selected>' + esc(ymLabel(sel)) + '</option>');
    return out.join('');
  }
  function metricsHtml(g) {
    var c = g._calc, u = g.unit ? ' ' + esc(g.unit) : '';
    var items = [
      [T('l_target', 'Цель'), nf(c.target) + u],
      [T('l_done', 'Выполнено'), nf(c.done) + u],
      [T('l_left', 'Осталось'), nf(c.remaining) + u],
      [T('l_pct', 'Выполнение'), Math.round(c.pct) + '%'],
      [T('l_pace', 'Средний темп'), c.pacePerWeek == null ? '—' : nf(c.pacePerWeek) + T('per_w', ' / нед')],
      [T('l_req', 'Нужный темп'), c.status === 'done' || c.reqPerWeek == null ? '—' : nf(c.reqPerWeekR) + T('per_w', ' / нед') + ' · ' + nf(c.reqPerDayR) + T('per_d', ' / день')],
      [T('l_fc', 'Прогноз'), c.forecast == null ? (c.status === 'done' ? nf(c.done) + u : T('no_data', 'нет данных')) : '≈ ' + nf(c.forecast) + u],
      [T('l_today', 'Нужно сегодня'), c.status === 'done' || c.needTodayR == null ? '—' : nf(c.needTodayR) + u],
      [T('l_week', 'Эта неделя'), c.currentWeek ? nf(c.currentWeek.done) + ' / ' + nf(c.integral ? Math.round(c.currentWeek.target) : c.currentWeek.target) : '—'],
      [T('l_chg', 'К прошлой неделе'), c.weekChange == null ? '—' : (c.weekChange > 0 ? '+' : '') + nf(c.weekChange)],
      [T('l_days', 'Дней осталось'), String(c.remainingDays) + ' / ' + c.totalDays],
      [T('l_daily', 'Ориентир в день'), nf(c.dailyTarget) + u]
    ];
    return '<div class="grid g4 mt">' + items.map(function (it) {
      return '<div><div class="small muted">' + esc(it[0]) + '</div><b>' + it[1] + '</b></div>';
    }).join('') + '</div>';
  }
  function rewardHtml(g) {
    var c = g._calc, R = num(g.reward);
    var earned = c.status === 'done' ? R : 0;
    return '<div class="row wrap mt small">' +
      '<span class="muted">' + T('r_pot', 'Потенциально:') + '</span> <b>' + HR.fmt.money(R) + '</b>' +
      '<span class="muted">' + T('r_earn', 'Заработано:') + '</span> <b>' + HR.fmt.money(earned) + '</b>' +
      '<span class="muted">' + T('r_conf', 'Подтверждено:') + '</span> <b>' + HR.fmt.money(g._confirmed) + '</b>' +
      (g._confirmed > 0 && c.status !== 'done' ? HR.ui.badge(T('r_warn', 'Подтверждено, но цель ниже 100%'), 'warn') : '') +
      '</div>';
  }
  function weekChart(el, g) {
    var c = g._calc;
    if (!c.weeks.length) { el.innerHTML = '<div class="small muted">' + T('no_weeks', 'Нет недель в периоде') + '</div>'; return; }
    HR.ui.chart.bar(el, {
      labels: c.weeks.map(function (w) { return T('wk', 'Н') + w.n + ' ' + dShort(w.from) + '–' + dShort(w.to); }),
      series: [
        { name: T('s_plan', 'План'), values: c.weeks.map(function (w) { return Math.round(w.target * 10) / 10; }), color: 'var(--line2)' },
        { name: T('s_fact', 'Факт'), values: c.weeks.map(function (w) { return w.done; }), color: 'var(--b)' }
      ], height: 160
    });
  }
  function aiText(d) {
    if (d == null) return '';
    if (typeof d === 'string') return d;
    var t = d.text || d.advice || d.summary || d.message;
    if (t) return String(t);
    if (Array.isArray(d.recommendations)) return d.recommendations.join('\n');
    try { return JSON.stringify(d, null, 2); } catch (e) { return String(d); }
  }
  async function aiAdvice(g, box) {
    var c = g._calc;
    box.innerHTML = '<div class="small muted">' + T('ai_wait', 'AI анализирует…') + '</div>';
    var res;
    try {
      res = await HR.ai('kpi_advice', {
        goal: { title: g.title, unit: g.unit, target: num(g.target), period_start: g.period_start, period_end: g.period_end, reward: num(g.reward), conditions: g.conditions },
        today: HR.today(),
        calc: {
          done: c.done, remaining: c.remaining, pct: Math.round(c.pct), status: c.status, elapsed_days: c.elapsedDays, remaining_days: c.remainingDays,
          pace_per_week: c.pacePerWeek, required_per_week: c.reqPerWeek, required_per_day: c.reqPerDay, need_today: c.needToday,
          forecast: c.forecast, week_change: c.weekChange, weeks: c.weeks.map(function (w) { return { n: w.n, from: w.from, to: w.to, done: w.done, target: w.target }; })
        }
      });
    } catch (e) { res = { ok: false, reason: e && e.message }; }
    if (res && res.ok) {
      box.innerHTML = '<div class="card" style="background:var(--s2);box-shadow:none"><div class="row small"><b>' + HR.icon('sparkle') + ' ' + T('ai_t', 'AI-рекомендация') + '</b></div><div class="mt small" style="white-space:pre-wrap">' + esc(aiText(res.data)) + '</div></div>';
    } else if (res && res.reason === 'not_configured') {
      box.innerHTML = '<div class="small muted mt">' + T('ai_nc', 'AI не подключён. Показатели выше рассчитаны системой по фактическим данным.') + '</div>';
    } else {
      box.innerHTML = '<div class="small muted mt">' + T('ai_err', 'AI сейчас недоступен') + (res && res.reason ? ': ' + esc(res.reason) : '') + '</div>';
    }
  }

  /* ---------- goal detail sheet ---------- */
  function openGoal(g, isAdmin, names) {
    var c = g._calc;
    var rowsHtml = g._rows.length ? '<div class="list">' + g._rows.map(function (r) {
      return '<div class="it"><div class="m"><b>' + (num(r.value) > 0 ? '+' : '') + nf(r.value) + (g.unit ? ' ' + esc(g.unit) : '') + '</b><span>' + esc(HR.fmt.date(r.date)) + (r.note ? ' · ' + esc(r.note) : '') + '</span></div>' +
        (isAdmin ? '<button class="btn sm ghost" data-del="' + esc(r.id) + '" title="' + T('del', 'Удалить') + '">' + HR.icon('trash') + '</button>' : '') + '</div>';
    }).join('') + '</div>' : HR.ui.empty(T('no_rows', 'Записей пока нет'), isAdmin ? T('no_rows_a', 'Добавьте первый результат') : T('no_rows_e', 'Прогресс вносит администратор'));
    var sh = HR.ui.sheet(
      '<div class="row"><div class="m" style="flex:1"><div class="eyebrow">' + (isAdmin ? esc(names[g.employee_id] || '') : 'KPI') + '</div><h2 style="margin:2px 0 0">' + esc(g.title) + '</h2>' +
      '<div class="small muted">' + esc(HR.fmt.date(g.period_start)) + ' — ' + esc(HR.fmt.date(g.period_end)) + (g.conditions ? ' · ' + esc(g.conditions) : '') + '</div></div>' +
      ring(c.pct, ST[c.status].c, 72) + '</div>' +
      '<div class="row wrap mt">' + stBadge(c) + gsBadge(g) + '</div>' +
      '<p class="small" style="margin:10px 0 0">' + esc(c.message) + '</p>' +
      metricsHtml(g) + rewardHtml(g) +
      '<h3 class="mt">' + T('weekly', 'Прогресс по неделям') + '</h3><div data-wc></div>' +
      '<div class="row wrap mt">' + (isAdmin && g.status === 'active' ? '<button class="btn primary sm" data-addp>' + HR.icon('plus') + ' ' + T('add_p', 'Внести прогресс') + '</button>' : '') +
      '<button class="btn sm" data-ai>' + HR.icon('sparkle') + ' ' + T('ai_t', 'AI-рекомендация') + '</button>' +
      '<button class="btn sm ghost right" data-close>' + T('close', 'Закрыть') + '</button></div><div data-aibox></div>' +
      '<h3 class="mt">' + T('entries', 'Записи прогресса') + '</h3>' + rowsHtml
    );
    weekChart(sh.el.querySelector('[data-wc]'), g);
    sh.el.addEventListener('click', async function (ev) {
      var b = ev.target.closest('button'); if (!b) return;
      if (b.hasAttribute('data-close')) sh.close();
      else if (b.hasAttribute('data-ai')) aiAdvice(g, sh.el.querySelector('[data-aibox]'));
      else if (b.hasAttribute('data-addp')) { sh.close(); addProgress(g); }
      else if (b.hasAttribute('data-del')) {
        if (!(await HR.ui.confirm(T('del_q', 'Удалить запись прогресса?'), { okText: T('del', 'Удалить'), danger: true }))) return;
        var id = b.getAttribute('data-del');
        var r = await HR.db.from('hr_kpi_progress').delete().eq('id', id);
        if (r.error) return HR.ui.toast(r.error.message, 'bad');
        HR.audit('kpi_progress_delete', 'hr_kpi_progress', id, { goal_id: g.id });
        HR.ui.toast(T('deleted', 'Удалено'), 'ok'); sh.close(); HR.refresh();
      }
    });
  }

  /* ---------- admin actions ---------- */
  async function goalForm(dir, g) {
    var staff = dir.filter(function (p) { return p.status !== 'disabled' && p.role !== 'camera' && (p.role !== 'admin' || (g && g.employee_id === p.id)); });
    if (!staff.length) staff = dir.filter(function (p) { return p.role !== 'camera'; });
    var rg = ymRange(state.ym);
    var vals = await HR.ui.form({
      title: g ? T('edit_t', 'Изменить KPI') : T('new_t', 'Новый KPI'),
      fields: [
        { name: 'employee_id', label: T('f_emp', 'Сотрудник'), type: 'select', required: true, value: g ? g.employee_id : (state.emp || ''), options: staff.map(function (p) { return { v: p.id, l: HR.name(p) + (p.position ? ' · ' + p.position : '') }; }) },
        { name: 'title', label: T('f_title', 'Название KPI'), type: 'text', required: true, value: g ? g.title : '', placeholder: 'Reels' },
        { name: 'unit', label: T('f_unit', 'Единица'), type: 'text', value: g ? g.unit || '' : '', placeholder: 'Reels, лидов, отчётов' },
        { name: 'target', label: T('f_target', 'Цель на период (количество)'), type: 'number', step: 'any', required: true, value: g ? g.target : '' },
        { name: 'reward', label: T('f_reward', 'Вознаграждение, $'), type: 'number', step: 'any', value: g ? g.reward : 0 },
        { name: 'period_start', label: T('f_from', 'Начало периода'), type: 'date', required: true, value: g ? g.period_start : rg.from },
        { name: 'period_end', label: T('f_to', 'Конец периода (срок)'), type: 'date', required: true, value: g ? g.period_end : rg.to },
        { name: 'weekly', label: T('f_weekly', 'Недельные контрольные точки'), type: 'text', value: g && Array.isArray(g.weekly_targets) && g.weekly_targets.length ? g.weekly_targets.join(', ') : '', placeholder: '5, 5, 5, 5', hint: T('f_weekly_h', 'Через запятую, по числу недель периода. Пусто — авто-разбивка по дням недель.') },
        { name: 'daily_target', label: T('f_daily', 'Ежедневный ориентир'), type: 'number', step: 'any', value: g && g.daily_target != null ? g.daily_target : '', hint: T('f_daily_h', 'Пусто — цель / дни периода') },
        { name: 'conditions', label: T('f_cond', 'Условия начисления'), type: 'textarea', value: g ? g.conditions || '' : 'Цель выполнена на 100%' }
      ],
      submit: T('save', 'Сохранить')
    });
    if (!vals) return;
    var target = num(vals.target);
    if (!(target > 0)) return HR.ui.toast(T('e_target', 'Цель должна быть больше 0'), 'bad');
    if (!vals.period_start || !vals.period_end || dn(vals.period_end) < dn(vals.period_start)) return HR.ui.toast(T('e_period', 'Проверьте даты периода'), 'bad');
    var weeks = periodWeeks(vals.period_start, vals.period_end);
    var wt;
    var wraw = String(vals.weekly || '').trim();
    if (wraw) {
      wt = wraw.split(/[,;\s]+/).filter(Boolean).map(function (x) { return Number(String(x).replace(',', '.')); });
      if (wt.some(function (x) { return !isFinite(x) || x < 0; })) return HR.ui.toast(T('e_weekly', 'Недельные точки: только числа'), 'bad');
      if (wt.length !== weeks.length) {
        var ok = await HR.ui.confirm(T('w_mis', 'В периоде {n} нед., а указано {k} точек. Использовать авто-разбивку?', { n: weeks.length, k: wt.length }), { okText: T('auto', 'Авто-разбивка') });
        if (!ok) return;
        wt = autoSplit(target, vals.period_start, vals.period_end);
      }
    } else wt = autoSplit(target, vals.period_start, vals.period_end);
    var row = {
      employee_id: vals.employee_id, title: String(vals.title).trim(), unit: String(vals.unit || '').trim() || null,
      target: target, reward: Math.max(0, num(vals.reward)), period_start: vals.period_start, period_end: vals.period_end,
      weekly_targets: wt, daily_target: vals.daily_target === '' || vals.daily_target == null ? null : num(vals.daily_target),
      conditions: String(vals.conditions || '').trim() || 'Цель выполнена на 100%'
    };
    var r;
    if (g) r = await HR.db.from('hr_kpi_goals').update(row).eq('id', g.id).select().single();
    else { row.created_by = HR.uid; row.status = 'active'; r = await HR.db.from('hr_kpi_goals').insert(row).select().single(); }
    if (r.error) return HR.ui.toast(r.error.message, 'bad');
    HR.audit(g ? 'kpi_update' : 'kpi_create', 'hr_kpi_goals', r.data.id, row);
    if (!g) HR.notify(row.employee_id, 'kpi', T('n_new', 'Новый KPI: {t}', { t: row.title }), T('n_new_b', 'Цель: {n}{u}, вознаграждение {m}. Период {a} — {b}.', { n: nf(target), u: row.unit ? ' ' + row.unit : '', m: HR.fmt.money(row.reward), a: HR.fmt.date(row.period_start), b: HR.fmt.date(row.period_end) }), '#/kpi');
    HR.ui.toast(T('saved', 'Сохранено'), 'ok');
    HR.refresh();
  }

  async function addProgress(g) {
    var today = HR.today();
    var defDate = dn(today) > dn(g.period_end) ? g.period_end : (dn(today) < dn(g.period_start) ? g.period_start : today);
    var vals = await HR.ui.form({
      title: T('add_p', 'Внести прогресс') + ' · ' + g.title,
      fields: [
        { name: 'date', label: T('f_date', 'Дата'), type: 'date', required: true, value: defDate },
        { name: 'value', label: T('f_val', 'Количество') + (g.unit ? ' (' + g.unit + ')' : ''), type: 'number', step: 'any', required: true, hint: T('f_val_h', 'Отрицательное значение — корректировка') },
        { name: 'note', label: T('f_note', 'Комментарий'), type: 'text' }
      ],
      submit: T('save', 'Сохранить')
    });
    if (!vals) return;
    var v = num(vals.value);
    if (!v) return HR.ui.toast(T('e_val', 'Введите количество'), 'bad');
    if (dn(vals.date) < dn(g.period_start) || dn(vals.date) > dn(g.period_end)) return HR.ui.toast(T('e_date', 'Дата вне периода KPI'), 'bad');
    var before = g._calc;
    var row = { goal_id: g.id, employee_id: g.employee_id, date: vals.date, value: v, note: String(vals.note || '').trim() || null, created_by: HR.uid };
    var r = await HR.db.from('hr_kpi_progress').insert(row).select().single();
    if (r.error) return HR.ui.toast(r.error.message, 'bad');
    HR.audit('kpi_progress_add', 'hr_kpi_progress', r.data.id, row);
    var after = kpiCalc(g, g._rows.concat([r.data]), today);
    if (after.status === 'done' && before.status !== 'done') {
      HR.notify(g.employee_id, 'kpi', T('n_done', 'KPI выполнен'), T('n_done_b', '{t}: {d} из {n}. Вознаграждение {m} ожидает подтверждения администратора.', { t: g.title, d: nf(after.done), n: nf(after.target), m: HR.fmt.money(g.reward) }), '#/kpi');
    } else if (after.status === 'behind' && before.status !== 'behind') {
      HR.notify(g.employee_id, 'kpi', T('n_beh', 'KPI отстаёт'), g.title + ': ' + after.message, '#/kpi');
    }
    HR.ui.toast(T('saved', 'Сохранено'), 'ok');
    HR.refresh();
  }

  async function setStatus(g, st) {
    var q = st === 'cancelled' ? T('q_cancel', 'Отменить KPI «{t}»? Вознаграждение по нему не будет начислено.', { t: g.title })
      : st === 'closed' ? T('q_close', 'Закрыть KPI «{t}»? Внесение прогресса будет остановлено.', { t: g.title })
        : T('q_open', 'Вернуть KPI «{t}» в работу?', { t: g.title });
    if (!(await HR.ui.confirm(q, { okText: T('yes', 'Да'), danger: st === 'cancelled' }))) return;
    var r = await HR.db.from('hr_kpi_goals').update({ status: st }).eq('id', g.id);
    if (r.error) return HR.ui.toast(r.error.message, 'bad');
    HR.audit('kpi_status', 'hr_kpi_goals', g.id, { status: st });
    HR.ui.toast(T('saved', 'Сохранено'), 'ok'); HR.refresh();
  }

  async function confirmReward(g) {
    var c = g._calc;
    if (c.status !== 'done') return HR.ui.toast(T('e_nd', 'Цель ещё не выполнена'), 'bad');
    var chk = await HR.db.from('hr_kpi_rewards').select('id,status').eq('goal_id', g.id).in('status', ['confirmed', 'paid']);
    if (chk.error) return HR.ui.toast(chk.error.message, 'bad');
    if ((chk.data || []).length) { HR.ui.toast(T('e_dup', 'Вознаграждение уже подтверждено'), 'bad'); return HR.refresh(); }
    if (!(await HR.ui.confirm(T('q_rew', 'Подтвердить вознаграждение {m} за KPI «{t}» ({d} из {n})?', { m: HR.fmt.money(g.reward), t: g.title, d: nf(c.done), n: nf(c.target) }), { okText: T('confirm', 'Подтвердить') }))) return;
    var row = { goal_id: g.id, employee_id: g.employee_id, amount: num(g.reward), status: 'confirmed', period: String(g.period_end).slice(0, 7), confirmed_by: HR.uid, confirmed_at: new Date().toISOString() };
    var r = await HR.db.from('hr_kpi_rewards').insert(row).select().single();
    if (r.error) return HR.ui.toast(r.error.message, 'bad');
    HR.audit('kpi_reward_confirm', 'hr_kpi_rewards', r.data.id, row);
    HR.notify(g.employee_id, 'reward', T('n_rew', 'KPI-бонус подтверждён'), T('n_rew_b', '{t}: {m} будет учтено в зарплате за {p}.', { t: g.title, m: HR.fmt.money(row.amount), p: ymLabel(row.period) }), '#/salary');
    HR.ui.toast(T('rew_ok', 'Вознаграждение подтверждено'), 'ok'); HR.refresh();
  }

  /* ---------- state ---------- */
  var state = { ym: null, emp: '', st: 'all' };

  function goalCard(g, isAdmin, names) {
    var c = g._calc, u = g.unit ? ' ' + esc(g.unit) : '';
    var canConfirm = isAdmin && c.status === 'done' && g.status !== 'cancelled' && g._confirmed <= 0 && num(g.reward) > 0;
    var acts = '<button class="btn sm" data-a="open" data-id="' + g.id + '">' + HR.icon('eye') + ' ' + T('details', 'Подробнее') + '</button>';
    if (isAdmin) {
      if (g.status === 'active') acts += '<button class="btn sm primary" data-a="prog" data-id="' + g.id + '">' + HR.icon('plus') + ' ' + T('progress', 'Прогресс') + '</button>';
      acts += '<button class="btn sm ghost" data-a="edit" data-id="' + g.id + '">' + HR.icon('edit') + '</button>';
      if (g.status === 'active') acts += '<button class="btn sm ghost" data-a="close" data-id="' + g.id + '">' + T('to_close', 'Закрыть') + '</button><button class="btn sm ghost" data-a="cancel" data-id="' + g.id + '">' + T('to_cancel', 'Отменить') + '</button>';
      else acts += '<button class="btn sm ghost" data-a="reopen" data-id="' + g.id + '">' + T('to_open', 'В работу') + '</button>';
      if (canConfirm) acts += '<button class="btn sm primary" data-a="reward" data-id="' + g.id + '">' + HR.icon('check') + ' ' + T('confirm_rew', 'Подтвердить вознаграждение') + '</button>';
    } else {
      acts += '<button class="btn sm ghost" data-a="ai" data-id="' + g.id + '">' + HR.icon('sparkle') + ' ' + T('ai_t', 'AI-рекомендация') + '</button>';
    }
    return '<div class="card">' +
      '<div class="row">' + ring(c.pct, ST[c.status].c, 64) +
      '<div class="m" style="flex:1;min-width:0">' + (isAdmin ? '<div class="small muted">' + esc(names[g.employee_id] || '—') + '</div>' : '') +
      '<b style="font-size:16px">' + esc(g.title) + '</b><div class="small muted">' + nf(c.done) + ' / ' + nf(c.target) + u + ' · ' + esc(HR.fmt.date(g.period_start)) + ' — ' + esc(HR.fmt.date(g.period_end)) + '</div>' +
      '<div class="row wrap" style="margin-top:6px">' + stBadge(c) + gsBadge(g) + (g._confirmed > 0 ? HR.ui.badge(T('b_conf', 'Бонус подтверждён'), 'ok') : '') + '</div></div></div>' +
      '<div class="mt">' + HR.ui.prog(c.pctCapped, ST[c.status].c) + '</div>' +
      '<p class="small" style="margin:10px 0 0">' + esc(c.message) + '</p>' +
      (isAdmin ? '' : metricsHtml(g) + '<div class="mt" data-wk="' + g.id + '"></div>') +
      rewardHtml(g) +
      '<div class="row wrap mt">' + acts + '</div><div data-aib="' + g.id + '"></div></div>';
  }

  /* ---------- ADMIN ---------- */
  async function renderAdmin(el) {
    var ym = state.ym, rg = ymRange(ym);
    el.innerHTML = HR.ui.title({
      eyebrow: 'KPI PERFORMANCE', title: T('title', 'KPI'), sub: T('sub_a', 'Цели, прогресс и вознаграждения сотрудников'),
      actions: '<select class="inp" id="kpiYm" style="width:auto">' + monthOptions(ym) + '</select><button class="btn primary" id="kpiNew">' + HR.icon('plus') + ' ' + T('new', 'Новый KPI') + '</button>'
    }) + HR.ui.skeleton(6);
    var dir, goals;
    try { dir = await HR.dir(); goals = await loadGoals({ from: rg.from, to: rg.to }); }
    catch (e) { HR.ui.toast(e.message || String(e), 'bad'); el.innerHTML = HR.ui.title({ eyebrow: 'KPI PERFORMANCE', title: T('title', 'KPI'), sub: e.message || String(e) }); return; }
    var names = {}; dir.forEach(function (p) { names[p.id] = HR.name(p); });
    var all = summarize(goals);

    // per employee
    var byEmp = {};
    goals.forEach(function (g) { (byEmp[g.employee_id] = byEmp[g.employee_id] || []).push(g); });
    var empRows = Object.keys(byEmp).map(function (id) {
      var s = summarize(byEmp[id]);
      return { id: id, name: names[id] || '—', count: s.goals.length, pct: s.pct, potential: s.potential, earned: s.earned, confirmed: s.confirmed, behind: s.behind,
        toConfirm: byEmp[id].filter(function (g) { return g._calc.status === 'done' && g.status !== 'cancelled' && g._confirmed <= 0 && num(g.reward) > 0; }).length };
    }).sort(function (a, b) { return a.name.localeCompare(b.name, 'ru'); });
    var toConfirm = empRows.reduce(function (a, r) { return a + r.toConfirm; }, 0);

    var list = goals.filter(function (g) {
      if (state.emp && g.employee_id !== state.emp) return false;
      if (state.st === 'all') return g.status !== 'cancelled';
      if (state.st === 'behind') return g.status === 'active' && g._calc.status === 'behind';
      if (state.st === 'done') return g._calc.status === 'done' && g.status !== 'cancelled';
      return g.status === state.st;
    });

    var empOpts = '<option value="">' + T('all_emp', 'Все сотрудники') + '</option>' + dir.filter(function (p) { return p.role !== 'camera'; }).map(function (p) {
      return '<option value="' + esc(p.id) + '"' + (p.id === state.emp ? ' selected' : '') + '>' + esc(HR.name(p)) + '</option>';
    }).join('');

    el.innerHTML = HR.ui.title({
      eyebrow: 'KPI PERFORMANCE', title: T('title', 'KPI'), sub: ymLabel(ym) + ' · ' + T('sub_a', 'Цели, прогресс и вознаграждения сотрудников'),
      actions: '<select class="inp" id="kpiYm" style="width:auto">' + monthOptions(ym) + '</select><button class="btn primary" id="kpiNew">' + HR.icon('plus') + ' ' + T('new', 'Новый KPI') + '</button>'
    }) +
      '<div class="grid g4">' +
      HR.ui.stat(T('s_cnt', 'KPI за месяц'), String(all.goals.length), T('s_emp', '{n} сотр.', { n: empRows.length }), 'brand') +
      HR.ui.stat(T('s_pct', 'Выполнение'), Math.round(all.pct) + '%', all.behind ? T('s_beh', 'отстают: {n}', { n: all.behind }) : T('s_nobeh', 'без отставаний'), all.behind ? 'bad' : 'ok') +
      HR.ui.stat(T('s_pot', 'Потенциально'), HR.fmt.money(all.potential), T('s_earn', 'заработано {m}', { m: HR.fmt.money(all.earned) }), 'info') +
      HR.ui.stat(T('s_conf', 'Подтверждено'), HR.fmt.money(all.confirmed), toConfirm ? T('s_tc', 'ждут подтверждения: {n}', { n: toConfirm }) : T('s_tc0', 'всё подтверждено'), toConfirm ? 'warn' : 'ok') +
      '</div>' +
      '<div class="grid g2 mt">' +
      HR.ui.card('<div id="kpiEmpChart"></div>', { title: T('c_emp', 'Выполнение по сотрудникам') }) +
      HR.ui.card('<div id="kpiStChart"></div>', { title: T('c_st', 'Статусы KPI') }) +
      '</div>' +
      HR.ui.card('<div id="kpiEmpTbl"></div>', { title: T('t_emp', 'Сотрудники и вознаграждения') }) +
      '<div class="card"><h3>' + HR.icon('target') + ' ' + T('goals', 'Цели') + '<span class="r small muted">' + list.length + '</span></h3>' +
      '<div class="tbar"><select class="inp" id="kpiEmp">' + empOpts + '</select>' +
      HR.ui.seg('kpiSt', [{ v: 'all', l: T('f_all', 'Все') }, { v: 'active', l: T('f_act', 'Активные') }, { v: 'behind', l: T('f_beh', 'Отстают') }, { v: 'done', l: T('f_done', 'Выполнены') }, { v: 'closed', l: T('f_cl', 'Закрытые') }, { v: 'cancelled', l: T('f_can', 'Отменённые') }], state.st) +
      '</div></div>' +
      '<div id="kpiList">' + (list.length ? list.map(function (g) { return goalCard(g, true, names); }).join('') :
        HR.ui.empty(T('empty_a', 'Нет KPI за этот период'), T('empty_a2', 'Создайте цель сотруднику на месяц'), '<button class="btn primary" id="kpiNew2">' + HR.icon('plus') + ' ' + T('new', 'Новый KPI') + '</button>')) + '</div>' +
      (state.emp ? '<div class="card mt"><h3>' + HR.icon('calendar') + ' ' + T('hist', 'История KPI') + ' · ' + esc(names[state.emp] || '') + '</h3><div id="kpiHist">' + HR.ui.skeleton(3) + '</div></div>' : '');

    // charts
    var ec = el.querySelector('#kpiEmpChart');
    if (empRows.length) HR.ui.chart.bar(ec, { labels: empRows.map(function (r) { return r.name; }), series: [{ name: T('s_pct', 'Выполнение'), values: empRows.map(function (r) { return Math.round(r.pct); }), color: 'var(--b)' }], height: 200, suffix: '%' });
    else ec.innerHTML = HR.ui.empty(T('no_data_t', 'Нет данных'), '');
    var sc = el.querySelector('#kpiStChart'), cnt = {};
    all.goals.forEach(function (g) { cnt[g._calc.status] = (cnt[g._calc.status] || 0) + 1; });
    var items = Object.keys(ST).filter(function (k) { return cnt[k]; }).map(function (k) { return { label: T('st_' + k, ST[k].l), value: cnt[k], color: ST[k].c }; });
    if (items.length) HR.ui.chart.donut(sc, { items: items, center: String(all.goals.length) });
    else sc.innerHTML = HR.ui.empty(T('no_data_t', 'Нет данных'), '');

    HR.ui.table(el.querySelector('#kpiEmpTbl'), {
      columns: [
        { key: 'name', label: T('c_name', 'Сотрудник') },
        { key: 'count', label: T('c_cnt', 'KPI') },
        { key: 'pct', label: '%', render: function (r) { return '<div style="min-width:90px">' + Math.round(r.pct) + '%' + HR.ui.prog(Math.min(100, r.pct)) + '</div>'; }, sort: function (r) { return r.pct; } },
        { key: 'behind', label: T('c_beh', 'Отстают'), render: function (r) { return r.behind ? HR.ui.badge(String(r.behind), 'bad') : '0'; } },
        { key: 'potential', label: T('c_pot', 'Потенциально'), render: function (r) { return HR.fmt.money(r.potential); }, sort: function (r) { return r.potential; } },
        { key: 'earned', label: T('c_earn', 'Заработано'), render: function (r) { return HR.fmt.money(r.earned); }, sort: function (r) { return r.earned; } },
        { key: 'confirmed', label: T('c_conf', 'Подтверждено'), render: function (r) { return HR.fmt.money(r.confirmed) + (r.toConfirm ? ' ' + HR.ui.badge(T('c_wait', 'ждёт: {n}', { n: r.toConfirm }), 'warn') : ''); }, sort: function (r) { return r.confirmed; } }
      ],
      rows: empRows, search: function (r) { return r.name; },
      onRow: function (r) { state.emp = r.id; HR.refresh(); },
      empty: T('empty_t', 'Нет KPI за месяц'), exportName: 'kpi-' + ym
    });

    // bindings
    var byId = {}; goals.forEach(function (g) { byId[g.id] = g; });
    el.querySelector('#kpiYm').onchange = function (e) { state.ym = e.target.value; HR.refresh(); };
    el.querySelector('#kpiEmp').onchange = function (e) { state.emp = e.target.value; HR.refresh(); };
    HR.ui.bindSeg(el, 'kpiSt', function (v) { state.st = v; HR.refresh(); });
    el.querySelector('#kpiNew').onclick = function () { goalForm(dir); };
    var n2 = el.querySelector('#kpiNew2'); if (n2) n2.onclick = function () { goalForm(dir); };
    el.querySelector('#kpiList').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-a]'); if (!b) return;
      var g = byId[b.getAttribute('data-id')]; if (!g) return;
      var a = b.getAttribute('data-a');
      if (a === 'open') openGoal(g, true, names);
      else if (a === 'prog') addProgress(g);
      else if (a === 'edit') goalForm(dir, g);
      else if (a === 'close') setStatus(g, 'closed');
      else if (a === 'cancel') setStatus(g, 'cancelled');
      else if (a === 'reopen') setStatus(g, 'active');
      else if (a === 'reward') confirmReward(g);
    });

    if (state.emp) {
      var hEl = el.querySelector('#kpiHist');
      try {
        var hist = await loadGoals({ uid: state.emp, from: ymRange(ymShift(HR.ym(), -12)).from });
        HR.ui.table(hEl, {
          columns: [
            { key: 'period_start', label: T('c_per', 'Период'), render: function (g) { return esc(HR.fmt.date(g.period_start)) + ' — ' + esc(HR.fmt.date(g.period_end)); }, sort: function (g) { return g.period_start; } },
            { key: 'title', label: T('c_kpi', 'KPI'), render: function (g) { return esc(g.title) + ' ' + gsBadge(g); } },
            { key: 'res', label: T('c_res', 'Результат'), render: function (g) { return nf(g._calc.done) + ' / ' + nf(g._calc.target); }, sort: function (g) { return g._calc.done; } },
            { key: 'pct', label: '%', render: function (g) { return Math.round(g._calc.pct) + '%'; }, sort: function (g) { return g._calc.pct; } },
            { key: 'st', label: T('c_st2', 'Статус'), render: function (g) { return stBadge(g._calc); }, sort: function (g) { return g._calc.status; } },
            { key: 'reward', label: T('c_rew', 'Бонус'), render: function (g) { return HR.fmt.money(g.reward) + ' · ' + T('c_c', 'подтв.') + ' ' + HR.fmt.money(g._confirmed); }, sort: function (g) { return num(g.reward); } }
          ],
          rows: hist, search: function (g) { return g.title; }, onRow: function (g) { openGoal(g, true, names); },
          empty: T('empty_h', 'История пуста'), exportName: 'kpi-history'
        });
      } catch (e) { hEl.innerHTML = '<div class="small muted">' + esc(e.message || String(e)) + '</div>'; }
    }
  }

  /* ---------- EMPLOYEE ---------- */
  async function renderEmployee(el) {
    var ym = state.ym, rg = ymRange(ym);
    var head = function () {
      return HR.ui.title({ eyebrow: 'KPI PERFORMANCE', title: T('title_e', 'Мои KPI'), sub: ymLabel(ym) + ' · ' + T('sub_e', 'Прогресс, темп и вознаграждения'), actions: '<select class="inp" id="kpiYm" style="width:auto">' + monthOptions(ym) + '</select>' });
    };
    el.innerHTML = head() + HR.ui.skeleton(6);
    var hist;
    var from6 = ymRange(ymShift(ym, -5)).from;
    try { hist = await loadGoals({ uid: HR.uid, from: from6, to: rg.to }); }
    catch (e) { el.innerHTML = head(); HR.ui.toast(e.message || String(e), 'bad'); bindYm(); return; }
    function inMonth(g, m) { var r = ymRange(m); return g.period_end >= r.from && g.period_start <= r.to; }
    var cur = hist.filter(function (g) { return inMonth(g, ym) && g.status !== 'cancelled'; });
    var prevYm = ymShift(ym, -1);
    var prev = hist.filter(function (g) { return inMonth(g, prevYm) && g.status !== 'cancelled'; });
    var s = summarize(cur);

    el.innerHTML = head() +
      '<div class="grid g4">' +
      HR.ui.stat(T('s_pct', 'Выполнение'), Math.round(s.pct) + '%', s.behind ? T('s_beh', 'отстают: {n}', { n: s.behind }) : T('s_kpis', 'KPI: {n}', { n: s.goals.length }), s.behind ? 'bad' : 'brand') +
      HR.ui.stat(T('s_pot', 'Потенциально'), HR.fmt.money(s.potential), T('s_pot2', 'при выполнении всех целей'), 'info') +
      HR.ui.stat(T('s_earn2', 'Заработано'), HR.fmt.money(s.earned), T('s_earn3', 'цели выполнены, ждут подтверждения'), 'warn') +
      HR.ui.stat(T('s_conf', 'Подтверждено'), HR.fmt.money(s.confirmed), T('s_conf2', 'войдёт в зарплату'), 'ok') +
      '</div>' +
      '<div id="kpiCards" class="mt">' + (cur.length ? cur.map(function (g) { return goalCard(g, false, {}); }).join('') :
        HR.ui.empty(T('empty_e', 'На этот месяц KPI не назначены'), T('empty_e2', 'Администратор установит цели и вознаграждение'))) + '</div>' +
      '<div class="grid g2 mt">' +
      HR.ui.card('<div id="kpiCmp"></div>', { title: T('c_cmp', 'KPI: этот месяц и прошлый') }) +
      HR.ui.card('<div id="kpiWk"></div>', { title: T('c_wk', 'Прогресс по неделям, % плана') }) +
      '</div>' +
      HR.ui.card('<div id="kpiEarn"></div>', { title: T('c_earnings', 'Вознаграждения за 6 месяцев') });

    cur.forEach(function (g) { var w = el.querySelector('[data-wk="' + g.id + '"]'); if (w) weekChart(w, g); });

    // this month vs last month (% per goal title)
    var cmpEl = el.querySelector('#kpiCmp');
    var titles = [];
    cur.concat(prev).forEach(function (g) { if (titles.indexOf(g.title) < 0) titles.push(g.title); });
    function pctBy(list, t) { var gs = list.filter(function (g) { return g.title === t; }); return gs.length ? Math.round(gs.reduce(function (a, g) { return a + g._calc.pctCapped; }, 0) / gs.length) : 0; }
    if (titles.length) HR.ui.chart.bar(cmpEl, { labels: titles, series: [{ name: ymLabel(prevYm), values: titles.map(function (t) { return pctBy(prev, t); }), color: 'var(--line2)' }, { name: ymLabel(ym), values: titles.map(function (t) { return pctBy(cur, t); }), color: 'var(--b)' }], height: 200, suffix: '%' });
    else cmpEl.innerHTML = HR.ui.empty(T('no_data_t', 'Нет данных'), '');

    // weekly progress: % of weekly checkpoint per goal (month weeks of the selected month)
    var wkEl = el.querySelector('#kpiWk');
    var maxW = cur.reduce(function (a, g) { return Math.max(a, g._calc.weeks.length); }, 0);
    if (maxW) {
      var labels = []; for (var i = 1; i <= maxW; i++) labels.push(T('wk', 'Н') + i);
      HR.ui.chart.line(wkEl, {
        labels: labels, suffix: '%', height: 200,
        series: cur.slice(0, 6).map(function (g) {
          return { name: g.title, values: labels.map(function (_, k) { var w = g._calc.weeks[k]; return w && w.target > 0 ? Math.round(w.done / w.target * 100) : 0; }) };
        })
      });
    } else wkEl.innerHTML = HR.ui.empty(T('no_data_t', 'Нет данных'), '');

    // earnings: potential / earned / confirmed by month (never mixed)
    var earnEl = el.querySelector('#kpiEarn');
    var months = []; for (var k = 5; k >= 0; k--) months.push(ymShift(ym, -k));
    var byM = months.map(function (m) {
      var gs = hist.filter(function (g) { return g.status !== 'cancelled' && String(g.period_end).slice(0, 7) === m; });
      return {
        pot: gs.reduce(function (a, g) { return a + num(g.reward); }, 0),
        earn: gs.filter(function (g) { return g._calc.status === 'done'; }).reduce(function (a, g) { return a + num(g.reward); }, 0),
        conf: gs.reduce(function (a, g) { return a + g._confirmed; }, 0)
      };
    });
    if (byM.some(function (x) { return x.pot || x.earn || x.conf; })) {
      HR.ui.chart.bar(earnEl, {
        labels: months.map(function (m) { return MON_S[+m.slice(5, 7) - 1]; }), height: 200,
        series: [
          { name: T('s_pot', 'Потенциально'), values: byM.map(function (x) { return x.pot; }), color: 'var(--line2)' },
          { name: T('s_earn2', 'Заработано'), values: byM.map(function (x) { return x.earn; }), color: 'var(--gold)' },
          { name: T('s_conf', 'Подтверждено'), values: byM.map(function (x) { return x.conf; }), color: 'var(--ok)' }
        ]
      });
    } else earnEl.innerHTML = HR.ui.empty(T('no_rew', 'Вознаграждений пока нет'), '');

    var byId = {}; cur.forEach(function (g) { byId[g.id] = g; });
    var cards = el.querySelector('#kpiCards');
    cards.addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-a]'); if (!b) return;
      var g = byId[b.getAttribute('data-id')]; if (!g) return;
      if (b.getAttribute('data-a') === 'open') openGoal(g, false, {});
      else if (b.getAttribute('data-a') === 'ai') aiAdvice(g, cards.querySelector('[data-aib="' + g.id + '"]'));
    });
    bindYm();
    function bindYm() { var s2 = el.querySelector('#kpiYm'); if (s2) s2.onchange = function (e) { state.ym = e.target.value; HR.refresh(); }; }
  }

  /* ---------- register ---------- */
  function init() {
    if (!window.HR || !HR.register) return setTimeout(init, 30);
    HR.kpiCalc = kpiCalc;
    HR.kpiSummary = kpiSummary;
    HR.kpiWeeks = periodWeeks;
    HR.register({
      id: 'kpi',
      roles: ['admin', 'employee'],
      render: async function (el, ctx) {
        if (!state.ym) state.ym = HR.ym();
        if (ctx && ctx.query && /^\d{4}-\d{2}$/.test(ctx.query.ym || '')) state.ym = ctx.query.ym;
        if (ctx && ctx.isAdmin) {
          if (ctx.query && ctx.query.emp) state.emp = ctx.query.emp;
          return renderAdmin(el);
        }
        return renderEmployee(el);
      }
    });
  }
  init();
})();
