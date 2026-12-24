/* ALFAJR · ОТДЕЛ МАРКЕТИНГА — k-mk.js
   Instagram-аналитика, залетевшие видео, отзывы, задачи, контент-план, блогеры, настройки. */
(function () {
  'use strict';
  var HR = window.HR, U = HR.ui, esc = HR.esc;
  var MK = HR.mk = { role: null, ready: false };

  var NAV = [
    ['mk-dashboard', 'home', 'Обзор', ['ceo', 'lead', 'member']],
    ['mk-content', 'grid', 'Контент', ['ceo', 'lead', 'member']],
    ['mk-viral', 'trend', 'Залетевшие', ['ceo', 'lead', 'member']],
    ['mk-comments', 'eye', 'Отзывы', ['ceo', 'lead', 'member']],
    ['mk-tasks', 'check', 'Задачи', ['ceo', 'lead', 'member']],
    ['mk-plan', 'calendar', 'Контент-план', ['ceo', 'lead', 'member']],
    ['mk-bloggers', 'users', 'Блогеры', ['ceo', 'lead', 'member']],
    ['mk-settings', 'gear', 'Настройки', ['ceo', 'lead']]
  ];
  HR.mkNav = function () {
    if (!MK.role) return [['mk-dashboard', 'home', '', 'Маркетинг']];
    return NAV.filter(function (n) { return n[3].indexOf(MK.role) >= 0; }).map(function (n) { return [n[0], n[1], '', n[2]]; });
  };
  MK.can = function (id) { var n = NAV.find(function (x) { return x[0] === id; }); return !!(n && MK.role && n[3].indexOf(MK.role) >= 0); };
  MK.lead = function () { return MK.role === 'ceo' || MK.role === 'lead'; };
  HR.mkInit = async function () {
    MK.role = null; MK.ready = false; MK.err = null;
    try { var r = await HR.db.rpc('mk_my_role'); if (r.error) throw r.error; MK.role = r.data || null; MK.ready = true; }
    catch (e) { MK.err = e.message || String(e); }
  };

  function page(id, title, sub, render) {
    HR.register({
      id: id, roles: ['admin', 'employee'], render: async function (el, ctx) {
        var head = function (t) { return U.title({ eyebrow: 'MARKETING' + (MK.role ? ' · ' + ({ ceo: 'CEO', lead: 'РУКОВОДИТЕЛЬ', member: 'КОМАНДА' }[MK.role]) : ''), title: t, sub: sub, actions: '<span id="kAct" class="row wrap"></span>' }); };
        if (!MK.ready) { el.innerHTML = head('Отдел маркетинга') + U.card(U.empty('Модуль ещё не подключён к базе', 'Нужно выполнить файл <b>sql/marketing.sql</b> в Supabase.' + (MK.err ? '<div class="small muted mt">' + esc(MK.err) + '</div>' : ''))); return; }
        if (!MK.role) { el.innerHTML = head('Отдел маркетинга') + U.card(U.empty('Вы не состоите в отделе маркетинга', 'Доступ выдаёт CEO: «Маркетинг → Настройки → Команда».')); return; }
        if (!MK.can(id)) { el.innerHTML = head('Нет доступа') + U.card(U.empty('Раздел недоступен для вашей роли', '')); return; }
        el.innerHTML = head(title) + '<div id="kBody">' + U.skeleton(5) + '</div>';
        await render(el.querySelector('#kBody'), ctx, el.querySelector('#kAct'));
      }
    });
  }

  /* ---------- данные и форматирование ---------- */
  var n0 = function (x) { return +x || 0; };
  var big = function (n) { n = n0(n); if (n >= 1e6) return (Math.round(n / 1e5) / 10) + ' млн'; if (n >= 1e4) return (Math.round(n / 100) / 10) + ' тыс'; return n.toLocaleString('ru-RU'); };
  var KIND = { reels: 'Reels', carousel: 'Карусель', photo: 'Фото', video: 'Видео' };
  var TK = { reels: 'Reels', post: 'Пост', stories: 'Stories', blogger: 'Блогер', ads: 'Реклама', design: 'Дизайн', shooting: 'Съёмка', other: 'Другое' };
  var TS = { todo: 'Сделать', doing: 'В работе', review: 'Проверка', done: 'Готово' };
  var SENT = { negative: ['Негатив', 'bad'], question: ['Вопрос', 'info'], positive: ['Позитив', 'ok'], neutral: ['Нейтрально', ''] };
  var metric = function (p) { return n0(p.views) || n0(p.reach); };
  var er = function (p) { var r = n0(p.reach) || n0(p.views); return r ? (n0(p.likes) + n0(p.comments) + n0(p.saves) + n0(p.shares)) / r * 100 : null; };
  var hook = function (p) { return String(p.caption || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean)[0] || 'Без подписи'; };
  function median(a) { a = a.filter(function (x) { return x > 0; }).sort(function (x, y) { return x - y; }); return a.length ? a[Math.floor(a.length / 2)] : 0; }
  MK.posts = async function () {
    var r = await HR.db.from('mk_posts').select('*').order('posted_at', { ascending: false }).limit(400);
    if (r.error) throw r.error;
    var ps = r.data || [];
    var med = median(ps.slice(0, 30).map(metric));
    ps.forEach(function (p) { p._x = med ? metric(p) / med : 0; p._viral = med > 0 && metric(p) >= 2 * med && metric(p) >= 1000; });
    ps._median = med;
    return ps;
  };
  MK.account = async function () { var r = await HR.db.from('mk_accounts').select('*').order('created_at').limit(1); return (r.data || [])[0] || null; };
  MK.team = async function () {
    var dir = await HR.dir();
    var r = await HR.db.from('mk_members').select('*').eq('active', true);
    var ids = (r.data || []).map(function (m) { return m.employee_id; });
    return dir.filter(function (p) { return p.status === 'active' && (p.role === 'admin' || ids.indexOf(p.id) >= 0); });
  };
  MK.sync = async function (full) {
    U.toast('Обновляю данные из Instagram…');
    try {
      var r = await HR.db.functions.invoke('mk-instagram', { body: { action: 'sync', full: !!full } });
      var d = r.data || {};
      if (r.error || !d.ok) throw new Error(d.error || (r.error && r.error.message) || 'Ошибка');
      U.toast('Готово: ' + d.posts + ' публикаций, новых отзывов ' + d.newComments, 'ok');
      HR.refresh();
    } catch (e) { U.toast('Instagram: ' + e.message, 'bad'); }
  };
  function thumb(p, h) {
    h = h || 180;
    return '<div style="height:' + h + 'px;border-radius:12px;background:var(--soft) center/cover no-repeat' + (p.thumb ? ' url(\'' + esc(p.thumb) + '\')' : '') + ';position:relative">' +
      (p._viral ? '<span class="badge bad" style="position:absolute;left:8px;top:8px">Залетел ×' + p._x.toFixed(1) + '</span>' : '') +
      '<span class="badge" style="position:absolute;right:8px;top:8px;background:rgba(0,0,0,.55);color:#fff">' + esc(KIND[p.kind] || p.kind || '') + '</span></div>';
  }
  function metricsRow(p) {
    return '<div class="row wrap small muted" style="gap:10px;margin-top:8px">' +
      (p.views ? '<span>' + HR.icon('eye', 14) + ' ' + big(p.views) + '</span>' : '<span>Охват ' + big(p.reach) + '</span>') +
      '<span>♥ ' + big(p.likes) + '</span><span>' + HR.icon('list', 14) + ' ' + big(p.comments) + '</span>' +
      '<span>Сохр. ' + big(p.saves) + '</span><span>Репосты ' + big(p.shares) + '</span></div>';
  }
  function postSheet(p) {
    var e = er(p);
    var s = U.sheet('<h2>' + esc(KIND[p.kind] || 'Публикация') + ' · ' + HR.fmt.dt(p.posted_at) + '</h2>' + thumb(p, 260) +
      '<p style="white-space:pre-wrap;max-height:160px;overflow:auto" class="small">' + esc(p.caption || '') + '</p>' +
      '<div class="grid g3" style="gap:8px">' + [['Просмотры', big(p.views)], ['Охват', big(p.reach)], ['Лайки', big(p.likes)], ['Комментарии', big(p.comments)], ['Сохранения', big(p.saves)], ['Репосты', big(p.shares)], ['Вовлечённость', e == null ? '—' : e.toFixed(1) + '%'], ['От обычного', p._x ? '×' + p._x.toFixed(1) : '—'], ['Ср. просмотр', p.avg_watch_ms ? (p.avg_watch_ms / 1000).toFixed(1) + ' с' : '—']]
        .map(function (x) { return '<div class="card stat" style="padding:10px"><div class="l">' + x[0] + '</div><div class="v" style="font-size:18px">' + x[1] + '</div></div>'; }).join('') + '</div>' +
      '<div class="acts"><a class="btn" target="_blank" rel="noopener" href="' + esc(p.permalink || '#') + '">Открыть в Instagram</a>' + (MK.lead() ? '<button class="btn primary" data-t>Задача по мотивам</button>' : '') + '<button class="btn" data-c>Закрыть</button></div>');
    s.el.querySelector('[data-c]').onclick = s.close;
    var t = s.el.querySelector('[data-t]');
    if (t) t.onclick = function () { s.close(); taskForm({ title: 'Повторить формат: ' + hook(p).slice(0, 60), kind: p.kind === 'reels' ? 'reels' : 'post', post_id: p.id, description: 'Образец: ' + (p.permalink || '') + '\nПросмотры ' + big(p.views) + ' (×' + (p._x || 0).toFixed(1) + ' от обычного).' }); };
  }
  function notConnected(acc) {
    return U.card(U.empty('Instagram ещё не подключён', MK.role === 'ceo' ? 'Подключите аккаунт в разделе «Настройки» — после этого здесь появятся просмотры, залетевшие видео и отзывы. Задачи, контент-план и блогеры работают уже сейчас.' : 'CEO подключит аккаунт в «Маркетинг → Настройки». Задачи, контент-план и блогеры работают уже сейчас.',
      MK.role === 'ceo' ? '<a class="btn primary" href="#/mk-settings">Подключить Instagram</a>' : ''));
  }
  function syncBtn(act) { if (MK.lead() && act) { act.innerHTML = '<button class="btn sm" id="kSync">' + HR.icon('refresh', 16) + ' Обновить из Instagram</button>'; act.querySelector('#kSync').onclick = function () { MK.sync(false); }; } }
  var PER = [['7', '7 дней'], ['30', '30 дней'], ['90', '90 дней'], ['all', 'Всё время']];
  var inPer = function (p, k) { return k === 'all' || (Date.now() - Date.parse(p.posted_at)) / 864e5 <= +k; };

  /* =================== ОБЗОР =================== */
  page('mk-dashboard', 'Маркетинг · Обзор', 'Instagram, отзывы и задачи команды в одном месте', async function (el, ctx, act) {
    el.innerHTML = U.skeleton(5);
    var acc = await MK.account(), ps = acc ? await MK.posts() : [];
    var tq = await HR.db.from('mk_tasks').select('*').neq('status', 'done');
    var tasks = tq.data || [], today = HR.today();
    var cq = await HR.db.from('mk_comments').select('id,sentiment,answered,handled_at,from_owner,parent_id').is('handled_at', null).eq('answered', false).eq('from_owner', false).is('parent_id', null);
    var open = cq.data || [];
    syncBtn(act);
    var h = '';
    if (!acc) h += notConnected();
    else {
      var dq = await HR.db.from('mk_account_daily').select('*').eq('account_id', acc.id).order('day').limit(120);
      var daily = dq.data || [], wk = daily.filter(function (d) { return d.day >= HR.addDays(today, -7); });
      var grow = wk.length > 1 ? n0(wk[wk.length - 1].followers) - n0(wk[0].followers) : null;
      var p30 = ps.filter(function (p) { return inPer(p, 30); }), reels30 = p30.filter(function (p) { return p.kind === 'reels'; });
      var avgV = reels30.length ? reels30.reduce(function (a, p) { return a + n0(p.views); }, 0) / reels30.length : 0;
      var ers = p30.map(er).filter(function (x) { return x != null; });
      h += '<div class="card row" style="gap:14px;align-items:center">' + (acc.picture ? '<img src="' + esc(acc.picture) + '" style="width:56px;height:56px;border-radius:50%;object-fit:cover">' : '') +
        '<div style="flex:1"><b>@' + esc(acc.username || '') + '</b><div class="small muted">' + esc(acc.name || '') + ' · обновлено ' + (acc.last_sync_at ? HR.fmt.dt(acc.last_sync_at) : 'ещё не было') + '</div>' +
        (acc.last_error ? '<div class="small" style="color:var(--bad)">Ошибка: ' + esc(acc.last_error) + '</div>' : '') + '</div></div>';
      h += '<div class="grid g4">' + U.stat('Подписчики', big(acc.followers), grow == null ? 'нет данных за неделю' : (grow >= 0 ? '+' : '') + grow + ' за 7 дней', grow == null ? '' : grow >= 0 ? 'ok' : 'bad') +
        U.stat('Публикаций за 30 дней', p30.length, reels30.length + ' Reels') +
        U.stat('Средние просмотры Reels', big(Math.round(avgV)), 'за 30 дней') +
        U.stat('Вовлечённость', ers.length ? (ers.reduce(function (a, b) { return a + b; }, 0) / ers.length).toFixed(1) + '%' : '—', 'лайки+комм.+сохр.+репосты / охват') + '</div>';
      h += '<div class="grid g2"><div class="card"><h3>Подписчики</h3><div id="kF"></div></div><div class="card"><h3>Просмотры последних публикаций</h3><div id="kV"></div></div></div>';
      var vir = ps.filter(function (p) { return p._viral; }).slice(0, 3);
      h += U.card(vir.length ? '<div class="grid g3">' + vir.map(function (p, i) { return '<div class="click" data-p="' + ps.indexOf(p) + '">' + thumb(p, 160) + '<div class="small" style="margin-top:6px"><b>' + esc(hook(p).slice(0, 70)) + '</b></div>' + metricsRow(p) + '</div>'; }).join('') + '</div>' : U.empty('Пока нет залетевших публикаций', 'Залетевшей считается публикация с просмотрами в 2 раза выше обычного (от 1000).'), { title: 'Залетевшие', right: '<a href="#/mk-viral" class="small">Все</a>' });
    }
    var neg = open.filter(function (c) { return c.sentiment === 'negative'; }).length, qs = open.filter(function (c) { return c.sentiment === 'question'; }).length;
    var mine = tasks.filter(function (t) { return t.assignee === HR.uid; }), late = tasks.filter(function (t) { return t.due && t.due < today; });
    h += '<div class="grid g4">' + U.stat('Отзывы без ответа', open.length, neg ? neg + ' негативных' : 'негатива нет', neg ? 'bad' : 'ok') + U.stat('Вопросы клиентов', qs, 'цена, доставка, размеры — это покупатели') +
      U.stat('Задачи в работе', tasks.length, mine.length + ' мои') + U.stat('Просрочено', late.length, late.length ? 'нужно внимание' : 'всё в срок', late.length ? 'bad' : 'ok') + '</div>';
    el.innerHTML = h;
    el.querySelectorAll('[data-p]').forEach(function (d) { d.onclick = function () { postSheet(ps[+d.dataset.p]); }; });
    if (acc) {
      var dd = (await HR.db.from('mk_account_daily').select('day,followers').eq('account_id', acc.id).order('day').limit(120)).data || [];
      var f = el.querySelector('#kF');
      if (dd.length > 1) U.chart.line(f, { labels: dd.map(function (d) { return d.day.slice(5).split('-').reverse().join('.'); }), series: [{ name: 'Подписчики', values: dd.map(function (d) { return d.followers; }) }] });
      else f.innerHTML = U.empty('График появится через несколько дней', 'Число подписчиков сохраняется при каждом обновлении.');
      var last = ps.slice(0, 15).reverse();
      if (last.length) U.chart.bar(el.querySelector('#kV'), { labels: last.map(function (p) { return HR.fmt.date(p.posted_at).slice(0, 6); }), series: [{ name: 'Просмотры', values: last.map(metric) }] });
      else el.querySelector('#kV').innerHTML = U.empty('Нет публикаций', '');
    }
  });

  /* =================== КОНТЕНТ =================== */
  page('mk-content', 'Контент', 'Все публикации и Reels со статистикой', async function (el, ctx, act) {
    var acc = await MK.account();
    syncBtn(act);
    if (!acc) { el.innerHTML = notConnected(); return; }
    var ps = await MK.posts(), st = { per: '30', kind: 'all', sort: 'date' };
    el.innerHTML = '<div class="card"><div class="row wrap" style="gap:10px">' + U.seg('per', PER.map(function (p) { return { v: p[0], l: p[1] }; }), st.per) +
      U.seg('kind', [{ v: 'all', l: 'Все' }, { v: 'reels', l: 'Reels' }, { v: 'carousel', l: 'Карусели' }, { v: 'photo', l: 'Фото' }], st.kind) +
      '<select class="inp" style="width:auto" id="kSort"><option value="date">Сначала новые</option><option value="views">По просмотрам</option><option value="er">По вовлечённости</option><option value="saves">По сохранениям</option><option value="shares">По репостам</option><option value="comments">По комментариям</option></select>' +
      '<button class="btn sm" id="kX">' + HR.icon('download', 16) + ' Excel</button></div><div class="small muted mt" id="kSum"></div></div><div class="grid g3" id="kG"></div>';
    var list = [];
    function draw() {
      list = ps.filter(function (p) { return inPer(p, st.per) && (st.kind === 'all' || p.kind === st.kind || (st.kind === 'reels' && p.kind === 'video')); });
      var key = { views: metric, er: function (p) { return er(p) || 0; }, saves: function (p) { return n0(p.saves); }, shares: function (p) { return n0(p.shares); }, comments: function (p) { return n0(p.comments); } }[st.sort];
      if (key) list.sort(function (a, b) { return key(b) - key(a); });
      var tv = list.reduce(function (a, p) { return a + n0(p.views); }, 0);
      el.querySelector('#kSum').textContent = list.length + ' публикаций · ' + big(tv) + ' просмотров · обычный уровень ' + big(ps._median) + ' просмотров';
      el.querySelector('#kG').innerHTML = list.length ? list.map(function (p, i) { var e = er(p); return '<div class="card click" data-i="' + i + '" style="padding:12px">' + thumb(p) + '<div class="small" style="margin-top:8px"><b>' + esc(hook(p).slice(0, 80)) + '</b></div><div class="small muted">' + HR.fmt.dt(p.posted_at) + (e != null ? ' · ER ' + e.toFixed(1) + '%' : '') + '</div>' + metricsRow(p) + '</div>'; }).join('') : U.card(U.empty('Нет публикаций за период', ''));
      el.querySelectorAll('[data-i]').forEach(function (d) { d.onclick = function () { postSheet(list[+d.dataset.i]); }; });
    }
    U.bindSeg(el, 'per', function (v) { st.per = v; draw(); });
    U.bindSeg(el, 'kind', function (v) { st.kind = v; draw(); });
    el.querySelector('#kSort').onchange = function (e) { st.sort = e.target.value; draw(); };
    el.querySelector('#kX').onclick = function () {
      U.exportXLSX('instagram-' + HR.today(), { 'Публикации': [['Дата', 'Тип', 'Подпись', 'Просмотры', 'Охват', 'Лайки', 'Комментарии', 'Сохранения', 'Репосты', 'ER %', 'Ссылка']].concat(list.map(function (p) { var e = er(p); return [HR.fmt.dt(p.posted_at), KIND[p.kind] || p.kind, hook(p), n0(p.views), n0(p.reach), n0(p.likes), n0(p.comments), n0(p.saves), n0(p.shares), e == null ? '' : Math.round(e * 10) / 10, p.permalink]; })) });
    };
    draw();
  });

  /* =================== ЗАЛЕТЕВШИЕ =================== */
  page('mk-viral', 'Залетевшие видео', 'Что сработало лучше обычного и почему — чтобы повторять', async function (el, ctx, act) {
    var acc = await MK.account();
    syncBtn(act);
    if (!acc) { el.innerHTML = notConnected(); return; }
    var ps = await MK.posts();
    var hq = await HR.db.from('mk_post_history').select('post_id,at,views').gte('at', new Date(Date.now() - 26 * 36e5).toISOString()).order('at');
    var gr = {};
    (hq.data || []).forEach(function (r) { var g = gr[r.post_id] || (gr[r.post_id] = { min: r.views, max: r.views }); g.min = Math.min(g.min, n0(r.views)); g.max = Math.max(g.max, n0(r.views)); });
    var growing = ps.filter(function (p) { return gr[p.id] && gr[p.id].max - gr[p.id].min > 0; }).map(function (p) { p._g = gr[p.id].max - gr[p.id].min; return p; }).sort(function (a, b) { return b._g - a._g; }).slice(0, 5);
    var vir = ps.filter(function (p) { return p._viral; }).sort(function (a, b) { return b._x - a._x; });
    var avg = function (f) { var a = ps.slice(0, 30).map(f).filter(function (x) { return x > 0; }); return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : 0; };
    var aS = avg(function (p) { return n0(p.saves) / Math.max(1, metric(p)); }), aSh = avg(function (p) { return n0(p.shares) / Math.max(1, metric(p)); }), aC = avg(function (p) { return n0(p.comments) / Math.max(1, metric(p)); });
    function why(p) {
      var m = Math.max(1, metric(p)), r = [];
      if (aSh && n0(p.shares) / m > 1.5 * aSh) r.push('Много репостов — люди пересылают друзьям, тема цепляет');
      if (aS && n0(p.saves) / m > 1.5 * aS) r.push('Много сохранений — полезный контент, к нему возвращаются');
      if (aC && n0(p.comments) / m > 1.5 * aC) r.push('Много комментариев — вызывает обсуждение');
      if (p.avg_watch_ms && p.avg_watch_ms > 6000) r.push('Долго смотрят — в среднем ' + (p.avg_watch_ms / 1000).toFixed(1) + ' с');
      if (!r.length) r.push('Рекомендации Instagram подхватили видео — смотрите первые 3 секунды и обложку');
      return r;
    }
    var h = '<div class="small muted" style="margin:0 2px 10px">Обычный уровень: <b>' + big(ps._median) + '</b> просмотров (медиана последних 30 публикаций). Залетевшая — от ×2 и не меньше 1000.</div>';
    if (growing.length) h += U.card('<div class="list">' + growing.map(function (p) { return '<div class="it click" data-p="' + ps.indexOf(p) + '"><div class="m"><b>' + esc(hook(p).slice(0, 70)) + '</b><div class="small muted">' + HR.fmt.dt(p.posted_at) + ' · всего ' + big(p.views) + '</div></div><span class="badge ok">+' + big(p._g) + ' за сутки</span></div>'; }).join('') + '</div>', { title: 'Растут прямо сейчас' });
    h += vir.length ? vir.map(function (p) {
      return '<div class="card"><div class="row" style="gap:14px;align-items:flex-start;flex-wrap:wrap"><div style="width:180px;flex:0 0 auto" class="click" data-p="' + ps.indexOf(p) + '">' + thumb(p, 240) + '</div><div style="flex:1;min-width:220px">' +
        '<div class="small muted">' + HR.fmt.dt(p.posted_at) + ' · ' + esc(KIND[p.kind] || '') + '</div><h3 style="margin:4px 0 8px">' + esc(hook(p).slice(0, 120)) + '</h3>' +
        '<div class="row wrap" style="gap:8px"><span class="badge bad">×' + p._x.toFixed(1) + ' от обычного</span><span class="badge">' + big(p.views) + ' просмотров</span><span class="badge">' + big(p.shares) + ' репостов</span><span class="badge">' + big(p.saves) + ' сохранений</span><span class="badge">' + big(p.comments) + ' комм.</span></div>' +
        '<div class="mt small"><b>Почему сработало</b><ul style="margin:6px 0 0 18px;padding:0">' + why(p).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>' +
        '<div class="row wrap mt"><a class="btn sm" target="_blank" rel="noopener" href="' + esc(p.permalink || '#') + '">Открыть</a>' + (MK.lead() ? '<button class="btn sm primary" data-t="' + ps.indexOf(p) + '">Снять похожее</button>' : '') + '</div></div></div></div>';
    }).join('') : U.card(U.empty('Залетевших публикаций пока нет', 'Как только видео наберёт в 2 раза больше обычного, оно появится здесь, а руководителю придёт уведомление.'));
    el.innerHTML = h;
    el.querySelectorAll('[data-p]').forEach(function (d) { d.onclick = function () { postSheet(ps[+d.dataset.p]); }; });
    el.querySelectorAll('[data-t]').forEach(function (b) { b.onclick = function () { var p = ps[+b.dataset.t]; taskForm({ title: 'Снять похожее: ' + hook(p).slice(0, 60), kind: 'reels', post_id: p.id, description: 'Образец: ' + (p.permalink || '') + '\nПочему сработало: ' + why(p).join('; ') }); }; });
  });

  /* =================== ОТЗЫВЫ =================== */
  page('mk-comments', 'Отзывы и комментарии', 'Негатив, вопросы покупателей и благодарности из Instagram', async function (el, ctx, act) {
    var acc = await MK.account();
    syncBtn(act);
    if (!acc) { el.innerHTML = notConnected(); return; }
    var st = { f: ctx.query.f || 'open' };
    var cq = await HR.db.from('mk_comments').select('*').eq('from_owner', false).is('parent_id', null).order('ts', { ascending: false }).limit(600);
    var cs = cq.data || [];
    var pq = await HR.db.from('mk_posts').select('id,caption,thumb,permalink');
    var pm = {}; (pq.data || []).forEach(function (p) { pm[p.id] = p; });
    var dir = await HR.dir(), who = function (id) { var p = dir.find(function (x) { return x.id === id; }); return p ? HR.name(p) : ''; };
    var m30 = cs.filter(function (c) { return (Date.now() - Date.parse(c.ts)) / 864e5 <= 30; });
    el.innerHTML = '<div class="grid g2"><div class="card"><h3>Тональность за 30 дней</h3><div id="kD"></div></div><div class="card"><h3>Что важно</h3><div class="list small">' +
      '<div class="it"><div class="m"><b>Негатив</b><div class="muted">Ответить в течение часа, решить вопрос в директе</div></div>' + U.badge(cs.filter(function (c) { return c.sentiment === 'negative' && !c.handled_at && !c.answered; }).length + ' открыто', 'bad') + '</div>' +
      '<div class="it"><div class="m"><b>Вопросы</b><div class="muted">Цена, доставка, размеры — это готовые покупатели, передайте в продажи</div></div>' + U.badge(cs.filter(function (c) { return c.sentiment === 'question' && !c.handled_at && !c.answered; }).length + ' открыто', 'info') + '</div>' +
      '<div class="it"><div class="m"><b>Позитив</b><div class="muted">Можно использовать как отзыв в Stories</div></div>' + U.badge(m30.filter(function (c) { return c.sentiment === 'positive'; }).length + ' за 30 дней', 'ok') + '</div></div></div></div>' +
      '<div class="card"><div class="row wrap">' + U.seg('f', [{ v: 'open', l: 'Без ответа' }, { v: 'negative', l: 'Негатив' }, { v: 'question', l: 'Вопросы' }, { v: 'positive', l: 'Позитив' }, { v: 'all', l: 'Все' }], st.f) + '</div><div class="list mt" id="kL"></div></div>';
    U.chart.donut(el.querySelector('#kD'), { center: m30.length, items: [['positive', '#2E7D50'], ['question', '#3A6EA5'], ['negative', '#B5402F'], ['neutral', '#8C7F74']].map(function (x) { return { label: SENT[x[0]][0], value: m30.filter(function (c) { return c.sentiment === x[0]; }).length, color: x[1] }; }) });
    function draw() {
      var list = cs.filter(function (c) { var op = !c.handled_at && !c.answered; return st.f === 'all' ? true : st.f === 'open' ? op : c.sentiment === st.f; }).slice(0, 200);
      el.querySelector('#kL').innerHTML = list.length ? list.map(function (c) {
        var p = pm[c.post_id] || {}, s = SENT[c.sentiment] || SENT.neutral;
        return '<div class="it" style="align-items:flex-start"><div style="width:44px;height:44px;border-radius:8px;flex:0 0 auto;background:var(--soft) center/cover' + (p.thumb ? ' url(\'' + esc(p.thumb) + '\')' : '') + '"></div><div class="m"><b>@' + esc(c.username || '') + '</b> <span class="small muted">' + HR.fmt.dt(c.ts) + '</span>' +
          '<div style="white-space:pre-wrap;margin:3px 0">' + esc(c.text || '') + '</div><div class="row wrap" style="gap:6px">' + U.badge(s[0], s[1]) +
          (c.answered ? U.badge('Есть ответ', 'ok') : '') + (c.handled_at ? U.badge('Обработал(а) ' + who(c.handled_by), 'ok') : '') + (c.note ? '<span class="small muted">' + esc(c.note) + '</span>' : '') + '</div></div>' +
          '<div class="row" style="gap:6px;flex:0 0 auto"><a class="btn sm" target="_blank" rel="noopener" href="' + esc(p.permalink || '#') + '">Пост</a>' + (!c.handled_at ? '<button class="btn sm primary" data-h="' + esc(c.id) + '">Обработано</button>' : '') + '<button class="btn sm" data-s="' + esc(c.id) + '">' + HR.icon('edit', 14) + '</button></div></div>';
      }).join('') : U.empty('Здесь пусто', st.f === 'open' ? 'На все комментарии есть ответ.' : '');
      el.querySelectorAll('[data-h]').forEach(function (b) { b.onclick = async function () {
        var note = await U.prompt('Как обработали?', 'Например: ответили в директ, передали в продажи', 'Ответили');
        if (note == null) return;
        var r = await HR.db.from('mk_comments').update({ handled_by: HR.uid, handled_at: new Date().toISOString(), note: note }).eq('id', b.dataset.h);
        if (r.error) return U.toast(r.error.message, 'bad');
        var c = cs.find(function (x) { return x.id === b.dataset.h; }); c.handled_by = HR.uid; c.handled_at = new Date().toISOString(); c.note = note; draw();
      }; });
      el.querySelectorAll('[data-s]').forEach(function (b) { b.onclick = async function () {
        var c = cs.find(function (x) { return x.id === b.dataset.s; });
        var v = await U.form({ title: 'Тип отзыва', fields: [{ name: 's', label: 'Тональность', type: 'select', value: c.sentiment, options: Object.keys(SENT).map(function (k) { return { v: k, l: SENT[k][0] }; }) }, { name: 'n', label: 'Заметка', value: c.note || '' }] });
        if (!v) return;
        var r = await HR.db.from('mk_comments').update({ sentiment: v.s, note: v.n || null }).eq('id', c.id);
        if (r.error) return U.toast(r.error.message, 'bad');
        c.sentiment = v.s; c.note = v.n; draw();
      }; });
    }
    U.bindSeg(el, 'f', function (v) { st.f = v; draw(); });
    draw();
  });

  /* =================== ЗАДАЧИ =================== */
  async function taskForm(t) {
    t = t || {};
    var team = await MK.team();
    var v = await U.form({ title: t.id ? 'Задача' : 'Новая задача', fields: [
      { name: 'title', label: 'Что сделать', value: t.title || '', required: true },
      { name: 'description', label: 'Подробности', type: 'textarea', value: t.description || '' },
      { name: 'kind', label: 'Тип', type: 'select', value: t.kind || 'reels', options: Object.keys(TK).map(function (k) { return { v: k, l: TK[k] }; }) },
      { name: 'assignee', label: 'Исполнитель', type: 'select', value: t.assignee || '', options: [{ v: '', l: '— не назначен —' }].concat(team.map(function (p) { return { v: p.id, l: HR.name(p) }; })) },
      { name: 'priority', label: 'Приоритет', type: 'select', value: t.priority || 'normal', options: [{ v: 'high', l: 'Высокий' }, { v: 'normal', l: 'Обычный' }, { v: 'low', l: 'Низкий' }] },
      { name: 'due', label: 'Срок', type: 'date', value: t.due || HR.addDays(HR.today(), 2) },
      { name: 'publish_at', label: 'Дата публикации (для контент-плана)', type: 'date', value: t.publish_at || '' }] });
    if (!v) return;
    var row = { title: v.title, description: v.description || null, kind: v.kind, assignee: v.assignee || null, priority: v.priority, due: v.due || null, publish_at: v.publish_at || null };
    var r = t.id ? await HR.db.from('mk_tasks').update(row).eq('id', t.id) : await HR.db.from('mk_tasks').insert(Object.assign(row, { created_by: HR.uid, post_id: t.post_id || null }));
    if (r.error) return U.toast(r.error.message, 'bad');
    U.toast(t.id ? 'Сохранено' : 'Задача создана', 'ok');
    if (location.hash.indexOf('#/mk-tasks') === 0 || location.hash.indexOf('#/mk-plan') === 0) HR.refresh(); else HR.go('#/mk-tasks');
  }
  MK.taskForm = taskForm;
  async function taskSheet(t, dir, reload) {
    var cq = await HR.db.from('mk_task_comments').select('*').eq('task_id', t.id).order('created_at');
    var name = function (id) { var p = dir.find(function (x) { return x.id === id; }); return p ? HR.name(p) : '—'; };
    var mine = t.assignee === HR.uid, can = MK.lead() || mine;
    var s = U.sheet('<h2>' + esc(t.title) + '</h2><div class="row wrap" style="gap:6px">' + U.badge(TK[t.kind] || t.kind) + U.badge(TS[t.status], t.status === 'done' ? 'ok' : t.status === 'review' ? 'info' : '') + (t.priority === 'high' ? U.badge('Высокий', 'bad') : '') + '</div>' +
      '<p class="small" style="white-space:pre-wrap">' + esc(t.description || '') + '</p><div class="small muted">Исполнитель: <b>' + esc(name(t.assignee)) + '</b> · срок ' + HR.fmt.date(t.due) + (t.publish_at ? ' · публикация ' + HR.fmt.date(t.publish_at) : '') + '</div>' +
      (can ? '<div class="row wrap mt" style="gap:6px">' + Object.keys(TS).map(function (k) { return '<button class="btn sm ' + (t.status === k ? 'primary' : '') + '" data-st="' + k + '">' + TS[k] + '</button>'; }).join('') + '</div>' +
        '<label class="field mt"><span>Ссылка на результат</span><input class="inp" id="kRes" value="' + esc(t.result_url || '') + '" placeholder="https://instagram.com/…"></label>' : (t.result_url ? '<a class="small" target="_blank" href="' + esc(t.result_url) + '">Результат</a>' : '')) +
      '<h3 class="mt">Комментарии</h3><div class="list small">' + ((cq.data || []).map(function (c) { return '<div class="it"><div class="m"><b>' + esc(name(c.author)) + '</b> <span class="muted">' + HR.fmt.dt(c.created_at) + '</span><div style="white-space:pre-wrap">' + esc(c.body) + '</div></div></div>'; }).join('') || '<div class="muted">Пока нет</div>') + '</div>' +
      '<div class="row mt"><input class="inp" id="kCm" placeholder="Написать комментарий"><button class="btn" id="kCs">Отправить</button></div>' +
      '<div class="acts">' + (MK.lead() ? '<button class="btn danger" data-del>Удалить</button><button class="btn" data-ed>Изменить</button>' : '') + '<button class="btn primary" data-c>Готово</button></div>');
    var save = async function (patch) { var r = await HR.db.from('mk_tasks').update(patch).eq('id', t.id); if (r.error) { U.toast(r.error.message, 'bad'); return false; } Object.assign(t, patch); return true; };
    s.el.querySelectorAll('[data-st]').forEach(function (b) { b.onclick = async function () { if (await save({ status: b.dataset.st })) { s.close(); reload(); } }; });
    s.el.querySelector('[data-c]').onclick = async function () { var ri = s.el.querySelector('#kRes'); if (ri && ri.value !== (t.result_url || '')) await save({ result_url: ri.value || null }); s.close(); reload(); };
    s.el.querySelector('#kCs').onclick = async function () { var i = s.el.querySelector('#kCm'); if (!i.value.trim()) return; var r = await HR.db.from('mk_task_comments').insert({ task_id: t.id, author: HR.uid, body: i.value.trim() }); if (r.error) return U.toast(r.error.message, 'bad'); if (t.assignee && t.assignee !== HR.uid) HR.db.from('hr_notifications').insert({ user_id: t.assignee, category: 'task', title: 'Комментарий к задаче', body: t.title + ': ' + i.value.trim().slice(0, 80), link: '#/mk-tasks' }).then(function () {}); s.close(); taskSheet(t, dir, reload); };
    var d = s.el.querySelector('[data-del]'); if (d) d.onclick = async function () { if (!(await U.confirm('Удалить задачу «' + t.title + '»?', { danger: true }))) return; var r = await HR.db.from('mk_tasks').delete().eq('id', t.id); if (r.error) return U.toast(r.error.message, 'bad'); s.close(); reload(); };
    var e = s.el.querySelector('[data-ed]'); if (e) e.onclick = function () { s.close(); taskForm(t); };
  }
  page('mk-tasks', 'Задачи маркетинга', 'Съёмки, Reels, Stories, блогеры, реклама', async function (el, ctx, act) {
    if (MK.lead()) { act.innerHTML = '<button class="btn primary sm" id="kNew">' + HR.icon('plus', 16) + ' Новая задача</button>'; act.querySelector('#kNew').onclick = function () { taskForm(); }; }
    var st = { who: MK.lead() ? 'all' : 'mine' };
    var dir = await HR.dir();
    var r = await HR.db.from('mk_tasks').select('*').or('status.neq.done,done_at.gte.' + HR.addDays(HR.today(), -14)).order('due', { ascending: true, nullsFirst: false });
    var tasks = r.data || [], today = HR.today();
    var name = function (id) { var p = dir.find(function (x) { return x.id === id; }); return p ? HR.name(p) : 'Не назначен'; };
    el.innerHTML = '<div class="card"><div class="row wrap">' + U.seg('who', [{ v: 'mine', l: 'Мои' }, { v: 'all', l: 'Все' }], st.who) + '<span class="small muted" id="kTs"></span></div></div><div class="grid g4" id="kK"></div>';
    function draw() {
      var list = tasks.filter(function (t) { return st.who === 'all' || t.assignee === HR.uid; });
      el.querySelector('#kTs').textContent = list.filter(function (t) { return t.status !== 'done'; }).length + ' в работе · ' + list.filter(function (t) { return t.status !== 'done' && t.due && t.due < today; }).length + ' просрочено';
      el.querySelector('#kK').innerHTML = Object.keys(TS).map(function (k) {
        var col = list.filter(function (t) { return t.status === k; });
        return '<div class="card" style="padding:12px;background:var(--s2)"><h3>' + TS[k] + ' <span class="muted">' + col.length + '</span></h3>' + (col.map(function (t) {
          var late = t.status !== 'done' && t.due && t.due < today;
          return '<div class="card click" data-t="' + t.id + '" style="padding:10px;margin:8px 0 0"><b class="small">' + esc(t.title) + '</b><div class="row wrap" style="gap:4px;margin-top:6px">' + U.badge(TK[t.kind] || t.kind) + (t.priority === 'high' ? U.badge('Срочно', 'bad') : '') + (late ? U.badge('Просрочено', 'bad') : '') + '</div><div class="small muted" style="margin-top:6px">' + esc(name(t.assignee)) + (t.due ? ' · до ' + HR.fmt.date(t.due) : '') + '</div></div>';
        }).join('') || '<div class="small muted" style="padding:8px 0">Пусто</div>') + '</div>';
      }).join('');
      el.querySelectorAll('[data-t]').forEach(function (d) { d.onclick = function () { taskSheet(tasks.find(function (t) { return t.id === d.dataset.t; }), dir, function () { HR.refresh(); }); }; });
    }
    U.bindSeg(el, 'who', function (v) { st.who = v; draw(); });
    draw();
  });

  /* =================== КОНТЕНТ-ПЛАН =================== */
  page('mk-plan', 'Контент-план', 'План публикаций по дням и что вышло на самом деле', async function (el, ctx, act) {
    if (MK.lead()) { act.innerHTML = '<button class="btn primary sm" id="kNew">' + HR.icon('plus', 16) + ' Запланировать</button>'; act.querySelector('#kNew').onclick = function () { taskForm({ publish_at: HR.today() }); }; }
    var ym = ctx.query.m || HR.ym(), rg = HR.monthRange(ym);
    var tq = await HR.db.from('mk_tasks').select('*').or('publish_at.gte.' + rg.from + ',due.gte.' + rg.from).limit(500);
    var tasks = (tq.data || []).filter(function (t) { var d = t.publish_at || t.due; return d && d >= rg.from && d <= rg.to; });
    var pq = await HR.db.from('mk_posts').select('id,kind,caption,posted_at,views,reach,thumb,permalink').gte('posted_at', rg.from).lte('posted_at', rg.to + 'T23:59:59Z');
    var posts = pq.data || [], dir = await HR.dir();
    var day = function (iso) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(iso)); };
    var prev = HR.addDays(rg.from, -1).slice(0, 7), next = HR.addDays(rg.to, 1).slice(0, 7);
    var title = new Date(rg.from + 'T12:00:00Z').toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
    var h = '<div class="card row" style="justify-content:space-between"><a class="btn sm" href="#/mk-plan?m=' + prev + '">‹</a><b style="text-transform:capitalize">' + title + '</b><a class="btn sm" href="#/mk-plan?m=' + next + '">›</a></div>';
    h += '<div class="small muted" style="margin:0 2px 8px">Задачи с датой публикации — по плану. Значок «Вышло» — реальные публикации из Instagram.</div><div class="card" style="padding:8px;overflow-x:auto"><div style="display:grid;grid-template-columns:repeat(7,minmax(92px,1fr));gap:6px;min-width:660px">';
    h += ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(function (d) { return '<div class="small muted tc">' + d + '</div>'; }).join('');
    for (var i = 1; i < HR.weekday(rg.from); i++) h += '<div></div>';
    for (var d = rg.from; d <= rg.to; d = HR.addDays(d, 1)) {
      var dt = tasks.filter(function (t) { return (t.publish_at || t.due) === d; }), dp = posts.filter(function (p) { return day(p.posted_at) === d; });
      h += '<div style="min-height:86px;border:1px solid var(--line);border-radius:10px;padding:6px;' + (d === HR.today() ? 'border-color:var(--b);' : '') + '" ' + (MK.lead() ? 'class="click" data-day="' + d + '"' : '') + '><div class="small"><b>' + (+d.slice(8)) + '</b></div>' +
        dt.map(function (t) { return '<div data-t="' + t.id + '" class="small click" style="margin-top:4px;padding:3px 5px;border-radius:6px;background:' + (t.status === 'done' ? 'var(--okS)' : 'var(--soft)') + '">' + esc(TK[t.kind] || '') + ': ' + esc(t.title.slice(0, 28)) + '</div>'; }).join('') +
        dp.map(function (p) { return '<a target="_blank" rel="noopener" href="' + esc(p.permalink || '#') + '" class="small" style="display:block;margin-top:4px;padding:3px 5px;border-radius:6px;background:var(--infoS)">Вышло: ' + esc(KIND[p.kind] || '') + ' · ' + big(p.views || p.reach) + '</a>'; }).join('') + '</div>';
    }
    h += '</div></div>';
    var planned = tasks.filter(function (t) { return t.publish_at; }).length;
    h += '<div class="grid g3">' + U.stat('Запланировано публикаций', planned) + U.stat('Вышло на самом деле', posts.length) + U.stat('Выполнено задач', tasks.filter(function (t) { return t.status === 'done'; }).length + ' из ' + tasks.length) + '</div>';
    el.innerHTML = h;
    el.querySelectorAll('[data-t]').forEach(function (x) { x.onclick = function (e) { e.stopPropagation(); taskSheet(tasks.find(function (t) { return t.id === x.dataset.t; }), dir, function () { HR.refresh(); }); }; });
    el.querySelectorAll('[data-day]').forEach(function (x) { x.onclick = function (e) { if (e.target.closest('a,[data-t]')) return; taskForm({ publish_at: x.dataset.day, due: x.dataset.day }); }; });
  });

  /* =================== БЛОГЕРЫ =================== */
  page('mk-bloggers', 'Блогеры', 'Подарки и реклама у блогеров, результат каждого сотрудничества', async function (el, ctx, act) {
    act.innerHTML = '<button class="btn sm" id="kAddC">' + HR.icon('plus', 16) + ' Сотрудничество</button>' + (MK.lead() ? '<button class="btn primary sm" id="kAddB">' + HR.icon('plus', 16) + ' Блогер</button>' : '');
    var bq = await HR.db.from('mk_bloggers').select('*').order('name'), cq = await HR.db.from('mk_collabs').select('*').order('day', { ascending: false });
    var bl = bq.data || [], cl = cq.data || [];
    var gq = await HR.db.rpc('mk_sales_gifts', { p_from: HR.addDays(HR.today(), -120), p_to: HR.today() });
    var gifts = gq.data || [], linked = cl.map(function (c) { return c.sale_op_id; });
    var bname = function (id) { var b = bl.find(function (x) { return x.id === id; }); return b ? b.name : '—'; };
    async function bloggerForm(b) {
      b = b || {};
      var v = await U.form({ title: b.id ? 'Блогер' : 'Новый блогер', fields: [{ name: 'name', label: 'Имя', value: b.name || '', required: true }, { name: 'instagram', label: 'Instagram (@ник)', value: b.instagram || '' }, { name: 'followers', label: 'Подписчиков', type: 'number', value: b.followers || '' }, { name: 'phone', label: 'Телефон', value: b.phone || '' }, { name: 'city', label: 'Город', value: b.city || '' }, { name: 'price', label: 'Цена рекламы, $', type: 'number', value: b.price || '' }, { name: 'rating', label: 'Оценка 1–5', type: 'number', value: b.rating || '', min: 1 }, { name: 'notes', label: 'Заметки', type: 'textarea', value: b.notes || '' }] });
      if (!v) return null;
      var row = { name: v.name, instagram: (v.instagram || '').replace(/^@/, '') || null, followers: v.followers ? +v.followers : null, phone: v.phone || null, city: v.city || null, price: v.price ? +v.price : null, rating: v.rating ? Math.max(1, Math.min(5, +v.rating)) : null, notes: v.notes || null };
      var r = b.id ? await HR.db.from('mk_bloggers').update(row).eq('id', b.id).select().single() : await HR.db.from('mk_bloggers').insert(row).select().single();
      if (r.error) { U.toast(r.error.message, 'bad'); return null; }
      return r.data;
    }
    async function collabForm(c) {
      c = c || {};
      var v = await U.form({ title: 'Сотрудничество', fields: [{ name: 'blogger_id', label: 'Блогер', type: 'select', value: c.blogger_id || '', required: true, options: [{ v: '', l: '— выберите —' }].concat(bl.map(function (b) { return { v: b.id, l: b.name + (b.instagram ? ' (@' + b.instagram + ')' : '') }; })) },
        { name: 'kind', label: 'Формат', type: 'select', value: c.kind || 'gift', options: [{ v: 'gift', l: 'Подарок' }, { v: 'paid', l: 'Платная реклама' }, { v: 'barter', l: 'Бартер' }] },
        { name: 'day', label: 'Дата', type: 'date', value: c.day || HR.today() }, { name: 'gift', label: 'Что подарили / условия', value: c.gift || '' }, { name: 'cost', label: 'Стоимость, $', type: 'number', value: c.cost || '' },
        { name: 'status', label: 'Статус', type: 'select', value: c.status || 'planned', options: [{ v: 'planned', l: 'Запланировано' }, { v: 'sent', l: 'Отправлено' }, { v: 'posted', l: 'Вышла публикация' }, { v: 'cancelled', l: 'Отменено' }] },
        { name: 'post_url', label: 'Ссылка на публикацию', value: c.post_url || '' }, { name: 'views', label: 'Просмотров', type: 'number', value: c.views || '' }, { name: 'new_followers', label: 'Новых подписчиков', type: 'number', value: c.new_followers || '' }, { name: 'leads', label: 'Заявок / продаж', type: 'number', value: c.leads || '' }, { name: 'notes', label: 'Заметки', type: 'textarea', value: c.notes || '' }] });
      if (!v) return;
      var row = { blogger_id: v.blogger_id, kind: v.kind, day: v.day, gift: v.gift || null, cost: v.cost ? +v.cost : null, status: v.status, post_url: v.post_url || null, views: v.views ? +v.views : null, new_followers: v.new_followers ? +v.new_followers : null, leads: v.leads ? +v.leads : null, notes: v.notes || null, sale_op_id: c.sale_op_id || null };
      var r = c.id ? await HR.db.from('mk_collabs').update(row).eq('id', c.id) : await HR.db.from('mk_collabs').insert(Object.assign(row, { created_by: HR.uid }));
      if (r.error) return U.toast(r.error.message, 'bad');
      U.toast('Сохранено', 'ok'); HR.refresh();
    }
    var nb = act.querySelector('#kAddB'); if (nb) nb.onclick = async function () { if (await bloggerForm()) HR.refresh(); };
    act.querySelector('#kAddC').onclick = function () { if (!bl.length) return U.toast('Сначала добавьте блогера', 'bad'); collabForm(); };
    var cost = cl.filter(function (c) { return c.status !== 'cancelled'; }).reduce(function (a, c) { return a + n0(c.cost); }, 0);
    var h = '<div class="grid g4">' + U.stat('Блогеров', bl.length) + U.stat('Сотрудничеств', cl.length, cl.filter(function (c) { return c.status === 'posted'; }).length + ' вышло') + U.stat('Затраты', HR.fmt.money(cost)) + U.stat('Заявок от блогеров', cl.reduce(function (a, c) { return a + n0(c.leads); }, 0)) + '</div>';
    var open = gifts.filter(function (g) { return linked.indexOf(g.op_id) < 0; });
    if (gifts.length) h += U.card('<div class="small muted" style="margin-bottom:8px">Отчёты из Telegram с «Sotuvchi: Marketing hadya». Привяжите подарок к блогеру, чтобы видеть результат.</div><div class="list">' + gifts.map(function (g) {
      var done = linked.indexOf(g.op_id) >= 0;
      return '<div class="it"><div class="m"><b>' + esc(g.client || 'Без имени') + '</b> <span class="small muted">' + HR.fmt.date(g.day) + '</span><div class="small muted">' + esc(g.product || '') + '</div></div>' + (done ? U.badge('Привязан', 'ok') : '<button class="btn sm primary" data-g="' + g.op_id + '">Привязать к блогеру</button>') + '</div>';
    }).join('') + '</div>', { title: 'Подарки из отчётов продаж', right: open.length ? U.badge(open.length + ' не привязано', 'warn') : '' });
    h += U.card(bl.length ? '<div id="kBT"></div>' : U.empty('Блогеров пока нет', 'Добавьте блогеров, с которыми работаете.'), { title: 'Блогеры' });
    h += U.card(cl.length ? '<div id="kCT"></div>' : U.empty('Сотрудничеств пока нет', ''), { title: 'Сотрудничества' });
    el.innerHTML = h;
    if (bl.length) U.table(el.querySelector('#kBT'), { rows: bl, search: true, onRow: async function (b) { if (MK.lead() && await bloggerForm(b)) HR.refresh(); }, columns: [
      { label: 'Имя', key: 'name', render: function (b) { return '<b>' + esc(b.name) + '</b>' + (b.instagram ? '<div class="small"><a target="_blank" rel="noopener" href="https://instagram.com/' + esc(b.instagram) + '">@' + esc(b.instagram) + '</a></div>' : ''); } },
      { label: 'Подписчики', key: 'followers', render: function (b) { return big(b.followers); } },
      { label: 'Сотрудничеств', sort: function (b) { return cl.filter(function (c) { return c.blogger_id === b.id; }).length; }, render: function (b) { return cl.filter(function (c) { return c.blogger_id === b.id; }).length; } },
      { label: 'Затраты', sort: function (b) { return cl.filter(function (c) { return c.blogger_id === b.id; }).reduce(function (a, c) { return a + n0(c.cost); }, 0); }, render: function (b) { return HR.fmt.money(cl.filter(function (c) { return c.blogger_id === b.id; }).reduce(function (a, c) { return a + n0(c.cost); }, 0)); } },
      { label: 'Заявки', sort: function (b) { return cl.filter(function (c) { return c.blogger_id === b.id; }).reduce(function (a, c) { return a + n0(c.leads); }, 0); }, render: function (b) { return cl.filter(function (c) { return c.blogger_id === b.id; }).reduce(function (a, c) { return a + n0(c.leads); }, 0); } },
      { label: 'Оценка', key: 'rating', render: function (b) { return b.rating ? b.rating + ' / 5' : '—'; } }] });
    if (cl.length) U.table(el.querySelector('#kCT'), { rows: cl, exportName: 'blogers-' + HR.today(), onRow: function (c) { collabForm(c); }, columns: [
      { label: 'Дата', key: 'day', render: function (c) { return HR.fmt.date(c.day); } },
      { label: 'Блогер', sort: function (c) { return bname(c.blogger_id); }, render: function (c) { return esc(bname(c.blogger_id)); } },
      { label: 'Формат', key: 'kind', render: function (c) { return { gift: 'Подарок', paid: 'Платная', barter: 'Бартер' }[c.kind]; } },
      { label: 'Что', key: 'gift' },
      { label: 'Стоимость', key: 'cost', render: function (c) { return c.cost ? HR.fmt.money(c.cost) : '—'; } },
      { label: 'Статус', key: 'status', render: function (c) { return U.badge({ planned: 'Запланировано', sent: 'Отправлено', posted: 'Вышло', cancelled: 'Отменено' }[c.status], c.status === 'posted' ? 'ok' : c.status === 'cancelled' ? 'bad' : ''); } },
      { label: 'Просмотры', key: 'views', render: function (c) { return c.views ? big(c.views) : '—'; } },
      { label: 'Заявки', key: 'leads', render: function (c) { return c.leads || '—'; } }] });
    el.querySelectorAll('[data-g]').forEach(function (b) { b.onclick = async function () {
      var g = gifts.find(function (x) { return x.op_id === b.dataset.g; });
      var bid = await U.form({ title: 'Подарок: ' + (g.client || ''), intro: esc(g.product || ''), fields: [{ name: 'b', label: 'Блогер', type: 'select', value: '', options: [{ v: '__new', l: '+ Новый блогер «' + (g.client || '') + '»' }].concat(bl.map(function (x) { return { v: x.id, l: x.name }; })) }] });
      if (!bid) return;
      var id = bid.b;
      if (id === '__new') { var r0 = await HR.db.from('mk_bloggers').insert({ name: g.client || 'Блогер', phone: g.phone || null }).select().single(); if (r0.error) return U.toast(r0.error.message, 'bad'); id = r0.data.id; }
      var r = await HR.db.from('mk_collabs').insert({ blogger_id: id, kind: 'gift', day: g.day, gift: g.product, sale_op_id: g.op_id, status: 'sent', created_by: HR.uid });
      if (r.error) return U.toast(r.error.message, 'bad');
      U.toast('Привязано', 'ok'); HR.refresh();
    }; });
  });

  /* =================== НАСТРОЙКИ =================== */
  page('mk-settings', 'Настройки маркетинга', 'Подключение Instagram и команда отдела', async function (el) {
    var acc = await MK.account(), con = (await HR.db.rpc('mk_connected')).data === true;
    var dir = await HR.dir(), mq = await HR.db.from('mk_members').select('*').order('created_at');
    var mem = (mq.data || []).filter(function (m) { return m.active; });
    var h = '';
    if (MK.role === 'ceo') {
      h += U.card('<div class="row wrap" style="gap:8px;margin-bottom:10px">' + (con ? U.badge('Подключено', 'ok') : U.badge('Не подключено', 'warn')) + (acc ? '<b>@' + esc(acc.username || '') + '</b><span class="small muted">обновлено ' + (acc.last_sync_at ? HR.fmt.dt(acc.last_sync_at) : '—') + '</span>' : '') + '</div>' +
        (acc && acc.last_error ? '<div class="small" style="color:var(--bad);margin-bottom:8px">Последняя ошибка: ' + esc(acc.last_error) + '</div>' : '') +
        '<details' + (con ? '' : ' open') + '><summary class="small"><b>Как получить токен (один раз, ~10 минут)</b></summary><ol class="small" style="padding-left:18px;line-height:1.6">' +
        '<li>Instagram-аккаунт Alfajr должен быть <b>профессиональным</b> (Бизнес или Автор): Instagram → Настройки → Тип аккаунта.</li>' +
        '<li>Откройте <a target="_blank" rel="noopener" href="https://developers.facebook.com/apps">developers.facebook.com/apps</a> → «Создать приложение» → тип «Другое» → «Компания».</li>' +
        '<li>В приложении добавьте продукт <b>Instagram</b> → «API setup with Instagram login».</li>' +
        '<li>В блоке «Generate access tokens» нажмите «Add account», войдите в Instagram Alfajr, затем «Generate token» и скопируйте токен.</li>' +
        '<li>Вставьте токен ниже и нажмите «Подключить». Токен хранится только на сервере и продлевается автоматически.</li></ol></details>' +
        '<label class="field mt"><span>Токен доступа</span><input class="inp" id="kTok" placeholder="IGAA… или EAA…" autocomplete="off"></label>' +
        '<label class="field"><span>ID аккаунта Instagram (нужен только для токена Facebook, иначе оставьте пустым)</span><input class="inp" id="kAcc" placeholder="необязательно"></label>' +
        '<div class="row wrap"><button class="btn primary" id="kCon">Подключить</button>' + (con ? '<button class="btn" id="kTest">Проверить</button><button class="btn" id="kFull">Загрузить всё (до 300 публикаций)</button><button class="btn danger" id="kOff">Отключить</button>' : '') + '</div>' +
        '<div class="small muted mt">Данные обновляются автоматически каждые 2 часа: публикации, просмотры, комментарии. Можно обновить вручную кнопкой «Обновить из Instagram».</div>', { title: 'Instagram' });
    }
    h += U.card('<div class="list">' + (mem.map(function (m) { var p = dir.find(function (x) { return x.id === m.employee_id; }); return '<div class="it"><div class="m"><b>' + esc(HR.name(p)) + '</b><div class="small muted">' + esc(m.title || (p && p.position) || '') + '</div></div>' + U.badge(m.mk_role === 'lead' ? 'Руководитель' : 'Сотрудник', m.mk_role === 'lead' ? 'info' : '') + (MK.lead() ? '<button class="btn sm" data-rm="' + m.employee_id + '">Убрать</button>' : '') + '</div>'; }).join('') || U.empty('В отделе пока никого', 'Добавьте сотрудников маркетинга.')) + '</div>' +
      (MK.lead() ? '<button class="btn primary mt" id="kAddM">' + HR.icon('plus', 16) + ' Добавить сотрудника</button>' : '') + '<div class="small muted mt">CEO видит всё. Руководитель ставит задачи и ведёт блогеров. Сотрудник видит аналитику, свои задачи и отмечает отзывы обработанными.</div>', { title: 'Команда отдела' });
    el.innerHTML = h;
    var call = async function (action, extra) { var r = await HR.db.functions.invoke('mk-instagram', { body: Object.assign({ action: action }, extra || {}) }); var d = r.data || {}; if (r.error || !d.ok) throw new Error(d.error || (r.error && r.error.message) || 'Функция mk-instagram недоступна'); return d; };
    var b = el.querySelector('#kCon');
    if (b) b.onclick = async function () {
      var tok = el.querySelector('#kTok').value.trim(); if (!tok) return U.toast('Вставьте токен', 'bad');
      var r = await HR.db.rpc('mk_connect', { p_token: tok, p_api: tok.indexOf('EA') === 0 ? 'facebook' : 'instagram', p_account: el.querySelector('#kAcc').value.trim() || null });
      if (r.error) return U.toast(r.error.message, 'bad');
      el.querySelector('#kTok').value = '';
      try { var d = await call('test'); U.toast('Подключено: @' + d.account + ', ' + big(d.followers) + ' подписчиков', 'ok'); await HR.db.rpc('mk_schedule'); MK.sync(true); }
      catch (e) { U.toast('Токен сохранён, но Instagram ответил: ' + e.message, 'bad'); HR.refresh(); }
    };
    var t = el.querySelector('#kTest'); if (t) t.onclick = async function () { try { var d = await call('test'); U.toast('Работает: @' + d.account + ', ' + big(d.followers) + ' подписчиков', 'ok'); } catch (e) { U.toast(e.message, 'bad'); } };
    var f = el.querySelector('#kFull'); if (f) f.onclick = function () { MK.sync(true); };
    var o = el.querySelector('#kOff'); if (o) o.onclick = async function () { if (!(await U.confirm('Отключить Instagram? Собранная статистика останется.', { danger: true }))) return; var r = await HR.db.rpc('mk_disconnect'); if (r.error) return U.toast(r.error.message, 'bad'); HR.refresh(); };
    var a = el.querySelector('#kAddM'); if (a) a.onclick = async function () {
      var ids = mem.map(function (m) { return m.employee_id; });
      var cand = dir.filter(function (p) { return p.status === 'active' && p.role !== 'admin' && ids.indexOf(p.id) < 0; });
      var v = await U.form({ title: 'Добавить в маркетинг', fields: [{ name: 'e', label: 'Сотрудник', type: 'select', required: true, options: cand.map(function (p) { return { v: p.id, l: HR.name(p) + (p.position ? ' · ' + p.position : '') }; }) }, { name: 'r', label: 'Роль', type: 'select', value: 'member', options: [{ v: 'member', l: 'Сотрудник (SMM, мобилограф, дизайнер)' }, { v: 'lead', l: 'Руководитель маркетинга' }] }, { name: 't', label: 'Должность', placeholder: 'SMM, мобилограф…' }] });
      if (!v) return;
      var r = await HR.db.from('mk_members').upsert({ employee_id: v.e, mk_role: v.r, title: v.t || null, active: true });
      if (r.error) return U.toast(r.error.message, 'bad');
      HR.db.from('hr_notifications').insert({ user_id: v.e, category: 'system', title: 'Вы добавлены в отдел маркетинга', body: 'Откройте вкладку «Маркетинг» внизу экрана.', link: '#/mk-dashboard' }).then(function () {});
      HR.refresh();
    };
    el.querySelectorAll('[data-rm]').forEach(function (x) { x.onclick = async function () { var r = await HR.db.from('mk_members').update({ active: false }).eq('employee_id', x.dataset.rm); if (r.error) return U.toast(r.error.message, 'bad'); HR.refresh(); }; });
  });
})();
