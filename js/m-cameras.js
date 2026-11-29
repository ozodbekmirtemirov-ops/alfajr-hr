/* ALFAJR · HR — Office AI Monitoring (cameras). Admin only.
 * Architecture: browsers cannot play RTSP, so an office PC agent (agent/agent.py) reads the
 * cameras, runs limited object detection (person / phone, no face recognition) and writes
 * events + snapshots to Supabase. This page configures cameras and reviews events. */
(function () {
  'use strict';
  const T = (k, v) => HR.t(k, v);
  const esc = s => HR.ui.esc(s == null ? '' : String(s));
  const BUCKET = 'hr-snapshots';
  const ONLINE_MS = 2 * 60 * 1000;
  const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const TYPES = {
    motion: T('cam.t.motion', 'Движение'),
    presence: T('cam.t.presence', 'Присутствие в зоне'),
    absence: T('cam.t.absence', 'Отсутствие в рабочей зоне'),
    phone: T('cam.t.phone', 'Возможное использование телефона')
  };
  const TYPE_COLORS = { motion: '#8A6248', presence: '#4E8A5B', absence: '#C08A2E', phone: '#B2493C' };
  const STATUS = {
    pending: [T('cam.s.pending', 'Ожидает проверки'), 'warn'],
    confirmed: [T('cam.s.confirmed', 'Подтверждено'), 'ok'],
    dismissed: [T('cam.s.dismissed', 'Отклонено'), 'info']
  };
  let channel = null;

  // ---------- helpers ----------
  const online = c => c && c.status !== 'disabled' && c.last_seen && (Date.now() - new Date(c.last_seen).getTime()) < ONLINE_MS;
  function camBadge(c) {
    if (c.status === 'disabled') return HR.ui.badge(T('cam.disabled', 'Отключена'), '');
    return online(c) ? HR.ui.badge(T('cam.online', 'Онлайн'), 'ok') : HR.ui.badge(T('cam.offline', 'Офлайн'), 'bad');
  }
  const maskUrl = u => String(u || '').replace(/(\/\/[^:@/]+:)([^@]+)(@)/, '$1••••$3');
  const dayRange = d => { // Asia/Tashkent is UTC+5 without DST
    const from = new Date(d + 'T00:00:00+05:00');
    return { from: from.toISOString(), to: new Date(from.getTime() + 86400000).toISOString() };
  };
  const plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? f[2] : b > 1 && b < 5 ? f[1] : b === 1 ? f[0] : f[2]; };
  const dur = s => s == null ? '—' : s < 60 ? s + ' ' + T('cam.sec', 'сек') : HR.fmt.min(Math.round(s / 60));
  const tashHour = ts => Number(new Date(ts).toLocaleString('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', hour12: false })) % 24;
  const err = e => { if (e) HR.ui.toast(e.message || String(e), 'bad'); return !!e; };
  const camName = (cams, id) => { const c = cams.find(x => x.id === id); return c ? c.name : T('cam.deleted', 'Камера удалена'); };
  async function staff() {
    const d = await HR.dir();
    return (d || []).filter(p => p.role !== 'camera' && p.status !== 'disabled');
  }
  async function signed(path) {
    const { data, error } = await HR.db.storage.from(BUCKET).createSignedUrl(path, 300);
    if (error || !data) return null;
    return data.signedUrl;
  }
  async function viewSnapshot(path, entity, entityId) {
    const url = await signed(path);
    if (url) HR.audit('camera_view', entity, entityId, { path });
    return url;
  }
  async function loadCams() {
    const { data, error } = await HR.db.from('hr_camera_devices').select('*').order('slot', { ascending: true, nullsFirst: false });
    err(error);
    return data || [];
  }

  // ---------- daily aggregation ----------
  function summaries(cams, events) {
    const out = [];
    cams.forEach(c => {
      const evs = events.filter(e => e.camera_id === c.id);
      Object.keys(TYPES).forEach(t => {
        const list = evs.filter(e => e.type === t);
        if (!list.length) return;
        const n = list.length, pend = list.filter(e => e.status === 'pending').length;
        const total = list.reduce((s, e) => s + (e.duration_s || 0), 0);
        const what = {
          phone: plural(n, ['эпизод возможного использования телефона', 'отдельных эпизода возможного использования телефона', 'отдельных эпизодов возможного использования телефона']),
          absence: plural(n, ['эпизод отсутствия в рабочей зоне', 'эпизода отсутствия в рабочей зоне', 'эпизодов отсутствия в рабочей зоне']),
          motion: plural(n, ['эпизод движения вне рабочего времени', 'эпизода движения вне рабочего времени', 'эпизодов движения вне рабочего времени']),
          presence: plural(n, ['первое появление в зоне', 'первых появления в зонах', 'первых появлений в зонах'])
        }[t];
        let txt = 'Сегодня в ' + c.name + ' ' + plural(n, ['обнаружен', 'обнаружено', 'обнаружено']) + ' ' + n + ' ' + what + '.';
        if (total > 0) txt += ' Суммарная продолжительность — ' + dur(total) + '.';
        txt += pend ? ' ' + (pend === n ? 'События ожидают проверки.' : 'Ожидают проверки: ' + pend + '.') : ' Все события проверены.';
        out.push({ cam: c, type: t, text: txt, pend });
      });
    });
    return out;
  }
  function summaryCard(items) {
    const body = items.length
      ? '<div class="list">' + items.map(s => '<div class="it"><div class="m"><b>' + esc(TYPES[s.type]) + '</b><span>' + esc(s.text) + '</span></div>' + (s.pend ? HR.ui.badge(String(s.pend), 'warn') : HR.ui.badge(T('cam.ok', 'Проверено'), 'ok')) + '</div>').join('') + '</div>' +
        '<p class="muted small">' + T('cam.agg.note', 'Сводка не означает автоматического наказания. Каждое событие проверяет администратор.') + '</p>'
      : HR.ui.empty(T('cam.agg.empty', 'Сегодня событий нет'), T('cam.agg.emptyT', 'Сводка появится, когда агент зафиксирует события.'));
    return HR.ui.card(body, { title: HR.icon('sparkle') + ' ' + T('cam.agg', 'Сводка за сегодня') });
  }

  // ---------- timeline ----------
  function drawTimeline(el, events) {
    if (!events.length) { el.innerHTML = HR.ui.empty(T('cam.tl.empty', 'Нет активности за сегодня'), ''); return; }
    let lo = 8, hi = 20;
    events.forEach(e => { const h = tashHour(e.started_at); lo = Math.min(lo, h); hi = Math.max(hi, h); });
    const hours = []; for (let h = lo; h <= hi; h++) hours.push(h);
    const series = Object.keys(TYPES).map(t => ({
      name: TYPES[t], color: TYPE_COLORS[t],
      values: hours.map(h => events.filter(e => e.type === t && tashHour(e.started_at) === h).length)
    })).filter(s => s.values.some(v => v > 0));
    HR.ui.chart.bar(el, { labels: hours.map(h => String(h).padStart(2, '0') + ':00'), series, stacked: true, height: 200 });
  }

  // ---------- events list ----------
  async function renderEvents(box, cams, fixedCam) {
    const state = { cam: fixedCam || '', date: '', type: '', status: '' };
    box.innerHTML = '<div class="tbar">' +
      (fixedCam ? '' : '<select class="inp" data-f="cam"><option value="">' + T('cam.f.allcams', 'Все камеры') + '</option>' + cams.map(c => '<option value="' + c.id + '">' + esc(c.name) + '</option>').join('') + '</select>') +
      '<input class="inp" type="date" data-f="date">' +
      '<select class="inp" data-f="type"><option value="">' + T('cam.f.alltypes', 'Все типы') + '</option>' + Object.keys(TYPES).map(t => '<option value="' + t + '">' + esc(TYPES[t]) + '</option>').join('') + '</select>' +
      '<select class="inp" data-f="status"><option value="">' + T('cam.f.allst', 'Все статусы') + '</option>' + Object.keys(STATUS).map(s => '<option value="' + s + '">' + esc(STATUS[s][0]) + '</option>').join('') + '</select>' +
      '</div><div data-tbl>' + HR.ui.skeleton(3) + '</div>';
    const tbl = box.querySelector('[data-tbl]');
    const people = await staff();
    const pname = id => { const p = people.find(x => x.id === id); return p ? HR.name(p) : ''; };
    async function load() {
      tbl.innerHTML = HR.ui.skeleton(3);
      let q = HR.db.from('hr_camera_events').select('*').order('started_at', { ascending: false }).limit(500);
      if (state.cam) q = q.eq('camera_id', state.cam);
      if (state.type) q = q.eq('type', state.type);
      if (state.status) q = q.eq('status', state.status);
      if (state.date) { const r = dayRange(state.date); q = q.gte('started_at', r.from).lt('started_at', r.to); }
      const { data, error } = await q;
      if (err(error)) { tbl.innerHTML = ''; return; }
      HR.ui.table(tbl, {
        rows: data || [],
        search: r => [camName(cams, r.camera_id), TYPES[r.type], r.zone, pname(r.employee_id), r.ai_comment].join(' '),
        exportName: 'camera-events',
        empty: T('cam.ev.empty', 'Событий нет'),
        onRow: r => openEvent(r, cams, () => load()),
        columns: [
          { key: 'started_at', label: T('cam.c.time', 'Дата и время'), render: r => esc(HR.fmt.dt(r.started_at)), sort: r => r.started_at },
          ...(fixedCam ? [] : [{ key: 'camera_id', label: T('cam.c.cam', 'Камера'), render: r => esc(camName(cams, r.camera_id)), sort: r => camName(cams, r.camera_id) }]),
          { key: 'type', label: T('cam.c.type', 'Событие'), render: r => esc(TYPES[r.type] || r.type) },
          { key: 'duration_s', label: T('cam.c.dur', 'Длительность'), render: r => esc(dur(r.duration_s)), sort: r => r.duration_s || 0 },
          { key: 'zone', label: T('cam.c.zone', 'Зона / сотрудник'), render: r => esc([r.zone, pname(r.employee_id)].filter(Boolean).join(' · ') || '—') },
          { key: 'status', label: T('cam.c.status', 'Статус'), render: r => HR.ui.badge((STATUS[r.status] || [r.status])[0], (STATUS[r.status] || [])[1]) }
        ]
      });
    }
    box.querySelectorAll('[data-f]').forEach(i => i.addEventListener('change', () => { state[i.dataset.f] = i.value; load(); }));
    await load();
  }

  // ---------- event card ----------
  async function openEvent(ev, cams, onDone) {
    const people = await staff();
    const emp = people.find(p => p.id === ev.employee_id);
    const st = STATUS[ev.status] || [ev.status, ''];
    const rows = [
      [T('cam.c.cam', 'Камера'), camName(cams, ev.camera_id)],
      [T('cam.c.date', 'Дата'), HR.fmt.date(ev.started_at)],
      [T('cam.c.t', 'Время'), HR.fmt.time(ev.started_at)],
      [T('cam.c.type', 'Событие'), TYPES[ev.type] || ev.type],
      [T('cam.c.dur', 'Длительность'), ev.duration_s != null ? dur(ev.duration_s) : T('cam.notmeasured', 'не измерена')],
      [T('cam.c.zonen', 'Зона'), ev.zone || '—'],
      [T('cam.c.emp', 'Сотрудник (по настройке зоны)'), emp ? HR.name(emp) : '—'],
      [T('cam.c.exp', 'Хранится до'), ev.expires_at ? HR.fmt.date(ev.expires_at) : '—']
    ];
    const { data: revs } = await HR.db.from('hr_camera_event_reviews').select('*').eq('event_id', ev.id).order('created_at');
    const sh = HR.ui.sheet(
      '<h2>' + esc(TYPES[ev.type] || ev.type) + ' ' + HR.ui.badge(st[0], st[1]) + '</h2>' +
      '<div class="list">' + rows.map(r => '<div class="it"><div class="m"><span>' + esc(r[0]) + '</span><b>' + esc(r[1]) + '</b></div></div>').join('') + '</div>' +
      (ev.ai_comment ? HR.ui.card('<p class="small" style="margin:0">' + esc(ev.ai_comment) + '</p><p class="muted small" style="margin:6px 0 0">' + T('cam.ai.note', 'Комментарий основан только на наблюдаемом факте (объект «человек»/«телефон» в зоне). Личность не распознаётся.') + '</p>', { title: HR.icon('sparkle') + ' ' + T('cam.ai', 'Комментарий AI') }) : '') +
      '<div class="mt" data-snap>' + (ev.snapshot_path
        ? '<button class="btn block" data-act="snap">' + HR.icon('eye') + ' ' + T('cam.snap.show', 'Показать снимок (просмотр записывается в журнал)') + '</button>'
        : '<p class="muted small">' + T('cam.snap.none', 'Снимок для этого события не сохранён.') + '</p>') + '</div>' +
      (emp ? '<p class="small mt"><a href="#/employees/' + esc(emp.id) + '" data-act="emp">' + HR.icon('user') + ' ' + T('cam.emp.open', 'Открыть профиль сотрудника') + '</a></p>' : '') +
      ((revs || []).length ? '<div class="mt small muted">' + revs.map(r => esc(HR.fmt.dt(r.created_at) + ' — ' + r.decision + (r.comment ? ': ' + r.comment : ''))).join('<br>') + '</div>' : '') +
      '<div class="field mt"><span>' + T('cam.comment', 'Комментарий администратора') + '</span><input class="inp" data-cmt placeholder="' + T('cam.comment.ph', 'необязательно') + '"></div>' +
      '<div class="row wrap">' +
      '<button class="btn ok" data-act="confirm">' + HR.icon('check') + ' ' + T('cam.confirm', 'Подтвердить') + '</button>' +
      '<button class="btn" data-act="dismiss">' + HR.icon('x') + ' ' + T('cam.dismiss', 'Отклонить') + '</button>' +
      '<button class="btn danger" data-act="penalty">' + HR.icon('alert') + ' ' + T('cam.topen', 'Передать в штрафы') + '</button>' +
      '</div><p class="muted small">' + T('cam.nopen', 'Штраф не создаётся автоматически: «Передать в штрафы» создаёт черновик со статусом «ожидает», который утверждается в разделе штрафов.') + '</p>'
    );
    HR.audit('view', 'hr_camera_events', ev.id, { type: ev.type });
    const root = sh.el;
    const cmt = () => (root.querySelector('[data-cmt]').value || '').trim();
    async function decide(decision, status, extra) {
      const { error } = await HR.db.from('hr_camera_events').update({ status }).eq('id', ev.id);
      if (err(error)) return false;
      const r2 = await HR.db.from('hr_camera_event_reviews').insert({ event_id: ev.id, admin_id: HR.uid, decision, comment: cmt() || null });
      if (err(r2.error)) return false;
      HR.audit('decision', 'hr_camera_events', ev.id, Object.assign({ decision, type: ev.type }, extra || {}));
      return true;
    }
    root.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const a = b.dataset.act;
      if (a === 'emp') { sh.close(); return; }
      if (a === 'snap') {
        b.disabled = true;
        const url = await viewSnapshot(ev.snapshot_path, 'hr_camera_events', ev.id);
        root.querySelector('[data-snap]').innerHTML = url
          ? '<img src="' + esc(url) + '" alt="" style="width:100%;border-radius:12px;display:block"><p class="muted small">' + T('cam.snap.log', 'Просмотр записан в журнал. Ссылка действует 5 минут.') + '</p>'
          : '<p class="muted small">' + T('cam.snap.gone', 'Снимок недоступен (удалён по сроку хранения или ещё не загружен).') + '</p>';
        return;
      }
      if (a === 'confirm' || a === 'dismiss') {
        b.disabled = true;
        if (await decide(a, a === 'confirm' ? 'confirmed' : 'dismissed')) { HR.ui.toast(T('cam.saved', 'Решение сохранено'), 'ok'); sh.close(); onDone && onDone(); }
        b.disabled = false;
        return;
      }
      if (a === 'penalty') {
        const vals = await HR.ui.form({
          title: T('cam.pen.title', 'Передать в штрафы'),
          fields: [
            { name: 'employee_id', label: T('cam.pen.emp', 'Сотрудник'), type: 'select', required: true, value: ev.employee_id || '', options: [{ v: '', l: '—' }].concat(people.map(p => ({ v: p.id, l: HR.name(p) }))), hint: T('cam.pen.empH', 'Привязка только по настройке рабочей зоны и проверке администратором, не по лицу.') },
            { name: 'rule', label: T('cam.pen.rule', 'Правило'), type: 'text', required: true, value: TYPES[ev.type] || ev.type },
            { name: 'amount', label: T('cam.pen.amount', 'Сумма, $'), type: 'number', value: 0, step: '0.01' },
            { name: 'comment', label: T('cam.pen.cmt', 'Комментарий'), type: 'textarea', value: ev.ai_comment || '' }
          ],
          submit: T('cam.pen.submit', 'Создать черновик штрафа')
        });
        if (!vals) return;
        if (!vals.employee_id) { HR.ui.toast(T('cam.pen.need', 'Выберите сотрудника'), 'bad'); return; }
        const { data: pen, error } = await HR.db.from('hr_penalties').insert({
          employee_id: vals.employee_id, rule: vals.rule, type: 'camera_' + ev.type, amount: Number(vals.amount) || 0,
          occurred_at: ev.started_at, ai_comment: vals.comment || ev.ai_comment || null, status: 'pending', source: 'camera',
          evidence: [{ kind: 'camera_event', camera_event_id: ev.id, camera_id: ev.camera_id, snapshot_path: ev.snapshot_path || null, duration_s: ev.duration_s, zone: ev.zone || null }]
        }).select('id').single();
        if (err(error)) return;
        if (await decide('penalty', 'confirmed', { penalty_id: pen.id })) {
          HR.audit('create', 'hr_penalties', pen.id, { from_camera_event: ev.id });
          HR.ui.toast(T('cam.pen.ok', 'Черновик штрафа создан (ожидает утверждения)'), 'ok');
          sh.close(); onDone && onDone();
        }
      }
    });
  }

  // ---------- camera edit ----------
  async function editCamera(cam, slot, cams) {
    cam = cam || { name: 'Camera ' + slot, slot, location: '', stream_url: '', allowed_events: Object.keys(TYPES), zones: [], status: 'offline' };
    const allowed = Array.isArray(cam.allowed_events) ? cam.allowed_events : [];
    const used = cams.filter(c => c.id !== cam.id).map(c => c.slot);
    const sh = HR.ui.sheet(
      '<h2>' + (cam.id ? T('cam.edit', 'Настройки камеры') : T('cam.add', 'Подключить камеру')) + '</h2>' +
      '<label class="field"><span>' + T('cam.name', 'Название') + '</span><input class="inp" name="name" value="' + esc(cam.name) + '" required></label>' +
      '<label class="field"><span>' + T('cam.loc', 'Место расположения') + '</span><input class="inp" name="location" value="' + esc(cam.location || '') + '" placeholder="Например: Отдел продаж, 2 этаж"></label>' +
      '<label class="field"><span>' + T('cam.slot', 'Слот') + '</span><select class="inp" name="slot">' + SLOTS.map(s => '<option value="' + s + '"' + (Number(cam.slot) === s ? ' selected' : '') + (used.includes(s) ? ' disabled' : '') + '>Camera ' + s + (used.includes(s) ? ' (занят)' : '') + '</option>').join('') + '</select></label>' +
      '<label class="field"><span>' + T('cam.url', 'Источник: screen:N (плитка N в Imou на компьютере) или RTSP-адрес') + '</span><input class="inp" name="stream_url" value="' + esc(cam.stream_url || '') + '" placeholder="rtsp://admin:SAFETY_CODE@192.168.1.X:554/cam/realmonitor?channel=1&subtype=1" autocomplete="off" spellcheck="false">' +
      '<small class="muted">' + T('cam.url.h', 'Адрес содержит пароль камеры (Safety Code с наклейки) — это конфиденциальные данные. Он хранится как введён и доступен только администраторам и аккаунту агента. subtype=1 — облегчённый поток, рекомендуется.') + '</small></label>' +
      '<div class="field"><span>' + T('cam.allowed', 'Разрешённые аналитические события') + '</span>' +
      Object.keys(TYPES).map(t => '<label class="row small" style="margin:6px 0"><input type="checkbox" name="ev_' + t + '"' + (allowed.includes(t) ? ' checked' : '') + '> ' + esc(TYPES[t]) + '</label>').join('') +
      '<small class="muted">' + T('cam.allowed.h', 'Движение фиксируется вне рабочего времени. Присутствие — первое появление в зоне за день. Отсутствие и телефон — только в рабочие часы и в настроенных зонах. Распознавание лиц не используется.') + '</small></div>' +
      '<div class="row wrap"><button class="btn primary" data-act="save">' + T('save', 'Сохранить') + '</button>' +
      (cam.id ? '<button class="btn danger" data-act="del">' + HR.icon('trash') + ' ' + T('cam.del', 'Удалить камеру') + '</button>' : '') + '</div>'
    );
    const root = sh.el;
    root.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'del') {
        if (!await HR.ui.confirm(T('cam.del.q', 'Удалить камеру и все её события?'), { okText: T('del', 'Удалить'), danger: true })) return;
        const { error } = await HR.db.from('hr_camera_devices').delete().eq('id', cam.id);
        if (err(error)) return;
        HR.audit('delete', 'hr_camera_devices', cam.id, { name: cam.name });
        sh.close(); HR.go('#/cameras'); HR.refresh();
        return;
      }
      const v = n => root.querySelector('[name="' + n + '"]');
      const row = {
        name: v('name').value.trim(), location: v('location').value.trim() || null, slot: Number(v('slot').value),
        stream_url: v('stream_url').value.trim() || null,
        allowed_events: Object.keys(TYPES).filter(t => v('ev_' + t).checked)
      };
      if (!row.name) { HR.ui.toast(T('cam.name.need', 'Укажите название'), 'bad'); return; }
      if (row.stream_url && !/^rtsps?:\/\//i.test(row.stream_url) && !/^https?:\/\//i.test(row.stream_url) && !/^screen:\d+$/i.test(row.stream_url)) { HR.ui.toast(T('cam.url.bad', 'Адрес: rtsp://… или screen:N (окно Imou на компьютере)'), 'bad'); return; }
      b.disabled = true;
      const res = cam.id
        ? await HR.db.from('hr_camera_devices').update(row).eq('id', cam.id).select('id').single()
        : await HR.db.from('hr_camera_devices').insert(Object.assign(row, { status: 'offline', zones: [] })).select('id').single();
      b.disabled = false;
      if (err(res.error)) return;
      HR.audit(cam.id ? 'update' : 'create', 'hr_camera_devices', res.data.id, { name: row.name, slot: row.slot, allowed_events: row.allowed_events, stream_url_set: !!row.stream_url });
      HR.ui.toast(T('cam.saved2', 'Камера сохранена'), 'ok');
      sh.close(); HR.refresh();
    });
  }

  async function toggleCamera(cam) {
    const status = cam.status === 'disabled' ? 'offline' : 'disabled';
    if (status === 'disabled' && !await HR.ui.confirm(T('cam.off.q', 'Отключить камеру? Агент перестанет её обрабатывать.'), { okText: T('cam.off', 'Отключить') })) return;
    const { error } = await HR.db.from('hr_camera_devices').update({ status }).eq('id', cam.id);
    if (err(error)) return;
    HR.audit('update', 'hr_camera_devices', cam.id, { status });
    HR.ui.toast(status === 'disabled' ? T('cam.offd', 'Камера отключена') : T('cam.ond', 'Камера включена'), 'ok');
    HR.refresh();
  }

  // ---------- zones editor ----------
  async function editZones(cam) {
    const people = await staff();
    let zones = (Array.isArray(cam.zones) ? cam.zones : []).map(z => Object.assign({ name: '', employee_id: '', x: 0, y: 0, w: 20, h: 20 }, z));
    const sh = HR.ui.sheet(
      '<h2>' + T('cam.zones', 'Рабочие зоны') + ' · ' + esc(cam.name) + '</h2>' +
      '<p class="muted small">' + T('cam.zones.h', 'Нарисуйте прямоугольник мышью или пальцем поверх кадра, либо введите координаты в процентах. Сотрудник привязывается к зоне вручную (рабочее место), а не по лицу.') + '</p>' +
      '<div data-stage style="position:relative;aspect-ratio:16/9;background:var(--s2);border-radius:12px;overflow:hidden;touch-action:none;user-select:none;cursor:crosshair">' +
      '<div data-ph class="muted small" style="position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:12px">' + T('cam.zones.ph', 'Загрузка кадра…') + '</div></div>' +
      '<div data-zl class="mt"></div>' +
      '<div class="row wrap mt"><button class="btn" data-act="add">' + HR.icon('plus') + ' ' + T('cam.zone.add', 'Добавить зону') + '</button>' +
      '<button class="btn primary" data-act="save">' + T('save', 'Сохранить') + '</button></div>'
    );
    const root = sh.el, stage = root.querySelector('[data-stage]'), zl = root.querySelector('[data-zl]');
    // latest frame from agent (view is logged)
    const url = await viewSnapshot(cam.id + '/latest.jpg', 'hr_camera_devices', cam.id);
    const ph = root.querySelector('[data-ph]');
    if (url) {
      const img = new Image();
      img.onload = () => { stage.style.aspectRatio = img.naturalWidth + '/' + img.naturalHeight; ph.remove(); };
      img.onerror = () => { ph.textContent = T('cam.zones.noimg', 'Кадр недоступен. Запустите агент — он загружает кадр раз в минуту. Координаты можно ввести вручную.'); img.remove(); };
      img.src = url; img.alt = ''; img.draggable = false;
      img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none';
      stage.prepend(img);
    } else ph.textContent = T('cam.zones.noimg', 'Кадр недоступен. Запустите агент — он загружает кадр раз в минуту. Координаты можно ввести вручную.');
    const clamp = (v, a, b) => Math.max(a, Math.min(b, Math.round(Number(v) * 10) / 10 || 0));
    function drawRects() {
      stage.querySelectorAll('[data-z]').forEach(n => n.remove());
      zones.forEach((z, i) => {
        const d = document.createElement('div');
        d.dataset.z = i;
        d.style.cssText = 'position:absolute;border:2px solid #E8B04B;background:rgba(232,176,75,.18);border-radius:6px;pointer-events:none;left:' + z.x + '%;top:' + z.y + '%;width:' + z.w + '%;height:' + z.h + '%';
        d.innerHTML = '<span style="position:absolute;left:4px;top:2px;font-size:11px;font-weight:700;color:#fff;text-shadow:0 1px 2px #000">' + esc(z.name || ('Зона ' + (i + 1))) + '</span>';
        stage.appendChild(d);
      });
    }
    function drawList() {
      zl.innerHTML = zones.length ? zones.map((z, i) =>
        '<div class="card" data-i="' + i + '" style="padding:12px">' +
        '<div class="row"><input class="inp" data-k="name" value="' + esc(z.name) + '" placeholder="Название зоны (например, Стол 1)">' +
        '<button class="btn sm danger" data-act="rm" data-i="' + i + '">' + HR.icon('trash') + '</button></div>' +
        '<select class="inp mt" data-k="employee_id"><option value="">' + T('cam.zone.noemp', 'Без привязки к сотруднику') + '</option>' + people.map(p => '<option value="' + p.id + '"' + (p.id === z.employee_id ? ' selected' : '') + '>' + esc(HR.name(p)) + '</option>').join('') + '</select>' +
        '<div class="grid g4 mt" style="grid-template-columns:repeat(4,1fr);gap:6px">' + ['x', 'y', 'w', 'h'].map(k => '<label class="small muted">' + k + ' %<input class="inp" type="number" min="0" max="100" step="0.1" data-k="' + k + '" value="' + z[k] + '"></label>').join('') + '</div></div>'
      ).join('') : '<p class="muted small">' + T('cam.zone.none', 'Зон нет. Без зон агент анализирует весь кадр как одну зону без привязки к сотруднику.') + '</p>';
    }
    zl.addEventListener('input', e => {
      const card = e.target.closest('[data-i]'), k = e.target.dataset.k; if (!card || !k) return;
      const z = zones[Number(card.dataset.i)];
      z[k] = ['x', 'y', 'w', 'h'].includes(k) ? clamp(e.target.value, 0, 100) : e.target.value;
      drawRects();
    });
    // drag to draw
    let start = null, tmp = null;
    const pct = ev => { const r = stage.getBoundingClientRect(); return { x: clamp((ev.clientX - r.left) / r.width * 100, 0, 100), y: clamp((ev.clientY - r.top) / r.height * 100, 0, 100) }; };
    stage.addEventListener('pointerdown', ev => { start = pct(ev); stage.setPointerCapture(ev.pointerId); tmp = { name: 'Зона ' + (zones.length + 1), employee_id: '', x: start.x, y: start.y, w: 0, h: 0 }; zones.push(tmp); });
    stage.addEventListener('pointermove', ev => {
      if (!start) return; const p = pct(ev);
      tmp.x = Math.min(start.x, p.x); tmp.y = Math.min(start.y, p.y); tmp.w = clamp(Math.abs(p.x - start.x), 0, 100); tmp.h = clamp(Math.abs(p.y - start.y), 0, 100);
      drawRects();
    });
    const end = () => { if (!start) return; start = null; if (tmp.w < 2 || tmp.h < 2) zones.pop(); tmp = null; drawRects(); drawList(); };
    stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
    root.addEventListener('click', async e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'add') { zones.push({ name: 'Зона ' + (zones.length + 1), employee_id: '', x: 10, y: 10, w: 25, h: 30 }); drawRects(); drawList(); }
      if (b.dataset.act === 'rm') { zones.splice(Number(b.dataset.i), 1); drawRects(); drawList(); }
      if (b.dataset.act === 'save') {
        const clean = zones.map((z, i) => {
          const x = clamp(z.x, 0, 100), y = clamp(z.y, 0, 100);
          return { name: String(z.name || 'Зона ' + (i + 1)).trim(), employee_id: z.employee_id || null, x, y, w: clamp(z.w, 1, 100 - x), h: clamp(z.h, 1, 100 - y) };
        });
        const { error } = await HR.db.from('hr_camera_devices').update({ zones: clean }).eq('id', cam.id);
        if (err(error)) return;
        HR.audit('update', 'hr_camera_devices', cam.id, { zones: clean.length });
        HR.ui.toast(T('cam.zones.ok', 'Зоны сохранены'), 'ok'); sh.close(); HR.refresh();
      }
    });
    drawRects(); drawList();
  }

  // ---------- connection check ----------
  async function checkConnection(cam) {
    const { data, error } = await HR.db.from('hr_camera_devices').select('status,last_seen').eq('id', cam.id).single();
    if (err(error)) return;
    const ok = online(Object.assign({}, cam, data));
    HR.ui.sheet('<h2>' + T('cam.check', 'Проверка соединения') + '</h2>' +
      '<p>' + (ok ? HR.ui.badge(T('cam.online', 'Онлайн'), 'ok') : data.status === 'disabled' ? HR.ui.badge(T('cam.disabled', 'Отключена'), '') : HR.ui.badge(T('cam.offline', 'Офлайн'), 'bad')) + '</p>' +
      '<p>' + T('cam.check.last', 'Последний кадр от агента') + ': <b>' + (data.last_seen ? esc(HR.fmt.dt(data.last_seen)) : T('cam.never', 'ни разу')) + '</b></p>' +
      '<p class="muted small">' + T('cam.check.h', 'Браузер не может подключиться к RTSP-камере напрямую. Статус обновляет агент на офисном компьютере: если он запущен и получает кадры, отметка обновляется каждые ~30 секунд. Офлайн — значит агент не запущен, камера недоступна или RTSP-адрес неверный (проверьте адрес в VLC).') + '</p>');
  }

  // ---------- setup wizard ----------
  async function wizardCard() {
    const { data: accs } = await HR.db.from('hr_profiles').select('id,phone,status,created_at').eq('role', 'camera');
    const dom = (window.HR_CONFIG && HR_CONFIG.EMAIL_DOMAIN) || '';
    const steps = [
      'На офисном компьютере (Windows, в той же сети, что и камеры) установите Python 3.10+ с python.org — отметьте «Add Python to PATH».',
      'Скачайте файлы агента: agent.py, requirements.txt, config.example.json, README_RU.md (кнопки ниже) в папку C:\\AlfajrAgent.',
      'В командной строке: <code>cd C:\\AlfajrAgent</code> и <code>pip install -r requirements.txt</code>.',
      'В приложении Imou Life для каждой камеры включите RTSP / ONVIF (Настройки устройства → Дополнительно / Локальные настройки). Пароль — Safety Code с наклейки камеры.',
      'Проверьте адрес в VLC: Медиа → Открыть URL → <code>rtsp://admin:SAFETY_CODE@IP:554/cam/realmonitor?channel=1&amp;subtype=1</code>.',
      'Создайте аккаунт агента (кнопка ниже), впишите адрес Supabase, ключ, логин и пароль в config.json.',
      'Запустите <code>python agent.py</code>. Через минуту камера станет «Онлайн». Автозапуск — через Планировщик заданий Windows (см. README_RU.md).',
      'Уведомите сотрудников о видеонаблюдении и аналитике (обязательно по политике компании).'
    ];
    return HR.ui.card(
      '<ol class="small" style="padding-left:18px;margin:0;line-height:1.6">' + steps.map(s => '<li>' + s + '</li>').join('') + '</ol>' +
      '<div class="row wrap mt">' + ['agent.py', 'requirements.txt', 'config.example.json', 'README_RU.md'].map(f => '<a class="btn sm" href="agent/' + f + '" download>' + HR.icon('download') + ' ' + f + '</a>').join('') + '</div>' +
      '<div class="mt"><b class="small">' + T('cam.acc', 'Аккаунты агента') + '</b>' +
      ((accs || []).length ? '<div class="list">' + accs.map(a => '<div class="it"><div class="m"><b>' + esc(a.phone || a.id) + '</b><span>Email для config.json: ' + esc((a.phone || '') + '@' + dom) + '</span></div>' + HR.ui.badge(a.status === 'active' ? 'активен' : 'отключён', a.status === 'active' ? 'ok' : '') + '</div>').join('') + '</div>' : '<p class="muted small">' + T('cam.acc.none', 'Аккаунта агента ещё нет.') + '</p>') +
      '<button class="btn sm mt" data-act="mkacc">' + HR.icon('plus') + ' ' + T('cam.acc.new', 'Создать аккаунт агента') + '</button></div>',
      { title: HR.icon('gear') + ' ' + T('cam.wiz', 'Установка агента камер') });
  }
  async function createAgentAccount() {
    const v = await HR.ui.form({
      title: T('cam.acc.new', 'Создать аккаунт агента'),
      fields: [
        { name: 'login', label: T('cam.acc.login', 'Логин (только цифры)'), type: 'text', required: true, placeholder: '998000000001', hint: T('cam.acc.loginH', 'Используется как «телефон» для входа. Не используйте номер реального сотрудника.') },
        { name: 'password', label: T('cam.acc.pw', 'Пароль (не менее 8 символов)'), type: 'text', required: true }
      ],
      submit: T('cam.acc.create', 'Создать')
    });
    if (!v) return;
    const login = String(v.login || '').replace(/\D/g, '');
    if (login.length < 6) { HR.ui.toast(T('cam.acc.bad', 'Логин — минимум 6 цифр'), 'bad'); return; }
    if (String(v.password || '').length < 8) { HR.ui.toast(T('cam.acc.pwbad', 'Пароль слишком короткий'), 'bad'); return; }
    try {
      const uid = await HR.createUser({ phone: login, password: v.password });
      const { error } = await HR.db.from('hr_profiles').upsert({ id: uid, role: 'camera', first_name: 'Camera', last_name: 'Agent', phone: login, status: 'active', position: 'Camera agent' });
      if (err(error)) return;
      HR.audit('create', 'hr_profiles', uid, { role: 'camera' });
      HR.ui.toast(T('cam.acc.ok', 'Аккаунт агента создан'), 'ok'); HR.refresh();
    } catch (e) { err(e); }
  }

  // ---------- retention ----------
  async function purge() {
    const nowIso = new Date().toISOString();
    const { data, error } = await HR.db.from('hr_camera_events').select('id,snapshot_path').lt('expires_at', nowIso).limit(5000);
    if (err(error)) return;
    const n = (data || []).length;
    if (!n) { HR.ui.toast(T('cam.purge.none', 'Просроченных событий нет'), 'ok'); return; }
    if (!await HR.ui.confirm(T('cam.purge.q', 'Удалить просроченные события и их снимки') + ': ' + n + '?', { okText: T('del', 'Удалить'), danger: true })) return;
    const paths = data.map(r => r.snapshot_path).filter(Boolean);
    for (let i = 0; i < paths.length; i += 100) {
      const r = await HR.db.storage.from(BUCKET).remove(paths.slice(i, i + 100));
      if (err(r.error)) return;
    }
    const r = await HR.db.rpc('hr_purge_expired');
    if (err(r.error)) return;
    HR.audit('purge', 'hr_camera_events', null, { events: n, snapshots: paths.length });
    HR.ui.toast(T('cam.purge.ok', 'Удалено событий') + ': ' + n, 'ok'); HR.refresh();
  }

  // ---------- view log ----------
  async function viewLogCard() {
    const { data } = await HR.db.from('hr_audit_logs').select('*').in('action', ['camera_view', 'decision']).order('created_at', { ascending: false }).limit(20);
    const people = await HR.dir();
    const who = id => { const p = (people || []).find(x => x.id === id); return p ? HR.name(p) : (id || '').slice(0, 8); };
    return HR.ui.card((data || []).length
      ? '<div class="list">' + data.map(l => '<div class="it"><div class="m"><b>' + esc(l.action === 'camera_view' ? 'Просмотр снимка' : 'Решение: ' + ((l.details || {}).decision || '')) + '</b><span>' + esc(who(l.actor_id) + ' · ' + HR.fmt.dt(l.created_at)) + '</span></div></div>').join('') + '</div>'
      : HR.ui.empty(T('cam.log.empty', 'Просмотров ещё не было'), ''), { title: HR.icon('shield') + ' ' + T('cam.log', 'Журнал просмотров') });
  }

  function slotCard(slot, cam, todayEvents) {
    if (!cam) return '<div class="card"><div class="row"><b>Camera ' + slot + '</b><span class="right">' + HR.ui.badge(T('cam.free', 'Не подключена'), '') + '</span></div>' +
      '<p class="muted small">' + T('cam.free.t', 'Слот свободен') + '</p><button class="btn sm" data-act="add" data-slot="' + slot + '">' + HR.icon('plus') + ' ' + T('cam.connect', 'Подключить') + '</button></div>';
    const ev = todayEvents.filter(e => e.camera_id === cam.id);
    const pend = ev.filter(e => e.status === 'pending').length;
    return '<div class="card"><div class="row"><span style="color:var(--gold)">' + HR.icon('camera') + '</span><div><b>' + esc(cam.name) + '</b><div class="muted small">Camera ' + esc(cam.slot) + (cam.location ? ' · ' + esc(cam.location) : '') + '</div></div><span class="right">' + camBadge(cam) + '</span></div>' +
      '<p class="small muted" style="margin:10px 0">' + T('cam.today', 'Сегодня') + ': ' + ev.length + ' · ' + T('cam.pending', 'ожидают') + ': ' + pend + ' · ' + T('cam.zonesN', 'зон') + ': ' + ((cam.zones || []).length) + '<br>' +
      T('cam.lastseen', 'Последний кадр') + ': ' + (cam.last_seen ? esc(HR.fmt.dt(cam.last_seen)) : '—') + '</p>' +
      '<div class="row wrap"><button class="btn sm primary" data-act="open" data-id="' + cam.id + '">' + T('cam.open', 'Открыть') + '</button>' +
      '<button class="btn sm" data-act="edit" data-id="' + cam.id + '">' + HR.icon('edit') + '</button>' +
      '<button class="btn sm" data-act="toggle" data-id="' + cam.id + '">' + (cam.status === 'disabled' ? T('cam.on', 'Включить') : T('cam.off', 'Отключить')) + '</button></div></div>';
  }

  function subscribe() {
    try {
      if (channel) HR.db.removeChannel(channel);
      channel = HR.db.channel('hr-cam-events').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'hr_camera_events' }, p => {
        if (!String(location.hash).startsWith('#/cameras')) return;
        HR.ui.toast(T('cam.new', 'Новое событие камеры') + ': ' + (TYPES[(p.new || {}).type] || ''), 'ok');
      }).subscribe();
    } catch (e) { /* realtime optional */ }
  }

  // ---------- pages ----------
  async function renderDashboard(el) {
    el.innerHTML = HR.ui.title({ eyebrow: 'OFFICE AI MONITORING', title: T('cam.title', 'Камеры офиса'), sub: T('cam.sub', 'Ограниченная прозрачная аналитика: без распознавания лиц, без оценки эмоций, без автоматических штрафов') }) + HR.ui.skeleton(6);
    const today = HR.today(), r = dayRange(today);
    const [cams, evT, pendQ, revQ] = await Promise.all([
      loadCams(),
      HR.db.from('hr_camera_events').select('id,camera_id,type,started_at,duration_s,status').gte('started_at', r.from).lt('started_at', r.to).order('started_at'),
      HR.db.from('hr_camera_events').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      HR.db.from('hr_camera_event_reviews').select('id', { count: 'exact', head: true }).gte('created_at', r.from).lt('created_at', r.to)
    ]);
    err(evT.error);
    const todayEvents = evT.data || [];
    const active = cams.filter(c => c.status !== 'disabled');
    el.innerHTML = HR.ui.title({
      eyebrow: 'OFFICE AI MONITORING', title: T('cam.title', 'Камеры офиса'),
      sub: T('cam.sub', 'Ограниченная прозрачная аналитика: без распознавания лиц, без оценки эмоций, без автоматических штрафов'),
      actions: '<button class="btn" data-act="reload">' + HR.icon('refresh') + ' ' + T('refresh', 'Обновить') + '</button><button class="btn danger" data-act="purge">' + HR.icon('trash') + ' ' + T('cam.purge', 'Удалить просроченные') + '</button>'
    }) +
      '<div class="grid g4">' +
      HR.ui.stat(T('cam.st.conn', 'Подключено камер'), cams.filter(online).length + ' / ' + active.length, T('cam.st.connS', 'онлайн за 2 мин'), cams.filter(online).length ? 'ok' : 'warn') +
      HR.ui.stat(T('cam.st.today', 'События сегодня'), String(todayEvents.length), HR.fmt.date(today), 'info') +
      HR.ui.stat(T('cam.st.pend', 'Ожидают проверки'), String(pendQ.count || 0), T('cam.st.pendS', 'всего'), (pendQ.count || 0) ? 'warn' : 'ok') +
      HR.ui.stat(T('cam.st.rev', 'Проверено'), String(revQ.count || 0), T('cam.st.revS', 'решений сегодня'), 'brand') +
      '</div>' +
      '<div class="grid g3 mt" data-slots>' + SLOTS.map(s => slotCard(s, cams.find(c => Number(c.slot) === s), todayEvents)).join('') +
      cams.filter(c => !SLOTS.includes(Number(c.slot))).map(c => slotCard(c.slot, c, todayEvents)).join('') + '</div>' +
      '<div class="grid g2 mt"><div>' + HR.ui.card('<div class="chart" data-tl></div>', { title: HR.icon('trend') + ' ' + T('cam.tl', 'Активность по часам (сегодня)') }) + '</div><div>' + summaryCard(summaries(cams, todayEvents)) + '</div></div>' +
      '<div class="mt">' + HR.ui.card('<div data-events></div>', { title: HR.icon('list') + ' ' + T('cam.events', 'Отчёты о событиях') }) + '</div>' +
      '<div class="grid g2 mt"><div data-wiz></div><div data-log></div></div>' +
      '<p class="muted small mt">' + T('cam.privacy', 'Конфиденциальность: агент не распознаёт лица и не определяет личность; сотрудник связывается с событием только через вручную настроенную рабочую зону. Видео не записывается, снимки сохраняются только для событий и удаляются по истечении срока хранения (30 дней). Каждый просмотр снимка записывается в журнал. Сотрудники не имеют доступа к этим отчётам.') + '</p>';
    drawTimeline(el.querySelector('[data-tl]'), todayEvents);
    renderEvents(el.querySelector('[data-events]'), cams);
    wizardCard().then(h => { const w = el.querySelector('[data-wiz]'); if (w) w.innerHTML = h; });
    viewLogCard().then(h => { const w = el.querySelector('[data-log]'); if (w) w.innerHTML = h; });
    el.onclick = async e => {
      const b = e.target.closest('[data-act]'); if (!b || !el.contains(b) || b.closest('.sheet')) return;
      const cam = cams.find(c => c.id === b.dataset.id);
      switch (b.dataset.act) {
        case 'reload': HR.refresh(); break;
        case 'purge': purge(); break;
        case 'add': editCamera(null, Number(b.dataset.slot), cams); break;
        case 'edit': editCamera(cam, cam.slot, cams); break;
        case 'toggle': toggleCamera(cam); break;
        case 'open': HR.go('#/cameras/' + cam.id); break;
        case 'mkacc': createAgentAccount(); break;
      }
    };
    subscribe();
  }

  async function renderCamera(el, id) {
    el.innerHTML = HR.ui.skeleton(6);
    const cams = await loadCams();
    const cam = cams.find(c => c.id === id);
    if (!cam) { el.innerHTML = HR.ui.empty(T('cam.nf', 'Камера не найдена'), '', '<a class="btn" href="#/cameras">' + T('back', 'Назад') + '</a>'); return; }
    const r = dayRange(HR.today());
    const { data: evs, error } = await HR.db.from('hr_camera_events').select('id,camera_id,type,started_at,duration_s,status').eq('camera_id', id).gte('started_at', r.from).lt('started_at', r.to).order('started_at');
    err(error);
    const people = await staff();
    const allowed = Array.isArray(cam.allowed_events) ? cam.allowed_events : [];
    el.innerHTML = HR.ui.title({
      eyebrow: 'CAMERA ' + esc(cam.slot || ''), title: esc(cam.name), sub: esc(cam.location || ''),
      actions: '<a class="btn" href="#/cameras">' + HR.icon('chevron') + ' ' + T('back', 'Назад') + '</a>' +
        '<button class="btn" data-act="edit">' + HR.icon('edit') + ' ' + T('cam.settings', 'Настройки') + '</button>' +
        '<button class="btn" data-act="toggle">' + (cam.status === 'disabled' ? T('cam.on', 'Включить') : T('cam.off', 'Отключить')) + '</button>'
    }) +
      '<div class="grid g2">' +
      HR.ui.card('<div data-live style="aspect-ratio:16/9;background:var(--s2);border-radius:12px;display:grid;place-items:center;overflow:hidden"><button class="btn" data-act="live">' + HR.icon('eye') + ' ' + T('cam.live.show', 'Показать последний кадр') + '</button></div>' +
        '<p class="muted small">' + T('cam.live.h', 'Браузер не воспроизводит RTSP. Агент загружает последний кадр раз в минуту; для живого видео откройте RTSP-адрес в VLC в офисной сети. Каждый просмотр записывается в журнал.') + '</p>',
        { title: HR.icon('camera') + ' ' + T('cam.live', 'Доступный поток'), right: camBadge(cam) }) +
      HR.ui.card('<div class="list">' +
        '<div class="it"><div class="m"><span>' + T('cam.status', 'Статус') + '</span><b>' + camBadge(cam) + '</b></div><button class="btn sm" data-act="check">' + HR.icon('refresh') + ' ' + T('cam.check', 'Проверить соединение') + '</button></div>' +
        '<div class="it"><div class="m"><span>' + T('cam.lastseen', 'Последний кадр') + '</span><b>' + (cam.last_seen ? esc(HR.fmt.dt(cam.last_seen)) : '—') + '</b></div></div>' +
        '<div class="it"><div class="m"><span>' + T('cam.url', 'Источник: screen:N (плитка N в Imou на компьютере) или RTSP-адрес') + '</span><b style="word-break:break-all">' + (cam.stream_url ? esc(maskUrl(cam.stream_url)) : '<span class="muted">' + T('cam.url.none', 'не указан') + '</span>') + '</b></div></div>' +
        '<div class="it"><div class="m"><span>' + T('cam.allowed', 'Разрешённые аналитические события') + '</span><b>' + (allowed.length ? allowed.map(t => HR.ui.badge(TYPES[t] || t, 'brand')).join(' ') : '<span class="muted">' + T('cam.allowed.none', 'аналитика выключена') + '</span>') + '</b></div></div>' +
        '</div>', { title: HR.icon('gear') + ' ' + T('cam.conn', 'Соединение') }) +
      '</div>' +
      '<div class="mt">' + HR.ui.card(((cam.zones || []).length
        ? '<div class="list">' + cam.zones.map(z => { const p = people.find(x => x.id === z.employee_id); return '<div class="it"><div class="m"><b>' + esc(z.name) + '</b><span>' + esc((p ? HR.name(p) : T('cam.zone.noemp', 'Без привязки к сотруднику')) + ' · x ' + z.x + '%, y ' + z.y + '%, ' + z.w + '×' + z.h + '%') + '</span></div></div>'; }).join('') + '</div>'
        : '<p class="muted small">' + T('cam.zone.none', 'Зон нет. Без зон агент анализирует весь кадр как одну зону без привязки к сотруднику.') + '</p>'),
        { title: HR.icon('map') + ' ' + T('cam.zones', 'Рабочие зоны'), right: '<button class="btn sm" data-act="zones">' + HR.icon('edit') + ' ' + T('cam.zones.edit', 'Редактор зон') + '</button>' }) + '</div>' +
      '<div class="grid g2 mt"><div>' + HR.ui.card('<div class="chart" data-tl></div>', { title: HR.icon('trend') + ' ' + T('cam.tl', 'Активность по часам (сегодня)') }) + '</div><div>' + summaryCard(summaries([cam], evs || [])) + '</div></div>' +
      '<div class="mt">' + HR.ui.card('<div data-events></div>', { title: HR.icon('list') + ' ' + T('cam.events', 'Отчёты о событиях') }) + '</div>';
    drawTimeline(el.querySelector('[data-tl]'), evs || []);
    renderEvents(el.querySelector('[data-events]'), cams, cam.id);
    el.onclick = async e => {
      const b = e.target.closest('[data-act]'); if (!b || !el.contains(b) || b.closest('.sheet')) return;
      switch (b.dataset.act) {
        case 'edit': editCamera(cam, cam.slot, cams); break;
        case 'toggle': toggleCamera(cam); break;
        case 'zones': editZones(cam); break;
        case 'check': checkConnection(cam); break;
        case 'live': {
          b.disabled = true;
          const url = await viewSnapshot(cam.id + '/latest.jpg', 'hr_camera_devices', cam.id);
          const box = el.querySelector('[data-live]');
          if (!url) { box.innerHTML = '<p class="muted small tc" style="padding:12px">' + T('cam.live.none', 'Кадр ещё не загружен. Убедитесь, что агент запущен и камера онлайн.') + '</p>'; break; }
          const img = new Image(); img.alt = ''; img.style.cssText = 'width:100%;height:100%;object-fit:contain';
          img.onerror = () => { box.innerHTML = '<p class="muted small tc" style="padding:12px">' + T('cam.live.none', 'Кадр ещё не загружен. Убедитесь, что агент запущен и камера онлайн.') + '</p>'; };
          img.src = url; box.innerHTML = ''; box.appendChild(img);
          break;
        }
      }
    };
    subscribe();
  }

  HR.register({
    id: 'cameras',
    roles: ['admin'],
    render: async (el, ctx) => {
      if (!ctx.isAdmin) { el.innerHTML = HR.ui.empty(T('noaccess', 'Нет доступа'), ''); return; }
      if (ctx.params && ctx.params[0]) return renderCamera(el, ctx.params[0]);
      return renderDashboard(el);
    }
  });
})();
