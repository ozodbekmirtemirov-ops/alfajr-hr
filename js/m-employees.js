/* ALFAJR · HR DEPARTMENT — module A1: employees, 360° profile, own profile, settings */
(function () {
  'use strict';
  const T = (k, s) => HR.t('emp.' + k, s);
  const E = (s) => HR.ui.esc(s == null ? '' : String(s));
  const DAYS = [[1, 'Пн'], [2, 'Вт'], [3, 'Ср'], [4, 'Чт'], [5, 'Пт'], [6, 'Сб'], [7, 'Вс']];
  const dayName = (n) => { const d = DAYS.find((x) => x[0] === Number(n)); return d ? T('day' + d[0], d[1]) : n; };
  const ATT_ST = { present: ['Вовремя', 'ok'], late: ['Опоздание', 'warn'], absent: ['Отсутствие', 'bad'], excused: ['Уважительная', 'info'], day_off: ['Выходной', 'info'] };
  const PEN_ST = { pending: ['На рассмотрении', 'warn'], approved: ['Одобрен', 'bad'], rejected: ['Отклонён', 'info'], cancelled: ['Отменён', 'info'], disputed: ['Оспаривается', 'warn'] };
  const SAL_ST = { draft: ['Черновик', 'info'], approved: ['Утверждено', 'ok'], paid: ['Выплачено', 'ok'] };
  const TASK_ST = { pending: ['В работе', 'info'], done: ['Выполнено', 'ok'], overdue: ['Просрочено', 'bad'], cancelled: ['Отменено', 'info'] };
  const stBadge = (map, s) => { const m = map[s] || [s || '—', 'info']; return HR.ui.badge(T('st.' + s, m[0]), m[1]); };
  const fail = (error) => { if (error) { HR.ui.toast(error.message || String(error), 'bad'); return true; } return false; };
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
  const endTs = (d) => d + 'T23:59:59';

  /* ---------- photos (private bucket → signed URLs) ---------- */
  const photoCache = {};
  async function signPhotos(list) {
    const need = [...new Set(list.map((p) => p && p.photo_url).filter((u) => u && !/^https?:|^data:/.test(u) && !photoCache[u]))];
    if (need.length) {
      const { data } = await HR.db.storage.from('hr-files').createSignedUrls(need, 3600);
      (data || []).forEach((r) => { if (r && r.signedUrl) photoCache[r.path] = r.signedUrl; });
    }
    return list.map((p) => {
      if (!p || !p.photo_url) return p;
      if (/^https?:|^data:/.test(p.photo_url)) return p;
      return Object.assign({}, p, { photo_url: photoCache[p.photo_url] || null });
    });
  }
  function toJpeg(file, max) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file); const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        c.toBlob((b) => resolve(b || file), 'image/jpeg', 0.86);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }
  async function uploadPhoto(uid, file) {
    if (!file) return null;
    if (!/^image\//.test(file.type || '')) { HR.ui.toast(T('photoType', 'Выберите изображение'), 'bad'); return null; }
    const blob = await toJpeg(file, 640);
    const path = 'photos/' + uid + '.jpg';
    const { error } = await HR.db.storage.from('hr-files').upload(path, blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '60' });
    if (fail(error)) return null;
    delete photoCache[path];
    return path;
  }

  /* ---------- shared data ---------- */
  async function staff() { return (await HR.dir()).filter((p) => p.role !== 'camera'); }
  async function deptMap() { const m = {}; (await HR.depts()).forEach((d) => { m[d.id] = d.name; }); return m; }
  async function ensureDept(v, newName) {
    if (v !== '__new') return v || null;
    const name = (newName || '').trim();
    if (!name) { HR.ui.toast(T('deptNameReq', 'Введите название нового отдела'), 'bad'); return undefined; }
    const { data, error } = await HR.db.from('hr_departments').insert({ name }).select().single();
    if (fail(error)) return undefined;
    HR.audit('department.create', 'department', data.id, { name });
    HR.invalidate('depts');
    return data.id;
  }

  /* ---------- employee form ---------- */
  async function employeeForm(p) {
    const isNew = !p; p = p || {};
    const [depts, offices] = await Promise.all([HR.depts(), HR.offices()]);
    const sch = p.schedule || { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] };
    const fields = [
      { name: 'first_name', label: T('fFirst', 'Имя'), type: 'text', value: p.first_name || '', required: true },
      { name: 'last_name', label: T('fLast', 'Фамилия'), type: 'text', value: p.last_name || '', required: true }
    ];
    if (isNew) {
      fields.push({ name: 'phone', label: T('fPhone', 'Телефон (логин)'), type: 'text', placeholder: '+998 90 123 45 67', required: true });
      fields.push({ name: 'password', label: T('fPass', 'Пароль (мин. 6 символов)'), type: 'text', required: true, hint: T('fPassHint', 'Передайте пароль сотруднику лично') });
    }
    fields.push(
      { name: 'email', label: 'Email', type: 'text', value: p.email || '' },
      { name: 'position', label: T('fPos', 'Должность'), type: 'text', value: p.position || '' },
      { name: 'department_id', label: T('fDept', 'Отдел'), type: 'select', value: p.department_id || '', options: [{ v: '', l: T('noDept', 'Без отдела') }].concat(depts.map((d) => ({ v: d.id, l: d.name }))).concat([{ v: '__new', l: T('newDeptOpt', '+ Создать новый отдел') }]) },
      { name: 'new_dept', label: T('fNewDept', 'Название нового отдела'), type: 'text', hint: T('fNewDeptHint', 'Заполните, если выбрали «Создать новый отдел»') },
      { name: 'start_date', label: T('fStart', 'Дата начала работы'), type: 'date', value: p.start_date || HR.today() },
      { name: 'salary', label: T('fSalary', 'Зарплата в месяц ($)'), type: 'number', step: '0.01', value: p.salary != null ? p.salary : 0 },
      { name: 'office_id', label: T('fOffice', 'Офис'), type: 'select', value: p.office_id || '', options: [{ v: '', l: T('noOffice', 'Не назначен') }].concat(offices.map((o) => ({ v: o.id, l: o.name }))) },
      { name: 'sch_start', label: T('fSchStart', 'Начало рабочего дня'), type: 'time', value: sch.start || '09:00' },
      { name: 'sch_end', label: T('fSchEnd', 'Конец рабочего дня'), type: 'time', value: sch.end || '18:00' },
      { name: 'days', label: T('fDays', 'Рабочие дни'), type: 'multiselect', value: (sch.days || []).map(String), options: DAYS.map((d) => ({ v: String(d[0]), l: dayName(d[0]) })) }
    );
    if (!isNew) {
      fields.push({ name: 'role', label: T('fRole', 'Роль'), type: 'select', value: p.role || 'employee', options: [{ v: 'employee', l: T('roleEmp', 'Сотрудник') }, { v: 'admin', l: T('roleAdm', 'Администратор') }] });
      fields.push({ name: 'photo', label: T('fPhoto', 'Фото (необязательно)'), type: 'file', hint: T('fPhoneHint', 'Телефон (логин) и пароль меняются в Supabase Dashboard → Authentication') });
    }
    return HR.ui.form({ title: isNew ? T('addTitle', 'Новый сотрудник') : T('editTitle', 'Редактировать сотрудника'), fields, submit: isNew ? T('create', 'Создать') : T('save', 'Сохранить') });
  }
  function rowFromForm(v) {
    let days = v.days; if (!Array.isArray(days)) days = days ? String(days).split(',') : [];
    days = days.map(Number).filter((n) => n >= 1 && n <= 7).sort();
    return {
      first_name: (v.first_name || '').trim(), last_name: (v.last_name || '').trim(),
      email: (v.email || '').trim() || null, position: (v.position || '').trim() || null,
      start_date: v.start_date || HR.today(), salary: Number(v.salary) || 0, office_id: v.office_id || null,
      schedule: { start: v.sch_start || '09:00', end: v.sch_end || '18:00', days }
    };
  }
  const normPhone = (s) => { const d = String(s || '').replace(/[^\d+]/g, ''); return d.startsWith('+') ? d : (d.length === 9 ? '+998' + d : '+' + d); };

  async function addEmployee() {
    const v = await employeeForm(null); if (!v) return;
    const phone = normPhone(v.phone);
    if (phone.replace(/\D/g, '').length < 9) return HR.ui.toast(T('badPhone', 'Неверный номер телефона'), 'bad');
    if (!v.password || String(v.password).length < 6) return HR.ui.toast(T('shortPass', 'Пароль должен быть не короче 6 символов'), 'bad');
    const row = rowFromForm(v);
    if (!row.first_name) return HR.ui.toast(T('nameReq', 'Введите имя'), 'bad');
    if (!row.schedule.days.length) return HR.ui.toast(T('daysReq', 'Выберите рабочие дни'), 'bad');
    const dep = await ensureDept(v.department_id, v.new_dept); if (dep === undefined) return;
    let uid;
    try { uid = await HR.createUser({ phone, password: String(v.password) }); } catch (e) { return HR.ui.toast(e.message || String(e), 'bad'); }
    if (!uid) return HR.ui.toast(T('createFail', 'Не удалось создать аккаунт'), 'bad');
    const { error } = await HR.db.from('hr_profiles').upsert(Object.assign(row, { id: uid, role: 'employee', phone, department_id: dep, status: 'active' }));
    if (error) return HR.ui.toast(T('profileFail', 'Аккаунт создан, но профиль не сохранён: ') + error.message, 'bad');
    HR.audit('employee.create', 'employee', uid, { name: row.first_name + ' ' + row.last_name, phone, position: row.position, salary: row.salary });
    HR.notify(uid, 'system', T('welcome', 'Добро пожаловать в HR DEPARTMENT'), T('welcomeBody', 'Ваш аккаунт создан. Проверьте профиль, график и регламент.'), '#/profile');
    HR.invalidate('dir'); HR.ui.toast(T('created', 'Сотрудник добавлен'), 'ok');
    HR.go('#/employees/' + uid);
  }

  async function editEmployee(p) {
    const v = await employeeForm(p); if (!v) return;
    const row = rowFromForm(v);
    if (!row.first_name) return HR.ui.toast(T('nameReq', 'Введите имя'), 'bad');
    const dep = await ensureDept(v.department_id, v.new_dept); if (dep === undefined) return;
    row.department_id = dep; row.role = v.role === 'admin' ? 'admin' : 'employee';
    if (row.role !== p.role && p.id === HR.uid) return HR.ui.toast(T('ownRole', 'Нельзя изменить собственную роль'), 'bad');
    if (v.photo && v.photo.name) { const path = await uploadPhoto(p.id, v.photo); if (path) row.photo_url = path; }
    const { error } = await HR.db.from('hr_profiles').update(row).eq('id', p.id);
    if (fail(error)) return;
    const changed = {};
    ['first_name', 'last_name', 'email', 'position', 'department_id', 'start_date', 'salary', 'office_id', 'role'].forEach((k) => { if (String(p[k] == null ? '' : p[k]) !== String(row[k] == null ? '' : row[k])) changed[k] = { from: p[k], to: row[k] }; });
    if (JSON.stringify(p.schedule || {}) !== JSON.stringify(row.schedule)) changed.schedule = { from: p.schedule, to: row.schedule };
    HR.audit('employee.update', 'employee', p.id, changed);
    if (changed.salary) HR.notify(p.id, 'salary', T('salChanged', 'Изменена зарплата'), T('salChangedBody', 'Новая фиксированная зарплата: ') + HR.fmt.money(row.salary), '#/salary');
    if (changed.schedule) HR.notify(p.id, 'system', T('schChanged', 'Изменён рабочий график'), row.schedule.start + '–' + row.schedule.end + ', ' + row.schedule.days.map(dayName).join(', '), '#/profile');
    if (changed.position || changed.department_id) HR.notify(p.id, 'system', T('posChanged', 'Обновлены должность или отдел'), (row.position || '') , '#/profile');
    HR.invalidate('dir'); HR.ui.toast(T('saved', 'Сохранено'), 'ok'); HR.refresh();
  }

  async function toggleStatus(p) {
    const to = p.status === 'active' ? 'disabled' : 'active';
    if (p.id === HR.uid) return HR.ui.toast(T('ownDisable', 'Нельзя отключить собственный аккаунт'), 'bad');
    const ok = await HR.ui.confirm(to === 'disabled' ? T('confDisable', 'Отключить аккаунт? Сотрудник не сможет отмечаться и работать в системе.') : T('confRestore', 'Восстановить аккаунт сотрудника?'), { okText: to === 'disabled' ? T('disable', 'Отключить') : T('restore', 'Восстановить'), danger: to === 'disabled' });
    if (!ok) return;
    const { error } = await HR.db.from('hr_profiles').update({ status: to }).eq('id', p.id);
    if (fail(error)) return;
    HR.audit(to === 'disabled' ? 'employee.disable' : 'employee.restore', 'employee', p.id, { name: HR.name(p) });
    if (to === 'active') HR.notify(p.id, 'system', T('restored', 'Аккаунт восстановлен'), '', '#/dashboard');
    HR.invalidate('dir'); HR.ui.toast(T('saved', 'Сохранено'), 'ok'); HR.refresh();
  }

  async function deleteEmployee(p) {
    if (p.id === HR.uid) return HR.ui.toast(T('ownDelete', 'Нельзя удалить собственный профиль'), 'bad');
    const ok = await HR.ui.confirm(T('confDelete', 'Удалить сотрудника «') + HR.name(p) + T('confDelete2', '»? Будут удалены профиль и связанные данные (посещаемость, KPI, задачи, зарплаты, штрафы). Аккаунт входа (auth) останется — удалите его в Supabase Dashboard → Authentication. Для сохранения истории лучше отключить аккаунт.'), { okText: T('delete', 'Удалить'), danger: true });
    if (!ok) return;
    const { error } = await HR.db.from('hr_profiles').delete().eq('id', p.id);
    if (fail(error)) return;
    HR.audit('employee.delete', 'employee', p.id, { name: HR.name(p), phone: p.phone });
    HR.invalidate('dir'); HR.ui.toast(T('deleted', 'Профиль удалён'), 'ok'); HR.go('#/employees');
  }

  async function assignDept(p) {
    const depts = await HR.depts();
    const v = await HR.ui.form({ title: T('assignDept', 'Назначить отдел'), fields: [
      { name: 'department_id', label: T('fDept', 'Отдел'), type: 'select', value: p.department_id || '', options: [{ v: '', l: T('noDept', 'Без отдела') }].concat(depts.map((d) => ({ v: d.id, l: d.name }))).concat([{ v: '__new', l: T('newDeptOpt', '+ Создать новый отдел') }]) },
      { name: 'new_dept', label: T('fNewDept', 'Название нового отдела'), type: 'text' }
    ], submit: T('save', 'Сохранить') });
    if (!v) return;
    const dep = await ensureDept(v.department_id, v.new_dept); if (dep === undefined) return;
    const { error } = await HR.db.from('hr_profiles').update({ department_id: dep }).eq('id', p.id);
    if (fail(error)) return;
    HR.audit('employee.assign_department', 'employee', p.id, { from: p.department_id, to: dep });
    HR.notify(p.id, 'system', T('deptAssigned', 'Вы назначены в отдел'), (depts.find((d) => d.id === dep) || {}).name || T('noDept', 'Без отдела'), '#/profile');
    HR.invalidate('dir'); HR.ui.toast(T('saved', 'Сохранено'), 'ok'); HR.refresh();
  }

  /* ---------- period metrics for list ---------- */
  async function periodMetrics(from, to) {
    const [att, goals, prog, tasks] = await Promise.all([
      HR.db.from('hr_attendance').select('employee_id,status,late_min,worked_min').gte('date', from).lte('date', to),
      HR.db.from('hr_kpi_goals').select('id,employee_id,target,status,period_start,period_end').lte('period_start', to).gte('period_end', from).neq('status', 'cancelled'),
      HR.db.from('hr_kpi_progress').select('goal_id,value,date').gte('date', from).lte('date', to),
      HR.db.from('hr_regulation_tasks').select('employee_id,status,due_date,created_at').neq('status', 'cancelled')
        .or('and(due_date.gte.' + from + ',due_date.lte.' + to + '),and(due_date.is.null,created_at.gte.' + from + ',created_at.lte.' + endTs(to) + ')')
    ]);
    [att, goals, prog, tasks].forEach((r) => fail(r.error));
    const m = {};
    const g = (id) => (m[id] = m[id] || { present: 0, late: 0, absent: 0, kpiSum: 0, kpiN: 0, tDone: 0, tAll: 0 });
    (att.data || []).forEach((a) => { const x = g(a.employee_id); if (a.status === 'present' || a.status === 'late') x.present++; if (a.status === 'late') x.late++; if (a.status === 'absent') x.absent++; });
    const sums = {}; (prog.data || []).forEach((p) => { sums[p.goal_id] = (sums[p.goal_id] || 0) + Number(p.value || 0); });
    (goals.data || []).forEach((k) => { const x = g(k.employee_id); x.kpiN++; x.kpiSum += Math.min(100, pct(sums[k.id] || 0, Number(k.target))); });
    (tasks.data || []).forEach((t) => { const x = g(t.employee_id); x.tAll++; if (t.status === 'done') x.tDone++; });
    Object.values(m).forEach((x) => { x.kpi = x.kpiN ? Math.round(x.kpiSum / x.kpiN) : null; x.reg = x.tAll ? pct(x.tDone, x.tAll) : null; });
    return m;
  }

  /* ---------- page: employees list ---------- */
  async function renderList(el) {
    el.innerHTML = HR.ui.title({ eyebrow: 'EMPLOYEES', title: T('title', 'Сотрудники'), sub: T('sub', 'Управление персоналом и аналитика по реальным данным'),
      actions: '<button class="btn" id="e-csv">' + HR.icon('download') + T('export', 'Экспорт CSV') + '</button><button class="btn primary" id="e-add">' + HR.icon('plus') + T('add', 'Добавить сотрудника') + '</button>' }) +
      '<div id="e-stats" class="grid g4"></div>' +
      '<div class="card mt"><div class="tbar"><select class="inp" id="e-dept"></select><select class="inp" id="e-st"><option value="">' + T('allSt', 'Все статусы') + '</option><option value="active">' + T('stActive', 'Активные') + '</option><option value="disabled">' + T('stDisabled', 'Отключённые') + '</option></select></div>' +
      '<div class="row wrap" style="margin-bottom:12px"><span class="small muted" id="e-plabel"></span><span class="right">' + HR.ui.period() + '</span></div><div id="e-tbl">' + HR.ui.skeleton(6) + '</div></div>';
    const st = { range: HR.monthRange(HR.ym()), dept: '', status: '' };
    const [people, dm, depts] = await Promise.all([staff(), deptMap(), HR.depts()]);
    const signed = await signPhotos(people);
    el.querySelector('#e-dept').innerHTML = '<option value="">' + T('allDept', 'Все отделы') + '</option>' + depts.map((d) => '<option value="' + E(d.id) + '">' + E(d.name) + '</option>').join('') + '<option value="__none">' + T('noDept', 'Без отдела') + '</option>';
    el.querySelector('#e-add').onclick = addEmployee;
    let metrics = {}; let rows = [];
    const active = people.filter((p) => p.status === 'active').length;
    async function load() {
      el.querySelector('#e-plabel').textContent = T('period', 'Период: ') + HR.fmt.date(st.range.from) + ' — ' + HR.fmt.date(st.range.to);
      el.querySelector('#e-tbl').innerHTML = HR.ui.skeleton(6);
      metrics = await periodMetrics(st.range.from, st.range.to);
      const ms = Object.values(metrics);
      const kp = ms.filter((x) => x.kpi != null);
      el.querySelector('#e-stats').innerHTML =
        HR.ui.stat(T('sTotal', 'Сотрудников'), people.length, active + T('sActive', ' активных'), 'brand') +
        HR.ui.stat(T('sLate', 'Опозданий за период'), ms.reduce((a, x) => a + x.late, 0), T('sDays', 'дней с опозданием'), 'warn') +
        HR.ui.stat(T('sKpi', 'Средний KPI'), kp.length ? Math.round(kp.reduce((a, x) => a + x.kpi, 0) / kp.length) + '%' : '—', kp.length + T('sWithKpi', ' с целями'), 'info') +
        HR.ui.stat(T('sPayroll', 'Фонд окладов'), HR.fmt.money(people.filter((p) => p.status === 'active').reduce((a, p) => a + Number(p.salary || 0), 0)), T('sMonth', 'в месяц'), 'ok');
      draw();
    }
    function draw() {
      rows = signed.filter((p) => (!st.dept || (st.dept === '__none' ? !p.department_id : p.department_id === st.dept)) && (!st.status || p.status === st.status))
        .map((p) => Object.assign({}, p, { _m: metrics[p.id] || { present: 0, late: 0, absent: 0, kpi: null, reg: null, tDone: 0, tAll: 0 }, _dept: dm[p.department_id] || '' }));
      HR.ui.table(el.querySelector('#e-tbl'), {
        rows, onRow: (r) => HR.go('#/employees/' + r.id),
        search: (r) => [HR.name(r), r.position, r._dept, r.phone, r.email].join(' '),
        empty: T('emptyList', 'Сотрудники не найдены'),
        columns: [
          { key: 'name', label: T('cEmp', 'Сотрудник'), sort: (r) => HR.name(r), render: (r) => '<div class="row">' + HR.ui.av(r, 34) + '<div><b>' + E(HR.name(r)) + '</b>' + (r.role === 'admin' ? ' ' + HR.ui.badge('ADMIN', 'brand') : '') + '<div class="small muted">' + E(r.phone || '') + '</div></div></div>' },
          { key: 'dept', label: T('cDept', 'Отдел'), sort: (r) => r._dept, render: (r) => E(r._dept || '—') },
          { key: 'position', label: T('cPos', 'Должность'), sort: (r) => r.position || '', render: (r) => E(r.position || '—') },
          { key: 'att', label: T('cAtt', 'Посещаемость'), sort: (r) => r._m.present, render: (r) => '<b>' + r._m.present + '</b> ' + T('dShort', 'дн.') + (r._m.late ? ' ' + HR.ui.badge(r._m.late + ' ' + T('lateShort', 'опозд.'), 'warn') : '') },
          { key: 'kpi', label: 'KPI %', sort: (r) => (r._m.kpi == null ? -1 : r._m.kpi), render: (r) => r._m.kpi == null ? '<span class="muted">—</span>' : '<div style="min-width:90px"><b>' + r._m.kpi + '%</b>' + HR.ui.prog(r._m.kpi) + '</div>' },
          { key: 'reg', label: T('cReg', 'Регламент'), sort: (r) => (r._m.reg == null ? -1 : r._m.reg), render: (r) => r._m.reg == null ? '<span class="muted">—</span>' : r._m.tDone + '/' + r._m.tAll + ' (' + r._m.reg + '%)' },
          { key: 'salary', label: T('cSal', 'Зарплата'), sort: (r) => Number(r.salary || 0), render: (r) => HR.fmt.money(r.salary || 0) },
          { key: 'status', label: T('cSt', 'Статус'), sort: (r) => r.status, render: (r) => r.status === 'active' ? HR.ui.badge(T('active', 'Активен'), 'ok') : HR.ui.badge(T('disabled', 'Отключён'), 'bad') }
        ]
      });
    }
    el.querySelector('#e-dept').onchange = (e) => { st.dept = e.target.value; draw(); };
    el.querySelector('#e-st').onchange = (e) => { st.status = e.target.value; draw(); };
    HR.ui.bindPeriod(el, (r) => { if (r && r.from && r.to) { st.range = { from: r.from, to: r.to }; load(); } });
    el.querySelector('#e-csv').onclick = () => {
      const out = [[T('cEmp', 'Сотрудник'), T('fPhone', 'Телефон'), 'Email', T('cDept', 'Отдел'), T('cPos', 'Должность'), T('fStart', 'Дата начала'), T('xPresent', 'Дней присутствия'), T('xLate', 'Опозданий'), T('xAbsent', 'Отсутствий'), 'KPI %', T('cReg', 'Регламент %'), T('cSal', 'Зарплата'), T('cSt', 'Статус'), T('period', 'Период')]];
      rows.forEach((r) => out.push([HR.name(r), r.phone || '', r.email || '', r._dept, r.position || '', r.start_date || '', r._m.present, r._m.late, r._m.absent, r._m.kpi == null ? '' : r._m.kpi, r._m.reg == null ? '' : r._m.reg, Number(r.salary || 0), r.status, st.range.from + '..' + st.range.to]));
      HR.ui.exportCSV('employees_' + st.range.from + '_' + st.range.to + '.csv', out);
      HR.audit('employee.export', 'employee', null, { rows: rows.length, from: st.range.from, to: st.range.to });
    };
    await load();
  }

  /* ---------- page: 360° profile ---------- */
  async function renderProfile360(el, id) {
    el.innerHTML = HR.ui.skeleton(8);
    const { data: p0, error } = await HR.db.from('hr_profiles').select('*').eq('id', id).maybeSingle();
    if (fail(error)) return;
    if (!p0) { el.innerHTML = HR.ui.empty(T('notFound', 'Сотрудник не найден'), T('notFoundT', 'Профиль удалён или ссылка неверна'), '<a class="btn" href="#/employees">' + T('back', 'К списку') + '</a>'); return; }
    const [p] = await signPhotos([p0]);
    const [dm, offices] = await Promise.all([deptMap(), HR.offices()]);
    const off = offices.find((o) => o.id === p.office_id);
    const sch = p.schedule || {};
    const ym = HR.ym();
    el.innerHTML = HR.ui.title({ eyebrow: T('p360', 'ПРОФИЛЬ СОТРУДНИКА'), title: E(HR.name(p)), sub: E([p.position, dm[p.department_id]].filter(Boolean).join(' · ') || T('noPos', 'Должность не указана')),
      actions: '<a class="btn sm" href="#/employees">' + HR.icon('chevron') + T('back', 'К списку') + '</a><button class="btn sm" id="p-edit">' + HR.icon('edit') + T('edit', 'Изменить') + '</button>' }) +
      '<div class="grid g2"><div class="card"><div class="row" style="align-items:flex-start">' + HR.ui.av(p, 72).replace('class="av"', 'class="av lg"') +
      '<div style="flex:1;min-width:0"><b style="font-size:18px">' + E(HR.name(p)) + '</b> ' + (p.status === 'active' ? HR.ui.badge(T('active', 'Активен'), 'ok') : HR.ui.badge(T('disabled', 'Отключён'), 'bad')) + (p.role === 'admin' ? ' ' + HR.ui.badge('ADMIN', 'brand') : '') +
      '<div class="list small mt">' +
      '<div class="it"><span class="muted">' + HR.icon('phone') + '</span><div class="m">' + E(p.phone || '—') + '</div></div>' +
      '<div class="it"><span class="muted">' + HR.icon('user') + '</span><div class="m">' + E(p.email || '—') + '</div></div>' +
      '<div class="it"><span class="muted">' + HR.icon('calendar') + '</span><div class="m">' + T('since', 'Работает с ') + E(p.start_date ? HR.fmt.date(p.start_date) : '—') + '</div></div>' +
      '<div class="it"><span class="muted">' + HR.icon('clock') + '</span><div class="m">' + E((sch.start || '') + '–' + (sch.end || '')) + ' · ' + E((sch.days || []).map(dayName).join(', ')) + '</div></div>' +
      '<div class="it"><span class="muted">' + HR.icon('map') + '</span><div class="m">' + E(off ? off.name : T('noOffice', 'Офис не назначен')) + '</div></div>' +
      '<div class="it"><span class="muted">' + HR.icon('wallet') + '</span><div class="m">' + HR.fmt.money(p.salary || 0) + ' ' + T('perMonth', '/ мес') + '</div></div>' +
      '</div></div></div>' +
      '<div class="row wrap mt"><button class="btn sm" id="p-dept">' + T('assignDept', 'Назначить отдел') + '</button><a class="btn sm" href="#/kpi">' + HR.icon('target') + T('toKpi', 'Назначить KPI') + '</a><a class="btn sm" href="#/regulations">' + HR.icon('file') + T('toReg', 'Назначить регламент') + '</a><a class="btn sm" href="#/penalties">' + HR.icon('alert') + T('toPen', 'Штрафы') + '</a>' +
      '<button class="btn sm ' + (p.status === 'active' ? 'danger' : 'ok') + '" id="p-status">' + (p.status === 'active' ? T('disable', 'Отключить') : T('restore', 'Восстановить')) + '</button><button class="btn sm danger" id="p-del">' + HR.icon('trash') + T('delete', 'Удалить') + '</button></div>' +
      '<p class="small muted mt">' + T('passHint', 'Сброс пароля из браузера невозможен: администратор меняет пароль в Supabase Dashboard → Authentication → Users.') + '</p></div>' +
      '<div class="card"><h3>' + HR.icon('trend') + T('analytics', 'Аналитика') + '<span class="r small muted">' + T('last6', '6 месяцев') + '</span></h3><div id="p-kpis" class="grid g2"></div><div id="p-chart" class="chart mt"></div></div></div>' +
      '<div class="card mt"><div style="overflow-x:auto">' + HR.ui.seg('ptab', [
        { v: 'att', l: T('tAtt', 'Посещаемость') }, { v: 'kpi', l: 'KPI' }, { v: 'reg', l: T('tReg', 'Регламенты') }, { v: 'sal', l: T('tSal', 'Зарплата') },
        { v: 'pen', l: T('tPen', 'Нарушения') }, { v: 'com', l: T('tCom', 'Комментарии') }, { v: 'log', l: T('tLog', 'История действий') }], 'att') + '</div><div id="p-tab" class="mt"></div></div>';
    el.querySelector('#p-edit').onclick = () => editEmployee(p0);
    el.querySelector('#p-dept').onclick = () => assignDept(p0);
    el.querySelector('#p-status').onclick = () => toggleStatus(p0);
    el.querySelector('#p-del').onclick = () => deleteEmployee(p0);
    analytics(el, id);
    const tabEl = el.querySelector('#p-tab');
    const tabs = { att: () => tabAttendance(tabEl, id, ym), kpi: () => tabKpi(tabEl, id), reg: () => tabReg(tabEl, p0), sal: () => tabSalary(tabEl, id), pen: () => tabPen(tabEl, id), com: () => tabComments(tabEl, p0), log: () => tabLog(tabEl, id) };
    HR.ui.bindSeg(el, 'ptab', (v) => { tabEl.innerHTML = HR.ui.skeleton(4); (tabs[v] || tabs.att)(); });
    tabs.att();
  }

  async function analytics(el, id) {
    const months = []; let [y, mo] = HR.ym().split('-').map(Number);
    for (let i = 0; i < 6; i++) { months.unshift(y + '-' + String(mo).padStart(2, '0')); mo--; if (!mo) { mo = 12; y--; } }
    const from = HR.monthRange(months[0]).from; const to = HR.monthRange(months[5]).to;
    const [att, pen, goals, rew] = await Promise.all([
      HR.db.from('hr_attendance').select('date,status,worked_min,late_min').eq('employee_id', id).gte('date', from).lte('date', to),
      HR.db.from('hr_penalties').select('status,amount').eq('employee_id', id),
      HR.db.from('hr_kpi_goals').select('id,target').eq('employee_id', id).eq('status', 'active'),
      HR.db.from('hr_kpi_rewards').select('amount,status').eq('employee_id', id)
    ]);
    const a = att.data || [];
    const cur = a.filter((r) => r.date >= HR.monthRange(months[5]).from);
    const pres = cur.filter((r) => r.status === 'present' || r.status === 'late').length;
    const late = cur.filter((r) => r.status === 'late').length;
    const pend = (pen.data || []).filter((r) => r.status === 'pending' || r.status === 'disputed').length;
    const appr = (pen.data || []).filter((r) => r.status === 'approved').reduce((s, r) => s + Number(r.amount || 0), 0);
    const rw = (rew.data || []).filter((r) => r.status !== 'rejected').reduce((s, r) => s + Number(r.amount || 0), 0);
    const k = el.querySelector('#p-kpis'); if (!k) return;
    k.innerHTML = HR.ui.stat(T('aMonth', 'Присутствие (месяц)'), pres, late + T('aLate', ' опозданий'), late ? 'warn' : 'ok') +
      HR.ui.stat(T('aGoals', 'Активные KPI'), (goals.data || []).length, T('aRewards', 'Бонусы: ') + HR.fmt.money(rw), 'info') +
      HR.ui.stat(T('aPend', 'Нарушения на рассмотрении'), pend, T('aAppr', 'Подтверждено: ') + HR.fmt.money(appr), pend ? 'warn' : 'ok') +
      HR.ui.stat(T('aHours', 'Отработано (месяц)'), HR.fmt.min(cur.reduce((s, r) => s + Number(r.worked_min || 0), 0)), T('aLateMin', 'Опоздания: ') + HR.fmt.min(cur.reduce((s, r) => s + Number(r.late_min || 0), 0)), 'brand');
    const ch = el.querySelector('#p-chart');
    if (!a.length) { ch.innerHTML = HR.ui.empty(T('noAtt', 'Нет отметок'), T('noAttT', 'За последние 6 месяцев посещаемость не зафиксирована')); return; }
    HR.ui.chart.bar(ch, { labels: months.map((m) => m.slice(5) + '.' + m.slice(2, 4)), stacked: true, height: 180, series: [
      { name: T('onTime', 'Вовремя'), values: months.map((m) => a.filter((r) => r.date.slice(0, 7) === m && r.status === 'present').length) },
      { name: T('st.late', 'Опоздание'), values: months.map((m) => a.filter((r) => r.date.slice(0, 7) === m && r.status === 'late').length), color: 'var(--warn)' },
      { name: T('st.absent', 'Отсутствие'), values: months.map((m) => a.filter((r) => r.date.slice(0, 7) === m && r.status === 'absent').length), color: 'var(--bad)' }] });
  }

  async function tabAttendance(el, id, ym) {
    const r = HR.monthRange(ym);
    const { data, error } = await HR.db.from('hr_attendance').select('*').eq('employee_id', id).gte('date', r.from).lte('date', r.to).order('date', { ascending: false });
    if (fail(error)) return;
    const d = data || [];
    const c = (s) => d.filter((x) => x.status === s).length;
    el.innerHTML = '<div class="row wrap"><input type="month" class="inp" id="t-ym" value="' + E(ym) + '" style="max-width:200px"><a class="btn sm right" href="#/attendance">' + T('toAtt', 'Вся посещаемость') + '</a></div>' +
      '<div class="grid g4 mt">' + HR.ui.stat(T('onTime', 'Вовремя'), c('present'), '', 'ok') + HR.ui.stat(T('st.late', 'Опоздания'), c('late'), HR.fmt.min(d.reduce((s, x) => s + Number(x.late_min || 0), 0)), 'warn') +
      HR.ui.stat(T('st.absent', 'Отсутствия'), c('absent'), c('excused') + T('excused', ' уважит.'), 'bad') + HR.ui.stat(T('worked', 'Отработано'), HR.fmt.min(d.reduce((s, x) => s + Number(x.worked_min || 0), 0)), '', 'brand') + '</div>' +
      (d.length ? '<div class="list mt">' + d.map((x) => '<div class="it"><div class="m"><b>' + E(HR.fmt.date(x.date)) + '</b><span>' + T('in', 'Приход ') + E(x.check_in ? HR.fmt.time(x.check_in) : '—') + ' · ' + T('out', 'Уход ') + E(x.check_out ? HR.fmt.time(x.check_out) : '—') +
        (x.worked_min ? ' · ' + E(HR.fmt.min(x.worked_min)) : '') + (x.distance_m != null ? ' · ' + E(Math.round(x.distance_m)) + ' м' : '') + (x.bio_verified ? ' · Face ID' : '') + '</span></div>' + stBadge(ATT_ST, x.status) + (x.late_min ? ' <span class="small muted">+' + E(x.late_min) + ' мин</span>' : '') + '</div>').join('') + '</div>'
        : HR.ui.empty(T('noAtt', 'Нет отметок'), T('noAttMonth', 'За выбранный месяц отметок нет')));
    el.querySelector('#t-ym').onchange = (e) => { if (e.target.value) { el.innerHTML = HR.ui.skeleton(4); tabAttendance(el, id, e.target.value); } };
  }

  async function tabKpi(el, id) {
    const { data: goals, error } = await HR.db.from('hr_kpi_goals').select('*').eq('employee_id', id).order('period_start', { ascending: false }).limit(50);
    if (fail(error)) return;
    if (!(goals || []).length) { el.innerHTML = HR.ui.empty(T('noKpi', 'KPI не назначены'), '', '<a class="btn primary sm" href="#/kpi">' + T('toKpi', 'Назначить KPI') + '</a>'); return; }
    const { data: prog } = await HR.db.from('hr_kpi_progress').select('goal_id,value').eq('employee_id', id);
    const sums = {}; (prog || []).forEach((x) => { sums[x.goal_id] = (sums[x.goal_id] || 0) + Number(x.value || 0); });
    el.innerHTML = '<div class="list">' + goals.map((g) => { const v = sums[g.id] || 0; const pc = pct(v, Number(g.target));
      return '<div class="it"><div class="m"><b>' + E(g.title) + '</b><span>' + E(HR.fmt.date(g.period_start)) + ' — ' + E(HR.fmt.date(g.period_end)) + ' · ' + E(v) + ' / ' + E(g.target) + ' ' + E(g.unit || '') + ' · ' + T('reward', 'бонус ') + HR.fmt.money(g.reward || 0) + '</span><div class="mt" style="margin-top:6px">' + HR.ui.prog(Math.min(100, pc), pc >= 100 ? 'var(--ok)' : null) + '</div></div><b>' + pc + '%</b> ' + HR.ui.badge(T('kst.' + g.status, g.status === 'active' ? 'Активна' : g.status === 'closed' ? 'Закрыта' : 'Отменена'), g.status === 'active' ? 'info' : 'brand') + '</div>'; }).join('') +
      '</div><div class="mt"><a class="btn sm" href="#/kpi">' + T('toKpiAll', 'Открыть KPI') + '</a></div>';
  }

  async function tabReg(el, p) {
    let q = HR.db.from('hr_regulation_assignments').select('id,regulation_id,employee_id,department_id,acknowledged_at,created_at,hr_regulations(title,version)');
    q = p.department_id ? q.or('employee_id.eq.' + p.id + ',department_id.eq.' + p.department_id) : q.eq('employee_id', p.id);
    const [as, ts] = await Promise.all([q, HR.db.from('hr_regulation_tasks').select('*').eq('employee_id', p.id).order('created_at', { ascending: false }).limit(200)]);
    if (fail(as.error) || fail(ts.error)) return;
    const tasks = ts.data || []; const act = tasks.filter((t) => t.status !== 'cancelled'); const done = act.filter((t) => t.status === 'done').length;
    el.innerHTML = '<div class="grid g3">' + HR.ui.stat(T('regAssigned', 'Регламентов'), (as.data || []).length, '', 'brand') + HR.ui.stat(T('tasksDone', 'Задач выполнено'), done + ' / ' + act.length, pct(done, act.length) + '%', 'ok') + HR.ui.stat(T('tasksOver', 'Просрочено'), act.filter((t) => t.status === 'overdue').length, '', 'bad') + '</div>' +
      '<h3 class="mt" style="font-size:15px">' + T('regList', 'Назначенные регламенты') + '</h3>' +
      ((as.data || []).length ? '<div class="list">' + as.data.map((a) => '<div class="it"><div class="m"><b>' + E((a.hr_regulations || {}).title || '—') + '</b><span>' + (a.department_id ? T('viaDept', 'через отдел') : T('personal', 'индивидуально')) + ' · v' + E((a.hr_regulations || {}).version || 1) + ' · ' + E(HR.fmt.date(a.created_at)) + '</span></div>' + (a.acknowledged_at ? HR.ui.badge(T('ack', 'Ознакомлен'), 'ok') : HR.ui.badge(T('noAck', 'Не ознакомлен'), 'warn')) + '</div>').join('') + '</div>' : HR.ui.empty(T('noReg', 'Регламенты не назначены'), '', '<a class="btn primary sm" href="#/regulations">' + T('toReg', 'Назначить регламент') + '</a>')) +
      '<h3 class="mt" style="font-size:15px">' + T('tasks', 'Задачи') + '</h3>' +
      (tasks.length ? '<div class="list">' + tasks.slice(0, 60).map((t) => '<div class="it"><div class="m"><b>' + E(t.title) + '</b><span>' + E(t.done_count || 0) + ' / ' + E(t.target || 1) + ' ' + E(t.unit || '') + (t.due_date ? ' · ' + T('due', 'до ') + E(HR.fmt.date(t.due_date)) : '') + '</span></div>' + stBadge(TASK_ST, t.status) + '</div>').join('') + '</div>' : HR.ui.empty(T('noTasks', 'Задач нет'), ''));
  }

  async function tabSalary(el, id) {
    const { data, error } = await HR.db.from('hr_salary_records').select('*').eq('employee_id', id).order('period', { ascending: false });
    if (fail(error)) return;
    const d = data || [];
    if (!d.length) { el.innerHTML = HR.ui.empty(T('noSal', 'Начислений пока нет'), T('noSalT', 'Расчёт формируется в разделе «Зарплата»'), '<a class="btn sm" href="#/salary">' + T('toSal', 'Открыть зарплаты') + '</a>'); return; }
    const box = document.createElement('div'); el.innerHTML = ''; el.appendChild(box);
    HR.ui.table(box, { rows: d, columns: [
      { key: 'period', label: T('cPeriod', 'Период'), sort: (r) => r.period, render: (r) => '<b>' + E(r.period) + '</b>' },
      { key: 'base', label: T('cBase', 'Оклад'), sort: (r) => Number(r.base), render: (r) => HR.fmt.money(r.base || 0) },
      { key: 'kpi', label: 'KPI', sort: (r) => Number(r.kpi), render: (r) => HR.fmt.money(r.kpi || 0) },
      { key: 'ded', label: T('cDed', 'Удержания'), sort: (r) => Number(r.deductions), render: (r) => HR.fmt.money(r.deductions || 0) },
      { key: 'total', label: T('cTotal', 'Итого'), sort: (r) => Number(r.total), render: (r) => '<b>' + HR.fmt.money(r.total || 0) + '</b>' },
      { key: 'status', label: T('cSt', 'Статус'), sort: (r) => r.status, render: (r) => stBadge(SAL_ST, r.status) }] });
  }

  async function tabPen(el, id) {
    const { data, error } = await HR.db.from('hr_penalties').select('*').eq('employee_id', id).order('occurred_at', { ascending: false });
    if (fail(error)) return;
    const d = data || [];
    if (!d.length) { el.innerHTML = HR.ui.empty(T('noPen', 'Нарушений нет'), ''); return; }
    const sum = (s) => d.filter((x) => x.status === s).reduce((a, x) => a + Number(x.amount || 0), 0);
    el.innerHTML = '<div class="grid g3">' + HR.ui.stat(T('penPot', 'Потенциальные'), d.filter((x) => x.status === 'pending' || x.status === 'disputed').length, HR.fmt.money(sum('pending') + sum('disputed')), 'warn') +
      HR.ui.stat(T('penAppr', 'Подтверждённые'), d.filter((x) => x.status === 'approved').length, HR.fmt.money(sum('approved')), 'bad') + HR.ui.stat(T('penRej', 'Отклонённые / отменённые'), d.filter((x) => x.status === 'rejected' || x.status === 'cancelled').length, '', 'info') + '</div>' +
      '<div class="list mt">' + d.map((x) => '<div class="it"><div class="m"><b>' + E(x.rule || x.type || T('violation', 'Нарушение')) + '</b><span>' + E(HR.fmt.dt(x.occurred_at)) + ' · ' + HR.fmt.money(x.amount || 0) + (x.ai_comment ? ' · ' + E(x.ai_comment) : '') + '</span></div>' + stBadge(PEN_ST, x.status) + '</div>').join('') + '</div>' +
      '<div class="mt"><a class="btn sm" href="#/penalties">' + T('toPenAll', 'Управление штрафами') + '</a></div>';
  }

  async function tabComments(el, p) {
    const [{ data, error }, people] = await Promise.all([HR.db.from('hr_employee_comments').select('*').eq('employee_id', p.id).order('created_at', { ascending: false }), HR.dir()]);
    if (fail(error)) return;
    const by = {}; people.forEach((x) => { by[x.id] = x; });
    el.innerHTML = '<div class="field"><textarea class="inp" id="c-body" rows="3" placeholder="' + E(T('comPh', 'Комментарий виден только администраторам')) + '"></textarea></div><div class="row mt"><button class="btn primary sm" id="c-add">' + HR.icon('plus') + T('comAdd', 'Добавить комментарий') + '</button></div>' +
      ((data || []).length ? '<div class="list mt">' + data.map((c) => '<div class="it"><div class="m"><b>' + E(by[c.admin_id] ? HR.name(by[c.admin_id]) : T('admin', 'Администратор')) + ' <span class="small muted">' + E(HR.fmt.dt(c.created_at)) + '</span></b><span style="white-space:pre-wrap;color:var(--t)">' + E(c.body) + '</span></div><button class="btn sm ghost" data-del="' + E(c.id) + '">' + HR.icon('trash') + '</button></div>').join('') + '</div>' : HR.ui.empty(T('noCom', 'Комментариев нет'), ''));
    el.querySelector('#c-add').onclick = async () => {
      const body = el.querySelector('#c-body').value.trim(); if (!body) return;
      const { data: row, error: e2 } = await HR.db.from('hr_employee_comments').insert({ employee_id: p.id, admin_id: HR.uid, body }).select().single();
      if (fail(e2)) return;
      HR.audit('employee.comment', 'employee', p.id, { comment_id: row.id });
      HR.ui.toast(T('saved', 'Сохранено'), 'ok'); tabComments(el, p);
    };
    el.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
      if (!(await HR.ui.confirm(T('comDel', 'Удалить комментарий?'), { okText: T('delete', 'Удалить'), danger: true }))) return;
      const { error: e3 } = await HR.db.from('hr_employee_comments').delete().eq('id', b.dataset.del);
      if (fail(e3)) return;
      HR.audit('employee.comment_delete', 'employee', p.id, { comment_id: b.dataset.del }); tabComments(el, p);
    }; });
  }

  async function tabLog(el, id) {
    const [{ data, error }, people] = await Promise.all([HR.db.from('hr_audit_logs').select('*').eq('entity_id', String(id)).order('created_at', { ascending: false }).limit(200), HR.dir()]);
    if (fail(error)) return;
    const by = {}; people.forEach((x) => { by[x.id] = x; });
    el.innerHTML = (data || []).length ? '<div class="list">' + data.map((l) => logItem(l, by)).join('') + '</div>' : HR.ui.empty(T('noLog', 'Действий пока нет'), '');
  }
  function logItem(l, by) {
    const det = l.details && typeof l.details === 'object' ? Object.keys(l.details).slice(0, 6).map((k) => { const v = l.details[k]; return k + ': ' + (v && typeof v === 'object' ? ('to' in v ? String(v.to == null ? '—' : typeof v.to === 'object' ? JSON.stringify(v.to) : v.to) : JSON.stringify(v)) : String(v)); }).join(' · ') : '';
    return '<div class="it"><div class="m"><b>' + E(l.action) + ' <span class="small muted">' + E(l.entity || '') + '</span></b><span>' + E(by[l.actor_id] ? HR.name(by[l.actor_id]) : (l.actor_id ? T('unknown', 'Неизвестный') : T('system', 'Система'))) + ' · ' + E(HR.fmt.dt(l.created_at)) + (det ? ' · ' + E(det.slice(0, 240)) : '') + '</span></div></div>';
  }

  /* ---------- prefs (shared by profile & settings) ---------- */
  function prefsHtml() {
    const lang = (HR.me && HR.me.lang) || 'ru';
    const theme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    return '<div class="field"><label class="small muted">' + T('lang', 'Язык') + '</label><div>' + HR.ui.seg('plang', [{ v: 'ru', l: 'Русский' }, { v: 'en', l: 'English' }, { v: 'uz', l: "O'zbek" }], lang) + '</div></div>' +
      '<div class="field mt"><label class="small muted">' + T('theme', 'Тема') + '</label><div>' + HR.ui.seg('ptheme', [{ v: 'light', l: T('light', 'Светлая') }, { v: 'dark', l: T('dark', 'Тёмная') }], theme) + '</div></div>';
  }
  function bindPrefs(el) {
    HR.ui.bindSeg(el, 'plang', async (v) => {
      const { error } = await HR.db.from('hr_profiles').update({ lang: v }).eq('id', HR.uid);
      if (fail(error)) return;
      if (HR.me) HR.me.lang = v;
      HR.setLang(v);
    });
    HR.ui.bindSeg(el, 'ptheme', (v) => HR.setTheme(v));
  }

  /* ---------- page: own profile ---------- */
  async function renderOwn(el) {
    const { data: me0, error } = await HR.db.from('hr_profiles').select('*').eq('id', HR.uid).maybeSingle();
    if (fail(error)) return;
    const me = me0 || HR.me || {};
    const [mp] = await signPhotos([me]);
    const [dm, offices] = await Promise.all([deptMap(), HR.offices()]);
    const off = offices.find((o) => o.id === me.office_id);
    const sch = me.schedule || {};
    const bioN = Array.isArray(me.webauthn) ? me.webauthn.length : 0;
    el.innerHTML = HR.ui.title({ eyebrow: T('myEyebrow', 'MY PROFILE'), title: T('myTitle', 'Профиль'), sub: T('mySub', 'Личные данные и настройки') }) +
      '<div class="grid g2"><div class="card"><div class="row">' + HR.ui.av(mp, 72).replace('class="av"', 'class="av lg"') + '<div style="flex:1;min-width:0"><b style="font-size:19px">' + E(HR.name(me)) + '</b><div class="muted small">' + E([me.position, dm[me.department_id]].filter(Boolean).join(' · ')) + '</div>' +
      '<label class="btn sm mt" style="margin-top:8px">' + HR.icon('camera') + T('photoUp', 'Загрузить фото') + '<input type="file" accept="image/*" id="o-photo" class="hide"></label></div></div>' +
      '<div class="list small mt">' +
      '<div class="it"><div class="m"><span>' + T('fPhone', 'Телефон (логин)') + '</span><b>' + E(me.phone || '—') + '</b></div></div>' +
      '<div class="it"><div class="m"><span>' + T('fStart', 'Дата начала работы') + '</span><b>' + E(me.start_date ? HR.fmt.date(me.start_date) : '—') + '</b></div></div>' +
      '<div class="it"><div class="m"><span>' + T('schedule', 'Рабочий график') + '</span><b>' + E((sch.start || '') + '–' + (sch.end || '')) + ' · ' + E((sch.days || []).map(dayName).join(', ')) + '</b></div></div>' +
      '<div class="it"><div class="m"><span>' + T('fOffice', 'Офис') + '</span><b>' + E(off ? off.name + (off.address ? ', ' + off.address : '') : T('noOffice', 'Не назначен')) + '</b></div></div>' +
      '<div class="it"><div class="m"><span>' + T('fSalary', 'Зарплата') + '</span><b>' + HR.fmt.money(me.salary || 0) + ' ' + T('perMonth', '/ мес') + '</b></div></div>' +
      '</div><p class="small muted">' + T('ownHint', 'Должность, отдел, график и зарплату меняет администратор.') + '</p></div>' +
      '<div><div class="card"><h3>' + HR.icon('edit') + T('myData', 'Личные данные') + '</h3>' +
      '<div class="field"><label class="small muted">' + T('fFirst', 'Имя') + '</label><input class="inp" id="o-fn" value="' + E(me.first_name) + '"></div>' +
      '<div class="field mt"><label class="small muted">' + T('fLast', 'Фамилия') + '</label><input class="inp" id="o-ln" value="' + E(me.last_name) + '"></div>' +
      '<div class="field mt"><label class="small muted">Email</label><input class="inp" id="o-em" type="email" value="' + E(me.email || '') + '"></div>' +
      '<button class="btn primary mt" id="o-save">' + T('save', 'Сохранить') + '</button></div>' +
      '<div class="card"><h3>' + HR.icon('shield') + 'Face ID</h3><p class="small muted">' + T('bioText', 'Биометрия проверяется только на вашем устройстве (Face ID / отпечаток). Изображение лица и биометрический шаблон не передаются и не хранятся в системе — сохраняется лишь ключ устройства.') + '</p>' +
      '<div class="row"><span class="small">' + T('bioDevices', 'Зарегистрировано устройств: ') + '<b>' + bioN + '</b></span><button class="btn sm right" id="o-bio">' + HR.icon('shield') + T('bioReg', 'Зарегистрировать устройство') + '</button></div></div>' +
      '<div class="card"><h3>' + HR.icon('gear') + T('prefs', 'Настройки') + '</h3>' + prefsHtml() + '</div>' +
      '<div class="card">' + noticeHtml(true) + '</div>' +
      '<div class="card"><button class="btn danger block" id="o-out">' + HR.icon('logout') + T('logout', 'Выйти из аккаунта') + '</button></div></div></div>';
    bindPrefs(el);
    el.querySelector('#o-save').onclick = async () => {
      const upd = { first_name: el.querySelector('#o-fn').value.trim(), last_name: el.querySelector('#o-ln').value.trim(), email: el.querySelector('#o-em').value.trim() || null };
      if (!upd.first_name) return HR.ui.toast(T('nameReq', 'Введите имя'), 'bad');
      if (upd.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(upd.email)) return HR.ui.toast(T('badEmail', 'Неверный email'), 'bad');
      const { error: e2 } = await HR.db.from('hr_profiles').update(upd).eq('id', HR.uid);
      if (fail(e2)) return;
      if (HR.me) Object.assign(HR.me, upd);
      HR.audit('profile.update', 'employee', HR.uid, upd);
      HR.invalidate('dir'); HR.ui.toast(T('saved', 'Сохранено'), 'ok'); HR.refresh();
    };
    el.querySelector('#o-photo').onchange = async (e) => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      const path = await uploadPhoto(HR.uid, f); if (!path) return;
      const { error: e2 } = await HR.db.from('hr_profiles').update({ photo_url: path }).eq('id', HR.uid);
      if (fail(e2)) return;
      if (HR.me) HR.me.photo_url = path;
      HR.audit('profile.photo', 'employee', HR.uid, {});
      HR.invalidate('dir'); HR.ui.toast(T('photoOk', 'Фото обновлено'), 'ok'); HR.refresh();
    };
    el.querySelector('#o-bio').onclick = async () => {
      if (!(HR.bio && HR.bio.register)) return HR.ui.toast(T('bioNA', 'Биометрическая регистрация недоступна на этом устройстве'), 'bad');
      try { const r = await HR.bio.register(); if (r !== false) { HR.ui.toast(T('bioOk', 'Устройство зарегистрировано'), 'ok'); HR.refresh(); } }
      catch (err) { HR.ui.toast((err && err.message) || T('bioFail', 'Не удалось зарегистрировать устройство'), 'bad'); }
    };
    el.querySelector('#o-out').onclick = () => HR.logout();
  }

  /* ---------- legal notice ---------- */
  function noticeHtml(forEmployee) {
    return '<h3>' + HR.icon('shield') + T('nTitle', 'Обработка персональных данных') + '</h3><div class="small" style="line-height:1.55">' +
      '<p><b>GPS.</b> ' + T('nGps', 'Геолокация запрашивается только в момент отметки прихода и ухода, чтобы проверить нахождение в радиусе офиса. Постоянного отслеживания нет.') + '</p>' +
      '<p><b>' + T('nBio', 'Биометрия.') + '</b> ' + T('nBioT', 'Face ID / отпечаток проверяются операционной системой устройства (WebAuthn). Биометрические данные никогда не покидают устройство; в системе хранится только открытый ключ.') + '</p>' +
      '<p><b>' + T('nCam', 'Видеонаблюдение.') + '</b> ' + T('nCamT', 'Камеры фиксируют события в рабочих зонах без распознавания лиц. Снимки событий хранятся ограниченный срок (30 дней) и просматриваются только администратором; итоговые решения о взысканиях принимает человек.') + '</p>' +
      '<p><b>' + T('nFin', 'Взыскания.') + '</b> ' + T('nFinT', 'Штраф может быть отражён в зарплате только после рассмотрения администратором и в рамках трудового договора и законодательства. Сотрудник вправе оспорить решение.') + '</p>' +
      (forEmployee ? '<p class="muted">' + T('nEmp', 'Вопросы по обработке данных направляйте администратору.') + '</p>'
        : '<p class="muted">' + T('nAdm', 'Перед использованием GPS-отметок, биометрии и камер получите от каждого сотрудника письменное уведомление-согласие и закрепите основания обработки во внутренних документах согласно законодательству Республики Узбекистан о персональных данных.') + '</p>') + '</div>';
  }

  /* ---------- page: settings ---------- */
  async function renderSettings(el) {
    el.innerHTML = HR.ui.title({ eyebrow: 'SETTINGS', title: T('setTitle', 'Настройки'), sub: T('setSub', 'Компания, отделы, безопасность и журнал действий') }) + HR.ui.skeleton(6);
    const [{ data: sRow, error }, depts, people, offices] = await Promise.all([HR.db.from('hr_settings').select('*').eq('key', 'company').maybeSingle(), HR.depts(), HR.dir(), HR.offices()]);
    if (fail(error)) return;
    const comp = Object.assign({ name: 'Alfajr Premium Brand', currency: 'USD', grace_min: 0 }, (sRow && sRow.value) || {});
    const cnt = {}; people.forEach((p) => { if (p.department_id) cnt[p.department_id] = (cnt[p.department_id] || 0) + 1; });
    el.innerHTML = HR.ui.title({ eyebrow: 'SETTINGS', title: T('setTitle', 'Настройки'), sub: T('setSub', 'Компания, отделы, безопасность и журнал действий') }) +
      '<div class="grid g2"><div class="card"><h3>' + HR.icon('home') + T('company', 'Компания') + '</h3>' +
      '<div class="field"><label class="small muted">' + T('compName', 'Название компании') + '</label><input class="inp" id="s-name" value="' + E(comp.name) + '"></div>' +
      '<div class="field mt"><label class="small muted">' + T('currency', 'Валюта отображения') + '</label><select class="inp" id="s-cur">' + ['USD', 'UZS', 'EUR', 'RUB'].map((c) => '<option' + (c === comp.currency ? ' selected' : '') + '>' + c + '</option>').join('') + '</select></div>' +
      '<div class="field mt"><label class="small muted">' + T('grace', 'Допуск опоздания, минут') + '</label><input class="inp" type="number" min="0" max="120" id="s-grace" value="' + E(comp.grace_min || 0) + '"></div>' +
      '<label class="row small mt"><input type="checkbox" id="s-apply" checked> ' + T('graceApply', 'Применить допуск ко всем офисам') + ' (' + offices.length + ')</label>' +
      '<button class="btn primary mt" id="s-save">' + T('save', 'Сохранить') + '</button></div>' +
      '<div class="card"><h3>' + HR.icon('users') + T('depts', 'Отделы') + '<span class="r"><button class="btn sm" id="d-add">' + HR.icon('plus') + T('deptAdd', 'Добавить') + '</button></span></h3>' +
      (depts.length ? '<div class="list">' + depts.map((d) => '<div class="it"><div class="m"><b>' + E(d.name) + '</b><span>' + (cnt[d.id] || 0) + T('empCnt', ' сотр.') + '</span></div><button class="btn sm ghost" data-ren="' + E(d.id) + '">' + HR.icon('edit') + '</button><button class="btn sm ghost" data-ddel="' + E(d.id) + '">' + HR.icon('trash') + '</button></div>').join('') + '</div>' : HR.ui.empty(T('noDepts', 'Отделов пока нет'), T('noDeptsT', 'Создайте первый отдел'))) + '</div>' +
      '<div class="card"><h3>' + HR.icon('map') + T('officeCam', 'Офис и камеры') + '</h3><div class="list">' +
      '<a class="it" href="#/attendance/office"><div class="m"><b>' + T('officeLoc', 'Офисная геолокация') + '</b><span>' + T('officeLocT', 'Координаты, радиус, график офиса') + ' · ' + offices.length + '</span></div>' + HR.icon('chevron') + '</a>' +
      '<a class="it" href="#/cameras"><div class="m"><b>' + T('cams', 'Камеры') + '</b><span>' + T('camsT', 'Подключение и зоны наблюдения') + '</span></div>' + HR.icon('chevron') + '</a></div></div>' +
      '<div class="card"><h3>' + HR.icon('gear') + T('prefs', 'Интерфейс') + '</h3>' + prefsHtml() + '<button class="btn danger mt" id="s-out">' + HR.icon('logout') + T('logout', 'Выйти из аккаунта') + '</button></div></div>' +
      '<div class="card mt">' + noticeHtml(false) + '</div>' +
      '<div class="card mt"><h3>' + HR.icon('list') + T('audit', 'Журнал действий') + '<span class="r small muted">' + T('last200', 'последние 200') + '</span></h3><div class="tbar"><select class="inp" id="a-ent"><option value="">' + T('allEnt', 'Все объекты') + '</option></select><select class="inp" id="a-act"><option value="">' + T('allActors', 'Все пользователи') + '</option></select></div><div id="a-tbl">' + HR.ui.skeleton(5) + '</div></div>';
    bindPrefs(el);
    el.querySelector('#s-out').onclick = () => HR.logout();
    el.querySelector('#s-save').onclick = async () => {
      const name = el.querySelector('#s-name').value.trim(); const grace = Math.max(0, Math.min(120, parseInt(el.querySelector('#s-grace').value, 10) || 0));
      if (!name) return HR.ui.toast(T('compReq', 'Введите название компании'), 'bad');
      const value = Object.assign({}, comp, { name, currency: el.querySelector('#s-cur').value, grace_min: grace });
      const { error: e2 } = await HR.db.from('hr_settings').upsert({ key: 'company', value, updated_at: new Date().toISOString() });
      if (fail(e2)) return;
      if (el.querySelector('#s-apply').checked && offices.length) {
        const { error: e3 } = await HR.db.from('hr_office_locations').update({ late_grace_min: grace }).in('id', offices.map((o) => o.id));
        if (fail(e3)) return;
        HR.invalidate('offices');
      }
      HR.audit('settings.update', 'settings', 'company', { from: comp, to: value });
      HR.ui.toast(T('saved', 'Сохранено'), 'ok');
    };
    el.querySelector('#d-add').onclick = async () => {
      const name = ((await HR.ui.prompt(T('deptAdd', 'Новый отдел'), T('deptName', 'Название'), '')) || '').trim(); if (!name) return;
      const { data, error: e2 } = await HR.db.from('hr_departments').insert({ name }).select().single();
      if (fail(e2)) return;
      HR.audit('department.create', 'department', data.id, { name }); HR.invalidate('depts'); HR.refresh();
    };
    el.querySelectorAll('[data-ren]').forEach((b) => { b.onclick = async () => {
      const d = depts.find((x) => x.id === b.dataset.ren);
      const name = ((await HR.ui.prompt(T('deptRen', 'Переименовать отдел'), T('deptName', 'Название'), d.name)) || '').trim(); if (!name || name === d.name) return;
      const { error: e2 } = await HR.db.from('hr_departments').update({ name }).eq('id', d.id);
      if (fail(e2)) return;
      HR.audit('department.rename', 'department', d.id, { from: d.name, to: name }); HR.invalidate('depts'); HR.refresh();
    }; });
    el.querySelectorAll('[data-ddel]').forEach((b) => { b.onclick = async () => {
      const d = depts.find((x) => x.id === b.dataset.ddel);
      if (!(await HR.ui.confirm(T('deptDel', 'Удалить отдел «') + d.name + '»? ' + (cnt[d.id] || 0) + T('deptDel2', ' сотр. останутся без отдела; назначения регламентов на отдел будут удалены.'), { okText: T('delete', 'Удалить'), danger: true }))) return;
      const { error: e2 } = await HR.db.from('hr_departments').delete().eq('id', d.id);
      if (fail(e2)) return;
      HR.audit('department.delete', 'department', d.id, { name: d.name }); HR.invalidate('depts'); HR.invalidate('dir'); HR.refresh();
    }; });
    // audit viewer
    const { data: logs, error: e4 } = await HR.db.from('hr_audit_logs').select('*').order('created_at', { ascending: false }).limit(200);
    if (fail(e4)) return;
    const by = {}; people.forEach((x) => { by[x.id] = x; });
    const L = logs || [];
    const ents = [...new Set(L.map((l) => l.entity).filter(Boolean))].sort();
    const actors = [...new Set(L.map((l) => l.actor_id).filter(Boolean))];
    el.querySelector('#a-ent').innerHTML += ents.map((x) => '<option value="' + E(x) + '">' + E(x) + '</option>').join('');
    el.querySelector('#a-act').innerHTML += actors.map((x) => '<option value="' + E(x) + '">' + E(by[x] ? HR.name(by[x]) : x.slice(0, 8)) + '</option>').join('');
    const f = { ent: '', act: '' };
    const actorName = (l) => (by[l.actor_id] ? HR.name(by[l.actor_id]) : (l.actor_id ? String(l.actor_id).slice(0, 8) : T('system', 'Система')));
    const draw = () => HR.ui.table(el.querySelector('#a-tbl'), {
      rows: L.filter((l) => (!f.ent || l.entity === f.ent) && (!f.act || l.actor_id === f.act)),
      search: (l) => [l.action, l.entity, l.entity_id, actorName(l), JSON.stringify(l.details || {})].join(' '),
      empty: T('noLog', 'Записей нет'),
      onRow: (l) => { if (l.entity === 'employee' && l.entity_id && by[l.entity_id]) HR.go('#/employees/' + l.entity_id); },
      columns: [
        { key: 'created_at', label: T('cTime', 'Время'), sort: (l) => l.created_at, render: (l) => '<span class="small">' + E(HR.fmt.dt(l.created_at)) + '</span>' },
        { key: 'actor', label: T('cActor', 'Пользователь'), sort: (l) => actorName(l), render: (l) => E(actorName(l)) },
        { key: 'action', label: T('cAction', 'Действие'), sort: (l) => l.action, render: (l) => '<b>' + E(l.action) + '</b>' },
        { key: 'entity', label: T('cEntity', 'Объект'), sort: (l) => l.entity || '', render: (l) => E(l.entity || '') + (l.entity === 'employee' && by[l.entity_id] ? '<div class="small muted">' + E(HR.name(by[l.entity_id])) + '</div>' : '') },
        { key: 'details', label: T('cDetails', 'Детали'), render: (l) => '<span class="small muted">' + E(JSON.stringify(l.details || {}).slice(0, 160)) + '</span>' }]
    });
    el.querySelector('#a-ent').onchange = (e) => { f.ent = e.target.value; draw(); };
    el.querySelector('#a-act').onchange = (e) => { f.act = e.target.value; draw(); };
    draw();
  }

  /* ---------- register ---------- */
  HR.register({ id: 'employees', roles: ['admin'], render: async (el, ctx) => {
    if (!ctx.isAdmin) { HR.go('#/profile'); return; }
    if (ctx.params && ctx.params[0]) return renderProfile360(el, ctx.params[0]);
    return renderList(el);
  } });
  HR.register({ id: 'profile', roles: ['admin', 'employee'], render: (el) => renderOwn(el) });
  HR.register({ id: 'settings', roles: ['admin'], render: (el, ctx) => { if (!ctx.isAdmin) { HR.go('#/profile'); return; } return renderSettings(el); } });
})();
