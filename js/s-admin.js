/* ALFAJR · SALES DEPARTMENT — s-admin.js: Интеграции (Telegram, amoCRM), Настройки, AI-помощник, Отчёты */
(function () {
  'use strict';
  var HR = window.HR, U = HR.ui, esc = HR.esc, SL = HR.sales;
  var STN = { connected: ['Подключено', 'ok'], disconnected: ['Disconnected', 'bad'], error: ['Ошибка', 'bad'], not_configured: ['Не подключено', ''] };
  var stB = function (s) { var x = STN[s] || [s, '']; return U.badge(x[0], x[1]); };
  var appUrl = function () { return location.origin + location.pathname; };

  /* ================= ИНТЕГРАЦИИ ================= */
  SL.page('s-integrations', 'Интеграции', 'Реальный статус подключений. Секретные ключи хранятся только на сервере.', async function (el) {
    el.innerHTML = '<div class="grid g2"><div id="iTg"></div><div id="iAmo"></div></div><div id="iEv" class="mt"></div><div id="iLog" class="mt"></div>';
    var it = {}; ((await HR.db.from('sl_integrations').select('*')).data || []).forEach(function (x) { it[x.key] = x; });
    tgCard(el.querySelector('#iTg'), it.telegram || {});
    amoCard(el.querySelector('#iAmo'), it.amocrm || {});
    tgEvents(el.querySelector('#iEv'));
    logs(el.querySelector('#iLog'));
  });

  async function tgCard(box, t) {
    var groups = (await HR.db.from('sl_telegram_groups').select('*').order('created_at')).data || [];
    var unknown = (await HR.db.from('sl_integration_logs').select('details,created_at').eq('integration', 'telegram').like('message', '%неразрешённого чата%').order('created_at', { ascending: false }).limit(30)).data || [];
    var seen = {}, cand = unknown.filter(function (u) { var id = u.details && u.details.chat_id; if (!id || seen[id] || groups.some(function (g) { return String(g.chat_id) === String(id); })) return false; seen[id] = 1; return true; });
    var outs = (await HR.db.from('sl_bot_outages').select('*').order('started_at', { ascending: false }).limit(5)).data || [];
    var cfg = t.config || {};
    box.innerHTML = U.card(
      '<div class="row" style="justify-content:space-between"><div>' + stB(t.status) + (cfg.bot_username ? ' <b>@' + esc(cfg.bot_username) + '</b>' : '') + '</div>' + (t.status && t.status !== 'not_configured' ? '<span class="row"><button class="btn sm" id="tgChk">Проверить</button><button class="btn sm ghost" id="tgOff">Отключить</button></span>' : '') + '</div>' +
      '<div class="list mt"><div class="it"><div class="m"><span>Последнее сообщение</span></div><b>' + (t.last_event_at ? HR.fmt.dt(t.last_event_at) : '—') + '</b></div><div class="it"><div class="m"><span>Последняя проверка</span></div><b>' + (t.last_check_at ? HR.fmt.dt(t.last_check_at) : '—') + '</b></div>' + (t.last_error ? '<div class="it"><div class="m"><span>Ошибка</span></div><b class="neg small">' + esc(t.last_error) + '</b></div>' : '') + '</div>' +
      (t.status === 'not_configured' || !t.status ? '<form id="tgF" class="mt"><label class="field"><span>Токен бота от @BotFather</span><input class="inp" id="tgTok" placeholder="123456789:AA…" autocomplete="off" required></label><button class="btn primary block">Подключить бота</button><p class="small muted">Токен уйдёт на сервер и в браузере не сохранится.</p></form>' : '') +
      '<h3 class="mt">Разрешённые рабочие группы</h3>' + (groups.length ? '<div class="list">' + groups.map(function (g) { return '<div class="it"><div class="m"><b>' + esc(g.title || 'Группа') + '</b><span>chat_id ' + esc(g.chat_id) + '</span></div><label class="row small"><input type="checkbox" data-g="' + g.id + '" ' + (g.active ? 'checked' : '') + '> активна</label><button class="btn sm ghost" data-test="' + esc(g.chat_id) + '">Тест</button></div>'; }).join('') + '</div>' : '<p class="small muted">Бот читает только группы из этого списка. Добавьте бота в рабочую группу, напишите там любое сообщение — группа появится ниже для разрешения.</p>') +
      (cand.length ? '<div class="card warnbox mt"><b class="small">Бот увидел сообщения из неразрешённых чатов (не сохранены):</b>' + cand.map(function (c) { return '<div class="row small mt" style="justify-content:space-between"><span>' + esc(c.details.chat_title || 'без названия') + ' · ' + esc(c.details.chat_id) + '</span><button class="btn sm" data-allow="' + esc(c.details.chat_id) + '" data-title="' + esc(c.details.chat_title || '') + '">Разрешить</button></div>'; }).join('') + '</div>' : '') +
      '<button class="btn sm mt" id="tgAddG">' + HR.icon('plus', 14) + ' Добавить группу по chat_id</button>' +
      '<details class="mt"><summary class="small"><b>Формат сообщений для операторов</b></summary><pre class="fmt">Alfajr\nJoynamoz turi: Premium 1 ta\nTo\u2019lov shakli: nal\nQo\u2019shimcha mahsulotlar: tasbeh qopchada (1)\nUmumiy narx: 150 $\nVaucher: 60 $\nIstochnik: instagram direct\nSotuvchi: menejer Diyora\nFilial: Bosh ofis\nMijoz ismi: Miraziz\nKimga: yaqiniga\nMijoz raqami: 997657722\nDostavka: ozlari olib ketdila\nSana: 06.12.2026</pre><p class="small muted">Обязательно: первая строка <b>Alfajr</b>, Joynamoz turi, Umumiy narx (с $ или so\u2019m), Sotuvchi, Sana. Выручка = Umumiy narx; Vaucher учитывается отдельно. <b>To\u2019lov shakli: Hadya</b> — подарок (в выручку не входит). Sotuvchi — имя или код (M1…M7) из «Настройки → Команды». Можно отправлять с фото — бот читает подпись.</p><button class="btn sm" id="tgCopy">Скопировать шаблон</button></details>' +
      (outs.length ? '<h3 class="mt">Сбои бота</h3><div class="list">' + outs.map(function (o) { return '<div class="it"><div class="m"><b>' + HR.fmt.dt(o.started_at) + ' → ' + (o.ended_at ? HR.fmt.dt(o.ended_at) : 'продолжается') + '</b><span>' + esc(o.reason || '') + '</span></div></div>'; }).join('') + '</div>' : ''),
      { title: 'Telegram Sales Bot' });
    var q = function (s) { return box.querySelector(s); };
    if (q('#tgF')) q('#tgF').onsubmit = async function (e) {
      e.preventDefault(); var b = e.target.querySelector('button'); b.disabled = true; b.textContent = 'Подключаю…';
      var r = await SL.invoke('sales-telegram', { action: 'setup', token: q('#tgTok').value.trim() });
      if (r.ok) { U.toast('Бот @' + r.data.username + ' подключён', 'ok'); HR.refresh(); } else { U.toast(r.reason, 'bad'); b.disabled = false; b.textContent = 'Подключить бота'; }
    };
    if (q('#tgChk')) q('#tgChk').onclick = async function () { var r = await SL.invoke('sales-telegram', { action: 'health' }); U.toast(r.ok ? (r.data.ok ? 'Бот работает. В очереди: ' + (r.data.pending || 0) : r.data.problem) : r.reason, r.ok && r.data.ok ? 'ok' : 'bad'); HR.refresh(); };
    if (q('#tgOff')) q('#tgOff').onclick = async function () { if (!(await U.confirm('Отключить бота? Продажи из Telegram перестанут поступать.', { danger: true, okText: 'Отключить' }))) return; var r = await SL.invoke('sales-telegram', { action: 'disconnect' }); U.toast(r.ok ? 'Отключено' : r.reason, r.ok ? 'ok' : 'bad'); HR.refresh(); };
    box.querySelectorAll('[data-g]').forEach(function (c) { c.onchange = async function () { var r = await HR.db.from('sl_telegram_groups').update({ active: c.checked }).eq('id', c.dataset.g); if (r.error) SL.fail(r.error); }; });
    box.querySelectorAll('[data-test]').forEach(function (b) { b.onclick = async function () { var r = await SL.invoke('sales-telegram', { action: 'test', chat_id: b.dataset.test }); U.toast(r.ok ? 'Тестовое сообщение отправлено' : r.reason, r.ok ? 'ok' : 'bad'); }; });
    var addG = async function (id, title) { var r = await HR.db.from('sl_telegram_groups').insert({ chat_id: id, title: title || null }); if (r.error) return SL.fail(r.error); U.toast('Группа разрешена', 'ok'); HR.refresh(); };
    box.querySelectorAll('[data-allow]').forEach(function (b) { b.onclick = function () { addG(b.dataset.allow, b.dataset.title); }; });
    q('#tgAddG').onclick = async function () { var v = await U.form({ title: 'Рабочая группа', fields: [{ name: 'id', label: 'chat_id (например -1001234567890)', required: true }, { name: 't', label: 'Название' }] }); if (v) addG(v.id, v.t); };
    q('#tgCopy').onclick = function () { try { navigator.clipboard.writeText(q('.fmt').textContent); U.toast('Скопировано', 'ok'); } catch (e) { } };
  }

  async function amoCard(box, a) {
    var cfg = a.config || {}, runs = (await HR.db.from('sl_sync_runs').select('*').order('started_at', { ascending: false }).limit(8)).data || [];
    var ms = await SL.members(), stages = (await HR.db.from('sl_crm_stage_map').select('*').order('pipeline_id')).data || [];
    var connected = a.status === 'connected' || a.status === 'error';
    box.innerHTML = U.card(
      '<div class="row" style="justify-content:space-between"><div>' + stB(a.status) + (cfg.domain ? ' <b>' + esc(cfg.domain) + '</b>' : '') + '</div>' + (connected ? '<span class="row"><button class="btn sm primary" id="amSync">' + HR.icon('refresh', 14) + ' Синхронизировать</button><button class="btn sm ghost" id="amOff">Отключить</button></span>' : '') + '</div>' +
      '<div class="list mt"><div class="it"><div class="m"><span>Последняя синхронизация</span></div><b>' + (a.last_sync_at ? HR.fmt.dt(a.last_sync_at) : '—') + '</b></div>' +
      '<div class="it"><div class="m"><span>Автоматическая синхронизация (каждые 15 мин)</span></div><input type="checkbox" id="amAuto" ' + (a.auto_sync ? 'checked' : '') + '></div>' + (a.last_error ? '<div class="it"><div class="m"><span>Ошибка</span></div><b class="neg small">' + esc(a.last_error) + '</b></div>' : '') + '</div>' +
      '<details class="mt" ' + (connected ? '' : 'open') + '><summary class="small"><b>' + (connected ? 'Параметры подключения' : 'Подключить аккаунт amoCRM') + '</b></summary>' +
      '<ol class="small muted"><li>amoCRM → Настройки → Интеграции → Создать интеграцию (внешняя).</li><li>Ссылка для перенаправления: <code id="amRed">' + esc(cfg.redirect_uri || (HR_CONFIG.SUPABASE_URL + '/functions/v1/sales-amocrm')) + '</code></li><li>Доступы: данные аккаунта. Сохраните и скопируйте ID интеграции и секретный ключ.</li></ol>' +
      '<form id="amF"><label class="field"><span>Адрес аккаунта</span><input class="inp" name="sub" placeholder="alfajr.amocrm.ru" value="' + esc(cfg.domain || '') + '" required></label><label class="field"><span>ID интеграции</span><input class="inp" name="cid" required autocomplete="off"></label><label class="field"><span>Секретный ключ</span><input class="inp" name="sec" type="password" required autocomplete="off"></label><button class="btn block">Сохранить на сервере</button></form>' +
      '<button class="btn primary block mt" id="amAuth">Войти через amoCRM (OAuth)</button></details>' +
      (cfg.users && cfg.users.length ? '<h3 class="mt">Ответственные в amoCRM → операторы</h3><div class="list">' + cfg.users.map(function (u) { var m = ms.find(function (x) { return String(x.amo_user_id) === String(u.id); }); return '<div class="it"><div class="m"><b>' + esc(u.name) + '</b><span>' + esc(u.email || '') + '</span></div><select class="inp" style="width:auto" data-amo="' + u.id + '"><option value="">— не сопоставлен —</option>' + ms.filter(function (x) { return x.active; }).map(function (x) { return '<option value="' + x.employee_id + '" ' + (m && m.employee_id === x.employee_id ? 'selected' : '') + '>' + esc(HR.name(x.p)) + '</option>'; }).join('') + '</select></div>'; }).join('') + '</div>' : '') +
      (stages.length ? '<details class="mt"><summary class="small"><b>Этапы воронки (' + stages.length + ' статусов)</b></summary><div class="list">' + stages.map(function (s) { return '<div class="it"><div class="m"><b>' + esc(s.status_name || s.status_id) + '</b><span>' + esc(s.pipeline_name || '') + '</span></div>' + (s.status_id === 142 || s.status_id === 143 ? U.badge(s.stage === 'won' ? 'Successful' : 'Lost', s.stage === 'won' ? 'ok' : 'bad') : '<select class="inp" style="width:auto" data-st="' + s.pipeline_id + ':' + s.status_id + '">' + [['new', 'New Leads'], ['contacted', 'Contacted'], ['in_progress', 'In Progress'], ['interested', 'Interested'], ['negotiation', 'Negotiation']].map(function (o) { return '<option value="' + o[0] + '" ' + (s.stage === o[0] ? 'selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>') + '</div>'; }).join('') + '</div></details>' : '') +
      '<h3 class="mt">История синхронизаций</h3>' + (runs.length ? '<div class="list">' + runs.map(function (r) { return '<div class="it"><div class="m"><b>' + HR.fmt.dt(r.started_at) + ' · ' + (r.trigger === 'auto' ? 'авто' : 'вручную') + '</b><span>' + (r.error ? esc(r.error) : Object.keys(r.stats || {}).map(function (k) { return k + ': ' + r.stats[k]; }).join(', ')) + '</span></div>' + U.badge(r.status === 'ok' ? 'OK' : r.status === 'error' ? 'Ошибка' : 'идёт', r.status === 'ok' ? 'ok' : r.status === 'error' ? 'bad' : 'info') + '</div>'; }).join('') + '</div>' : '<p class="small muted">Синхронизаций ещё не было</p>') +
      '<p class="small muted">amoCRM — источник лидов, клиентов, задач и статусов. Факт продажи для финансов приходит только из Telegram-бота; одна сделка связывается максимум с одной продажей.</p>',
      { title: 'amoCRM' });
    var q = function (s) { return box.querySelector(s); };
    q('#amF').onsubmit = async function (e) { e.preventDefault(); var f = e.target; var r = await SL.invoke('sales-amocrm', { action: 'save_config', subdomain: f.sub.value, client_id: f.cid.value, client_secret: f.sec.value, app_url: appUrl() }); U.toast(r.ok ? 'Сохранено. Теперь нажмите «Войти через amoCRM».' : r.reason, r.ok ? 'ok' : 'bad'); if (r.ok) { f.cid.value = ''; f.sec.value = ''; q('#amRed').textContent = r.data.redirect_uri; } };
    q('#amAuth').onclick = async function () { var r = await SL.invoke('sales-amocrm', { action: 'auth_url', app_url: appUrl() }); if (!r.ok) return U.toast(r.reason, 'bad'); location.href = r.data.url; };
    if (q('#amSync')) q('#amSync').onclick = async function () { var b = this; b.disabled = true; b.textContent = 'Синхронизация…'; var r = await SL.invoke('sales-amocrm', { action: 'sync' }); U.toast(r.ok ? 'Готово: лидов ' + (r.data.leads || 0) + ', задач ' + (r.data.tasks || 0) : r.reason, r.ok ? 'ok' : 'bad'); SL.invalidate(); HR.refresh(); };
    if (q('#amOff')) q('#amOff').onclick = async function () { if (!(await U.confirm('Отключить amoCRM? Синхронизированные данные останутся.', { danger: true, okText: 'Отключить' }))) return; var r = await SL.invoke('sales-amocrm', { action: 'disconnect' }); U.toast(r.ok ? 'Отключено' : r.reason, r.ok ? 'ok' : 'bad'); HR.refresh(); };
    q('#amAuto').onchange = async function (e) { var r = await SL.invoke('sales-amocrm', { action: 'set_auto', value: e.target.checked }); if (!r.ok) { U.toast(r.reason, 'bad'); e.target.checked = !e.target.checked; } };
    box.querySelectorAll('[data-amo]').forEach(function (s) {
      s.onchange = async function () {
        var amo = +s.dataset.amo;
        var r1 = await HR.db.from('sl_members').update({ amo_user_id: null }).eq('amo_user_id', amo); if (r1.error) return SL.fail(r1.error);
        if (s.value) { var r2 = await HR.db.from('sl_members').update({ amo_user_id: amo }).eq('employee_id', s.value); if (r2.error) return SL.fail(r2.error); }
        SL.invalidate(); U.toast('Сопоставление сохранено. Применится при следующей синхронизации.', 'ok');
      };
    });
    box.querySelectorAll('[data-st]').forEach(function (s) { s.onchange = async function () { var k = s.dataset.st.split(':'); var r = await HR.db.from('sl_crm_stage_map').update({ stage: s.value }).eq('pipeline_id', k[0]).eq('status_id', k[1]); if (r.error) return SL.fail(r.error); U.toast('Этап сохранён', 'ok'); }; });
  }

  async function tgEvents(box) {
    var f = '';
    box.innerHTML = U.card('<div class="row wrap">' + U.seg('evs', [{ v: '', l: 'Все' }, { v: 'accepted', l: 'Учтено' }, { v: 'duplicate', l: 'Duplicate' }, { v: 'invalid', l: 'Ошибки' }, { v: 'unknown_operator', l: 'Оператор не найден' }, { v: 'ignored', l: 'Пропущено' }], '') + '</div><div id="evT" class="mt"></div>', { title: 'Журнал сообщений Telegram' });
    var load = async function () {
      var q = HR.db.from('sl_telegram_events').select('*').order('created_at', { ascending: false }).limit(200); if (f) q = q.eq('status', f);
      var r = await q;
      U.table(box.querySelector('#evT'), {
        rows: r.data || [], columns: [{ label: 'Получено', key: 'created_at', render: function (x) { return HR.fmt.dt(x.created_at); } }, { label: 'Сообщение', key: 'message_id' }, { label: 'Тип', key: 'kind', render: function (x) { return x.kind ? SL.typeBadge(x.kind) : '—'; } },
          { label: 'Статус', key: 'status', render: function (x) { var t = { accepted: ['Учтено', 'ok'], duplicate: ['Duplicate', 'warn'], invalid: ['Ошибка', 'bad'], unknown_operator: ['Оператор?', 'bad'], ignored: ['Пропущено', ''], edited: ['Изменено в TG', 'warn'], received: ['Получено', ''] }[x.status] || [x.status, '']; return U.badge(t[0], t[1]); } },
          { label: 'Ошибка', key: 'error', render: function (x) { return x.error ? '<span class="clip" title="' + esc(x.error) + '">' + esc(x.error) + '</span>' : '—'; } }, { label: 'Автор', key: 'from_name' }],
        onRow: function (x) { U.sheet('<h2>Сообщение ' + x.message_id + '</h2><pre class="fmt">' + esc(x.raw_text || '') + '</pre>' + (x.error ? '<p class="neg small">' + esc(x.error) + '</p>' : '') + '<p class="small muted">chat ' + esc(x.chat_id) + ' · update ' + esc(x.update_id) + '</p>'); }, empty: 'Сообщений пока нет'
      });
    };
    U.bindSeg(box, 'evs', function (v) { f = v; load(); }); load();
  }
  async function logs(box) {
    var r = await HR.db.from('sl_integration_logs').select('*').order('created_at', { ascending: false }).limit(100);
    box.innerHTML = U.card('<div id="lgT"></div>', { title: 'Журнал ошибок интеграций' });
    U.table(box.querySelector('#lgT'), { rows: r.data || [], exportName: 'integration_logs', columns: [{ label: 'Время', key: 'created_at', render: function (x) { return HR.fmt.dt(x.created_at); } }, { label: 'Интеграция', key: 'integration' }, { label: 'Уровень', key: 'level', render: function (x) { return U.badge(x.level, x.level === 'error' ? 'bad' : x.level === 'warn' ? 'warn' : ''); } }, { label: 'Сообщение', key: 'message', render: function (x) { return '<span class="clip" title="' + esc(x.message) + '">' + esc(x.message) + '</span>'; } }], onRow: function (x) { U.sheet('<h2>' + esc(x.integration) + ' · ' + esc(x.level) + '</h2><p>' + esc(x.message) + '</p><pre class="fmt">' + esc(JSON.stringify(x.details, null, 2)) + '</pre>'); }, empty: 'Журнал пуст' });
  }

  /* ================= НАСТРОЙКИ ================= */
  SL.page('s-settings', 'Настройки отдела продаж', null, async function (el, ctx) {
    var tab = ctx.query.tab || 'teams';
    el.innerHTML = U.seg('stab', [{ v: 'teams', l: 'Команды и сотрудники' }, { v: 'aliases', l: 'Соответствия имён' }, { v: 'products', l: 'Продукты' }, { v: 'money', l: 'Валюты и курсы' }, { v: 'general', l: 'Общие' }, { v: 'audit', l: 'Audit Log' }], tab) + '<div id="sB" class="mt"></div>';
    var go = function (t) { var b = el.querySelector('#sB'); b.innerHTML = U.skeleton(4); SL.invalidate(); ({ teams: teamsTab, aliases: aliasTab, products: prodTab, money: moneyTab, general: generalTab, audit: auditTab })[t](b).catch(function (e) { b.innerHTML = U.card(U.empty('Ошибка', esc(e.message))); }); };
    U.bindSeg(el, 'stab', go); go(tab);
  });

  async function teamsTab(b) {
    var teams = await SL.teams(), ms = await SL.members(), all = await HR.dir();
    b.innerHTML = '<div class="row wrap" style="gap:8px"><button class="btn primary" id="tA">' + HR.icon('plus', 16) + ' Команда</button><button class="btn" id="mA">' + HR.icon('plus', 16) + ' Добавить сотрудника в отдел</button></div>' +
      '<div class="grid g2 mt">' + teams.map(function (t) {
        var mem = ms.filter(function (m) { return m.team_id === t.id; }), rop = ms.find(function (m) { return m.employee_id === t.rop_id; });
        return U.card('<div class="small muted">РОП: <b>' + esc(rop ? HR.name(rop.p) : 'не назначен') + '</b></div><div class="list mt">' + (mem.length ? mem.map(function (m) { return '<a class="it" data-m="' + m.employee_id + '">' + U.av(m.p, 32) + '<div class="m"><b>' + esc(HR.name(m.p)) + (m.active ? '' : ' ' + U.badge('отключён', '')) + '</b><span>' + (m.sales_role === 'rop' ? 'РОП' : 'Оператор') + (m.code ? ' · код ' + esc(m.code) : ' · <span class="neg">нет кода</span>') + (m.amo_user_id ? ' · amoCRM ✓' : '') + '</span></div>' + HR.icon('chevron', 16) + '</a>'; }).join('') : '<p class="small muted">Нет сотрудников</p>') + '</div>', { title: esc(t.name), right: '<button class="btn sm" data-t="' + t.id + '">Изменить</button>' });
      }).join('') + '</div>' +
      (ms.some(function (m) { return !m.team_id; }) ? U.card('<div class="list">' + ms.filter(function (m) { return !m.team_id; }).map(function (m) { return '<a class="it" data-m="' + m.employee_id + '"><div class="m"><b>' + esc(HR.name(m.p)) + '</b><span>без команды</span></div></a>'; }).join('') + '</div>', { title: 'Без команды', cls: 'mt' }) : '') +
      (!teams.length ? U.card(U.empty('Команд пока нет', 'Создайте команду, назначьте РОП и добавьте операторов из сотрудников HR.'), { cls: 'mt' }) : '');
    var editTeam = async function (t) {
      t = t || {};
      var v = await U.form({ title: t.id ? 'Команда' : 'Новая команда', fields: [{ name: 'name', label: 'Название', value: t.name || '', required: true }, { name: 'rop_id', label: 'РОП (руководитель)', type: 'select', value: t.rop_id || '', options: [{ v: '', l: '—' }].concat(all.filter(function (p) { return p.role !== 'admin'; }).map(function (p) { return { v: p.id, l: HR.name(p) }; })) }, { name: 'active', label: 'Активна', type: 'checkbox', value: t.id ? t.active : true }] });
      if (!v) return;
      var row = { name: v.name, rop_id: v.rop_id || null, active: v.active };
      var r = t.id ? await HR.db.from('sl_teams').update(row).eq('id', t.id).select().single() : await HR.db.from('sl_teams').insert(row).select().single();
      if (r.error) return SL.fail(r.error);
      if (row.rop_id) { var up = await HR.db.from('sl_members').upsert({ employee_id: row.rop_id, team_id: r.data.id, sales_role: 'rop', active: true }, { onConflict: 'employee_id' }); if (up.error) return SL.fail(up.error); }
      SL.invalidate(); teamsTab(b);
    };
    b.querySelector('#tA').onclick = function () { editTeam(); };
    b.querySelectorAll('[data-t]').forEach(function (x) { x.onclick = function () { editTeam(teams.find(function (t) { return t.id === x.dataset.t; })); }; });
    var editMember = async function (m) {
      m = m || {}; var isNew = !m.employee_id;
      var v = await U.form({
        title: isNew ? 'Сотрудник отдела продаж' : HR.name(m.p), intro: isNew ? 'Выберите сотрудника из HR. Аккаунт и вход у него остаются прежними.' : '', fields: [
          isNew ? { name: 'employee_id', label: 'Сотрудник', type: 'select', options: all.filter(function (p) { return p.role !== 'admin' && !ms.some(function (x) { return x.employee_id === p.id; }); }).map(function (p) { return { v: p.id, l: HR.name(p) + (p.position ? ' · ' + p.position : '') }; }), required: true } : { name: 'html', type: 'html', html: '' },
          { name: 'sales_role', label: 'Роль', type: 'select', value: m.sales_role || 'operator', options: [{ v: 'operator', l: 'Оператор' }, { v: 'rop', l: 'РОП' }] },
          { name: 'team_id', label: 'Команда', type: 'select', value: m.team_id || '', options: [{ v: '', l: '—' }].concat(teams.map(function (t) { return { v: t.id, l: t.name }; })) },
          { name: 'code', label: 'Код оператора для Telegram (уникальный)', value: m.code || '', placeholder: 'OP07', hint: 'Стабильный идентификатор: в сообщении «Operator: OP07». Имена можно добавить в «Соответствия имён».' },
          { name: 'tg_user_id', label: 'Telegram user id (необязательно)', type: 'number', value: m.tg_user_id },
          { name: 'active', label: 'Активен в отделе', type: 'checkbox', value: isNew ? true : m.active }]
      });
      if (!v) return;
      var row = { employee_id: m.employee_id || v.employee_id, sales_role: v.sales_role, team_id: v.team_id || null, code: v.code ? v.code.trim().toUpperCase() : null, tg_user_id: v.tg_user_id, active: v.active };
      var r = await HR.db.from('sl_members').upsert(row, { onConflict: 'employee_id' });
      if (r.error) return SL.fail(/duplicate|unique/i.test(r.error.message) ? { message: 'Такой код уже занят' } : r.error);
      SL.invalidate(); U.toast('Сохранено', 'ok'); teamsTab(b);
    };
    b.querySelector('#mA').onclick = function () { editMember(); };
    b.querySelectorAll('[data-m]').forEach(function (x) { x.onclick = function () { editMember(ms.find(function (m) { return m.employee_id === x.dataset.m; })); }; });
  }

  async function aliasTab(b) {
    var r = await HR.db.from('sl_aliases').select('*').order('alias'); if (r.error) throw r.error;
    var ppl = await SL.people();
    var un = (await HR.db.from('sl_telegram_events').select('parsed,created_at').eq('status', 'unknown_operator').order('created_at', { ascending: false }).limit(100)).data || [], seen = {};
    un = un.map(function (e) { return e.parsed && (e.parsed.seller || e.parsed.operator || e.parsed.responsible); }).filter(function (n) { if (!n || seen[n.toLowerCase()]) return false; seen[n.toLowerCase()] = 1; return true; });
    b.innerHTML = (un.length ? U.card('<p class="small" style="margin-top:0">Эти продажи ещё не учтены, потому что продавец не распознан. Привяжите имя к сотруднику — продажи учтутся автоматически.</p><div class="list">' + un.map(function (n) { return '<div class="it"><div class="m"><b>' + esc(n) + '</b></div><button class="btn sm primary" data-bind="' + esc(n) + '">Привязать</button></div>'; }).join('') + '</div>', { title: 'Нераспознанные продавцы', cls: 'warnbox' }) : '') +
      U.card('<p class="small muted" style="margin-top:0">Таблица соответствий: как продавец подписан в Telegram-сообщении → профиль сотрудника. Слова «menejer», «sotuvchi», «hadya» бот отбрасывает сам. Одно написание = один сотрудник.</p><button class="btn primary" id="aA">' + HR.icon('plus', 16) + ' Соответствие</button><div id="aT" class="mt"></div>', { cls: un.length ? 'mt' : '' });
    U.table(b.querySelector('#aT'), { rows: r.data, columns: [{ label: 'В сообщении', key: 'alias' }, { label: 'Сотрудник', key: 'employee_id', render: function (x) { return esc(SL.name(ppl, x.employee_id)); } }, { label: '', key: 'id', render: function () { return '<span class="btn sm ghost">' + HR.icon('trash', 14) + '</span>'; } }], onRow: async function (x) { if (!(await U.confirm('Удалить соответствие «' + x.alias + '»?'))) return; var d = await HR.db.from('sl_aliases').delete().eq('id', x.id); if (d.error) return SL.fail(d.error); aliasTab(b); }, empty: 'Соответствий нет' });
    b.querySelectorAll('[data-bind]').forEach(function (bt) { bt.onclick = async function () { var v = await U.form({ title: 'Кто это: «' + bt.dataset.bind + '»?', fields: [{ name: 'employee_id', label: 'Сотрудник', type: 'select', options: await SL.empOptions(), required: true }] }); if (!v) return; var x = await HR.db.from('sl_aliases').insert({ alias: bt.dataset.bind, employee_id: v.employee_id }); if (x.error) return SL.fail(x.error); SL.invalidate(); U.toast('Привязано. Ожидавшие продажи учтены.', 'ok'); aliasTab(b); }; });
    b.querySelector('#aA').onclick = async function () { var v = await U.form({ title: 'Соответствие', fields: [{ name: 'alias', label: 'Как пишут в сообщении', required: true, placeholder: 'Diyora' }, { name: 'employee_id', label: 'Сотрудник', type: 'select', options: await SL.empOptions(), required: true }] }); if (!v) return; var x = await HR.db.from('sl_aliases').insert(v); if (x.error) return SL.fail(/duplicate|unique/i.test(x.error.message) ? { message: 'Это написание уже привязано к другому сотруднику' } : x.error); aliasTab(b); };
  }
  async function prodTab(b) {
    var r = await HR.db.from('sl_products').select('*').order('name'); if (r.error) throw r.error;
    b.innerHTML = U.card('<p class="small muted" style="margin-top:0">Справочник продуктов для аналитики «Revenue by Product». Продукты из Telegram-сообщений связываются по точному названию.</p><button class="btn primary" id="pA">' + HR.icon('plus', 16) + ' Продукт</button><div id="pT" class="mt"></div>');
    U.table(b.querySelector('#pT'), { rows: r.data, columns: [{ label: 'Название', key: 'name' }, { label: 'Статус', key: 'active', render: function (x) { return x.active ? U.badge('активен', 'ok') : U.badge('скрыт', ''); } }], onRow: async function (x) { var v = await U.form({ title: 'Продукт', fields: [{ name: 'name', label: 'Название', value: x.name, required: true }, { name: 'active', label: 'Активен', type: 'checkbox', value: x.active }] }); if (!v) return; var u = await HR.db.from('sl_products').update(v).eq('id', x.id); if (u.error) return SL.fail(u.error); prodTab(b); }, empty: 'Продуктов нет' });
    b.querySelector('#pA').onclick = async function () { var v = await U.form({ title: 'Новый продукт', fields: [{ name: 'name', label: 'Название', required: true }] }); if (!v) return; var x = await HR.db.from('sl_products').insert(v); if (x.error) return SL.fail(x.error); prodTab(b); };
  }
  async function saveSetting(k, v) { var r = await HR.db.from('hr_settings').upsert({ key: 'sales.' + k, value: v, updated_at: new Date().toISOString() }); if (r.error) throw r.error; SL.settings[k] = v; }
  async function moneyTab(b) {
    var r = await HR.db.from('sl_fx_rates').select('*').order('rate_date', { ascending: false }).limit(200); if (r.error) throw r.error;
    var curs = SL.currencies();
    b.innerHTML = U.card('<div class="grid g2"><label class="field"><span>Основная валюта отчётов</span><select class="inp" id="mB">' + curs.map(function (c) { return '<option ' + (c === SL.baseCur() ? 'selected' : '') + '>' + c + '</option>'; }).join('') + '</select></label><label class="field"><span>Разрешённые валюты (через запятую)</span><input class="inp" id="mC" value="' + esc(curs.join(', ')) + '"></label></div><button class="btn" id="mS">Сохранить</button>', { title: 'Валюты' }) +
      U.card('<p class="small muted" style="margin-top:0">USD и UZS никогда не складываются без явного курса. Для зарплаты используется курс на дату операции (или ближайший предыдущий).</p><button class="btn primary" id="fA">' + HR.icon('plus', 16) + ' Курс</button><div id="fT" class="mt"></div>', { title: 'Курсы конвертации', cls: 'mt' });
    U.table(b.querySelector('#fT'), { rows: r.data, columns: [{ label: 'Дата', key: 'rate_date', render: function (x) { return HR.fmt.date(x.rate_date); } }, { label: 'Курс', key: 'rate', render: function (x) { return '1 ' + x.from_cur + ' = ' + (+x.rate).toLocaleString('ru-RU') + ' ' + x.to_cur; } }], empty: 'Курсов нет' });
    b.querySelector('#mS').onclick = async function () { var list = b.querySelector('#mC').value.split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(function (x) { return /^[A-Z]{3}$/.test(x); }); if (!list.length) return U.toast('Нужна хотя бы одна валюта', 'bad'); try { await saveSetting('currencies', list); await saveSetting('base_currency', b.querySelector('#mB').value); U.toast('Сохранено', 'ok'); } catch (e) { SL.fail(e); } };
    b.querySelector('#fA').onclick = async function () { var v = await U.form({ title: 'Курс', fields: [{ name: 'rate_date', label: 'Дата', type: 'date', value: HR.today(), required: true }, { name: 'from_cur', label: 'Из', type: 'select', options: curs.map(function (c) { return { v: c, l: c }; }) }, { name: 'to_cur', label: 'В', type: 'select', value: curs[1], options: curs.map(function (c) { return { v: c, l: c }; }) }, { name: 'rate', label: 'Курс (1 единица = …)', type: 'number', step: '0.000001', required: true }] }); if (!v) return; if (v.from_cur === v.to_cur) return U.toast('Валюты должны отличаться', 'bad'); var x = await HR.db.from('sl_fx_rates').upsert(v, { onConflict: 'rate_date,from_cur,to_cur' }); if (x.error) return SL.fail(x.error); moneyTab(b); };
  }
  async function generalTab(b) {
    var fu = SL.setting('functions_url', HR_CONFIG.SUPABASE_URL + '/functions/v1');
    b.innerHTML = U.card('<label class="field row"><input type="checkbox" id="gP" ' + (SL.setting('public_leaderboard', false) ? 'checked' : '') + '> <span style="margin:0">Публичный рейтинг: операторы видят общий рейтинг (без чужих сумм)</span></label>' +
      '<label class="field"><span>Если сумма к выплате отрицательная</span><select class="inp" id="gN"><option value="debt" ' + (SL.setting('negative_mode', 'debt') === 'debt' ? 'selected' : '') + '>Показывать как задолженность сотрудника</option><option value="carry" ' + (SL.setting('negative_mode') === 'carry' ? 'selected' : '') + '>Переносить остаток на следующий месяц</option></select></label>' +
      '<label class="field"><span>Язык интерфейса</span><select class="inp" id="gL"><option value="ru">Русский</option><option value="en">English (частично)</option><option value="uz">O‘zbekcha (частично)</option></select></label><button class="btn primary" id="gS">Сохранить</button>', { title: 'Общие' }) +
      U.card('<p class="small muted" style="margin-top:0">Расписание: проверка Telegram-бота каждые 5 минут, автосинхронизация amoCRM каждые 15 минут, ежедневный отчёт в 23:50, уведомления о просроченных задачах. Нужны расширения pg_cron и pg_net в Supabase.</p><label class="field"><span>Адрес Edge Functions</span><input class="inp" id="gF" value="' + esc(fu) + '"></label><button class="btn" id="gC">Включить расписание</button> <button class="btn" id="gR">Отправить ежедневный отчёт сейчас</button>', { title: 'Автоматизация', cls: 'mt' }) +
      U.card('<div class="list small"><div class="it"><div class="m"><b>Проверка прав на сервере</b><span>Row-Level Security на всех таблицах sl_*: РОП видит только свою команду, сотрудник — только себя.</span></div>' + U.badge('вкл', 'ok') + '</div><div class="it"><div class="m"><b>Секреты интеграций</b><span>Токены Telegram и amoCRM хранятся в закрытой таблице, доступной только серверным функциям.</span></div>' + U.badge('вкл', 'ok') + '</div><div class="it"><div class="m"><b>Защита от двойного учёта</b><span>Уникальные ID операций, сообщений Telegram и сделок amoCRM.</span></div>' + U.badge('вкл', 'ok') + '</div><div class="it"><div class="m"><b>Финансовая история</b><span>Операции, правила оплаты и выплаты нельзя удалить — только отменить с причиной.</span></div>' + U.badge('вкл', 'ok') + '</div><div class="it"><div class="m"><b>Резервные копии</b><span>Ежедневные бэкапы Supabase (Database → Backups). Экспорт данных — в «Отчётах».</span></div></div></div>', { title: 'Безопасность', cls: 'mt' });
    b.querySelector('#gL').value = HR.lang;
    b.querySelector('#gS').onclick = async function () { try { await saveSetting('public_leaderboard', b.querySelector('#gP').checked); await saveSetting('negative_mode', b.querySelector('#gN').value); U.toast('Сохранено', 'ok'); if (b.querySelector('#gL').value !== HR.lang) HR.setLang(b.querySelector('#gL').value); } catch (e) { SL.fail(e); } };
    b.querySelector('#gC').onclick = async function () { try { await saveSetting('functions_url', b.querySelector('#gF').value.trim().replace(/\/$/, '')); await SL.rpc('sl_schedule_integrations', {}); U.toast('Расписание включено', 'ok'); } catch (e) { SL.fail(e); } };
    b.querySelector('#gR').onclick = async function () { try { await SL.rpc('sl_daily_report', { p_day: HR.today() }); U.toast('Отчёт отправлен в уведомления', 'ok'); HR.updateUnread(); } catch (e) { SL.fail(e); } };
  }
  async function auditTab(b) {
    var r = await HR.db.from('hr_audit_logs').select('*').like('entity', 'sl_%').order('created_at', { ascending: false }).limit(500); if (r.error) throw r.error;
    var ppl = await SL.people(), all = {}; (await HR.dir()).forEach(function (p) { all[p.id] = p; });
    var who = function (id) { return id ? (all[id] ? HR.name(all[id]) : SL.name(ppl, id)) : 'Система / Telegram'; };
    var EN = { sl_operations: 'Продажа/операция', sl_salary_rules: 'Условия оплаты', sl_salary_tiers: 'Диапазон %', sl_bonuses: 'Бонус', sl_penalties: 'Штраф', sl_advances: 'Аванс', sl_payroll_calcs: 'Расчёт зарплаты', sl_payments: 'Выплата', sl_members: 'Права/роль', sl_teams: 'Команда', sl_plans: 'План', sl_telegram_groups: 'Группа Telegram', sl_fx_rates: 'Курс', sl_aliases: 'Соответствие', sl_integrations: 'Интеграция' };
    b.innerHTML = '<div class="card" id="auT"></div>';
    U.table(b.querySelector('#auT'), {
      rows: r.data, exportName: 'sales_audit_log', search: function (x) { return who(x.actor_id) + ' ' + (EN[x.entity] || x.entity) + ' ' + x.action; },
      columns: [{ label: 'Время', key: 'created_at', render: function (x) { return HR.fmt.dt(x.created_at); } }, { label: 'Автор', key: 'actor_id', render: function (x) { return esc(who(x.actor_id)); }, text: function (x) { return who(x.actor_id); } },
        { label: 'Действие', key: 'action', render: function (x) { return { 'sales.insert': 'Создание', 'sales.update': 'Изменение', 'sales.delete': 'Удаление' }[x.action] || x.action; } }, { label: 'Объект', key: 'entity', render: function (x) { return EN[x.entity] || x.entity; } }, { label: 'Причина', key: 'details', render: function (x) { return esc(x.details && x.details.reason || ''); }, text: function (x) { return x.details && x.details.reason || ''; } }],
      onRow: function (x) {
        var o = x.details && x.details.old || {}, n = x.details && x.details.new || {}, keys = Object.keys(Object.assign({}, o, n)).filter(function (k) { return JSON.stringify(o[k]) !== JSON.stringify(n[k]) && ['updated_at'].indexOf(k) < 0; });
        U.sheet('<h2>' + (EN[x.entity] || x.entity) + '</h2><p class="small muted">' + HR.fmt.dt(x.created_at) + ' · ' + esc(who(x.actor_id)) + '</p><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Поле</th><th>Было</th><th>Стало</th></tr></thead><tbody>' + keys.map(function (k) { return '<tr><td>' + esc(k) + '</td><td>' + esc(o[k] == null ? '—' : typeof o[k] === 'object' ? JSON.stringify(o[k]) : o[k]) + '</td><td>' + esc(n[k] == null ? '—' : typeof n[k] === 'object' ? JSON.stringify(n[k]) : n[k]) + '</td></tr>'; }).join('') + '</tbody></table></div>');
      }, empty: 'Записей нет'
    });
  }

  /* ================= AI-ПОМОЩНИК ================= */
  var Q = ['Кто лучший оператор за этот месяц?', 'У кого самая низкая конверсия?', 'Почему снизились продажи?', 'Сколько мы заработали за месяц?', 'Какой оператор потерял больше всего лидов?', 'Кто не выполняет план?', 'Как изменились продажи относительно прошлого месяца?', 'Какой прогноз на конец месяца?'];
  SL.page('s-ai', 'AI Sales Assistant', 'Анализирует только реальные данные системы. Не может менять зарплаты, штрафы, бонусы или продажи.', async function (el) {
    var hist = SL._aiHist || (SL._aiHist = []);
    el.innerHTML = U.card('<div id="aiLog" class="ailog"></div><div class="row wrap mt" id="aiS">' + Q.map(function (q) { return '<button class="btn sm" data-q="' + esc(q) + '">' + esc(q) + '</button>'; }).join('') + '</div><form id="aiF" class="row mt"><input class="inp" id="aiI" placeholder="Спросите про продажи, операторов, план…" maxlength="1000"><button class="btn primary">Спросить</button></form>');
    var log = el.querySelector('#aiLog');
    var md = function (t) { return esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^[-•] (.*)$/gm, '• $1').replace(/\n/g, '<br>'); };
    var draw = function () { log.innerHTML = hist.length ? hist.map(function (h) { return '<div class="aiq">' + esc(h.q) + '</div><div class="aia">' + (h.a == null ? '<span class="muted">Анализирую данные…</span>' : h.err ? '<span class="neg">' + esc(h.a) + '</span>' : md(h.a) + (h.p ? '<div class="small muted mt">Данные за ' + esc(h.p) + '</div>' : '')) + '</div>'; }).join('') : '<p class="muted small">Задайте вопрос или выберите подсказку. Ответы строятся на продажах, лидах amoCRM, планах и оценках качества' + (SL.role === 'rop' ? ' вашей команды' : '') + '.</p>'; log.scrollTop = log.scrollHeight; };
    var ask = async function (q) {
      if (!q) return; var h = { q: q, a: null }; hist.push(h); draw();
      var r = await SL.invoke('sales-ai', { question: q });
      if (r.ok) { h.a = r.data.text; h.p = r.data.facts_period; } else { h.err = 1; h.a = r.reason === 'not_configured' ? 'AI не настроен: добавьте секрет ANTHROPIC_API_KEY в Supabase (см. ЗАПУСК.md).' : 'Ошибка: ' + r.reason; }
      draw();
    };
    el.querySelectorAll('[data-q]').forEach(function (b) { b.onclick = function () { ask(b.dataset.q); }; });
    el.querySelector('#aiF').onsubmit = function (e) { e.preventDefault(); var i = el.querySelector('#aiI'); ask(i.value.trim()); i.value = ''; };
    draw();
  });

  /* ================= ОТЧЁТЫ ================= */
  var REPORTS = [['daily', 'Daily Sales Report'], ['weekly', 'Weekly Sales Report'], ['monthly', 'Monthly Sales Report'], ['operator', 'Operator Performance Report'], ['team', 'Team Performance Report'], ['revenue', 'Revenue Report'], ['refund', 'Refund Report'], ['gift', 'Gift Report'], ['payroll', 'Payroll Report'], ['bonus', 'Bonus & Penalty Report']];
  SL.page('s-reports', 'Отчёты', 'Фильтры и экспорт в Excel, CSV и PDF.', async function (el) {
    var rep = 'daily';
    var REP = SL.role === 'ceo' ? REPORTS : REPORTS.filter(function (r) { return ['payroll', 'bonus'].indexOf(r[0]) < 0; });
    el.innerHTML = '<div class="grid g4 repg">' + REP.map(function (r) { return '<button class="card rep ' + (r[0] === rep ? 'on' : '') + '" data-r="' + r[0] + '">' + HR.icon('file', 18) + '<b>' + r[1] + '</b></button>'; }).join('') + '</div>' + SL.filterBar({ team: true }) + '<div id="rpB" class="mt"></div>';
    var last;
    var draw = async function (f) {
      last = f; var box = el.querySelector('#rpB'); box.innerHTML = U.skeleton(5);
      try { var t = await build(rep, f); box.innerHTML = U.card('<div class="row wrap" style="justify-content:space-between"><div><b>' + esc(t.title) + '</b><div class="small muted">' + esc(t.sub) + '</div></div><span class="row"><button class="btn sm" data-x="xlsx">Excel</button><button class="btn sm" data-x="csv">CSV</button><button class="btn sm" data-x="pdf">PDF</button></span></div><div id="rpT" class="mt"></div>');
        U.table(box.querySelector('#rpT'), { rows: t.rows.map(function (r) { var o = {}; t.head.forEach(function (h, i) { o['c' + i] = r[i]; }); return o; }), columns: t.head.map(function (h, i) { return { label: h, key: 'c' + i }; }), empty: 'Нет данных за период' });
        box.querySelectorAll('[data-x]').forEach(function (b) { b.onclick = function () { SL.exportRows(t.file, t.head, t.rows, b.dataset.x); }; });
      } catch (e) { box.innerHTML = U.card(U.empty('Ошибка', esc(e.message))); }
    };
    el.querySelectorAll('[data-r]').forEach(function (b) {
      b.onclick = function () {
        rep = b.dataset.r; el.querySelectorAll('[data-r]').forEach(function (x) { x.classList.toggle('on', x === b); });
        var st = SL._f; st.period = rep === 'daily' ? 'today' : rep === 'weekly' ? 'week' : (rep === 'monthly' || rep === 'payroll') ? 'month' : st.period;
        el.querySelector('.sfilter').outerHTML = SL.filterBar({ team: true }); SL.bindFilter(el, draw);
      };
    });
    SL._f = SL._f || { period: 'month', cur: SL.baseCur() }; SL._f.period = 'today';
    el.querySelector('.sfilter').outerHTML = SL.filterBar({ team: true });
    await SL.bindFilter(el, draw);
  });

  async function build(rep, f) {
    var emps = await SL.teamEmps(f.team), ppl = await SL.people(), teams = await SL.teams(), tn = {}; teams.forEach(function (t) { tn[t.id] = t.name; });
    var keep = function (id) { return !emps || emps[id]; }, cur = f.cur, sub = SL.rangeLabel(f) + ' · ' + cur + (f.team ? ' · ' + tn[f.team] : '');
    var title = REPORTS.find(function (r) { return r[0] === rep; })[1], file = rep + '_report_' + f.from + '_' + f.to;
    var mny = function (n) { return Math.round((+n || 0) * 100) / 100; };
    if (rep === 'daily' || rep === 'weekly' || rep === 'monthly') {
      var d = await SL.load(f), days = SL.days(f.from, f.to), s = SL.series(d, days, cur, emps ? keep : null);
      var rows = days.map(function (x, i) { return [x, s.leads[i], s.processed[i], s.sales[i], s.gifts[i], mny(s.gross[i]), mny(s.refunds[i]), mny(s.net[i]), s.conv[i] + '%']; });
      var m = SL.metrics(d, { cur: cur, emps: emps });
      rows.push(['ИТОГО', m.leads, m.processed, m.sales, m.gifts, mny(m.gross), mny(m.refunds), mny(m.net), SL.pct(m.conversion)]);
      return { title: title, sub: sub, file: file, head: ['Дата', 'Лиды', 'Обработано', 'Продажи', 'Hadya', 'Gross', 'Refunds', 'Net', 'Конверсия'], rows: rows };
    }
    if (rep === 'operator' || rep === 'team') {
      var d2 = await SL.load(f), ops = await SL.operators(f.team || null);
      if (rep === 'operator') return { title: title, sub: sub, file: file, head: ['Оператор', 'Команда', 'Лиды', 'Обработано', 'Звонки', 'Продажи', 'Конверсия', 'Gross', 'Refunds', 'Net', 'Ср. чек', 'Hadya', 'Просрочено задач'], rows: ops.map(function (o) { var m = SL.metrics(d2, { cur: cur, emp: o.employee_id }); return [HR.name(o.p), tn[o.team_id] || '', m.leads, m.processed, m.calls, m.sales, SL.pct(m.conversion), mny(m.gross), mny(m.refunds), mny(m.net), m.avgCheck == null ? '' : mny(m.avgCheck), m.gifts, m.tasksOverdue]; }) };
      return { title: title, sub: sub, file: file, head: ['Команда', 'Операторов', 'Лиды', 'Продажи', 'Конверсия', 'Gross', 'Refunds', 'Net', 'Hadya'], rows: await Promise.all(teams.filter(function (t) { return !f.team || t.id === f.team; }).map(async function (t) { var e = await SL.teamEmps(t.id), m = SL.metrics(d2, { cur: cur, emps: e }); return [t.name, Object.keys(e).length, m.leads, m.sales, SL.pct(m.conversion), mny(m.gross), mny(m.refunds), mny(m.net), m.gifts]; })) };
    }
    if (rep === 'revenue' || rep === 'refund' || rep === 'gift') {
      var ty = rep === 'revenue' ? null : rep, all = await SL.loadOps(f.from, f.to);
      var list = all.filter(function (x) { return keep(x.employee_id) && x.currency === cur && (ty ? x.type === ty : x.type !== 'gift'); });
      var origIds = list.filter(function (x) { return x.original_id; }).map(function (x) { return x.original_id; }), om = {};
      if (origIds.length) ((await HR.db.from('sl_operations').select('id,ext_id').in('id', origIds)).data || []).forEach(function (o) { om[o.id] = o.ext_id; });
      return { title: title, sub: sub + (rep === 'gift' ? ' · подарки не входят в выручку' : ''), file: file, head: ['Дата', 'Тип', 'ID', 'Оператор', 'Команда', 'Клиент', 'Продукт', rep === 'gift' ? 'Стоимость' : 'Сумма', 'Валюта', 'Исходная продажа', 'Причина'], rows: list.map(function (x) { return [x.op_date, SL.typeName[x.type], x.ext_id, SL.name(ppl, x.employee_id), tn[x.team_id] || '', x.client_name || '', x.product_name || '', x.type === 'refund' ? -x.amount : +x.amount, x.currency, om[x.original_id] || '', x.reason || '']; }) };
    }
    if (rep === 'payroll') {
      var ym = f.to.slice(0, 7), r = await HR.db.from('sl_payroll_calcs').select('*').eq('period', ym); if (r.error) throw r.error;
      return { title: title, sub: SL.ymLabel(ym) + (f.team ? ' · ' + tn[f.team] : ''), file: 'payroll_report_' + ym, head: ['Сотрудник', 'Валюта', 'Fixed', 'Gross', 'Refunds', 'Net', 'Rate %', 'Commission', 'Bonuses', 'Penalties', 'Earned', 'Advances', 'Paid', 'Remaining', 'Status'], rows: r.data.filter(function (x) { return keep(x.employee_id); }).map(function (x) { return [SL.name(ppl, x.employee_id), x.currency, +x.fixed_salary, +x.gross_sales, +x.refunds, +x.net_sales, +x.rate, +x.commission, +x.bonuses, +x.penalties, +x.earned, +x.advances, +x.paid, +x.remaining, x.status]; }) };
    }
    var b = await HR.db.from('sl_bonuses').select('*').gte('op_date', f.from).lte('op_date', f.to), p = await HR.db.from('sl_penalties').select('*').gte('op_date', f.from).lte('op_date', f.to);
    var rows2 = [].concat((b.data || []).map(function (x) { return ['Бонус', x]; }), (p.data || []).map(function (x) { return ['Штраф', x]; })).filter(function (z) { return keep(z[1].employee_id); }).sort(function (a, c) { return a[1].op_date.localeCompare(c[1].op_date); });
    return { title: title, sub: SL.rangeLabel(f), file: file, head: ['Дата', 'Тип', 'Сотрудник', 'Сумма', 'Валюта', 'Причина', 'Статус', 'Причина отмены'], rows: rows2.map(function (z) { var x = z[1]; return [x.op_date, z[0], SL.name(ppl, x.employee_id), +x.amount, x.currency, x.reason, x.status, x.cancel_reason || '']; }) };
  }
})();
